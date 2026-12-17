import { writable, get } from 'svelte/store';
import { compendiumDb } from '$lib/db/compendiumDb';
import { apiFetch } from '$lib/network/backendHealth';
import {
  safeStorageGetItem,
  safeStorageRemoveItem,
  safeStorageSetItem,
} from '$lib/utils/safeStorage';
import type {
  Character,
  PublicRosterEntry,
  InventoryItem,
  CurrencyPouch,
  ClaimResponse,
  ActionResponse,
} from '../types/character';

export const rosterStore = writable<PublicRosterEntry[]>([]);
export const rosterLoadedStore = writable<boolean>(false);
export const characterStore = writable<Character | null>(null);
export const inventoryStore = writable<InventoryItem[]>([]);
export const currencyStore = writable<CurrencyPouch>({
  character_id: '',
  concord_sovereigns: 142,
  ay_modlahd_sun_disks: 45,
  rucean_rings: 12,
  trade_bars: 3,
  updated_at: Date.now(),
});
export const tokenStore = writable<string | null>(null);
export const isClaimingStore = writable<boolean>(false);
export const claimErrorStore = writable<string | null>(null);
export const exhaustionStore = writable<number>(0);

export interface SpellSlotTracker {
  level: number;
  total: number;
  used: number;
}

export interface ClassResource {
  id: string;
  name: string;
  total: number;
  used: number;
  resetOn: 'short' | 'long';
}

export const spellSlotsStore = writable<SpellSlotTracker[]>([
  { level: 1, total: 4, used: 1 },
  { level: 2, total: 3, used: 0 },
  { level: 3, total: 2, used: 1 },
  { level: 4, total: 0, used: 0 },
  { level: 5, total: 0, used: 0 },
  { level: 6, total: 0, used: 0 },
  { level: 7, total: 0, used: 0 },
  { level: 8, total: 0, used: 0 },
  { level: 9, total: 0, used: 0 },
]);

export const classResourcesStore = writable<ClassResource[]>([
  { id: 'res-rage', name: 'Rage / Focus', total: 3, used: 1, resetOn: 'long' },
  { id: 'res-surge', name: 'Action Surge', total: 1, used: 0, resetOn: 'short' },
  { id: 'res-second-wind', name: 'Second Wind', total: 1, used: 1, resetOn: 'short' },
]);

const STORAGE_CHAR_ID_KEY = 'vtt_claimed_character_id';
const STORAGE_PIN_KEY = 'vtt_claimed_pin';
const STORAGE_TOKEN_KEY = 'vtt_session_token';

// Sample initial inventory items for realistic character sheet demonstration
function createDefaultInventory(characterId: string): InventoryItem[] {
  const nowSec = Math.floor(Date.now() / 1000);
  return [
    {
      id: 'inv-item-1',
      character_id: characterId,
      name: 'Plate Armor of the Bulwark',
      quantity: 1,
      weight_lbs: 65.0,
      current_rp: 35,
      max_rp: 40,
      is_preserved: true,
      harvest_timestamp: null,
      base_value_cp: 150000,
      is_spoiled: false,
    },
    {
      id: 'inv-item-2',
      character_id: characterId,
      name: 'Sunforged Greatsword',
      quantity: 1,
      weight_lbs: 6.0,
      current_rp: 25, // 100% full pristine condition
      max_rp: 25,
      is_preserved: true,
      harvest_timestamp: null,
      base_value_cp: 50000,
      is_spoiled: false,
    },
    {
      id: 'inv-item-3',
      character_id: characterId,
      name: 'Fresh Mandrake Root',
      quantity: 3,
      weight_lbs: 0.8,
      current_rp: 5,
      max_rp: 5,
      is_preserved: false,
      harvest_timestamp: nowSec - 18 * 3600, // 6 hours remaining before spoilage
      base_value_cp: 1200,
      is_spoiled: false,
    },
    {
      id: 'inv-item-4',
      character_id: characterId,
      name: 'Venomous Wyvern Stinger',
      quantity: 1,
      weight_lbs: 2.5,
      current_rp: 10,
      max_rp: 10,
      is_preserved: false,
      harvest_timestamp: nowSec - 95000, // > 86400 seconds ago (Spoiled!)
      base_value_cp: 1500, // Halved from 3000
      is_spoiled: true,
    },
    {
      id: 'inv-item-5',
      character_id: characterId,
      name: 'Preserved Moon-Lotus Nectar',
      quantity: 2,
      weight_lbs: 0.5,
      current_rp: 15,
      max_rp: 15,
      is_preserved: true,
      harvest_timestamp: nowSec - 120000,
      base_value_cp: 4500,
      is_spoiled: false,
    },
  ];
}

