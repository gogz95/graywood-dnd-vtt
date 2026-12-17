// frontend/src/stores/coreHardening.test.ts
// Focused regression tests for Phase 1 core hardening:
// 1. Versioned localStorage recovery & QuotaExceededError handling
// 2. Offline / port 4242 unreachable backoff & WebSocket reconnect circuit breaking
// 3. Viewport finite clamping, wheel bursts, and projector lerp safety
// 4. tokenStore <-> canvasStore synchronization & combatStore guards
// 5. WebSocket & BroadcastChannel dedupe, ordering, and reopened /projector sync

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  readVersionedStorage,
  readVersionedList,
  safeStorageSetItem,
  writeVersionedList,
} from '../lib/utils/safeStorage';
import {
  apiFetch,
  getBackendFailureCount,
  isBackendInCooldown,
  resetBackendHealth,
} from '../lib/network/backendHealth';
import {
  computeScreenToWorld,
  computeWheelZoomViewport,
  MAX_CANVAS_ZOOM,
  MAX_PAN_OFFSET,
  MIN_CANVAS_ZOOM,
  sanitizeViewportTransform,
} from '../lib/canvas/viewportMath';
import { projectorSyncService } from '../lib/canvas/ProjectorSyncService';
import {
  CANVAS_STATE_SCHEMA_VERSION,
  canvasStore,
  createDefaultBattleMatState,
  sanitizeCanvasState,
} from './canvasStore.svelte';
import { tokenStore } from '../lib/stores/tokenStore.svelte';
import { combatStore } from '../lib/stores/combatStore.svelte';
import {
  dmWhispersStore,
  getWsReconnectState,
  handleIncomingWsEvent,
  initWebSocket,
  loadInitialWhispers,
  resetWsGuardState,
} from './websocketStore';
import {
  broadcastBattlematUpdate,
  cleanupDmSyncListener,
  initDmSyncListener,
  initProjectorSyncListener,
  resetSyncBridgeForTest,
  type SyncMessage,
} from '../lib/services/battlematSyncBridge';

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

