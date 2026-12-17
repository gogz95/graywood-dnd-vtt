// canvasStore.svelte.ts — Central reactive battle mat store for DM workstation and projector screen
// Synchronizes tokens, walls, doors, AOE templates, rulers, and viewports across windows/displays via BroadcastChannel.

import type { WallSegment, DoorPrimitive } from '../lib/canvas/parsers/dungeonScrawlParser';
import type { WatabouCityMap } from '../lib/canvas/parsers/watabouParser';
import type { OverheadTile } from '../lib/types/map';
import type { TriggerZone } from '../lib/types/trigger';
import type { VisionSource } from '../lib/canvas/LightShadowRenderer';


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

function sanitizeViewport(
  vp: Partial<ViewportTransform> | null | undefined,
  fallback: ViewportTransform
): ViewportTransform {
  if (!vp || typeof vp !== 'object') return { ...fallback };
  const x = typeof vp.x === 'number' && Number.isFinite(vp.x) ? vp.x : fallback.x;
  const y = typeof vp.y === 'number' && Number.isFinite(vp.y) ? vp.y : fallback.y;
  const rawZoom = typeof vp.zoom === 'number' && Number.isFinite(vp.zoom) ? vp.zoom : fallback.zoom;
  const zoom = Math.max(0.05, Math.min(20, rawZoom));
  return { x, y, zoom };
}

