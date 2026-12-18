use crate::server::state::AppState;
use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        Query, State,
    },
    response::Response,
};
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum WsEvent {
    #[serde(rename = "TOKEN_MOVE")]
    TokenMove { id: String, x: f64, y: f64 },

    #[serde(rename = "HP_UPDATE")]
    HpUpdate {
        character_id: String,
        current_hp: i32,
        temp_hp: i32,
    },

    #[serde(rename = "PARTY_STATE_UPDATED")]
    PartyStateUpdated {
        updated_actors: Vec<serde_json::Value>,
    },

    #[serde(rename = "BLACK_ORB_TOGGLE")]
    BlackOrbToggle {
        character_id: String,
        is_orb_sealed: bool,
    },

    #[serde(rename = "DICE_ROLL")]
    DiceRoll {
        character_id: String,
        formula: String,
        result: i32,
        is_critical: bool,
        #[serde(default)]
        seed: Option<u64>,
        #[serde(default)]
        vectors: Option<Vec<crate::server::companion_hub::DiceTrajectoryVector>>,
    },

    #[serde(rename = "SYSTEM_MESSAGE")]
    SystemMessage { message: String, timestamp: i64 },

    #[serde(rename = "DATE_ADVANCED")]
    DateAdvanced {
        epoch_days: u64,
        days_advanced: u32,
        date_formatted: String,
    },

    #[serde(rename = "TIME_UPDATE")]
    TimeUpdate {
        epoch_days: u64,
        current_epoch_seconds: u32, // 0 to 86,400 within current day
        seconds_advanced: u32,
        formatted_time: String,
    },

    #[serde(rename = "SPAWN_TOKEN")]
    SpawnToken {
        id: String,
        name: String,
        x: f64,
        y: f64,
        radius: f64,
        sight_radius: f64,
        darkvision_radius: f64,
        is_orb_sealed: bool,
        tint: u32,
        ac: i32,
        hp_current: i32,
        hp_max: i32,
    },

    #[serde(rename = "TURN_ADVANCED")]
    TurnAdvanced {
        encounter_id: String,
        round: i32,
        current_turn_index: i32,
        active_combatant_name: String,
    },

    #[serde(rename = "ENCOUNTER_UPDATED")]
    EncounterUpdated {
        encounter_id: String,
        round: i32,
        current_turn_index: i32,
    },

    #[serde(rename = "HANDOUT", alias = "Handout", alias = "handout")]
    Handout {
        id: String,
        title: String,
        content: String,
        image_url: Option<String>,
    },

    #[serde(rename = "PING_POINT", alias = "PingPoint", alias = "ping_point")]
    PingPoint {
        x: f32,
        y: f32,
        color: String,
        sender_name: String,
    },

    #[serde(rename = "CONCENTRATION_CHECK_REQUIRED")]
    ConcentrationCheckRequired {
        entity_id: String,
        entity_name: String,
        dc: i32,
        damage_taken: i32,
    },

    #[serde(rename = "DRAWING_UPDATE")]
    DrawingUpdate {
        action: String,
        #[serde(default)]
        drawing: Option<serde_json::Value>,
        #[serde(default)]
        drawings: Option<Vec<serde_json::Value>>,
        #[serde(default)]
        drawing_id: Option<String>,
        #[serde(default)]
        layer: Option<String>,
    },

    #[serde(rename = "CHAT_MESSAGE", alias = "ChatMessage", alias = "chat_message")]
    ChatMessage {
        message: crate::server::companion_hub::ChatMessage,
    },

    #[serde(rename = "TOKEN_OWNER_ASSIGNED")]
    TokenOwnerAssigned {
        token_id: String,
        owner_ids: Vec<String>,
    },

    #[serde(rename = "AUTH_WARNING")]
    AuthWarning {
        reason: String,
        #[serde(default)]
        token_id: Option<String>,
    },

    #[serde(rename = "STAGING_CURTAIN")]
    StagingCurtain { active: bool },

    #[serde(rename = "PROJECTOR_CURTAIN_STATE")]
    ProjectorCurtainState {
        #[serde(default)]
        active: bool,
        #[serde(default)]
        splash_image_url: Option<String>,
        #[serde(default)]
        payload: Option<serde_json::Value>,
    },

    /// F9 / Ctrl+B global privacy curtain toggle emitted by the DM workstation.
    #[serde(rename = "PROJECTOR_CURTAIN_TOGGLE")]
    ProjectorCurtainToggle {
        #[serde(default)]
        payload: Option<serde_json::Value>,
    },

    #[serde(rename = "LEASE_RELEASED")]
    LeaseReleased { token_id: String },

    #[serde(rename = "LEASE_ACQUIRE")]
    LeaseAcquire { token_id: String, user_id: String },

    #[serde(rename = "LEASE_RELEASE")]
    LeaseRelease { token_id: String, user_id: String },

    #[serde(
        rename = "STATE_SNAPSHOT",
        alias = "StateSnapshot",
        alias = "tokens:snapshot"
    )]
    StateSnapshot { tokens: Vec<serde_json::Value> },

    #[serde(rename = "SCENE_UPDATE", alias = "SceneUpdate", alias = "scene:update")]
    SceneUpdate {
        scene_id: String,
        #[serde(default)]
        tokens: Option<Vec<serde_json::Value>>,
        #[serde(default)]
        drawings: Option<Vec<serde_json::Value>>,
        #[serde(default)]
        fog: Option<serde_json::Value>,
        #[serde(default)]
        walls: Option<Vec<serde_json::Value>>,
        #[serde(default)]
        notes: Option<Vec<serde_json::Value>>,
    },

    #[serde(rename = "FOG_UPDATE", alias = "FogUpdate", alias = "fog:update")]
    FogUpdate {
        scene_id: String,
        fog: serde_json::Value,
    },

    #[serde(rename = "AUTH_SUCCESS")]
    AuthSuccess {
        character_id: String,
        #[serde(default)]
        character_name: Option<String>,
        session_id: String,
        campaign_name: String,
        token: String,
        role: String,
    },

    #[serde(rename = "AUTH_FAILURE")]
    AuthFailure { message: String },

    #[serde(
        rename = "CHARACTER_SYNC",
        alias = "CharacterSync",
        alias = "character_sync"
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

    #[serde(untagged)]
    Custom(serde_json::Value),
}

#[derive(Debug, Deserialize, Default)]
pub struct WsQuery {
    pub pin: Option<String>,
    pub role: Option<String>,
    pub session_id: Option<String>,
    pub user_id: Option<String>,
    pub token: Option<String>,
}

