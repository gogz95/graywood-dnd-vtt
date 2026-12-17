import { beforeEach, describe, expect, it, vi } from 'vitest';
import { escapeHtml, sanitizeRenderedHtml, sanitizeUrl } from '../utils/htmlSanitizer';
import { renderMarkdown } from '../utils/markdownRenderer';
import {
  addPartyStashItem,
  adjustPartyGoldGp,
  getPartyGoldGp,
  getPartyStashItems,
  isCustomLoreEnabled,
  setCustomLoreEnabled,
  setPartyGoldGp,
} from '../utils/srdBaseline';
import { currencyStore, characterStore, inventoryStore } from '../../stores/characterStore';
import { questEngine, STARTER_CAMPAIGN_QUESTS } from './questEngine';
import { computeGridCalibration } from './gridCalibration';

const memStorage = new Map<string, string>();
if (typeof globalThis.localStorage === 'undefined') {
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => memStorage.get(k) ?? null,
    setItem: (k: string, v: string) => {
      memStorage.set(k, String(v));
    },
    removeItem: (k: string) => {
      memStorage.delete(k);
    },
    clear: () => {
      memStorage.clear();
    },
  });
}

describe('Roadmap Item 6: Modals, Core/Lore Decoupling & Sanitization', () => {
  beforeEach(() => {
    memStorage.clear();
    localStorage.clear();
    characterStore.set(null);
    inventoryStore.set([]);
    questEngine.resetToPresets();
  });

  it('1. XSS & URL sanitizer neutralizes script/onerror/javascript URLs while keeping valid GFM', () => {
    expect(sanitizeUrl('/assets/maps/crypt.webp')).toBe('/assets/maps/crypt.webp');
    expect(sanitizeUrl('https://example.com/art.png')).toBe('https://example.com/art.png');
    expect(sanitizeUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeUrl('  JaVaScRiPt:alert(1)')).toBeNull();
    expect(sanitizeUrl('data:text/html,<script>alert(1)</script>')).toBeNull();

    const unsafeHtml =
      '<p>Hello</p><script>window.pwn=1</script><img src="x" onerror="alert(1)"><a href="javascript:alert(2)">Bad</a>';
    const cleaned = sanitizeRenderedHtml(unsafeHtml);
    expect(cleaned).not.toContain('<script');
    expect(cleaned).not.toContain('onerror');
    expect(cleaned).not.toContain('javascript:');
    expect(cleaned).toContain('<p>Hello</p>');

    const mdInput = `# Title\n**Bold** [Safe](https://example.com) [Unsafe](javascript:alert(1))\n<img src=x onerror=alert(1)>`;
    const rendered = renderMarkdown(mdInput, { isDm: false });
    expect(rendered).toContain('<strong');
    expect(rendered).toContain('href="https://example.com/"');
    expect(rendered).not.toContain('javascript:');
    expect(rendered).not.toContain('<img');
    expect(rendered).not.toContain('Unsafe)');
    expect(rendered).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('2. Core currencyStore & SRD baseline decouple custom lore/currencies by default', () => {
    const curr = currencyStore.current;
    expect(curr.concord_sovereigns).toBe(0);
    expect(curr.ay_modlahd_sun_disks).toBe(0);
    expect(curr.rucean_rings).toBe(0);
    expect(curr.trade_bars).toBe(0);

    expect(isCustomLoreEnabled()).toBe(false);
    setCustomLoreEnabled(true);
    expect(isCustomLoreEnabled()).toBe(true);

    setPartyGoldGp(250);
    expect(getPartyGoldGp()).toBe(250);
    expect(adjustPartyGoldGp(-300)).toBe(0);
    expect(adjustPartyGoldGp(75)).toBe(75);
    addPartyStashItem('Potion of Healing', 50);
    expect(getPartyStashItems()[0].name).toBe('Potion of Healing');
  });

  it('3. QuestEngine awards GP/items once per completion & resets starter quests cleanly without mutating presets', () => {
    const startersText = JSON.stringify(STARTER_CAMPAIGN_QUESTS);
    expect(startersText).not.toContain('Aleamos');

    setPartyGoldGp(100);
    const ev1 = questEngine.updateQuestStatus('q-intro-arrival', 'completed');
    expect(ev1?.rewardsAwarded?.gp).toBe(25);
    expect(getPartyGoldGp()).toBe(125);

    // Completing apothecary quest awards 30 GP + Potion of Healing into party stash
    const ev2 = questEngine.updateQuestStatus('q-side-herbs', 'completed');
    expect(ev2?.rewardsAwarded?.gp).toBe(30);
    expect(getPartyGoldGp()).toBe(155);
    expect(getPartyStashItems().some((s) => s.name === 'Potion of Healing')).toBe(true);

    // Cycling back to active and re-completing must NOT double-award rewards
    questEngine.updateQuestStatus('q-intro-arrival', 'active');
    const evRepeat = questEngine.updateQuestStatus('q-intro-arrival', 'completed');
    expect(evRepeat?.rewardsAwarded).toBeUndefined();
    expect(getPartyGoldGp()).toBe(155);

    // resetToPresets restores starter active/locked state without mutated STARTER_CAMPAIGN_QUESTS
    questEngine.resetToPresets();
    expect(questEngine.getNode('q-intro-arrival')?.status).toBe('active');
    expect(questEngine.getNode('q-forest-investigation')?.status).toBe('locked');
    expect(STARTER_CAMPAIGN_QUESTS['q-intro-arrival'].status).toBe('active');
  });

  it('4. Grid calibration calculates exact cell size & offsets from interactive picked points', () => {
    const cfg = computeGridCalibration({
      p1: { x: 40, y: 25 },
      p2: { x: 280, y: 265 },
      gridUnitsWide: 4,
      gridUnitsHigh: 4,
    });
    expect(cfg.pixelsPerSquare).toBe(60);
    expect(cfg.offsetX).toBe(40);
    expect(cfg.offsetY).toBe(25);
  });
});
