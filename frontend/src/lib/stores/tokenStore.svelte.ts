// frontend/src/lib/stores/tokenStore.svelte.ts
// Svelte 5 In-Memory Reactive Token Store with Unidirectional WebSocket Data Flow.
// Completely purged of Dexie.js (IndexedDB) and localStorage direct writes.
// Authoritative Flow: UI -> WebSocket -> Axum -> SQLite -> Broadcast -> Svelte Stores.

import type { VisionType, LightEmission, VttToken, TokenAura } from '../types/token';
import { sendWsEvent } from '../../stores/websocketStore';
import { canvasStore, type CanvasToken } from '../../stores/canvasStore.svelte';

export type { VisionType, LightEmission, VttToken, TokenAura };

export interface TokenInstance {
  instance_id: string;
  id: string;
  scene_id?: string;
  entity_id?: string | null;
  name: string;
  x: number;
  y: number;
  elevation: number;
  size_cells?: number;
  system_data_json?: string;
  // Runtime canvas and UI properties
  hp?: number;
  maxHp?: number;
  tempHp?: number;
  ac?: number;
  speed?: number;
  size?: string | number;
  imageUrl?: string;
  assetPath?: string;
  conditions?: string[];
  isPlayer?: boolean;
  isGmOnly?: boolean;
  rotation?: number;
  visionType?: VisionType;
  visionRange?: number;
  lightEmission?: LightEmission;
  auras?: TokenAura[];
  [key: string]: any;
}

export function parseSizeToCells(size?: string | number): number {
  if (typeof size === 'number') {
    return Number.isFinite(size) ? Math.max(1, Math.min(6, size)) : 1;
  }
  if (typeof size !== 'string' || !size) return 1;
  const s = size.toLowerCase();
  if (s.includes('tiny') || s.includes('small') || s.includes('medium')) return 1;
  if (s.includes('large')) return 2;
  if (s.includes('huge')) return 3;
  if (s.includes('gargantuan')) return 4;
  return 1;
}

function finiteNum(val: unknown, fallback: number): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

function sanitizeTokenPatch(patch: Partial<TokenInstance>): Partial<TokenInstance> {
  const clean: Partial<TokenInstance> = {};
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'x' || k === 'y' || k === 'elevation' || k === 'hp' || k === 'maxHp' || k === 'tempHp' || k === 'ac' || k === 'rotation' || k === 'visionRange' || k === 'size_cells') {
      if (typeof v === 'number' && Number.isFinite(v)) {
        (clean as Record<string, unknown>)[k] = v;
      }
      continue;
    }
    if (k === 'conditions') {
      if (Array.isArray(v)) {
        clean.conditions = v.filter((c): c is string => typeof c === 'string');
      }
      continue;
    }
    if (k === 'auras') {
      if (Array.isArray(v)) {
        clean.auras = [...v];
      }
      continue;
    }
    (clean as Record<string, unknown>)[k] = v;
  }
  return clean;
}

