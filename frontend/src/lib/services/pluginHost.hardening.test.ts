// frontend/src/lib/services/pluginHost.hardening.test.ts
// Regression tests for Phase 2: Modular Addon System hardening
// 1. Fault isolation (onInit, async load, canvas pass, command, slot mount, onDestroy)
// 2. Lifecycle & leak prevention (double-enable, toggle race, timers, AudioContext, RAF, slot DOM)
// 3. Storage namespace isolation & unknown/corrupted addon ID recovery

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { PluginRegistry, resolveAddonStorageKey } from './pluginHost.svelte';
import type { VttPlugin } from '$lib/types/plugin';
import { SoundEngine } from '../../plugins/soundboard/services/soundEngine';
import { LightingBridge } from '../../plugins/smart-lighting/services/lightingBridge.svelte';
import { WeatherCanvasRenderer } from '../canvas/weatherCanvasRenderer';

function createMemoryStorage() {
  const data = new Map<string, string>();
  return {
    data,
    api: {
      getItem: (key: string) => (data.has(key) ? data.get(key)! : null),
      setItem: (key: string, value: string) => {
        data.set(key, String(value));
      },
      removeItem: (key: string) => {
        data.delete(key);
      },
      clear: () => {
        data.clear();
      },
    },
  };
}

