import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRuneStore } from '../utils/runeStore.svelte';
import {
  activeCampaignRulesetStore,
  resetToAleamos,
  resetToDefault5e,
} from '../stores/campaignRulesetStore.svelte';
import { activeCanvasTool, canvasToolStore } from '../stores/canvasToolStore.svelte';
import {
  activePlayerHandoutStore,
  activeTradeOfferStore,
  tradeAuditLogsStore,
} from '../network/broadcastBridge.svelte';
import { characterStore } from '../../stores/characterStore.svelte';
import { partyStashStore, sessionStore } from '../../stores/sessionStore.svelte';
import { connectionStatusStore, latestDiceRollStore } from '../../stores/websocketStore.svelte';

describe('Roadmap Item 7: Svelte 5 Rune Store Migration & Hygiene', () => {
  beforeEach(() => {
    if (typeof localStorage !== 'undefined') {
      localStorage.clear();
    }
    resetToDefault5e();
    canvasToolStore.setTool('select');
    activePlayerHandoutStore.set(null);
    activeTradeOfferStore.set(null);
    characterStore.set(null);
    latestDiceRollStore.set(null);
    connectionStatusStore.set('disconnected');
  });

  it('1. createRuneStore notifies subscribers on .current/.set/.update and cleans up unsubscribe', () => {
    const countStore = createRuneStore(1);
    const seen: number[] = [];
    const unsub = countStore.subscribe((v) => seen.push(v));

    countStore.current = 2;
    countStore.set(5);
    countStore.update((n) => n + 3);
    unsub();
    countStore.set(99);

    expect(countStore.current).toBe(99);
    expect(seen).toEqual([1, 2, 5, 8]);
  });

  it('2. campaignRulesetStore defaults to pure 5e SRD baseline and updates via runes', () => {
    expect(activeCampaignRulesetStore.current.isHomebrewActive).toBe(false);
    expect(activeCampaignRulesetStore.current.features.enableCustomCurrencies).toBe(false);

    resetToAleamos();
    expect(activeCampaignRulesetStore.current.isHomebrewActive).toBe(true);
    resetToDefault5e();
    expect(activeCampaignRulesetStore.current.isHomebrewActive).toBe(false);
  });

  it('3. canvasToolStore and broadcastBridge synchronize .current and subscribers', () => {
    const tools: string[] = [];
    const unsub = canvasToolStore.subscribe((t) => tools.push(t));
    canvasToolStore.setTool('wall');
    unsub();

    expect(activeCanvasTool.current).toBe('wall');
    expect(tools).toEqual(['select', 'wall']);

    activePlayerHandoutStore.set({
      handout_id: 'h-1',
      title: 'Notice',
      content_markdown: 'Body',
      theme: 'classic',
      seal_type: 'none',
      timestamp: Date.now(),
    });
    expect(activePlayerHandoutStore.current?.title).toBe('Notice');
    expect(Array.isArray(tradeAuditLogsStore.current)).toBe(true);
  });

  it('4. characterStore, sessionStore, and websocketStore expose synchronized .current rune state', () => {
    const listener = vi.fn();
    const unsub = latestDiceRollStore.subscribe(listener);
    latestDiceRollStore.set({
      characterId: 'char-1',
      formula: '1d20+5',
      result: 18,
      isCritical: false,
    });
    unsub();

    expect(latestDiceRollStore.current?.result).toBe(18);
    expect(listener).toHaveBeenCalledTimes(2);
    expect(connectionStatusStore.current).toBe('disconnected');

    const added = sessionStore.addItemToPartyStash({ name: 'Pitons (10)', quantity: 1 });
    expect(partyStashStore.current.some((i) => i.id === added.id)).toBe(true);
    sessionStore.removePartyStashItem(added.id);
    expect(characterStore.current).toBeNull();
  });
});
