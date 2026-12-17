// canvasStore.svelte.ts — Central reactive battle mat store for DM workstation and projector screen
// Synchronizes tokens, walls, doors, AOE templates, rulers, and viewports across windows/displays via BroadcastChannel.

import type { WallSegment, DoorPrimitive } from '../lib/canvas/parsers/dungeonScrawlParser';
import type { WatabouCityMap } from '../lib/canvas/parsers/watabouParser';
import type { OverheadTile } from '../lib/types/map';
import type { TriggerZone } from '../lib/types/trigger';
import type { VisionSource } from '../lib/canvas/LightShadowRenderer';
import { readVersionedStorage, writeVersionedStorage } from '../lib/utils/safeStorage';
import {
  clampFinite,
  sanitizeViewportTransform,
  MIN_STORE_ZOOM,
  MAX_STORE_ZOOM,
  MAX_PAN_OFFSET,
} from '../lib/canvas/viewportMath';
import { historyStore } from '../lib/stores/historyStore.svelte';


export interface CanvasToken {
  id: string;
  name: string;
  x: number; // grid col (0-indexed)
  y: number; // grid row (0-indexed)
  color: string;
  isPlayer: boolean;
  hp: number;
  maxHp: number;
  tempHp?: number;
  ac?: number;
  isVisible: boolean; // false for DM-hidden monsters
  conditions: string[]; // e.g. ['Blinded', 'Poisoned', 'Concentrating']
  isOrbSealed: boolean; // Aleamos Black Orb temporal amnesia state
  sizeInCells: number; // default 1
  sightRadiusFeet: number; // default 30 (6 cells)
  elevation?: number; // altitude in feet (default 0)
  meta?: Record<string, unknown>;
}


export type SpellAoeType = 'circle' | 'cone' | 'cube' | 'line';

export interface SpellAoeTemplate {
  id: string;
  type: SpellAoeType;
  originX: number; // grid col or world x
  originY: number; // grid row or world y
  targetX?: number; // grid col or world x (direction/extent)
  targetY?: number;
  sizeFeet: number; // e.g. 20 for 20ft radius / side / length
  widthFeet?: number; // width for line spells (default 5ft or 10ft)
  color: string;
  label: string;
  isPublic: boolean; // if true, visible on /projector and companion
}

export interface RulerWaypoint {
  x: number;
  y: number;
  distanceFeet?: number;
}

export interface RulerMeasurement {
  id: string;
  startX: number; // grid coords or world x
  startY: number;
  endX: number;
  endY: number;
  distanceFeet: number;
  waypoints?: RulerWaypoint[];
  segmentDistances?: number[];
  isPublic: boolean;
  color: string;
  rule?: '5e-alt' | 'euclidean';
}

export interface ViewportTransform {
  x: number;
  y: number;
  zoom: number;
}

export interface VisualEffectOverlay {
  id: string;
  url: string;
  name: string;
  x: number; // world x
  y: number; // world y
  gridX: number; // grid col (0-indexed)
  gridY: number; // grid row (0-indexed)
  scale: number; // default 1.0
  rotation: number; // in radians
  opacity: number; // 0.0 - 1.0
  loop?: boolean; // default true
  playbackRate?: number; // default 1.0
}

export interface CanvasStateSnapshot {
  mapImageUrl: string;
  mapWidth?: number;
  mapHeight?: number;
  tokens: CanvasToken[];
  walls: WallSegment[];
  doors: DoorPrimitive[];
  gridSize: number;
  gridOpacity: number;
  gridColor?: string;
  fogExplored: string[];
  aoeTemplates: SpellAoeTemplate[];
  ruler: RulerMeasurement | null;
  dmViewport: ViewportTransform;
  projectorViewport: ViewportTransform;
  dynamicLightingEnabled: boolean;
  wallVisibilityEnabled: boolean;
  effects?: VisualEffectOverlay[];
  overheadTiles?: OverheadTile[];
  triggerZones?: TriggerZone[];
}


export interface BattleMatState {
  tokens: CanvasToken[];
  walls: WallSegment[];
  doors: DoorPrimitive[];
  cityMap: WatabouCityMap | null;
  mapImageUrl: string;
  mapWidth?: number;
  mapHeight?: number;
  gridSize: number;
  gridOpacity: number;
  gridColor?: string;
  activeTokenId: string | null;
  lockProjectorPan: boolean;
  dmViewport: ViewportTransform;
  projectorViewport: ViewportTransform;
  aoeTemplates: SpellAoeTemplate[];
  ruler: RulerMeasurement | null;
  fogExplored: string[]; // Set serialized as array of 'gx,gy'
  dynamicLightingEnabled: boolean;
  wallVisibilityEnabled: boolean;
  effects?: VisualEffectOverlay[];
  overheadTiles?: OverheadTile[];
  triggerZones?: TriggerZone[];
  addonState?: Record<string, unknown>;
}

const STORAGE_KEY = 'vtt_battlemat_state';
const BROADCAST_CHANNEL_NAME = 'dnd_battlemat_sync';
export const CANVAS_STATE_SCHEMA_VERSION = 1;
const MAX_SEEN_BROADCAST_IDS = 256;
const REPLACE_ORDERED_TOPICS = new Set([
  'TOKENS_SYNC',
  'VIEWPORT_DM',
  'VIEWPORT_PROJECTOR',
  'FULL_STATE_SYNC',
  'FOG_EXPLORED_SYNC',
  'WALLS_DOORS_SYNC',
]);

export function sanitizeViewport(
  vp: Partial<ViewportTransform> | null | undefined,
  fallback: ViewportTransform
): ViewportTransform {
  return sanitizeViewportTransform(vp, fallback, {
    minZoom: MIN_STORE_ZOOM,
    maxZoom: MAX_STORE_ZOOM,
    maxOffset: MAX_PAN_OFFSET,
  });
}

export function sanitizeCanvasToken(raw: unknown): CanvasToken | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || r.id.trim() === '') return null;

  const maxHp = clampFinite(r.maxHp, 1, 100_000, 10);
  const hp = clampFinite(r.hp, 0, maxHp, maxHp);
  const conditions = Array.isArray(r.conditions)
    ? r.conditions.filter((c): c is string => typeof c === 'string')
    : [];

  const token: CanvasToken = {
    id: r.id,
    name: typeof r.name === 'string' && r.name.trim() !== '' ? r.name : 'Token',
    x: clampFinite(r.x, -10_000, 10_000, 0),
    y: clampFinite(r.y, -10_000, 10_000, 0),
    color: typeof r.color === 'string' && r.color.trim() !== '' ? r.color : '#6366f1',
    isPlayer: Boolean(r.isPlayer),
    hp,
    maxHp,
    isVisible: typeof r.isVisible === 'boolean' ? r.isVisible : true,
    conditions,
    isOrbSealed: Boolean(r.isOrbSealed),
    sizeInCells: clampFinite(r.sizeInCells, 1, 6, 1),
    sightRadiusFeet: clampFinite(r.sightRadiusFeet, 0, 1000, 30),
    elevation: clampFinite(r.elevation, -10_000, 10_000, 0),
  };

  if (typeof r.tempHp === 'number' && Number.isFinite(r.tempHp)) {
    token.tempHp = Math.max(0, r.tempHp);
  }
  if (typeof r.ac === 'number' && Number.isFinite(r.ac)) {
    token.ac = r.ac;
  }
  if (r.meta && typeof r.meta === 'object' && !Array.isArray(r.meta)) {
    token.meta = r.meta as Record<string, unknown>;
  }

  return token;
}

