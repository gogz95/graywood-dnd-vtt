export type PluginSlot =
  | 'sidebar_tab'
  | 'header_action'
  | 'canvas_overlay'
  | 'hud_dock'
  | 'canvas_toolbar'
  | 'modal'
  | 'projector_overlay'
  | 'player_tab';

export type AddonCategory =
  | 'lighting'
  | 'rules'
  | 'content'
  | 'audio'
  | 'campaign'
  | 'hardware'
  | 'importers'
  | 'ai';

export type AddonRoute =
  | 'workspace'
  | 'projector'
  | 'play'
  | 'mobile'
  | 'portal'
  | 'display';

export type AddonPreset = 'barebones' | 'full';

export type CanvasPassStage =
  | 'pre_grid'
  | 'post_grid'
  | 'post_tokens'
  | 'post_fog'
  | 'overlay_fx'
  | 'dm_only';

export interface CanvasFrameState {
  ctx: CanvasRenderingContext2D;
  viewport: { x: number; y: number; zoom: number };
  canvasWidth: number;
  canvasHeight: number;
  gridSize: number;
  isDm: boolean;
  timeMs: number;
}

export interface CanvasRenderPass {
  id: string;
  stage: CanvasPassStage;
  priority?: number;
  render: (state: CanvasFrameState) => void;
}

export interface AddonStorage {
  get<T = unknown>(key: string): T | null;
  set<T = unknown>(key: string, value: T): void;
  delete(key: string): void;
}

export interface AddonCommand {
  id: string;
  label: string;
  hotkey?: string;
  category?: string;
  action: () => void;
}

export interface AddonSummary {
  id: string;
  name: string;
  version: string;
  description: string;
  category?: AddonCategory;
  enabled: boolean;
  loaded: boolean;
  defaultEnabled: boolean;
  slotCount: number;
  error?: string;
}

export interface PluginInstance {
  destroy?: () => void;
}

export interface PluginContext {
  activeSceneId: () => string | null;
  activeTurnActorId: () => string | null;
  rollDice: (formula: string, label?: string) => void;
  sendWsEvent: (type: string, payload: unknown, ephemeral?: boolean) => void;
  on: <T = unknown>(event: string, handler: (payload: T) => void) => () => void;
  emit: <T = unknown>(event: string, payload: T, broadcastLan?: boolean) => void;
  getMeta: <T = unknown>(
    entityType: 'token' | 'actor' | 'scene',
    entityId: string,
    pluginId: string
  ) => T | undefined;
  setMeta: <T = unknown>(
    entityType: 'token' | 'actor' | 'scene',
    entityId: string,
    pluginId: string,
    value: T,
    ephemeral?: boolean
  ) => void;
  hasCapability: (pluginId: string) => boolean;
  storage?: AddonStorage;
  registerCanvasPass?: (pass: CanvasRenderPass) => () => void;
  registerCommand?: (cmd: AddonCommand) => () => void;
}

export interface PluginSlotBinding {
  slot: PluginSlot;
  title: string;
  icon: string;
  mount: (container: HTMLElement, context: PluginContext) => PluginInstance | void;
}

export interface VttPlugin {
  id: string;
  name: string;
  version: string;
  description?: string;
  enabledByDefault?: boolean;
  slots: PluginSlotBinding[];
  onInit?: (context: PluginContext) => Promise<void> | void;
  onDestroy?: () => void;
}

export interface AddonDescriptor {
  id: string;
  name: string;
  version: string;
  category: AddonCategory;
  description?: string;
  defaultEnabled: boolean;
  routes?: AddonRoute[];
  load: () => Promise<{ default: VttPlugin }>;
}
