import type {
  AddonCommand,
  AddonDescriptor,
  AddonPreset,
  AddonStorage,
  AddonSummary,
  CanvasPassStage,
  CanvasRenderPass,
  PluginContext,
  PluginInstance,
  PluginSlot,
  PluginSlotBinding,
  VttPlugin
} from '$lib/types/plugin';
import type { ViewportProvider } from '$lib/types/viewport';
import { sendWsEvent } from '../../stores/websocketStore';
import { tokenStore } from '$lib/stores/tokenStore.svelte';
import { mapStore } from '$lib/stores/mapStore.svelte';

const STORAGE_KEY = 'vtt_enabled_plugins';
const PRESET_STORAGE_KEY = 'vtt_addon_preset';
const EMPTY_PASSES: ReadonlyArray<CanvasRenderPass> = Object.freeze([]);

function detectInitialBarebonesMode(): boolean {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const modeParam = params.get('mode')?.toLowerCase();
    if (modeParam === 'barebones') return true;
    if (modeParam === 'full') return false;
  }
  if (typeof localStorage !== 'undefined') {
    try {
      return localStorage.getItem(PRESET_STORAGE_KEY) === 'barebones';
    } catch {
      return false;
    }
  }
  return false;
}

export interface ActiveSlotBinding {
  pluginId: string;
  title: string;
  icon: string;
  mount: (container: HTMLElement, context: PluginContext) => PluginInstance | void;
}

export class PluginRegistry {
  registeredPlugins = $state<Map<string, VttPlugin>>(new Map());
  manifests = $state<Map<string, AddonDescriptor>>(new Map());
  enabledIds = $state<Set<string>>(new Set());
  viewportProviders = $state<Map<string, ViewportProvider>>(new Map());
  isBarebonesMode = $state<boolean>(detectInitialBarebonesMode());
  activeModalId = $state<string | null>(null);

  activePluginCount = $derived(this.enabledIds.size);

