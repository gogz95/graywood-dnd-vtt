// frontend/src/plugins/combat-automation/services/concentrationAndRest.svelte.ts
// Concentration Watchdog & 5e Rest Automation Engine with Svelte 5 Runes

import type { CoreActor } from '$lib/types/coreModels';
import type { PluginContext } from '$lib/types/plugin';
import { canvasStore } from '$lib/stores/canvasStore';
import {
  characterStore,
  classResourcesStore,
  exhaustionStore,
  spellSlotsStore,
} from '$lib/stores/characterStore';

export interface ConcentrationPrompt {
  id: string;
  actorId: string;
  actorName: string;
  damageTaken: number;
  dc: number;
  spellName?: string;
}

export interface ConcentrationRollOutcome {
  d20: number;
  modifier: number;
  total: number;
  dc: number;
  success: boolean;
}

export class ConcentrationAndRestEngine {
  pendingPrompts = $state<ConcentrationPrompt[]>([]);

  computeConcentrationDc(damage: number): number {
    return Math.max(10, Math.floor(damage / 2));
  }

  collectPartyActors(): CoreActor[] {
    const actors: CoreActor[] = canvasStore.tokens
      .filter((t) => t.isPlayer)
      .map((t) => {
        const meta = (t.meta ?? {}) as Record<string, unknown>;
        const conScore = typeof meta.con === 'number' ? meta.con : 12;
        const conMod = Math.floor((conScore - 10) / 2);
        return {
          id: t.id,
          name: t.name,
          type: 'character',
          vitals: {
            hpCurrent: t.hp,
            hpMax: t.maxHp,
            hpTemp: t.tempHp ?? 0,
            ac: t.ac ?? 10,
            speedFt: 30,
            initiativeMod: 0,
            conditions: [...t.conditions],
          },
          sheetData: {
            level: typeof meta.level === 'number' ? meta.level : 1,
            hitDieSize: typeof meta.hitDieSize === 'number' ? meta.hitDieSize : 8,
            hitDiceCurrent: typeof meta.hitDiceCurrent === 'number' ? meta.hitDiceCurrent : 1,
            abilityModifiers: { con: conMod },
          },
        };
      });

    const activeChar = characterStore.current;
    if (activeChar && !actors.some((a) => a.id === activeChar.id || a.name === activeChar.name)) {
      actors.push({
        id: activeChar.id,
        name: activeChar.name,
        type: 'character',
        vitals: {
          hpCurrent: activeChar.current_hp,
          hpMax: activeChar.max_hp,
          hpTemp: activeChar.temp_hp,
          ac: activeChar.base_ac,
          speedFt: activeChar.speed,
          initiativeMod: 0,
          conditions: [],
        },
        sheetData: {
          level: activeChar.hit_dice_max || 1,
          hitDieSize: 8,
          hitDiceCurrent: activeChar.hit_dice_current,
          abilityModifiers: { con: 1 },
        },
      });
    }

    return actors;
  }

