// sessionStore.svelte.ts — Master session state coordinator for 5e VTT Workstation (Svelte 5 Runes)
// Coordinates Active Combat injection, Party Stash, and Table Rules Automation

import { createRuneStore } from '../lib/utils/runeStore.svelte';
import type { ActiveCombatant, SavedEncounter, Encounter } from '../types/combat';
import { sendWsEvent, dispatchLocalWhisper, type CombatTurnSync } from './websocketStore';
import { rulesEngine } from '../lib/stores/rulesEngine.svelte';
import {
  safeStorageGetItem,
  safeStorageRemoveItem,
  safeStorageSetItem,
} from '../lib/utils/safeStorage';

export interface PartyStashItem {
  id: string;
  name: string;
  category: string;
  quantity: number;
  weight: number;
  description: string;
  valueGp?: number;
  harvestedAtHour?: number;
  isPreserved?: boolean;
  isSpoiled?: boolean;
  appraisalPenaltyPercent?: number;
  essence?: string;
  creatureOrigin?: string;
}

export function calculateTriStatInitiative(scores: { dex: number; int: number; wis: number }): {
  bonus: number;
  bestStat: 'DEX' | 'INT' | 'WIS';
  label: string;
} {
  const dexMod = Math.floor(((scores.dex ?? 10) - 10) / 2);
  const intMod = Math.floor(((scores.int ?? 10) - 10) / 2);
  const wisMod = Math.floor(((scores.wis ?? 10) - 10) / 2);

  let bestStat: 'DEX' | 'INT' | 'WIS' = 'DEX';
  let bonus = dexMod;

  if (intMod > bonus) {
    bonus = intMod;
    bestStat = 'INT';
  }
  if (wisMod > bonus) {
    bonus = wisMod;
    bestStat = 'WIS';
  }

  const sign = bonus >= 0 ? `+${bonus}` : `${bonus}`;
  return {
    bonus,
    bestStat,
    label: `${sign} (${bestStat})`,
  };
}

export const EXHAUSTION_PENALTIES: Record<number, string> = {
  1: 'Disadvantage on ability checks',
  2: 'Speed halved',
  3: 'Disadvantage on attack rolls and saving throws',
  4: 'Hit point maximum halved',
  5: 'Speed reduced to 0',
  6: 'Death',
};

export function applyHpMutationWithExhaustionCheck(
  currentHp: number,
  delta: number,
  maxHp: number,
  currentExhaustion: number = 0
): { nextHp: number; nextExhaustion: number; exhaustionTriggered: boolean } {
  const nextHp = Math.max(0, Math.min(maxHp, currentHp + delta));
  let nextExhaustion = currentExhaustion;
  let exhaustionTriggered = false;

  if (currentHp > 0 && nextHp === 0) {
    nextExhaustion = Math.min(6, currentExhaustion + 1);
    exhaustionTriggered = true;
  }

  return { nextHp, nextExhaustion, exhaustionTriggered };
}

export function calculateEquipmentDurability(item: {
  current_rp?: number;
  max_rp?: number;
  currentRp?: number;
  maxRp?: number;
}): {
  isBroken: boolean;
  effectivePenalty: number;
  percent: number;
  statusLabel: string;
} {
  const current = Math.max(0, item.current_rp ?? item.currentRp ?? 0);
  const max = Math.max(1, item.max_rp ?? item.maxRp ?? 1);
  const percent = Math.min(100, (current / max) * 100);
  const isBroken = current <= 0;

  return {
    isBroken,
    effectivePenalty: isBroken ? -1 : 0,
    percent,
    statusLabel: isBroken ? 'Fractured (-1 Penalty)' : percent <= 30 ? 'Worn' : 'Pristine',
  };
}

export function calculatePartyEffectiveCr(members: Array<{ level?: number; isOrbSealed?: boolean; isNpc?: boolean }>): {
  totalLevels: number;
  activeCount: number;
  averageLevel: number;
  effectiveCr: string;
} {
  const active = members.filter(m => !m.isOrbSealed && !m.isNpc);
  if (active.length === 0) {
    return { totalLevels: 0, activeCount: 0, averageLevel: 0, effectiveCr: '0.0' };
  }
  const totalLevels = active.reduce((sum, m) => sum + (m.level || 1), 0);
  const averageLevel = totalLevels / active.length;
  return {
    totalLevels,
    activeCount: active.length,
    averageLevel: Math.round(averageLevel * 10) / 10,
    effectiveCr: averageLevel.toFixed(1),
  };
}

