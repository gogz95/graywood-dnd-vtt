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
import { combatStore } from '$lib/stores/combatStore.svelte';
import { systemBus, type SystemBusEventType, type SystemBusPayloads } from '$lib/services/systemBus';
import { apiFetch } from '$lib/network/backendHealth';
import {
  safeStorageGetItem,
  safeStorageRemoveItem,
  safeStorageSetItem
} from '$lib/utils/safeStorage';

const STORAGE_KEY = 'vtt_enabled_plugins';
const PRESET_STORAGE_KEY = 'vtt_addon_preset';
export const ADDON_STORAGE_PREFIX = 'vtt_addon:';
const VALID_ADDON_ID_RE = /^[a-zA-Z0-9._-]+$/;
const EMPTY_PASSES: ReadonlyArray<CanvasRenderPass> = Object.freeze([]);

export function resolveAddonStorageKey(pluginId: string, key: string): string | null {
  if (typeof pluginId !== 'string' || typeof key !== 'string') return null;
  const trimmedId = pluginId.trim();
  const trimmedKey = key.trim();
  if (!trimmedId || !trimmedKey) return null;
  if (!VALID_ADDON_ID_RE.test(trimmedId) || trimmedId.includes('..')) return null;
  if (trimmedKey.includes('..') || trimmedKey.includes('\0')) return null;

  const expectedPrefix = `${ADDON_STORAGE_PREFIX}${trimmedId}:`;
  const fullKey = `${expectedPrefix}${trimmedKey}`;
  return fullKey.startsWith(expectedPrefix) ? fullKey : null;
}

function parsePersistedAddonIds(raw: string | null): Set<string> | null {
  if (raw === null) return null;
  try {
    const parsed = JSON.parse(raw);
    const items = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { items?: unknown }).items)
        ? (parsed as { items: unknown[] }).items
        : null;
    if (!items) return null;
    const valid = new Set<string>();
    for (const entry of items) {
      if (typeof entry === 'string') {
        const trimmed = entry.trim();
        if (trimmed && VALID_ADDON_ID_RE.test(trimmed) && !trimmed.includes('..')) {
          valid.add(trimmed);
        }
      }
    }
    return valid;
  } catch {
    return null;
  }
}

