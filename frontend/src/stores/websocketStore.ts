import { writable } from 'svelte/store';
import { syncState } from './websocketSyncState.svelte';
export { syncState };
import type { WsEvent } from '../types/websocket';
import { vttTimeStore } from '../lib/stores/timeStore.svelte';
import { routeInboundWsEvent } from '../lib/network/wsRouter';
import {
  broadcastAuth,
  clearLocalAuth,
  COMPANION_AUTH_STORAGE_KEYS,
  initCompanionSync,
  isValidAuthPayload,
  readLocalAuth,
  saveLocalAuth,
  type AuthPayload,
} from '../lib/services/companionSync';
import {
  applyHpUpdateFromWs,
  applyBlackOrbToggleFromWs,
} from './characterStore';
import { mapStore } from '../lib/stores/mapStore.svelte';
import { tokenStore } from '../lib/stores/tokenStore.svelte';
import {
  readVersionedList,
  safeStorageRemoveItem,
  safeStorageSetItem,
  writeVersionedList,
} from '../lib/utils/safeStorage';

export interface WhisperMessage {
  id: string;
  target_character_id?: string;
  target_pin?: string;
  sender_name: string;
  message: string;
  timestamp: number;
}

export interface CombatTurnSync {
  encounter_id: string;
  round: number;
  current_turn_index: number;
  combatants: Array<{
    id: string;
    name: string;
    initiative: number;
    is_active: boolean;
    is_on_deck: boolean;
    is_hidden?: boolean;
    is_player?: boolean;
    hp_percent?: number;
  }>;
}

export const isWsConnectedStore = writable<boolean>(false);
export const connectionStatusStore = writable<'disconnected' | 'connecting' | 'connected' | 'reconnecting'>('disconnected');
export const lastSessionIdStore = writable<string | null>(null);
export const lastRoomCodeStore = writable<string | null>(null);
export const lastPlayerTokenStore = writable<string | null>(null);
export const latestDiceRollStore = writable<{
  characterId: string;
  characterName?: string;
  formula: string;
  result: number;
  isCritical: boolean;
  breakdown?: string;
  seed?: number;
  vectors?: Array<{ x: number; y: number; angle: number; velocity: number }>;
} | null>(null);


export const campaignDateStore = writable<{
  epochDays: number;
  formatted: string;
} | null>(null);

const WHISPERS_STORAGE_KEY = 'vtt_dm_whispers';
const WHISPERS_SCHEMA_VERSION = 1;
const MAX_OFFLINE_RECONNECT_ATTEMPTS = 5;
const MAX_RECONNECT_DELAY_MS = 30_000;
const MAX_SEEN_WS_IDS = 256;

export function loadInitialWhispers(): WhisperMessage[] {
  return readVersionedList<WhisperMessage>(WHISPERS_STORAGE_KEY, {
    schemaVersion: WHISPERS_SCHEMA_VERSION,
    parseItem: (raw) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
      const r = raw as Record<string, unknown>;
      if (
        typeof r.id !== 'string' ||
        typeof r.sender_name !== 'string' ||
        typeof r.message !== 'string' ||
        typeof r.timestamp !== 'number' ||
        !Number.isFinite(r.timestamp)
      ) {
        return null;
      }
      return {
        id: r.id,
        target_character_id: typeof r.target_character_id === 'string' ? r.target_character_id : undefined,
        target_pin: typeof r.target_pin === 'string' ? r.target_pin : undefined,
        sender_name: r.sender_name,
        message: r.message,
        timestamp: r.timestamp,
      };
    },
  }).items;
}

export const dmWhispersStore = writable<WhisperMessage[]>(loadInitialWhispers());
export const combatTurnStore = writable<CombatTurnSync | null>(null);

let socket: WebSocket | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectAttempts = 0;
let currentConnectedPin: string | undefined = undefined;
let isOfflinePaused = false;
let hasLoggedOfflineWarn = false;
let hasEverConnected = false;

const seenWsMsgIds = new Set<string>();
const lastWsOrderByKey = new Map<string, { seq?: number; timestamp?: number }>();

export let isHydrated = false;

