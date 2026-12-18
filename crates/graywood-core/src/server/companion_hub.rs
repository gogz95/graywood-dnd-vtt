// src-tauri/src/server/companion_hub.rs
// Axum WebSocket Relay Hub & PIN-based Authentication for Graywood VTT Mobile Companion
// Supports real-time dice rolls, combatant sync, HP mutations, and 5-second unauthenticated quarantine.

use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        State,
    },
    response::Response,
    Json,
};
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::sync::{broadcast, RwLock};
use tokio::time::timeout;

use crate::server::routes::ws::WsEvent;
use crate::server::state::AppState;

type CharacterPinRow = (String, i32, i32, i32, i32, i32, bool, String);

// ── 0. Role Hierarchy ────────────────────────────────────────────────────────

/// Session role assigned at auth time; can be promoted by OwnerDm.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ClientRole {
    OwnerDm,
    AssistantDm,
    Player,
    Spectator,
}

impl ClientRole {
    /// Parse from the freeform string clients send during Auth.
    #[allow(clippy::should_implement_trait)]
    pub fn from_str(s: &str) -> Self {
        match s.to_lowercase().as_str() {
            "owner_dm" | "ownerdm" | "dm" | "gm" => ClientRole::OwnerDm,
            "assistant_dm" | "assistantdm" | "co_gm" | "cogm" => ClientRole::AssistantDm,
            "spectator" | "observer" => ClientRole::Spectator,
            _ => ClientRole::Player,
        }
    }

    pub fn is_dm(&self) -> bool {
        matches!(self, ClientRole::OwnerDm | ClientRole::AssistantDm)
    }

    pub fn can_mutate_canvas(&self) -> bool {
        matches!(
            self,
            ClientRole::OwnerDm | ClientRole::AssistantDm | ClientRole::Player
        )
    }
}

impl std::fmt::Display for ClientRole {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let s = match self {
            ClientRole::OwnerDm => "owner_dm",
            ClientRole::AssistantDm => "assistant_dm",
            ClientRole::Player => "player",
            ClientRole::Spectator => "spectator",
        };
        write!(f, "{s}")
    }
}