export const XP_THRESHOLDS_BY_LEVEL: Record<number, [number, number, number, number]> = {
  1: [25, 50, 75, 100],
  2: [50, 100, 150, 200],
  3: [75, 150, 225, 300],
  4: [125, 250, 375, 500],
  5: [250, 500, 750, 1100],
  6: [300, 600, 900, 1400],
  7: [350, 750, 1100, 1700],
  8: [450, 900, 1400, 2100],
  9: [550, 1100, 1600, 2400],
  10: [600, 1200, 1900, 2800],
  11: [800, 1600, 2400, 3600],
  12: [1000, 2000, 3000, 4500],
  13: [1100, 2200, 3400, 5100],
  14: [1250, 2500, 3800, 5700],
  15: [1400, 2800, 4300, 6400],
  16: [1600, 3200, 4800, 7200],
  17: [2000, 3900, 5900, 8800],
  18: [2100, 4200, 6300, 9500],
  19: [2400, 4900, 7300, 10900],
  20: [2800, 5700, 8500, 12700],
};

export const CR_TO_XP: Record<string, number> = {
  '0': 10, '0.125': 25, '0.25': 50, '0.5': 100,
  '1': 200, '2': 450, '3': 700, '4': 1100, '5': 1800,
  '6': 2300, '7': 2900, '8': 3900, '9': 5000, '10': 5900,
  '11': 7200, '12': 8400, '13': 10000, '14': 11500, '15': 13000,
  '16': 15000, '17': 18000, '18': 20000, '19': 22000, '20': 25000,
};

export type ThreatLevel = 'Trivial' | 'Easy' | 'Medium' | 'Hard' | 'Deadly';

export function calculateEncounterThreat(
  partyMembers: Array<{ level?: number; isOrbSealed?: boolean; isNpc?: boolean }>,
  combatants: Array<{ cr?: number; is_monster?: boolean; isMonster?: boolean }>
): {
  threatLevel: ThreatLevel;
  partyEffectiveCr: string;
  totalMonsterXp: number;
  thresholdDeadly: number;
} {
  const party = calculatePartyEffectiveCr(partyMembers);
  const activePCs = partyMembers.filter(m => !m.isOrbSealed && !m.isNpc);

  let easy = 0, med = 0, hard = 0, deadly = 0;
  for (const pc of activePCs) {
    const lvl = Math.min(20, Math.max(1, pc.level || 1));
    const thresholds = XP_THRESHOLDS_BY_LEVEL[lvl] || [25, 50, 75, 100];
    easy += thresholds[0];
    med += thresholds[1];
    hard += thresholds[2];
    deadly += thresholds[3];
  }

  const monsters = combatants.filter(c => c.is_monster || c.isMonster);
  let totalMonsterXp = 0;
  for (const m of monsters) {
    const crStr = String(m.cr ?? 1);
    totalMonsterXp += CR_TO_XP[crStr] ?? (Math.max(1, m.cr ?? 1) * 200);
  }

  let threatLevel: ThreatLevel = 'Trivial';
  if (totalMonsterXp >= deadly && deadly > 0) threatLevel = 'Deadly';
  else if (totalMonsterXp >= hard && hard > 0) threatLevel = 'Hard';
  else if (totalMonsterXp >= med && med > 0) threatLevel = 'Medium';
  else if (totalMonsterXp >= easy && easy > 0) threatLevel = 'Easy';

  return {
    threatLevel,
    partyEffectiveCr: party.effectiveCr,
    totalMonsterXp,
    thresholdDeadly: deadly,
  };
}

const STORAGE_STASH_KEY = 'vtt_party_stash';
const STORAGE_ENCOUNTERS_KEY = 'vtt_encounters';

function readSavedArray<T = any>(key: string): T[] | null {
  const raw = safeStorageGetItem(key);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : null;
  } catch (err) {
    console.warn(`[sessionStore] Corrupted array in storage key "${key}":`, err);
    return null;
  }
}