function sanitizeTokenList(raw: unknown): CanvasToken[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, CanvasToken>();
  for (const item of raw) {
    const clean = sanitizeCanvasToken(item);
    if (clean) {
      byId.set(clean.id, clean);
    }
  }
  return Array.from(byId.values());
}

function sanitizeObjectArray<T extends object>(raw: unknown): T[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is T => Boolean(item) && typeof item === 'object' && !Array.isArray(item));
}

function sanitizeRuler(raw: unknown): RulerMeasurement | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (
    typeof r.id !== 'string' ||
    typeof r.startX !== 'number' || !Number.isFinite(r.startX) ||
    typeof r.startY !== 'number' || !Number.isFinite(r.startY) ||
    typeof r.endX !== 'number' || !Number.isFinite(r.endX) ||
    typeof r.endY !== 'number' || !Number.isFinite(r.endY)
  ) {
    return null;
  }
  return {
    ...(r as unknown as RulerMeasurement),
    distanceFeet: clampFinite(r.distanceFeet, 0, 100_000, 0),
    isPublic: Boolean(r.isPublic),
    color: typeof r.color === 'string' && r.color ? r.color : '#38bdf8',
  };
}

export function createDefaultBattleMatState(): BattleMatState {
  return {
    tokens: [],
    walls: [],
    doors: [],
    cityMap: null,
    mapImageUrl: '',
    mapWidth: 0,
    mapHeight: 0,
    gridSize: 60,
    gridOpacity: 0.35,
    gridColor: '#6366f1',
    activeTokenId: null,
    lockProjectorPan: false,
    dmViewport: { x: 120, y: 80, zoom: 1.0 },
    projectorViewport: { x: 120, y: 80, zoom: 1.0 },
    aoeTemplates: [],
    ruler: null,
    fogExplored: [],
    dynamicLightingEnabled: true,
    wallVisibilityEnabled: true,
    effects: [],
    overheadTiles: [],
    triggerZones: [],
    addonState: {},
  };
}

export function sanitizeCanvasState(
  raw: unknown,
  fallback: BattleMatState = createDefaultBattleMatState()
): BattleMatState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return fallback;
  }
  const r = raw as Record<string, unknown>;
  const tokens = Array.isArray(r.tokens) ? sanitizeTokenList(r.tokens) : fallback.tokens;
  const activeTokenId =
    typeof r.activeTokenId === 'string' && tokens.some((t) => t.id === r.activeTokenId)
      ? r.activeTokenId
      : null;

  return {
    tokens,
    walls: Array.isArray(r.walls) ? sanitizeObjectArray<WallSegment>(r.walls) : fallback.walls,
    doors: Array.isArray(r.doors) ? sanitizeObjectArray<DoorPrimitive>(r.doors) : fallback.doors,
    cityMap:
      r.cityMap && typeof r.cityMap === 'object' && !Array.isArray(r.cityMap)
        ? (r.cityMap as WatabouCityMap)
        : null,
    mapImageUrl: typeof r.mapImageUrl === 'string' ? r.mapImageUrl : fallback.mapImageUrl,
    mapWidth: clampFinite(r.mapWidth, 0, 100_000, fallback.mapWidth ?? 0),
    mapHeight: clampFinite(r.mapHeight, 0, 100_000, fallback.mapHeight ?? 0),
    gridSize: clampFinite(r.gridSize, 10, 400, fallback.gridSize),
    gridOpacity: clampFinite(r.gridOpacity, 0, 1, fallback.gridOpacity),
    gridColor: typeof r.gridColor === 'string' && r.gridColor ? r.gridColor : fallback.gridColor,
    activeTokenId,
    lockProjectorPan:
      typeof r.lockProjectorPan === 'boolean' ? r.lockProjectorPan : fallback.lockProjectorPan,
    dmViewport: sanitizeViewport(r.dmViewport as Partial<ViewportTransform>, fallback.dmViewport),
    projectorViewport: sanitizeViewport(
      r.projectorViewport as Partial<ViewportTransform>,
      fallback.projectorViewport
    ),
    aoeTemplates: Array.isArray(r.aoeTemplates)
      ? sanitizeObjectArray<SpellAoeTemplate>(r.aoeTemplates)
      : fallback.aoeTemplates,
    ruler: r.ruler !== undefined ? sanitizeRuler(r.ruler) : fallback.ruler,
    fogExplored: Array.isArray(r.fogExplored)
      ? r.fogExplored.filter((c): c is string => typeof c === 'string')
      : fallback.fogExplored,
    dynamicLightingEnabled:
      typeof r.dynamicLightingEnabled === 'boolean'
        ? r.dynamicLightingEnabled
        : fallback.dynamicLightingEnabled,
    wallVisibilityEnabled:
      typeof r.wallVisibilityEnabled === 'boolean'
        ? r.wallVisibilityEnabled
        : fallback.wallVisibilityEnabled,
    effects: Array.isArray(r.effects)
      ? sanitizeObjectArray<VisualEffectOverlay>(r.effects)
      : fallback.effects,
    overheadTiles: Array.isArray(r.overheadTiles)
      ? sanitizeObjectArray<OverheadTile>(r.overheadTiles)
      : fallback.overheadTiles,
    triggerZones: Array.isArray(r.triggerZones)
      ? sanitizeObjectArray<TriggerZone>(r.triggerZones)
      : fallback.triggerZones,
    addonState:
      r.addonState && typeof r.addonState === 'object' && !Array.isArray(r.addonState)
        ? (r.addonState as Record<string, unknown>)
        : fallback.addonState,
  };
}

function loadInitialState(): BattleMatState {
  return readVersionedStorage<BattleMatState>(STORAGE_KEY, {
    schemaVersion: CANVAS_STATE_SCHEMA_VERSION,
    fallback: createDefaultBattleMatState,
    parse: (raw) => sanitizeCanvasState(raw),
  }).value;
}