function loadInitialState(): BattleMatState {
  const fallback: BattleMatState = {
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

  if (typeof localStorage === 'undefined') return fallback;

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return { ...fallback, ...parsed };
  } catch {
    return fallback;
  }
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

  private channel: BroadcastChannel | null = null;
  private isBroadcasting = false;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private lastViewportPersistAt = 0;

  /**
   * Optional interceptor installed by /projector: when set, remote VIEWPORT_DM
   * updates are routed here (e.g. to feed a smooth-lerp camera target) instead
   * of snapping the local projector viewport immediately.
   */
  remoteViewportHandler: ((vp: ViewportTransform) => void) | null = null;

  constructor() {
    const initial = loadInitialState();
    this.tokens = initial.tokens;
    this.walls = initial.walls;
    this.doors = initial.doors;
    this.cityMap = initial.cityMap;
    this.mapImageUrl = initial.mapImageUrl;
    this.gridSize = initial.gridSize;
    this.gridOpacity = initial.gridOpacity;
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

    if (typeof window !== 'undefined') {
      if ('BroadcastChannel' in window) {
        this.channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
        this.channel.onmessage = (event) => {
          if (!event.data) return;
          this.handleRemoteMessage(event.data);
        };
      }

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

  private broadcast(type: string, payload: unknown) {
    if (!this.channel || this.isBroadcasting) return;
    this.isBroadcasting = true;
    try {
      let cleanPayload: any;
      try {
        cleanPayload = $state.snapshot(payload);
      } catch {
        cleanPayload = JSON.parse(JSON.stringify(payload));
      }
      this.channel.postMessage({ type, payload: cleanPayload, timestamp: Date.now() });
      if (type === 'VIEWPORT_DM' || type === 'VIEWPORT_PROJECTOR') {
        this.scheduleViewportPersist();
      } else {
        this.persist();
      }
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

  private persist() {
    if (typeof localStorage === 'undefined') return;
    try {
      const snapshot: BattleMatState = {
        tokens: this.tokens,
        walls: this.walls,
        doors: this.doors,
        cityMap: this.cityMap,
        mapImageUrl: this.mapImageUrl,
        gridSize: this.gridSize,
        gridOpacity: this.gridOpacity,
        activeTokenId: this.activeTokenId,
        lockProjectorPan: this.lockProjectorPan,
        dmViewport: this.dmViewport,
        projectorViewport: this.projectorViewport,
        aoeTemplates: this.aoeTemplates,
        ruler: this.ruler,
        fogExplored: this.fogExplored,
        dynamicLightingEnabled: this.dynamicLightingEnabled,
        wallVisibilityEnabled: this.wallVisibilityEnabled,
        effects: this.effects,
        overheadTiles: this.overheadTiles,
        triggerZones: this.triggerZones,
        addonState: this.addonState,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
    } catch {
      // Storage quota or error fallback
    }
  }

  private handleRemoteMessage(msg: { type: string; payload: any }) {
    const { type, payload } = msg;

    switch (type) {
      case 'TOKENS_SYNC':
        this.tokens = payload;
        break;
      case 'TOKEN_UPDATE':
        this.tokens = this.tokens.map(t => t.id === payload.id ? { ...t, ...payload } : t);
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
        this.lockProjectorPan = payload;
        break;
      case 'ACTIVE_TOKEN':
        this.activeTokenId = payload;
        break;
      case 'AOE_TEMPLATES_SYNC':
        this.aoeTemplates = payload;
        break;
      case 'RULER_SYNC':
        this.ruler = payload;
        break;
      case 'WALLS_DOORS_SYNC':
        this.walls = payload.walls;
        this.doors = payload.doors;
        break;
      case 'DOOR_TOGGLE':
        this.doors = this.doors.map(d => d.id === payload.id ? { ...d, state: payload.state } : d);
        break;
      case 'FOG_EXPLORED_SYNC':
        this.fogExplored = payload;
        break;
      case 'EFFECTS_SYNC':
        this.effects = payload || [];
        break;
      case 'EFFECT_UPDATE':
        this.effects = this.effects.map(e => e.id === payload.id ? { ...e, ...payload } : e);
        break;
      case 'OVERHEAD_TILES_SYNC':
        this.overheadTiles = payload || [];
        break;
      case 'OVERHEAD_TILE_UPDATE':
        this.overheadTiles = this.overheadTiles.map(t => t.id === payload.id ? { ...t, ...payload } : t);
        break;
      case 'TRIGGER_ZONES_SYNC':
        this.triggerZones = payload || [];
        break;
      case 'TRIGGER_ZONE_UPDATE':
        this.triggerZones = this.triggerZones.map(z => z.id === payload.id ? { ...z, ...payload } : z);
        break;
      case 'FULL_STATE_SYNC':
        if (payload && typeof payload === 'object') {
          if (typeof payload.mapImageUrl === 'string') this.mapImageUrl = payload.mapImageUrl;
          if (typeof payload.mapWidth === 'number' && Number.isFinite(payload.mapWidth)) this.mapWidth = payload.mapWidth;
          if (typeof payload.mapHeight === 'number' && Number.isFinite(payload.mapHeight)) this.mapHeight = payload.mapHeight;
          if (typeof payload.gridSize === 'number' && Number.isFinite(payload.gridSize)) {
            this.gridSize = Math.max(10, Math.min(400, payload.gridSize));
          }
          if (typeof payload.gridOpacity === 'number' && Number.isFinite(payload.gridOpacity)) {
            this.gridOpacity = Math.max(0, Math.min(1, payload.gridOpacity));
          }
          if (typeof payload.gridColor === 'string') this.gridColor = payload.gridColor;
          if (Array.isArray(payload.tokens)) this.tokens = payload.tokens;
          if (Array.isArray(payload.walls)) this.walls = payload.walls;
          if (Array.isArray(payload.doors)) this.doors = payload.doors;
          if (Array.isArray(payload.fogExplored)) this.fogExplored = payload.fogExplored;
          if (typeof payload.dynamicLightingEnabled === 'boolean') this.dynamicLightingEnabled = payload.dynamicLightingEnabled;
          if (typeof payload.wallVisibilityEnabled === 'boolean') this.wallVisibilityEnabled = payload.wallVisibilityEnabled;
          if (payload.dmViewport) this.dmViewport = sanitizeViewport(payload.dmViewport, this.dmViewport);
          if (payload.projectorViewport) this.projectorViewport = sanitizeViewport(payload.projectorViewport, this.projectorViewport);
          if (payload.addonState && typeof payload.addonState === 'object') this.addonState = payload.addonState;
        }
        break;
      case 'ADDON_STATE_PATCH':
        if (payload?.addonId && typeof payload.addonId === 'string') {
          this.addonState = { ...this.addonState, [payload.addonId]: payload.state };
        }
        break;
    }
  }

  // ── Public Mutators ────────────────────────────────────────────────────────

  setTokens(newTokens: CanvasToken[]) {
    this.tokens = newTokens;
    this.broadcast('TOKENS_SYNC', newTokens);
  }

  addToken(token: CanvasToken) {
    this.tokens = [...this.tokens, token];
    this.broadcast('TOKENS_SYNC', this.tokens);
  }

  removeToken(id: string) {
    this.tokens = this.tokens.filter(t => t.id !== id);
    if (this.activeTokenId === id) {
      this.activeTokenId = null;
    }
    this.broadcast('TOKENS_SYNC', this.tokens);
  }

  moveToken(id: string, gx: number, gy: number) {
    if (!Number.isFinite(gx) || !Number.isFinite(gy)) return;
    this.tokens = this.tokens.map(t => {
      if (t.id === id) {
        return { ...t, x: gx, y: gy };
      }
      return t;
    });

    // Mark surrounding cells as explored
    this.exploreAround(gx, gy, 4);

    this.broadcast('TOKENS_SYNC', $state.snapshot(this.tokens));
  }

  updateToken(id: string, patch: Partial<CanvasToken>) {
    this.tokens = this.tokens.map(t => t.id === id ? { ...t, ...patch } : t);
    const cleanPatch: Record<string, any> = { id };
    for (const [k, v] of Object.entries(patch)) {
      if (typeof v !== 'function' && typeof v !== 'symbol') {
        cleanPatch[k] = Array.isArray(v) ? [...v] : v;
      }
    }
    this.broadcast('TOKEN_UPDATE', cleanPatch);
  }

  toggleTokenCondition(tokenId: string, condition: string) {
    this.tokens = this.tokens.map(t => {
      if (t.id === tokenId) {
        const hasCond = t.conditions.includes(condition);
        const next = hasCond
          ? t.conditions.filter(c => c !== condition)
          : [...t.conditions, condition];
        return { ...t, conditions: next };
      }
      return t;
    });
    this.broadcast('TOKENS_SYNC', this.tokens);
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
      this.dmViewport = { ...this.dmViewport, x: targetX, y: targetY };
      this.broadcast('VIEWPORT_DM', this.dmViewport);
    }

    if ((target === 'projector' || target === 'both') && !this.lockProjectorPan) {
      this.projectorViewport = { ...this.projectorViewport, x: targetX, y: targetY };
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
    this.walls = walls;
    this.doors = doors;
    this.broadcast('WALLS_DOORS_SYNC', { walls, doors });
  }

  /** Replaces the set of imported scene point-lights (UVTT torches, ambient emitters). */
  setSceneLights(lights: VisionSource[]) {
    this.sceneLights = lights;
  }

  toggleDoor(doorId: string) {
    const door = this.doors.find(d => d.id === doorId);
    if (!door) return;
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
  }

  setPortalState(doorId: string, state: 'open' | 'closed' | 'locked') {
    const doorState = state.toUpperCase() as 'OPEN' | 'CLOSED' | 'LOCKED';
    this.doors = this.doors.map(d => d.id === doorId ? {
      ...d,
      state: doorState,
      portalState: state,
    } : d);
    this.broadcast('DOOR_TOGGLE', { id: doorId, state: doorState, portalState: state });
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
    this.walls = [...this.walls, wall];
    this.broadcast('WALLS_DOORS_SYNC', { walls: this.walls, doors: this.doors });
  }

  addWallSegments(walls: WallSegment[]) {
    this.walls = [...this.walls, ...walls];
    this.broadcast('WALLS_DOORS_SYNC', { walls: this.walls, doors: this.doors });
  }

  clearWalls() {
    this.walls = [];
    this.broadcast('WALLS_DOORS_SYNC', { walls: [], doors: this.doors });
  }

  carveFog(cells: string[]) {
    const next = Array.from(new Set([...this.fogExplored, ...cells]));
    this.fogExplored = next;
    this.broadcast('FOG_EXPLORED_SYNC', this.fogExplored);
  }

  revealFogAt(gx: number, gy: number) {
    this.carveFog([`${gx},${gy}`]);
  }

  concealFog(cells: string[]) {
    const cellSet = new Set(cells);
    this.fogExplored = this.fogExplored.filter(c => !cellSet.has(c));
    this.broadcast('FOG_EXPLORED_SYNC', this.fogExplored);
  }

  clearFog() {
    this.fogExplored = [];
    this.broadcast('FOG_EXPLORED_SYNC', []);
  }

  revealAllFog(widthCells = 40, heightCells = 30) {
    const allCells: string[] = [];
    for (let x = 0; x < widthCells; x++) {
      for (let y = 0; y < heightCells; y++) {
        allCells.push(`${x},${y}`);
      }
    }
    this.fogExplored = allCells;
    this.broadcast('FOG_EXPLORED_SYNC', this.fogExplored);
  }

  setBackgroundTexture(
    texture: string | { url: string; width: number; height: number; name?: string },
    gridCols?: number,
    gridRows?: number
  ) {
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
  }

  setGridSize(size: number) {
    if (!Number.isFinite(size)) return;
    this.gridSize = Math.max(10, Math.min(400, size));
    this.broadcast('FULL_STATE_SYNC', { gridSize: this.gridSize });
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