function detectInitialBarebonesMode(): boolean {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const modeParam = params.get('mode')?.toLowerCase();
    if (modeParam === 'barebones') return true;
    if (modeParam === 'full') return false;
  }
  return safeStorageGetItem(PRESET_STORAGE_KEY) === 'barebones';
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
  addonErrors = $state<Map<string, string>>(new Map());
  pendingIds = $state<Set<string>>(new Set());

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
        slotCount: loaded?.slots.length ?? 0,
        error: this.addonErrors.get(id)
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
          slotCount: p.slots.length,
          error: this.addonErrors.get(id)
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
  private lifecycleVersion = new Map<string, number>();
  private inflightLoads = new Map<string, Promise<VttPlugin | null>>();
  private initializingIds = new Set<string>();
  private bootPromises = new Set<Promise<unknown>>();
  private skipAutoEnableDuringLazyRegister = false;
  private isBridgingBus = false;

  get commands(): AddonCommand[] {
    return Array.from(this.commandsMap.values());
  }

  constructor() {
    this.loadPersistedState();
    this.initBridges();
  }

  private initBridges(): void {
    const bridgedEvents: SystemBusEventType[] = [
      'COMBAT_START',
      'COMBAT_END',
      'TOKEN_SELECT',
      'DAMAGE_APPLIED',
      'SCENE_CHANGE',
      'REST_COMPLETED',
    ];
    for (const evType of bridgedEvents) {
      systemBus.on(evType, (payload) => {
        if (this.isBridgingBus) return;
        this.isBridgingBus = true;
        try {
          this.emit(evType, payload, false);
          if (evType === 'TOKEN_SELECT') {
            this.emit('TOKEN_SELECTED', payload, false);
          }
        } finally {
          this.isBridgingBus = false;
        }
      });
    }

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('vtt:plugin-event', (ev: any) => {
        const detail = ev.detail;
        if (detail && detail.event) {
          this.emit(detail.event, detail.payload, false);
        }
      });
    }
  }

  isPending(id: string): boolean {
    return this.pendingIds.has(id);
  }

  getAddonError(id: string): string | undefined {
    return this.addonErrors.get(id);
  }

  clearAddonError(id: string): void {
    if (!this.addonErrors.has(id)) return;
    const next = new Map(this.addonErrors);
    next.delete(id);
    this.addonErrors = next;
  }

  private setPending(id: string, pending: boolean): void {
    const has = this.pendingIds.has(id);
    if (has === pending) return;
    const next = new Set(this.pendingIds);
    if (pending) next.add(id);
    else next.delete(id);
    this.pendingIds = next;
  }

  private bumpLifecycleVersion(id: string): number {
    const next = (this.lifecycleVersion.get(id) ?? 0) + 1;
    this.lifecycleVersion.set(id, next);
    return next;
  }

  private trackBootPromise(promise: Promise<unknown>): void {
    const tracked = promise.catch(() => {}).finally(() => {
      this.bootPromises.delete(tracked);
    });
    this.bootPromises.add(tracked);
  }

  async whenReady(): Promise<void> {
    while (this.bootPromises.size > 0) {
      await Promise.allSettled(Array.from(this.bootPromises));
    }
  }

  reportAddonError(pluginId: string, phase: string, err: unknown): void {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[pluginHost] Addon "${pluginId}" failed during ${phase}; auto-disabling addon:`, err);
    const nextErrors = new Map(this.addonErrors);
    nextErrors.set(pluginId, msg);
    this.addonErrors = nextErrors;
    this.disable(pluginId);
  }

  reloadPersistedState(): void {
    this.loadPersistedState();
  }

  private loadPersistedState(): void {
    if (this.isBarebonesMode) {
      this.persistedIds = new Set();
      this.enabledIds = new Set();
      return;
    }
    const raw = safeStorageGetItem(STORAGE_KEY);
    const parsed = parsePersistedAddonIds(raw);
    this.persistedIds = parsed;
    this.enabledIds = new Set();
  }

  private savePersistedState(): void {
    const knownEnabled = Array.from(this.enabledIds).filter((id) =>
      this.registeredPlugins.has(id)
    );
    try {
      safeStorageSetItem(STORAGE_KEY, JSON.stringify(knownEnabled));
    } catch (err) {
      console.warn('[PluginRegistry] Failed persisting enabled addon IDs:', err);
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
    if (event === 'NOTIFICATION' && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('vtt:toast', { detail: payload }));
    }
    if (
      !this.isBridgingBus &&
      (event === 'COMBAT_START' ||
        event === 'COMBAT_END' ||
        event === 'TOKEN_SELECT' ||
        event === 'DAMAGE_APPLIED' ||
        event === 'SCENE_CHANGE' ||
        event === 'REST_COMPLETED')
    ) {
      this.isBridgingBus = true;
      try {
        systemBus.emit(event as SystemBusEventType, payload as SystemBusPayloads[SystemBusEventType]);
      } finally {
        this.isBridgingBus = false;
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

  private trackDisposer(pluginId: string, fn: () => void): () => void {
    let set = this.disposers.get(pluginId);
    if (!set) {
      set = new Set();
      this.disposers.set(pluginId, set);
    }
    let disposed = false;
    const wrapped = () => {
      if (disposed) return;
      disposed = true;
      set?.delete(wrapped);
      fn();
    };
    set.add(wrapped);
    return wrapped;
  }

  private runDisposers(pluginId: string): void {
    const set = this.disposers.get(pluginId);
    if (!set) return;
    for (const fn of Array.from(set)) {
      try {
        fn();
      } catch (err) {
        console.warn(`[PluginRegistry] Error disposing addon "${pluginId}":`, err);
      }
    }
    set.clear();
    this.disposers.delete(pluginId);
  }

  createStorage(pluginId: string): AddonStorage {
    return {
      get: <T = unknown>(key: string): T | null => {
        const fullKey = resolveAddonStorageKey(pluginId, key);
        if (!fullKey) return null;
        try {
          const raw = safeStorageGetItem(fullKey);
          return raw === null ? null : (JSON.parse(raw) as T);
        } catch {
          return null;
        }
      },
      set: <T = unknown>(key: string, value: T): void => {
        const fullKey = resolveAddonStorageKey(pluginId, key);
        if (!fullKey) return;
        try {
          safeStorageSetItem(fullKey, JSON.stringify(value));
        } catch (err) {
          console.warn(`[PluginRegistry] Failed persisting addon key "${fullKey}":`, err);
        }
      },
      delete: (key: string): void => {
        const fullKey = resolveAddonStorageKey(pluginId, key);
        if (!fullKey) return;
        safeStorageRemoveItem(fullKey);
      }
    };
  }

  registerCanvasPass(pluginId: string, pass: CanvasRenderPass): () => void {
    const existing = this.canvasPasses.get(pass.stage) ?? [];
    const filtered = existing.filter((p) => !(p.pluginId === pluginId && p.id === pass.id));
    const safePass: CanvasRenderPass & { pluginId: string } = {
      ...pass,
      pluginId,
      render: (frameState) => {
        if (!this.enabledIds.has(pluginId)) return;
        try {
          pass.render(frameState);
        } catch (err) {
          this.reportAddonError(pluginId, `canvas_pass:${pass.id}`, err);
        }
      }
    };
    const next = [...filtered, safePass].sort(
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
    return this.trackDisposer(pluginId, dispose);
  }

  getCanvasPasses(stage: CanvasPassStage): ReadonlyArray<CanvasRenderPass> {
    return this.canvasPasses.get(stage) ?? EMPTY_PASSES;
  }

  setPreset(preset: AddonPreset): void {
    const barebones = preset === 'barebones';
    this.isBarebonesMode = barebones;
    safeStorageSetItem(PRESET_STORAGE_KEY, preset);

    if (barebones) {
      for (const id of this.manifests.keys()) this.bumpLifecycleVersion(id);
      for (const id of this.registeredPlugins.keys()) this.bumpLifecycleVersion(id);
      for (const id of this.inflightLoads.keys()) this.bumpLifecycleVersion(id);
      for (const id of Array.from(this.enabledIds)) {
        this.disable(id, { persist: false });
      }
      this.activeModalId = null;
    } else {
      const savedIds = parsePersistedAddonIds(safeStorageGetItem(STORAGE_KEY));
      const useSaved = savedIds !== null && savedIds.size > 0;
      for (const [id, plugin] of this.registeredPlugins) {
        const shouldEnable = useSaved ? savedIds.has(id) : (plugin.enabledByDefault ?? false);
        if (shouldEnable && !this.enabledIds.has(id)) {
          void this.enable(id, { persist: false });
        }
      }
      for (const [id, manifest] of this.manifests) {
        if (this.registeredPlugins.has(id)) continue;
        const shouldEnable = useSaved ? savedIds.has(id) : manifest.defaultEnabled;
        if (shouldEnable && !this.enabledIds.has(id)) {
          this.trackBootPromise(this.loadAndEnable(id, { persist: false }));
        }
      }
    }
  }

  registerCommand(pluginId: string, cmd: AddonCommand): () => void {
    const next = new Map(this.commandsMap);
    next.set(cmd.id, {
      ...cmd,
      pluginId,
      action: () => {
        try {
          cmd.action();
        } catch (err) {
          this.reportAddonError(pluginId, `command:${cmd.id}`, err);
        }
      }
    });
    this.commandsMap = next;

    const dispose = () => {
      if (!this.commandsMap.has(cmd.id)) return;
      const trimmed = new Map(this.commandsMap);
      trimmed.delete(cmd.id);
      this.commandsMap = trimmed;
    };
    return this.trackDisposer(pluginId, dispose);
  }

  openModal(id: string): void {
    this.activeModalId = id;
  }

  closeModal(): void {
    this.activeModalId = null;
  }

  async toggle(id: string): Promise<void> {
    if (this.enabledIds.has(id) || this.initializingIds.has(id) || this.inflightLoads.has(id)) {
      this.disable(id);
    } else {
      if (this.isBarebonesMode) {
        this.isBarebonesMode = false;
        safeStorageSetItem(PRESET_STORAGE_KEY, 'full');
      }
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
    for (const id of this.inflightLoads.keys()) {
      this.bumpLifecycleVersion(id);
    }
    for (const id of Array.from(this.enabledIds)) {
      this.disable(id);
    }
  }

  registerManifest(descriptor: AddonDescriptor): void {
    if (!descriptor || typeof descriptor.id !== 'string' || !descriptor.id.trim()) return;
    const next = new Map(this.manifests);
    next.set(descriptor.id, descriptor);
    this.manifests = next;

    if (!this.isBarebonesMode) {
      const shouldEnable =
        this.persistedIds !== null
          ? this.persistedIds.has(descriptor.id)
          : descriptor.defaultEnabled;
      if (shouldEnable && !this.enabledIds.has(descriptor.id)) {
        this.trackBootPromise(this.loadAndEnable(descriptor.id, { persist: false }));
      }
    }
  }

  async loadAndEnable(id: string, options?: { persist?: boolean }): Promise<boolean> {
    if (this.enabledIds.has(id)) return true;
    if (!this.registeredPlugins.has(id) && !this.manifests.has(id)) return false;

    const gen = this.bumpLifecycleVersion(id);
    if (!this.registeredPlugins.has(id)) {
      const manifest = this.manifests.get(id);
      if (!manifest) return false;

      let loader = this.inflightLoads.get(id);
      if (!loader) {
        this.setPending(id, true);
        loader = (async () => {
          try {
            const mod = await manifest.load();
            const plugin = mod?.default;
            if (!plugin || typeof plugin.id !== 'string' || !plugin.id.trim()) {
              throw new Error(`Addon "${id}" module did not export a valid VttPlugin.`);
            }
            this.skipAutoEnableDuringLazyRegister = true;
            try {
              this.register(plugin);
            } finally {
              this.skipAutoEnableDuringLazyRegister = false;
            }
            return plugin;
          } catch (err) {
            this.reportAddonError(id, 'load', err);
            return null;
          } finally {
            this.inflightLoads.delete(id);
            this.setPending(id, false);
          }
        })();
        this.inflightLoads.set(id, loader);
      }

      const loaded = await loader;
      if (!loaded || this.lifecycleVersion.get(id) !== gen || this.isBarebonesMode) {
        return false;
      }
    }

    return this.enable(id, options);
  }

  // ── Context Factory ──────────────────────────────────────────────────────

  createContext(pluginId: string): PluginContext {
    return {
      activeSceneId: () => mapStore.activeMapId || null,
      activeTurnActorId: () => combatStore.activeCombatant?.tokenId ?? null,
      rollDice: (formula: string, label?: string) => {
        sendWsEvent('DICE_ROLL', { formula, label });
      },
      sendWsEvent: (type: string, payload: unknown, ephemeral = false) => {
        sendWsEvent(type, payload, ephemeral);
      },
      on: <T = unknown>(event: string, handler: (payload: T) => void) => {
        const unsub = this.on(event, handler);
        return this.trackDisposer(pluginId, unsub);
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
    if (!plugin || typeof plugin.id !== 'string' || !plugin.id.trim()) return;
    const nextMap = new Map(this.registeredPlugins);
    nextMap.set(plugin.id, plugin);
    this.registeredPlugins = nextMap;

    if (this.skipAutoEnableDuringLazyRegister) return;

    let shouldEnable = false;
    if (!this.isBarebonesMode) {
      if (this.persistedIds !== null) {
        shouldEnable = this.persistedIds.has(plugin.id);
      } else {
        shouldEnable = plugin.enabledByDefault ?? false;
      }
    }

    if (shouldEnable && !this.enabledIds.has(plugin.id)) {
      void this.enable(plugin.id, { persist: false });
    }
  }

  async enable(id: string, options?: { persist?: boolean }): Promise<boolean> {
    const plugin = this.registeredPlugins.get(id);
    if (!plugin) return false;

    if (this.enabledIds.has(id) || this.initializingIds.has(id)) {
      return this.enabledIds.has(id);
    }

    this.clearAddonError(id);
    const gen = this.bumpLifecycleVersion(id);
    this.initializingIds.add(id);
    this.setPending(id, true);

    const nextSet = new Set(this.enabledIds);
    nextSet.add(id);
    this.enabledIds = nextSet;
    if (options?.persist !== false) {
      this.savePersistedState();
    }

    try {
      if (plugin.onInit) {
        await plugin.onInit(this.createContext(plugin.id));
      }
    } catch (err) {
      this.reportAddonError(id, 'onInit', err);
      return false;
    } finally {
      this.initializingIds.delete(id);
      this.setPending(id, false);
    }

    if (this.lifecycleVersion.get(id) !== gen || !this.enabledIds.has(id) || this.isBarebonesMode) {
      if (this.enabledIds.has(id)) {
        const trimmed = new Set(this.enabledIds);
        trimmed.delete(id);
        this.enabledIds = trimmed;
      }
      this.runDisposers(id);
      if (plugin.onDestroy) {
        try {
          plugin.onDestroy();
        } catch (err) {
          console.warn(`[pluginHost] Addon "${id}" failed during cancelled onDestroy:`, err);
        }
      }
      return false;
    }

    return true;
  }

  disable(id: string, options?: { persist?: boolean }): void {
    this.bumpLifecycleVersion(id);

    const wasEnabled = this.enabledIds.has(id);
    if (wasEnabled) {
      const nextSet = new Set(this.enabledIds);
      nextSet.delete(id);
      this.enabledIds = nextSet;
      if (options?.persist !== false) {
        this.savePersistedState();
      }
    }

    this.runDisposers(id);

    if (this.activeModalId === id) {
      this.activeModalId = null;
    }

    const plugin = this.registeredPlugins.get(id);
    if (wasEnabled && plugin?.onDestroy) {
      try {
        plugin.onDestroy();
      } catch (err) {
        console.warn(`[pluginHost] Addon "${id}" failed during onDestroy:`, err);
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
    if (this.isBarebonesMode) return;
    try {
      const res = await apiFetch('/api/plugins/external');
      if (!res || !res.ok) return;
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