// ── Cross-Tab Auth Synchronization (BroadcastChannel 'vtt_companion_sync') ────

/** Guards {@link initCompanionSyncAdoption} against duplicate subscriptions. */
let companionSyncInitialized = false;

/**
 * Persists a successful handshake and fans the credentials out to every other tab.
 *
 * `saveLocalAuth` writes the canonical keys read back by both `initWebSocket()`
 * session recovery and the companionSync `REQUEST_AUTH` responder, so a newly
 * opened workstation, player portal, or projector window adopts the live session
 * instead of re-prompting for a PIN.
 */
export function applyAuthSuccess(credentials: {
  sessionId?: string | null;
  roomCode?: string | null;
  token?: string | null;
}): void {
  const roomCode = String(credentials.roomCode ?? '').trim();
  const token = String(credentials.token ?? '').trim();
  const playerId = String(credentials.sessionId ?? '').trim();
  const authData: AuthPayload = { roomCode, token, playerId };

  if (isValidAuthPayload(authData)) {
    saveLocalAuth(authData);
    broadcastAuth(authData);
  } else if (typeof sessionStorage !== 'undefined') {
    // Partial handshake: keep the legacy reconnection bookkeeping but never
    // broadcast an incomplete credential set to sibling tabs.
    try {
      sessionStorage.setItem(COMPANION_AUTH_STORAGE_KEYS.playerId, playerId);
      sessionStorage.setItem(COMPANION_AUTH_STORAGE_KEYS.roomCode, roomCode);
      sessionStorage.setItem(COMPANION_AUTH_STORAGE_KEYS.token, token);
    } catch {
      // storage unavailable / quota
    }
  }

  lastSessionIdStore.set(playerId || null);
  lastRoomCodeStore.set(roomCode || null);
  lastPlayerTokenStore.set(token || null);
  connectionStatusStore.set('connected');
}

/**
 * Clears persisted credentials and cached session identity after an `AUTH_FAILURE`.
 */
export function applyAuthFailure(): void {
  clearLocalAuth();
  lastSessionIdStore.set(null);
  lastRoomCodeStore.set(null);
  lastPlayerTokenStore.set(null);
}

/**
 * Subscribes to credentials broadcast by an already-authenticated tab so a newly
 * opened surface inherits the session without re-prompting for a PIN.
 *
 * Only engages while this tab holds no credentials of its own, so a live session
 * is never clobbered by a sibling tab. Adoption is one-shot: the subscription
 * detaches after the first valid payload so a later unrelated `AUTH_SYNC` cannot
 * hijack an established connection.
 *
 * @returns Idempotent unsubscribe callback, or a no-op when this tab already has
 *          credentials or has already subscribed.
 */
export function initCompanionSyncAdoption(): () => void {
  if (companionSyncInitialized || readLocalAuth()) {
    return () => {};
  }

  let unsubscribe: (() => void) | null = null;

  const adoptOnce = (adopted: AuthPayload): void => {
    // One-shot: detach before reconnecting so the fan-out cannot double-fire.
    unsubscribe?.();
    unsubscribe = null;

    saveLocalAuth(adopted);
    lastSessionIdStore.set(adopted.playerId);
    lastRoomCodeStore.set(adopted.roomCode);
    lastPlayerTokenStore.set(adopted.token);

    // Reconnect using the recovered session — no PIN prompt.
    connectionStatusStore.set('reconnecting');
    initWebSocket();
  };

  companionSyncInitialized = true;
  unsubscribe = initCompanionSync(adoptOnce);

  return () => {
    unsubscribe?.();
    unsubscribe = null;
  };
}

export function getWsReconnectState(): {
  reconnectAttempts: number;
  isOfflinePaused: boolean;
  hasEverConnected: boolean;
} {
  return { reconnectAttempts, isOfflinePaused, hasEverConnected };
}

export function resetWsGuardState(): void {
  stopWebSocket();
  reconnectAttempts = 0;
  isOfflinePaused = false;
  hasLoggedOfflineWarn = false;
  hasEverConnected = false;
  seenWsMsgIds.clear();
  lastWsOrderByKey.clear();
}