export async function fetchRoster(): Promise<void> {
  rosterLoadedStore.set(false);
  try {
    const res = await apiFetch('/api/characters/roster');
    if (!res || !res.ok) {
      rosterStore.set([]);
      return;
    }
    const data = await res.json();
    if (data.success && Array.isArray(data.characters)) {
      rosterStore.set(data.characters);
    } else {
      // Ensure empty roster is represented, not perpetual loading
      rosterStore.set([]);
    }
  } catch (err) {
    console.error('Error fetching roster:', err);
    rosterStore.set([]);
  } finally {
    rosterLoadedStore.set(true);
  }
}

export async function claimCharacter(characterId: string, pin: string): Promise<boolean> {
  isClaimingStore.set(true);
  claimErrorStore.set(null);

  try {
    const res = await apiFetch('/api/characters/claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ character_id: characterId, pin }),
      bypassBackoff: true,
    });

    if (!res) {
      claimErrorStore.set('Server unreachable');
      isClaimingStore.set(false);
      return false;
    }

    let data: ClaimResponse;
    try {
      data = await res.json();
    } catch {
      claimErrorStore.set('Invalid server response');
      isClaimingStore.set(false);
      return false;
    }

    if (!res.ok || !data.success) {
      claimErrorStore.set('Invalid 4-digit PIN for selected character');
      isClaimingStore.set(false);
      return false;
    }

    // Persist authenticated credentials in localStorage for auto-reconnect
    safeStorageSetItem(STORAGE_CHAR_ID_KEY, characterId);
    safeStorageSetItem(STORAGE_PIN_KEY, pin);
    safeStorageSetItem(STORAGE_TOKEN_KEY, data.token);

    tokenStore.set(data.token);
    characterStore.set(data.character);
    inventoryStore.set(createDefaultInventory(data.character.id));
    currencyStore.update((curr) => ({
      ...curr,
      character_id: data.character.id,
    }));

    isClaimingStore.set(false);
    return true;
  } catch (err: any) {
    console.error('Claim error:', err);
    claimErrorStore.set(err.message || 'Authentication error');
    isClaimingStore.set(false);
    return false;
  }
}

export async function autoReconnect(): Promise<boolean> {
  const savedCharId = safeStorageGetItem(STORAGE_CHAR_ID_KEY);
  const savedPin = safeStorageGetItem(STORAGE_PIN_KEY);

  if (savedCharId && savedPin && savedPin.length === 4) {
    return await claimCharacter(savedCharId, savedPin);
  }
  return false;
}

export function disconnectCharacter(): void {
  safeStorageRemoveItem(STORAGE_CHAR_ID_KEY);
  safeStorageRemoveItem(STORAGE_PIN_KEY);
  safeStorageRemoveItem(STORAGE_TOKEN_KEY);

  characterStore.set(null);
  tokenStore.set(null);
  inventoryStore.set([]);
  claimErrorStore.set(null);
}