function normalizeToken(raw: Partial<TokenInstance> & { id?: string; instance_id?: string; name?: string }): TokenInstance {
  const instance_id = raw.instance_id || raw.id || `tok-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const id = raw.id || instance_id;
  const maxHp = Math.max(1, finiteNum(raw.maxHp, 10));
  const hp = Math.max(0, Math.min(maxHp, finiteNum(raw.hp, maxHp)));
  const rawSizeCells = raw.size_cells !== undefined ? finiteNum(raw.size_cells, 1) : parseSizeToCells(raw.size);

  return {
    ...raw,
    instance_id,
    id,
    name: raw.name || 'Token',
    x: finiteNum(raw.x, 0),
    y: finiteNum(raw.y, 0),
    elevation: finiteNum(raw.elevation, 0),
    size_cells: Math.max(1, Math.min(6, rawSizeCells)),
    hp,
    maxHp,
    tempHp: Math.max(0, finiteNum(raw.tempHp, 0)),
    conditions: Array.isArray(raw.conditions)
      ? raw.conditions.filter((c): c is string => typeof c === 'string')
      : [],
    auras: Array.isArray(raw.auras) ? [...raw.auras] : [],
    rotation: finiteNum(raw.rotation, 0),
  };
}

function tokenInstanceToCanvasToken(ti: TokenInstance, existing?: CanvasToken): CanvasToken {
  const maxHp = Math.max(1, finiteNum(ti.maxHp, existing?.maxHp ?? 10));
  const hp = Math.max(0, Math.min(maxHp, finiteNum(ti.hp, existing?.hp ?? maxHp)));
  return {
    id: ti.id || ti.instance_id,
    name: ti.name || existing?.name || 'Token',
    x: finiteNum(ti.x, existing?.x ?? 0),
    y: finiteNum(ti.y, existing?.y ?? 0),
    color:
      typeof ti.color === 'string' && ti.color.trim() !== ''
        ? ti.color
        : existing?.color || (ti.isPlayer ? '#22c55e' : '#ef4444'),
    isPlayer: ti.isPlayer ?? existing?.isPlayer ?? false,
    hp,
    maxHp,
    tempHp: finiteNum(ti.tempHp, existing?.tempHp ?? 0),
    ac: typeof ti.ac === 'number' && Number.isFinite(ti.ac) ? ti.ac : existing?.ac,
    isVisible: ti.isGmOnly ? false : (existing?.isVisible ?? true),
    conditions: Array.isArray(ti.conditions) ? [...ti.conditions] : (existing?.conditions ?? []),
    isOrbSealed: typeof ti.isOrbSealed === 'boolean' ? ti.isOrbSealed : (existing?.isOrbSealed ?? false),
    sizeInCells: Math.max(1, Math.min(6, finiteNum(ti.size_cells, existing?.sizeInCells ?? 1))),
    sightRadiusFeet:
      typeof ti.visionRange === 'number' && Number.isFinite(ti.visionRange)
        ? Math.max(0, ti.visionRange)
        : (existing?.sightRadiusFeet ?? 30),
    elevation: finiteNum(ti.elevation, existing?.elevation ?? 0),
    meta: existing?.meta,
  };
}

function canvasTokenToTokenInstance(ct: CanvasToken, existing?: TokenInstance): TokenInstance {
  return normalizeToken({
    ...existing,
    instance_id: existing?.instance_id || ct.id,
    id: ct.id,
    name: ct.name,
    x: ct.x,
    y: ct.y,
    elevation: ct.elevation ?? existing?.elevation ?? 0,
    size_cells: ct.sizeInCells ?? existing?.size_cells ?? 1,
    hp: ct.hp,
    maxHp: ct.maxHp,
    tempHp: ct.tempHp ?? existing?.tempHp ?? 0,
    ac: ct.ac ?? existing?.ac,
    conditions: [...(ct.conditions ?? [])],
    isPlayer: ct.isPlayer,
    isGmOnly: ct.isVisible === false,
    color: ct.color,
    isOrbSealed: ct.isOrbSealed,
    visionRange: ct.sightRadiusFeet ?? existing?.visionRange,
  });
}

// In-Memory Svelte 5 Rune-backed state (zero Dexie / IndexedDB / localStorage writes)
let tokens = $state<Map<string, TokenInstance>>(new Map());
let selectedTokenId = $state<string | null>(null);
let isSyncingWithCanvas = false;

function syncToCanvasStore(broadcast = true): void {
  if (isSyncingWithCanvas) return;
  isSyncingWithCanvas = true;
  try {
    const existingById = new Map(canvasStore.tokens.map((ct) => [ct.id, ct]));
    const mapped = Array.from(tokens.values()).map((ti) =>
      tokenInstanceToCanvasToken(ti, existingById.get(ti.id || ti.instance_id))
    );
    canvasStore.applyTokensFromTokenStore(mapped, { broadcast, persist: true });
  } finally {
    isSyncingWithCanvas = false;
  }
}

function syncFromCanvasStore(canvasTokens: CanvasToken[]): void {
  if (isSyncingWithCanvas) return;
  isSyncingWithCanvas = true;
  try {
    const next = new Map<string, TokenInstance>();
    for (const ct of canvasTokens) {
      const existing = tokens.get(ct.id) ?? Array.from(tokens.values()).find((t) => t.id === ct.id);
      const instance = canvasTokenToTokenInstance(ct, existing);
      next.set(instance.instance_id, instance);
    }
    tokens = next;
    if (selectedTokenId && !next.has(selectedTokenId)) {
      selectedTokenId = null;
    }
  } finally {
    isSyncingWithCanvas = false;
  }
}

canvasStore.onTokensChanged(syncFromCanvasStore);
if (canvasStore.tokens.length > 0) {
  syncFromCanvasStore(canvasStore.tokens);
}

export const tokenStore = {
  // Authoritative getters
  get all(): TokenInstance[] {
    return Array.from(tokens.values());
  },
  get tokens(): TokenInstance[] {
    return Array.from(tokens.values());
  },
  set tokens(newTokens: TokenInstance[]) {
    tokens = new Map(newTokens.map((t) => {
      const normalized = normalizeToken(t);
      return [normalized.instance_id, normalized];
    }));
    if (selectedTokenId && !tokens.has(selectedTokenId)) {
      selectedTokenId = null;
    }
    syncToCanvasStore(true);
  },
  get: (id: string): TokenInstance | undefined => {
    return tokens.get(id);
  },

  // Selection
  get selectedTokenId(): string | null {
    return selectedTokenId;
  },
  set selectedTokenId(id: string | null) {
    selectedTokenId = id;
  },
  get selectedToken(): TokenInstance | null {
    return selectedTokenId ? tokens.get(selectedTokenId) ?? null : null;
  },
  selectToken(id: string | null): void {
    selectedTokenId = id;
  },

  // Inbound WebSocket Event Handlers (Unidirectional update from server broadcasts)
  handleTokenSpawned: (token: Partial<TokenInstance>): void => {
    const normalized = normalizeToken(token);
    const next = new Map(tokens);
    next.set(normalized.instance_id, normalized);
    tokens = next;
    syncToCanvasStore(false);
  },

  handleTokenMoved: (id: string, x: number, y: number, elevation: number = 0): void => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const t = tokens.get(id);
    if (t) {
      const next = new Map(tokens);
      next.set(id, { ...t, x, y, elevation: Number.isFinite(elevation) ? elevation : t.elevation });
      tokens = next;
      syncToCanvasStore(false);
    }
  },

  handleTokenUpdated: (id: string, patch: Partial<TokenInstance>): void => {
    const t = tokens.get(id);
    if (t) {
      const safePatch = sanitizeTokenPatch(patch);
      const next = new Map(tokens);
      const updated = normalizeToken({ ...t, ...safePatch, id: safePatch.id ?? t.id });
      if (safePatch.id && safePatch.id !== id) {
        updated.instance_id = safePatch.id;
        next.delete(id);
      }
      next.set(updated.instance_id, updated);
      tokens = next;
      syncToCanvasStore(false);
    }
  },

  updateTokenLocally: (id: string, patch: Partial<TokenInstance>): void => {
    const t = tokens.get(id);
    if (t) {
      const safePatch = sanitizeTokenPatch(patch);
      const next = new Map(tokens);
      const updated = normalizeToken({ ...t, ...safePatch, id: safePatch.id ?? t.id });
      if (safePatch.id && safePatch.id !== id) {
        updated.instance_id = safePatch.id;
        next.delete(id);
      }
      next.set(updated.instance_id, updated);
      tokens = next;
      syncToCanvasStore(false);
    }
  },

  handleTokenRemoved: (id: string): void => {
    if (!tokens.has(id)) return;
    const next = new Map(tokens);
    next.delete(id);
    tokens = next;
    if (selectedTokenId === id) {
      selectedTokenId = null;
    }
    syncToCanvasStore(false);
  },

  handleStateSnapshot: (snapshot: TokenInstance[]): void => {
    tokens = new Map(snapshot.map((t) => {
      const normalized = normalizeToken(t);
      return [normalized.instance_id, normalized];
    }));
    if (selectedTokenId && !tokens.has(selectedTokenId)) {
      selectedTokenId = null;
    }
    syncToCanvasStore(false);
  },

  // Outbound User Intent Actions (Dispatches to Axum WebSocket instead of local Dexie mutation)
  requestTokenMove(id: string, x: number, y: number): void {
    sendWsEvent({
      type: 'TOKEN_MOVE',
      id,
      x,
      y,
    });
  },

  requestTokenSpawn(payload: { entity_id: string; scene_id?: string; x: number; y: number }): void {
    sendWsEvent({
      type: 'TOKEN_SPAWN',
      ...payload,
    });
  },

  requestTokenRemove(id: string): void {
    sendWsEvent({
      type: 'TOKEN_REMOVE',
      id,
    });
  },

  requestTokenUpdate(id: string, patch: Partial<TokenInstance>): void {
    sendWsEvent({
      type: 'TOKEN_UPDATE',
      id,
      patch,
    });
  },

  // UI convenience wrappers dispatching intents
  addToken(token: Partial<TokenInstance>): void {
    const normalized = normalizeToken(token);
    const next = new Map(tokens);
    next.set(normalized.instance_id, normalized);
    tokens = next;
    syncToCanvasStore(true);
    sendWsEvent({
      type: 'TOKEN_SPAWN',
      token: normalized,
      entity_id: normalized.entity_id,
      x: normalized.x,
      y: normalized.y,
    });
  },

  moveToken(id: string, x: number, y: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const t = tokens.get(id);
    if (t) {
      const next = new Map(tokens);
      next.set(id, { ...t, x, y });
      tokens = next;
      syncToCanvasStore(true);
    }
    this.requestTokenMove(id, x, y);
  },

  updateToken(id: string, patch: Partial<TokenInstance>): void {
    const safePatch = sanitizeTokenPatch(patch);
    const t = tokens.get(id);
    if (t) {
      const next = new Map(tokens);
      next.set(id, normalizeToken({ ...t, ...safePatch, id: t.id, instance_id: t.instance_id }));
      tokens = next;
      syncToCanvasStore(true);
    }
    this.requestTokenUpdate(id, safePatch);
  },

  deleteToken(id: string): void {
    if (tokens.has(id)) {
      const next = new Map(tokens);
      next.delete(id);
      tokens = next;
      if (selectedTokenId === id) {
        selectedTokenId = null;
      }
      syncToCanvasStore(true);
    }
    this.requestTokenRemove(id);
  },

  setElevation(id: string, elevation: number): void {
    if (!Number.isFinite(elevation)) return;
    const rounded = Math.round(elevation);
    const t = tokens.get(id);
    if (t) {
      const next = new Map(tokens);
      next.set(id, { ...t, elevation: rounded });
      tokens = next;
      syncToCanvasStore(true);
    }
    this.requestTokenUpdate(id, { elevation: rounded });
  },

  setRotation(id: string, rotation: number): void {
    if (!Number.isFinite(rotation)) return;
    const rot = ((rotation % 360) + 360) % 360;
    const t = tokens.get(id);
    if (t) {
      const next = new Map(tokens);
      next.set(id, { ...t, rotation: rot });
      tokens = next;
      syncToCanvasStore(true);
    }
    this.requestTokenUpdate(id, { rotation: rot });
  },

  updateHp(id: string, delta: number): void {
    if (!Number.isFinite(delta)) return;
    const t = tokens.get(id);
    if (t) {
      const maxHp = Math.max(1, t.maxHp ?? 10);
      const nextHp = Math.max(0, Math.min(maxHp, (t.hp ?? maxHp) + delta));
      const next = new Map(tokens);
      next.set(id, { ...t, hp: nextHp });
      tokens = next;
      syncToCanvasStore(true);
      this.requestTokenUpdate(id, { hp: nextHp });
    }
  },

  toggleCondition(id: string, condition: string): void {
    const t = tokens.get(id);
    if (t) {
      const current = t.conditions ? [...t.conditions] : [];
      const idx = current.indexOf(condition);
      if (idx >= 0) current.splice(idx, 1);
      else current.push(condition);
      const next = new Map(tokens);
      next.set(id, { ...t, conditions: current });
      tokens = next;
      syncToCanvasStore(true);
      this.requestTokenUpdate(id, { conditions: current });
    }
  },

  setVision(id: string, visionType: VisionType, visionRange?: number): void {
    const t = tokens.get(id);
    if (t) {
      const nextRange =
        visionRange !== undefined && Number.isFinite(visionRange)
          ? Math.max(0, visionRange)
          : t.visionRange;
      const next = new Map(tokens);
      next.set(id, { ...t, visionType, visionRange: nextRange });
      tokens = next;
      syncToCanvasStore(true);
      this.requestTokenUpdate(id, { visionType, visionRange: nextRange });
    }
  },

  setLightEmission(id: string, emission: Partial<LightEmission>): void {
    const t = tokens.get(id);
    if (t) {
      const lightEmission: LightEmission = {
        brightRadius: emission.brightRadius ?? t.lightEmission?.brightRadius ?? 20,
        dimRadius: emission.dimRadius ?? t.lightEmission?.dimRadius ?? 20,
        color: emission.color ?? t.lightEmission?.color ?? '#ffaa44',
        enabled: emission.enabled ?? t.lightEmission?.enabled ?? true,
      };
      const next = new Map(tokens);
      next.set(id, { ...t, lightEmission });
      tokens = next;
      syncToCanvasStore(true);
      this.requestTokenUpdate(id, { lightEmission });
    }
  },

  addAura(id: string, aura: TokenAura): void {
    const t = tokens.get(id);
    if (t) {
      const auras = t.auras ? [...t.auras] : [];
      const existingIdx = auras.findIndex((a) => a.id === aura.id);
      if (existingIdx >= 0) {
        auras[existingIdx] = aura;
      } else {
        auras.push(aura);
      }
      const next = new Map(tokens);
      next.set(id, { ...t, auras });
      tokens = next;
      syncToCanvasStore(true);
      this.requestTokenUpdate(id, { auras });
    }
  },

  removeAura(id: string, auraId: string): void {
    const t = tokens.get(id);
    if (t && t.auras) {
      const auras = t.auras.filter((a) => a.id !== auraId);
      const next = new Map(tokens);
      next.set(id, { ...t, auras });
      tokens = next;
      syncToCanvasStore(true);
      this.requestTokenUpdate(id, { auras });
    }
  },

  clearAuras(id: string): void {
    const t = tokens.get(id);
    if (t) {
      const next = new Map(tokens);
      next.set(id, { ...t, auras: [] });
      tokens = next;
      syncToCanvasStore(true);
      this.requestTokenUpdate(id, { auras: [] });
    }
  },

  clearTokens(): void {
    tokens = new Map();
    selectedTokenId = null;
    syncToCanvasStore(true);
    sendWsEvent({ type: 'TOKEN_CLEAR' });
  },
};
