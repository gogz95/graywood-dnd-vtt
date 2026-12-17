import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  reconstructPdfPageLines,
  parseMonstersFromText,
  parseSpellsFromText,
  parseItemsFromText,
  validatePdfHeader,
} from '../../importers/pdfRuleExtractor';
import { ingestPipelineStore } from './ingestPipelineStore.svelte';
import { preClassifyWithWorker } from './preClassifyWorkerClient';

describe('Item 4: PDF Multi-Column Extraction, 5e Parsing & Queue Resilience', () => {
  beforeEach(() => {
    ingestPipelineStore.clearAll();
  });

  afterEach(() => {
    ingestPipelineStore.clearAll();
    vi.unstubAllGlobals();
  });

  it('reconstructPdfPageLines separates two-column monster statblocks without interleaving text', () => {
    const items = [
      // Top banner spanning midpoint (306)
      { str: 'CHAPTER 4: BESTIARY', transform: [1, 0, 0, 1, 140, 760], width: 320, height: 14 },
      // Left column statblock
      { str: 'Shadow Hound', transform: [1, 0, 0, 1, 50, 710], width: 120, height: 12 },
      { str: 'Medium monstrosity, neutral evil', transform: [1, 0, 0, 1, 50, 694], width: 180, height: 10 },
      { str: 'Armor Class 14', transform: [1, 0, 0, 1, 50, 678], width: 100, height: 10 },
      { str: 'Hit Points 38 (6d8 + 11)', transform: [1, 0, 0, 1, 50, 662], width: 130, height: 10 },
      { str: 'Challenge 2', transform: [1, 0, 0, 1, 50, 646], width: 80, height: 10 },
      // Right column statblock (same Y band!)
      { str: 'Iron Beetle', transform: [1, 0, 0, 1, 340, 710], width: 110, height: 12 },
      { str: 'Small construct, unaligned', transform: [1, 0, 0, 1, 340, 694], width: 160, height: 10 },
      { str: 'Armor Class 16', transform: [1, 0, 0, 1, 340, 678], width: 100, height: 10 },
      { str: 'Hit Points 22 (4d8 + 4)', transform: [1, 0, 0, 1, 340, 662], width: 120, height: 10 },
      { str: 'Challenge 1', transform: [1, 0, 0, 1, 340, 646], width: 80, height: 10 },
    ];

    const text = reconstructPdfPageLines(items, 612);
    const lines = text.split('\n');
    expect(lines[0]).toBe('CHAPTER 4: BESTIARY');

    const houndIdx = text.indexOf('Shadow Hound');
    const houndCrIdx = text.indexOf('Challenge 2');
    const beetleIdx = text.indexOf('Iron Beetle');
    expect(houndIdx).toBeGreaterThan(-1);
    expect(houndCrIdx).toBeGreaterThan(houndIdx);
    expect(beetleIdx).toBeGreaterThan(houndCrIdx);

    const parsed = parseMonstersFromText(text, 'Bestiary.pdf', 'bestiary');
    expect(parsed.map((m) => m.name)).toEqual(['Shadow Hound', 'Iron Beetle']);
    expect(parsed[0].ac).toBe(14);
    expect(parsed[1].ac).toBe(16);
  });

  it('parses classic, swarm, markdown 2024 monsters, spells, and magic items without false negatives', () => {
    const sample = `
### Young Obsidian Dragon
*Large dragon, chaotic evil*
**Armor Class** 18 (natural armor)
**Hit Points** 178 (17d10 + 85)
**Speed** 40 ft., fly 80 ft.
STR 23 DEX 10 CON 21 INT 14 WIS 11 CHA 19
Actions
**Bite.** Melee Weapon Attack: +10 to hit, reach 10 ft., one target.
Challenge 10 (5,900 XP)

### Plague Beetles
Swarm of Tiny beasts, unaligned
AC 13
HP 24 (7d6)
Speed 20 ft., climb 20 ft.
CR 1/2

### Solar Lance
Level 4 Evocation
**Casting Time:** 1 action
**Range:** 120 feet
**Components:** V, S
**Duration:** Instantaneous
A beam of radiant fire strikes one creature.

### Cloak of Embers
Wondrous item, uncommon (requires attunement)
While wearing this cloak, you have resistance to fire damage.
`;

    const monsters = parseMonstersFromText(sample, 'Tome.pdf', 'tome');
    expect(monsters.length).toBe(2);
    expect(monsters[0]).toMatchObject({ name: 'Young Obsidian Dragon', ac: 18, hp: 178, cr: 10, str: 23 });
    expect(monsters[0].actions[0].name).toBe('Bite');
    expect(monsters[1]).toMatchObject({ name: 'Plague Beetles', ac: 13, hp: 24, cr: 0.5 });

    const spells = parseSpellsFromText(sample, 'Tome.pdf', 'tome');
    expect(spells).toHaveLength(1);
    expect(spells[0]).toMatchObject({ name: 'Solar Lance', level: 4, school: 'Evocation' });

    const items = parseItemsFromText(sample, 'Tome.pdf', 'tome');
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ name: 'Cloak of Embers', rarity: 'Uncommon', attunement: true });
  });

  it('rejects 0 B and invalid PDF headers cleanly without reading entire large buffers', async () => {
    const emptyFile = new File([], 'SOURCE', { type: 'application/pdf' });
    await expect(validatePdfHeader(emptyFile)).rejects.toThrow(/empty \(0 B\)/i);
    await expect(preClassifyWithWorker(emptyFile, 'SOURCE')).rejects.toThrow(/empty \(0 B\)/i);

    const corruptPdf = new File(['not a pdf'], 'broken.pdf', { type: 'application/pdf' });
    await expect(validatePdfHeader(corruptPdf)).rejects.toThrow(/Invalid PDF header/i);
  });

  it('batch queue isolates missing/corrupt failures, completes valid books, retries & clears finished', async () => {
    const emptySource = new File([], 'SOURCE');
    const corruptPdf = new File(['bad pdf'], 'broken.pdf', { type: 'application/pdf' });
    const monsterBook = new File(
      [
        `Ash Stalker\nMedium monstrosity, neutral evil\nArmor Class 15\nHit Points 45\nSpeed 40 ft.\nChallenge 2\n`,
      ],
      'monsters.md',
      { type: 'text/markdown' }
    );

    ingestPipelineStore.addFiles([emptySource, corruptPdf, monsterBook]);
    expect(ingestPipelineStore.queue[0].extension).toBe('');
    expect(ingestPipelineStore.queuedCount).toBe(3);

    await ingestPipelineStore.startIngestion(2);

    const [qEmpty, qPdf, qBook] = ingestPipelineStore.queue;
    expect(qEmpty.status).toBe('error');
    expect(qEmpty.error).toMatch(/empty \(0 B\)/i);

    expect(qPdf.status).toBe('error');
    expect(qPdf.error).toMatch(/Invalid PDF header/i);

    expect(qBook.status).toBe('done');
    expect(qBook.resultSummary).toMatch(/1 monsters/i);

    ingestPipelineStore.retryFailed();
    expect(ingestPipelineStore.queuedCount).toBe(2);
    expect(ingestPipelineStore.doneCount).toBe(1);

    ingestPipelineStore.clearCompleted();
    expect(ingestPipelineStore.doneCount).toBe(0);
    expect(ingestPipelineStore.queuedCount).toBe(2);
  });
});
