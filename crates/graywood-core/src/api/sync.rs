// src-tauri/src/api/sync.rs
// GET /api/sync/epoch?since={u64}
// Returns missed WsEvents or 410 Gone when a full snapshot is required.

use axum::{
    extract::{Query, State},
    http::{header, HeaderMap, StatusCode},
    Json,
};
use serde::{Deserialize, Serialize};

use crate::server::{
    routes::ws::{sanitize_event_for_player, WsEvent},
    state::AppState,
};

#[derive(Debug, Deserialize)]
pub struct SinceQuery {
    pub since: u64,
    pub role: Option<String>,
    pub pin: Option<String>,
    pub token: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct EpochSyncResponse {
    pub current_epoch: u64,
    pub events: Vec<WsEvent>,
}

async fn resolve_epoch_is_dm(state: &AppState, headers: &HeaderMap, params: &SinceQuery) -> bool {
    let bearer = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .map(str::trim)
        .or_else(|| params.token.as_deref().map(str::trim))
        .filter(|s| !s.is_empty());

    if let Some(tok) = bearer {
        if let Ok(sub) = state.verify_token(tok) {
            return sub == "dm-session";
        }
    }

    if let Some(pin) = params
        .pin
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let active_table_pin = state.companion_hub.table_pin.read().await.clone();
        if pin == active_table_pin
            && matches!(
                params.role.as_deref(),
                Some("dm") | Some("owner_dm") | Some("assistant_dm")
            )
        {
            return true;
        }
    }

    false
}

/// GET /api/sync/epoch?since=<u64>
///
/// Returns all events that occurred after `since`, filtered by caller role.
/// Returns HTTP 410 Gone when `since` has been evicted from the ring buffer
/// and the client must perform a full DB snapshot instead.
pub async fn get_epoch_delta(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(params): Query<SinceQuery>,
) -> Result<Json<EpochSyncResponse>, StatusCode> {
    let is_dm = resolve_epoch_is_dm(&state, &headers, &params).await;
    let buf = state.epoch_buffer.read().await;

    match buf.get_missed_events(params.since) {
        Some(events) => {
            let filtered = if is_dm {
                events
            } else {
                events
                    .into_iter()
                    .filter_map(|ev| sanitize_event_for_player(&ev))
                    .collect()
            };
            Ok(Json(EpochSyncResponse {
                current_epoch: buf.current_epoch,
                events: filtered,
            }))
        }
        // Buffer evicted the requested epoch → client must do a full snapshot.
        None => Err(StatusCode::GONE),
    }
}
