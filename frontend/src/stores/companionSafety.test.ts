// frontend/src/stores/companionSafety.test.ts
// Regression tests for Phase B: companion & store safety migration
// 1. characterStore.claimCharacter: bypassBackoff, Server unreachable vs Invalid PIN, QuotaExceededError tolerance
// 2. sessionStore.executePeerTrade: transactional rollback on second write failure & corrupted JSON array guards
// 3. universalIngestionEngine.dispatchCategorizedEntities: offline backoff stops after first failure

import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { get } from 'svelte/store';
import {
  isBackendInCooldown,
  recordBackendFailure,
  resetBackendHealth,
} from '../lib/network/backendHealth';
import {
  characterStore,
  claimCharacter,
  claimErrorStore,
  disconnectCharacter,
} from './characterStore';
import { sessionStore } from './sessionStore';
import { dispatchCategorizedEntities } from '../lib/importers/universalIngestionEngine';
import { compendiumDb } from '../lib/db/compendiumDb';
import { compendiumStore } from '../lib/stores/compendiumStore.svelte';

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

describe('Phase B Companion & Store Safety Migration', () => {
  let memStorage: ReturnType<typeof createMemoryStorage>;

  beforeAll(async () => {
    await vi.waitFor(() => expect(compendiumStore.isLoading).toBe(false), { timeout: 5000 });
  });

  afterAll(async () => {
    await compendiumDb.monsters.clear();
    await compendiumDb.spells.clear();
    await compendiumDb.items.clear();
  });

  beforeEach(async () => {
    memStorage = createMemoryStorage();
    vi.stubGlobal('localStorage', memStorage.api);
    vi.stubGlobal('window', { dispatchEvent: vi.fn() });
    resetBackendHealth();
    disconnectCharacter();
    sessionStore.clearPlayerPack('sender-1');
    sessionStore.clearPlayerPack('receiver-1');
    await compendiumDb.monsters.clear();
    await compendiumDb.spells.clear();
    await compendiumDb.items.clear();
  });

  afterEach(() => {
    resetBackendHealth();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('1. characterStore.claimCharacter', () => {
    it('bypasses background backoff and reports "Server unreachable" when backend is down', async () => {
      recordBackendFailure();
      expect(isBackendInCooldown()).toBe(true);

      const fetchMock = vi.fn().mockRejectedValue(new TypeError('ECONNREFUSED'));
      vi.stubGlobal('fetch', fetchMock);

      const ok = await claimCharacter('char-1', '1234');
      expect(ok).toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(get(claimErrorStore)).toBe('Server unreachable');
    });

    it('reports Invalid 4-digit PIN when server rejects credentials and survives QuotaExceededError on success', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const fetchMock = vi.fn().mockResolvedValueOnce(
        new Response(JSON.stringify({ success: false }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        })
      );
      vi.stubGlobal('fetch', fetchMock);

      const badOk = await claimCharacter('char-1', '9999');
      expect(badOk).toBe(false);
      expect(get(claimErrorStore)).toBe('Invalid 4-digit PIN for selected character');

      // QuotaExceededError during credential save must not crash claimCharacter
      vi.stubGlobal('localStorage', {
        getItem: () => null,
        setItem: () => {
          throw new DOMException('Quota exceeded', 'QuotaExceededError');
        },
        removeItem: () => {},
      });

      fetchMock.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            token: 'jwt-abc',
            character: {
              id: 'char-1',
              name: 'Aria',
              class: 'Ranger',
              level: 3,
              current_hp: 24,
              max_hp: 24,
              temp_hp: 0,
              ac: 15,
              pin: '1234',
              hit_dice_current: 3,
              hit_dice_max: 3,
              resurrection_sickness_penalty: 0,
              is_orb_sealed: false,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

      const ok = await claimCharacter('char-1', '1234');
      expect(ok).toBe(true);
      expect(get(characterStore)?.id).toBe('char-1');
      expect(warnSpy).toHaveBeenCalled();
    });
  });

  describe('2. sessionStore transactional trade & corrupted storage recovery', () => {
    it('rolls back sender storage and in-memory packs when receiver storage write fails', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      sessionStore.addItemToPlayerPack('sender-1', {
        id: 'potion-1',
        name: 'Healing Potion',
        quantity: 2,
      });
      sessionStore.addItemToPlayerPack('receiver-1', {
        id: 'torch-1',
        name: 'Torch',
        quantity: 1,
      });

      const originalSenderRaw = memStorage.data.get('vtt_player_inventory_sender-1');
      const originalReceiverRaw = memStorage.data.get('vtt_player_inventory_receiver-1');

      vi.stubGlobal('localStorage', {
        getItem: memStorage.api.getItem,
        removeItem: memStorage.api.removeItem,
        setItem: (key: string, value: string) => {
          if (key === 'vtt_player_inventory_receiver-1') {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          memStorage.api.setItem(key, value);
        },
      });

      const result = sessionStore.executePeerTrade('sender-1', 'receiver-1', 'potion-1', 1);
      expect(result.success).toBe(false);
      expect(memStorage.data.get('vtt_player_inventory_sender-1')).toBe(originalSenderRaw);
      expect(memStorage.data.get('vtt_player_inventory_receiver-1')).toBe(originalReceiverRaw);
      expect(sessionStore.getPlayerPack('sender-1')[0].quantity).toBe(2);
      expect(sessionStore.getPlayerPack('receiver-1')).toHaveLength(1);
      expect(warnSpy).toHaveBeenCalled();
    });

    it('recovers safely when roster, encounters, or packs contain corrupted non-array JSON', () => {
      memStorage.data.set('vtt_party_roster', '{"not":"an-array"}');
      memStorage.data.set('vtt_encounters', '["invalid-object"]');
      memStorage.data.set('vtt_player_inventory_corrupt', '{"bad":true}');

      expect(sessionStore.verifyCompanionPin('1234')).toEqual({
        authenticated: false,
        error: 'Wrong PIN',
      });
      expect(sessionStore.getPlayerPack('corrupt')).toEqual([]);
      expect(() => sessionStore.broadcastActiveCombat()).not.toThrow();
    });
  });

  describe('3. universalIngestionEngine offline backoff', () => {
    it('persists locally to Dexie and stops backend POST loop after first offline failure', async () => {
      const fetchMock = vi.fn().mockRejectedValue(new TypeError('ECONNREFUSED'));
      vi.stubGlobal('fetch', fetchMock);

      const monsters = Array.from({ length: 3 }, (_, i) => ({
        id: `m-${i}`,
        name: `Goblin ${i}`,
        cr: '1/4',
        size: 'Small',
        type: 'Humanoid',
        armorClass: 15,
        hitPoints: 7,
        abilities: { str: 8, dex: 14, con: 10, int: 10, wis: 8, cha: 8 },
        traits: [],
        actions: [],
      }));
      const spells = Array.from({ length: 3 }, (_, i) => ({
        id: `s-${i}`,
        name: `Bolt ${i}`,
        level: 1,
        school: 'Evocation',
        castingTime: '1 action',
        range: '60 ft',
        duration: 'Instantaneous',
        components: 'V, S',
        description: 'Zap',
      }));
      const items = Array.from({ length: 3 }, (_, i) => ({
        id: `i-${i}`,
        name: `Item ${i}`,
        itemType: 'Gear',
        rarity: 'Common',
        cost: '1 gp',
        weight: 1,
        description: 'Gear',
      }));

      const count = await dispatchCategorizedEntities(
        { monsters, spells, items, tables: [] } as any,
        'offline_test.md',
        [{ docId: 'd1', chunkIndex: 0, text: 'Lore chunk', sectionHeader: 'Intro', tokenCount: 2 }] as any
      );

      expect(count).toBe(9);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(isBackendInCooldown()).toBe(true);
      expect(await compendiumDb.monsters.count()).toBe(3);
      expect(await compendiumDb.spells.count()).toBe(3);
      expect(await compendiumDb.items.count()).toBe(3);
    });
  });
});