export async function mutateHp(newHp: number, tempHp?: number): Promise<void> {
  const current = get(characterStore);
  const token = get(tokenStore);
  if (!current) return;

  const clampedHp = Math.max(0, Math.min(newHp, current.max_hp));
  const finalTempHp = tempHp !== undefined ? Math.max(0, tempHp) : current.temp_hp;

  // Aleamos 0-HP Exhaustion Trigger ("Anti-Heal-Scumming")
  if (current.current_hp > 0 && clampedHp === 0) {
    exhaustionStore.update((lvl) => Math.min(6, lvl + 1));
  }

  // Optimistic local update
  characterStore.update((c) => (c ? { ...c, current_hp: clampedHp, temp_hp: finalTempHp } : null));

  try {
    const res = await apiFetch('/api/characters/action', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        character_id: current.id,
        pin: current.pin,
        action: {
          type: 'MUTATE_HP',
          current_hp: clampedHp,
          temp_hp: finalTempHp,
        },
      }),
    });

    if (res && res.ok) {
      const data: ActionResponse = await res.json();
      if (data.character) {
        characterStore.set(data.character);
      }
    }
  } catch (err) {
    console.error('Error mutating HP:', err);
  }
}

export async function toggleBlackOrb(isSealed: boolean): Promise<void> {
  const current = get(characterStore);
  const token = get(tokenStore);
  if (!current) return;

  characterStore.update((c) => (c ? { ...c, is_orb_sealed: isSealed } : null));

  try {
    await apiFetch('/api/characters/action', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        character_id: current.id,
        pin: current.pin,
        action: {
          type: 'TOGGLE_BLACK_ORB',
          is_orb_sealed: isSealed,
        },
      }),
    });
  } catch (err) {
    console.error('Error toggling black orb:', err);
  }
}

export function toggleItemPreserved(itemId: string): void {
  inventoryStore.update((items) =>
    items.map((item) => {
      if (item.id === itemId) {
        return { ...item, is_preserved: !item.is_preserved };
      }
      return item;
    })
  );
}

export function executeAssayConversion(sunDisksToConvert: number): {
  mintedSovereigns: number;
  assayFeeRetained: number;
} {
  const mintedSovereigns = Math.floor(sunDisksToConvert * 0.90);
  const assayFeeRetained = sunDisksToConvert - mintedSovereigns;

  currencyStore.update((curr) => {
    return {
      ...curr,
      ay_modlahd_sun_disks: Math.max(0, curr.ay_modlahd_sun_disks - sunDisksToConvert),
      concord_sovereigns: curr.concord_sovereigns + mintedSovereigns,
      updated_at: Date.now(),
    };
  });

  return { mintedSovereigns, assayFeeRetained };
}

export async function executeShortRest(
  hpRecovered: number,
  hitDiceSpent: number,
  pactSlotsRecovered: boolean = true
): Promise<void> {
  const current = get(characterStore);
  const token = get(tokenStore);
  if (!current) return;

  const nextHp = Math.min(current.max_hp, current.current_hp + hpRecovered);
  const nextHd = Math.max(0, current.hit_dice_current - hitDiceSpent);

  // Reset resources flagged with resetOn: 'short', specifically restoring Action Surge, Second Wind, Monk Ki, and Pact slots
  classResourcesStore.update((resources) =>
    resources.map((r) => {
      const isShortReset =
        r.resetOn === 'short' ||
        r.id === 'res-surge' ||
        r.id === 'res-second-wind' ||
        r.id === 'res-ki' ||
        r.name.toLowerCase().includes('action surge') ||
        r.name.toLowerCase().includes('second wind') ||
        r.name.toLowerCase().includes('ki') ||
        r.name.toLowerCase().includes('pact');
      return isShortReset ? { ...r, used: 0 } : r;
    })
  );

  // Restore Warlock Pact Magic slots on Short Rest
  if (pactSlotsRecovered) {
    spellSlotsStore.update((slots) =>
      slots.map((s) => {
        if ((s as any).isPactMagic || (s as any).name?.toLowerCase().includes('pact')) {
          return { ...s, used: 0 };
        }
        return s;
      })
    );
  }

  characterStore.update((c) =>
    c ? { ...c, current_hp: nextHp, hit_dice_current: nextHd } : null
  );

  // Sync to Dexie
  try {
    await compendiumDb.characterState.put({
      characterName: current.name,
      spellSlots: get(spellSlotsStore) as any,
      inventory: get(inventoryStore) as any,
      currency: get(currencyStore) as any,
      updatedAt: Date.now(),
    });
  } catch (e) {
    console.warn('[CharacterStore] Dexie short rest sync error:', e);
  }

  // Notify backend SQLite
  try {
    await apiFetch('/api/characters/action', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        character_id: current.id,
        pin: current.pin,
        action: {
          type: 'SHORT_REST',
          hp_recovered: hpRecovered,
          hit_dice_spent: hitDiceSpent,
        },
      }),
    });
  } catch (err) {
    console.warn('[CharacterStore] Short rest API error:', err);
  }
}