function readSavedEncounters(): Record<string, SavedEncounter> {
  const raw = safeStorageGetItem(STORAGE_ENCOUNTERS_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, SavedEncounter>;
  } catch (err) {
    console.warn('[sessionStore] Corrupted saved encounters payload:', err);
    return {};
  }
}

function loadInitialStash(): PartyStashItem[] {
  const saved = readSavedArray<PartyStashItem>(STORAGE_STASH_KEY);
  if (saved) return saved;
  return [
    {
      id: 'stash-1',
      name: 'Potion of Healing',
      category: 'Potion',
      quantity: 4,
      weight: 0.5,
      description: 'Regains 2d4 + 2 hit points when consumed.',
      valueGp: 50,
    },
    {
      id: 'stash-2',
      name: 'Hempen Rope (50 ft)',
      category: 'Gear',
      quantity: 2,
      weight: 10.0,
      description: 'Standard 50-foot adventuring rope with grappling hook.',
      valueGp: 1,
    },
    {
      id: 'stash-3',
      name: 'Scroll of Revivify',
      category: 'Scroll',
      quantity: 1,
      weight: 0.1,
      description: 'Touches a creature that has died within the last minute to return it to life with 1 HP.',
      valueGp: 300,
    }
  ];
}

export const partyStashStore = createRuneStore<PartyStashItem[]>(loadInitialStash());
export const collaborativeStashStore = partyStashStore;

partyStashStore.subscribe((items) => {
  if (typeof window !== 'undefined') {
    safeStorageSetItem(STORAGE_STASH_KEY, JSON.stringify(items));
  }
});

const inMemoryPlayerPacks = new Map<string, any[]>();

export class SessionStoreManager {
  getPartyStash(): PartyStashItem[] {
    return partyStashStore.current;
  }

  addItemToPartyStash(item: Partial<PartyStashItem> & { name: string }): PartyStashItem {
    const newItem: PartyStashItem = {
      id: `stash-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: item.name,
      category: item.category || 'Gear',
      quantity: item.quantity && item.quantity > 0 ? item.quantity : 1,
      weight: item.weight !== undefined ? item.weight : 1.0,
      description: item.description || '',
      valueGp: item.valueGp,
      harvestedAtHour: item.harvestedAtHour,
      isPreserved: item.isPreserved,
      isSpoiled: item.isSpoiled,
      appraisalPenaltyPercent: item.appraisalPenaltyPercent,
      essence: item.essence,
      creatureOrigin: item.creatureOrigin,
    };

    partyStashStore.update(curr => {
      const existingIdx = curr.findIndex(i => i.name.toLowerCase() === newItem.name.toLowerCase());
      if (existingIdx >= 0) {
        const copy = [...curr];
        copy[existingIdx] = { ...copy[existingIdx], quantity: copy[existingIdx].quantity + newItem.quantity };
        return copy;
      }
      return [newItem, ...curr];
    });

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('vtt:stash-updated', { detail: newItem }));
    }

    return newItem;
  }

  removePartyStashItem(id: string): void {
    partyStashStore.update(curr => curr.filter(i => i.id !== id));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('vtt:stash-updated', { detail: { id, deleted: true } }));
    }
  }

  addMonsterToCombat(creature: {
    name: string;
    hp?: number;
    ac?: number;
    cr?: number;
    description?: string;
    dex?: number;
    int?: number;
    wis?: number;
  }): ActiveCombatant {
    let encounters: Record<string, SavedEncounter> = readSavedEncounters();

    let targetEncId = Object.keys(encounters)[0];
    if (!targetEncId) {
      targetEncId = `enc-${Date.now()}`;
      const newEnc: Encounter = {
        id: targetEncId,
        name: 'Active Combat Encounter',
        round: 1,
        current_turn_index: 0,
        is_active: true,
      };
      encounters[targetEncId] = { encounter: newEnc, combatants: [] };
    }

    const tri = calculateTriStatInitiative({
      dex: creature.dex ?? 10,
      int: creature.int ?? 10,
      wis: creature.wis ?? 10,
    });
    const rolledInit = Math.floor(Math.random() * 20) + 1 + tri.bonus;
    const combatantId = `comb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const hpVal = creature.hp && creature.hp > 0 ? creature.hp : 15;
    const acVal = creature.ac && creature.ac > 0 ? creature.ac : 12;

    const newCombatant: ActiveCombatant = {
      id: combatantId,
      encounter_id: targetEncId,
      token_id: '',
      name: creature.name,
      initiative: rolledInit,
      hp_current: hpVal,
      hp_max: hpVal,
      temp_hp: 0,
      ac: acVal,
      is_monster: true,
      monster_compendium_id: null,
      multiattack_profile: null,
      conditions: [],
    };

    const prevCombatants = Array.isArray(encounters[targetEncId].combatants)
      ? encounters[targetEncId].combatants
      : [];
    encounters[targetEncId].combatants = [...prevCombatants, newCombatant];

    safeStorageSetItem(STORAGE_ENCOUNTERS_KEY, JSON.stringify(encounters));

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('vtt:add-to-encounter', { detail: newCombatant }));
      window.dispatchEvent(new CustomEvent('vtt:switch-tab', { detail: { tab: 'encounter' } }));
    }