// ── 1. Strong Message Schemas (Serde JSON) ──────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum CompanionClientMsg {
    #[serde(rename = "Auth", alias = "auth", alias = "AUTH")]
    Auth {
        pin: String,
        device_name: String,
        role: String,
    },

    #[serde(rename = "UpdateHp", alias = "update_hp", alias = "UPDATE_HP")]
    UpdateHp {
        #[serde(alias = "character_id")]
        entity_id: String,
        #[serde(default)]
        current_hp: Option<i32>,
        #[serde(default)]
        temp_hp: Option<i32>,
        #[serde(default)]
        delta: Option<i32>,
    },

    #[serde(rename = "RollDice", alias = "roll_dice", alias = "ROLL_DICE")]
    RollDice {
        expression: String,
        character_name: String,
    },

    #[serde(rename = "Heartbeat", alias = "heartbeat", alias = "HEARTBEAT")]
    Heartbeat,

    #[serde(rename = "Handout", alias = "HANDOUT", alias = "handout")]
    Handout {
        id: String,
        title: String,
        content: String,
        image_url: Option<String>,
    },

    #[serde(
        rename = "CharacterSync",
        alias = "character_sync",
        alias = "CHARACTER_SYNC"
    )]
    CharacterSync {
        #[serde(default, alias = "entity_id")]
        character_id: Option<String>,
        character_name: String,
        #[serde(default)]
        current_hp: Option<i32>,
        #[serde(default)]
        temp_hp: Option<i32>,
        spell_slots: Option<serde_json::Value>,
        inventory: Option<serde_json::Value>,
        currency: Option<serde_json::Value>,
    },

    #[serde(rename = "ApplyDamage", alias = "apply_damage", alias = "APPLY_DAMAGE")]
    ApplyDamage {
        target_entity_id: String,
        amount: i32,
        modifier: String, // "full" | "half" | "double" | "heal"
    },

    #[serde(rename = "PingPoint", alias = "ping_point", alias = "PING_POINT")]
    PingPoint {
        x: f32,
        y: f32,
        color: String,
        sender_name: String,
    },

    #[serde(
        rename = "DropConcentration",
        alias = "drop_concentration",
        alias = "DROP_CONCENTRATION"
    )]
    DropConcentration { entity_id: String },

    #[serde(rename = "Chat", alias = "chat", alias = "CHAT")]
    Chat { message: ChatMessage },

    /// Inbound token movement — only forwarded if role permits.
    #[serde(
        rename = "UpdateTokenPosition",
        alias = "update_token_position",
        alias = "UPDATE_TOKEN_POSITION"
    )]
    UpdateTokenPosition {
        token_id: String,
        x: f64,
        y: f64,
        /// The owner_ids list embedded in the token (sent by client for server validation).
        owner_ids: Vec<String>,
    },

    /// DM-only: promote a session to a new role.
    #[serde(rename = "PromoteRole", alias = "promote_role", alias = "PROMOTE_ROLE")]
    PromoteRole {
        target_session_id: String,
        new_role: String,
    },

    /// DM-only: assign owner_ids for a specific token.
    #[serde(
        rename = "AssignTokenOwner",
        alias = "assign_token_owner",
        alias = "ASSIGN_TOKEN_OWNER"
    )]
    AssignTokenOwner {
        token_id: String,
        owner_ids: Vec<String>,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ChatMessage {
    pub id: String,
    pub sender_id: String,
    pub sender_name: String,
    pub content: String,
    pub recipient_id: Option<String>, // None = Public, Some(id) = Private Whisper
    pub is_system: bool,
    pub timestamp: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DiceTrajectoryVector {
    pub x: f32,
    pub y: f32,
    pub angle: f32,
    pub velocity: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum CompanionServerMsg {
    #[serde(rename = "AuthSuccess")]
    AuthSuccess {
        session_id: String,
        campaign_name: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        character_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        character_name: Option<String>,
    },

    #[serde(
        rename = "CharacterSync",
        alias = "character_sync",
        alias = "CHARACTER_SYNC"
    )]
    CharacterSync {
        character_id: String,
        character_name: String,
        #[serde(default)]
        current_hp: Option<i32>,
        #[serde(default)]
        temp_hp: Option<i32>,
        #[serde(default)]
        spell_slots: Option<serde_json::Value>,
        #[serde(default)]
        inventory: Option<serde_json::Value>,
        #[serde(default)]
        currency: Option<serde_json::Value>,
    },

    #[serde(rename = "AuthError")]
    AuthError { reason: String },

    #[serde(rename = "CombatantSync")]
    CombatantSync { combatants: Vec<CombatantSummary> },

    #[serde(rename = "DiceResult")]
    DiceResult {
        roll_id: String,
        roller: String,
        expression: String,
        total: i32,
        breakdown: String,
        #[serde(default)]
        seed: u64,
        #[serde(default)]
        vectors: Vec<DiceTrajectoryVector>,
    },

    #[serde(rename = "Ping")]
    Ping,

    #[serde(rename = "Handout", alias = "HANDOUT", alias = "handout")]
    Handout {
        id: String,
        title: String,
        content: String,
        image_url: Option<String>,
    },

    #[serde(rename = "PingPoint", alias = "ping_point", alias = "PING_POINT")]
    PingPoint {
        x: f32,
        y: f32,
        color: String,
        sender_name: String,
    },

    #[serde(rename = "ConcentrationCheckRequired")]
    ConcentrationCheckRequired {
        entity_id: String,
        entity_name: String,
        dc: i32,
        damage_taken: i32,
    },

    #[serde(rename = "Chat", alias = "chat", alias = "CHAT")]
    Chat { message: ChatMessage },

    /// Sent back to the offending sender when a canvas mutation is denied.
    #[serde(rename = "AuthWarning")]
    AuthWarning {
        reason: String,
        token_id: Option<String>,
    },

    /// Broadcast when a session's role is changed.
    #[serde(rename = "RoleUpdated")]
    RoleUpdated {
        session_id: String,
        new_role: String,
    },

    /// Broadcast the full connected session list to DM clients.
    #[serde(rename = "SessionList")]
    SessionList { sessions: Vec<SessionSummary> },

    /// Broadcast DM Staging Curtain ("Blackout Veil") state.
    #[serde(rename = "STAGING_CURTAIN")]
    StagingCurtain { active: bool },

    #[serde(rename = "PROJECTOR_CURTAIN_STATE")]
    ProjectorCurtainState {
        active: bool,
        #[serde(default)]
        splash_image_url: Option<String>,
    },

    /// Broadcast token lease release to allow instant client interaction.
    #[serde(rename = "LEASE_RELEASED")]
    LeaseReleased { token_id: String },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionSummary {
    pub session_id: String,
    pub device_name: String,
    pub role: String,
    pub connected_at: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CombatantSummary {
    pub id: String,
    pub name: String,
    pub hp: i32,
    pub max_hp: i32,
    #[serde(default)]
    pub temp_hp: i32,
    pub ac: i32,
    pub initiative: i32,
    pub is_player: bool,
    pub conditions: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CompanionSession {
    pub session_id: String,
    pub device_name: String,
    pub role: ClientRole,
    /// Character IDs or session IDs this session is authorised to control.
    pub owner_ids: Vec<String>,
    pub connected_at: u64,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct CompanionStatusResponse {
    pub status: String,
    pub version: String,
    pub campaign_name: String,
    pub active_sessions: usize,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct CompanionConfigPayload {
    pub pin: Option<String>,
    pub campaign_name: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct CompanionNetworkInfoResponse {
    pub host_ip: String,
    pub port: u16,
    pub active_pin: String,
    pub connection_url: String,
}

// ── 2. Centralized Companion State & Broadcast Hub ──────────────────────────

pub struct CompanionHub {
    pub broadcast_tx: broadcast::Sender<CompanionServerMsg>,
    pub sessions: Arc<RwLock<HashMap<String, CompanionSession>>>,
    pub table_pin: Arc<RwLock<String>>,
    pub campaign_name: Arc<RwLock<String>>,
}

impl CompanionHub {
    pub fn new(default_pin: &str, default_campaign_name: &str) -> Self {
        let (broadcast_tx, _) = broadcast::channel(512);
        Self {
            broadcast_tx,
            sessions: Arc::new(RwLock::new(HashMap::new())),
            table_pin: Arc::new(RwLock::new(default_pin.to_string())),
            campaign_name: Arc::new(RwLock::new(default_campaign_name.to_string())),
        }
    }

    pub async fn active_session_count(&self) -> usize {
        self.sessions.read().await.len()
    }

    pub fn broadcast(&self, msg: CompanionServerMsg) {
        let _ = self.broadcast_tx.send(msg);
    }
}

// ── 3. WebSocket Handshake & 5-Second Quarantine Handler ─────────────────────

fn is_authorized_dm_network_request(headers: &axum::http::HeaderMap, state: &AppState) -> bool {
    if let Some(auth_hdr) = headers
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
    {
        if let Some(token) = auth_hdr.strip_prefix("Bearer ").map(str::trim) {
            if let Ok(sub) = state.verify_token(token) {
                if sub == "dm-session" {
                    return true;
                }
            }
        }
    }

    let has_non_loopback_forwarded = ["x-forwarded-for", "x-real-ip"].iter().any(|name| {
        headers
            .get(*name)
            .and_then(|v| v.to_str().ok())
            .map(|raw| {
                raw.split(',')
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .any(|ip| !crate::server::routes::ws::is_loopback_host(ip))
            })
            .unwrap_or(false)
    });
    if has_non_loopback_forwarded {
        return false;
    }

    let host_is_loopback = headers
        .get(axum::http::header::HOST)
        .and_then(|v| v.to_str().ok())
        .map(crate::server::routes::ws::is_loopback_host)
        .unwrap_or(false);
    if !host_is_loopback {
        return false;
    }

    if let Some(origin) = headers
        .get(axum::http::header::ORIGIN)
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if !crate::server::routes::ws::is_allowed_ws_origin(headers) {
            return false;
        }
        let lower = origin.to_ascii_lowercase();
        let origin_host = lower
            .strip_prefix("https://")
            .or_else(|| lower.strip_prefix("http://"))
            .or_else(|| lower.strip_prefix("tauri://"))
            .and_then(|rest| rest.split('/').next())
            .unwrap_or("");
        return lower.starts_with("tauri://localhost")
            || lower.starts_with("https://tauri.localhost")
            || lower.starts_with("http://tauri.localhost")
            || crate::server::routes::ws::is_loopback_host(origin_host);
    }

    true
}

fn is_entity_owned_by_session(
    conn: &rusqlite::Connection,
    session: &CompanionSession,
    target_id: &str,
    target_name: Option<&str>,
) -> bool {
    if session.role.is_dm() {
        return true;
    }
    if session.role == ClientRole::Spectator {
        return false;
    }

    let target_trimmed = target_id.trim();
    if session.owner_ids.iter().any(|oid| {
        oid.eq_ignore_ascii_case(target_trimmed)
            || target_name.is_some_and(|n| oid.eq_ignore_ascii_case(n.trim()))
    }) {
        return true;
    }

    if let Some(cname) = target_name.map(str::trim).filter(|s| !s.is_empty()) {
        if let Ok(resolved_cid) = conn.query_row(
            "SELECT id FROM characters WHERE id = ?1 OR lower(name) = lower(?2) LIMIT 1",
            rusqlite::params![target_trimmed, cname],
            |r| r.get::<_, String>(0),
        ) {
            if session
                .owner_ids
                .iter()
                .any(|oid| oid.eq_ignore_ascii_case(&resolved_cid))
            {
                return true;
            }
        }
    } else if let Ok(resolved_cid) = conn.query_row(
        "SELECT id FROM characters WHERE id = ?1 OR lower(name) = lower(?1) LIMIT 1",
        rusqlite::params![target_trimmed],
        |r| r.get::<_, String>(0),
    ) {
        if session
            .owner_ids
            .iter()
            .any(|oid| oid.eq_ignore_ascii_case(&resolved_cid))
        {
            return true;
        }
    }

    let owners_json: Option<String> = conn
        .query_row(
            "SELECT owner_ids_json FROM active_combatants WHERE token_id = ?1 OR id = ?1 LIMIT 1",
            rusqlite::params![target_trimmed],
            |r| r.get(0),
        )
        .ok();
    if let Some(raw) = owners_json {
        if let Ok(db_owners) = serde_json::from_str::<Vec<String>>(&raw) {
            return db_owners.iter().any(|owner| {
                owner == &session.session_id
                    || owner == &session.device_name
                    || session.owner_ids.iter().any(|oid| oid == owner)
            });
        }
    }

    false
}

/// Upgrades incoming HTTP connection to WebSocket at `/ws/companion`.
pub async fn companion_ws_handler(
    ws: WebSocketUpgrade,
    headers: axum::http::HeaderMap,
    State(state): State<AppState>,
) -> Response {
    if !crate::server::routes::ws::is_allowed_ws_origin(&headers) {
        use axum::response::IntoResponse;
        return (
            axum::http::StatusCode::FORBIDDEN,
            "Forbidden WebSocket origin",
        )
            .into_response();
    }
    ws.on_upgrade(|socket| handle_companion_socket(socket, state))
}

async fn handle_companion_socket(socket: WebSocket, state: AppState) {
    let (mut sender, mut receiver) = socket.split();

    // ── Phase 1: Unauthenticated Quarantine (5-second timeout) ───────────────
    let quarantine_timeout = Duration::from_secs(5);
    let auth_attempt = timeout(quarantine_timeout, async {
        while let Some(msg_result) = receiver.next().await {
            match msg_result {
                Ok(Message::Text(text)) => {
                    if let Ok(client_msg) = serde_json::from_str::<CompanionClientMsg>(&text) {
                        return Some(client_msg);
                    }
                }
                Ok(Message::Close(_)) => return None,
                Err(_) => return None,
                _ => {}
            }
        }
        None
    })
    .await;

    // Evaluate quarantine result
    let (pin, device_name, role_raw) = match auth_attempt {
        Ok(Some(CompanionClientMsg::Auth {
            pin,
            device_name,
            role,
        })) => (pin, device_name, role),
        Ok(Some(_)) => {
            // First message was NOT an Auth frame
            let err_frame = CompanionServerMsg::AuthError {
                reason: "Authentication required: First frame must be Auth".to_string(),
            };
            if let Ok(json) = serde_json::to_string(&err_frame) {
                let _ = sender.send(Message::Text(json)).await;
            }
            let _ = sender.close().await;
            return;
        }
        Ok(None) => {
            // Socket closed cleanly by client before auth
            return;
        }
        Err(_) => {
            // Quarantine timeout expired (no Auth within 5 seconds)
            let err_frame = CompanionServerMsg::AuthError {
                reason: "Quarantine timeout: Table PIN was not supplied within 5 seconds"
                    .to_string(),
            };
            if let Ok(json) = serde_json::to_string(&err_frame) {
                let _ = sender.send(Message::Text(json)).await;
            }
            let _ = sender.close().await;
            return;
        }
    };

    // ── Phase 2: Table PIN Verification ──────────────────────────────────────
    let trimmed_pin = pin.trim();
    let matched_character: Option<(String, String)> = {
        let conn = state.db.lock().await;
        conn.query_row(
            "SELECT id, name FROM characters WHERE pin = ?1 LIMIT 1",
            rusqlite::params![trimmed_pin],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
        )
        .ok()
    };

    let active_pin = state.companion_hub.table_pin.read().await.clone();
    let is_pin_valid =
        !trimmed_pin.is_empty() && (trimmed_pin == active_pin || matched_character.is_some());

    if !is_pin_valid {
        let err_frame = CompanionServerMsg::AuthError {
            reason: "Invalid Table PIN".to_string(),
        };
        if let Ok(json) = serde_json::to_string(&err_frame) {
            let _ = sender.send(Message::Text(json)).await;
        }
        let _ = sender.close().await;
        return;
    }

    // ── Phase 3: Socket Promotion & Registration ─────────────────────────────
    let session_id = generate_session_id();
    let campaign_name = state.companion_hub.campaign_name.read().await.clone();

    let requested_role = ClientRole::from_str(&role_raw);
    // PIN authentication on /ws/companion may never self-grant OwnerDm/AssistantDm privileges.
    let role = match requested_role {
        ClientRole::Spectator => ClientRole::Spectator,
        _ => ClientRole::Player,
    };
    let mut owner_ids = Vec::new();
    let (auth_character_id, auth_character_name) = match matched_character {
        Some((cid, cname)) => {
            owner_ids.push(cid.clone());
            (Some(cid), Some(cname))
        }
        None => (None, None),
    };

    let session = CompanionSession {
        session_id: session_id.clone(),
        device_name: device_name.clone(),
        role: role.clone(),
        owner_ids,
        connected_at: current_unix_secs(),
    };

    state
        .companion_hub
        .sessions
        .write()
        .await
        .insert(session_id.clone(), session);

    // Send AuthSuccess confirmation
    let success_frame = CompanionServerMsg::AuthSuccess {
        session_id: session_id.clone(),
        campaign_name,
        character_id: auth_character_id.clone(),
        character_name: auth_character_name.clone(),
    };
    if let Ok(json) = serde_json::to_string(&success_frame) {
        if sender.send(Message::Text(json)).await.is_err() {
            state
                .companion_hub
                .sessions
                .write()
                .await
                .remove(&session_id);
            return;
        }
    }

    // Send initial StagingCurtain state
    let initial_curtain = state
        .curtain_active
        .load(std::sync::atomic::Ordering::Relaxed);
    let curtain_frame = CompanionServerMsg::StagingCurtain {
        active: initial_curtain,
    };
    if let Ok(json) = serde_json::to_string(&curtain_frame) {
        let _ = sender.send(Message::Text(json)).await;
    }

    // Send initial CombatantSync snapshot filtered for client role
    let initial_combatants = {
        let conn = state.db.lock().await;
        load_initial_combatants(&conn, auth_character_id.as_deref(), role.is_dm())
    };
    let sync_frame = CompanionServerMsg::CombatantSync {
        combatants: initial_combatants,
    };
    if let Ok(json) = serde_json::to_string(&sync_frame) {
        let _ = sender.send(Message::Text(json)).await;
    }

    // ── Phase 4: Bi-directional Message Forwarding & Broadcast ───────────────
    let mut rx = state.companion_hub.broadcast_tx.subscribe();
    let (client_tx, mut client_rx) = tokio::sync::mpsc::channel::<CompanionServerMsg>(32);

    // Outbound server message forwarding task with player-side secret & whisper filtering
    let sessions_send = Arc::clone(&state.companion_hub.sessions);
    let session_id_send = session_id.clone();
    let device_name_send = device_name.clone();
    let auth_char_id_send = auth_character_id.clone();
    let auth_char_name_send = auth_character_name.clone();
    let fallback_role_send = role.clone();
    let mut send_task = tokio::spawn(async move {
        loop {
            tokio::select! {
                direct_msg = client_rx.recv() => {
                    match direct_msg {
                        Some(msg) => {
                            if let Ok(json) = serde_json::to_string(&msg) {
                                if sender.send(Message::Text(json)).await.is_err() {
                                    break;
                                }
                            }
                        }
                        None => break,
                    }
                }
                res = rx.recv() => {
                    match res {
                        Ok(msg) => {
                            let current_role = sessions_send
                                .read()
                                .await
                                .get(&session_id_send)
                                .map(|s| s.role.clone())
                                .unwrap_or_else(|| fallback_role_send.clone());

                            let outbound = match msg {
                                CompanionServerMsg::Chat { ref message } => {
                                    let identity_id = auth_char_id_send
                                        .as_deref()
                                        .unwrap_or(session_id_send.as_str());
                                    let identity_name = auth_char_name_send
                                        .as_deref()
                                        .unwrap_or(device_name_send.as_str());
                                    if crate::server::routes::ws::can_client_receive_chat_message(
                                        message,
                                        current_role.is_dm(),
                                        Some(identity_id),
                                        Some(identity_name),
                                    ) {
                                        Some(msg)
                                    } else {
                                        None
                                    }
                                }
                                CompanionServerMsg::CombatantSync { combatants }
                                    if !current_role.is_dm() =>
                                {
                                    let filtered: Vec<CombatantSummary> = combatants
                                        .into_iter()
                                        .filter(|c| {
                                            if c.is_player {
                                                return true;
                                            }
                                            let name_lower = c.name.to_lowercase();
                                            !name_lower.contains("(hidden)")
                                                && !name_lower.contains("[secret]")
                                                && !c
                                                    .conditions
                                                    .iter()
                                                    .any(|cond| cond.eq_ignore_ascii_case("invisible"))
                                        })
                                        .collect();
                                    Some(CompanionServerMsg::CombatantSync {
                                        combatants: filtered,
                                    })
                                }
                                other => Some(other),
                            };

                            if let Some(m) = outbound {
                                if let Ok(json) = serde_json::to_string(&m) {
                                    if sender.send(Message::Text(json)).await.is_err() {
                                        break;
                                    }
                                }
                            }
                        }
                        Err(tokio::sync::broadcast::error::RecvError::Lagged(count)) => {
                            eprintln!("[companion_ws] Client lagged, skipped {} messages", count);
                            continue;
                        }
                        Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                    }
                }
            }
        }
    });

    // Inbound client message loop
    let hub_clone = state.companion_hub.clone();
    let ws_sender_clone = state.ws_sender.clone();
    let db_clone = state.db.clone();
    let session_id_clone = session_id.clone();
    let sessions_clone = Arc::clone(&state.companion_hub.sessions);

    let mut recv_task = tokio::spawn(async move {
        while let Some(Ok(msg)) = receiver.next().await {
            match msg {
                Message::Text(text) => {
                    if let Ok(client_msg) = serde_json::from_str::<CompanionClientMsg>(&text) {
                        match client_msg {
                            CompanionClientMsg::Heartbeat => {
                                // Unicast Ping acknowledgement only to requesting socket
                                let _ = client_tx.send(CompanionServerMsg::Ping).await;
                            }
                            CompanionClientMsg::RollDice {
                                expression,
                                character_name,
                            } => {
                                let validated_expr = match validate_dice_expression(&expression) {
                                    Ok(v) => v,
                                    Err(err) => {
                                        let _ = client_tx
                                            .send(CompanionServerMsg::AuthWarning {
                                                reason: format!(
                                                    "Rejected invalid dice expression: {}",
                                                    err
                                                ),
                                                token_id: None,
                                            })
                                            .await;
                                        continue;
                                    }
                                };
                                let (total, breakdown) = roll_dice_expression(&validated_expr);
                                let roll_id = format!("roll-{}", current_unix_nanos());
                                let seed = (current_unix_nanos() & 0xFFFFFFFFFFFFFFFF) as u64;

                                let count = validated_expr
                                    .split('d')
                                    .next()
                                    .and_then(|s| s.trim().parse::<usize>().ok())
                                    .unwrap_or(1)
                                    .clamp(1, 8);

                                let mut vectors = Vec::with_capacity(count);
                                let mut rng_state = seed;
                                for _ in 0..count {
                                    rng_state ^= rng_state << 13;
                                    rng_state ^= rng_state >> 7;
                                    rng_state ^= rng_state << 17;
                                    let x = ((rng_state % 1000) as f32 / 1000.0) * 0.6 - 0.3;
                                    rng_state ^= rng_state << 13;
                                    let y = ((rng_state % 1000) as f32 / 1000.0) * 0.4 + 0.3;
                                    rng_state ^= rng_state >> 17;
                                    let angle = ((rng_state % 360) as f32).to_radians();
                                    rng_state ^= rng_state << 7;
                                    let velocity =
                                        10.0 + ((rng_state % 1000) as f32 / 1000.0) * 8.0;
                                    vectors.push(DiceTrajectoryVector {
                                        x,
                                        y,
                                        angle,
                                        velocity,
                                    });
                                }

                                // Broadcast to all mobile companion sessions
                                hub_clone.broadcast(CompanionServerMsg::DiceResult {
                                    roll_id: roll_id.clone(),
                                    roller: character_name.clone(),
                                    expression: expression.clone(),
                                    total,
                                    breakdown,
                                    seed,
                                    vectors: vectors.clone(),
                                });

                                // Also notify desktop VTT via primary ws_sender
                                let _ = ws_sender_clone.send(WsEvent::DiceRoll {
                                    character_id: character_name,
                                    formula: expression,
                                    result: total,
                                    is_critical: total == 20,
                                    seed: Some(seed),
                                    vectors: Some(vectors),
                                });
                            }
                            CompanionClientMsg::UpdateHp {
                                entity_id,
                                current_hp,
                                temp_hp,
                                delta,
                            } => {
                                let sess_opt =
                                    sessions_clone.read().await.get(&session_id_clone).cloned();
                                let Some(sess) = sess_opt else {
                                    continue;
                                };
                                if !sess.role.can_mutate_canvas() {
                                    let _ = client_tx
                                        .send(CompanionServerMsg::AuthWarning {
                                            reason: format!(
                                                "Role '{}' is not authorised to update HP",
                                                sess.role
                                            ),
                                            token_id: Some(entity_id),
                                        })
                                        .await;
                                    continue;
                                }

                                let (resolved_id, next_hp, next_temp, summary) = {
                                    let conn = db_clone.lock().await;
                                    if !sess.role.is_dm()
                                        && !sess.owner_ids.is_empty()
                                        && !is_entity_owned_by_session(
                                            &conn, &sess, &entity_id, None,
                                        )
                                    {
                                        drop(conn);
                                        let _ = client_tx
                                            .send(CompanionServerMsg::AuthWarning {
                                                reason: format!(
                                                    "Not authorised to mutate HP for '{}'",
                                                    entity_id
                                                ),
                                                token_id: Some(entity_id),
                                            })
                                            .await;
                                        continue;
                                    }
                                    persist_companion_hp_update(
                                        &conn, &entity_id, current_hp, temp_hp, delta,
                                    )
                                };

                                let _ = ws_sender_clone.send(WsEvent::HpUpdate {
                                    character_id: resolved_id,
                                    current_hp: next_hp,
                                    temp_hp: next_temp,
                                });
                                hub_clone.broadcast(CompanionServerMsg::CombatantSync {
                                    combatants: vec![summary],
                                });
                            }
                            CompanionClientMsg::Handout {
                                id,
                                title,
                                content,
                                image_url,
                            } => {
                                let my_role = sessions_clone
                                    .read()
                                    .await
                                    .get(&session_id_clone)
                                    .map(|s| s.role.clone())
                                    .unwrap_or(ClientRole::Spectator);
                                if !my_role.is_dm() {
                                    let _ = client_tx
                                        .send(CompanionServerMsg::AuthWarning {
                                            reason: "Only DM/OwnerDm can broadcast handouts"
                                                .to_string(),
                                            token_id: None,
                                        })
                                        .await;
                                    continue;
                                }
                                hub_clone.broadcast(CompanionServerMsg::Handout {
                                    id: id.clone(),
                                    title: title.clone(),
                                    content: content.clone(),
                                    image_url: image_url.clone(),
                                });
                                let _ = ws_sender_clone.send(WsEvent::Handout {
                                    id,
                                    title,
                                    content,
                                    image_url,
                                });
                            }
                            CompanionClientMsg::CharacterSync {
                                character_id,
                                character_name,
                                current_hp,
                                temp_hp,
                                spell_slots,
                                inventory,
                                currency,
                            } => {
                                let sess_opt =
                                    sessions_clone.read().await.get(&session_id_clone).cloned();
                                let Some(sess) = sess_opt else {
                                    continue;
                                };
                                if !sess.role.can_mutate_canvas() {
                                    let _ = client_tx
                                        .send(CompanionServerMsg::AuthWarning {
                                            reason: format!(
                                                "Role '{}' is not authorised to sync characters",
                                                sess.role
                                            ),
                                            token_id: character_id,
                                        })
                                        .await;
                                    continue;
                                }
                                let (resolved_id, resolved_name, resolved_hp, resolved_temp) = {
                                    let conn = db_clone.lock().await;
                                    let target_key = character_id
                                        .as_deref()
                                        .filter(|s| !s.trim().is_empty())
                                        .unwrap_or(character_name.as_str());
                                    if !sess.role.is_dm()
                                        && !sess.owner_ids.is_empty()
                                        && !is_entity_owned_by_session(
                                            &conn,
                                            &sess,
                                            target_key,
                                            Some(&character_name),
                                        )
                                    {
                                        drop(conn);
                                        let _ = client_tx
                                            .send(CompanionServerMsg::AuthWarning {
                                                reason: format!(
                                                    "Not authorised to sync character '{}'",
                                                    target_key
                                                ),
                                                token_id: character_id,
                                            })
                                            .await;
                                        continue;
                                    }
                                    persist_companion_character_sync(
                                        &conn,
                                        character_id.as_deref(),
                                        &character_name,
                                        current_hp,
                                        temp_hp,
                                        spell_slots.as_ref(),
                                        inventory.as_ref(),
                                        currency.as_ref(),
                                    )
                                };

                                if let Some(hp) = resolved_hp {
                                    let _ = ws_sender_clone.send(WsEvent::HpUpdate {
                                        character_id: resolved_id.clone(),
                                        current_hp: hp,
                                        temp_hp: resolved_temp.unwrap_or(0),
                                    });
                                }

                                let _ = ws_sender_clone.send(WsEvent::CharacterSync {
                                    character_id: resolved_id.clone(),
                                    character_name: resolved_name.clone(),
                                    current_hp: resolved_hp,
                                    temp_hp: resolved_temp,
                                    spell_slots: spell_slots.clone(),
                                    inventory: inventory.clone(),
                                    currency: currency.clone(),
                                });

                                hub_clone.broadcast(CompanionServerMsg::CharacterSync {
                                    character_id: resolved_id,
                                    character_name: resolved_name,
                                    current_hp: resolved_hp,
                                    temp_hp: resolved_temp,
                                    spell_slots,
                                    inventory,
                                    currency,
                                });
                            }
                            CompanionClientMsg::ApplyDamage {
                                target_entity_id,
                                amount,
                                modifier,
                            } => {
                                let sess_opt =
                                    sessions_clone.read().await.get(&session_id_clone).cloned();
                                let Some(sess) = sess_opt else {
                                    continue;
                                };
                                if !sess.role.can_mutate_canvas() {
                                    let _ = client_tx
                                        .send(CompanionServerMsg::AuthWarning {
                                            reason: format!(
                                                "Role '{}' is not authorised to apply damage",
                                                sess.role
                                            ),
                                            token_id: Some(target_entity_id),
                                        })
                                        .await;
                                    continue;
                                }
                                if !sess.role.is_dm() && !sess.owner_ids.is_empty() {
                                    let conn = db_clone.lock().await;
                                    if !is_entity_owned_by_session(
                                        &conn,
                                        &sess,
                                        &target_entity_id,
                                        None,
                                    ) {
                                        drop(conn);
                                        let _ = client_tx
                                            .send(CompanionServerMsg::AuthWarning {
                                                reason: format!(
                                                    "Not authorised to mutate target '{}'",
                                                    target_entity_id
                                                ),
                                                token_id: Some(target_entity_id),
                                            })
                                            .await;
                                        continue;
                                    }
                                }
                                // 1. Calculate effective delta HP based on modifier
                                // "half": reduces HP by amount / 2
                                // "double": reduces HP by amount * 2
                                // "heal": increases HP by amount
                                // "full": reduces HP by amount
                                let mod_str = modifier.to_lowercase();
                                let delta_hp = if mod_str == "heal" {
                                    amount.abs()
                                } else if mod_str == "half" {
                                    -(amount.abs() / 2)
                                } else if mod_str == "double" || mod_str == "crit" {
                                    -(amount.abs() * 2)
                                } else {
                                    // "full" or default
                                    -amount.abs()
                                };

                                // 2. Mutate HP in database (characters or active_combatants)
                                let mut final_name = target_entity_id.clone();
                                let mut final_current_hp = 0;
                                let mut final_max_hp = 100;
                                let mut final_temp_hp = 0;
                                let mut final_ac = 10;
                                let mut final_init = 10;
                                let mut final_is_player = true;
                                let mut final_conditions: Vec<String> = Vec::new();

                                {
                                    let conn = db_clone.lock().await;
                                    // Check if target is in active_combatants
                                    type CombatantRowTuple =
                                        (String, i32, i32, i32, i32, i32, bool, String);
                                    let combatant_row: Option<CombatantRowTuple> = conn
                                        .query_row(
                                            "SELECT name, hp_current, hp_max, temp_hp, ac, initiative, is_monster, conditions_json FROM active_combatants WHERE id = ?1 OR token_id = ?1",
                                            rusqlite::params![target_entity_id],
                                            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?)),
                                        )
                                        .ok();

                                    if let Some((
                                        c_name,
                                        hp_curr,
                                        hp_max,
                                        temp_hp,
                                        ac,
                                        init,
                                        is_monster,
                                        cond_json,
                                    )) = combatant_row
                                    {
                                        final_name = c_name;
                                        final_max_hp = hp_max;
                                        final_temp_hp = temp_hp;
                                        final_ac = ac;
                                        final_init = init;
                                        final_is_player = !is_monster;
                                        final_conditions =
                                            serde_json::from_str(&cond_json).unwrap_or_default();
                                        final_current_hp = (hp_curr + delta_hp).clamp(0, hp_max);
                                        if let Err(err) = conn.execute(
                                            "UPDATE active_combatants SET hp_current = ?1 WHERE id = ?2 OR token_id = ?2",
                                            rusqlite::params![final_current_hp, target_entity_id],
                                        ) {
                                            eprintln!("[companion_ws] Failed to persist active_combatants HP for '{}': {}", target_entity_id, err);
                                        }
                                    } else {
                                        // Check if target is a character
                                        let char_row: Option<(String, i32, i32, i32, i32)> = conn
                                            .query_row(
                                                "SELECT name, current_hp, max_hp, temp_hp, base_ac FROM characters WHERE id = ?1 OR name = ?1",
                                                rusqlite::params![target_entity_id],
                                                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
                                            )
                                            .ok();

                                        if let Some((ch_name, hp_curr, hp_max, temp_hp, base_ac)) =
                                            char_row
                                        {
                                            final_name = ch_name;
                                            final_max_hp = hp_max;
                                            final_temp_hp = temp_hp;
                                            final_ac = base_ac;
                                            final_is_player = true;
                                            final_current_hp =
                                                (hp_curr + delta_hp).clamp(0, hp_max);
                                            if let Err(err) = conn.execute(
                                                "UPDATE characters SET current_hp = ?1 WHERE id = ?2 OR name = ?2",
                                                rusqlite::params![final_current_hp, target_entity_id],
                                            ) {
                                                eprintln!("[companion_ws] Failed to persist characters HP for '{}': {}", target_entity_id, err);
                                            }
                                        }
                                    }
                                }

                                // 3. Broadcast updated state to desktop VTT
                                let _ = ws_sender_clone.send(WsEvent::HpUpdate {
                                    character_id: target_entity_id.clone(),
                                    current_hp: final_current_hp,
                                    temp_hp: final_temp_hp,
                                });

                                // 4. Broadcast updated combatant state via CompanionServerMsg::CombatantSync
                                hub_clone.broadcast(CompanionServerMsg::CombatantSync {
                                    combatants: vec![CombatantSummary {
                                        id: target_entity_id.clone(),
                                        name: final_name.clone(),
                                        hp: final_current_hp,
                                        max_hp: final_max_hp,
                                        temp_hp: final_temp_hp,
                                        ac: final_ac,
                                        initiative: final_init,
                                        is_player: final_is_player,
                                        conditions: final_conditions.clone(),
                                    }],
                                });

                                // 5. Check if target was concentrating and took damage
                                if delta_hp < 0
                                    && final_conditions
                                        .iter()
                                        .any(|c| c.eq_ignore_ascii_case("Concentrating"))
                                {
                                    let damage_taken = delta_hp.abs();
                                    let dc = std::cmp::max(10, damage_taken / 2);

                                    hub_clone.broadcast(
                                        CompanionServerMsg::ConcentrationCheckRequired {
                                            entity_id: target_entity_id.clone(),
                                            entity_name: final_name.clone(),
                                            dc,
                                            damage_taken,
                                        },
                                    );

                                    let _ =
                                        ws_sender_clone.send(WsEvent::ConcentrationCheckRequired {
                                            entity_id: target_entity_id.clone(),
                                            entity_name: final_name.clone(),
                                            dc,
                                            damage_taken,
                                        });
                                }
                            }
                            CompanionClientMsg::DropConcentration { entity_id } => {
                                let sess_opt =
                                    sessions_clone.read().await.get(&session_id_clone).cloned();
                                let Some(sess) = sess_opt else {
                                    continue;
                                };
                                if !sess.role.can_mutate_canvas() {
                                    let _ = client_tx
                                        .send(CompanionServerMsg::AuthWarning {
                                            reason: format!(
                                                "Role '{}' is not authorised to drop concentration",
                                                sess.role
                                            ),
                                            token_id: Some(entity_id),
                                        })
                                        .await;
                                    continue;
                                }
                                let conn = db_clone.lock().await;
                                if !sess.role.is_dm()
                                    && !sess.owner_ids.is_empty()
                                    && !is_entity_owned_by_session(&conn, &sess, &entity_id, None)
                                {
                                    drop(conn);
                                    let _ = client_tx
                                        .send(CompanionServerMsg::AuthWarning {
                                            reason: format!(
                                                "Not authorised to drop concentration for '{}'",
                                                entity_id
                                            ),
                                            token_id: Some(entity_id),
                                        })
                                        .await;
                                    continue;
                                }
                                let row: Option<CharacterPinRow> = conn
                                    .query_row(
                                        "SELECT name, hp_current, hp_max, temp_hp, ac, initiative, is_monster, conditions_json FROM active_combatants WHERE id = ?1 OR token_id = ?1",
                                        rusqlite::params![entity_id],
                                        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?)),
                                    )
                                    .ok();

                                if let Some((
                                    c_name,
                                    hp_curr,
                                    hp_max,
                                    temp_hp,
                                    ac,
                                    init,
                                    is_monster,
                                    cond_json,
                                )) = row
                                {
                                    let mut conds: Vec<String> =
                                        serde_json::from_str(&cond_json).unwrap_or_default();
                                    conds.retain(|c| !c.eq_ignore_ascii_case("Concentrating"));
                                    let new_cond_json = serde_json::to_string(&conds)
                                        .unwrap_or_else(|_| "[]".to_string());
                                    if let Err(err) = conn.execute(
                                        "UPDATE active_combatants SET conditions_json = ?1 WHERE id = ?2 OR token_id = ?2",
                                        rusqlite::params![new_cond_json, entity_id],
                                    ) {
                                        eprintln!("[companion_ws] Failed to clear concentration for '{}': {}", entity_id, err);
                                    }

                                    hub_clone.broadcast(CompanionServerMsg::CombatantSync {
                                        combatants: vec![CombatantSummary {
                                            id: entity_id.clone(),
                                            name: c_name,
                                            hp: hp_curr,
                                            max_hp: hp_max,
                                            temp_hp,
                                            ac,
                                            initiative: init,
                                            is_player: !is_monster,
                                            conditions: conds,
                                        }],
                                    });
                                }
                            }
                            CompanionClientMsg::PingPoint {
                                x,
                                y,
                                color,
                                sender_name,
                            } => {
                                hub_clone.broadcast(CompanionServerMsg::PingPoint {
                                    x,
                                    y,
                                    color: color.clone(),
                                    sender_name: sender_name.clone(),
                                });
                                let _ = ws_sender_clone.send(WsEvent::PingPoint {
                                    x,
                                    y,
                                    color,
                                    sender_name,
                                });
                            }
                            CompanionClientMsg::Chat { message } => {
                                // Broadcast to all companion devices
                                hub_clone.broadcast(CompanionServerMsg::Chat {
                                    message: message.clone(),
                                });
                                // Forward to desktop VTT
                                let _ = ws_sender_clone.send(WsEvent::ChatMessage { message });
                            }
                            CompanionClientMsg::Auth { .. } => {
                                // Redundant auth frames ignored after handshake
                            }

                            // ── Role-gated: Token Position Update ────────────
                            CompanionClientMsg::UpdateTokenPosition {
                                token_id,
                                x,
                                y,
                                owner_ids: _,
                            } => {
                                let sess_opt =
                                    sessions_clone.read().await.get(&session_id_clone).cloned();
                                let Some(sess) = sess_opt else {
                                    continue;
                                };
                                let allowed = {
                                    let conn = db_clone.lock().await;
                                    is_entity_owned_by_session(&conn, &sess, &token_id, None)
                                };

                                if allowed {
                                    let _ = ws_sender_clone.send(WsEvent::TokenMove {
                                        id: token_id,
                                        x,
                                        y,
                                    });
                                } else {
                                    let _ = client_tx
                                        .send(CompanionServerMsg::AuthWarning {
                                            reason: format!(
                                                "Role '{}' is not authorised to move token '{}'",
                                                sess.role, token_id
                                            ),
                                            token_id: Some(token_id),
                                        })
                                        .await;
                                }
                            }

                            // ── DM-only: Promote session role ─────────────────
                            CompanionClientMsg::PromoteRole {
                                target_session_id,
                                new_role,
                            } => {
                                let sessions_guard = sessions_clone.read().await;
                                let my_role = sessions_guard
                                    .get(&session_id_clone)
                                    .map(|s| s.role.clone())
                                    .unwrap_or(ClientRole::Spectator);
                                drop(sessions_guard);

                                if my_role.is_dm() {
                                    let typed = ClientRole::from_str(&new_role);
                                    // OwnerDm cannot be granted over WS (only set at auth)
                                    if typed != ClientRole::OwnerDm {
                                        let mut sg = sessions_clone.write().await;
                                        if let Some(sess) = sg.get_mut(&target_session_id) {
                                            sess.role = typed;
                                        }
                                        drop(sg);
                                        hub_clone.broadcast(CompanionServerMsg::RoleUpdated {
                                            session_id: target_session_id,
                                            new_role,
                                        });
                                    }
                                } else {
                                    let _ = client_tx
                                        .send(CompanionServerMsg::AuthWarning {
                                            reason: "Only DM/OwnerDm can promote roles".to_string(),
                                            token_id: None,
                                        })
                                        .await;
                                }
                            }

                            // ── DM-only: Assign token owner_ids ──────────────
                            CompanionClientMsg::AssignTokenOwner {
                                token_id,
                                owner_ids,
                            } => {
                                let sessions_guard = sessions_clone.read().await;
                                let my_role = sessions_guard
                                    .get(&session_id_clone)
                                    .map(|s| s.role.clone())
                                    .unwrap_or(ClientRole::Spectator);
                                drop(sessions_guard);

                                if my_role.is_dm() {
                                    // Persist to SQLite and forward to VTT
                                    let owner_json =
                                        serde_json::to_string(&owner_ids).unwrap_or_default();
                                    {
                                        let conn = db_clone.lock().await;
                                        if let Err(err) = conn.execute(
                                            "UPDATE active_combatants SET owner_ids_json = ?1 WHERE token_id = ?2",
                                            rusqlite::params![owner_json, token_id],
                                        ) {
                                            eprintln!("[companion_ws] Failed to persist token owners for '{}': {}", token_id, err);
                                        }
                                    }
                                    let _ = ws_sender_clone.send(WsEvent::TokenOwnerAssigned {
                                        token_id,
                                        owner_ids,
                                    });
                                } else {
                                    let _ = client_tx
                                        .send(CompanionServerMsg::AuthWarning {
                                            reason: "Only DM/OwnerDm can assign token ownership"
                                                .to_string(),
                                            token_id: Some(token_id),
                                        })
                                        .await;
                                }
                            }
                        }
                    }
                }
                Message::Close(_) => break,
                _ => {}
            }
        }
    });

    // Wait until either sending or receiving finishes
    tokio::select! {
        _ = (&mut send_task) => recv_task.abort(),
        _ = (&mut recv_task) => send_task.abort(),
    };

    // Clean up session on disconnect
    state
        .companion_hub
        .sessions
        .write()
        .await
        .remove(&session_id);

    // Release all token leases held by this companion session and notify all clients
    let released_tokens =
        crate::state::lease::release_all_for_user(&state.lease_map, &session_id).await;
    for token_id in released_tokens {
        let _ = state
            .ws_sender
            .send(crate::server::routes::ws::WsEvent::LeaseReleased {
                token_id: token_id.clone(),
            });
        state
            .companion_hub
            .broadcast(CompanionServerMsg::LeaseReleased { token_id });
    }
}

// ── 4. Lightweight LAN Discovery & Configuration Endpoints ──────────────────

/// GET /api/companion/status
pub async fn get_companion_status(State(state): State<AppState>) -> Json<CompanionStatusResponse> {
    let campaign_name = state.companion_hub.campaign_name.read().await.clone();
    let active_sessions = state.companion_hub.active_session_count().await;

    Json(CompanionStatusResponse {
        status: "ready".to_string(),
        version: "1.0.0".to_string(),
        campaign_name,
        active_sessions,
    })
}

/// POST /api/companion/config
pub fn validate_table_pin(pin: &str) -> Result<&str, &'static str> {
    let trimmed = pin.trim();
    if trimmed.len() == 4 && trimmed.bytes().all(|b| b.is_ascii_digit()) {
        Ok(trimmed)
    } else {
        Err("PIN must be exactly 4 numeric digits")
    }
}

pub async fn set_companion_config(
    State(state): State<AppState>,
    Json(payload): Json<CompanionConfigPayload>,
) -> (axum::http::StatusCode, Json<serde_json::Value>) {
    if let Some(ref pin) = payload.pin {
        match validate_table_pin(pin) {
            Ok(valid) => {
                *state.companion_hub.table_pin.write().await = valid.to_string();
            }
            Err(err) => {
                return (
                    axum::http::StatusCode::BAD_REQUEST,
                    Json(serde_json::json!({ "success": false, "error": err })),
                );
            }
        }
    }
    if let Some(name) = payload.campaign_name {
        *state.companion_hub.campaign_name.write().await = name;
    }
    let active_pin = state.companion_hub.table_pin.read().await.clone();
    (
        axum::http::StatusCode::OK,
        Json(serde_json::json!({ "success": true, "pin": active_pin })),
    )
}

/// Discover the host machine's primary non-loopback local IPv4 address.
pub fn get_local_ip() -> String {
    match std::net::UdpSocket::bind("0.0.0.0:0") {
        Ok(socket) => match socket.connect("8.8.8.8:80") {
            Ok(()) => socket
                .local_addr()
                .map(|a| a.ip().to_string())
                .unwrap_or_else(|_| "127.0.0.1".to_string()),
            Err(_) => "127.0.0.1".to_string(),
        },
        Err(_) => "127.0.0.1".to_string(),
    }
}

/// GET /api/companion/network-info
pub async fn get_companion_network_info(
    headers: axum::http::HeaderMap,
    State(state): State<AppState>,
) -> Result<Json<CompanionNetworkInfoResponse>, (axum::http::StatusCode, Json<serde_json::Value>)> {
    if !is_authorized_dm_network_request(&headers, &state) {
        return Err((
            axum::http::StatusCode::UNAUTHORIZED,
            Json(serde_json::json!({
                "error": "DM authentication required to view table PIN"
            })),
        ));
    }

    let host_ip = get_local_ip();
    let port = state.active_port();
    let active_pin = state.companion_hub.table_pin.read().await.clone();
    let connection_url = format!("http://{}:{}/mobile?pin={}", host_ip, port, active_pin);

    Ok(Json(CompanionNetworkInfoResponse {
        host_ip,
        port,
        active_pin,
        connection_url,
    }))
}

// ── Permission Matrix REST Endpoints ─────────────────────────────────────────

#[derive(Debug, Deserialize)]
pub struct PromoteRolePayload {
    pub new_role: String,
}

#[derive(Debug, Deserialize)]
pub struct AssignOwnersPayload {
    pub owner_ids: Vec<String>,
}

/// GET /api/companion/sessions — lists all active sessions (DM workstation use only)
pub async fn get_active_sessions(State(state): State<AppState>) -> Json<Vec<SessionSummary>> {
    let sessions = state.companion_hub.sessions.read().await;
    let list: Vec<SessionSummary> = sessions
        .values()
        .map(|s| SessionSummary {
            session_id: s.session_id.clone(),
            device_name: s.device_name.clone(),
            role: s.role.to_string(),
            connected_at: s.connected_at,
        })
        .collect();
    Json(list)
}

/// POST /api/companion/sessions/:session_id/promote
/// Body: { "new_role": "assistant_dm" | "player" | "spectator" }
pub async fn promote_session_role(
    State(state): State<AppState>,
    axum::extract::Path(session_id): axum::extract::Path<String>,
    Json(payload): Json<PromoteRolePayload>,
) -> Json<serde_json::Value> {
    let typed = ClientRole::from_str(&payload.new_role);
    if typed == ClientRole::OwnerDm {
        return Json(
            serde_json::json!({ "success": false, "error": "OwnerDm cannot be granted via REST" }),
        );
    }
    let mut sessions = state.companion_hub.sessions.write().await;
    if let Some(sess) = sessions.get_mut(&session_id) {
        sess.role = typed;
        state
            .companion_hub
            .broadcast(CompanionServerMsg::RoleUpdated {
                session_id: session_id.clone(),
                new_role: payload.new_role,
            });
        Json(serde_json::json!({ "success": true }))
    } else {
        Json(serde_json::json!({ "success": false, "error": "Session not found" }))
    }
}

/// POST /api/companion/tokens/:token_id/owners
/// Body: { "owner_ids": ["ses-xxx", "device-name-yyy"] }
pub async fn assign_token_owners(
    State(state): State<AppState>,
    axum::extract::Path(token_id): axum::extract::Path<String>,
    Json(payload): Json<AssignOwnersPayload>,
) -> Json<serde_json::Value> {
    let owner_json = serde_json::to_string(&payload.owner_ids).unwrap_or_default();
    {
        let conn = state.db.lock().await;
        if let Err(err) = conn.execute(
            "UPDATE active_combatants SET owner_ids_json = ?1 WHERE token_id = ?2",
            rusqlite::params![owner_json, token_id],
        ) {
            eprintln!(
                "[companion_hub] Failed to persist token owners for '{}': {}",
                token_id, err
            );
            return Json(serde_json::json!({
                "success": false,
                "error": format!("Failed to persist token owners: {}", err)
            }));
        }
    }
    let _ = state.ws_sender.send(WsEvent::TokenOwnerAssigned {
        token_id,
        owner_ids: payload.owner_ids,
    });
    Json(serde_json::json!({ "success": true }))
}

// ── Utilities & Dice Expression Evaluator ───────────────────────────────────

fn current_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

fn current_unix_nanos() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos()
}