export async function executeLongRest(): Promise<void> {
  const current = get(characterStore);
  const token = get(tokenStore);
  if (!current) return;

  const restoredHd = Math.max(1, Math.floor(current.hit_dice_max / 2));
  const nextHd = Math.min(current.hit_dice_max, current.hit_dice_current + restoredHd);
  const nextResurrection = Math.max(0, current.resurrection_sickness_penalty - 1);

  // Reset spell slots and all resources
  spellSlotsStore.update((slots) => slots.map((s) => ({ ...s, used: 0 })));
  classResourcesStore.update((resources) => resources.map((r) => ({ ...r, used: 0 })));
  exhaustionStore.update((lvl) => Math.max(0, lvl - 1));

  characterStore.update((c) =>
    c
      ? {
          ...c,
          current_hp: c.max_hp,
          temp_hp: 0,
          hit_dice_current: nextHd,
          resurrection_sickness_penalty: nextResurrection,
        }
      : null
  );

  // Sync to Dexie
  try {
    await compendiumDb.characterState.put({
      characterName: current.name,
      spellSlots: get(spellSlotsStore) as any,
      inventory: get(inventoryStore) as any,
      currency: get(currencyStore) as any,
      updatedAt: Date.now(),
    });
  } catch (e) {
    console.warn('[CharacterStore] Dexie long rest sync error:', e);
  }

  // Notify backend SQLite
  try {
    await apiFetch('/api/characters/action', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        character_id: current.id,
        pin: current.pin,
        action: {
          type: 'LONG_REST',
        },
      }),
    });
  } catch (err) {
    console.warn('[CharacterStore] Long rest API error:', err);
  }
}

// WebSocket incoming event dispatchers
export function applyHpUpdateFromWs(characterId: string, currentHp: number, tempHp: number): void {
  const char = get(characterStore);
  if (char && char.id === characterId) {
    characterStore.update((c) => (c ? { ...c, current_hp: currentHp, temp_hp: tempHp } : null));
  }
}

export function applyBlackOrbToggleFromWs(characterId: string, isOrbSealed: boolean): void {
  const char = get(characterStore);
  if (char && char.id === characterId) {
    characterStore.update((c) => (c ? { ...c, is_orb_sealed: isOrbSealed } : null));
  }
}

// ═════════════════════════════════════════════════════════════════════════════
// 5E SRD DERIVED STATS ENGINE (Adapted from 5e-bits/5e-database)
// ═════════════════════════════════════════════════════════════════════════════

export interface Derived5eStats {
  spellSaveDc: number;
  spellAttackBonus: number;
  passivePerception: number;
}

/**
 * Computes official 5e SRD derived spellcasting and sensory values:
 * - Spell Save DC: 8 + proficiencyBonus + spellcastingAbilityMod
 * - Spell Attack Bonus: proficiencyBonus + spellcastingAbilityMod
 * - Passive Perception: 10 + perceptionSkillMod
 */
export function calculateDerived5eStats(
  proficiencyBonus: number,
  spellcastingAbilityMod: number,
  perceptionSkillMod: number
): Derived5eStats {
  return {
    spellSaveDc: 8 + proficiencyBonus + spellcastingAbilityMod,
    spellAttackBonus: proficiencyBonus + spellcastingAbilityMod,
    passivePerception: 10 + perceptionSkillMod,
  };
}