export function stopWebSocket(): void {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (socket) {
    const prev = socket;
    socket = null;
    prev.onopen = null;
    prev.onmessage = null;
    prev.onclose = null;
    prev.onerror = null;
    try {
      prev.close();
    } catch {
      // ignore close errors
    }
  }
  isWsConnectedStore.set(false);
  connectionStatusStore.set('disconnected');
}

export function initWebSocket(pin?: string): void {
  if (typeof window === 'undefined' || typeof WebSocket === 'undefined') {
    return;
  }

  // Adopt a session broadcast by an already-authenticated tab when this tab holds
  // no credentials of its own. No-op once credentials exist in sessionStorage.
  initCompanionSyncAdoption();

  if (pin) {
    currentConnectedPin = pin;
    isOfflinePaused = false;
    reconnectAttempts = 0;
  }

  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
    if (!pin) return;
    stopWebSocket();
  }

  // Try to recover session from sessionStorage on reconnect
  let cachedSessionId: string | null = null;
  let cachedPlayerToken: string | null = null;
  if (typeof sessionStorage !== 'undefined') {
    try {
      cachedSessionId = sessionStorage.getItem('vtt_last_session_id');
      cachedPlayerToken = sessionStorage.getItem('vtt_last_player_token');
    } catch {
      cachedSessionId = null;
      cachedPlayerToken = null;
    }
  }

  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const host = window.location.host;
  const hasCachedSession = Boolean(cachedSessionId && cachedPlayerToken);
  const wsUrl = hasCachedSession
    ? `${protocol}//${host}/ws?session_id=${encodeURIComponent(cachedSessionId!)}&token=${encodeURIComponent(cachedPlayerToken!)}`
    : `${protocol}//${host}/ws${currentConnectedPin ? `?pin=${encodeURIComponent(currentConnectedPin)}` : ''}`;

  try {
    const nextSocket = new WebSocket(wsUrl);
    socket = nextSocket;

    nextSocket.onopen = () => {
      if (socket !== nextSocket) return;
      hasEverConnected = true;
      isOfflinePaused = false;
      hasLoggedOfflineWarn = false;
      isWsConnectedStore.set(true);
      connectionStatusStore.set(hasCachedSession ? 'connected' : 'connecting');
      reconnectAttempts = 0;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (typeof window !== 'undefined' && window.location) {
        nextSocket.send(JSON.stringify({
          type: 'CLIENT_HELLO',
          role: window.location.pathname?.includes('display') ? 'display' : 'controller'
        }));
      }
      if (currentConnectedPin) {
        sendWsEvent({ type: 'AUTH_REQUEST', pin: currentConnectedPin });
      }
    };

    nextSocket.onmessage = (event) => {
      try {
        const data: WsEvent = JSON.parse(event.data);
        handleIncomingWsEvent(data);

        // Persist credentials locally, then fan them out across tabs.
        if (data.type === 'AUTH_SUCCESS') {
          applyAuthSuccess({
            sessionId: data.session_id,
            roomCode: data.campaign_name,
            token: data.token,
          });
        } else if (data.type === 'AUTH_FAILURE') {
          applyAuthFailure();
        }
      } catch (err) {
        console.error('Failed to parse WebSocket message:', err);
      }
    };

    nextSocket.onclose = () => {
      if (socket !== nextSocket) return;
      socket = null;
      isWsConnectedStore.set(false);
      connectionStatusStore.set('disconnected');
      clearAllLocalTokenLeases();
      scheduleReconnect();
    };

    nextSocket.onerror = (err) => {
      if (socket !== nextSocket) return;
      if (!hasLoggedOfflineWarn) {
        hasLoggedOfflineWarn = true;
        console.warn('WebSocket backend unreachable; backing off reconnects:', err);
      }
      try {
        if (nextSocket.readyState === WebSocket.OPEN || nextSocket.readyState === WebSocket.CONNECTING) {
          nextSocket.close();
        }
      } catch {
        // ignore close errors
      }
    };
  } catch (err) {
    if (!hasLoggedOfflineWarn) {
      hasLoggedOfflineWarn = true;
      console.warn('WebSocket connection failed to initialize:', err);
    }
    scheduleReconnect();
  }
}