pub(crate) fn build_state_snapshot(
    conn: &rusqlite::Connection,
    is_dm: bool,
    requested_scene_id: Option<&str>,
) -> serde_json::Value {
    let active_scene_id: String = requested_scene_id
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| {
            conn.query_row(
                "SELECT value FROM campaign_meta \
                 WHERE key IN ('active_scene_id', 'active_map_id') AND trim(value) != '' \
                 ORDER BY CASE WHEN key = 'active_scene_id' THEN 0 ELSE 1 END \
                 LIMIT 1",
                [],
                |r| r.get::<_, String>(0),
            )
            .ok()
        })
        .or_else(|| {
            conn.query_row(
                "SELECT id FROM scenes ORDER BY rowid DESC LIMIT 1",
                [],
                |r| r.get::<_, String>(0),
            )
            .ok()
        })
        .or_else(|| {
            conn.query_row(
                "SELECT id FROM maps \
                 ORDER BY CASE WHEN json_extract(data_json, '$.is_active') = 1 \
                 OR json_extract(data_json, '$.isActive') = 1 THEN 0 ELSE 1 END, rowid DESC \
                 LIMIT 1",
                [],
                |r| r.get::<_, String>(0),
            )
            .ok()
        })
        .unwrap_or_else(|| "default-scene".to_string());

    let mut token_list: Vec<serde_json::Value> = Vec::new();
    let mut seen_ids = std::collections::HashSet::<String>::new();

    if let Ok(mut stmt) = conn.prepare(
        "SELECT instance_id, scene_id, entity_id, name, x, y, elevation, size_cells, system_data_json \
         FROM scene_tokens WHERE scene_id = ?1 ORDER BY rowid ASC",
    ) {
        if let Ok(rows) = stmt.query_map([&active_scene_id], |row| {
            let instance_id: String = row.get(0)?;
            let scene_id: String = row.get(1)?;
            let entity_id: Option<String> = row.get(2)?;
            let name: String = row.get(3)?;
            let x: f64 = row.get(4)?;
            let y: f64 = row.get(5)?;
            let elevation: f64 = row.get(6).unwrap_or(0.0);
            let size_cells: i64 = row.get(7).unwrap_or(1);
            let system_data_json: String = row.get(8).unwrap_or_else(|_| "{}".to_string());
            Ok((
                instance_id,
                scene_id,
                entity_id,
                name,
                x,
                y,
                elevation,
                size_cells,
                system_data_json,
            ))
        }) {
            for row in rows.flatten() {
                let (
                    instance_id,
                    scene_id,
                    entity_id,
                    name,
                    x,
                    y,
                    elevation,
                    size_cells,
                    system_data_json,
                ) = row;
                let mut map = serde_json::from_str::<serde_json::Value>(&system_data_json)
                    .ok()
                    .and_then(|v| v.as_object().cloned())
                    .unwrap_or_default();
                map.insert("instance_id".to_string(), serde_json::json!(instance_id));
                map.insert("id".to_string(), serde_json::json!(instance_id));
                map.insert("scene_id".to_string(), serde_json::json!(scene_id));
                map.insert("entity_id".to_string(), serde_json::json!(entity_id));
                map.insert("name".to_string(), serde_json::json!(name));
                map.insert("x".to_string(), serde_json::json!(x));
                map.insert("y".to_string(), serde_json::json!(y));
                map.insert("elevation".to_string(), serde_json::json!(elevation));
                map.insert("size_cells".to_string(), serde_json::json!(size_cells));
                map.insert(
                    "system_data_json".to_string(),
                    serde_json::json!(system_data_json),
                );
                let val = serde_json::Value::Object(map);
                if is_dm || !is_token_secret(&val) {
                    seen_ids.insert(instance_id);
                    token_list.push(val);
                }
            }
        }
    }

    // Legacy `tokens` table has only (id, name, x, y, data_json); scene_id & elevation live in data_json.
    if let Ok(mut stmt) =
        conn.prepare("SELECT id, name, x, y, data_json FROM tokens ORDER BY rowid ASC")
    {
        if let Ok(rows) = stmt.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, f64>(2)?,
                row.get::<_, f64>(3)?,
                row.get::<_, String>(4).unwrap_or_else(|_| "{}".to_string()),
            ))
        }) {
            let had_scene_tokens = !token_list.is_empty();
            for row in rows.flatten() {
                let (id, name, x, y, data_json) = row;
                if seen_ids.contains(&id) {
                    continue;
                }
                let mut map = serde_json::from_str::<serde_json::Value>(&data_json)
                    .ok()
                    .and_then(|v| v.as_object().cloned())
                    .unwrap_or_default();
                let data_scene_id = map
                    .get("scene_id")
                    .or_else(|| map.get("sceneId"))
                    .and_then(|v| v.as_str())
                    .map(str::to_string);
                let matches_scene = match data_scene_id.as_deref() {
                    Some(sid) => sid == active_scene_id,
                    None => !had_scene_tokens,
                };
                if !matches_scene {
                    continue;
                }
                let elevation = map.get("elevation").and_then(|v| v.as_f64()).unwrap_or(0.0);
                map.entry("instance_id".to_string())
                    .or_insert_with(|| serde_json::json!(id));
                map.insert("id".to_string(), serde_json::json!(id));
                map.insert(
                    "scene_id".to_string(),
                    serde_json::json!(data_scene_id.unwrap_or_else(|| active_scene_id.clone())),
                );
                map.insert("name".to_string(), serde_json::json!(name));
                map.insert("x".to_string(), serde_json::json!(x));
                map.insert("y".to_string(), serde_json::json!(y));
                map.insert("elevation".to_string(), serde_json::json!(elevation));
                let val = serde_json::Value::Object(map);
                if is_dm || !is_token_secret(&val) {
                    seen_ids.insert(id);
                    token_list.push(val);
                }
            }
        }
    }

    let combat_val: Option<serde_json::Value> = conn
        .query_row(
            "SELECT id, round, current_turn_index FROM encounters WHERE is_active = 1 LIMIT 1",
            [],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, i32>(1)?,
                    r.get::<_, i32>(2)?,
                ))
            },
        )
        .ok()
        .map(|(encounter_id, round, current_turn_index)| {
            let mut combatants = Vec::new();
            if let Ok(mut stmt) = conn.prepare(
                "SELECT id, name, initiative, hp_current, hp_max, temp_hp, ac, is_monster, conditions_json \
                 FROM active_combatants WHERE encounter_id = ?1 ORDER BY initiative DESC",
            ) {
                if let Ok(rows) = stmt.query_map([&encounter_id], |row| {
                    let id: String = row.get(0)?;
                    let name: String = row.get(1)?;
                    let initiative: i32 = row.get(2)?;
                    let hp_current: i32 = row.get(3)?;
                    let hp_max: i32 = row.get(4)?;
                    let temp_hp: i32 = row.get(5).unwrap_or(0);
                    let ac: i32 = row.get(6).unwrap_or(10);
                    let is_monster: bool = row.get(7).unwrap_or(false);
                    let conditions_json: String =
                        row.get(8).unwrap_or_else(|_| "[]".to_string());
                    Ok((
                        id,
                        name,
                        initiative,
                        hp_current,
                        hp_max,
                        temp_hp,
                        ac,
                        is_monster,
                        conditions_json,
                    ))
                }) {
                    for c in rows.flatten() {
                        let (
                            id,
                            name,
                            initiative,
                            hp_current,
                            hp_max,
                            temp_hp,
                            ac,
                            is_monster,
                            conditions_json,
                        ) = c;
                        let conditions: Vec<String> =
                            serde_json::from_str(&conditions_json).unwrap_or_default();
                        let name_lower = name.to_lowercase();
                        let is_secret = is_monster
                            && (name_lower.contains("(hidden)")
                                || name_lower.contains("[secret]")
                                || conditions
                                    .iter()
                                    .any(|cond| cond.eq_ignore_ascii_case("invisible")));
                        if !is_dm && is_secret {
                            continue;
                        }
                        combatants.push(serde_json::json!({
                            "id": id,
                            "name": name,
                            "initiative": initiative,
                            "hp": hp_current,
                            "max_hp": hp_max,
                            "temp_hp": temp_hp,
                            "ac": ac,
                            "is_player": !is_monster,
                            "conditions": conditions,
                        }));
                    }
                }
            }
            serde_json::json!({
                "encounter_id": encounter_id,
                "round": round,
                "current_turn_index": current_turn_index,
                "combatants": combatants,
            })
        });

    let unix_secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();

    serde_json::json!({
        "type": "STATE_SNAPSHOT",
        "tokens": token_list,
        "payload": {
            "activeSceneId": active_scene_id,
            "scene_id": active_scene_id,
            "tokens": token_list,
            "combat": combat_val,
            "time": unix_secs,
        }
    })
}

