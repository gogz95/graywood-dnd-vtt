import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { handleIncomingWsEvent } from './websocketStore';
import { characterStore } from './characterStore';
import { tokenStore } from '../lib/stores/tokenStore.svelte';
import { mapStore } from '../lib/stores/mapStore.svelte';

describe('websocketStore state snapshot & companion sync', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal('window', {
      dispatchEvent: vi.fn(),
    });
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
      setItem: (key: string, value: string) => store.set(key, String(value)),
      removeItem: (key: string) => store.delete(key),
      clear: () => store.clear(),
    });

    characterStore.set({
      id: 'char-kael',
      name: 'Kaelen',
      pin: '4242',
      current_hp: 28,
      max_hp: 32,
      temp_hp: 0,
      hit_dice_current: 3,
      hit_dice_max: 3,
      base_ac: 16,
      speed: 30,
      passive_perception: 12,
      spell_slots_json: '{}',
      inventory_json: '[]',
      is_orb_sealed: false,
      resurrection_sickness_penalty: 0,
    });
    tokenStore.handleStateSnapshot([]);
  });

  afterEach(() => {
    characterStore.set(null);
    tokenStore.handleStateSnapshot([]);
    vi.unstubAllGlobals();
  });

  it('hydrates activeMapId and tokens from STATE_SNAPSHOT', () => {
    const handled = handleIncomingWsEvent({
      type: 'STATE_SNAPSHOT',
      payload: {
        activeSceneId: 'scene-vault',
        scene_id: 'scene-vault',
        tokens: [
          {
            instance_id: 'tok-kael',
            id: 'tok-kael',
            entity_id: 'char-kael',
            name: 'Kaelen',
            x: 120,
            y: 240,
            elevation: 15,
            hp: 28,
            maxHp: 32,
          },
        ],
      },
    });

    expect(handled).toBe(true);
    expect(mapStore.activeMapId).toBe('scene-vault');
    expect(tokenStore.all).toHaveLength(1);
    expect(tokenStore.get('tok-kael')?.elevation).toBe(15);
  });

  it('syncs HP_UPDATE across characterStore and tokenStore by ID or name', () => {
    tokenStore.handleStateSnapshot([
      {
        instance_id: 'tok-kael',
        id: 'tok-kael',
        entity_id: 'char-kael',
        name: 'Kaelen',
        x: 100,
        y: 100,
        elevation: 0,
        hp: 28,
        maxHp: 32,
      },
    ]);

    handleIncomingWsEvent({
      type: 'HP_UPDATE',
      character_id: 'kaelen',
      current_hp: 19,
      temp_hp: 5,
    });

    expect(characterStore.current?.current_hp).toBe(19);
    expect(characterStore.current?.temp_hp).toBe(5);
    expect(tokenStore.get('tok-kael')?.hp).toBe(19);
    expect(tokenStore.get('tok-kael')?.tempHp).toBe(5);
  });

  it('syncs CHARACTER_SYNC spell slots and inventory and dispatches vtt:character-sync', () => {
    handleIncomingWsEvent({
      type: 'CHARACTER_SYNC',
      character_id: 'char-kael',
      character_name: 'Kaelen',
      current_hp: 21,
      temp_hp: 3,
      spell_slots: { 1: { total: 4, used: 2 } },
      inventory: [{ id: 'item-1', name: 'Longsword +1', quantity: 1 }],
      currency: { cp: 0, sp: 0, ep: 0, gp: 50, pp: 0 },
    });

    const updated = characterStore.current;
    expect(updated?.current_hp).toBe(21);
    expect(updated?.temp_hp).toBe(3);
    expect(updated?.spell_slots_json).toContain('"used":2');
    expect(updated?.inventory_json).toContain('Longsword +1');
    expect((window.dispatchEvent as ReturnType<typeof vi.fn>)).toHaveBeenCalled();
  });

  it('dispatches AUTH_SUCCESS and AUTH_FAILURE custom events cleanly', () => {
    handleIncomingWsEvent({
      type: 'AUTH_SUCCESS',
      character_id: 'char-kael',
      session_id: 'char-kael',
      campaign_name: 'Graywood',
      token: 'tok-abc',
      role: 'player',
    });
    handleIncomingWsEvent({
      type: 'AUTH_FAILURE',
      message: 'Invalid PIN',
    });

    const calls = (window.dispatchEvent as ReturnType<typeof vi.fn>).mock.calls.map(
      (c) => (c[0] as CustomEvent).type
    );
    expect(calls).toEqual(['vtt:auth-success', 'vtt:auth-failure']);
  });
});