fn generate_session_id() -> String {
    let nanos = current_unix_nanos();
    let rand = nanos % 10000;
    format!("ses-{}-{}", nanos / 1_000_000, rand)
}

/// Validates standard 5e dice notation (`[count]d<sides>[+/-mod]`, <= 64 chars, <= 16 terms).
pub fn validate_dice_expression(expr: &str) -> Result<String, &'static str> {
    let clean: String = expr
        .trim()
        .chars()
        .filter(|c| !c.is_ascii_whitespace())
        .collect();
    if clean.is_empty() || clean.len() > 64 {
        return Err("Dice expression must be 1..=64 characters");
    }
    if !clean
        .bytes()
        .all(|b| b.is_ascii_digit() || matches!(b, b'd' | b'D' | b'+' | b'-'))
    {
        return Err("Dice expression contains disallowed characters");
    }

    let normalized = clean.to_ascii_lowercase();
    let mut terms = 0usize;
    let mut idx = 0usize;
    let bytes = normalized.as_bytes();
    if matches!(bytes[0], b'+' | b'-') {
        idx = 1;
    }

    while idx < bytes.len() {
        let start = idx;
        while idx < bytes.len() && !matches!(bytes[idx], b'+' | b'-') {
            idx += 1;
        }
        let term = &normalized[start..idx];
        if term.is_empty() {
            return Err("Empty operator term in dice expression");
        }
        terms += 1;
        if terms > 16 {
            return Err("Too many terms in dice expression (max 16)");
        }

        if let Some((cnt_s, sides_s)) = term.split_once('d') {
            if sides_s.is_empty() || sides_s.contains('d') {
                return Err("Malformed die term");
            }
            let cnt: i32 = if cnt_s.is_empty() {
                1
            } else {
                cnt_s.parse().map_err(|_| "Invalid die count")?
            };
            let sides: i32 = sides_s.parse().map_err(|_| "Invalid die sides")?;
            if !(1..=100).contains(&cnt) || !(2..=1000).contains(&sides) {
                return Err("Die count (1..=100) or sides (2..=1000) out of range");
            }
        } else {
            let mod_val: i32 = term.parse().map_err(|_| "Invalid numeric modifier")?;
            if mod_val > 1000 {
                return Err("Numeric modifier out of range");
            }
        }

        if idx < bytes.len() {
            idx += 1;
            if idx == bytes.len() {
                return Err("Trailing operator in dice expression");
            }
        }
    }

    Ok(normalized)
}

