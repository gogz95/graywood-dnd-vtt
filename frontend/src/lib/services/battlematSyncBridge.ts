// src/lib/services/battlematSyncBridge.ts
// Cross-Window Sync Bus synchronizing DM canvas to projector via BroadcastChannel & WebSockets

import { canvasStore, type CanvasStateSnapshot } from '../stores/canvasStore';
import { sessionStore } from '../stores/sessionStore';

const CHANNEL_NAME = 'dnd_battlemat_sync';
const MAX_SEEN_SYNC_IDS = 256;
const BRIDGE_SENDER_ID = `bridge-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

let broadcastChannel: BroadcastChannel | null = null;
let dmMessageListener: ((event: MessageEvent<SyncMessage>) => void) | null = null;
let outboundSeq = 0;

export interface SyncMeta {
  msgId: string;
  senderId: string;
  seq: number;
  timestamp: number;
}

export type SyncMessage = (
  | { type: 'REQUEST_INITIAL_STATE' }
  | { type: 'SYNC_FULL_STATE'; payload: CanvasStateSnapshot }
  | { type: 'TOKEN_MOVE'; tokenId: string; x: number; y: number }
  | {
      type: 'GRID_UPDATE';
      gridSize: number;
      gridColor: string;
      offsetX?: number;
      offsetY?: number;
      physicalPpi?: number;
      feetPerSquare?: number;
    }
  | { type: 'MAP_TEXTURE_UPDATE'; url: string; width: number; height: number }
  | { type: 'WALL_GEOMETRY_UPDATE'; mapId: string; walls: any[] }
  | { type: 'FOG_UPDATE'; polygons: Array<Array<{ x: number; y: number }>> }
  | { type: 'OVERHEAD_TILES_SYNC'; payload: any[] }
  | { type: 'PING_POINT'; x: number; y: number; color: string; sender_name: string }
  | { type: 'VIEWPORT_UPDATE'; x: number; y: number; zoom: number; scale?: number; follow_dm?: boolean }
) & { _meta?: SyncMeta };

interface SyncFilterState {
  seenMsgIds: Set<string>;
  lastSeqBySenderCategory: Map<string, number>;
  lastTimestampByCategory: Map<string, number>;
}

function createSyncFilterState(): SyncFilterState {
  return {
    seenMsgIds: new Set<string>(),
    lastSeqBySenderCategory: new Map<string, number>(),
    lastTimestampByCategory: new Map<string, number>(),
  };
}

const dmFilterState = createSyncFilterState();

function ensureChannel(): BroadcastChannel | null {
  if (broadcastChannel) return broadcastChannel;
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return null;
  try {
    broadcastChannel = new BroadcastChannel(CHANNEL_NAME);
    return broadcastChannel;
  } catch {
    broadcastChannel = null;
    return null;
  }
}

function getMessageCategory(msg: SyncMessage): string {
  if (msg.type === 'TOKEN_MOVE') {
    return `TOKEN_MOVE:${msg.tokenId}`;
  }
  return msg.type;
}

function shouldAcceptSyncMessage(
  msg: unknown,
  state: SyncFilterState,
  ignoreSelf = true
): msg is SyncMessage {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return false;
  const candidate = msg as SyncMessage;
  if (typeof candidate.type !== 'string') return false;

  const meta = candidate._meta;
  if (meta && typeof meta === 'object') {
    if (ignoreSelf && meta.senderId === BRIDGE_SENDER_ID) {
      return false;
    }
    if (typeof meta.msgId === 'string') {
      if (state.seenMsgIds.has(meta.msgId)) {
        return false;
      }
      state.seenMsgIds.add(meta.msgId);
      if (state.seenMsgIds.size > MAX_SEEN_SYNC_IDS) {
        const oldest = state.seenMsgIds.values().next().value;
        if (oldest !== undefined) state.seenMsgIds.delete(oldest);
      }
    }

    if (candidate.type === 'REQUEST_INITIAL_STATE') {
      return true;
    }

    const category = getMessageCategory(candidate);
    if (
      typeof meta.senderId === 'string' &&
      typeof meta.seq === 'number' &&
      Number.isFinite(meta.seq)
    ) {
      const key = `${meta.senderId}:${category}`;
      const prevSeq = state.lastSeqBySenderCategory.get(key);
      if (prevSeq !== undefined && meta.seq <= prevSeq) {
        return false;
      }
      state.lastSeqBySenderCategory.set(key, meta.seq);
    } else if (
      (candidate.type === 'SYNC_FULL_STATE' || candidate.type === 'VIEWPORT_UPDATE') &&
      typeof meta.timestamp === 'number' &&
      Number.isFinite(meta.timestamp)
    ) {
      const prevTs = state.lastTimestampByCategory.get(category);
      if (prevTs !== undefined && meta.timestamp < prevTs) {
        return false;
      }
      state.lastTimestampByCategory.set(category, meta.timestamp);
    }
  }

  return true;
}

export function resetSyncBridgeForTest(): void {
  cleanupDmSyncListener();
  dmFilterState.seenMsgIds.clear();
  dmFilterState.lastSeqBySenderCategory.clear();
  dmFilterState.lastTimestampByCategory.clear();
  if (broadcastChannel) {
    try {
      broadcastChannel.close();
    } catch (err) {
      console.warn('[battlematSyncBridge] Failed closing BroadcastChannel during reset:', err);
    }
    broadcastChannel = null;
  }
}

export function broadcastBattlematUpdate(message: SyncMessage) {
  const seq = ++outboundSeq;
  const envelope: SyncMessage = {
    ...message,
    _meta: message._meta ?? {
      msgId: `${BRIDGE_SENDER_ID}:${seq}`,
      senderId: BRIDGE_SENDER_ID,
      seq,
      timestamp: Date.now(),
    },
  };

  let ch = ensureChannel();
  if (ch) {
    try {
      ch.postMessage(envelope);
    } catch {
      try {
        ch.close();
      } catch (err) {
        console.warn('[battlematSyncBridge] Failed closing stale channel:', err);
      }
      broadcastChannel = null;
      ch = ensureChannel();
      try {
        ch?.postMessage(envelope);
      } catch (err) {
        console.warn('[battlematSyncBridge] BroadcastChannel postMessage failed:', err);
      }
    }
  }

  sessionStore.sendWebSocketMessage({
    type: 'BATTLEMAT_WS_EVENT',
    event: envelope,
  });
}

export function initDmSyncListener() {
  const ch = ensureChannel();
  if (!ch) return;

  cleanupDmSyncListener();

  dmMessageListener = (event: MessageEvent<SyncMessage>) => {
    if (!shouldAcceptSyncMessage(event.data, dmFilterState, true)) return;
    if (event.data.type === 'REQUEST_INITIAL_STATE') {
      broadcastBattlematUpdate({
        type: 'SYNC_FULL_STATE',
        payload: canvasStore.getSnapshot(),
      });
    }
  };
  ch.addEventListener('message', dmMessageListener);

  if (
    canvasStore.tokens.length > 0 ||
    canvasStore.mapImageUrl !== '' ||
    canvasStore.walls.length > 0
  ) {
    broadcastBattlematUpdate({
      type: 'SYNC_FULL_STATE',
      payload: canvasStore.getSnapshot(),
    });
  }
}

export function cleanupDmSyncListener() {
  if (broadcastChannel && dmMessageListener) {
    try {
      broadcastChannel.removeEventListener('message', dmMessageListener);
    } catch (err) {
      console.warn('[battlematSyncBridge] Failed removing DM sync listener:', err);
    }
  }
  dmMessageListener = null;
}

export function initProjectorSyncListener(onUpdate: (msg: SyncMessage) => void) {
  const filterState = createSyncFilterState();
  const ch = ensureChannel();

  const handleIncoming = (raw: unknown) => {
    if (!shouldAcceptSyncMessage(raw, filterState, true)) return;
    try {
      onUpdate(raw);
    } catch (err) {
      console.warn('[battlematSyncBridge] Projector subscriber callback threw:', err);
    }
  };

  const bcListener = (event: MessageEvent<SyncMessage>) => {
    handleIncoming(event.data);
  };
  ch?.addEventListener('message', bcListener);

  const unsubWs = sessionStore.subscribe((state) => {
    const last = state.lastReceivedEvent;
    if (last?.type === 'BATTLEMAT_WS_EVENT' && last.event) {
      handleIncoming(last.event);
    }
  });

  const handleVisibilityChange = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      broadcastBattlematUpdate({ type: 'REQUEST_INITIAL_STATE' });
    }
  };
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', handleVisibilityChange);
  }

  broadcastBattlematUpdate({ type: 'REQUEST_INITIAL_STATE' });

  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    if (ch) {
      try {
        ch.removeEventListener('message', bcListener);
      } catch (err) {
        console.warn('[battlematSyncBridge] Failed removing projector listener:', err);
      }
    }
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    }
    unsubWs();
  };
}
