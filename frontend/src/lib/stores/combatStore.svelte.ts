// src/lib/stores/combatStore.svelte.ts
// Svelte 5 Rune-based Combat Turn Order, Initiative Deck, and LAN Sync Store

import { tokenStore } from '$lib/stores/tokenStore.svelte';

async function invoke<T = unknown>(cmd: string, args?: Record<string, unknown>): Promise<T | undefined> {
  if (typeof window !== 'undefined') {
    const win = window as any;
    const invokeFn = win.__TAURI__?.core?.invoke || win.__TAURI_INTERNALS__?.invoke;
    if (typeof invokeFn === 'function') {
      return invokeFn(cmd, args);
    }
  }
  return undefined;
}

export interface Combatant {
  tokenId: string;
  name: string;
  initiative: number;
  dexModifier: number;
  hp: number;
  maxHp: number;
  conditions: string[];
  isDefeated: boolean;
}

export interface ConcentrationPrompt {
  id: string;
  entityId: string;
  entityName: string;
  dc: number;
  damageTaken: number;
  conModifier: number;
  rollResult?: {
    d20: number;
    total: number;
    success: boolean;
  };
}

class CombatStore {
  isActive = $state(false);
  round = $state(1);
  turnIndex = $state(0);
  combatants = $state<Combatant[]>([]);
  activeConcentrationPrompt = $state<ConcentrationPrompt | null>(null);

  activeCombatant = $derived(
    this.combatants.length > 0 ? this.combatants[this.turnIndex] ?? null : null
  );

  onDeckCombatant = $derived.by(() => {
    if (this.combatants.length <= 1) return null;
    let nextIdx = (this.turnIndex + 1) % this.combatants.length;
    // Look ahead to find next non-defeated combatant
    for (let i = 0; i < this.combatants.length; i++) {
      const candidate = this.combatants[nextIdx];
      if (candidate && !candidate.isDefeated) {
        return candidate;
      }
      nextIdx = (nextIdx + 1) % this.combatants.length;
    }
    return null;
  });


  startCombat() {
    const participants: Combatant[] = tokenStore.tokens
      .filter((t) => !t.isGmOnly && (t.hp ?? 0) > 0)
      .map((t) => ({
        tokenId: t.id,
        name: t.name,
        initiative: Math.floor(Math.random() * 20) + 1,
        dexModifier: 0,
        hp: t.hp ?? 0,
        maxHp: t.maxHp ?? t.hp ?? 0,
        conditions: t.conditions ?? [],
        isDefeated: false
      }));

    this.sortCombatants(participants);
    this.combatants = participants;
    this.round = 1;
    this.turnIndex = 0;
    this.isActive = true;
    this.broadcastCombat();
  }

  igniteCombat(encounterTitle: string, combatantRoster: Combatant[]) {
    const sorted = combatantRoster.map((c) => {
      const maxHp = typeof c.maxHp === 'number' && Number.isFinite(c.maxHp) ? Math.max(0, c.maxHp) : 1;
      const hp = typeof c.hp === 'number' && Number.isFinite(c.hp) ? Math.max(0, Math.min(maxHp, c.hp)) : maxHp;
      return {
        ...c,
        initiative: typeof c.initiative === 'number' && Number.isFinite(c.initiative) ? c.initiative : 0,
        dexModifier: typeof c.dexModifier === 'number' && Number.isFinite(c.dexModifier) ? c.dexModifier : 0,
        hp,
        maxHp,
        conditions: Array.isArray(c.conditions) ? [...c.conditions] : [],
      };
    });
    this.sortCombatants(sorted);
    this.combatants = sorted;
    this.round = 1;
    this.turnIndex = 0;
    this.isActive = true;

    // Broadcast standard combat update
    this.broadcastCombat();

    // Broadcast explicitly structured COMBAT_STARTED packet over WebSocket
    try {
      invoke('broadcast_vtt_event', {
        event: 'COMBAT_STARTED',
        payload: {
          encounterTitle,
          round: 1,
          turnIndex: 0,
          combatants: sorted,
        },
      });
    } catch (e) {
      console.warn('COMBAT_STARTED broadcast failed:', e);
    }
  }

  nextTurn() {
    if (this.combatants.length === 0) return;

    const total = this.combatants.length;
    let next = this.turnIndex;
    for (let step = 0; step < total; step++) {
      next += 1;
      if (next >= total) {
        next = 0;
        this.round += 1;
      }
      if (!this.combatants[next]?.isDefeated) {
        break;
      }
    }

    this.turnIndex = Math.max(0, Math.min(total - 1, next));
    this.broadcastCombat();
  }

  previousTurn() {
    if (this.combatants.length === 0) return;

    let prev = this.turnIndex - 1;
    if (prev < 0) {
      if (this.round > 1) {
        this.round -= 1;
        prev = this.combatants.length - 1;
      } else {
        prev = 0;
      }
    }

    this.turnIndex = Math.max(0, Math.min(this.combatants.length - 1, prev));
    this.broadcastCombat();
  }