/// Evaluates standard 5e dice notation (e.g., "1d20+5", "2d6+3", "1d20-1")
pub fn roll_dice_expression(expr: &str) -> (i32, String) {
    let clean = expr.trim().replace(' ', "");
    let mut total: i32 = 0;
    let mut parts: Vec<String> = Vec::new();

    let mut current_term = String::new();
    let mut is_negative = false;

    for ch in clean.chars() {
        if ch == '+' || ch == '-' {
            if !current_term.is_empty() {
                evaluate_term(&current_term, is_negative, &mut total, &mut parts);
                current_term.clear();
            }
            is_negative = ch == '-';
        } else {
            current_term.push(ch);
        }
    }

    if !current_term.is_empty() {
        evaluate_term(&current_term, is_negative, &mut total, &mut parts);
    }

    let breakdown = if parts.is_empty() {
        total.to_string()
    } else {
        parts.join(" + ").replace("+ -", "- ")
    };

    (total, breakdown)
}

fn evaluate_term(term: &str, is_negative: bool, total: &mut i32, parts: &mut Vec<String>) {
    let sign = if is_negative { -1 } else { 1 };
    if let Some((count_str, sides_str)) = term.split_once('d') {
        let count: i32 = count_str.parse().unwrap_or(1).clamp(1, 100);
        let sides: i32 = sides_str.parse().unwrap_or(20).max(1);

        let mut rolls = Vec::new();
        let mut sum = 0;
        for _ in 0..count {
            let roll = pseudo_rand_die(sides);
            rolls.push(roll.to_string());
            sum += roll;
        }

        *total += sum * sign;
        let roll_str = if is_negative {
            format!("-[{}]", rolls.join(","))
        } else {
            format!("[{}]", rolls.join(","))
        };
        parts.push(roll_str);
    } else if let Ok(val) = term.parse::<i32>() {
        let signed_val = val * sign;
        *total += signed_val;
        parts.push(signed_val.to_string());
    }
}