pub(crate) async fn handle_auth_request(
    state: &AppState,
    pin: &str,
    requested_char_id: Option<&str>,
    requested_role: Option<&str>,
) -> (bool, bool, WsEvent) {
    let trimmed_pin = pin.trim();
    if trimmed_pin.is_empty() {
        return (
            false,
            false,
            WsEvent::AuthFailure {
                message: "PIN is required".to_string(),
            },
        );
    }

    let matched_char: Option<(String, String)> = {
        let conn = state.db.lock().await;
        if let Some(cid) = requested_char_id {
            conn.query_row(
                "SELECT id, name FROM characters WHERE id = ?1 AND pin = ?2 LIMIT 1",
                rusqlite::params![cid, trimmed_pin],
                |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
            )
            .ok()
        } else {
            conn.query_row(
                "SELECT id, name FROM characters WHERE pin = ?1 LIMIT 1",
                rusqlite::params![trimmed_pin],
                |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
            )
            .ok()
        }
    };

    let campaign_name = state.companion_hub.campaign_name.read().await.clone();

    if let Some((char_id, char_name)) = matched_char {
        let (token, _) = state
            .generate_token(&char_id, crate::server::state::DEFAULT_TOKEN_TTL_SECONDS)
            .unwrap_or_else(|_| (String::new(), 0));
        return (
            true,
            false,
            WsEvent::AuthSuccess {
                character_id: char_id.clone(),
                character_name: Some(char_name),
                session_id: char_id,
                campaign_name,
                token,
                role: "player".to_string(),
            },
        );
    }

    let active_table_pin = state.companion_hub.table_pin.read().await.clone();
    if trimmed_pin == active_table_pin && requested_char_id.is_none() {
        let is_dm_role = !matches!(
            requested_role,
            Some("player")
                | Some("display")
                | Some("companion")
                | Some("spectator")
                | Some("projector")
        );
        let session_id = if is_dm_role {
            "dm-session".to_string()
        } else {
            "table-session".to_string()
        };
        let (token, _) = state
            .generate_token(&session_id, crate::server::state::DEFAULT_TOKEN_TTL_SECONDS)
            .unwrap_or_else(|_| (String::new(), 0));
        return (
            true,
            is_dm_role,
            WsEvent::AuthSuccess {
                character_id: session_id.clone(),
                character_name: Some(if is_dm_role {
                    "DM Workstation".to_string()
                } else {
                    "Table Session".to_string()
                }),
                session_id,
                campaign_name,
                token,
                role: if is_dm_role {
                    "dm".to_string()
                } else {
                    "player".to_string()
                },
            },
        );
    }

    (
        false,
        false,
        WsEvent::AuthFailure {
            message: "Invalid PIN".to_string(),
        },
    )
}

fn extract_origin_host(origin: &str) -> Option<&str> {
    let rest = origin
        .trim()
        .strip_prefix("https://")
        .or_else(|| origin.trim().strip_prefix("http://"))
        .or_else(|| origin.trim().strip_prefix("tauri://"))?;
    let authority = rest.split('/').next().unwrap_or(rest);
    if authority.starts_with('[') {
        authority.split(']').next().map(|h| &authority[..=h.len()])
    } else {
        Some(authority.split(':').next().unwrap_or(authority))
    }
}

pub(crate) fn is_loopback_host(host: &str) -> bool {
    let h = host
        .trim()
        .trim_start_matches('[')
        .split(']')
        .next()
        .unwrap_or(host)
        .split(':')
        .next()
        .unwrap_or(host)
        .to_ascii_lowercase();
    matches!(h.as_str(), "localhost" | "127.0.0.1" | "::1")
}

pub(crate) fn is_allowed_ws_origin(headers: &axum::http::HeaderMap) -> bool {
    let Some(origin_raw) = headers
        .get(axum::http::header::ORIGIN)
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
    else {
        return true;
    };

    if let Ok(allowed_env) = std::env::var("GRAYWOOD_ALLOWED_ORIGINS") {
        let trimmed_env = allowed_env.trim();
        if !trimmed_env.is_empty() {
            return trimmed_env
                .split(',')
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .any(|allowed| allowed.eq_ignore_ascii_case(origin_raw));
        }
    }

    if origin_raw.eq_ignore_ascii_case("tauri://localhost")
        || origin_raw.eq_ignore_ascii_case("https://tauri.localhost")
        || origin_raw.eq_ignore_ascii_case("http://tauri.localhost")
    {
        return true;
    }

    let Some(origin_host) = extract_origin_host(origin_raw) else {
        return false;
    };
    if is_loopback_host(origin_host) {
        return true;
    }

    if let Some(host_hdr) = headers
        .get(axum::http::header::HOST)
        .and_then(|v| v.to_str().ok())
    {
        let req_host = if host_hdr.trim().starts_with('[') {
            host_hdr
                .trim()
                .split(']')
                .next()
                .map(|h| &host_hdr.trim()[..=h.len()])
                .unwrap_or(host_hdr.trim())
        } else {
            host_hdr.trim().split(':').next().unwrap_or(host_hdr.trim())
        };
        if origin_host.eq_ignore_ascii_case(req_host) {
            return true;
        }
    }

    if let Ok(ip) = origin_host.parse::<std::net::Ipv4Addr>() {
        return ip.is_private() || ip.is_loopback();
    }

    false
}

pub async fn ws_handler(
    ws: WebSocketUpgrade,
    Query(query): Query<WsQuery>,
    headers: axum::http::HeaderMap,
    State(state): State<AppState>,
) -> Response {
    if !is_allowed_ws_origin(&headers) {
        use axum::response::IntoResponse;
        return (
            axum::http::StatusCode::FORBIDDEN,
            "Forbidden WebSocket origin",
        )
            .into_response();
    }
    ws.on_upgrade(move |socket| handle_socket(socket, state, query))
}

fn is_token_secret(t: &serde_json::Value) -> bool {
    t.get("is_hidden")
        .and_then(|v| v.as_bool())
        .unwrap_or(false)
        || t.get("hidden").and_then(|v| v.as_bool()).unwrap_or(false)
        || t.get("invisible")
            .and_then(|v| v.as_bool())
            .unwrap_or(false)
        || t.get("isGmOnly").and_then(|v| v.as_bool()).unwrap_or(false)
        || t.get("is_gm_only")
            .and_then(|v| v.as_bool())
            .unwrap_or(false)
        || t.get("isVisible").and_then(|v| v.as_bool()) == Some(false)
        || t.get("is_visible").and_then(|v| v.as_bool()) == Some(false)
        || t.get("name")
            .and_then(|v| v.as_str())
            .map(|n| {
                let lower = n.to_lowercase();
                lower.contains("(hidden)") || lower.contains("[secret]")
            })
            .unwrap_or(false)
}

fn is_shared_on_reveal_hidden(v: &serde_json::Value) -> bool {
    let vis = v
        .get("visibility")
        .or_else(|| v.get("layer"))
        .and_then(|x| x.as_str());
    vis == Some("shared-on-reveal") && v.get("revealed").and_then(|r| r.as_bool()) != Some(true)
}

fn is_drawing_secret(d: &serde_json::Value) -> bool {
    d.get("layer").and_then(|v| v.as_str()) == Some("dm")
        || d.get("visibility").and_then(|v| v.as_str()) == Some("dm")
        || d.get("isSecret").and_then(|v| v.as_bool()).unwrap_or(false)
        || d.get("is_secret")
            .and_then(|v| v.as_bool())
            .unwrap_or(false)
        || d.get("dmOnly").and_then(|v| v.as_bool()).unwrap_or(false)
        || d.get("dm_only").and_then(|v| v.as_bool()).unwrap_or(false)
        || is_shared_on_reveal_hidden(d)
}

fn is_note_secret(n: &serde_json::Value) -> bool {
    n.get("is_secret")
        .and_then(|v| v.as_bool())
        .unwrap_or(false)
        || n.get("isSecret").and_then(|v| v.as_bool()).unwrap_or(false)
        || n.get("dm_only").and_then(|v| v.as_bool()).unwrap_or(false)
        || n.get("dmOnly").and_then(|v| v.as_bool()).unwrap_or(false)
        || n.get("layer").and_then(|v| v.as_str()) == Some("dm")
        || n.get("visibility").and_then(|v| v.as_str()) == Some("dm")
        || is_shared_on_reveal_hidden(n)
}