  handleDamageEvent(
    payload: {
      actorId?: string;
      actorName?: string;
      damage?: number;
      amount?: number;
      conditions?: string[];
      spellName?: string;
    },
    context: PluginContext
  ): void {
    const actorId = payload.actorId || 'unknown';
    const actorName = payload.actorName || 'Combatant';
    const damage = payload.damage ?? payload.amount ?? 0;
    const conditions = Array.isArray(payload.conditions) ? payload.conditions : [];

    const isConcentrating = conditions.some((c) =>
      c.toLowerCase().includes('concentrat')
    );

    if (isConcentrating && damage > 0) {
      const dc = this.computeConcentrationDc(damage);
      const prompt: ConcentrationPrompt = {
        id: `con_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        actorId,
        actorName,
        damageTaken: damage,
        dc,
        spellName: payload.spellName || 'Active Spell'
      };

      this.pendingPrompts.push(prompt);

      context.emit('NOTIFICATION', {
        type: 'warning',
        title: 'Concentration Check Required',
        message: `${actorName} took ${damage} damage! DC ${dc} Constitution save required.`
      });
    }
  }

  rollConcentrationSave(
    promptId: string,
    context: PluginContext,
    options?: { conModifier?: number; forcedD20?: number }
  ): ConcentrationRollOutcome | null {
    const prompt = this.pendingPrompts.find((p) => p.id === promptId);
    if (!prompt) return null;

    const matchingToken = canvasStore.tokens.find(
      (t) => t.id === prompt.actorId || t.name === prompt.actorName
    );
    const meta = (matchingToken?.meta ?? {}) as Record<string, unknown>;
    const inferredMod =
      typeof meta.conSave === 'number'
        ? meta.conSave
        : typeof meta.con === 'number'
          ? Math.floor((meta.con - 10) / 2)
          : 0;
    const modifier = options?.conModifier ?? inferredMod;
    const d20 =
      typeof options?.forcedD20 === 'number'
        ? Math.max(1, Math.min(20, Math.floor(options.forcedD20)))
        : Math.floor(Math.random() * 20) + 1;
    const total = d20 + modifier;
    const success = total >= prompt.dc;

    const formula = modifier >= 0 ? `1d20+${modifier}` : `1d20${modifier}`;
    context.rollDice(formula, `${prompt.actorName} CON Save vs DC ${prompt.dc} (${total})`);

    this.resolvePrompt(promptId, success, context);
    if (!success && matchingToken) {
      const cleanedConditions = matchingToken.conditions.filter(
        (c) => !c.toLowerCase().includes('concentrat')
      );
      if (cleanedConditions.length !== matchingToken.conditions.length) {
        canvasStore.updateToken(matchingToken.id, { conditions: cleanedConditions });
      }
    }

    return { d20, modifier, total, dc: prompt.dc, success };
  }

  resolvePrompt(promptId: string, success: boolean, context: PluginContext): void {
    const idx = this.pendingPrompts.findIndex((p) => p.id === promptId);
    if (idx !== -1) {
      const prompt = this.pendingPrompts[idx];
      this.pendingPrompts.splice(idx, 1);

      if (success) {
        context.emit('NOTIFICATION', {
          type: 'success',
          title: 'Concentration Maintained',
          message: `${prompt.actorName} maintained concentration (DC ${prompt.dc}).`
        });
      } else {
        context.emit('NOTIFICATION', {
          type: 'error',
          title: 'Concentration Broken',
          message: `${prompt.actorName} dropped concentration on ${prompt.spellName || 'spell'}.`
        });
        context.emit('CONCENTRATION_LOST', {
          actorId: prompt.actorId,
          actorName: prompt.actorName
        }, true);
      }
    }
  }

  executeRest(type: 'short' | 'long', actors: CoreActor[], context: PluginContext): void {
    const resolvedActors = actors.length > 0 ? actors : this.collectPartyActors();

    if (type === 'long') {
      for (const actor of resolvedActors) {
        actor.vitals.hpCurrent = actor.vitals.hpMax;
        actor.vitals.hpTemp = 0;

        if (actor.sheetData) {
          const maxLevel = (actor.sheetData.level as number) || 1;
          const currentHd = (actor.sheetData.hitDiceCurrent as number) ?? maxLevel;
          const recoverHd = Math.max(1, Math.floor(maxLevel / 2));
          actor.sheetData.hitDiceCurrent = Math.min(maxLevel, currentHd + recoverHd);

          if (Array.isArray(actor.sheetData.spellSlots)) {
            for (const slot of actor.sheetData.spellSlots) {
              if (slot && typeof slot === 'object') {
                slot.used = 0;
              }
            }
          }
        }

        const token = canvasStore.tokens.find((t) => t.id === actor.id || (t.isPlayer && t.name === actor.name));
        if (token && (token.hp !== token.maxHp || (token.tempHp ?? 0) !== 0)) {
          canvasStore.updateToken(token.id, { hp: token.maxHp, tempHp: 0 });
        }
      }

      spellSlotsStore.update((slots) => slots.map((s) => ({ ...s, used: 0 })));
      classResourcesStore.update((res) => res.map((r) => ({ ...r, used: 0 })));
      exhaustionStore.update((lvl) => Math.max(0, lvl - 1));
      characterStore.update((ch) => {
        if (!ch) return ch;
        const recoverHd = Math.max(1, Math.floor((ch.hit_dice_max || 1) / 2));
        return {
          ...ch,
          current_hp: ch.max_hp,
          temp_hp: 0,
          hit_dice_current: Math.min(ch.hit_dice_max, ch.hit_dice_current + recoverHd),
        };
      });

      context.emit('TIME_ADVANCED', { hours: 8 }, true);
      context.emit('NOTIFICATION', {
        type: 'success',
        title: 'Long Rest Finished (8 Hours)',
        message: `Restored ${resolvedActors.length} party member(s) HP, spell slots, class features, and Hit Dice.`
      });
      context.emit('REST_COMPLETED', { type: 'long', hours: 8, partyCount: resolvedActors.length }, true);
    } else {
      // Short Rest (1 Hour)
      for (const actor of resolvedActors) {
        const conMod = (actor.sheetData?.abilityModifiers as any)?.con ?? 1;
        const hitDieSize = (actor.sheetData?.hitDieSize as number) || 8;
        const currentHd = (actor.sheetData?.hitDiceCurrent as number) ?? 1;

        if (currentHd > 0 && actor.vitals.hpCurrent < actor.vitals.hpMax) {
          const avgHeal = Math.max(1, Math.floor(hitDieSize / 2) + 1 + conMod);
          const nextHp = Math.min(actor.vitals.hpMax, actor.vitals.hpCurrent + avgHeal);
          actor.vitals.hpCurrent = nextHp;
          if (actor.sheetData) {
            actor.sheetData.hitDiceCurrent = currentHd - 1;
          }
          const token = canvasStore.tokens.find((t) => t.id === actor.id || (t.isPlayer && t.name === actor.name));
          if (token) {
            canvasStore.updateToken(token.id, {
              hp: nextHp,
              meta: { ...(token.meta ?? {}), hitDiceCurrent: currentHd - 1 },
            });
          }
        }
      }

      classResourcesStore.update((res) =>
        res.map((r) => (r.resetOn === 'short' ? { ...r, used: 0 } : r))
      );
      characterStore.update((ch) => {
        if (!ch || ch.hit_dice_current <= 0 || ch.current_hp >= ch.max_hp) return ch;
        const avgHeal = 6;
        return {
          ...ch,
          current_hp: Math.min(ch.max_hp, ch.current_hp + avgHeal),
          hit_dice_current: ch.hit_dice_current - 1,
        };
      });

      context.emit('TIME_ADVANCED', { hours: 1 }, true);
      context.emit('NOTIFICATION', {
        type: 'success',
        title: 'Short Rest Finished (1 Hour)',
        message: `Party (${resolvedActors.length}) rested for 1 hour, spent Hit Dice, and refreshed short-rest features.`
      });
      context.emit('REST_COMPLETED', { type: 'short', hours: 1, partyCount: resolvedActors.length }, true);
    }
  }
}

export const concentrationAndRestEngine = new ConcentrationAndRestEngine();

export function computeConcentrationDc(damage: number): number {
  return concentrationAndRestEngine.computeConcentrationDc(damage);
}

export function handleDamageEvent(
  payload: {
    actorId?: string;
    actorName?: string;
    damage?: number;
    amount?: number;
    conditions?: string[];
  },
  context: PluginContext
): void {
  concentrationAndRestEngine.handleDamageEvent(payload, context);
}

export function executeRest(
  type: 'short' | 'long',
  actors: CoreActor[],
  context: PluginContext
): void {
  concentrationAndRestEngine.executeRest(type, actors, context);
}