function scheduleReconnect(): void {
  if (reconnectTimer || isOfflinePaused) return;
  if (reconnectAttempts >= MAX_OFFLINE_RECONNECT_ATTEMPTS) {
    isOfflinePaused = true;
    connectionStatusStore.set('disconnected');
    return;
  }
  const delay = Math.min(1000 * Math.pow(2, reconnectAttempts), MAX_RECONNECT_DELAY_MS);
  reconnectAttempts++;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    initWebSocket();
  }, delay);
}

function getWsOrderKey(event: Record<string, any>): string | null {
  switch (event.type) {
    case 'STATE_SNAPSHOT':
    case 'StateSnapshot':
      return 'STATE_SNAPSHOT';
    case 'TOKEN_MOVE':
    case 'TokenMoved':
    case 'LIVE_DRAG_PREVIEW':
    case 'EPHEMERAL_UPDATE': {
      const tid =
        event.id ??
        event.token_id ??
        event.instance_id ??
        event.payload?.id ??
        event.payload?.tokenId;
      return tid ? `TOKEN_MOVE:${tid}` : null;
    }
    case 'COMBAT_INITIATIVE_UPDATE':
      return 'COMBAT_INITIATIVE_UPDATE';
    case 'TIME_UPDATE':
      return 'TIME_UPDATE';
    case 'HP_UPDATE':
      return `HP_UPDATE:${event.character_id ?? ''}`;
    case 'CAMERA_SYNC':
      return 'CAMERA_SYNC';
    default:
      return null;
  }
}