fn is_wall_unrevealed_or_secret(w: &serde_json::Value) -> bool {
    w.get("is_secret")
        .and_then(|v| v.as_bool())
        .unwrap_or(false)
        || w.get("isSecret").and_then(|v| v.as_bool()).unwrap_or(false)
        || w.get("hidden").and_then(|v| v.as_bool()).unwrap_or(false)
        || w.get("is_hidden")
            .and_then(|v| v.as_bool())
            .unwrap_or(false)
        || w.get("is_unrevealed")
            .and_then(|v| v.as_bool())
            .unwrap_or(false)
        || w.get("revealed").and_then(|v| v.as_bool()) == Some(false)
}

fn sanitize_fog_for_player(fog: &serde_json::Value) -> serde_json::Value {
    match fog {
        serde_json::Value::Object(map) => {
            let mut cleaned = serde_json::Map::new();
            for (k, v) in map {
                if k == "unrevealed"
                    || k == "unrevealed_coords"
                    || k == "unrevealed_polygons"
                    || k == "secret_fog"
                    || k == "hidden_polygons"
                    || k == "unexplored_regions"
                {
                    continue;
                }
                cleaned.insert(k.clone(), v.clone());
            }
            serde_json::Value::Object(cleaned)
        }
        _ => fog.clone(),
    }
}

struct WhisperMeta<'a> {
    recipient: &'a str,
    recipient_name: &'a str,
    sender_id: &'a str,
    sender_name: &'a str,
    is_secret: bool,
}

fn can_receive_whisper_fields(
    meta: WhisperMeta<'_>,
    is_dm: bool,
    user_id: Option<&str>,
    char_name: Option<&str>,
) -> bool {
    if meta.is_secret {
        return is_dm;
    }

    let matches_identity = |target: &str| -> bool {
        if target.is_empty() {
            return false;
        }
        user_id
            .map(str::trim)
            .is_some_and(|u| !u.is_empty() && target.eq_ignore_ascii_case(u))
            || char_name
                .map(str::trim)
                .is_some_and(|c| !c.is_empty() && target.eq_ignore_ascii_case(c))
    };

    let is_dm_alias = |target: &str| -> bool {
        matches!(
            target.to_ascii_lowercase().as_str(),
            "dm" | "gm" | "dungeon master" | "owner_dm"
        )
    };

    if is_dm
        && (meta.recipient.is_empty()
            || is_dm_alias(meta.recipient)
            || is_dm_alias(meta.recipient_name)
            || is_dm_alias(meta.sender_id)
            || is_dm_alias(meta.sender_name))
    {
        return true;
    }

    matches_identity(meta.recipient)
        || matches_identity(meta.recipient_name)
        || matches_identity(meta.sender_id)
        || matches_identity(meta.sender_name)
}

pub(crate) fn is_private_chat_struct(msg: &crate::server::companion_hub::ChatMessage) -> bool {
    msg.recipient_id
        .as_deref()
        .map(str::trim)
        .is_some_and(|s| !s.is_empty())
}

pub(crate) fn can_client_receive_chat_message(
    msg: &crate::server::companion_hub::ChatMessage,
    is_dm: bool,
    user_id: Option<&str>,
    char_name: Option<&str>,
) -> bool {
    let recipient = msg.recipient_id.as_deref().map(str::trim).unwrap_or("");
    if recipient.is_empty() {
        return true;
    }
    can_receive_whisper_fields(
        WhisperMeta {
            recipient,
            recipient_name: "",
            sender_id: msg.sender_id.trim(),
            sender_name: msg.sender_name.trim(),
            is_secret: false,
        },
        is_dm,
        user_id,
        char_name,
    )
}