fn pseudo_rand_die(sides: i32) -> i32 {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .subsec_nanos();
    let rand = ((nanos.wrapping_mul(1103515245).wrapping_add(12345)) / 65536) % 32768;
    ((rand as i32) % sides) + 1
}

pub(crate) fn load_initial_combatants(
    conn: &rusqlite::Connection,
    matched_character_id: Option<&str>,
    is_dm: bool,
) -> Vec<CombatantSummary> {
    let mut combatants = Vec::new();
    let mut seen_ids = std::collections::HashSet::<String>::new();

    if let Ok(mut stmt) = conn.prepare(
        "SELECT id, name, hp_current, hp_max, temp_hp, ac, initiative, is_monster, conditions_json \
         FROM active_combatants ORDER BY initiative DESC",
    ) {
        if let Ok(rows) = stmt.query_map([], |r| {
            let id: String = r.get(0)?;
            let name: String = r.get(1)?;
            let hp: i32 = r.get(2)?;
            let max_hp: i32 = r.get(3)?;
            let temp_hp: i32 = r.get(4).unwrap_or(0);
            let ac: i32 = r.get(5).unwrap_or(10);
            let initiative: i32 = r.get(6).unwrap_or(0);
            let is_monster: bool = r.get(7).unwrap_or(false);
            let cond_json: String = r.get(8).unwrap_or_else(|_| "[]".to_string());
            Ok((id, name, hp, max_hp, temp_hp, ac, initiative, is_monster, cond_json))
        }) {
            for (id, name, hp, max_hp, temp_hp, ac, initiative, is_monster, cond_json) in
                rows.flatten()
            {
                let conditions: Vec<String> =
                    serde_json::from_str(&cond_json).unwrap_or_default();
                let is_player = !is_monster;
                if !is_dm && !is_player {
                    let name_lower = name.to_lowercase();
                    if name_lower.contains("(hidden)")
                        || name_lower.contains("[secret]")
                        || conditions
                            .iter()
                            .any(|cond| cond.eq_ignore_ascii_case("invisible"))
                    {
                        continue;
                    }
                }
                seen_ids.insert(id.clone());
                seen_ids.insert(name.to_lowercase());
                combatants.push(CombatantSummary {
                    id,
                    name,
                    hp,
                    max_hp,
                    temp_hp,
                    ac,
                    initiative,
                    is_player,
                    conditions,
                });
            }
        }
    }

    if let Some(cid) = matched_character_id {
        if !seen_ids.contains(cid) {
            if let Ok((id, name, current_hp, max_hp, temp_hp, base_ac)) = conn.query_row(
                "SELECT id, name, current_hp, max_hp, temp_hp, base_ac FROM characters WHERE id = ?1 LIMIT 1",
                rusqlite::params![cid],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, i32>(2)?,
                        r.get::<_, i32>(3)?,
                        r.get::<_, i32>(4)?,
                        r.get::<_, i32>(5)?,
                    ))
                },
            ) {
                if !seen_ids.contains(&name.to_lowercase()) {
                    combatants.push(CombatantSummary {
                        id,
                        name,
                        hp: current_hp,
                        max_hp,
                        temp_hp,
                        ac: base_ac,
                        initiative: 0,
                        is_player: true,
                        conditions: Vec::new(),
                    });
                }
            }
        }
    }

    combatants
}