export function handleIncomingWsEvent(event: WsEvent | any): boolean {
  if (!event || typeof event !== 'object' || typeof event.type !== 'string') {
    return false;
  }

  const dedupeId =
    (typeof event.msg_id === 'string' && event.msg_id) ||
    (typeof event.event_id === 'string' && event.event_id) ||
    (event.type === 'DM_WHISPER' && typeof event.id === 'string' ? `DM_WHISPER:${event.id}` : null);

  if (dedupeId) {
    if (seenWsMsgIds.has(dedupeId)) {
      return false;
    }
    seenWsMsgIds.add(dedupeId);
    if (seenWsMsgIds.size > MAX_SEEN_WS_IDS) {
      const oldest = seenWsMsgIds.values().next().value;
      if (oldest !== undefined) seenWsMsgIds.delete(oldest);
    }
  }

  const orderKey = getWsOrderKey(event);
  if (orderKey) {
    const seq =
      typeof event.seq === 'number' && Number.isFinite(event.seq)
        ? event.seq
        : typeof event.version === 'number' && Number.isFinite(event.version)
          ? event.version
          : undefined;
    const ts =
      typeof event.timestamp === 'number' && Number.isFinite(event.timestamp)
        ? event.timestamp
        : undefined;
    const prev = lastWsOrderByKey.get(orderKey);
    if (seq !== undefined && prev?.seq !== undefined && seq <= prev.seq) {
      return false;
    }
    if (seq === undefined && ts !== undefined && prev?.timestamp !== undefined && ts < prev.timestamp) {
      return false;
    }
    lastWsOrderByKey.set(orderKey, {
      seq: seq ?? prev?.seq,
      timestamp: ts ?? prev?.timestamp,
    });
  }
  switch (event.type) {
    case 'STATE_SNAPSHOT': {
      const payload = event.payload ?? event;
      const sceneId = payload.scene_id ?? payload.active_scene_id ?? payload.sceneId ?? payload.activeSceneId;
      if (sceneId && typeof sceneId === 'string') {
        mapStore.activeMapId = sceneId;
      }
      const combatData = payload.combat ?? payload.combat_turn ?? payload.combatTurn;
      if (combatData) {
        combatTurnStore.set(combatData);
      }
      const tokensData = payload.tokens;
      if (Array.isArray(tokensData)) {
        tokenStore.handleStateSnapshot(tokensData);
      }
      for (const k of Array.from(lastWsOrderByKey.keys())) {
        if (k.startsWith('TOKEN_MOVE:')) {
          lastWsOrderByKey.delete(k);
        }
      }
      isHydrated = true;
      syncState.isHydrated = true;
      break;
    }

    case 'PLUGIN_EVENT':
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new CustomEvent('vtt:plugin-event', { detail: event.payload ?? event }));
      }
      break;

    case 'EPHEMERAL_UPDATE':
    case 'LIVE_DRAG_PREVIEW':
    case 'CAMERA_SYNC': {
      const p = event.payload ?? event;
      if (event.type === 'LIVE_DRAG_PREVIEW' || p.type === 'LIVE_DRAG_PREVIEW') {
        if (p.tokenId && p.x !== undefined && p.y !== undefined) {
          tokenStore.handleTokenMoved(p.tokenId, p.x, p.y, p.elevation);
        }
      } else if (event.type === 'CAMERA_SYNC' || p.type === 'CAMERA_SYNC') {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('vtt:camera-sync', { detail: p }));
        }
      } else if (p.tokenId && p.x !== undefined && p.y !== undefined) {
        tokenStore.handleTokenMoved(p.tokenId, p.x, p.y, p.elevation);
      }
      break;
    }

    case 'HP_UPDATE':
      applyHpUpdateFromWs(event.character_id, event.current_hp, event.temp_hp);
      break;

    case 'BLACK_ORB_TOGGLE':
      applyBlackOrbToggleFromWs(event.character_id, event.is_orb_sealed);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('vtt:black-orb-toggle', { detail: event }));
      }
      break;

    case 'DICE_ROLL':
      latestDiceRollStore.set({
        characterId: event.character_id,
        characterName: event.character_name,
        formula: event.formula,
        result: event.result,
        isCritical: event.is_critical,
        breakdown: event.breakdown,
        seed: event.seed,
        vectors: event.vectors,
      });
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('vtt:dice-roll', { detail: event }));
      }
      break;


    case 'DATE_ADVANCED':
      campaignDateStore.set({
        epochDays: event.epoch_days,
        formatted: event.date_formatted,
      });
      break;

    case 'TIME_UPDATE':
      vttTimeStore.applyWsUpdate(event);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('vtt:time-update', { detail: event }));
      }
      break;

    case 'HANDOUT_BROADCAST':
      if (typeof window !== 'undefined') {
        try {
          safeStorageSetItem('vtt_active_broadcast_handout', JSON.stringify(event));
        } catch {
          // ignore serialization errors
        }
        if (typeof window.dispatchEvent === 'function') {
          window.dispatchEvent(new CustomEvent('vtt:handout-broadcast', { detail: event }));
        }
      }
      break;

    case 'HANDOUT_DISMISS':
      if (typeof window !== 'undefined') {
        safeStorageRemoveItem('vtt_active_broadcast_handout');
        if (typeof window.dispatchEvent === 'function') {
          window.dispatchEvent(new CustomEvent('vtt:handout-dismiss', { detail: event }));
        }
      }
      break;

    case 'CHAT_MESSAGE':
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new CustomEvent('vtt:chat-message', { detail: event.message }));
      }
      break;

    case 'DM_WHISPER': {
      const whisper: WhisperMessage = {
        id: event.id,
        target_character_id: event.target_character_id,
        target_pin: event.target_pin,
        sender_name: event.sender_name,
        message: event.message,
        timestamp: typeof event.timestamp === 'number' && Number.isFinite(event.timestamp) ? event.timestamp : Date.now(),
      };
      dmWhispersStore.update((curr) => {
        if (curr.some((w) => w.id === whisper.id)) return curr;
        const next = [whisper, ...curr].slice(0, 50);
        writeVersionedList(WHISPERS_STORAGE_KEY, WHISPERS_SCHEMA_VERSION, next);
        return next;
      });
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new CustomEvent('vtt:dm-whisper', { detail: whisper }));
      }
      break;
    }

    case 'COMBAT_INITIATIVE_UPDATE': {
      const syncData: CombatTurnSync = {
        encounter_id: event.encounter_id,
        round: event.round,
        current_turn_index: event.current_turn_index,
        combatants: event.combatants,
      };
      combatTurnStore.set(syncData);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('vtt:combat-turn-sync', { detail: syncData }));
      }
      break;
    }

    case 'AUTH_FAILURE':
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('vtt:auth-failure', { detail: event }));
      }
      break;

    case 'AUTH_SUCCESS':
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('vtt:auth-success', { detail: event }));
      }
      break;

    case 'TRADE_OFFER':
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('vtt:trade-offer', { detail: event }));
      }
      break;

    case 'TRADE_ACCEPT':
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('vtt:trade-accept', { detail: event }));
      }
      break;

    case 'TRADE_DECLINE':
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('vtt:trade-decline', { detail: event }));
      }
      break;

    case 'TRADE_AUDIT_LOG':
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('vtt:trade-audit', { detail: event }));
      }
      break;

    case 'BATTLEMAT_WS_EVENT':
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('vtt:battlemat-ws-event', { detail: event }));
      }
      break;

    case 'PING_POINT':
    case 'PingPoint':
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('vtt:ping-point', { detail: event }));
      }
      break;

    case 'DRAWING_UPDATE':
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('vtt:drawing-update', { detail: event }));
      }
      break;

    case 'PROP_UPDATE':
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('vtt:prop-update', { detail: event }));
      }
      break;

    case 'TOKEN_MOVE':
    case 'TOKEN_SPAWNED':
    case 'TOKEN_UPDATED':
    case 'TOKEN_REMOVED':
    case 'TokenMoved':
    case 'TokenSpawned':
    case 'TokenUpdated':
    case 'TokenRemoved':
    case 'StateSnapshot':
    case 'STAGING_CURTAIN':
    case 'staging_curtain':
    case 'StagingCurtain':
    case 'PROJECTOR_CURTAIN_STATE':
    case 'projector_curtain_state':
    case 'ProjectorCurtainState':
      routeInboundWsEvent(event);
      break;

    case 'LEASE_RELEASED':
      activeTokenLeases.delete(event.token_id);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('vtt:lease-released', { detail: event }));
      }
      break;

    case 'SYSTEM_MESSAGE':
    case 'AUTH_REQUEST':
      break;
    default:
      routeInboundWsEvent(event);
      break;
  }
  return true;
}