class CanvasStoreClass {
  tokens = $state<CanvasToken[]>([]);
  walls = $state<WallSegment[]>([]);
  doors = $state<DoorPrimitive[]>([]);
  cityMap = $state<WatabouCityMap | null>(null);
  mapImageUrl = $state<string>('');
  mapWidth = $state<number>(0);
  mapHeight = $state<number>(0);
  gridSize = $state<number>(60);
  gridOpacity = $state<number>(0.35);
  gridColor = $state<string>('#6366f1');
  activeTokenId = $state<string | null>(null);
  lockProjectorPan = $state<boolean>(false);
  dmViewport = $state<ViewportTransform>({ x: 0, y: 0, zoom: 1 });
  projectorViewport = $state<ViewportTransform>({ x: 0, y: 0, zoom: 1 });
  aoeTemplates = $state<SpellAoeTemplate[]>([]);
  ruler = $state<RulerMeasurement | null>(null);
  fogExplored = $state<string[]>([]);
  dynamicLightingEnabled = $state<boolean>(true);
  wallVisibilityEnabled = $state<boolean>(true);
  effects = $state<VisualEffectOverlay[]>([]);
  overheadTiles = $state<OverheadTile[]>([]);
  triggerZones = $state<TriggerZone[]>([]);
  /** Imported point-light emitters from UVTT/map files. Fed directly into renderDynamicLighting. */
  sceneLights = $state<VisionSource[]>([]);
  addonState = $state<Record<string, unknown>>({});
  lastPersistQuotaExceeded = $state<boolean>(false);

