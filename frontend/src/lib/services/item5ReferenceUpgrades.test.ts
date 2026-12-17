import { beforeEach, describe, expect, it, vi } from 'vitest';
import { compendiumDb } from '../db/compendiumDb';
import {
  seedSrdCompendiumIfEmpty,
  parseSrdMarkdownTables,
} from './srdSeedService';
import { UndoRedoRingBuffer } from '../utils/undoRedoRingBuffer';
import { historyStore } from '../stores/historyStore.svelte';
import { canvasStore } from '../../stores/canvasStore.svelte';
import { createQrMatrix, generateQrCodeSvg } from '../utils/qrcode';
import {
  detectMagicFileType,
  validateUploadFileMagic,
} from '../utils/fileTypeMagic';
import {
  concentrationAndRestEngine,
  executeRest,
} from '../../plugins/combat-automation/services/concentrationAndRest.svelte';
import {
  sanitizeCopilotPrompt,
  validateLlmEndpointUrl,
} from '../utils/llmGuardrails';
import {
  classResourcesStore,
  spellSlotsStore,
} from '../stores/characterStore';

function makeMockPluginContext() {
  return {
    pluginId: 'test-plugin',
    activeSceneId: () => 'scene-1',
    activeTurnActorId: () => 'tok-hero',
    on: () => () => {},
    emit: vi.fn(),
    rollDice: vi.fn(),
    addLog: vi.fn(),
    getAddonState: () => undefined,
    setAddonState: () => {},
  } as any;
}