export function sendWsEvent(
  typeOrEvent: string | (WsEvent | any),
  payload?: unknown,
  ephemeral = false
): void {
  if (!socket || socket.readyState !== WebSocket.OPEN) return;

  if (typeof typeOrEvent === 'string') {
    socket.send(JSON.stringify({
      type: typeOrEvent,
      payload,
      ephemeral,
      timestamp: Date.now()
    }));
    return;
  }

  const event = typeOrEvent;
  socket.send(JSON.stringify({
    ...event,
    ephemeral: event.ephemeral ?? false,
    timestamp: event.timestamp ?? Date.now()
  }));

  // Local event dispatch for same-window / LAN fallback
  if (typeof window !== 'undefined') {
    if (event?.type === 'TOGGLE_BLACK_ORB' || event?.type === 'BLACK_ORB_TOGGLE') {
      applyBlackOrbToggleFromWs(event.character_id, event.is_orb_sealed);
      window.dispatchEvent(new CustomEvent('vtt:black-orb-toggle', { detail: event }));
    } else if (event?.type === 'DRAWING_UPDATE') {
      window.dispatchEvent(new CustomEvent('vtt:drawing-update', { detail: event }));
    } else if (event?.type === 'TRADE_OFFER') {
      window.dispatchEvent(new CustomEvent('vtt:trade-offer', { detail: event }));
    } else if (event?.type === 'TRADE_ACCEPT') {
      window.dispatchEvent(new CustomEvent('vtt:trade-accept', { detail: event }));
    } else if (event?.type === 'TRADE_DECLINE') {
      window.dispatchEvent(new CustomEvent('vtt:trade-decline', { detail: event }));
    } else if (event?.type === 'TRADE_AUDIT_LOG') {
      window.dispatchEvent(new CustomEvent('vtt:trade-audit', { detail: event }));
    }
  }
}