  private channel: BroadcastChannel | null = null;
  private isBroadcasting = false;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private lastViewportPersistAt = 0;
  private readonly senderId = `canvas-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  private outboundSeq = 0;
  private seenMsgIds = new Set<string>();
  private lastSeqBySenderTopic = new Map<string, number>();
  private lastTimestampByTopic = new Map<string, number>();
  private lastSyncReplyAt = 0;
  private tokenListeners = new Set<(tokens: CanvasToken[]) => void>();

  /**
   * Optional interceptor installed by /projector: when set, remote VIEWPORT_DM
   * updates are routed here (e.g. to feed a smooth-lerp camera target) instead
   * of snapping the local projector viewport immediately.
   */
  remoteViewportHandler: ((vp: ViewportTransform) => void) | null = null;

  constructor() {
    const initial = loadInitialState();
    this.applyStateObject(initial);

    if (typeof window !== 'undefined') {
      if (typeof BroadcastChannel !== 'undefined') {
        try {
          this.channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
          this.channel.onmessage = (event) => {
            if (!event.data) return;
            this.handleRemoteMessage(event.data);
          };
        } catch {
          this.channel = null;
        }
      }

      if (typeof window.addEventListener === 'function') {
        const flushPendingPersist = () => {
          if (this.persistTimer) {
            clearTimeout(this.persistTimer);
            this.persistTimer = null;
            this.persist();
          }
        };
        window.addEventListener('pagehide', flushPendingPersist);
        window.addEventListener('beforeunload', flushPendingPersist);

        window.addEventListener('vtt:black-orb-toggle', ((event: CustomEvent) => {
          if (event.detail?.character_id) {
            this.updateToken(event.detail.character_id, {
              isOrbSealed: Boolean(event.detail.is_orb_sealed),
            });
          }
        }) as EventListener);
      }
    }
  }

  private applyStateObject(initial: BattleMatState) {
    this.tokens = initial.tokens;
    this.walls = initial.walls;
    this.doors = initial.doors;
    this.cityMap = initial.cityMap;
    this.mapImageUrl = initial.mapImageUrl;
    this.mapWidth = initial.mapWidth ?? 0;
    this.mapHeight = initial.mapHeight ?? 0;
    this.gridSize = initial.gridSize;
    this.gridOpacity = initial.gridOpacity;
    this.gridColor = initial.gridColor || '#6366f1';
    this.activeTokenId = initial.activeTokenId;
    this.lockProjectorPan = initial.lockProjectorPan;
    this.dmViewport = initial.dmViewport;
    this.projectorViewport = initial.projectorViewport;
    this.aoeTemplates = initial.aoeTemplates;
    this.ruler = initial.ruler;
    this.fogExplored = initial.fogExplored;
    this.dynamicLightingEnabled = initial.dynamicLightingEnabled;
    this.wallVisibilityEnabled = initial.wallVisibilityEnabled;
    this.effects = initial.effects || [];
    this.overheadTiles = initial.overheadTiles || [];
    this.triggerZones = initial.triggerZones || [];
    this.addonState = initial.addonState || {};
  }

  onTokensChanged(listener: (tokens: CanvasToken[]) => void): () => void {
    this.tokenListeners.add(listener);
    return () => {
      this.tokenListeners.delete(listener);
    };
  }

  private notifyTokensChanged() {
    const snapshot = $state.snapshot(this.tokens);
    for (const listener of Array.from(this.tokenListeners)) {
      try {
        listener(snapshot);
      } catch {
        // isolate subscriber errors
      }
    }
  }

  reloadFromStorage(): void {
    const initial = loadInitialState();
    this.applyStateObject(initial);
    this.notifyTokensChanged();
  }

  private broadcast(type: string, payload: unknown) {
    if (this.isBroadcasting) return;
    this.isBroadcasting = true;
    try {
      if (type === 'VIEWPORT_DM' || type === 'VIEWPORT_PROJECTOR') {
        this.scheduleViewportPersist();
      } else if (type !== 'REQUEST_SYNC') {
        this.persist();
      }

      if (!this.channel) return;
      let cleanPayload: any;
      try {
        cleanPayload = $state.snapshot(payload);
      } catch {
        cleanPayload = JSON.parse(JSON.stringify(payload));
      }
      const seq = ++this.outboundSeq;
      this.channel.postMessage({
        type,
        payload: cleanPayload,
        timestamp: Date.now(),
        senderId: this.senderId,
        seq,
        msgId: `${this.senderId}:${seq}`,
      });
    } catch (err) {
      console.warn('Failed to broadcast battlemat message:', err);
    } finally {
      this.isBroadcasting = false;
    }
  }

  private scheduleViewportPersist() {
    const now = Date.now();
    if (now - this.lastViewportPersistAt >= 200) {
      this.lastViewportPersistAt = now;
      this.persist();
      return;
    }
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.lastViewportPersistAt = Date.now();
      this.persist();
    }, 200);
  }

  persist(): boolean {
    if (typeof localStorage === 'undefined') return false;
    try {
      const snapshot: BattleMatState = {
        tokens: $state.snapshot(this.tokens),
        walls: $state.snapshot(this.walls),
        doors: $state.snapshot(this.doors),
        cityMap: $state.snapshot(this.cityMap),
        mapImageUrl: this.mapImageUrl,
        mapWidth: this.mapWidth,
        mapHeight: this.mapHeight,
        gridSize: this.gridSize,
        gridOpacity: this.gridOpacity,
        gridColor: this.gridColor,
        activeTokenId: this.activeTokenId,
        lockProjectorPan: this.lockProjectorPan,
        dmViewport: { ...this.dmViewport },
        projectorViewport: { ...this.projectorViewport },
        aoeTemplates: $state.snapshot(this.aoeTemplates),
        ruler: this.ruler ? { ...this.ruler } : null,
        fogExplored: [...this.fogExplored],
        dynamicLightingEnabled: this.dynamicLightingEnabled,
        wallVisibilityEnabled: this.wallVisibilityEnabled,
        effects: $state.snapshot(this.effects),
        overheadTiles: $state.snapshot(this.overheadTiles),
        triggerZones: $state.snapshot(this.triggerZones),
        addonState: $state.snapshot(this.addonState),
      };
      const res = writeVersionedStorage(STORAGE_KEY, CANVAS_STATE_SCHEMA_VERSION, snapshot as unknown as Record<string, unknown>);
      this.lastPersistQuotaExceeded = res.quotaExceeded;
      return res.ok;
    } catch {
      return false;
    }
  }

  applyRemoteBroadcastMessage(msg: unknown): boolean {
    return this.handleRemoteMessage(msg);
  }

  private handleRemoteMessage(msg: unknown): boolean {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return false;
    const envelope = msg as {
      type?: unknown;
      payload?: any;
      senderId?: unknown;
      seq?: unknown;
      msgId?: unknown;
      timestamp?: unknown;
    };
    if (typeof envelope.type !== 'string') return false;
    if (typeof envelope.senderId === 'string' && envelope.senderId === this.senderId) return false;

    if (typeof envelope.msgId === 'string') {
      if (this.seenMsgIds.has(envelope.msgId)) return false;
      this.seenMsgIds.add(envelope.msgId);
      if (this.seenMsgIds.size > MAX_SEEN_BROADCAST_IDS) {
        const oldest = this.seenMsgIds.values().next().value;
        if (oldest !== undefined) this.seenMsgIds.delete(oldest);
      }
    }

    const { type, payload } = envelope;
    const topic =
      type === 'TOKEN_UPDATE' && payload && typeof payload.id === 'string'
        ? `TOKEN_UPDATE:${payload.id}`
        : type;

    if (
      type !== 'REQUEST_SYNC' &&
      typeof envelope.senderId === 'string' &&
      typeof envelope.seq === 'number' &&
      Number.isFinite(envelope.seq)
    ) {
      const seqKey = `${envelope.senderId}:${topic}`;
      const prevSeq = this.lastSeqBySenderTopic.get(seqKey);
      if (prevSeq !== undefined && envelope.seq <= prevSeq) return false;
      this.lastSeqBySenderTopic.set(seqKey, envelope.seq);
    } else if (
      REPLACE_ORDERED_TOPICS.has(type) &&
      typeof envelope.timestamp === 'number' &&
      Number.isFinite(envelope.timestamp)
    ) {
      const prevTs = this.lastTimestampByTopic.get(topic);
      if (prevTs !== undefined && envelope.timestamp < prevTs) return false;
      this.lastTimestampByTopic.set(topic, envelope.timestamp);
    }

    switch (type) {
      case 'TOKENS_SYNC':
        if (!Array.isArray(payload)) return false;
        this.tokens = sanitizeTokenList(payload);
        if (this.activeTokenId && !this.tokens.some((t) => t.id === this.activeTokenId)) {
          this.activeTokenId = null;
        }
        this.notifyTokensChanged();
        break;
      case 'TOKEN_UPDATE':
        if (!payload || typeof payload !== 'object' || typeof payload.id !== 'string') return false;
        this.tokens = this.tokens.map((t) => {
          if (t.id !== payload.id) return t;
          return sanitizeCanvasToken({ ...t, ...payload, id: t.id }) ?? t;
        });
        this.notifyTokensChanged();
        break;
      case 'VIEWPORT_DM': {
        const safe = sanitizeViewport(payload, this.dmViewport);
        this.dmViewport = safe;
        if (this.remoteViewportHandler) {
          this.remoteViewportHandler(safe);
          break;
        }
        if (!this.lockProjectorPan) {
          this.projectorViewport = { ...safe };
        }
        break;
      }
      case 'VIEWPORT_PROJECTOR':
        this.projectorViewport = sanitizeViewport(payload, this.projectorViewport);
        break;
      case 'LOCK_PROJECTOR_PAN':
        if (typeof payload !== 'boolean') return false;
        this.lockProjectorPan = payload;
        break;
      case 'ACTIVE_TOKEN':
        this.activeTokenId = typeof payload === 'string' ? payload : null;
        break;
      case 'AOE_TEMPLATES_SYNC':
        if (!Array.isArray(payload)) return false;
        this.aoeTemplates = sanitizeObjectArray<SpellAoeTemplate>(payload);
        break;
      case 'RULER_SYNC':
        this.ruler = payload === null ? null : sanitizeRuler(payload);
        break;
      case 'WALLS_DOORS_SYNC':
        if (!payload || typeof payload !== 'object') return false;
        if (Array.isArray(payload.walls)) this.walls = sanitizeObjectArray<WallSegment>(payload.walls);
        if (Array.isArray(payload.doors)) this.doors = sanitizeObjectArray<DoorPrimitive>(payload.doors);
        break;
      case 'DOOR_TOGGLE':
        if (!payload || typeof payload.id !== 'string') return false;
        this.doors = this.doors.map((d) =>
          d.id === payload.id
            ? {
                ...d,
                state: payload.state ?? d.state,
                portalState: payload.portalState ?? d.portalState,
              }
            : d
        );
        break;
      case 'FOG_EXPLORED_SYNC':
        if (!Array.isArray(payload)) return false;
        this.fogExplored = payload.filter((c): c is string => typeof c === 'string');
        break;
      case 'EFFECTS_SYNC':
        this.effects = Array.isArray(payload) ? sanitizeObjectArray<VisualEffectOverlay>(payload) : [];
        break;
      case 'EFFECT_UPDATE':
        if (!payload || typeof payload.id !== 'string') return false;
        this.effects = this.effects.map((e) => (e.id === payload.id ? { ...e, ...payload } : e));
        break;
      case 'OVERHEAD_TILES_SYNC':
        this.overheadTiles = Array.isArray(payload) ? sanitizeObjectArray<OverheadTile>(payload) : [];
        break;
      case 'OVERHEAD_TILE_UPDATE':
        if (!payload || typeof payload.id !== 'string') return false;
        this.overheadTiles = this.overheadTiles.map((t) =>
          t.id === payload.id ? { ...t, ...payload } : t
        );
        break;
      case 'TRIGGER_ZONES_SYNC':
        this.triggerZones = Array.isArray(payload) ? sanitizeObjectArray<TriggerZone>(payload) : [];
        break;
      case 'TRIGGER_ZONE_UPDATE':
        if (!payload || typeof payload.id !== 'string') return false;
        this.triggerZones = this.triggerZones.map((z) =>
          z.id === payload.id ? { ...z, ...payload } : z
        );
        break;
      case 'FULL_STATE_SYNC':
        if (payload && typeof payload === 'object') {
          this.hydrateFromRemoteSnapshot(payload);
        }
        break;
      case 'ADDON_STATE_PATCH':
        if (payload?.addonId && typeof payload.addonId === 'string') {
          this.addonState = { ...this.addonState, [payload.addonId]: payload.state };
        }
        break;
      case 'REQUEST_SYNC':
        if (!this.remoteViewportHandler && Date.now() - this.lastSyncReplyAt > 100) {
          this.lastSyncReplyAt = Date.now();
          this.broadcast('FULL_STATE_SYNC', this.getSnapshot());
        }
        break;
      default:
        return false;
    }
    return true;
  }

  // ── Non-echoing Remote/Projector Hydration & TokenStore Sync ───────────────

  hydrateFromRemoteSnapshot(
    snapshot: Partial<CanvasStateSnapshot> & { addonState?: Record<string, unknown> },
    options?: { filterToken?: (t: CanvasToken) => boolean }
  ): void {
    if (!snapshot || typeof snapshot !== 'object') return;
    if (typeof snapshot.mapImageUrl === 'string') this.mapImageUrl = snapshot.mapImageUrl;
    if (typeof snapshot.mapWidth === 'number' && Number.isFinite(snapshot.mapWidth)) {
      this.mapWidth = Math.max(0, snapshot.mapWidth);
    }
    if (typeof snapshot.mapHeight === 'number' && Number.isFinite(snapshot.mapHeight)) {
      this.mapHeight = Math.max(0, snapshot.mapHeight);
    }
    if (typeof snapshot.gridSize === 'number' && Number.isFinite(snapshot.gridSize)) {
      this.gridSize = clampFinite(snapshot.gridSize, 10, 400, this.gridSize);
    }
    if (typeof snapshot.gridOpacity === 'number' && Number.isFinite(snapshot.gridOpacity)) {
      this.gridOpacity = clampFinite(snapshot.gridOpacity, 0, 1, this.gridOpacity);
    }
    if (typeof snapshot.gridColor === 'string' && snapshot.gridColor) {
      this.gridColor = snapshot.gridColor;
    }
    if (Array.isArray(snapshot.walls)) this.walls = sanitizeObjectArray<WallSegment>(snapshot.walls);
    if (Array.isArray(snapshot.doors)) this.doors = sanitizeObjectArray<DoorPrimitive>(snapshot.doors);
    if (Array.isArray(snapshot.fogExplored)) {
      this.fogExplored = snapshot.fogExplored.filter((c): c is string => typeof c === 'string');
    }
    if (typeof snapshot.dynamicLightingEnabled === 'boolean') {
      this.dynamicLightingEnabled = snapshot.dynamicLightingEnabled;
    }
    if (typeof snapshot.wallVisibilityEnabled === 'boolean') {
      this.wallVisibilityEnabled = snapshot.wallVisibilityEnabled;
    }
    if (Array.isArray(snapshot.aoeTemplates)) {
      this.aoeTemplates = sanitizeObjectArray<SpellAoeTemplate>(snapshot.aoeTemplates);
    }
    if (snapshot.ruler !== undefined) {
      this.ruler = snapshot.ruler === null ? null : sanitizeRuler(snapshot.ruler);
    }
    if (Array.isArray(snapshot.overheadTiles)) {
      this.overheadTiles = sanitizeObjectArray<OverheadTile>(snapshot.overheadTiles);
    }
    if (snapshot.dmViewport) {
      this.dmViewport = sanitizeViewport(snapshot.dmViewport, this.dmViewport);
    }
    if (!this.lockProjectorPan && snapshot.projectorViewport) {
      this.projectorViewport = sanitizeViewport(snapshot.projectorViewport, this.projectorViewport);
    }
    if (snapshot.addonState && typeof snapshot.addonState === 'object' && !Array.isArray(snapshot.addonState)) {
      this.addonState = snapshot.addonState;
    }
    if (Array.isArray(snapshot.tokens)) {
      const sanitized = sanitizeTokenList(snapshot.tokens);
      this.tokens = options?.filterToken ? sanitized.filter(options.filterToken) : sanitized;
      if (this.activeTokenId && !this.tokens.some((t) => t.id === this.activeTokenId)) {
        this.activeTokenId = null;
      }
      this.notifyTokensChanged();
    }
  }

  applyRemoteTokenMove(id: string, gx: number, gy: number): void {
    if (!Number.isFinite(gx) || !Number.isFinite(gy)) return;
    let changed = false;
    this.tokens = this.tokens.map((t) => {
      if (t.id === id) {
        changed = true;
        return { ...t, x: gx, y: gy };
      }
      return t;
    });
    if (changed) this.notifyTokensChanged();
  }

  applyRemoteGrid(gridSize?: number, gridColor?: string): void {
    if (typeof gridSize === 'number' && Number.isFinite(gridSize)) {
      this.gridSize = clampFinite(gridSize, 10, 400, this.gridSize);
    }
    if (typeof gridColor === 'string' && gridColor) {
      this.gridColor = gridColor;
    }
  }

  applyRemoteOverheadTiles(tiles: OverheadTile[]): void {
    this.overheadTiles = sanitizeObjectArray<OverheadTile>(tiles);
  }

  applyRemoteMapTexture(url: string, width?: number, height?: number): void {
    if (typeof url !== 'string') return;
    this.mapImageUrl = url;
    if (typeof width === 'number' && Number.isFinite(width)) {
      this.mapWidth = Math.max(0, width);
    }
    if (typeof height === 'number' && Number.isFinite(height)) {
      this.mapHeight = Math.max(0, height);
    }
  }

  applyTokensFromTokenStore(
    incoming: CanvasToken[],
    options: { broadcast?: boolean; persist?: boolean } = { broadcast: true, persist: true }
  ): void {
    this.tokens = sanitizeTokenList(incoming);
    if (this.activeTokenId && !this.tokens.some((t) => t.id === this.activeTokenId)) {
      this.activeTokenId = null;
    }
    if (options.broadcast) {
      this.broadcast('TOKENS_SYNC', this.tokens);
    } else if (options.persist) {
      this.persist();
    }
  }

  // ── Public Mutators & Undo/Redo Ring Buffer Helpers ───────────────────────

  private cloneSlice<T>(val: T): T {
    try {
      return structuredClone($state.snapshot(val)) as unknown as T;
    } catch {
      return JSON.parse(JSON.stringify(val)) as T;
    }
  }

  private captureUndoPatch(): {
    tokens: CanvasToken[];
    walls: WallSegment[];
    doors: DoorPrimitive[];
    fogExplored: string[];
    gridSize: number;
    mapImageUrl: string;
    mapWidth?: number;
    mapHeight?: number;
  } {
    return {
      tokens: this.cloneSlice(this.tokens),
      walls: this.cloneSlice(this.walls),
      doors: this.cloneSlice(this.doors),
      fogExplored: [...this.fogExplored],
      gridSize: this.gridSize,
      mapImageUrl: this.mapImageUrl,
      mapWidth: this.mapWidth,
      mapHeight: this.mapHeight,
    };
  }

  private applyUndoPatch(patch: ReturnType<CanvasStoreClass['captureUndoPatch']>) {
    this.tokens = this.cloneSlice(patch.tokens);
    this.walls = this.cloneSlice(patch.walls);
    this.doors = this.cloneSlice(patch.doors);
    this.fogExplored = [...patch.fogExplored];
    this.gridSize = patch.gridSize;
    this.mapImageUrl = patch.mapImageUrl;
    this.mapWidth = patch.mapWidth ?? 0;
    this.mapHeight = patch.mapHeight ?? 0;
    if (this.activeTokenId && !this.tokens.some((t) => t.id === this.activeTokenId)) {
      this.activeTokenId = null;
    }
    this.notifyTokensChanged();
    this.broadcast('FULL_STATE_SYNC', this.getSnapshot());
  }

  private recordBattlematEdit(
    label: string,
    before: ReturnType<CanvasStoreClass['captureUndoPatch']>
  ) {
    if (historyStore.isApplyingHistory || this.isBroadcasting) return;
    const after = this.captureUndoPatch();
    historyStore.recordAction({
      id: `bm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      label,
      timestamp: Date.now(),
      undo: () => this.applyUndoPatch(before),
      redo: () => this.applyUndoPatch(after),
    });
  }

  setTokens(newTokens: CanvasToken[]) {
    this.tokens = sanitizeTokenList(newTokens);
    if (this.activeTokenId && !this.tokens.some((t) => t.id === this.activeTokenId)) {
      this.activeTokenId = null;
    }
    this.notifyTokensChanged();
    this.broadcast('TOKENS_SYNC', this.tokens);
  }

  addToken(token: CanvasToken) {
    const clean = sanitizeCanvasToken(token);
    if (!clean) return;
    const before = this.captureUndoPatch();
    const exists = this.tokens.some((t) => t.id === clean.id);
    this.tokens = exists
      ? this.tokens.map((t) => (t.id === clean.id ? clean : t))
      : [...this.tokens, clean];
    this.notifyTokensChanged();
    this.broadcast('TOKENS_SYNC', this.tokens);
    this.recordBattlematEdit(`Add Token: ${clean.name}`, before);
  }

  removeToken(id: string) {
    const existing = this.tokens.find((t) => t.id === id);
    if (!existing) return;
    const before = this.captureUndoPatch();
    this.tokens = this.tokens.filter((t) => t.id !== id);
    if (this.activeTokenId === id) {
      this.activeTokenId = null;
    }
    this.notifyTokensChanged();
    this.broadcast('TOKENS_SYNC', this.tokens);
    this.recordBattlematEdit(`Remove Token: ${existing.name}`, before);
  }

  moveToken(id: string, gx: number, gy: number) {
    if (!Number.isFinite(gx) || !Number.isFinite(gy)) return;
    const target = this.tokens.find((t) => t.id === id);
    if (!target || (target.x === gx && target.y === gy)) return;
    const before = this.captureUndoPatch();
    this.tokens = this.tokens.map((t) => {
      if (t.id === id) {
        return { ...t, x: gx, y: gy };
      }
      return t;
    });

    // Mark surrounding cells as explored
    this.exploreAround(gx, gy, 4);

    this.notifyTokensChanged();
    this.broadcast('TOKENS_SYNC', $state.snapshot(this.tokens));
    this.recordBattlematEdit(`Move Token: ${target.name}`, before);
  }

  updateToken(id: string, patch: Partial<CanvasToken>) {
    const target = this.tokens.find((t) => t.id === id);
    if (!target) return;
    const before = this.captureUndoPatch();
    this.tokens = this.tokens.map((t) => {
      if (t.id !== id) return t;
      return sanitizeCanvasToken({ ...t, ...patch, id: t.id }) ?? t;
    });
    const cleanPatch: Record<string, any> = { id };
    for (const [k, v] of Object.entries(patch)) {
      if (typeof v !== 'function' && typeof v !== 'symbol') {
        cleanPatch[k] = Array.isArray(v) ? [...v] : v;
      }
    }
    this.notifyTokensChanged();
    this.broadcast('TOKEN_UPDATE', cleanPatch);
    this.recordBattlematEdit(`Update Token: ${target.name}`, before);
  }

  toggleTokenCondition(tokenId: string, condition: string) {
    const target = this.tokens.find((t) => t.id === tokenId);
    if (!target) return;
    const before = this.captureUndoPatch();
    this.tokens = this.tokens.map((t) => {
      if (t.id === tokenId) {
        const hasCond = t.conditions.includes(condition);
        const next = hasCond
          ? t.conditions.filter((c) => c !== condition)
          : [...t.conditions, condition];
        return { ...t, conditions: next };
      }
      return t;
    });
    this.notifyTokensChanged();
    this.broadcast('TOKENS_SYNC', this.tokens);
    this.recordBattlematEdit(`Toggle Condition (${condition})`, before);
  }

  setActiveToken(tokenId: string | null) {
    this.activeTokenId = tokenId;
    this.broadcast('ACTIVE_TOKEN', tokenId);
  }

  centerOnToken(tokenId: string, target: 'dm' | 'projector' | 'both' = 'both') {
    const tok = this.tokens.find(t => t.id === tokenId);
    if (!tok) return;

    const screenW = typeof window !== 'undefined' ? window.innerWidth : 1200;
    const screenH = typeof window !== 'undefined' ? window.innerHeight : 800;

    const targetX = -(tok.x * this.gridSize) + (screenW / 2);
    const targetY = -(tok.y * this.gridSize) + (screenH / 2);

    if (target === 'dm' || target === 'both') {
      this.dmViewport = sanitizeViewport({ ...this.dmViewport, x: targetX, y: targetY }, this.dmViewport);
      this.broadcast('VIEWPORT_DM', this.dmViewport);
    }

    if ((target === 'projector' || target === 'both') && !this.lockProjectorPan) {
      this.projectorViewport = sanitizeViewport(
        { ...this.projectorViewport, x: targetX, y: targetY },
        this.projectorViewport
      );
      this.broadcast('VIEWPORT_PROJECTOR', this.projectorViewport);
    }
  }

  setDmViewport(vp: ViewportTransform) {
    const safe = sanitizeViewport(vp, this.dmViewport);
    this.dmViewport = safe;
    if (!this.lockProjectorPan) {
      this.projectorViewport = { ...safe };
    }
    this.broadcast('VIEWPORT_DM', safe);
  }

  setProjectorViewport(vp: ViewportTransform) {
    const safe = sanitizeViewport(vp, this.projectorViewport);
    this.projectorViewport = safe;
    this.broadcast('VIEWPORT_PROJECTOR', safe);
  }

  getAddonState<T = unknown>(addonId: string): T | undefined {
    return this.addonState[addonId] as T | undefined;
  }

  setAddonState<T = unknown>(addonId: string, state: T) {
    this.addonState = { ...this.addonState, [addonId]: state };
    this.broadcast('ADDON_STATE_PATCH', { addonId, state });
  }

  toggleLockProjectorPan() {
    this.lockProjectorPan = !this.lockProjectorPan;
    this.broadcast('LOCK_PROJECTOR_PAN', this.lockProjectorPan);
  }

  setWallsAndDoors(walls: WallSegment[], doors: DoorPrimitive[]) {
    const before = this.captureUndoPatch();
    this.walls = walls;
    this.doors = doors;
    this.broadcast('WALLS_DOORS_SYNC', { walls, doors });
    this.recordBattlematEdit('Update Walls & Doors', before);
  }

  /** Replaces the set of imported scene point-lights (UVTT torches, ambient emitters). */
  setSceneLights(lights: VisionSource[]) {
    this.sceneLights = lights;
  }

  toggleDoor(doorId: string) {
    const door = this.doors.find(d => d.id === doorId);
    if (!door) return;
    const before = this.captureUndoPatch();
    const current = (door.portalState || (door.state ? door.state.toLowerCase() : 'closed')) as 'open' | 'closed' | 'locked';
    // Cycle: closed -> open -> locked -> closed (or if secret, closed -> open -> closed)
    let nextState: 'open' | 'closed' | 'locked' = 'open';
    if (current === 'open') {
      nextState = 'closed';
    } else if (current === 'closed') {
      nextState = door.portalType === 'secret' ? 'open' : 'open';
    } else if (current === 'locked') {
      nextState = 'open';
    }

    const nextDoorState = (nextState.toUpperCase()) as 'OPEN' | 'CLOSED' | 'LOCKED';
    this.doors = this.doors.map(d => d.id === doorId ? {
      ...d,
      state: nextDoorState,
      portalState: nextState,
    } : d);
    this.broadcast('DOOR_TOGGLE', { id: doorId, state: nextDoorState, portalState: nextState });
    this.recordBattlematEdit('Toggle Door', before);
  }

  setPortalState(doorId: string, state: 'open' | 'closed' | 'locked') {
    const before = this.captureUndoPatch();
    const doorState = state.toUpperCase() as 'OPEN' | 'CLOSED' | 'LOCKED';
    this.doors = this.doors.map(d => d.id === doorId ? {
      ...d,
      state: doorState,
      portalState: state,
    } : d);
    this.broadcast('DOOR_TOGGLE', { id: doorId, state: doorState, portalState: state });
    this.recordBattlematEdit(`Set Door ${state}`, before);
  }

  addAoeTemplate(template: SpellAoeTemplate) {
    this.aoeTemplates = [...this.aoeTemplates, template];
    this.broadcast('AOE_TEMPLATES_SYNC', this.aoeTemplates);
  }

  removeAoeTemplate(id: string) {
    this.aoeTemplates = this.aoeTemplates.filter(t => t.id !== id);
    this.broadcast('AOE_TEMPLATES_SYNC', this.aoeTemplates);
  }

  clearAoeTemplates() {
    this.aoeTemplates = [];
    this.broadcast('AOE_TEMPLATES_SYNC', []);
  }

  setRuler(ruler: RulerMeasurement | null) {
    this.ruler = ruler;
    this.broadcast('RULER_SYNC', ruler);
  }

  exploreAround(gx: number, gy: number, radiusCells: number) {
    const added: string[] = [];
    for (let dx = -radiusCells; dx <= radiusCells; dx++) {
      for (let dy = -radiusCells; dy <= radiusCells; dy++) {
        if (dx * dx + dy * dy <= radiusCells * radiusCells) {
          const key = `${gx + dx},${gy + dy}`;
          if (!this.fogExplored.includes(key)) {
            added.push(key);
          }
        }
      }
    }
    if (added.length > 0) {
      this.fogExplored = [...this.fogExplored, ...added];
      this.broadcast('FOG_EXPLORED_SYNC', this.fogExplored);
    }
  }

  addWallSegment(wall: WallSegment) {
    const before = this.captureUndoPatch();
    this.walls = [...this.walls, wall];
    this.broadcast('WALLS_DOORS_SYNC', { walls: this.walls, doors: this.doors });
    this.recordBattlematEdit('Add Wall Segment', before);
  }

  addWallSegments(walls: WallSegment[]) {
    if (walls.length === 0) return;
    const before = this.captureUndoPatch();
    this.walls = [...this.walls, ...walls];
    this.broadcast('WALLS_DOORS_SYNC', { walls: this.walls, doors: this.doors });
    this.recordBattlematEdit(`Add ${walls.length} Wall Segment(s)`, before);
  }

  clearWalls() {
    if (this.walls.length === 0) return;
    const before = this.captureUndoPatch();
    this.walls = [];
    this.broadcast('WALLS_DOORS_SYNC', { walls: [], doors: this.doors });
    this.recordBattlematEdit('Clear Walls', before);
  }

  carveFog(cells: string[]) {
    const before = this.captureUndoPatch();
    const next = Array.from(new Set([...this.fogExplored, ...cells]));
    if (next.length === this.fogExplored.length) return;
    this.fogExplored = next;
    this.broadcast('FOG_EXPLORED_SYNC', this.fogExplored);
    this.recordBattlematEdit('Reveal Fog', before);
  }

  revealFogAt(gx: number, gy: number) {
    this.carveFog([`${gx},${gy}`]);
  }

  concealFog(cells: string[]) {
    const cellSet = new Set(cells);
    const next = this.fogExplored.filter(c => !cellSet.has(c));
    if (next.length === this.fogExplored.length) return;
    const before = this.captureUndoPatch();
    this.fogExplored = next;
    this.broadcast('FOG_EXPLORED_SYNC', this.fogExplored);
    this.recordBattlematEdit('Shroud Fog', before);
  }

  clearFog() {
    if (this.fogExplored.length === 0) return;
    const before = this.captureUndoPatch();
    this.fogExplored = [];
    this.broadcast('FOG_EXPLORED_SYNC', []);
    this.recordBattlematEdit('Reset Fog', before);
  }

  revealAllFog(widthCells = 40, heightCells = 30) {
    const before = this.captureUndoPatch();
    const allCells: string[] = [];
    for (let x = 0; x < widthCells; x++) {
      for (let y = 0; y < heightCells; y++) {
        allCells.push(`${x},${y}`);
      }
    }
    this.fogExplored = allCells;
    this.broadcast('FOG_EXPLORED_SYNC', this.fogExplored);
    this.recordBattlematEdit('Reveal All Fog', before);
  }

  setBackgroundTexture(
    texture: string | { url: string; width: number; height: number; name?: string },
    gridCols?: number,
    gridRows?: number
  ) {
    const before = this.captureUndoPatch();
    if (typeof texture === 'string') {
      this.mapImageUrl = texture;
    } else {
      this.mapImageUrl = texture.url;
      this.mapWidth = texture.width;
      this.mapHeight = texture.height;
    }

    if (gridCols && gridCols > 0 && this.mapWidth > 0) {
      this.gridSize = Math.max(10, Math.min(200, Math.round(this.mapWidth / gridCols)));
    } else if (gridRows && gridRows > 0 && this.mapHeight > 0) {
      this.gridSize = Math.max(10, Math.min(200, Math.round(this.mapHeight / gridRows)));
    }

    this.broadcast('FULL_STATE_SYNC', {
      mapImageUrl: this.mapImageUrl,
      mapWidth: this.mapWidth,
      mapHeight: this.mapHeight,
      gridSize: this.gridSize
    });
    this.recordBattlematEdit('Change Map Texture', before);
  }

  setGridSize(size: number) {
    if (!Number.isFinite(size)) return;
    const clamped = Math.max(10, Math.min(400, size));
    if (clamped === this.gridSize) return;
    const before = this.captureUndoPatch();
    this.gridSize = clamped;
    this.broadcast('FULL_STATE_SYNC', { gridSize: this.gridSize });
    this.recordBattlematEdit(`Set Grid Size (${clamped}px)`, before);
  }

  setGridColor(color: string) {
    this.gridColor = color;
    this.broadcast('FULL_STATE_SYNC', { gridColor: color });
  }

  setGridOpacity(opacity: number) {
    if (!Number.isFinite(opacity)) return;
    this.gridOpacity = Math.max(0, Math.min(1, opacity));
    this.broadcast('FULL_STATE_SYNC', { gridOpacity: this.gridOpacity });
  }

  setWallCollisions(walls: Array<{ x1: number; y1: number; x2: number; y2: number }>) {
    this.walls = walls.map((w, i) => ({
      id: `wall-col-${Date.now()}-${i}`,
      x1: w.x1,
      y1: w.y1,
      x2: w.x2,
      y2: w.y2
    }));
    this.broadcast('WALLS_DOORS_SYNC', { walls: this.walls, doors: this.doors });
  }

  addEffect(effect: VisualEffectOverlay) {
    this.effects = [...this.effects, effect];
    this.broadcast('EFFECTS_SYNC', this.effects);
  }

  updateEffect(id: string, patch: Partial<VisualEffectOverlay>) {
    this.effects = this.effects.map(e => e.id === id ? { ...e, ...patch } : e);
    this.broadcast('EFFECT_UPDATE', { id, ...patch });
  }

  removeEffect(id: string) {
    this.effects = this.effects.filter(e => e.id !== id);
    this.broadcast('EFFECTS_SYNC', this.effects);
  }

  clearEffects() {
    this.effects = [];
    this.broadcast('EFFECTS_SYNC', []);
  }

  setOverheadTiles(tiles: OverheadTile[]) {
    this.overheadTiles = tiles;
    this.broadcast('OVERHEAD_TILES_SYNC', tiles);
  }

  addOverheadTile(tile: OverheadTile) {
    this.overheadTiles = [...this.overheadTiles, tile];
    this.broadcast('OVERHEAD_TILES_SYNC', this.overheadTiles);
  }

  updateOverheadTile(id: string, patch: Partial<OverheadTile>) {
    this.overheadTiles = this.overheadTiles.map(t => t.id === id ? { ...t, ...patch } : t);
    this.broadcast('OVERHEAD_TILE_UPDATE', { id, ...patch });
  }

  removeOverheadTile(id: string) {
    this.overheadTiles = this.overheadTiles.filter(t => t.id !== id);
    this.broadcast('OVERHEAD_TILES_SYNC', this.overheadTiles);
  }

  clearOverheadTiles() {
    this.overheadTiles = [];
    this.broadcast('OVERHEAD_TILES_SYNC', []);
  }

  setTriggerZones(zones: TriggerZone[]) {
    this.triggerZones = zones;
    this.broadcast('TRIGGER_ZONES_SYNC', zones);
  }

  addTriggerZone(zone: TriggerZone) {
    this.triggerZones = [...this.triggerZones, zone];
    this.broadcast('TRIGGER_ZONES_SYNC', this.triggerZones);
  }

  updateTriggerZone(id: string, patch: Partial<TriggerZone>) {
    this.triggerZones = this.triggerZones.map(z => z.id === id ? { ...z, ...patch } : z);
    this.broadcast('TRIGGER_ZONE_UPDATE', { id, ...patch });
  }

  removeTriggerZone(id: string) {
    this.triggerZones = this.triggerZones.filter(z => z.id !== id);
    this.broadcast('TRIGGER_ZONES_SYNC', this.triggerZones);
  }

  clearTriggerZones() {
    this.triggerZones = [];
    this.broadcast('TRIGGER_ZONES_SYNC', []);
  }

  getSnapshot(): CanvasStateSnapshot {
    return {
      mapImageUrl: this.mapImageUrl,
      mapWidth: this.mapWidth,
      mapHeight: this.mapHeight,
      tokens: $state.snapshot(this.tokens),
      walls: $state.snapshot(this.walls),
      doors: $state.snapshot(this.doors),
      gridSize: this.gridSize,
      gridOpacity: this.gridOpacity,
      gridColor: this.gridColor,
      fogExplored: [...this.fogExplored],
      aoeTemplates: $state.snapshot(this.aoeTemplates),
      ruler: this.ruler ? { ...this.ruler } : null,
      dmViewport: { ...this.dmViewport },
      projectorViewport: { ...this.projectorViewport },
      dynamicLightingEnabled: this.dynamicLightingEnabled,
      wallVisibilityEnabled: this.wallVisibilityEnabled,
      effects: $state.snapshot(this.effects),
      overheadTiles: $state.snapshot(this.overheadTiles),
      triggerZones: $state.snapshot(this.triggerZones),
    };
  }

  requestSync() {
    this.broadcast('REQUEST_SYNC', null);
  }
}

export const canvasStore = new CanvasStoreClass();