describe('Phase 2 Modular Addon Hardening', () => {
  let memStorage: ReturnType<typeof createMemoryStorage>;
  let warnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    memStorage = createMemoryStorage();
    vi.stubGlobal('localStorage', memStorage.api);
    vi.stubGlobal('window', { location: { search: '' } });
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('1. Fault Isolation (Error Boundaries)', () => {
    it('auto-isolates and cleans up a throwing onInit addon without affecting healthy siblings', async () => {
      const registry = new PluginRegistry();
      const healthySpy = vi.fn();
      let passCleaned = false;
      let eventFiredAfterFail = 0;

      const healthy: VttPlugin = {
        id: 'healthy-addon',
        name: 'Healthy Addon',
        version: '1.0.0',
        enabledByDefault: false,
        slots: [],
        onInit: healthySpy,
      };

      const broken: VttPlugin = {
        id: 'broken-init',
        name: 'Broken Init',
        version: '1.0.0',
        enabledByDefault: false,
        slots: [],
        onInit(ctx) {
          ctx.registerCanvasPass?.({
            id: 'broken-pass',
            stage: 'overlay_fx',
            render() {},
          });
          ctx.registerCommand?.({
            id: 'broken-cmd',
            label: 'Broken Cmd',
            action() {},
          });
          ctx.on('PING', () => {
            eventFiredAfterFail += 1;
          });
          throw new Error('boom during init');
        },
        onDestroy() {
          passCleaned = true;
        },
      };

      registry.register(healthy);
      registry.register(broken);

      await expect(registry.enable('healthy-addon')).resolves.toBe(true);
      await expect(registry.enable('broken-init')).resolves.toBe(false);

      expect(registry.isEnabled('healthy-addon')).toBe(true);
      expect(healthySpy).toHaveBeenCalledTimes(1);
      expect(registry.isEnabled('broken-init')).toBe(false);
      expect(registry.getAddonError('broken-init')).toContain('boom during init');
      expect(registry.getCanvasPasses('overlay_fx')).toHaveLength(0);
      expect(registry.commands).toHaveLength(0);
      expect(passCleaned).toBe(true);

      registry.emit('PING', {});
      expect(eventFiredAfterFail).toBe(0);
      expect(warnSpy).toHaveBeenCalled();
    });

    it('auto-disables a throwing canvas pass on first error and continues running sibling passes', async () => {
      const registry = new PluginRegistry();
      const healthyRender = vi.fn();

      registry.register({
        id: 'healthy-pass-addon',
        name: 'Healthy Pass',
        version: '1.0.0',
        slots: [],
        onInit(ctx) {
          ctx.registerCanvasPass?.({
            id: 'ok-pass',
            stage: 'post_tokens',
            priority: 10,
            render: healthyRender,
          });
        },
      });

      registry.register({
        id: 'crash-pass-addon',
        name: 'Crash Pass',
        version: '1.0.0',
        slots: [],
        onInit(ctx) {
          ctx.registerCanvasPass?.({
            id: 'bad-pass',
            stage: 'post_tokens',
            priority: 20,
            render() {
              throw new Error('canvas draw explosion');
            },
          });
        },
      });

      await registry.enable('healthy-pass-addon');
      await registry.enable('crash-pass-addon');

      const passes = registry.getCanvasPasses('post_tokens');
      expect(passes).toHaveLength(2);

      const frame = {
        ctx: {} as CanvasRenderingContext2D,
        viewport: { x: 0, y: 0, zoom: 1 },
        canvasWidth: 800,
        canvasHeight: 600,
        gridSize: 60,
        isDm: true,
        timeMs: 100,
      };

      expect(() => {
        for (const p of passes) p.render(frame);
      }).not.toThrow();

      expect(healthyRender).toHaveBeenCalledTimes(1);
      expect(registry.isEnabled('crash-pass-addon')).toBe(false);
      expect(registry.getAddonError('crash-pass-addon')).toContain('canvas draw explosion');
      expect(registry.getCanvasPasses('post_tokens')).toHaveLength(1);
      expect(registry.isEnabled('healthy-pass-addon')).toBe(true);
    });

    it('isolates failing lazy manifest loads, throwing commands, slot errors, and throwing onDestroy', async () => {
      const registry = new PluginRegistry();
      const siblingDestroyed = vi.fn();

      registry.registerManifest({
        id: 'bad-lazy',
        name: 'Bad Lazy',
        version: '1.0.0',
        category: 'ai',
        defaultEnabled: false,
        load: async () => {
          throw new Error('chunk load failed');
        },
      });

      await expect(registry.loadAndEnable('bad-lazy')).resolves.toBe(false);
      expect(registry.isEnabled('bad-lazy')).toBe(false);
      expect(registry.getAddonError('bad-lazy')).toContain('chunk load failed');

      registry.register({
        id: 'bad-destroy',
        name: 'Bad Destroy',
        version: '1.0.0',
        slots: [],
        onInit(ctx) {
          ctx.registerCommand?.({
            id: 'boom-cmd',
            label: 'Boom',
            action() {
              throw new Error('command crashed');
            },
          });
        },
        onDestroy() {
          throw new Error('destroy crashed');
        },
      });
      registry.register({
        id: 'good-destroy',
        name: 'Good Destroy',
        version: '1.0.0',
        slots: [],
        onDestroy: siblingDestroyed,
      });

      await registry.enable('bad-destroy');
      await registry.enable('good-destroy');

      registry.commands[0].action();
      expect(registry.isEnabled('bad-destroy')).toBe(false);
      expect(registry.getAddonError('bad-destroy')).toContain('command crashed');

      await registry.enable('bad-destroy');
      expect(() => registry.disableAll()).not.toThrow();
      expect(registry.isEnabled('bad-destroy')).toBe(false);
      expect(registry.isEnabled('good-destroy')).toBe(false);
      expect(siblingDestroyed).toHaveBeenCalledTimes(1);

      await registry.enable('good-destroy');
      registry.reportAddonError('good-destroy', 'slot:canvas_overlay', new Error('slot crashed'));
      expect(registry.isEnabled('good-destroy')).toBe(false);
      expect(registry.getAddonError('good-destroy')).toContain('slot crashed');
      expect(registry.getSlotBindings('canvas_overlay')).toEqual([]);
    });
  });

  describe('2. Lifecycle & Leak Prevention', () => {
    it('prevents double-enable, cancels in-flight async load/init on rapid disable, and restores preset cleanly', async () => {
      const registry = new PluginRegistry();
      let initCount = 0;
      let destroyCount = 0;
      let passDisposed = false;

      registry.register({
        id: 'sync-addon',
        name: 'Sync Addon',
        version: '1.0.0',
        enabledByDefault: true,
        slots: [
          {
            slot: 'canvas_overlay',
            title: 'Sync Overlay',
            icon: 'sparkles',
            mount: () => ({ destroy: () => {} }),
          },
        ],
        onInit(ctx) {
          initCount += 1;
          const unreg = ctx.registerCanvasPass?.({
            id: 'sync-pass',
            stage: 'pre_grid',
            render() {},
          });
          ctx.on('CLEAN_TEST', () => {
            passDisposed = true;
          });
          expect(typeof unreg).toBe('function');
        },
        onDestroy() {
          destroyCount += 1;
        },
      });

      // Wait a microtask for register()'s auto-enable
      await Promise.resolve();
      expect(initCount).toBe(1);
      await registry.enable('sync-addon');
      await registry.enable('sync-addon');
      expect(initCount).toBe(1);
      expect(registry.getSlotBindings('canvas_overlay')).toHaveLength(1);

      // Switch to barebones: clears slot bindings, passes, commands, listeners, and preserves saved list
      registry.setPreset('barebones');
      expect(registry.isBarebonesMode).toBe(true);
      expect(registry.activePluginCount).toBe(0);
      expect(registry.getCanvasPasses('pre_grid')).toHaveLength(0);
      expect(registry.getSlotBindings('canvas_overlay')).toEqual([]);
      expect(destroyCount).toBe(1);
      registry.emit('CLEAN_TEST', {});
      expect(passDisposed).toBe(false);

      // Switching back to full re-enables enabledByDefault addons
      registry.setPreset('full');
      await Promise.resolve();
      expect(registry.isEnabled('sync-addon')).toBe(true);
      expect(initCount).toBe(2);

      // Rapid toggle race on deferred lazy manifest
      let resolveLoad!: (mod: { default: VttPlugin }) => void;
      const deferredLoad = new Promise<{ default: VttPlugin }>((res) => {
        resolveLoad = res;
      });
      const raceInit = vi.fn();

      registry.registerManifest({
        id: 'race-addon',
        name: 'Race Addon',
        version: '1.0.0',
        category: 'rules',
        defaultEnabled: false,
        load: () => deferredLoad,
      });

      const loadPromise = registry.loadAndEnable('race-addon');
      registry.disable('race-addon'); // cancel while lazy load is still pending
      resolveLoad({
        default: {
          id: 'race-addon',
          name: 'Race Addon',
          version: '1.0.0',
          slots: [],
          onInit: raceInit,
        },
      });

      await expect(loadPromise).resolves.toBe(false);
      expect(registry.isEnabled('race-addon')).toBe(false);
      expect(raceInit).not.toHaveBeenCalled();
    });

    it('disposes AudioContext, smart-lighting timers, and WeatherCanvasRenderer RAF loops cleanly', async () => {
      vi.useFakeTimers();

      // 1. SoundEngine AudioContext teardown
      const closeSpy = vi.fn().mockResolvedValue(undefined);
      const disconnectSpy = vi.fn();
      class MockAudioContext {
        currentTime = 0;
        sampleRate = 44100;
        state = 'running';
        destination = {};
        createGain() {
          return {
            gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
            connect: vi.fn(),
            disconnect: disconnectSpy,
          };
        }
        createOscillator() {
          return {
            type: 'sine',
            frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
            connect: vi.fn(),
            start: vi.fn(),
            stop: vi.fn(),
          };
        }
        resume = vi.fn().mockResolvedValue(undefined);
        close = closeSpy;
      }
      vi.stubGlobal('window', {
        location: { search: '' },
        AudioContext: MockAudioContext,
      });

      const engine = new SoundEngine();
      engine.playTurnChime();
      engine.dispose();
      expect(disconnectSpy).toHaveBeenCalledTimes(1);
      expect(closeSpy).toHaveBeenCalledTimes(1);

      // 2. LightingBridge flash timer teardown
      const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
      vi.stubGlobal('fetch', fetchMock);
      const bridge = new LightingBridge();
      bridge.setWebhookUrl('http://localhost:8123/api/webhook/test');
      await bridge.triggerTransientFlash('#ff0000', 1000);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      bridge.dispose();
      await vi.advanceTimersByTimeAsync(2000);
      expect(fetchMock).toHaveBeenCalledTimes(1); // restore timer cancelled

      // 3. WeatherCanvasRenderer RAF cancellation
      let nextRafId = 1;
      const cancelSpy = vi.fn();
      vi.stubGlobal('requestAnimationFrame', () => nextRafId++);
      vi.stubGlobal('cancelAnimationFrame', cancelSpy);
      const fakeCanvas = {
        width: 400,
        height: 300,
        getContext: () => ({ clearRect: vi.fn() }),
      } as unknown as HTMLCanvasElement;

      const renderer = new WeatherCanvasRenderer(fakeCanvas);
      renderer.destroy();
      renderer.start(); // no-op after destroy
      expect(cancelSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('3. Storage Namespace Isolation & Unknown Addon ID Recovery', () => {
    it('confines addon storage strictly to vtt_addon:<id>:* and protects core keys', () => {
      const registry = new PluginRegistry();
      memStorage.data.set('vtt_battlemat_state', '{"schemaVersion":1,"tokens":[]}');
      memStorage.data.set('vtt_enabled_plugins', '["weather"]');

      const storage = registry.createStorage('weather');
      storage.set('preset', { type: 'rain', intensity: 0.8 });
      expect(memStorage.data.get('vtt_addon:weather:preset')).toBe(
        JSON.stringify({ type: 'rain', intensity: 0.8 })
      );
      expect(storage.get('preset')).toEqual({ type: 'rain', intensity: 0.8 });

      // Attempted path/prefix escapes are rejected
      expect(resolveAddonStorageKey('weather', '../vtt_battlemat_state')).toBeNull();
      expect(resolveAddonStorageKey('weather', '')).toBeNull();
      expect(resolveAddonStorageKey('bad:id', 'key')).toBeNull();

      storage.set('../vtt_battlemat_state', 'corrupted');
      storage.delete('../vtt_battlemat_state');
      expect(memStorage.data.get('vtt_battlemat_state')).toBe('{"schemaVersion":1,"tokens":[]}');

      const badStorage = registry.createStorage('bad:id');
      badStorage.set('foo', 'bar');
      expect(badStorage.get('foo')).toBeNull();

      // QuotaExceededError never throws
      vi.stubGlobal('localStorage', {
        getItem: () => null,
        setItem: () => {
          throw new DOMException('Quota exceeded', 'QuotaExceededError');
        },
        removeItem: () => {},
      });
      expect(() => storage.set('big', 'payload')).not.toThrow();
    });

    it('ignores invalid/unknown addon IDs in vtt_enabled_plugins and recovers corrupted state', async () => {
      memStorage.data.set('vtt_enabled_plugins', '{corrupted-json');
      const corruptedRegistry = new PluginRegistry();
      expect(corruptedRegistry.activePluginCount).toBe(0);

      memStorage.data.set(
        'vtt_enabled_plugins',
        JSON.stringify([123, null, '', '../evil', 'unknown-ghost-addon', 'known-addon'])
      );
      const registry = new PluginRegistry();
      expect(registry.activePluginCount).toBe(0);

      const onInit = vi.fn();
      registry.register({
        id: 'known-addon',
        name: 'Known Addon',
        version: '1.0.0',
        enabledByDefault: false,
        slots: [],
        onInit,
      });

      await Promise.resolve();
      expect(registry.isEnabled('known-addon')).toBe(true);
      expect(registry.isEnabled('unknown-ghost-addon')).toBe(false);
      expect(registry.activePluginCount).toBe(1);
      expect(onInit).toHaveBeenCalledTimes(1);

      await expect(registry.enable('missing-addon')).resolves.toBe(false);
      expect(() => registry.disable('missing-addon')).not.toThrow();
      await expect(registry.toggle('missing-addon')).resolves.toBeUndefined();
      await expect(registry.loadAndEnable('missing-addon')).resolves.toBe(false);
    });
  });

  describe('4. Lazy Manifest Auto-Boot & whenReady()', () => {
    it('auto-loads defaultEnabled and persisted manifests in full mode without loading disabled ones', async () => {
      const defaultRegistry = new PluginRegistry();
      const onInitDefault = vi.fn();
      const loadDefault = vi.fn(async () => ({
        default: {
          id: 'lazy-default',
          name: 'Lazy Default',
          version: '1.0.0',
          slots: [],
          onInit: onInitDefault,
        } satisfies VttPlugin,
      }));
      const loadOptOut = vi.fn(async () => ({
        default: {
          id: 'lazy-opt-out',
          name: 'Lazy Opt-Out',
          version: '1.0.0',
          slots: [],
        } satisfies VttPlugin,
      }));

      defaultRegistry.registerManifest({
        id: 'lazy-default',
        name: 'Lazy Default',
        version: '1.0.0',
        category: 'rules',
        defaultEnabled: true,
        load: loadDefault,
      });
      defaultRegistry.registerManifest({
        id: 'lazy-opt-out',
        name: 'Lazy Opt-Out',
        version: '1.0.0',
        category: 'hardware',
        defaultEnabled: false,
        load: loadOptOut,
      });

      await defaultRegistry.whenReady();

      expect(loadDefault).toHaveBeenCalledTimes(1);
      expect(onInitDefault).toHaveBeenCalledTimes(1);
      expect(defaultRegistry.isEnabled('lazy-default')).toBe(true);
      expect(loadOptOut).not.toHaveBeenCalled();
      expect(defaultRegistry.isEnabled('lazy-opt-out')).toBe(false);
      expect(defaultRegistry.allAddons).toContainEqual(
        expect.objectContaining({ id: 'lazy-opt-out', loaded: false, enabled: false })
      );

      // Persisted mode: loads ONLY persisted IDs regardless of defaultEnabled
      memStorage.data.set('vtt_enabled_plugins', JSON.stringify(['persisted-a', 'persisted-b']));
      const persistedRegistry = new PluginRegistry();
      const loadA = vi.fn(async () => ({
        default: { id: 'persisted-a', name: 'A', version: '1.0.0', slots: [] },
      }));
      const loadB = vi.fn(async () => ({
        default: { id: 'persisted-b', name: 'B', version: '1.0.0', slots: [] },
      }));
      const loadC = vi.fn(async () => ({
        default: { id: 'unpersisted-c', name: 'C', version: '1.0.0', slots: [] },
      }));

      persistedRegistry.registerManifest({
        id: 'persisted-a',
        name: 'A',
        version: '1.0.0',
        category: 'rules',
        defaultEnabled: false,
        load: loadA,
      });
      persistedRegistry.registerManifest({
        id: 'persisted-b',
        name: 'B',
        version: '1.0.0',
        category: 'audio',
        defaultEnabled: false,
        load: loadB,
      });
      persistedRegistry.registerManifest({
        id: 'unpersisted-c',
        name: 'C',
        version: '1.0.0',
        category: 'ai',
        defaultEnabled: true,
        load: loadC,
      });

      await persistedRegistry.whenReady();

      expect(loadA).toHaveBeenCalledTimes(1);
      expect(loadB).toHaveBeenCalledTimes(1);
      expect(loadC).not.toHaveBeenCalled();
      expect(persistedRegistry.isEnabled('persisted-a')).toBe(true);
      expect(persistedRegistry.isEnabled('persisted-b')).toBe(true);
      expect(persistedRegistry.isEnabled('unpersisted-c')).toBe(false);
    });

    it('calls load() 0 times in barebones mode and loads cleanly when switching to full preset', async () => {
      memStorage.data.set('vtt_addon_preset', 'barebones');
      const registry = new PluginRegistry();
      const loadSpy = vi.fn(async () => ({
        default: {
          id: 'barebones-lazy',
          name: 'Barebones Lazy',
          version: '1.0.0',
          slots: [],
        } satisfies VttPlugin,
      }));

      registry.registerManifest({
        id: 'barebones-lazy',
        name: 'Barebones Lazy',
        version: '1.0.0',
        category: 'lighting',
        defaultEnabled: true,
        load: loadSpy,
      });

      await registry.whenReady();

      expect(registry.isBarebonesMode).toBe(true);
      expect(loadSpy).not.toHaveBeenCalled();
      expect(registry.activePluginCount).toBe(0);
      expect(registry.allAddons).toContainEqual(
        expect.objectContaining({ id: 'barebones-lazy', loaded: false, enabled: false })
      );

      registry.setPreset('full');
      await registry.whenReady();

      expect(loadSpy).toHaveBeenCalledTimes(1);
      expect(registry.isEnabled('barebones-lazy')).toBe(true);
    });

    it('does not clobber vtt_enabled_plugins during parallel out-of-order async manifest loads', async () => {
      const initialPersisted = JSON.stringify(['slow-addon', 'fast-addon']);
      memStorage.data.set('vtt_enabled_plugins', initialPersisted);

      let resolveSlow!: (mod: { default: VttPlugin }) => void;
      const slowPromise = new Promise<{ default: VttPlugin }>((res) => {
        resolveSlow = res;
      });

      const registry = new PluginRegistry();
      registry.registerManifest({
        id: 'slow-addon',
        name: 'Slow Addon',
        version: '1.0.0',
        category: 'ai',
        defaultEnabled: false,
        load: () => slowPromise,
      });
      registry.registerManifest({
        id: 'fast-addon',
        name: 'Fast Addon',
        version: '1.0.0',
        category: 'rules',
        defaultEnabled: false,
        load: async () => ({
          default: { id: 'fast-addon', name: 'Fast Addon', version: '1.0.0', slots: [] },
        }),
      });

      // Allow fast-addon to finish while slow-addon is still pending
      await Promise.resolve();
      await Promise.resolve();
      expect(registry.isEnabled('fast-addon')).toBe(true);
      expect(memStorage.data.get('vtt_enabled_plugins')).toBe(initialPersisted);

      resolveSlow({
        default: { id: 'slow-addon', name: 'Slow Addon', version: '1.0.0', slots: [] },
      });
      await registry.whenReady();

      expect(registry.isEnabled('slow-addon')).toBe(true);
      expect(registry.isEnabled('fast-addon')).toBe(true);
      expect(memStorage.data.get('vtt_enabled_plugins')).toBe(initialPersisted);
    });
  });
});