  allAddons = $derived.by<AddonSummary[]>(() => {
    const byId = new Map<string, AddonSummary>();
    for (const [id, m] of this.manifests) {
      const loaded = this.registeredPlugins.get(id);
      byId.set(id, {
        id,
        name: loaded?.name ?? m.name,
        version: loaded?.version ?? m.version,
        description: loaded?.description ?? m.description ?? '',
        category: m.category,
        enabled: this.enabledIds.has(id),
        loaded: Boolean(loaded),
        defaultEnabled: m.defaultEnabled,
        slotCount: loaded?.slots.length ?? 0
      });
    }
    for (const [id, p] of this.registeredPlugins) {
      if (!byId.has(id)) {
        byId.set(id, {
          id,
          name: p.name,
          version: p.version,
          description: p.description ?? '',
          enabled: this.enabledIds.has(id),
          loaded: true,
          defaultEnabled: p.enabledByDefault ?? false,
          slotCount: p.slots.length
        });
      }
    }
    return Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name));
  });

  private persistedIds: Set<string> | null = null;
  private listeners = new Map<string, Set<(payload: any) => void>>();
  private blackboard = new Map<string, Record<string, any>>();
  private canvasPasses = new Map<CanvasPassStage, Array<CanvasRenderPass & { pluginId: string }>>();
  private commandsMap = $state<Map<string, AddonCommand & { pluginId: string }>>(new Map());
  private disposers = new Map<string, Set<() => void>>();

  get commands(): AddonCommand[] {
    return Array.from(this.commandsMap.values());
  }

  constructor() {
    this.loadPersistedState();
    if (typeof window !== 'undefined') {
      window.addEventListener('vtt:plugin-event', (ev: any) => {
        const detail = ev.detail;
        if (detail && detail.event) {
          this.emit(detail.event, detail.payload, false);
        }
      });
    }
  }

  private loadPersistedState(): void {
    if (this.isBarebonesMode) {
      this.persistedIds = new Set();
      this.enabledIds = new Set();
      return;
    }
    if (typeof localStorage === 'undefined') return;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw !== null) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          this.persistedIds = new Set(parsed);
          this.enabledIds = new Set(parsed);
        }
      }
    } catch {
      this.persistedIds = null;
    }
  }

  private savePersistedState(): void {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(Array.from(this.enabledIds)));
    } catch {
      // Ignore storage errors
    }
  }

  // ── Viewport Provider Registry ──────────────────────────────────────────

  registerViewport(provider: ViewportProvider): void {
    const nextMap = new Map(this.viewportProviders);
    nextMap.set(provider.id, provider);
    this.viewportProviders = nextMap;
  }

  getViewportForScene(sceneType: string): ViewportProvider | undefined {
    for (const provider of this.viewportProviders.values()) {
      if (provider.supportedSceneTypes.includes(sceneType)) {
        return provider;
      }
    }
    return undefined;
  }

  // ── Pub/Sub Event Message Bus ───────────────────────────────────────────

  on<T = unknown>(event: string, handler: (payload: T) => void): () => void {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, new Set());
    }
    const set = this.listeners.get(event)!;
    set.add(handler as (payload: any) => void);
    return () => {
      set.delete(handler as (payload: any) => void);
    };
  }

  emit<T = unknown>(event: string, payload: T, broadcastLan = false): void {
    const set = this.listeners.get(event);
    if (set) {
      for (const handler of Array.from(set)) {
        try {
          handler(payload);
        } catch (err) {
          console.error(`[PluginRegistry] Error handling event "${event}":`, err);
        }
      }
    }
    if (broadcastLan) {
      sendWsEvent('PLUGIN_EVENT', { event, payload });
    }
  }

  // ── Entity Blackboard API ────────────────────────────────────────────────

  getMeta<T = unknown>(
    entityType: 'token' | 'actor' | 'scene',
    entityId: string,
    pluginId: string
  ): T | undefined {
    if (entityType === 'token') {
      const token = tokenStore.get(entityId);
      if (token?.metadata && pluginId in token.metadata) {
        return token.metadata[pluginId] as T;
      }
    }
    const key = `${entityType}:${entityId}`;
    return this.blackboard.get(key)?.[pluginId] as T | undefined;
  }

  setMeta<T = unknown>(
    entityType: 'token' | 'actor' | 'scene',
    entityId: string,
    pluginId: string,
    value: T,
    ephemeral = false
  ): void {
    const key = `${entityType}:${entityId}`;
    if (!this.blackboard.has(key)) {
      this.blackboard.set(key, {});
    }
    this.blackboard.get(key)![pluginId] = value;

    if (entityType === 'token') {
      const token = tokenStore.get(entityId);
      if (token) {
        if (!token.metadata) {
          token.metadata = {};
        }
        token.metadata[pluginId] = value;
        tokenStore.updateTokenLocally(entityId, { metadata: token.metadata });
      }
    }

    sendWsEvent(
      'META_PATCH',
      { entityType, entityId, pluginId, value },
      ephemeral
    );
  }

  hasCapability(pluginId: string): boolean {
    return this.isEnabled(pluginId) || this.registeredPlugins.has(pluginId);
  }

  private trackDisposer(pluginId: string, fn: () => void): void {
    let set = this.disposers.get(pluginId);
    if (!set) {
      set = new Set();
      this.disposers.set(pluginId, set);
    }
    set.add(fn);
  }

  private runDisposers(pluginId: string): void {
    const set = this.disposers.get(pluginId);
    if (!set) return;
    for (const fn of Array.from(set)) {
      try {
        fn();
      } catch {
        // ignore cleanup error
      }
    }
    set.clear();
    this.disposers.delete(pluginId);
  }

  createStorage(pluginId: string): AddonStorage {
    const prefix = `vtt_addon:${pluginId}:`;
    return {
      get: <T = unknown>(key: string): T | null => {
        if (typeof localStorage === 'undefined') return null;
        try {
          const raw = localStorage.getItem(`${prefix}${key}`);
          return raw === null ? null : (JSON.parse(raw) as T);
        } catch {
          return null;
        }
      },
      set: <T = unknown>(key: string, value: T): void => {
        if (typeof localStorage === 'undefined') return;
        try {
          localStorage.setItem(`${prefix}${key}`, JSON.stringify(value));
        } catch {
          // ignore storage quota errors
        }
      },
      delete: (key: string): void => {
        if (typeof localStorage === 'undefined') return;
        try {
          localStorage.removeItem(`${prefix}${key}`);
        } catch {
          // ignore
        }
      }
    };
  }

  registerCanvasPass(pluginId: string, pass: CanvasRenderPass): () => void {
    const existing = this.canvasPasses.get(pass.stage) ?? [];
    const filtered = existing.filter((p) => !(p.pluginId === pluginId && p.id === pass.id));
    const next = [...filtered, { ...pass, pluginId }].sort(
      (a, b) => (a.priority ?? 100) - (b.priority ?? 100)
    );
    this.canvasPasses.set(pass.stage, next);

    const dispose = () => {
      const list = this.canvasPasses.get(pass.stage);
      if (!list) return;
      const remaining = list.filter((p) => !(p.pluginId === pluginId && p.id === pass.id));
      if (remaining.length === 0) {
        this.canvasPasses.delete(pass.stage);
      } else {
        this.canvasPasses.set(pass.stage, remaining);
      }
    };
    this.trackDisposer(pluginId, dispose);
    return dispose;
  }

  getCanvasPasses(stage: CanvasPassStage): ReadonlyArray<CanvasRenderPass> {
    return this.canvasPasses.get(stage) ?? EMPTY_PASSES;
  }

  setPreset(preset: AddonPreset): void {
    const barebones = preset === 'barebones';
    this.isBarebonesMode = barebones;
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(PRESET_STORAGE_KEY, preset);
      } catch {
        // ignore
      }
    }
    if (barebones) {
      for (const id of Array.from(this.enabledIds)) {
        this.disable(id);
      }
    } else {
      // Restore defaults or previously persisted enabled plugins
      let savedIds: Set<string> | null = null;
      if (typeof localStorage !== 'undefined') {
        try {
          const raw = localStorage.getItem(STORAGE_KEY);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) savedIds = new Set(parsed);
          }
        } catch {
          savedIds = null;
        }
      }
      for (const [id, plugin] of this.registeredPlugins) {
        const shouldEnable = savedIds ? savedIds.has(id) : (plugin.enabledByDefault ?? false);
        if (shouldEnable && !this.enabledIds.has(id)) {
          void this.enable(id);
        }
      }
    }
  }

  registerCommand(pluginId: string, cmd: AddonCommand): () => void {
    const next = new Map(this.commandsMap);
    next.set(cmd.id, { ...cmd, pluginId });
    this.commandsMap = next;

    const dispose = () => {
      if (!this.commandsMap.has(cmd.id)) return;
      const trimmed = new Map(this.commandsMap);
      trimmed.delete(cmd.id);
      this.commandsMap = trimmed;
    };
    this.trackDisposer(pluginId, dispose);
    return dispose;
  }

  openModal(id: string): void {
    this.activeModalId = id;
  }

  closeModal(): void {
    this.activeModalId = null;
  }

  async toggle(id: string): Promise<void> {
    if (this.enabledIds.has(id)) {
      this.disable(id);
    } else {
      await this.loadAndEnable(id);
    }
  }

  async enableAll(): Promise<void> {
    for (const addon of this.allAddons) {
      if (!addon.enabled) {
        await this.loadAndEnable(addon.id);
      }
    }
  }

  disableAll(): void {
    for (const id of Array.from(this.enabledIds)) {
      this.disable(id);
    }
  }

  registerManifest(descriptor: AddonDescriptor): void {
    const next = new Map(this.manifests);
    next.set(descriptor.id, descriptor);
    this.manifests = next;
  }

  async loadAndEnable(id: string): Promise<void> {
    if (!this.registeredPlugins.has(id)) {
      const manifest = this.manifests.get(id);
      if (!manifest) return;
      const mod = await manifest.load();
      if (mod?.default) {
        this.register(mod.default);
      }
    }
    await this.enable(id);
  }

  // ── Context Factory ──────────────────────────────────────────────────────

  createContext(pluginId: string): PluginContext {
    return {
      activeSceneId: () => mapStore.activeMapId || null,
      activeTurnActorId: () => null,
      rollDice: (formula: string, label?: string) => {
        sendWsEvent('DICE_ROLL', { formula, label });
      },
      sendWsEvent: (type: string, payload: unknown, ephemeral = false) => {
        sendWsEvent(type, payload, ephemeral);
      },
      on: <T = unknown>(event: string, handler: (payload: T) => void) => {
        const unsub = this.on(event, handler);
        this.trackDisposer(pluginId, unsub);
        return unsub;
      },
      emit: <T = unknown>(event: string, payload: T, broadcastLan = false) => {
        this.emit(event, payload, broadcastLan);
      },
      getMeta: <T = unknown>(
        entityType: 'token' | 'actor' | 'scene',
        entityId: string,
        metaPluginId: string = pluginId
      ) => {
        return this.getMeta<T>(entityType, entityId, metaPluginId);
      },
      setMeta: <T = unknown>(
        entityType: 'token' | 'actor' | 'scene',
        entityId: string,
        metaPluginId: string = pluginId,
        value: T,
        ephemeral = false
      ) => {
        this.setMeta<T>(entityType, entityId, metaPluginId, value, ephemeral);
      },
      hasCapability: (capPluginId: string) => {
        return this.hasCapability(capPluginId);
      },
      storage: this.createStorage(pluginId),
      registerCanvasPass: (pass: CanvasRenderPass) => {
        return this.registerCanvasPass(pluginId, pass);
      },
      registerCommand: (cmd: AddonCommand) => {
        return this.registerCommand(pluginId, cmd);
      }
    };
  }

  getContext(pluginId = 'host'): PluginContext {
    return this.createContext(pluginId);
  }

  // ── Plugin Lifecycle ─────────────────────────────────────────────────────

  register(plugin: VttPlugin): void {
    const nextMap = new Map(this.registeredPlugins);
    nextMap.set(plugin.id, plugin);
    this.registeredPlugins = nextMap;

    let shouldEnable = false;
    if (!this.isBarebonesMode) {
      if (this.persistedIds !== null) {
        shouldEnable = this.persistedIds.has(plugin.id);
      } else {
        shouldEnable = plugin.enabledByDefault ?? false;
      }
    }

    if (shouldEnable && !this.enabledIds.has(plugin.id)) {
      void this.enable(plugin.id);
    }
  }

  async enable(id: string): Promise<void> {
    const plugin = this.registeredPlugins.get(id);
    if (!plugin) return;

    if (!this.enabledIds.has(id)) {
      const nextSet = new Set(this.enabledIds);
      nextSet.add(id);
      this.enabledIds = nextSet;
      this.savePersistedState();

      if (plugin.onInit) {
        await plugin.onInit(this.createContext(plugin.id));
      }
    }
  }

  disable(id: string): void {
    const plugin = this.registeredPlugins.get(id);
    if (!plugin) return;

    if (this.enabledIds.has(id)) {
      const nextSet = new Set(this.enabledIds);
      nextSet.delete(id);
      this.enabledIds = nextSet;
      this.savePersistedState();

      this.runDisposers(id);

      if (plugin.onDestroy) {
        plugin.onDestroy();
      }
    }
  }

  isEnabled(id: string): boolean {
    return this.enabledIds.has(id);
  }

  getSlotBindings(slot: PluginSlot): ActiveSlotBinding[] {
    const bindings: ActiveSlotBinding[] = [];

    for (const pluginId of this.enabledIds) {
      const plugin = this.registeredPlugins.get(pluginId);
      if (!plugin) continue;

      for (const slotBinding of plugin.slots) {
        if (slotBinding.slot === slot) {
          bindings.push({
            pluginId: plugin.id,
            title: slotBinding.title,
            icon: slotBinding.icon,
            mount: (container: HTMLElement) =>
              slotBinding.mount(container, this.createContext(plugin.id))
          });
        }
      }
    }

    return bindings;
  }

  // ── Dynamic External Plugin Runtime Sideloading ──────────────────────────

  async loadExternalPlugins(): Promise<void> {
    try {
      const res = await fetch('/api/plugins/external');
      if (!res.ok) return;
      const manifests: Array<{ id: string; scriptUrl?: string; script_url?: string }> =
        await res.json();

      for (const manifest of manifests) {
        const url = manifest.scriptUrl || manifest.script_url;
        if (!url) continue;

        try {
          const mod = await import(/* @vite-ignore */ url);
          const plugin: VttPlugin = mod.default || mod.plugin || mod;
          if (plugin && plugin.id) {
            this.register(plugin);
          }
        } catch (err) {
          console.warn(`[pluginHost] Failed dynamically importing ${url}:`, err);
        }
      }
    } catch (err) {
      console.warn('[pluginHost] Failed fetching external plugin manifests:', err);
    }
  }

  async sideloadZip(file: File): Promise<VttPlugin> {
    const formData = new FormData();
    formData.append('file', file);

    const res = await fetch('/api/plugins/sideload', {
      method: 'POST',
      body: formData
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Sideload failed HTTP ${res.status}: ${errText}`);
    }

    const manifest = await res.json();
    const scriptUrl = manifest.scriptUrl || manifest.script_url;
    if (!scriptUrl) {
      throw new Error('Server returned invalid plugin manifest without scriptUrl.');
    }

    const versionedUrl = `${scriptUrl}?t=${Date.now()}`;
    const mod = await import(/* @vite-ignore */ versionedUrl);
    const plugin: VttPlugin = mod.default || mod.plugin || mod;

    if (!plugin || !plugin.id) {
      throw new Error('Imported module does not export a valid VttPlugin.');
    }

    this.register(plugin);
    await this.enable(plugin.id);
    return plugin;
  }
}

export const pluginHost = new PluginRegistry();
export const addonRegistry = pluginHost;