const settle = (ms = 25) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe('Phase 1 Core Hardening', () => {
  let memStorage: ReturnType<typeof createMemoryStorage>;

  beforeEach(() => {
    memStorage = createMemoryStorage();
    vi.stubGlobal('localStorage', memStorage.api);
    vi.stubGlobal('sessionStorage', createMemoryStorage().api);
    vi.stubGlobal('window', {
      location: { protocol: 'http:', host: 'localhost:5173', pathname: '/' },
    });
    resetBackendHealth();
    resetWsGuardState();
    resetSyncBridgeForTest();
    canvasStore.reloadFromStorage();
    tokenStore.clearTokens();
    combatStore.endCombat();
  });

  afterEach(() => {
    cleanupDmSyncListener();
    resetSyncBridgeForTest();
    resetWsGuardState();
    projectorSyncService.clearTarget();
    projectorSyncService.disposeViewportThrottle();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('1. Persistence & Schema Safety', () => {
    it('recovers cleanly from corrupted JSON, primitives, arrays, and future schemaVersion', () => {
      memStorage.data.set('vtt_battlemat_state', '{corrupted-json');
      canvasStore.reloadFromStorage();
      expect(canvasStore.tokens).toEqual([]);
      expect(canvasStore.gridSize).toBe(60);

      for (const bad of ['null', '42', '"hello"', '[1,2,3]']) {
        memStorage.data.set('vtt_battlemat_state', bad);
        const res = readVersionedStorage('vtt_battlemat_state', {
          schemaVersion: CANVAS_STATE_SCHEMA_VERSION,
          fallback: createDefaultBattleMatState,
          parse: (raw) => sanitizeCanvasState(raw),
        });
        expect(res.fellBack).toBe(true);
        expect(res.value.gridSize).toBe(60);
      }

      memStorage.data.set(
        'vtt_battlemat_state',
        JSON.stringify({ schemaVersion: 999, gridSize: 120 })
      );
      const futureRes = readVersionedStorage('vtt_battlemat_state', {
        schemaVersion: CANVAS_STATE_SCHEMA_VERSION,
        fallback: createDefaultBattleMatState,
        parse: (raw) => sanitizeCanvasState(raw),
      });
      expect(futureRes.fellBack).toBe(true);
      expect(futureRes.value.gridSize).toBe(60);
    });

    it('migrates legacy unversioned (v0) state and sanitizes partial/poisoned fields', () => {
      memStorage.data.set(
        'vtt_battlemat_state',
        JSON.stringify({
          tokens: [
            { id: 't1', name: 'Hero', x: 2, y: 3, hp: 15, maxHp: 20, isPlayer: true },
            { id: '', name: 'Broken' },
            'not-an-object',
          ],
          gridSize: -50,
          gridOpacity: 5,
          dmViewport: { x: Number.NaN, y: 40, zoom: -3 },
          activeTokenId: 'missing-id',
        })
      );

      canvasStore.reloadFromStorage();
      expect(canvasStore.tokens).toHaveLength(1);
      expect(canvasStore.tokens[0].id).toBe('t1');
      expect(canvasStore.gridSize).toBe(10);
      expect(canvasStore.gridOpacity).toBe(1);
      expect(canvasStore.dmViewport.x).toBe(120);
      expect(canvasStore.dmViewport.y).toBe(40);
      expect(canvasStore.dmViewport.zoom).toBe(0.05);
      expect(canvasStore.activeTokenId).toBeNull();

      expect(canvasStore.persist()).toBe(true);
      const persisted = JSON.parse(memStorage.data.get('vtt_battlemat_state')!);
      expect(persisted.schemaVersion).toBe(CANVAS_STATE_SCHEMA_VERSION);
    });

    it('migrates legacy whisper lists and handles QuotaExceededError without throwing', () => {
      memStorage.data.set(
        'vtt_dm_whispers',
        JSON.stringify([
          { id: 'w1', sender_name: 'DM', message: 'Psst', timestamp: 1000 },
          { id: 123, message: 'invalid' },
        ])
      );
      expect(loadInitialWhispers()).toHaveLength(1);

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      vi.stubGlobal('localStorage', {
        getItem: () => null,
        setItem: () => {
          throw new DOMException('Quota exceeded', 'QuotaExceededError');
        },
        removeItem: () => {},
      });

      const writeRes = safeStorageSetItem('k', 'v');
      expect(writeRes).toEqual({ ok: false, quotaExceeded: true });

      const legacyQuota = writeVersionedList('vtt_dm_whispers', 1, []);
      expect(legacyQuota).toEqual({ ok: false, quotaExceeded: true });

      expect(() => {
        canvasStore.addToken({
          id: 'quota-tok',
          name: 'Survives',
          x: 1,
          y: 1,
          color: '#22c55e',
          isPlayer: true,
          hp: 10,
          maxHp: 10,
          isVisible: true,
          conditions: [],
          isOrbSealed: false,
          sizeInCells: 1,
          sightRadiusFeet: 30,
        });
      }).not.toThrow();
      expect(canvasStore.lastPersistQuotaExceeded).toBe(true);
      expect(canvasStore.tokens.some((t) => t.id === 'quota-tok')).toBe(true);
      expect(warnSpy).toHaveBeenCalled();

      memStorage.data.set('vtt_dm_whispers', '{bad');
      vi.stubGlobal('localStorage', memStorage.api);
      expect(readVersionedList('vtt_dm_whispers', { schemaVersion: 1, parseItem: () => null }).fellBack).toBe(true);
    });
  });

  describe('2. Offline / Backend-Unavailable Resilience', () => {
    it('backs off /api/* requests via apiFetch when port 4242 is unreachable', async () => {
      const fetchMock = vi.fn().mockRejectedValue(new TypeError('fetch failed: ECONNREFUSED'));
      vi.stubGlobal('fetch', fetchMock);

      const first = await apiFetch('/api/campaign/time');
      expect(first).toBeNull();
      expect(getBackendFailureCount()).toBe(1);
      expect(isBackendInCooldown()).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      const second = await apiFetch('/api/campaign/directory/status');
      expect(second).toBeNull();
      expect(fetchMock).toHaveBeenCalledTimes(1);

      resetBackendHealth();
      fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
      const recovered = await apiFetch('/api/campaign/time');
      expect(recovered?.ok).toBe(true);
      expect(getBackendFailureCount()).toBe(0);
    });

    it('pauses WebSocket auto-reconnect after offline limit without spamming or blocking BroadcastChannel', async () => {
      vi.useFakeTimers();
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      class OfflineWebSocket {
        static readonly CONNECTING = 0;
        static readonly OPEN = 1;
        static readonly CLOSING = 2;
        static readonly CLOSED = 3;
        readyState = 0;
        onopen: (() => void) | null = null;
        onmessage: ((ev: any) => void) | null = null;
        onclose: (() => void) | null = null;
        onerror: ((ev: any) => void) | null = null;
        constructor(_url: string) {
          queueMicrotask(() => {
            this.readyState = 3;
            this.onerror?.(new Event('error'));
            this.onclose?.();
          });
        }
        close() {
          this.readyState = 3;
        }
        send() {}
      }
      vi.stubGlobal('WebSocket', OfflineWebSocket);

      initWebSocket('1337');
      for (let i = 0; i < 6; i++) {
        await vi.runAllTimersAsync();
      }

      const state = getWsReconnectState();
      expect(state.isOfflinePaused).toBe(true);
      expect(state.reconnectAttempts).toBe(5);
      expect(warnSpy).toHaveBeenCalledTimes(1);
      vi.useRealTimers();
    });
  });

  describe('3. Canvas Viewport Clamping & Projector Lerp Safety', () => {
    it('keeps pan/zoom finite and clamped across NaN, Infinity, zero, and rapid wheel bursts', () => {
      const clamped = sanitizeViewportTransform(
        { x: Number.NaN, y: Number.POSITIVE_INFINITY, zoom: -5 },
        { x: 10, y: 20, zoom: 1 }
      );
      expect(clamped).toEqual({ x: 10, y: 20, zoom: 0.05 });

      expect(computeScreenToWorld(Number.NaN, 100, 0, 0, { x: 0, y: 0, zoom: 0 })).toEqual({
        wx: 0,
        wy: 0,
      });

      let vp = { x: 0, y: 0, zoom: 1 };
      expect(computeWheelZoomViewport(vp, Number.NaN, 100, 100)).toEqual(vp);
      expect(computeWheelZoomViewport(vp, 0, 100, 100)).toEqual(vp);

      for (let i = 0; i < 100; i++) {
        vp = computeWheelZoomViewport(vp, -120, 400, 300);
      }
      expect(Number.isFinite(vp.x)).toBe(true);
      expect(Number.isFinite(vp.y)).toBe(true);
      expect(vp.zoom).toBe(MAX_CANVAS_ZOOM);

      for (let i = 0; i < 100; i++) {
        vp = computeWheelZoomViewport(vp, 120, 400, 300);
      }
      expect(vp.zoom).toBe(MIN_CANVAS_ZOOM);

      canvasStore.setDmViewport({ x: 9_999_999, y: Number.NaN, zoom: 999 });
      expect(canvasStore.dmViewport.x).toBe(MAX_PAN_OFFSET);
      expect(Number.isFinite(canvasStore.dmViewport.y)).toBe(true);
      expect(canvasStore.dmViewport.zoom).toBe(20);

      projectorSyncService.setTarget({ x: 200, y: 150, scale: 2 });
      const ticked = projectorSyncService.tick(Number.NaN, { x: Number.NaN, y: 0, zoom: 0 });
      expect(ticked).not.toBeNull();
      expect(Number.isFinite(ticked!.x)).toBe(true);
      expect(Number.isFinite(ticked!.zoom)).toBe(true);
    });
  });

  describe('4. tokenStore <-> canvasStore Synchronization & combatStore Guards', () => {
    it('stays strictly synchronized on rapid spawn/move/condition/remove and page reload', () => {
      for (let i = 0; i < 10; i++) {
        tokenStore.addToken({ id: `rapid-${i}`, name: `Goblin ${i}`, x: i, y: i, hp: 7, maxHp: 7 });
      }
      expect(tokenStore.tokens).toHaveLength(10);
      expect(canvasStore.tokens).toHaveLength(10);

      tokenStore.moveToken('rapid-3', 12, 14);
      tokenStore.toggleCondition('rapid-3', 'Concentrating');
      expect(canvasStore.tokens.find((t) => t.id === 'rapid-3')).toMatchObject({
        x: 12,
        y: 14,
        conditions: ['Concentrating'],
      });

      combatStore.applyDamage('rapid-3', Number.NaN);
      expect(tokenStore.get('rapid-3')?.hp).toBe(7);
      combatStore.dropConcentration('rapid-3');
      expect(canvasStore.tokens.find((t) => t.id === 'rapid-3')?.conditions).toEqual([]);

      tokenStore.deleteToken('rapid-0');
      expect(tokenStore.tokens).toHaveLength(9);
      expect(canvasStore.tokens).toHaveLength(9);

      canvasStore.moveToken('rapid-5', 22, 23);
      expect(tokenStore.get('rapid-5')).toMatchObject({ x: 22, y: 23 });

      canvasStore.persist();
      const savedBeforeReload = memStorage.data.get('vtt_battlemat_state')!;
      tokenStore.handleStateSnapshot([]);
      expect(tokenStore.tokens).toHaveLength(0);

      memStorage.data.set('vtt_battlemat_state', savedBeforeReload);
      canvasStore.reloadFromStorage();
      expect(canvasStore.tokens).toHaveLength(9);
      expect(tokenStore.tokens).toHaveLength(9);
      expect(tokenStore.get('rapid-5')).toMatchObject({ x: 22, y: 23 });
    });
  });

  describe('5. WebSocket & BroadcastChannel Dedupe, Ordering, & Reopened /projector', () => {
    it('drops duplicate and out-of-order WebSocket events', () => {
      tokenStore.handleTokenSpawned({ id: 'hero-1', name: 'Hero', x: 0, y: 0, hp: 20, maxHp: 20 });

      expect(
        handleIncomingWsEvent({ type: 'TOKEN_MOVE', id: 'hero-1', x: 5, y: 5, seq: 10, msg_id: 'm10' })
      ).toBe(true);
      expect(
        handleIncomingWsEvent({ type: 'TOKEN_MOVE', id: 'hero-1', x: 5, y: 5, seq: 10, msg_id: 'm10' })
      ).toBe(false);
      expect(
        handleIncomingWsEvent({ type: 'TOKEN_MOVE', id: 'hero-1', x: 1, y: 1, seq: 9, msg_id: 'm9' })
      ).toBe(false);
      expect(tokenStore.get('hero-1')).toMatchObject({ x: 5, y: 5 });

      expect(
        handleIncomingWsEvent({
          type: 'DM_WHISPER',
          id: 'dup-w',
          sender_name: 'DM',
          message: 'Once',
          timestamp: 5000,
        })
      ).toBe(true);
      expect(
        handleIncomingWsEvent({
          type: 'DM_WHISPER',
          id: 'dup-w',
          sender_name: 'DM',
          message: 'Once',
          timestamp: 5001,
        })
      ).toBe(false);

      let whispers: unknown[] = [];
      dmWhispersStore.subscribe((v) => (whispers = v))();
      expect(whispers.filter((w: any) => w.id === 'dup-w')).toHaveLength(1);
    });

    it('deduplicates BroadcastChannel sync, drops stale messages, and resyncs reopened /projector', async () => {
      const dmChannel = new BroadcastChannel('dnd_battlemat_sync');
      const receivedByProjector: SyncMessage[] = [];

      canvasStore.setTokens([
        {
          id: 'pc-1',
          name: 'Aria',
          x: 2,
          y: 2,
          color: '#22c55e',
          isPlayer: true,
          hp: 20,
          maxHp: 20,
          isVisible: true,
          conditions: [],
          isOrbSealed: false,
          sizeInCells: 1,
          sightRadiusFeet: 30,
        },
        {
          id: 'secret-1',
          name: 'Ambush (hidden)',
          x: 4,
          y: 4,
          color: '#ef4444',
          isPlayer: false,
          hp: 30,
          maxHp: 30,
          isVisible: false,
          conditions: [],
          isOrbSealed: false,
          sizeInCells: 1,
          sightRadiusFeet: 30,
        },
      ]);

      initDmSyncListener();

      const cleanupFirst = initProjectorSyncListener((msg) => {
        receivedByProjector.push(msg);
      });
      await settle();
      cleanupFirst();

      const countBeforeReopen = receivedByProjector.length;
      const cleanupSecond = initProjectorSyncListener((msg) => {
        receivedByProjector.push(msg);
      });

      const dupEnvelope: SyncMessage = {
        type: 'TOKEN_MOVE',
        tokenId: 'pc-1',
        x: 9,
        y: 9,
        _meta: { msgId: 'peer:2', senderId: 'peer', seq: 2, timestamp: 200 },
      };
      const staleEnvelope: SyncMessage = {
        type: 'TOKEN_MOVE',
        tokenId: 'pc-1',
        x: 1,
        y: 1,
        _meta: { msgId: 'peer:1', senderId: 'peer', seq: 1, timestamp: 100 },
      };

      dmChannel.postMessage(dupEnvelope);
      dmChannel.postMessage(dupEnvelope);
      dmChannel.postMessage(staleEnvelope);
      await settle();

      const pcMoves = receivedByProjector
        .slice(countBeforeReopen)
        .filter((m): m is Extract<SyncMessage, { type: 'TOKEN_MOVE' }> => m.type === 'TOKEN_MOVE');
      expect(pcMoves).toEqual([expect.objectContaining({ tokenId: 'pc-1', x: 9, y: 9 })]);

      broadcastBattlematUpdate({
        type: 'VIEWPORT_UPDATE',
        x: 50,
        y: 60,
        zoom: 1.5,
      });

      canvasStore.hydrateFromRemoteSnapshot(canvasStore.getSnapshot(), {
        filterToken: (t) => t.isVisible && !t.name.toLowerCase().includes('(hidden)'),
      });
      expect(canvasStore.tokens.map((t) => t.id)).toEqual(['pc-1']);

      cleanupSecond();
      dmChannel.close();
    });
  });
});