pub(crate) fn is_private_chat_message(msg: &serde_json::Value) -> bool {
    let recipient = msg
        .get("recipient_id")
        .or_else(|| msg.get("recipientId"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    let channel = msg
        .get("channel")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    let is_secret = msg
        .get("is_secret")
        .or_else(|| msg.get("isSecret"))
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    !recipient.is_empty() || channel.eq_ignore_ascii_case("whisper") || is_secret
}

pub(crate) fn can_client_receive_private_message(
    msg: &serde_json::Value,
    is_dm: bool,
    user_id: Option<&str>,
    char_name: Option<&str>,
) -> bool {
    if !is_private_chat_message(msg) {
        return true;
    }

    let is_secret = msg
        .get("is_secret")
        .or_else(|| msg.get("isSecret"))
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let recipient = msg
        .get("recipient_id")
        .or_else(|| msg.get("recipientId"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    let recipient_name = msg
        .get("recipient_name")
        .or_else(|| msg.get("recipientName"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    let sender_id = msg
        .get("sender_id")
        .or_else(|| msg.get("senderId"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    let sender_name = msg
        .get("sender_name")
        .or_else(|| msg.get("senderName"))
        .or_else(|| msg.get("sender"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");

    can_receive_whisper_fields(
        WhisperMeta {
            recipient,
            recipient_name,
            sender_id,
            sender_name,
            is_secret,
        },
        is_dm,
        user_id,
        char_name,
    )
}

fn sanitize_custom_value_for_player(val: &serde_json::Value) -> Option<serde_json::Value> {
    let obj = val.as_object()?;
    if obj
        .get("is_secret")
        .or_else(|| obj.get("isSecret"))
        .or_else(|| obj.get("dm_only"))
        .or_else(|| obj.get("dmOnly"))
        .and_then(|v| v.as_bool())
        .unwrap_or(false)
        || matches!(
            obj.get("visibility")
                .or_else(|| obj.get("layer"))
                .and_then(|v| v.as_str()),
            Some("dm")
        )
        || is_shared_on_reveal_hidden(val)
    {
        return None;
    }

    if let Some(msg_type) = obj.get("type").and_then(|v| v.as_str()) {
        if matches!(
            msg_type,
            "DM_WHISPER" | "GM_ROLL" | "SECRET_ROLL" | "DM_NOTE"
        ) {
            return None;
        }
        if msg_type == "ATLAS_PIN_UPDATE"
            && obj.get("action").and_then(|v| v.as_str()) == Some("upsert")
        {
            if let Some(pin) = obj.get("pin") {
                if is_note_secret(pin) {
                    let vis = pin
                        .get("visibility")
                        .or_else(|| pin.get("layer"))
                        .and_then(|v| v.as_str());
                    if vis == Some("shared-on-reveal") {
                        if let Some(pin_id) = pin.get("id").and_then(|v| v.as_str()) {
                            return Some(serde_json::json!({
                                "type": "ATLAS_PIN_UPDATE",
                                "action": "hide",
                                "pinId": pin_id
                            }));
                        }
                    }
                    return None;
                }
            }
        }
    }

    let mut cleaned = serde_json::Map::new();
    for (k, v) in obj {
        match k.as_str() {
            "dmNotes" | "dmSecrets" | "secretNotes" | "dm_notes" => continue,
            "tokens" => {
                if let Some(arr) = v.as_array() {
                    let filtered: Vec<serde_json::Value> = arr
                        .iter()
                        .filter(|t| !is_token_secret(t))
                        .cloned()
                        .collect();
                    cleaned.insert(k.clone(), serde_json::Value::Array(filtered));
                    continue;
                }
            }
            "drawings" => {
                if let Some(arr) = v.as_array() {
                    let filtered: Vec<serde_json::Value> = arr
                        .iter()
                        .filter(|d| !is_drawing_secret(d))
                        .cloned()
                        .collect();
                    cleaned.insert(k.clone(), serde_json::Value::Array(filtered));
                    continue;
                }
            }
            "notes" | "pins" | "poiPins" | "labels" => {
                if let Some(arr) = v.as_array() {
                    let filtered: Vec<serde_json::Value> =
                        arr.iter().filter(|n| !is_note_secret(n)).cloned().collect();
                    cleaned.insert(k.clone(), serde_json::Value::Array(filtered));
                    continue;
                }
            }
            "walls" | "doors" => {
                if let Some(arr) = v.as_array() {
                    let filtered: Vec<serde_json::Value> = arr
                        .iter()
                        .filter(|w| !is_wall_unrevealed_or_secret(w))
                        .cloned()
                        .collect();
                    cleaned.insert(k.clone(), serde_json::Value::Array(filtered));
                    continue;
                }
            }
            "fog" | "fogOfWar" => {
                cleaned.insert(k.clone(), sanitize_fog_for_player(v));
                continue;
            }
            "pads" => {
                if let Some(arr) = v.as_array() {
                    let filtered: Vec<serde_json::Value> = arr
                        .iter()
                        .filter(|p| {
                            !p.get("dmOnly")
                                .or_else(|| p.get("dm_only"))
                                .or_else(|| p.get("isSecret"))
                                .or_else(|| p.get("is_secret"))
                                .and_then(|b| b.as_bool())
                                .unwrap_or(false)
                        })
                        .cloned()
                        .collect();
                    cleaned.insert(k.clone(), serde_json::Value::Array(filtered));
                    continue;
                }
            }
            "payload" | "state" | "preset" if v.is_object() => {
                let sanitized_inner = sanitize_custom_value_for_player(v)?;
                cleaned.insert(k.clone(), sanitized_inner);
                continue;
            }
            _ => {}
        }
        cleaned.insert(k.clone(), v.clone());
    }
    Some(serde_json::Value::Object(cleaned))
}

pub fn sanitize_event_for_player(event: &WsEvent) -> Option<WsEvent> {
    match event {
        WsEvent::DrawingUpdate {
            action,
            drawing,
            drawings,
            drawing_id,
            layer,
        } => {
            if layer.as_deref() == Some("dm") {
                return None;
            }
            if let Some(d) = drawing {
                if is_drawing_secret(d) {
                    if is_shared_on_reveal_hidden(d) {
                        if let Some(id) = d.get("id").and_then(|v| v.as_str()) {
                            if !id.is_empty() {
                                return Some(WsEvent::DrawingUpdate {
                                    action: "delete".to_string(),
                                    drawing: None,
                                    drawings: None,
                                    drawing_id: Some(id.to_string()),
                                    layer: None,
                                });
                            }
                        }
                    }
                    return None;
                }
            }
            if let Some(ds) = drawings {
                let filtered: Vec<serde_json::Value> = ds
                    .iter()
                    .filter(|d| !is_drawing_secret(d))
                    .cloned()
                    .collect();
                if filtered.is_empty() {
                    return None;
                }
                return Some(WsEvent::DrawingUpdate {
                    action: action.clone(),
                    drawing: None,
                    drawings: Some(filtered),
                    drawing_id: drawing_id.clone(),
                    layer: layer.clone(),
                });
            }
            Some(event.clone())
        }
        WsEvent::SpawnToken { name, .. } => {
            let lower = name.to_lowercase();
            if lower.contains("(hidden)") || lower.contains("[secret]") {
                None
            } else {
                Some(event.clone())
            }
        }
        WsEvent::StateSnapshot { tokens } => {
            let filtered: Vec<serde_json::Value> = tokens
                .iter()
                .filter(|t| !is_token_secret(t))
                .cloned()
                .collect();
            Some(WsEvent::StateSnapshot { tokens: filtered })
        }
        WsEvent::SceneUpdate {
            scene_id,
            tokens,
            drawings,
            fog,
            walls,
            notes,
        } => {
            let filtered_tokens = tokens.as_ref().map(|list| {
                list.iter()
                    .filter(|t| !is_token_secret(t))
                    .cloned()
                    .collect()
            });
            let filtered_drawings = drawings.as_ref().map(|list| {
                list.iter()
                    .filter(|d| !is_drawing_secret(d))
                    .cloned()
                    .collect()
            });
            let filtered_notes = notes.as_ref().map(|list| {
                list.iter()
                    .filter(|n| !is_note_secret(n))
                    .cloned()
                    .collect()
            });
            let filtered_walls = walls.as_ref().map(|list| {
                list.iter()
                    .filter(|w| !is_wall_unrevealed_or_secret(w))
                    .cloned()
                    .collect()
            });
            let sanitized_fog = fog.as_ref().map(sanitize_fog_for_player);

            Some(WsEvent::SceneUpdate {
                scene_id: scene_id.clone(),
                tokens: filtered_tokens,
                drawings: filtered_drawings,
                fog: sanitized_fog,
                walls: filtered_walls,
                notes: filtered_notes,
            })
        }
        WsEvent::FogUpdate { scene_id, fog } => Some(WsEvent::FogUpdate {
            scene_id: scene_id.clone(),
            fog: sanitize_fog_for_player(fog),
        }),
        WsEvent::ChatMessage { message } => {
            if is_private_chat_struct(message) {
                None
            } else {
                Some(event.clone())
            }
        }
        WsEvent::Custom(val) => sanitize_custom_value_for_player(val).map(WsEvent::Custom),
        _ => Some(event.clone()),
    }
}

async fn handle_socket(socket: WebSocket, state: AppState, query: WsQuery) {
    let (mut sender, mut receiver) = socket.split();
    let mut rx = state.ws_sender.subscribe();
    let (client_tx, mut client_rx) = tokio::sync::mpsc::channel::<Message>(64);

    let mut initial_is_dm = false;
    let mut initial_user_id = query.user_id.or(query.session_id);
    let mut initial_char_name: Option<String> = None;

    if let Some(tok) = query
        .token
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if let Ok(sub) = state.verify_token(tok) {
            initial_is_dm = sub == "dm-session";
            initial_user_id = Some(sub);
        }
    } else if let Some(pin) = query
        .pin
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let matched_char: Option<(String, String)> = {
            let conn = state.db.lock().await;
            conn.query_row(
                "SELECT id, name FROM characters WHERE pin = ?1 LIMIT 1",
                rusqlite::params![pin],
                |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
            )
            .ok()
        };
        if let Some((cid, cname)) = matched_char {
            initial_is_dm = false;
            initial_user_id = Some(cid);
            initial_char_name = Some(cname);
        } else {
            let active_table_pin = state.companion_hub.table_pin.read().await.clone();
            if pin == active_table_pin {
                let dm_requested = !matches!(
                    query.role.as_deref(),
                    Some("player")
                        | Some("companion")
                        | Some("spectator")
                        | Some("display")
                        | Some("projector")
                );
                initial_is_dm = dm_requested;
                initial_user_id = Some(if dm_requested {
                    "dm-session".to_string()
                } else {
                    "table-session".to_string()
                });
            }
        }
    }

    let is_dm = Arc::new(AtomicBool::new(initial_is_dm));
    let is_dm_send = is_dm.clone();
    let client_user_id = Arc::new(tokio::sync::RwLock::new(initial_user_id));
    let client_user_id_send = client_user_id.clone();
    let client_user_id_recv = client_user_id.clone();
    let client_user_id_cleanup = client_user_id.clone();
    let client_char_name = Arc::new(tokio::sync::RwLock::new(initial_char_name));
    let client_char_name_send = client_char_name.clone();
    let client_char_name_recv = client_char_name.clone();

    let initial_curtain = state
        .curtain_active
        .load(std::sync::atomic::Ordering::Relaxed);
    let mut send_task = tokio::spawn(async move {
        let initial_event = WsEvent::StagingCurtain {
            active: initial_curtain,
        };
        if let Ok(json_str) = serde_json::to_string(&initial_event) {
            let _ = sender.send(Message::Text(json_str)).await;
        }
        let initial_proj_event = WsEvent::ProjectorCurtainState {
            active: initial_curtain,
            splash_image_url: None,
            payload: None,
        };
        if let Ok(json_str) = serde_json::to_string(&initial_proj_event) {
            let _ = sender.send(Message::Text(json_str)).await;
        }

        loop {
            tokio::select! {
                direct_msg = client_rx.recv() => {
                    if let Some(msg) = direct_msg {
                        if sender.send(msg).await.is_err() {
                            break;
                        }
                    } else {
                        break;
                    }
                }
                res = rx.recv() => {
                    match res {
                        Ok(event) => {
                            let client_is_dm = is_dm_send.load(Ordering::Relaxed);
                            let uid_guard = client_user_id_send.read().await;
                            let cname_guard = client_char_name_send.read().await;
                            let allow_private = match &event {
                                WsEvent::ChatMessage { message } => {
                                    can_client_receive_chat_message(
                                        message,
                                        client_is_dm,
                                        uid_guard.as_deref(),
                                        cname_guard.as_deref(),
                                    )
                                }
                                WsEvent::Custom(val)
                                    if val.get("type").and_then(|t| t.as_str())
                                        == Some("DM_WHISPER") =>
                                {
                                    can_client_receive_private_message(
                                        val,
                                        client_is_dm,
                                        uid_guard.as_deref(),
                                        cname_guard.as_deref(),
                                    )
                                }
                                _ => true,
                            };
                            drop(cname_guard);
                            drop(uid_guard);
                            if !allow_private {
                                continue;
                            }

                            let outbound = if client_is_dm {
                                Some(event)
                            } else {
                                sanitize_event_for_player(&event)
                            };

                            if let Some(ev) = outbound {
                                match serde_json::to_string(&ev) {
                                    Ok(json_str) => {
                                        if sender.send(Message::Text(json_str)).await.is_err() {
                                            break;
                                        }
                                    }
                                    Err(_) => break,
                                }
                            }
                        }
                        Err(tokio::sync::broadcast::error::RecvError::Lagged(count)) => {
                            eprintln!("[ws] WebSocket client lagged, skipped {} messages", count);
                            continue;
                        }
                        Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                    }
                }
            }
        }
    });

    let state_clone = state.clone();
    let broadcast_tx = state.ws_sender.clone();
    let db = state.db.clone();
    let companion_hub = state.companion_hub.clone();
    let epoch_buffer = state.epoch_buffer.clone();
    let lease_map = state.lease_map.clone();

    let mut recv_task = tokio::spawn(async move {
        while let Some(Ok(msg)) = receiver.next().await {
            match msg {
                Message::Text(text) => {
                    let raw_val: Option<serde_json::Value> = serde_json::from_str(&text).ok();
                    if let Some(ref val) = raw_val {
                        let msg_type = val.get("type").and_then(|t| t.as_str());

                        if msg_type == Some("CLIENT_HELLO") {
                            let role = val
                                .get("role")
                                .and_then(|r| r.as_str())
                                .unwrap_or("controller");
                            if matches!(
                                role,
                                "display" | "player" | "companion" | "spectator" | "projector"
                            ) {
                                is_dm.store(false, Ordering::Relaxed);
                            } else if let Some(tok) = val
                                .get("token")
                                .and_then(|v| v.as_str())
                                .map(str::trim)
                                .filter(|s| !s.is_empty())
                            {
                                if let Ok(sub) = state_clone.verify_token(tok) {
                                    is_dm.store(sub == "dm-session", Ordering::Relaxed);
                                    let mut uid_guard = client_user_id_recv.write().await;
                                    *uid_guard = Some(sub);
                                }
                            } else if let Some(pin) = val
                                .get("pin")
                                .and_then(|v| v.as_str())
                                .map(str::trim)
                                .filter(|s| !s.is_empty())
                            {
                                let (authed, is_dm_role, auth_event) =
                                    handle_auth_request(&state_clone, pin, None, Some(role)).await;
                                if authed {
                                    is_dm.store(is_dm_role, Ordering::Relaxed);
                                    if let WsEvent::AuthSuccess {
                                        ref session_id,
                                        ref character_name,
                                        ..
                                    } = auth_event
                                    {
                                        let mut uid_guard = client_user_id_recv.write().await;
                                        *uid_guard = Some(session_id.clone());
                                        let mut cname_guard = client_char_name_recv.write().await;
                                        *cname_guard = character_name.clone();
                                    }
                                }
                            }

                            let requested_scene_id = val
                                .get("scene_id")
                                .or_else(|| val.get("activeSceneId"))
                                .and_then(|v| v.as_str())
                                .map(str::trim)
                                .filter(|s| !s.is_empty());

                            let snapshot_msg = {
                                let conn = db.lock().await;
                                build_state_snapshot(
                                    &conn,
                                    is_dm.load(Ordering::Relaxed),
                                    requested_scene_id,
                                )
                            };

                            if let Ok(json_str) = serde_json::to_string(&snapshot_msg) {
                                let _ = client_tx.send(Message::Text(json_str)).await;
                            }
                            continue;
                        }

                        if msg_type == Some("AUTH_REQUEST") {
                            let pin = val.get("pin").and_then(|p| p.as_str()).unwrap_or("");
                            let requested_char_id = val
                                .get("character_id")
                                .and_then(|c| c.as_str())
                                .map(str::trim)
                                .filter(|s| !s.is_empty());
                            let requested_role = val.get("role").and_then(|r| r.as_str());

                            let (authed, is_dm_role, auth_event) = handle_auth_request(
                                &state_clone,
                                pin,
                                requested_char_id,
                                requested_role,
                            )
                            .await;

                            is_dm.store(is_dm_role, Ordering::Relaxed);
                            if authed {
                                if let WsEvent::AuthSuccess {
                                    ref session_id,
                                    ref character_name,
                                    ..
                                } = auth_event
                                {
                                    let mut uid_guard = client_user_id_recv.write().await;
                                    *uid_guard = Some(session_id.clone());
                                    let mut cname_guard = client_char_name_recv.write().await;
                                    *cname_guard = character_name.clone();
                                }
                            }

                            if let Ok(json_str) = serde_json::to_string(&auth_event) {
                                let _ = client_tx.send(Message::Text(json_str)).await;
                            }
                            continue;
                        }
                    }

                    let is_ephemeral = raw_val
                        .as_ref()
                        .and_then(|v| v.get("ephemeral"))
                        .and_then(|e| e.as_bool())
                        .unwrap_or(false);

                    let mut parsed_event = serde_json::from_str::<WsEvent>(&text).ok();
                    if parsed_event.is_none() {
                        if let Ok(raw_val) = serde_json::from_str::<serde_json::Value>(&text) {
                            if raw_val.get("type").and_then(|t| t.as_str())
                                == Some("PROJECTOR_CURTAIN_STATE")
                            {
                                let active = raw_val
                                    .get("payload")
                                    .and_then(|p| p.get("active"))
                                    .and_then(|a| a.as_bool())
                                    .or_else(|| raw_val.get("active").and_then(|a| a.as_bool()))
                                    .unwrap_or(false);
                                let splash = raw_val
                                    .get("payload")
                                    .and_then(|p| p.get("splash_image_url"))
                                    .and_then(|s| s.as_str().map(|s| s.to_string()))
                                    .or_else(|| {
                                        raw_val
                                            .get("splash_image_url")
                                            .and_then(|s| s.as_str().map(|s| s.to_string()))
                                    });
                                parsed_event = Some(WsEvent::ProjectorCurtainState {
                                    active,
                                    splash_image_url: splash,
                                    payload: None,
                                });
                            } else if raw_val.get("type").and_then(|v| v.as_str()).is_some_and(
                                |t| {
                                    matches!(
                                        t,
                                        "SOUNDBOARD_TRIGGER"
                                            | "SOUNDBOARD_STOP"
                                            | "SOUNDBOARD_PRESET"
                                            | "AUDIO_PLAY"
                                            | "AUDIO_STOP"
                                            | "ATLAS_PIN_UPDATE"
                                    )
                                },
                            ) {
                                if is_dm.load(Ordering::Relaxed) {
                                    parsed_event = Some(WsEvent::Custom(raw_val));
                                } else {
                                    eprintln!(
                                        "[ws] Rejected non-DM soundboard/audio broadcast event"
                                    );
                                }
                            } else {
                                parsed_event = Some(WsEvent::Custom(raw_val));
                            }
                        }
                    }

                    if let Some(event) = parsed_event {
                        if is_ephemeral {
                            let _ = broadcast_tx.send(event);
                            continue;
                        }

                        // If the event affects persisted state, update SQLite asynchronously
                        match &event {
                            WsEvent::ProjectorCurtainState {
                                active, payload, ..
                            } => {
                                let is_active = if let Some(p) = payload {
                                    p.get("active").and_then(|a| a.as_bool()).unwrap_or(*active)
                                } else {
                                    *active
                                };
                                state.curtain_active.store(is_active, Ordering::Relaxed);
                            }
                            WsEvent::StagingCurtain { active } => {
                                state.curtain_active.store(*active, Ordering::Relaxed);
                            }
                            WsEvent::ProjectorCurtainToggle { payload } => {
                                let is_curtained = payload
                                    .as_ref()
                                    .and_then(|p| {
                                        p.get("isCurtained")
                                            .or_else(|| p.get("is_curtained"))
                                            .and_then(|v| v.as_bool())
                                    })
                                    .unwrap_or(false);
                                let splash = payload.as_ref().and_then(|p| {
                                    p.get("splash_image_url")
                                        .or_else(|| p.get("splashImageUrl"))
                                        .and_then(|v| v.as_str())
                                        .map(|s| s.to_string())
                                });
                                state.curtain_active.store(is_curtained, Ordering::Relaxed);
                                // Normalize to the legacy curtain-state event so every
                                // existing listener (projector, play, portal, companion)
                                // converges on the same truth.
                                let normalized = WsEvent::ProjectorCurtainState {
                                    active: is_curtained,
                                    splash_image_url: splash.clone(),
                                    payload: payload.clone(),
                                };
                                {
                                    let mut buf = epoch_buffer.write().await;
                                    buf.push_event(normalized.clone());
                                }
                                let _ = broadcast_tx.send(normalized);
                                companion_hub.broadcast(
                                    crate::server::companion_hub::CompanionServerMsg::StagingCurtain {
                                        active: is_curtained,
                                    },
                                );
                                companion_hub.broadcast(
                                    crate::server::companion_hub::CompanionServerMsg::ProjectorCurtainState {
                                        active: is_curtained,
                                        splash_image_url: splash,
                                    },
                                );
                            }
                            WsEvent::LeaseAcquire { token_id, user_id } => {
                                {
                                    let mut uid_guard = client_user_id_recv.write().await;
                                    *uid_guard = Some(user_id.clone());
                                }
                                crate::state::lease::acquire_lease(&lease_map, token_id, user_id)
                                    .await;
                            }
                            WsEvent::LeaseRelease { token_id, user_id } => {
                                if crate::state::lease::release_lease(
                                    &lease_map,
                                    token_id,
                                    Some(user_id),
                                )
                                .await
                                {
                                    let _ = broadcast_tx.send(WsEvent::LeaseReleased {
                                        token_id: token_id.clone(),
                                    });
                                    companion_hub.broadcast(
                                        crate::server::companion_hub::CompanionServerMsg::LeaseReleased {
                                            token_id: token_id.clone(),
                                        },
                                    );
                                }
                            }
                            WsEvent::HpUpdate {
                                character_id,
                                current_hp,
                                temp_hp,
                            } => {
                                let conn = db.lock().await;
                                if let Err(err) = conn.execute(
                                    "UPDATE characters SET current_hp = ?1, temp_hp = ?2 WHERE id = ?3 OR lower(name) = lower(?3)",
                                    rusqlite::params![current_hp, temp_hp, character_id],
                                ) {
                                    eprintln!("[ws] Failed to persist character HP for '{}': {}", character_id, err);
                                }
                                if let Err(err) = conn.execute(
                                    "UPDATE active_combatants SET hp_current = ?1, temp_hp = ?2 WHERE id = ?3 OR token_id = ?3 OR lower(name) = lower(?3)",
                                    rusqlite::params![current_hp, temp_hp, character_id],
                                ) {
                                    eprintln!("[ws] Failed to persist active_combatant HP for '{}': {}", character_id, err);
                                }
                            }
                            WsEvent::BlackOrbToggle {
                                character_id,
                                is_orb_sealed,
                            } => {
                                let conn = db.lock().await;
                                if let Err(err) = conn.execute(
                                    "UPDATE characters SET is_orb_sealed = ?1 WHERE id = ?2",
                                    rusqlite::params![
                                        if *is_orb_sealed { 1 } else { 0 },
                                        character_id
                                    ],
                                ) {
                                    eprintln!(
                                        "[ws] Failed to persist is_orb_sealed for '{}': {}",
                                        character_id, err
                                    );
                                }
                            }
                            WsEvent::Handout {
                                id,
                                title,
                                content,
                                image_url,
                            } => {
                                companion_hub.broadcast(
                                    crate::server::companion_hub::CompanionServerMsg::Handout {
                                        id: id.clone(),
                                        title: title.clone(),
                                        content: content.clone(),
                                        image_url: image_url.clone(),
                                    },
                                );
                            }
                            WsEvent::PingPoint {
                                x,
                                y,
                                color,
                                sender_name,
                            } => {
                                companion_hub.broadcast(
                                    crate::server::companion_hub::CompanionServerMsg::PingPoint {
                                        x: *x,
                                        y: *y,
                                        color: color.clone(),
                                        sender_name: sender_name.clone(),
                                    },
                                );
                            }
                            WsEvent::ChatMessage { message } => {
                                companion_hub.broadcast(
                                    crate::server::companion_hub::CompanionServerMsg::Chat {
                                        message: message.clone(),
                                    },
                                );
                            }
                            _ => {}
                        }

                        // Stamp non-private events with a monotonic epoch, then broadcast.
                        let skip_epoch = match &event {
                            WsEvent::ChatMessage { message } => is_private_chat_struct(message),
                            WsEvent::Custom(val) => sanitize_custom_value_for_player(val).is_none(),
                            _ => false,
                        };
                        if !skip_epoch {
                            let mut buf = epoch_buffer.write().await;
                            buf.push_event(event.clone());
                        }
                        let _ = broadcast_tx.send(event);
                    }
                }
                Message::Close(_) => {
                    break;
                }
                Message::Ping(payload) => {
                    let _ = payload;
                }
                _ => {}
            }
        }
    });

    // If either sending or receiving fails, abort both to prevent resource leaks
    tokio::select! {
        _ = (&mut send_task) => recv_task.abort(),
        _ = (&mut recv_task) => send_task.abort(),
    };

    // Clean up all token leases held by this connection on disconnect
    {
        let uid_guard = client_user_id_cleanup.read().await;
        if let Some(ref uid) = *uid_guard {
            let released = crate::state::lease::release_all_for_user(&state.lease_map, uid).await;
            for token_id in released {
                let _ = state.ws_sender.send(WsEvent::LeaseReleased {
                    token_id: token_id.clone(),
                });
                state.companion_hub.broadcast(
                    crate::server::companion_hub::CompanionServerMsg::LeaseReleased { token_id },
                );
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_projector_curtain_state_roundtrip() {
        let event = WsEvent::ProjectorCurtainState {
            active: true,
            splash_image_url: Some("/maps/underdark_cover.webp".to_string()),
            payload: None,
        };

        let json = serde_json::to_string(&event).expect("Serialize PROJECTOR_CURTAIN_STATE");
        assert!(json.contains("PROJECTOR_CURTAIN_STATE"));
        assert!(json.contains("underdark_cover.webp"));

        let deserialized: WsEvent =
            serde_json::from_str(&json).expect("Deserialize PROJECTOR_CURTAIN_STATE");
        assert_eq!(event, deserialized);

        // Verify without optional splash image
        let event_no_splash = WsEvent::ProjectorCurtainState {
            active: false,
            splash_image_url: None,
            payload: None,
        };
        let json_no_splash =
            serde_json::to_string(&event_no_splash).expect("Serialize without splash");
        let des_no_splash: WsEvent =
            serde_json::from_str(&json_no_splash).expect("Deserialize without splash");
        assert_eq!(event_no_splash, des_no_splash);
    }

    #[test]
    fn test_build_state_snapshot_reads_scenes_and_scene_tokens_and_filters_secrets() {
        let conn = crate::db::init_in_memory_db().expect("in-memory db");
        conn.execute(
            "INSERT INTO scenes (id, name, asset_path, grid_type, grid_size) VALUES (?1, ?2, ?3, 'square', 100.0)",
            rusqlite::params!["scene-vault", "Iron Vault", "/maps/vault.webp"],
        )
        .expect("insert scene");
        conn.execute(
            "INSERT OR REPLACE INTO campaign_meta (key, value) VALUES ('active_scene_id', ?1)",
            rusqlite::params!["scene-vault"],
        )
        .expect("set active_scene_id");
        conn.execute(
            "INSERT INTO scene_tokens (instance_id, scene_id, entity_id, name, x, y, elevation, size_cells, system_data_json)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            rusqlite::params![
                "tok-kael",
                "scene-vault",
                "char-kael",
                "Kaelen",
                120.0,
                240.0,
                15.0,
                1,
                r#"{"hp":28,"maxHp":32,"isPlayer":true}"#
            ],
        )
        .expect("insert public token");
        conn.execute(
            "INSERT INTO scene_tokens (instance_id, scene_id, entity_id, name, x, y, elevation, size_cells, system_data_json)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            rusqlite::params![
                "tok-ambush",
                "scene-vault",
                "goblin",
                "Goblin Stalker (Hidden)",
                400.0,
                500.0,
                0.0,
                1,
                r#"{"is_hidden":true,"hp":7,"maxHp":7}"#
            ],
        )
        .expect("insert secret token");

        let dm_snapshot = build_state_snapshot(&conn, true, None);
        assert_eq!(dm_snapshot["type"], "STATE_SNAPSHOT");
        assert_eq!(dm_snapshot["payload"]["activeSceneId"], "scene-vault");
        assert_eq!(dm_snapshot["payload"]["scene_id"], "scene-vault");
        assert_eq!(dm_snapshot["tokens"].as_array().unwrap().len(), 2);
        assert_eq!(
            dm_snapshot["payload"]["tokens"].as_array().unwrap().len(),
            2
        );
        assert_eq!(dm_snapshot["tokens"][0]["elevation"], 15.0);
        assert_eq!(dm_snapshot["payload"]["combat"]["round"], 1);

        let player_snapshot = build_state_snapshot(&conn, false, None);
        let player_tokens = player_snapshot["tokens"].as_array().unwrap();
        assert_eq!(player_tokens.len(), 1);
        assert_eq!(player_tokens[0]["id"], "tok-kael");
    }

    #[tokio::test]
    async fn test_auth_request_returns_auth_success_and_auth_failure() {
        let conn = crate::db::init_in_memory_db().expect("in-memory db");
        conn.execute(
            "INSERT INTO characters (
                id, name, pin, current_hp, max_hp, temp_hp,
                hit_dice_current, hit_dice_max, base_ac, speed, passive_perception,
                spell_slots_json, inventory_json, is_orb_sealed, resurrection_sickness_penalty
            ) VALUES (?1, ?2, ?3, 25, 30, 0, 3, 3, 16, 30, 12, '{}', '[]', 0, 0)",
            rusqlite::params!["char-aria", "Aria", "4821"],
        )
        .expect("insert character");

        let state = AppState::new(
            conn,
            b"test_secret_key_123456".to_vec(),
            std::path::PathBuf::from("."),
        );

        let (ok, is_dm_role, ev) = handle_auth_request(&state, "4821", None, None).await;
        assert!(ok);
        assert!(!is_dm_role);
        match ev {
            WsEvent::AuthSuccess {
                character_id,
                character_name,
                session_id,
                token,
                role,
                ..
            } => {
                assert_eq!(character_id, "char-aria");
                assert_eq!(character_name.as_deref(), Some("Aria"));
                assert_eq!(session_id, "char-aria");
                assert!(!token.is_empty());
                assert_eq!(role, "player");
            }
            other => panic!("Expected AuthSuccess, got {:?}", other),
        }

        let (bad_ok, bad_dm, bad_ev) = handle_auth_request(&state, "0000", None, None).await;
        assert!(!bad_ok);
        assert!(!bad_dm);
        match bad_ev {
            WsEvent::AuthFailure { message } => assert_eq!(message, "Invalid PIN"),
            other => panic!("Expected AuthFailure, got {:?}", other),
        }
    }

    #[test]
    fn test_sanitize_soundboard_events_strips_dm_only_cues_and_pads() {
        let dm_cue = serde_json::json!({
            "type": "SOUNDBOARD_TRIGGER",
            "padId": "sfx-secret",
            "dmOnly": true
        });
        assert!(sanitize_custom_value_for_player(&dm_cue).is_none());

        let preset_ev = serde_json::json!({
            "type": "SOUNDBOARD_PRESET",
            "preset": {
                "schemaVersion": 1,
                "id": "p1",
                "name": "Dungeon",
                "updatedAt": "2026-12-18T12:00:00Z",
                "pads": [
                    { "id": "pub-1", "label": "Rain", "dmOnly": false },
                    { "id": "sec-1", "label": "Trap Spoiler", "dmOnly": true }
                ]
            }
        });
        let sanitized = sanitize_custom_value_for_player(&preset_ev).expect("public preset kept");
        let pads = sanitized["preset"]["pads"].as_array().unwrap();
        assert_eq!(pads.len(), 1);
        assert_eq!(pads[0]["id"], "pub-1");
    }

    #[test]
    fn test_sanitize_visibility_layers_and_reveal_hide() {
        let dm_drawing = WsEvent::DrawingUpdate {
            action: "upsert".to_string(),
            drawing: Some(serde_json::json!({
                "id": "d-dm",
                "type": "text",
                "text": "Secret Trap",
                "layer": "dm"
            })),
            drawings: None,
            drawing_id: None,
            layer: Some("shared".to_string()),
        };
        assert!(sanitize_event_for_player(&dm_drawing).is_none());

        let hidden_reveal = WsEvent::DrawingUpdate {
            action: "upsert".to_string(),
            drawing: Some(serde_json::json!({
                "id": "d-rev",
                "type": "text",
                "text": "Hidden Rune",
                "layer": "shared-on-reveal",
                "revealed": false
            })),
            drawings: None,
            drawing_id: None,
            layer: Some("shared-on-reveal".to_string()),
        };
        match sanitize_event_for_player(&hidden_reveal) {
            Some(WsEvent::DrawingUpdate {
                action,
                drawing,
                drawing_id,
                ..
            }) => {
                assert_eq!(action, "delete");
                assert!(drawing.is_none());
                assert_eq!(drawing_id.as_deref(), Some("d-rev"));
            }
            other => panic!("Expected rewritten hide/delete event, got {:?}", other),
        }

        let shown_reveal = WsEvent::DrawingUpdate {
            action: "upsert".to_string(),
            drawing: Some(serde_json::json!({
                "id": "d-rev",
                "type": "text",
                "text": "Revealed Rune",
                "layer": "shared-on-reveal",
                "revealed": true
            })),
            drawings: None,
            drawing_id: None,
            layer: Some("shared-on-reveal".to_string()),
        };
        assert!(sanitize_event_for_player(&shown_reveal).is_some());

        let pin_upsert_hidden = serde_json::json!({
            "type": "ATLAS_PIN_UPDATE",
            "action": "upsert",
            "pin": {
                "id": "pin-rev",
                "label": "Secret Cult",
                "visibility": "shared-on-reveal",
                "revealed": false
            }
        });
        let sanitized_pin =
            sanitize_custom_value_for_player(&pin_upsert_hidden).expect("rewritten to hide");
        assert_eq!(sanitized_pin["action"], "hide");
        assert_eq!(sanitized_pin["pinId"], "pin-rev");
        assert!(sanitized_pin.get("pin").is_none());
    }
}