// ── Token Lease Heartbeat & Steal Recovery Manager ─────────────────────────

const TOKEN_LEASE_TIMEOUT_MS = 5000;
const TOKEN_LEASE_HEARTBEAT_MS = 2500;

interface ActiveDragLease {
  tokenId: string;
  userId: string;
  heartbeatTimer: ReturnType<typeof setInterval>;
  timeoutTimer: ReturnType<typeof setTimeout>;
}

const activeTokenLeases = new Map<string, ActiveDragLease>();

/**
 * Acquires or renews an exclusive 5-second drag lease on a token.
 * Automatically maintains heartbeats every 2.5 seconds and enforces a 5-second lease timeout.
 */
export function acquireTokenLease(tokenId: string, userId: string): void {
  const existing = activeTokenLeases.get(tokenId);
  if (existing) {
    clearTimeout(existing.timeoutTimer);
    existing.timeoutTimer = setTimeout(() => {
      releaseTokenLease(tokenId, userId);
    }, TOKEN_LEASE_TIMEOUT_MS);
    return;
  }

  sendWsEvent({
    type: 'LEASE_ACQUIRE',
    token_id: tokenId,
    user_id: userId,
  });

  const heartbeatTimer = setInterval(() => {
    sendWsEvent({
      type: 'LEASE_ACQUIRE',
      token_id: tokenId,
      user_id: userId,
    });
  }, TOKEN_LEASE_HEARTBEAT_MS);

  const timeoutTimer = setTimeout(() => {
    releaseTokenLease(tokenId, userId);
  }, TOKEN_LEASE_TIMEOUT_MS);

  activeTokenLeases.set(tokenId, {
    tokenId,
    userId,
    heartbeatTimer,
    timeoutTimer,
  });
}

/**
 * Releases an exclusive drag lease, clearing heartbeats and broadcasting release.
 */
export function releaseTokenLease(tokenId: string, userId: string): void {
  const lease = activeTokenLeases.get(tokenId);
  if (lease) {
    clearInterval(lease.heartbeatTimer);
    clearTimeout(lease.timeoutTimer);
    activeTokenLeases.delete(tokenId);
  }

  sendWsEvent({
    type: 'LEASE_RELEASE',
    token_id: tokenId,
    user_id: userId,
  });

  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('vtt:lease-released', { detail: { token_id: tokenId } })
    );
  }
}

/**
 * Cleans up all locally held token leases on disconnect, page refresh, or navigation.
 */
export function clearAllLocalTokenLeases(): void {
  for (const [tokenId, lease] of activeTokenLeases) {
    clearInterval(lease.heartbeatTimer);
    clearTimeout(lease.timeoutTimer);
    sendWsEvent({
      type: 'LEASE_RELEASE',
      token_id: tokenId,
      user_id: lease.userId,
    });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('vtt:lease-released', { detail: { token_id: tokenId } })
      );
    }
  }
  activeTokenLeases.clear();
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('beforeunload', () => {
    clearAllLocalTokenLeases();
  });
  window.addEventListener('online', () => {
    if (isOfflinePaused) {
      isOfflinePaused = false;
      reconnectAttempts = 0;
      hasLoggedOfflineWarn = false;
      initWebSocket();
    }
  });
}

/**
 * Dispatch an explicit auth rejection packet (useful for local simulation or client session listener)
 */
export function dispatchAuthFailure(message = 'Wrong PIN'): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent('vtt:auth-failure', { detail: { type: 'AUTH_FAILURE', message } }));
  }
}

/**
 * Dispatch a local simulated whisper (useful for direct local testing or offline LAN fallback)
 */
export function dispatchLocalWhisper(whisper: WhisperMessage): void {
  dmWhispersStore.update((curr) => {
    if (curr.some((w) => w.id === whisper.id)) return curr;
    const next = [whisper, ...curr].slice(0, 50);
    writeVersionedList(WHISPERS_STORAGE_KEY, WHISPERS_SCHEMA_VERSION, next);
    return next;
  });
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent('vtt:dm-whisper', { detail: whisper }));
  }
}