    this.broadcastActiveCombat();

    return newCombatant;
  }

  broadcastActiveCombat(): void {
    const encounters = readSavedEncounters();
    const encIds = Object.keys(encounters);
    if (encIds.length === 0) return;

    const enc = encounters[encIds[0]];
    if (!enc || !Array.isArray(enc.combatants)) return;

    const sorted = [...enc.combatants].sort((a, b) => b.initiative - a.initiative);
    const currentIndex = enc.encounter.current_turn_index % Math.max(1, sorted.length);
    const onDeckIndex = (currentIndex + 1) % Math.max(1, sorted.length);

    const payload: CombatTurnSync = {
      encounter_id: enc.encounter.id,
      round: enc.encounter.round,
      current_turn_index: currentIndex,
      combatants: sorted.map((c, idx) => ({
        id: c.id,
        name: c.is_monster && c.conditions?.includes('Invisible') ? 'Unknown Threat' : c.name,
        initiative: c.initiative,
        is_active: idx === currentIndex,
        is_on_deck: idx === onDeckIndex,
        is_player: !c.is_monster,
        hp_percent: c.hp_max > 0 ? Math.round((c.hp_current / c.hp_max) * 100) : 0,
      })),
    };

    sendWsEvent({
      type: 'COMBAT_INITIATIVE_UPDATE',
      encounter_id: payload.encounter_id,
      round: payload.round,
      current_turn_index: payload.current_turn_index,
      combatants: payload.combatants,
    });

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('vtt:combat-turn-sync', { detail: payload }));
    }
  }

  nextCombatTurn(): void {
    const encounters = readSavedEncounters();
    const encIds = Object.keys(encounters);
    if (encIds.length === 0) return;
    const enc = encounters[encIds[0]];
    if (!enc || !Array.isArray(enc.combatants) || enc.combatants.length === 0) return;

    const sorted = [...enc.combatants].sort((a, b) => b.initiative - a.initiative);
    const prevIdx = enc.encounter.current_turn_index % sorted.length;
    const expiringCombatant = sorted[prevIdx];

    if (expiringCombatant && expiringCombatant.conditions) {
      expiringCombatant.conditions = expiringCombatant.conditions
        .map((c) => {
          const match = c.match(/\((\d+)\s*(?:rnd|round|turns?)?\)/i);
          if (match) {
            const count = parseInt(match[1], 10) - 1;
            if (count <= 0) return null;
            return c.replace(/\(\d+\s*(?:rnd|round|turns?)?\)/i, `(${count} rnd)`);
          }
          return c;
        })
        .filter(Boolean) as string[];

      const orig = enc.combatants.find((c) => c.id === expiringCombatant.id);
      if (orig) orig.conditions = expiringCombatant.conditions;
    }

    enc.encounter.current_turn_index++;
    if (enc.encounter.current_turn_index >= sorted.length) {
      enc.encounter.current_turn_index = 0;
      enc.encounter.round++;
    }

    safeStorageSetItem(STORAGE_ENCOUNTERS_KEY, JSON.stringify(encounters));

    this.broadcastActiveCombat();
  }

  prevCombatTurn(): void {
    const encounters = readSavedEncounters();
    const encIds = Object.keys(encounters);
    if (encIds.length === 0) return;
    const enc = encounters[encIds[0]];
    if (!enc || !Array.isArray(enc.combatants) || enc.combatants.length === 0) return;

    if (enc.encounter.current_turn_index > 0) {
      enc.encounter.current_turn_index--;
    } else {
      if (enc.encounter.round > 1) {
        enc.encounter.round--;
        enc.encounter.current_turn_index = Math.max(0, enc.combatants.length - 1);
      }
    }

    safeStorageSetItem(STORAGE_ENCOUNTERS_KEY, JSON.stringify(encounters));

    this.broadcastActiveCombat();
  }

  sendDmWhisper(targetPinOrId: string, message: string, _targetName?: string): void {
    const whisper = {
      id: `wh-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      target_character_id: targetPinOrId,
      target_pin: targetPinOrId,
      sender_name: 'Dungeon Master',
      message: message.trim(),
      timestamp: Date.now(),
    };

    sendWsEvent({
      type: 'DM_WHISPER',
      id: whisper.id,
      target_character_id: whisper.target_character_id,
      target_pin: whisper.target_pin,
      sender_name: whisper.sender_name,
      message: whisper.message,
      timestamp: whisper.timestamp,
    });

    dispatchLocalWhisper(whisper);
  }

  stowCharacterIntoBlackOrb(characterId: string, characterName: string, _pin?: string): {
    success: boolean;
    effectiveCr: string;
  } {
    const encounters = readSavedEncounters();
    if (Object.keys(encounters).length > 0) {
      for (const encId of Object.keys(encounters)) {
        if (Array.isArray(encounters[encId]?.combatants)) {
          encounters[encId].combatants = encounters[encId].combatants.filter(
            (c: any) => c.id !== characterId && c.name.toLowerCase() !== characterName.toLowerCase()
          );
        }
      }
      safeStorageSetItem(STORAGE_ENCOUNTERS_KEY, JSON.stringify(encounters));
    }

    const orbItemId = `item-black-orb-${characterId}`;
    this.addItemToPartyStash({
      id: orbItemId,
      name: `Black Orb of ${characterName}`,
      category: 'Wondrous Item',
      quantity: 1,
      weight: 1.0,
      description: `An indestructible, pitch-black sphere holding the temporal essence of ${characterName}. While inside, time is suspended and memory is veiled.`,
      valueGp: 0,
    });

    let effectiveCr = '0.0';
    const roster = readSavedArray('vtt_party_roster');
    if (roster) {
      const updated = roster.map((m: any) => m.id === characterId ? { ...m, isOrbSealed: true } : m);
      safeStorageSetItem('vtt_party_roster', JSON.stringify(updated));
      effectiveCr = calculatePartyEffectiveCr(updated).effectiveCr;
    }

    sendWsEvent({
      type: 'BLACK_ORB_TOGGLE',
      character_id: characterId,
      is_orb_sealed: true,
    });

    this.broadcastActiveCombat();

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('vtt:black-orb-toggle', {
        detail: { character_id: characterId, is_orb_sealed: true }
      }));
      window.dispatchEvent(new CustomEvent('vtt:roster-updated', {}));
    }

    return { success: true, effectiveCr };
  }

  releaseCharacterFromBlackOrb(characterId: string, _characterName: string, _pin?: string): {
    success: boolean;
    effectiveCr: string;
  } {
    const orbItemId = `item-black-orb-${characterId}`;
    this.removePartyStashItem(orbItemId);

    let effectiveCr = '0.0';
    const roster = readSavedArray('vtt_party_roster');
    if (roster) {
      const updated = roster.map((m: any) => m.id === characterId ? { ...m, isOrbSealed: false } : m);
      safeStorageSetItem('vtt_party_roster', JSON.stringify(updated));
      effectiveCr = calculatePartyEffectiveCr(updated).effectiveCr;
    }

    sendWsEvent({
      type: 'BLACK_ORB_TOGGLE',
      character_id: characterId,
      is_orb_sealed: false,
    });

    this.broadcastActiveCombat();

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('vtt:black-orb-toggle', {
        detail: { character_id: characterId, is_orb_sealed: false }
      }));
      window.dispatchEvent(new CustomEvent('vtt:roster-updated', {}));
    }

    return { success: true, effectiveCr };
  }

  verifyCompanionPin(enteredPin: string | number): {
    authenticated: boolean;
    character?: any;
    error?: string;
  } {
    const pin = String(enteredPin).trim();
    if (!pin || pin.length !== 4) {
      return { authenticated: false, error: 'Wrong PIN' };
    }
    const roster = readSavedArray('vtt_party_roster');
    if (roster) {
      const match = roster.find((c: any) => c && String(c.pin).trim() === pin);
      if (match) {
        const isStowed = Boolean(match.isOrbSealed || match.isStowed || match.inReserve);
        if (isStowed) {
          return {
            authenticated: false,
            error: 'Character is currently in reserve. Contact the DM to return to active play.'
          };
        }
        return { authenticated: true, character: match };
      }
    }
    return { authenticated: false, error: 'Wrong PIN' };
  }

  get collaborativeStash(): PartyStashItem[] {
    return this.getPartyStash();
  }

  addItemToCollaborativeStash(item: Partial<PartyStashItem> & { name: string }): PartyStashItem {
    return this.addItemToPartyStash(item);
  }

  getPlayerPack(playerId: string): any[] {
    if (inMemoryPlayerPacks.has(playerId)) {
      return inMemoryPlayerPacks.get(playerId)!;
    }
    const parsed = readSavedArray(`vtt_player_inventory_${playerId}`);
    if (parsed) {
      inMemoryPlayerPacks.set(playerId, parsed);
      return parsed;
    }
    return [];
  }

  clearPlayerPack(playerId?: string): void {
    if (playerId) {
      inMemoryPlayerPacks.delete(playerId);
      safeStorageRemoveItem(`vtt_player_inventory_${playerId}`);
    } else {
      inMemoryPlayerPacks.clear();
    }
  }

  addItemToPlayerPack(playerId: string, item: any): { success: boolean; item: any } {
    const currentPack = this.getPlayerPack(playerId);
    const normalizedItem = {
      id: item.id || `pack-item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: item.name,
      type: item.type || 'gear',
      category: item.category || 'Gear',
      rarity: item.rarity || 'Common',
      quantity: item.quantity && item.quantity > 0 ? item.quantity : 1,
      weight: item.weight !== undefined ? item.weight : item.weight_lbs !== undefined ? item.weight_lbs : 1.0,
      currentRp: item.currentRp !== undefined ? item.currentRp : item.current_rp !== undefined ? item.current_rp : (item.maxRp ?? 15),
      maxRp: item.maxRp !== undefined ? item.maxRp : item.max_rp !== undefined ? item.max_rp : 15,
      attackBonus: item.attackBonus,
      damageFormula: item.damageFormula,
      damageType: item.damageType,
      acBonus: item.acBonus,
      description: item.description || '',
      costGp: item.costGp !== undefined ? item.costGp : item.base_value_cp !== undefined ? Math.floor(item.base_value_cp / 100) : 0,
      isPerishable: Boolean(item.isPerishable || item.is_preserved === false),
      harvestTimestamp: item.harvestTimestamp !== undefined ? item.harvestTimestamp : item.harvest_timestamp !== undefined ? item.harvest_timestamp : null,
      essenceTag: item.essenceTag || item.essence || undefined,
    };

    const updatedPack = [normalizedItem, ...currentPack.filter(i => i.id !== normalizedItem.id)];
    inMemoryPlayerPacks.set(playerId, updatedPack);

    safeStorageSetItem(`vtt_player_inventory_${playerId}`, JSON.stringify(updatedPack));

    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent('vtt:inventory-updated', {
        detail: { characterId: playerId, item: normalizedItem }
      }));
    }

    return { success: true, item: normalizedItem };
  }

  executePeerTrade(
    senderId: string,
    receiverId: string,
    itemId: string,
    quantity: number = 1
  ): { success: boolean; error?: string; transferredItem?: any } {
    if (!senderId || !receiverId) {
      return { success: false, error: 'Sender ID and Receiver ID are required.' };
    }
    if (senderId === receiverId) {
      return { success: false, error: 'Cannot trade with yourself.' };
    }
    if (quantity <= 0) {
      return { success: false, error: 'Trade quantity must be at least 1.' };
    }

    const prevSenderPack = this.getPlayerPack(senderId).map((i: any) => ({ ...i }));
    const itemIndex = prevSenderPack.findIndex((i: any) => i.id === itemId);

    if (itemIndex === -1) {
      return { success: false, error: `Item "${itemId}" not found in sender's pack.` };
    }

    const sourceItem = prevSenderPack[itemIndex];
    const availableQty = sourceItem.quantity && sourceItem.quantity > 0 ? sourceItem.quantity : 1;

    if (availableQty < quantity) {
      return {
        success: false,
        error: `Insufficient quantity: sender has ${availableQty}, requested ${quantity}.`
      };
    }

    const transferredItem = {
      ...sourceItem,
      id: `trade-item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      quantity: quantity,
      currentRp: sourceItem.currentRp !== undefined ? sourceItem.currentRp : sourceItem.current_rp,
      maxRp: sourceItem.maxRp !== undefined ? sourceItem.maxRp : sourceItem.max_rp,
      harvestTimestamp: sourceItem.harvestTimestamp !== undefined ? sourceItem.harvestTimestamp : sourceItem.harvest_timestamp,
      isPerishable: sourceItem.isPerishable !== undefined ? sourceItem.isPerishable : sourceItem.is_preserved === false,
      essenceTag: sourceItem.essenceTag || sourceItem.essence,
      weight: sourceItem.weight !== undefined ? sourceItem.weight : sourceItem.weight_lbs,
    };

    const nextSenderPack = prevSenderPack.map((i: any) => ({ ...i }));
    if (availableQty > quantity) {
      nextSenderPack[itemIndex] = {
        ...sourceItem,
        quantity: availableQty - quantity,
      };
    } else {
      nextSenderPack.splice(itemIndex, 1);
    }

    const prevReceiverPack = this.getPlayerPack(receiverId).map((i: any) => ({ ...i }));
    const nextReceiverPack = [transferredItem, ...prevReceiverPack];

    if (typeof localStorage !== 'undefined') {
      const senderWrite = safeStorageSetItem(
        `vtt_player_inventory_${senderId}`,
        JSON.stringify(nextSenderPack)
      );
      if (!senderWrite.ok) {
        return { success: false, error: 'Storage persistence error during atomic trade commit.' };
      }
      const receiverWrite = safeStorageSetItem(
        `vtt_player_inventory_${receiverId}`,
        JSON.stringify(nextReceiverPack)
      );
      if (!receiverWrite.ok) {
        safeStorageSetItem(`vtt_player_inventory_${senderId}`, JSON.stringify(prevSenderPack));
        inMemoryPlayerPacks.set(senderId, prevSenderPack);
        inMemoryPlayerPacks.set(receiverId, prevReceiverPack);
        return { success: false, error: 'Storage persistence error during atomic trade commit.' };
      }
    }

    inMemoryPlayerPacks.set(senderId, nextSenderPack);
    inMemoryPlayerPacks.set(receiverId, nextReceiverPack);

    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent('vtt:inventory-updated', {
        detail: { characterId: senderId }
      }));
      window.dispatchEvent(new CustomEvent('vtt:inventory-updated', {
        detail: { characterId: receiverId, item: transferredItem }
      }));
      window.dispatchEvent(new CustomEvent('vtt:peer-trade-executed', {
        detail: {
          senderId,
          receiverId,
          itemId,
          quantity,
          transferredItem,
        }
      }));
    }

    return {
      success: true,
      transferredItem,
    };
  }

  lastReceivedEvent: any = null;
  private subscribers = new Set<(state: SessionStoreManager) => void>();

  sendWebSocketMessage(payload: any) {
    sendWsEvent(payload);
  }

  subscribe(fn: (state: SessionStoreManager) => void) {
    this.subscribers.add(fn);
    fn(this);
    return () => {
      this.subscribers.delete(fn);
    };
  }

  notifySubscribers() {
    for (const sub of this.subscribers) {
      try {
        sub(this);
      } catch (err) {
        console.error(err);
      }
    }
  }
}

export const sessionStore = new SessionStoreManager();

if (typeof window !== 'undefined') {
  window.addEventListener('vtt:battlemat-ws-event', ((e: CustomEvent) => {
    sessionStore.lastReceivedEvent = e.detail;
    sessionStore.notifySubscribers();
  }) as EventListener);
}