pub(crate) fn persist_companion_hp_update(
    conn: &rusqlite::Connection,
    entity_id: &str,
    current_hp: Option<i32>,
    temp_hp: Option<i32>,
    delta: Option<i32>,
) -> (String, i32, i32, CombatantSummary) {
    let char_row: Option<(String, String, i32, i32, i32, i32)> = conn
        .query_row(
            "SELECT id, name, current_hp, max_hp, temp_hp, base_ac \
             FROM characters WHERE id = ?1 OR lower(name) = lower(?1) LIMIT 1",
            rusqlite::params![entity_id],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                ))
            },
        )
        .ok();

    if let Some((cid, cname, existing_hp, max_hp, existing_temp, base_ac)) = char_row {
        let next_hp = if let Some(abs_hp) = current_hp {
            abs_hp.clamp(0, max_hp)
        } else if let Some(d) = delta {
            (existing_hp + d).clamp(0, max_hp)
        } else {
            existing_hp
        };
        let next_temp = temp_hp.unwrap_or(existing_temp).max(0);

        if let Err(err) = conn.execute(
            "UPDATE characters SET current_hp = ?1, temp_hp = ?2 WHERE id = ?3",
            rusqlite::params![next_hp, next_temp, cid],
        ) {
            eprintln!(
                "[companion_hub] Failed to persist character HP for '{}': {}",
                cid, err
            );
        }
        if let Err(err) = conn.execute(
            "UPDATE active_combatants SET hp_current = ?1, temp_hp = ?2 \
             WHERE id = ?3 OR token_id = ?3 OR lower(name) = lower(?4)",
            rusqlite::params![next_hp, next_temp, cid, cname],
        ) {
            eprintln!(
                "[companion_hub] Failed to persist active_combatant HP for '{}': {}",
                cid, err
            );
        }

        let (initiative, conditions): (i32, Vec<String>) = conn
            .query_row(
                "SELECT initiative, conditions_json FROM active_combatants \
                 WHERE id = ?1 OR token_id = ?1 OR lower(name) = lower(?2) LIMIT 1",
                rusqlite::params![cid, cname],
                |r| {
                    let init: i32 = r.get(0).unwrap_or(0);
                    let cond_json: String = r.get(1).unwrap_or_else(|_| "[]".to_string());
                    Ok((init, serde_json::from_str(&cond_json).unwrap_or_default()))
                },
            )
            .unwrap_or((0, Vec::new()));

        return (
            cid.clone(),
            next_hp,
            next_temp,
            CombatantSummary {
                id: cid,
                name: cname,
                hp: next_hp,
                max_hp,
                temp_hp: next_temp,
                ac: base_ac,
                initiative,
                is_player: true,
                conditions,
            },
        );
    }

    type CombatantRow = (String, String, i32, i32, i32, i32, i32, bool, String);
    let combatant_row: Option<CombatantRow> = conn
        .query_row(
            "SELECT id, name, hp_current, hp_max, temp_hp, ac, initiative, is_monster, conditions_json \
             FROM active_combatants WHERE id = ?1 OR token_id = ?1 OR lower(name) = lower(?1) LIMIT 1",
            rusqlite::params![entity_id],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                    r.get(7)?,
                    r.get(8)?,
                ))
            },
        )
        .ok();

    if let Some((aid, aname, existing_hp, hp_max, existing_temp, ac, init, is_monster, cond_json)) =
        combatant_row
    {
        let next_hp = if let Some(abs_hp) = current_hp {
            abs_hp.clamp(0, hp_max)
        } else if let Some(d) = delta {
            (existing_hp + d).clamp(0, hp_max)
        } else {
            existing_hp
        };
        let next_temp = temp_hp.unwrap_or(existing_temp).max(0);
        if let Err(err) = conn.execute(
            "UPDATE active_combatants SET hp_current = ?1, temp_hp = ?2 WHERE id = ?3",
            rusqlite::params![next_hp, next_temp, aid],
        ) {
            eprintln!(
                "[companion_hub] Failed to persist combatant HP for '{}': {}",
                aid, err
            );
        }
        let conditions: Vec<String> = serde_json::from_str(&cond_json).unwrap_or_default();
        return (
            aid.clone(),
            next_hp,
            next_temp,
            CombatantSummary {
                id: aid,
                name: aname,
                hp: next_hp,
                max_hp: hp_max,
                temp_hp: next_temp,
                ac,
                initiative: init,
                is_player: !is_monster,
                conditions,
            },
        );
    }

    let fallback_hp = current_hp.or(delta).unwrap_or(0).max(0);
    let fallback_temp = temp_hp.unwrap_or(0).max(0);
    (
        entity_id.to_string(),
        fallback_hp,
        fallback_temp,
        CombatantSummary {
            id: entity_id.to_string(),
            name: entity_id.to_string(),
            hp: fallback_hp,
            max_hp: fallback_hp.max(1),
            temp_hp: fallback_temp,
            ac: 10,
            initiative: 0,
            is_player: true,
            conditions: Vec::new(),
        },
    )
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn persist_companion_character_sync(
    conn: &rusqlite::Connection,
    character_id: Option<&str>,
    character_name: &str,
    current_hp: Option<i32>,
    temp_hp: Option<i32>,
    spell_slots: Option<&serde_json::Value>,
    inventory: Option<&serde_json::Value>,
    currency: Option<&serde_json::Value>,
) -> (String, String, Option<i32>, Option<i32>) {
    let clean_name = character_name.trim();
    let existing: Option<(String, String, i32, i32, i32)> = if let Some(cid) =
        character_id.map(str::trim).filter(|s| !s.is_empty())
    {
        conn.query_row(
            "SELECT id, name, current_hp, max_hp, temp_hp FROM characters WHERE id = ?1 LIMIT 1",
            rusqlite::params![cid],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .ok()
    } else {
        conn.query_row(
            "SELECT id, name, current_hp, max_hp, temp_hp FROM characters WHERE lower(name) = lower(?1) LIMIT 1",
            rusqlite::params![clean_name],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .ok()
    };

    if let Some((cid, cname, existing_hp, max_hp, existing_temp)) = existing {
        if let Some(slots) = spell_slots {
            if let Ok(json_str) = serde_json::to_string(slots) {
                if let Err(err) = conn.execute(
                    "UPDATE characters SET spell_slots_json = ?1 WHERE id = ?2",
                    rusqlite::params![json_str, cid],
                ) {
                    eprintln!(
                        "[companion_hub] Failed to persist spell_slots for '{}': {}",
                        cid, err
                    );
                }
            }
        }
        if let Some(inv) = inventory {
            if let Ok(json_str) = serde_json::to_string(inv) {
                if let Err(err) = conn.execute(
                    "UPDATE characters SET inventory_json = ?1 WHERE id = ?2",
                    rusqlite::params![json_str, cid],
                ) {
                    eprintln!(
                        "[companion_hub] Failed to persist inventory for '{}': {}",
                        cid, err
                    );
                }
            }
        }

        let resolved_hp = current_hp.map(|hp| hp.clamp(0, max_hp));
        let resolved_temp = temp_hp.map(|t| t.max(0));
        if resolved_hp.is_some() || resolved_temp.is_some() {
            let final_hp = resolved_hp.unwrap_or(existing_hp);
            let final_temp = resolved_temp.unwrap_or(existing_temp);
            if let Err(err) = conn.execute(
                "UPDATE characters SET current_hp = ?1, temp_hp = ?2 WHERE id = ?3",
                rusqlite::params![final_hp, final_temp, cid],
            ) {
                eprintln!(
                    "[companion_hub] Failed to sync character HP for '{}': {}",
                    cid, err
                );
            }
            if let Err(err) = conn.execute(
                "UPDATE active_combatants SET hp_current = ?1, temp_hp = ?2 \
                 WHERE id = ?3 OR token_id = ?3 OR lower(name) = lower(?4)",
                rusqlite::params![final_hp, final_temp, cid, cname],
            ) {
                eprintln!(
                    "[companion_hub] Failed to sync active_combatant HP for '{}': {}",
                    cid, err
                );
            }
        }

        if let Some(cur) = currency {
            if let Ok(json_str) = serde_json::to_string(cur) {
                let meta_key = format!("character_currency:{}", cid);
                if let Err(err) = conn.execute(
                    "INSERT OR REPLACE INTO campaign_meta (key, value) VALUES (?1, ?2)",
                    rusqlite::params![meta_key, json_str],
                ) {
                    eprintln!(
                        "[companion_hub] Failed to persist currency for '{}': {}",
                        cid, err
                    );
                }
            }
        }

        return (cid, cname, resolved_hp, resolved_temp);
    }

    let fallback_id = character_id
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(clean_name)
        .to_string();
    let fallback_name = if clean_name.is_empty() {
        fallback_id.clone()
    } else {
        clean_name.to_string()
    };

    if let Some(cur) = currency {
        if let Ok(json_str) = serde_json::to_string(cur) {
            let meta_key = format!("character_currency:{}", fallback_id);
            if let Err(err) = conn.execute(
                "INSERT OR REPLACE INTO campaign_meta (key, value) VALUES (?1, ?2)",
                rusqlite::params![meta_key, json_str],
            ) {
                eprintln!(
                    "[companion_hub] Failed to persist fallback currency for '{}': {}",
                    fallback_id, err
                );
            }
        }
    }

    (fallback_id, fallback_name, current_hp, temp_hp)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seed_test_character(conn: &rusqlite::Connection) {
        conn.execute(
            "INSERT INTO characters (
                id, name, pin, current_hp, max_hp, temp_hp,
                hit_dice_current, hit_dice_max, base_ac, speed, passive_perception,
                spell_slots_json, inventory_json, is_orb_sealed, resurrection_sickness_penalty
            ) VALUES (?1, ?2, ?3, 28, 32, 0, 3, 3, 16, 30, 12, '{}', '[]', 0, 0)",
            rusqlite::params!["char-kael", "Kaelen", "4242"],
        )
        .expect("insert test character");
    }

    #[test]
    fn test_update_hp_persists_absolute_and_delta_and_temp_hp() {
        let conn = crate::db::init_in_memory_db().expect("in-memory db");
        seed_test_character(&conn);

        // Absolute HP + temp HP update
        let (rid, hp1, temp1, summary1) =
            persist_companion_hp_update(&conn, "char-kael", Some(22), Some(5), None);
        assert_eq!(rid, "char-kael");
        assert_eq!(hp1, 22);
        assert_eq!(temp1, 5);
        assert_eq!(summary1.hp, 22);
        assert_eq!(summary1.temp_hp, 5);

        // Delta HP update matched case-insensitively by character name
        let (rid2, hp2, temp2, _) =
            persist_companion_hp_update(&conn, "kaelen", None, None, Some(-4));
        assert_eq!(rid2, "char-kael");
        assert_eq!(hp2, 18);
        assert_eq!(temp2, 5);

        let (db_hp, db_temp): (i32, i32) = conn
            .query_row(
                "SELECT current_hp, temp_hp FROM characters WHERE id = 'char-kael'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .expect("query updated character");
        assert_eq!(db_hp, 18);
        assert_eq!(db_temp, 5);
    }

    #[test]
    fn test_character_sync_persists_slots_inventory_currency() {
        let conn = crate::db::init_in_memory_db().expect("in-memory db");
        seed_test_character(&conn);

        let slots = serde_json::json!({ "1": { "total": 4, "used": 2 } });
        let inv = serde_json::json!([{ "id": "item-1", "name": "Longsword +1", "quantity": 1 }]);
        let cur = serde_json::json!({ "cp": 0, "sp": 10, "ep": 0, "gp": 150, "pp": 2 });

        let (rid, rname, rhp, rtemp) = persist_companion_character_sync(
            &conn,
            Some("char-kael"),
            "Kaelen",
            Some(26),
            Some(3),
            Some(&slots),
            Some(&inv),
            Some(&cur),
        );
        assert_eq!(rid, "char-kael");
        assert_eq!(rname, "Kaelen");
        assert_eq!(rhp, Some(26));
        assert_eq!(rtemp, Some(3));

        let (db_slots, db_inv, db_hp, db_temp): (String, String, i32, i32) = conn
            .query_row(
                "SELECT spell_slots_json, inventory_json, current_hp, temp_hp FROM characters WHERE id = 'char-kael'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .expect("query character sync");
        assert!(db_slots.contains("\"used\":2"));
        assert!(db_inv.contains("Longsword +1"));
        assert_eq!(db_hp, 26);
        assert_eq!(db_temp, 3);

        let db_cur: String = conn
            .query_row(
                "SELECT value FROM campaign_meta WHERE key = 'character_currency:char-kael'",
                [],
                |r| r.get(0),
            )
            .expect("query character currency");
        assert!(db_cur.contains("\"gp\":150"));
    }

    #[test]
    fn test_validate_table_pin_rejects_invalid_and_accepts_4_digits() {
        assert_eq!(validate_table_pin("4242"), Ok("4242"));
        assert_eq!(validate_table_pin(" 0079 "), Ok("0079"));
        assert!(validate_table_pin("123").is_err());
        assert!(validate_table_pin("12345").is_err());
        assert!(validate_table_pin("abcd").is_err());
    }

    #[test]
    fn test_validate_dice_expression_boundaries() {
        assert_eq!(
            validate_dice_expression(" 2d6 + 3 "),
            Ok("2d6+3".to_string())
        );
        assert_eq!(validate_dice_expression("1d20-1"), Ok("1d20-1".to_string()));
        assert!(validate_dice_expression("").is_err());
        assert!(validate_dice_expression("1d20; DROP TABLE").is_err());
        assert!(validate_dice_expression("999d20").is_err());
        assert!(validate_dice_expression("1d1").is_err());
        assert!(validate_dice_expression("1d20+").is_err());
    }
}