  setInitiative(tokenId: string, score: number) {
    if (!Number.isFinite(score)) return;
    const target = this.combatants.find((c) => c.tokenId === tokenId);
    if (target) {
      target.initiative = score;
      const current = this.combatants.slice();
      this.sortCombatants(current);
      this.combatants = current;
      this.turnIndex = Math.max(0, Math.min(this.combatants.length - 1, this.turnIndex));
      this.broadcastCombat();
    }
  }

  endCombat() {
    this.isActive = false;
    this.combatants = [];
    this.round = 1;
    this.turnIndex = 0;
    this.activeConcentrationPrompt = null;
    this.broadcastCombat();
  }

  triggerConcentrationCheck(entityId: string, entityName: string, damageTaken: number, conModifier: number = 0) {
    if (!Number.isFinite(damageTaken) || damageTaken <= 0) return;
    const safeConMod = Number.isFinite(conModifier) ? conModifier : 0;
    const dc = Math.max(10, Math.floor(damageTaken / 2));
    this.activeConcentrationPrompt = {
      id: `conc-${Date.now()}`,
      entityId,
      entityName,
      dc,
      damageTaken,
      conModifier: safeConMod,
    };
  }

  rollConcentrationSave(conModifier?: number): { d20: number; total: number; success: boolean } | null {
    if (!this.activeConcentrationPrompt) return null;
    const rawMod = conModifier !== undefined ? conModifier : this.activeConcentrationPrompt.conModifier;
    const mod = Number.isFinite(rawMod) ? rawMod : 0;
    const d20 = Math.floor(Math.random() * 20) + 1;
    const total = d20 + mod;
    const success = total >= this.activeConcentrationPrompt.dc;
    const result = { d20, total, success };
    this.activeConcentrationPrompt.rollResult = result;
    return result;
  }

  dropConcentration(entityId?: string) {
    const id = entityId || this.activeConcentrationPrompt?.entityId;
    if (!id) return;

    // Remove from combatant conditions
    const combatant = this.combatants.find((c) => c.tokenId === id);
    if (combatant) {
      combatant.conditions = combatant.conditions.filter(
        (c) => c.toLowerCase() !== 'concentrating'
      );
    }

    // Remove from tokenStore conditions reactively (syncs to canvasStore)
    const token = tokenStore.tokens.find((t) => t.id === id);
    if (token) {
      tokenStore.updateToken(id, {
        conditions: (token.conditions ?? []).filter(
          (c) => c.toLowerCase() !== 'concentrating'
        ),
      });
    }

    // Clear prompt if matching
    if (this.activeConcentrationPrompt?.entityId === id) {
      this.activeConcentrationPrompt = null;
    }

    this.broadcastCombat();
  }

  dismissConcentrationPrompt() {
    this.activeConcentrationPrompt = null;
  }

  applyDamage(tokenId: string, damage: number, conModifier: number = 0) {
    if (!Number.isFinite(damage)) return;
    const safeConMod = Number.isFinite(conModifier) ? conModifier : 0;
    const combatant = this.combatants.find((c) => c.tokenId === tokenId);
    const actualDamage = Math.max(0, damage);
    if (combatant) {
      combatant.hp = Math.max(0, combatant.hp - actualDamage);
      if (combatant.hp <= 0) combatant.isDefeated = true;
      if (
        actualDamage > 0 &&
        combatant.conditions.some((c) => c.toLowerCase() === 'concentrating')
      ) {
        this.triggerConcentrationCheck(combatant.tokenId, combatant.name, actualDamage, safeConMod);
      }
    }

    // Also sync to tokenStore
    tokenStore.updateHp(tokenId, -actualDamage);
    const token = tokenStore.tokens.find((t) => t.id === tokenId);
    if (
      !combatant &&
      token &&
      actualDamage > 0 &&
      (token.conditions ?? []).some((c) => c.toLowerCase() === 'concentrating')
    ) {
      this.triggerConcentrationCheck(token.id, token.name, actualDamage, safeConMod);
    }

    this.broadcastCombat();
  }


  private sortCombatants(list: Combatant[]) {
    list.sort((a, b) => {
      if (b.initiative !== a.initiative) return b.initiative - a.initiative;
      if (b.dexModifier !== a.dexModifier) return b.dexModifier - a.dexModifier;
      return a.name.localeCompare(b.name);
    });
  }

  private async broadcastCombat() {
    try {
      await invoke('broadcast_vtt_event', {
        event: 'combat:update',
        payload: {
          isActive: this.isActive,
          round: this.round,
          turnIndex: this.turnIndex,
          activeCombatantId: this.activeCombatant?.tokenId ?? null,
          combatants: this.combatants
        }
      });
    } catch (err) {
      console.warn('LAN combat broadcast unavailable:', err);
    }
  }
}

export const combatStore = new CombatStore();