describe('Roadmap Item 5: Reference-Backed Upgrades', () => {
  beforeEach(async () => {
    await compendiumDb.monsters.clear();
    await compendiumDb.spells.clear();
    await compendiumDb.items.clear();
    await compendiumDb.rules.clear();
    historyStore.clear();
    canvasStore.setTokens([]);
    canvasStore.clearWalls();
    canvasStore.clearFog();
  });

  it('1. Expands SRD 5.1 seed counts cleanly and preserves USER_IMPORT records', async () => {
    await compendiumDb.monsters.put({
      id: 'user-boss-1',
      name: 'Custom Dread Knight',
      cr: 8,
      size: 'Medium',
      type: 'undead',
      alignment: 'lawful evil',
      ac: 19,
      hp: 120,
      speed: '30 ft.',
      str: 20,
      dex: 12,
      con: 18,
      int: 12,
      wis: 14,
      cha: 16,
      actions: [{ name: 'Greatsword', description: '2d6+5 slashing' }],
      sourceBook: 'Custom',
      packageId: 'user-import',
      origin: 'USER_IMPORT',
    });

    const result = await seedSrdCompendiumIfEmpty(false);
    expect(result.seeded).toBe(true);
    expect(result.monstersCount).toBeGreaterThanOrEqual(60);
    expect(result.spellsCount).toBeGreaterThanOrEqual(60);
    expect(result.itemsCount).toBeGreaterThanOrEqual(55);
    expect(await compendiumDb.monsters.get('user-boss-1')).toBeTruthy();

    const mdParsed = parseSrdMarkdownTables(`
## Simple Melee Weapons
| Name | Cost | Damage | Weight | Properties |
| --- | --- | --- | --- | --- |
| Warhammer | 15 gp | 1d8 bludgeoning | 2 lb. | Versatile (1d10) |
`);
    expect(mdParsed.rules.length).toBe(1);
    expect(mdParsed.items.length).toBe(1);
    expect(mdParsed.items[0].name).toBe('Warhammer');
  });

  it('2. UndoRedoRingBuffer bounds capacity and restores Battlemat token/wall/fog edits', () => {
    const ring = new UndoRedoRingBuffer<number>(3);
    ring.push(1);
    ring.push(2);
    ring.push(3);
    ring.push(4);
    expect(ring.toUndoArray()).toEqual([4, 3, 2]);
    expect(ring.undo()).toBe(4);
    expect(ring.redo()).toBe(4);

    canvasStore.addToken({
      id: 'tok-hero-1',
      name: 'Lyra',
      x: 2,
      y: 3,
      color: '#22c55e',
      isPlayer: true,
      hp: 24,
      maxHp: 24,
      isVisible: true,
      conditions: [],
      isOrbSealed: false,
      sizeInCells: 1,
      sightRadiusFeet: 30,
    });
    canvasStore.addWallSegment({ id: 'w-1', x1: 0, y1: 0, x2: 120, y2: 0 });
    canvasStore.carveFog(['2,3', '3,3']);

    expect(historyStore.canUndo).toBe(true);
    expect(canvasStore.fogExplored).toEqual(['2,3', '3,3']);

    expect(historyStore.undo()).toBe(true);
    expect(canvasStore.fogExplored).toEqual([]);
    expect(canvasStore.walls.length).toBe(1);

    expect(historyStore.undo()).toBe(true);
    expect(canvasStore.walls.length).toBe(0);

    expect(historyStore.undo()).toBe(true);
    expect(canvasStore.tokens.length).toBe(0);

    expect(historyStore.redo()).toBe(true);
    expect(canvasStore.tokens.length).toBe(1);
    expect(historyStore.redo()).toBe(true);
    expect(canvasStore.walls.length).toBe(1);
    expect(historyStore.redo()).toBe(true);
    expect(canvasStore.fogExplored).toEqual(['2,3', '3,3']);
  });

  it('3. Generates ISO 18004 QR matrix (finder, dark module, quiet zone)', () => {
    const url = 'http://192.168.1.42:4242/mobile?pin=8472';
    const matrix = createQrMatrix(url);
    const n = matrix.length;
    expect(n).toBeGreaterThanOrEqual(29);
    expect((n - 17) % 4).toBe(0);
    const version = (n - 17) / 4;

    // 7x7 Top-Left finder outer ring & center 3x3
    expect(matrix[0][0]).toBe(true);
    expect(matrix[0][6]).toBe(true);
    expect(matrix[6][0]).toBe(true);
    expect(matrix[3][3]).toBe(true);
    expect(matrix[1][1]).toBe(false);

    // Mandatory ISO dark module at (4*version + 9, 8)
    expect(matrix[4 * version + 9][8]).toBe(true);

    const svg = generateQrCodeSvg(url, 220);
    expect(svg).toContain(`data-qr-version="${version}"`);
    expect(svg).toContain(`data-qr-modules="${n}"`);
  });

  it('4. Rejects spoofed/corrupt uploads via magic-byte sniffing', async () => {
    const validPng = new Blob(
      [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 1])],
      { type: 'image/png' }
    );
    const detected = await validateUploadFileMagic(validPng, 'maps');
    expect(detected.ext).toBe('png');

    const spoofHtml = new Blob([new TextEncoder().encode('<html><script>alert(1)</script></html>')], {
      type: 'image/png',
    });
    await expect(validateUploadFileMagic(spoofHtml, 'maps')).rejects.toThrow(
      /unrecognized or unsupported/i
    );

    const wrongCat = await validateUploadFileMagic(validPng, 'audio').catch((e) => e);
    expect(wrongCat).toBeInstanceOf(Error);
    expect(String((wrongCat as Error).message)).toMatch(/invalid for category/i);

    expect(detectMagicFileType(new Uint8Array([0x4d, 0x5a, 0x90, 0x00]))).toBeNull();
  });

  it('5. combat-automation restores live player tokens on Long Rest & resolves real CON saves', () => {
    const ctx = makeMockPluginContext();
    canvasStore.setTokens([
      {
        id: 'pc-aria',
        name: 'Aria',
        x: 1,
        y: 1,
        color: '#22c55e',
        isPlayer: true,
        hp: 9,
        maxHp: 30,
        tempHp: 4,
        isVisible: true,
        conditions: ['Concentrating'],
        isOrbSealed: false,
        sizeInCells: 1,
        sightRadiusFeet: 30,
        meta: { con: 14 },
      },
    ]);
    spellSlotsStore.set([{ level: 1, total: 4, used: 3 }]);
    classResourcesStore.set([{ id: 'r-1', name: 'Channel', total: 2, used: 2, resetOn: 'short' }]);

    concentrationAndRestEngine.handleDamageEvent(
      { actorId: 'pc-aria', actorName: 'Aria', damage: 28, conditions: ['Concentrating'], spellName: 'Bless' },
      ctx
    );
    expect(concentrationAndRestEngine.pendingPrompts.length).toBe(1);
    expect(concentrationAndRestEngine.pendingPrompts[0].dc).toBe(14);

    // Deterministic failure: d20=8 + CON(+2) = 10 < DC 14 -> strips Concentrating
    const outcome = concentrationAndRestEngine.rollConcentrationSave(
      concentrationAndRestEngine.pendingPrompts[0].id,
      ctx,
      { forcedD20: 8 }
    );
    expect(outcome?.success).toBe(false);
    expect(canvasStore.tokens[0].conditions).not.toContain('Concentrating');

    // Long Rest restores Aria HP and spell slots
    executeRest('long', [], ctx);
    expect(canvasStore.tokens[0].hp).toBe(30);
    expect(canvasStore.tokens[0].tempHp).toBe(0);
    expect(spellSlotsStore.current[0].used).toBe(0);
    expect(classResourcesStore.current[0].used).toBe(0);
  });

  it('6. ai-copilot guardrails enforce local endpoints and allowlisted commands', () => {
    expect(validateLlmEndpointUrl('/api/proxy/llm')).toEqual({ ok: true, url: '/api/proxy/llm' });
    expect(validateLlmEndpointUrl('http://127.0.0.1:11434/api/generate').ok).toBe(true);
    expect(validateLlmEndpointUrl('http://169.254.169.254/latest/meta-data').ok).toBe(false);
    expect(validateLlmEndpointUrl('javascript:alert(1)').ok).toBe(false);

    expect(sanitizeCopilotPrompt('/npc Guard Captain').ok).toBe(true);
    expect(sanitizeCopilotPrompt('/exec rm -rf /').ok).toBe(false);
  });
});
