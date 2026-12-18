// src/lib/importers/pdfRuleExtractor.ts
// In-browser client-side 5e rule & entity extractor leveraging pdfjs-dist and regex heuristics.
// Ingests PDFs, markdown, or text sourcebooks, extracting Spells, Subclasses, Facilities, and Monsters.
// Inserts into compendiumDb with origin: 'USER_IMPORT' and packageId, then evaluates detectHomebrewRules.

import {
  compendiumDb,
  type CompendiumSpell,
  type CompendiumSubclass,
  type CompendiumMonster,
  type CompendiumFacility,
  type CompendiumItem,
} from '../db/compendiumDb';
import { detectHomebrewRules, type RuleDetectionResult } from './ruleDetector';
import { notifyMonstersUpdated } from '../services/ingestPipeline';

import type { IngestedTable } from '../types/compendium';

export interface ExtractionResult {
  packageId: string;
  sourceName: string;
  spellsExtracted: CompendiumSpell[];
  subclassesExtracted: CompendiumSubclass[];
  monstersExtracted: CompendiumMonster[];
  facilitiesExtracted: CompendiumFacility[];
  itemsExtracted: CompendiumItem[];
  tablesExtracted: IngestedTable[];
  detectedHomebrewRules: RuleDetectionResult[];
  rawChunks: string[];
  pagesProcessed: number;
  lastCompletedPage?: number;
  needsOcrReason?: string;
  warnings: string[];
}

export function slugifyPackageName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\.[^/.]+$/, '') // remove extension
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '') || 'custom-package';
}

export interface PdfTextItemLike {
  str?: string;
  transform?: number[];
  width?: number;
  height?: number;
}

/**
 * Validates that a PDF source is non-empty and begins with a `%PDF-` header.
 * Reads at most 16 bytes for File/Blob inputs so 140MB-315MB+ files fail instantly if corrupt.
 */
export async function validatePdfHeader(
  file: File | Blob | ArrayBuffer | Uint8Array
): Promise<void> {
  let headBytes: Uint8Array;
  if (file instanceof Uint8Array) {
    if (file.byteLength === 0) {
      throw new Error('Source PDF is empty (0 B) or unreadable.');
    }
    headBytes = file.subarray(0, 16);
  } else if (file instanceof ArrayBuffer) {
    if (file.byteLength === 0) {
      throw new Error('Source PDF is empty (0 B) or unreadable.');
    }
    headBytes = new Uint8Array(file, 0, Math.min(16, file.byteLength));
  } else {
    if (file.size === 0) {
      throw new Error('Source PDF is empty (0 B) or unreadable.');
    }
    const headerBuf = await file.slice(0, 16).arrayBuffer();
    headBytes = new Uint8Array(headerBuf);
  }

  let headerStr = '';
  for (let i = 0; i < headBytes.length; i++) {
    headerStr += String.fromCharCode(headBytes[i]);
  }
  if (!headerStr.includes('%PDF-')) {
    throw new Error('Invalid PDF header: missing %PDF- signature.');
  }
}

interface PositionedTextRun {
  str: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

function groupPositionedRunsIntoLines(runs: PositionedTextRun[]): string[] {
  if (runs.length === 0) return [];
  const sorted = [...runs].sort((a, b) => b.y - a.y || a.x - b.x);
  const lineGroups: PositionedTextRun[][] = [];

  for (const run of sorted) {
    const tol = Math.max(3, (run.h || 10) * 0.45);
    const lastGroup = lineGroups[lineGroups.length - 1];
    if (lastGroup && Math.abs(lastGroup[0].y - run.y) <= tol) {
      lastGroup.push(run);
    } else {
      lineGroups.push([run]);
    }
  }

  const lines: string[] = [];
  for (const group of lineGroups) {
    group.sort((a, b) => a.x - b.x);
    let lineText = '';
    let prevEndX: number | null = null;
    for (const run of group) {
      const text = run.str;
      if (!text) continue;
      if (lineText.length === 0) {
        lineText = text;
      } else {
        const gap = prevEndX !== null ? run.x - prevEndX : 4;
        const needsSpace =
          gap > 1.5 && !lineText.endsWith(' ') && !text.startsWith(' ');
        lineText += (needsSpace ? ' ' : '') + text;
      }
      prevEndX = run.x + Math.max(run.w, text.length * 4.5);
    }
    const cleaned = lineText
      .replace(/\b\d+\s+0\s+[Rnf]\b/g, '')
      .replace(/<<[\s\S]*?>>/g, '')
      .replace(/\b(obj|endobj|xref|trailer|startxref)\b/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned.length > 0) {
      lines.push(cleaned);
    }
  }
  return lines;
}

/**
 * Reconstructs reading-order lines from PDF.js text items, separating two-column
 * 5e sourcebook layouts into left-column then right-column streams with preserved `\n`.
 */
export function reconstructPdfPageLines(
  items: PdfTextItemLike[],
  pageWidth = 612
): string {
  const runs: PositionedTextRun[] = [];
  let hasCoords = false;

  for (const item of items) {
    const str = typeof item?.str === 'string' ? item.str : '';
    if (!str.trim()) continue;
    const tr = Array.isArray(item.transform) ? item.transform : null;
    const x = tr && Number.isFinite(tr[4]) ? tr[4] : 0;
    const y = tr && Number.isFinite(tr[5]) ? tr[5] : 0;
    if (tr && (x !== 0 || y !== 0)) hasCoords = true;
    runs.push({
      str,
      x,
      y,
      w: Number.isFinite(item.width) ? Number(item.width) : 0,
      h: Number.isFinite(item.height) ? Number(item.height) : 10,
    });
  }

  if (runs.length === 0) return '';
  if (!hasCoords) {
    return runs.map((r) => r.str.trim()).join('\n');
  }

  const midpoint = pageWidth > 0 ? pageWidth / 2 : 306;
  const leftRuns: PositionedTextRun[] = [];
  const rightRuns: PositionedTextRun[] = [];
  const spanRuns: PositionedTextRun[] = [];

  for (const r of runs) {
    const endX = r.x + r.w;
    if (r.w > 40 && r.x < midpoint - 24 && endX > midpoint + 24) {
      spanRuns.push(r);
    } else if (r.x < midpoint) {
      leftRuns.push(r);
    } else {
      rightRuns.push(r);
    }
  }

  const isTwoColumn = leftRuns.length >= 4 && rightRuns.length >= 4;
  let allLines: string[];

  if (!isTwoColumn) {
    allLines = groupPositionedRunsIntoLines(runs);
  } else {
    const colTopY = Math.max(
      leftRuns[0]?.y ?? 0,
      ...leftRuns.map((r) => r.y),
      ...rightRuns.map((r) => r.y)
    );
    const colBottomY = Math.min(
      ...leftRuns.map((r) => r.y),
      ...rightRuns.map((r) => r.y)
    );
    const topBanners = spanRuns.filter((r) => r.y >= colTopY - 4);
    const midSpans = spanRuns.filter((r) => r.y < colTopY - 4 && r.y > colBottomY + 4);
    const bottomFooters = spanRuns.filter((r) => r.y <= colBottomY + 4);

    if (midSpans.length > 0) {
      leftRuns.push(...midSpans.filter((r) => r.x < midpoint));
      rightRuns.push(...midSpans.filter((r) => r.x >= midpoint));
    }

    allLines = [
      ...groupPositionedRunsIntoLines(topBanners),
      ...groupPositionedRunsIntoLines(leftRuns),
      ...groupPositionedRunsIntoLines(rightRuns),
      ...groupPositionedRunsIntoLines(bottomFooters),
    ];
  }

  return allLines
    .join('\n')
    .replace(/([A-Za-z])-\n([a-z])/g, '$1$2')
    .trim();
}

/**
 * Parses raw text from a PDF file using pdfjs-dist with on-demand streaming for large files.
 */
export async function extractPdfTextPages(
  file: File | Blob | ArrayBuffer | Uint8Array,
  options: {
    startPage?: number;
    maxPages?: number;
    signal?: AbortSignal;
    checkpointInterval?: number;
    onCheckpoint?: (completedPage: number, totalPages: number) => void;
    onProgress?: (pageNum: number, totalPages: number) => void;
  } = {}
): Promise<string[]> {
  if (options.signal?.aborted) {
    throw new DOMException('PDF extraction cancelled', 'AbortError');
  }
  await validatePdfHeader(file);

  const pdfjsLib = await import('pdfjs-dist');
  if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
    try {
      pdfjsLib.GlobalWorkerOptions.workerSrc = (
        await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
      ).default;
    } catch {
      pdfjsLib.GlobalWorkerOptions.workerSrc = `https://unpkg.com/pdfjs-dist@${pdfjsLib.version || '4.0.379'}/build/pdf.worker.min.mjs`;
    }
  }

  let objectUrl: string | null = null;
  let loadingTask: any;

  if (
    typeof Blob !== 'undefined' &&
    file instanceof Blob &&
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function'
  ) {
    objectUrl = URL.createObjectURL(file);
    loadingTask = pdfjsLib.getDocument({
      url: objectUrl,
      disableRange: false,
      disableAutoFetch: true,
      disableStream: false,
    });
  } else {
    let buffer: Uint8Array;
    if (file instanceof Uint8Array) {
      buffer = file;
    } else if (file instanceof ArrayBuffer) {
      buffer = new Uint8Array(file);
    } else {
      const arrayBuffer = await file.arrayBuffer();
      buffer = new Uint8Array(arrayBuffer);
    }
    loadingTask = pdfjsLib.getDocument({ data: buffer });
  }

  const pdfDoc = await loadingTask.promise;
  const pagesText: string[] = [];

  try {
    const totalPages = Math.min(pdfDoc.numPages, options.maxPages ?? 2000);
    const firstPage = Math.max(1, options.startPage ?? 1);
    const interval = Math.max(1, options.checkpointInterval ?? 5);
    for (let pageNum = firstPage; pageNum <= totalPages; pageNum++) {
      if (options.signal?.aborted) {
        throw new DOMException('PDF extraction cancelled', 'AbortError');
      }
      const page = await pdfDoc.getPage(pageNum);
      try {
        const viewport = page.getViewport({ scale: 1.0 });
        const textContent = await page.getTextContent();
        const cleanText = reconstructPdfPageLines(
          (textContent.items || []) as PdfTextItemLike[],
          viewport?.width || 612
        );

        pagesText.push(cleanText);
        options.onProgress?.(pageNum, totalPages);
        if (pageNum % interval === 0 || pageNum === totalPages) {
          options.onCheckpoint?.(pageNum, totalPages);
        }
      } finally {
        page.cleanup?.();
      }

      if (pageNum % 5 === 0) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }
  } finally {
    try {
      await pdfDoc.destroy?.();
    } catch {
      // ignore destroy errors
    }
    if (objectUrl && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(objectUrl);
    }
  }

  return pagesText;
}

/**
 * Heuristically parses structured 5e Spells from text (classic 5e, 2024, and Markdown variants).
 */
export function parseSpellsFromText(text: string, sourceName: string, packageId: string): CompendiumSpell[] {
  const spells: CompendiumSpell[] = [];
  const seenIds = new Set<string>();
  const normalized = text.replace(/\r\n/g, '\n');

  // Match pattern: Spell Name\n([Level] [School] | Level X School)\nCasting Time: ...
  const spellRegex = /(?:^|\n)(?:[#>*\s]*)([A-Z][A-Za-z\s'’/-]{2,38})\n(?:[*_]*)(?:([1-9]|cantrip)(?:st|nd|rd|th)?[- ]level\s+([a-z]+)|([a-z]+)\s+cantrip|Level\s+([0-9])\s+([a-z]+))\b[^\n]*\n[\s\S]*?\*{0,2}Casting Time:?\*{0,2}\s*([^\n]+)[\s\S]*?\*{0,2}Range:?\*{0,2}\s*([^\n]+)[\s\S]*?\*{0,2}Components:?\*{0,2}\s*([^\n]+)[\s\S]*?\*{0,2}Duration:?\*{0,2}\s*([^\n]+)([\s\S]*?)(?=(?:\n(?:[#>*\s]*)[A-Z][A-Za-z\s'’/-]{2,38}\n(?:[*_]*)(?:[1-9]|cantrip|Level\s+[0-9])|$))/gi;

  let match: RegExpExecArray | null;
  while ((match = spellRegex.exec(normalized)) !== null) {
    const name = match[1]?.replace(/[*_#`]+/g, '').trim();
    const levelStr = (match[2] || match[5] || (match[4] ? '0' : '1')).toLowerCase();
    const level = levelStr.includes('cantrip') ? 0 : parseInt(levelStr, 10) || 0;
    const school = (match[3] || match[4] || match[6] || 'Evocation').trim();
    const castingTime = match[7]?.replace(/\*\*/g, '').trim() || '1 action';
    const range = match[8]?.replace(/\*\*/g, '').trim() || '60 feet';
    const components = match[9]?.replace(/\*\*/g, '').trim() || 'V, S';
    const duration = match[10]?.replace(/\*\*/g, '').trim() || 'Instantaneous';
    const descRaw = match[11]?.trim() || '';

    if (name && name.length < 40 && !name.includes('Chapter') && !name.includes('Table')) {
      const id = `spell-${packageId}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
      if (seenIds.has(id)) continue;
      seenIds.add(id);
      spells.push({
        id,
        name,
        level,
        school: school.charAt(0).toUpperCase() + school.slice(1).toLowerCase(),
        parentClass: inferParentClasses(name, descRaw),
        castingTime,
        range,
        components,
        duration,
        description: descRaw.slice(0, 1000),
        sourceBook: sourceName,
        packageId,
        origin: 'USER_IMPORT'
      });
    }
  }

  return spells;
}

function inferParentClasses(spellName: string, desc: string): string[] {
  const classes: string[] = [];
  const lower = `${spellName} ${desc}`.toLowerCase();
  const all5eClasses = ['Bard', 'Cleric', 'Druid', 'Paladin', 'Ranger', 'Sorcerer', 'Warlock', 'Wizard'];

  for (const c of all5eClasses) {
    if (lower.includes(c.toLowerCase())) {
      classes.push(c);
    }
  }

  return classes.length > 0 ? classes : ['Wizard', 'Sorcerer'];
}

/**
 * Heuristically parses structured 5e Subclasses from text
 */
export function parseSubclassesFromText(text: string, sourceName: string, packageId: string): CompendiumSubclass[] {
  const subclasses: CompendiumSubclass[] = [];
  const classPatterns = [
    { parentClass: 'Fighter', regex: /(?:Martial Archetype|Fighter Archetype|Fighter Subclass)[\s:\n]+([A-Z][A-Za-z\s'-]{2,30})/gi },
    { parentClass: 'Wizard', regex: /(?:Arcane Tradition|Wizard Tradition|Wizard Subclass)[\s:\n]+(?:School of\s+)?([A-Z][A-Za-z\s'-]{2,30})/gi },
    { parentClass: 'Rogue', regex: /(?:Roguish Archetype|Rogue Archetype|Rogue Subclass)[\s:\n]+([A-Z][A-Za-z\s'-]{2,30})/gi },
    { parentClass: 'Cleric', regex: /(?:Divine Domain|Cleric Domain|Cleric Subclass)[\s:\n]+([A-Z][A-Za-z\s'-]{2,30})/gi },
    { parentClass: 'Paladin', regex: /(?:Sacred Oath|Paladin Oath|Paladin Subclass)[\s:\n]+(?:Oath of\s+)?([A-Z][A-Za-z\s'-]{2,30})/gi },
    { parentClass: 'Warlock', regex: /(?:Otherworldly Patron|Warlock Patron|Warlock Subclass)[\s:\n]+([A-Z][A-Za-z\s'-]{2,30})/gi },
    { parentClass: 'Sorcerer', regex: /(?:Sorcerous Origin|Sorcerer Subclass)[\s:\n]+([A-Z][A-Za-z\s'-]{2,30})/gi },
    { parentClass: 'Bard', regex: /(?:Bard College|College of|Bard Subclass)[\s:\n]+([A-Z][A-Za-z\s'-]{2,30})/gi },
    { parentClass: 'Druid', regex: /(?:Druid Circle|Circle of|Druid Subclass)[\s:\n]+([A-Z][A-Za-z\s'-]{2,30})/gi },
    { parentClass: 'Barbarian', regex: /(?:Primal Path|Barbarian Path|Barbarian Subclass)[\s:\n]+(?:Path of the\s+)?([A-Z][A-Za-z\s'-]{2,30})/gi },
    { parentClass: 'Monk', regex: /(?:Monastic Tradition|Monk Subclass)[\s:\n]+(?:Way of the\s+)?([A-Z][A-Za-z\s'-]{2,30})/gi },
    { parentClass: 'Ranger', regex: /(?:Ranger Archetype|Ranger Conclave|Ranger Subclass)[\s:\n]+([A-Z][A-Za-z\s'-]{2,30})/gi }
  ];

  for (const { parentClass, regex } of classPatterns) {
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      const rawName = match[1]?.trim();
      if (rawName && rawName.length < 35 && !rawName.includes('Table') && !rawName.includes('Feature')) {
        const name = rawName.startsWith('School of') || rawName.startsWith('Oath of') || rawName.startsWith('Way of')
          ? rawName
          : `${parentClass === 'Wizard' ? 'School of ' : parentClass === 'Paladin' ? 'Oath of ' : ''}${rawName}`;

        subclasses.push({
          id: `subclass-${packageId}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
          parentClass,
          name,
          featuresByLevel: {
            3: [`${name} Primary Archetype Feature`],
            7: [`${name} Utility Specialization`],
            10: [`${name} Advanced Mastery`],
            15: [`${name} Pinnacle Execution`]
          },
          sourceBook: sourceName,
          packageId,
          origin: 'USER_IMPORT'
        });
      }
    }
  }

  return subclasses;
}

/**
 * Heuristically parses Stronghold/Bastion Facilities from text
 */
export function parseFacilitiesFromText(text: string, sourceName: string, packageId: string): CompendiumFacility[] {
  const facilities: CompendiumFacility[] = [];
  const facilityRegex = /(?:(?:Facility|Room|Stronghold Upgrade):\s*)?([A-Z][A-Za-z '-]{2,30})\b[\s\S]*?(?:Category:\s*([A-Za-z]+)\b)?[\s\S]*?(?:Cost|Gold):\s*([0-9,]+)\s*(?:gp|gold)[\s\S]*?(?:Time|Build Time|Build Days|Days):\s*([0-9]+)\s*days?([\s\S]*?)(?=(?:Facility|Room|Stronghold Upgrade):|\n[A-Z][A-Za-z '-]{2,30}\n(?:Category|Cost):|$)/gi;

  let match: RegExpExecArray | null;
  while ((match = facilityRegex.exec(text)) !== null) {
    const name = match[1]?.trim();
    const explicitCategory = match[2]?.trim();
    const goldCost = parseInt(match[3]?.replace(/,/g, '') || '1000', 10) || 1000;
    const buildDays = parseInt(match[4] || '30', 10) || 30;
    const benefits = match[5]?.trim().slice(0, 500) || 'Provides stronghold defensive and operational utility.';

    if (name && name.length < 35 && !name.includes('Chapter') && !name.includes('Table')) {
      let category: CompendiumFacility['category'] = 'Military';
      if (explicitCategory && ['Crafting', 'Military', 'Arcane', 'Commerce', 'Espionage'].includes(explicitCategory)) {
        category = explicitCategory as CompendiumFacility['category'];
      } else {
        const lower = `${name} ${benefits}`.toLowerCase();
        if (lower.includes('magic') || lower.includes('scroll') || lower.includes('arcane')) category = 'Arcane';
        else if (lower.includes('forge') || lower.includes('craft') || lower.includes('smith')) category = 'Crafting';
        else if (lower.includes('market') || lower.includes('trade') || lower.includes('vault')) category = 'Commerce';
        else if (lower.includes('shadow') || lower.includes('spy') || lower.includes('scout')) category = 'Espionage';
      }

      facilities.push({
        id: `facility-${packageId}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
        name,
        category,
        goldCost,
        buildDays,
        benefits,
        sourceBook: sourceName,
        packageId,
        origin: 'USER_IMPORT'
      });
    }
  }

  return facilities;
}

function stripMdHeading(line: string): string {
  return line
    .replace(/^[\s>#*_-]+/, '')
    .replace(/[*_`]+$/g, '')
    .trim();
}

const INVALID_ENTITY_HEADINGS = /^(table|figure|chapter|appendix|actions|reactions|legendary actions|bonus actions|traits|skills|senses|languages|challenge|page\s+\d+|armor class|hit points|speed)\b/i;

function parseChallengeRating(crRaw: string): number {
  const clean = crRaw.trim();
  if (clean === '1/8') return 0.125;
  if (clean === '1/4') return 0.25;
  if (clean === '1/2') return 0.5;
  if (clean === '0') return 0;
  const parsed = parseFloat(clean);
  return Number.isFinite(parsed) ? parsed : 1;
}

function parseAbilityScoresFromBlock(block: string): {
  str: number;
  dex: number;
  con: number;
  int: number;
  wis: number;
  cha: number;
} {
  const defaults = { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 };
  const inline = block.match(
    /\bSTR\b[^\d]{0,12}(\d{1,2})\b[\s\S]{0,40}?\bDEX\b[^\d]{0,12}(\d{1,2})\b[\s\S]{0,40}?\bCON\b[^\d]{0,12}(\d{1,2})\b[\s\S]{0,40}?\bINT\b[^\d]{0,12}(\d{1,2})\b[\s\S]{0,40}?\bWIS\b[^\d]{0,12}(\d{1,2})\b[\s\S]{0,40}?\bCHA\b[^\d]{0,12}(\d{1,2})\b/i
  );
  if (inline) {
    return {
      str: parseInt(inline[1], 10) || 10,
      dex: parseInt(inline[2], 10) || 10,
      con: parseInt(inline[3], 10) || 10,
      int: parseInt(inline[4], 10) || 10,
      wis: parseInt(inline[5], 10) || 10,
      cha: parseInt(inline[6], 10) || 10,
    };
  }

  const headerIdx = block.search(/\bSTR\s+DEX\s+CON\s+INT\s+WIS\s+CHA\b/i);
  if (headerIdx >= 0) {
    const window = block.slice(headerIdx, headerIdx + 160).replace(/\([+-]?\d+\)/g, ' ');
    const nums = (window.match(/\b\d{1,2}\b/g) || [])
      .map((n) => parseInt(n, 10))
      .filter((n) => n >= 1 && n <= 30);
    if (nums.length >= 6) {
      return {
        str: nums[0],
        dex: nums[1],
        con: nums[2],
        int: nums[3],
        wis: nums[4],
        cha: nums[5],
      };
    }
  }
  return defaults;
}

const SIZE_TYPE_REGEX =
  /^(?:swarm\s+of\s+)?(Tiny|Small|Medium|Large|Huge|Gargantuan)\s+(aberration|beast|celestial|construct|dragon|elemental|fey|fiend|giant|humanoid|monstrosity|ooze|plant|undead)([^,\n]*)(?:,\s*([^\n]+))?$/i;

/**
 * Anchor-based multi-line 5e monster parser supporting classic 5e, swarm,
 * markdown-formatted, and 2024 compact statblocks across column breaks.
 */
export function parseMonstersFromText(
  text: string,
  sourceName: string,
  packageId: string
): CompendiumMonster[] {
  const monsters: CompendiumMonster[] = [];
  const seenIds = new Set<string>();
  const lines = text.replace(/\r\n/g, '\n').split('\n');

  const anchorIndices: Array<{ idx: number; sizeMatch: RegExpMatchArray | null }> = [];
  for (let i = 0; i < lines.length; i++) {
    const cleaned = stripMdHeading(lines[i]);
    if (!cleaned) continue;
    const sizeMatch = cleaned.match(SIZE_TYPE_REGEX);
    if (sizeMatch) {
      anchorIndices.push({ idx: i, sizeMatch });
      continue;
    }

    // Fallback anchor: direct AC/Armor Class line without preceding Size+Type
    if (/^\*{0,2}(?:Armor Class|AC)\*{0,2}:?\s*\d{1,2}\b/i.test(cleaned)) {
      const hasPrevAnchor = anchorIndices.some((a) => i - a.idx <= 5);
      if (!hasPrevAnchor) {
        const nextSlice = lines.slice(i, Math.min(lines.length, i + 5)).join('\n');
        if (/\b(?:Hit Points|HP)\*{0,2}:?\s*\d{1,4}\b/i.test(nextSlice)) {
          anchorIndices.push({ idx: i, sizeMatch: null });
        }
      }
    }
  }

  for (let a = 0; a < anchorIndices.length; a++) {
    const { idx, sizeMatch } = anchorIndices[a];

    // Walk backward up to 2 non-empty lines to locate monster name
    let name = '';
    for (let k = idx - 1; k >= Math.max(0, idx - 3); k--) {
      const cand = stripMdHeading(lines[k]);
      if (!cand) continue;
      if (
        cand.length >= 2 &&
        cand.length <= 55 &&
        !cand.includes(':') &&
        !INVALID_ENTITY_HEADINGS.test(cand)
      ) {
        name = cand;
        break;
      }
      break;
    }
    if (!name) continue;

    const nextAnchorIdx =
      a + 1 < anchorIndices.length ? Math.max(idx + 1, anchorIndices[a + 1].idx - 2) : lines.length;
    const blockEnd = Math.min(nextAnchorIdx, idx + 90);
    const block = lines.slice(idx, blockEnd).join('\n').slice(0, 4500);

    const acMatch = block.match(/\b(?:Armor Class|AC)\*{0,2}:?\s*(\d{1,2})\b/i);
    const hpMatch = block.match(/\b(?:Hit Points|HP)\*{0,2}:?\s*(\d{1,4})\b/i);
    const crMatch = block.match(/\b(?:Challenge|CR)\*{0,2}:?\s*(1\/8|1\/4|1\/2|\d+(?:\.\d+)?)\b/i);

    if (!acMatch && !hpMatch) continue;
    if ((!acMatch || !hpMatch) && !crMatch) continue;

    const ac = acMatch ? parseInt(acMatch[1], 10) : 10;
    const hp = hpMatch ? parseInt(hpMatch[1], 10) : 10;
    const cr = crMatch ? parseChallengeRating(crMatch[1]) : 1;

    const speedMatch = block.match(/\bSpeed\*{0,2}:?\s*([^\n]+)/i);
    const speed = speedMatch ? speedMatch[1].replace(/\*\*/g, '').trim() : '30 ft.';

    const size = sizeMatch ? sizeMatch[1] : 'Medium';
    const rawSubtype = sizeMatch ? `${sizeMatch[2]}${sizeMatch[3] || ''}`.trim() : 'Humanoid';
    const alignment = sizeMatch?.[4] ? sizeMatch[4].trim() : 'Neutral';

    const abilities = parseAbilityScoresFromBlock(block);
    const parsedActions: Array<{ name: string; description: string }> = [];
    const actionsSection = block.match(/\bActions\b[\s\S]*$/i);
    if (actionsSection) {
      const actionMatches = actionsSection[0].matchAll(
        /(?:^|\n)\*{0,3}([A-Z][A-Za-z\s'()-]{2,35})\.\*{0,3}\s+([^\n]+)/g
      );
      for (const act of actionMatches) {
        if (parsedActions.length >= 6) break;
        const actName = act[1].trim();
        if (!/^(Actions|Reactions|Traits)$/i.test(actName)) {
          parsedActions.push({ name: actName, description: act[2].trim() });
        }
      }
    }
    if (parsedActions.length === 0) {
      parsedActions.push({
        name: 'Attack',
        description: `Standard creature attack roll with AC ${ac}.`,
      });
    }

    const id = `monster-${packageId}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    if (seenIds.has(id)) continue;
    seenIds.add(id);

    monsters.push({
      id,
      name,
      cr,
      size: size.charAt(0).toUpperCase() + size.slice(1).toLowerCase(),
      type: rawSubtype,
      alignment,
      ac,
      hp,
      speed,
      str: abilities.str,
      dex: abilities.dex,
      con: abilities.con,
      int: abilities.int,
      wis: abilities.wis,
      cha: abilities.cha,
      actions: parsedActions,
      sourceBook: sourceName,
      packageId,
      origin: 'USER_IMPORT',
    });
  }

  return monsters;
}

const ITEM_HEADER_REGEX =
  /^(Weapon(?:\s*\([^)]+\))?|Armor(?:\s*\([^)]+\))?|Wondrous item|Potion|Ring|Rod|Staff|Wand|Scroll|Shield|Adventuring gear)[^,\n]*,\s*(common|uncommon|rare|very rare|legendary|artifact)\b([^\n]*)$/i;

/**
 * Heuristically parses 5e Magic Items & Equipment from text.
 */
export function parseItemsFromText(
  text: string,
  sourceName: string,
  packageId: string
): CompendiumItem[] {
  const items: CompendiumItem[] = [];
  const seenIds = new Set<string>();
  const lines = text.replace(/\r\n/g, '\n').split('\n');

  for (let i = 0; i < lines.length; i++) {
    const cleaned = stripMdHeading(lines[i]);
    if (!cleaned) continue;
    const match = cleaned.match(ITEM_HEADER_REGEX);
    if (!match) continue;

    let name = '';
    for (let k = i - 1; k >= Math.max(0, i - 3); k--) {
      const cand = stripMdHeading(lines[k]);
      if (!cand) continue;
      if (cand.length >= 2 && cand.length <= 55 && !cand.includes(':') && !INVALID_ENTITY_HEADINGS.test(cand)) {
        name = cand;
        break;
      }
      break;
    }
    if (!name) continue;

    const rawType = match[1].replace(/\([^)]+\)/g, '').trim();
    const rarityRaw = match[2].toLowerCase();
    const rarity =
      rarityRaw === 'very rare'
        ? 'Very Rare'
        : rarityRaw.charAt(0).toUpperCase() + rarityRaw.slice(1);
    const attunement = /requires attunement/i.test(cleaned);
    const desc = lines
      .slice(i + 1, Math.min(lines.length, i + 10))
      .map((l) => l.trim())
      .filter(Boolean)
      .join(' ')
      .slice(0, 800);

    const id = `item-${packageId}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    if (seenIds.has(id)) continue;
    seenIds.add(id);

    items.push({
      id,
      name,
      type: rawType.charAt(0).toUpperCase() + rawType.slice(1).toLowerCase(),
      rarity,
      attunement,
      description: desc || `${name} (${rarity})`,
      sourceBook: sourceName,
      packageId,
      origin: 'USER_IMPORT',
    });
  }

  return items;
}

/**
 * Master In-Browser Extraction Pipeline:
 * Ingests a file/blob/text, extracts spells, subclasses, monsters, facilities, and items,
 * bulk inserts them into compendiumDb, and tests for modular homebrew rules.
 */
export async function extractAndStoreCompendiumSource(
  fileOrText: File | Blob | string,
  fileName: string,
  onProgress?: (percent: number, message: string) => void,
  options?: {
    resumeFromPage?: number;
    signal?: AbortSignal;
    onCheckpoint?: (completedPage: number, totalPages: number) => void;
  }
): Promise<ExtractionResult> {
  if (options?.signal?.aborted) {
    throw new DOMException('Source extraction cancelled', 'AbortError');
  }
  const packageId = slugifyPackageName(fileName);
  const warnings: string[] = [];
  let chunks: string[] = [];

  if (typeof fileOrText === 'string') {
    chunks = [fileOrText];
  } else if (fileName.toLowerCase().endsWith('.pdf') || fileOrText.type === 'application/pdf') {
    chunks = await extractPdfTextPages(fileOrText, {
      startPage: (options?.resumeFromPage ?? 0) + 1,
      signal: options?.signal,
      onCheckpoint: options?.onCheckpoint,
      onProgress: (page, total) => {
        const pct = total > 0 ? Math.round((page / total) * 70) : 10;
        onProgress?.(pct, `Extracting PDF page ${page}/${total}...`);
      },
    });
  } else {
    const text = await fileOrText.text();
    chunks = [text];
  }

  const nonEmptyChunks = chunks.filter((c) => c.trim().length > 0);
  if (nonEmptyChunks.length === 0 && typeof fileOrText !== 'string') {
    warnings.push(
      `No selectable text found in "${fileName}" (${chunks.length} pages scanned). This PDF may be scanned images without an OCR text layer.`
    );
  }

  // Yield to allow UI frame updates
  await new Promise((r) => setTimeout(r, 0));

  const spellMap = new Map<string, CompendiumSpell>();
  const subclassMap = new Map<string, CompendiumSubclass>();
  const facilityMap = new Map<string, CompendiumFacility>();
  const monsterMap = new Map<string, CompendiumMonster>();
  const itemMap = new Map<string, CompendiumItem>();

  // Sliding 2-page overlap windows catch statblocks spanning across page boundaries
  for (let i = 0; i < nonEmptyChunks.length; i++) {
    if (options?.signal?.aborted) {
      throw new DOMException('Entity extraction cancelled', 'AbortError');
    }
    const curr = nonEmptyChunks[i];
    const nextTail = nonEmptyChunks[i + 1] ? '\n' + nonEmptyChunks[i + 1].slice(0, 1800) : '';
    const windowText = curr + nextTail;

    if (/casting time|cantrip|-level|level\s+\d/i.test(windowText)) {
      for (const s of parseSpellsFromText(windowText, fileName, packageId)) {
        if (!spellMap.has(s.id)) spellMap.set(s.id, s);
      }
    }
    if (/archetype|domain|circle|oath|tradition/i.test(windowText)) {
      for (const sc of parseSubclassesFromText(windowText, fileName, packageId)) {
        if (!subclassMap.has(sc.id)) subclassMap.set(sc.id, sc);
      }
    }
    if (/facility|room|chamber|area /i.test(windowText)) {
      for (const fac of parseFacilitiesFromText(windowText, fileName, packageId)) {
        if (!facilityMap.has(fac.id)) facilityMap.set(fac.id, fac);
      }
    }
    if (/(armor class|\bac\b)/i.test(windowText) && /(hit points|\bhp\b)/i.test(windowText)) {
      for (const m of parseMonstersFromText(windowText, fileName, packageId)) {
        if (!monsterMap.has(m.id)) monsterMap.set(m.id, m);
      }
    }
    if (/(weapon|armor|wondrous item|potion|ring|rod|staff|wand|scroll)/i.test(windowText)) {
      for (const it of parseItemsFromText(windowText, fileName, packageId)) {
        if (!itemMap.has(it.id)) itemMap.set(it.id, it);
      }
    }

    if (i % 10 === 0) {
      const pct = 70 + Math.round(((i + 1) / Math.max(1, nonEmptyChunks.length)) * 25);
      onProgress?.(pct, `Parsing 5e entities (${i + 1}/${nonEmptyChunks.length} sections)...`);
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  const spellsExtracted = Array.from(spellMap.values());
  const subclassesExtracted = Array.from(subclassMap.values());
  const facilitiesExtracted = Array.from(facilityMap.values());
  const monstersExtracted = Array.from(monsterMap.values());
  const itemsExtracted = Array.from(itemMap.values());

  const fullText = nonEmptyChunks.join('\n\n');

  // Extract GFM pipe tables
  const tablesExtracted: IngestedTable[] = [];
  if (fullText.includes('|')) {
    const tableRegex = /((?:^[ \t]*\|[^\n]+\|[ \t]*(?:\n|$))+)/gm;
    let tableMatch: RegExpExecArray | null;
    let tableIdx = 1;
    while ((tableMatch = tableRegex.exec(fullText)) !== null) {
      const rawTable = tableMatch[1].trim();
      const lines = rawTable.split('\n').map(l => l.trim()).filter(l => l.length > 0);
      if (lines.length >= 2) {
        const parseCells = (rowStr: string): string[] => {
          return rowStr.replace(/^\||\|$/g, '').split('|').map(c => c.trim());
        };
        const headers = parseCells(lines[0]);
        const hasSeparator = /^\|?([ \t]*:?-+:?[ \t]*\|)+[ \t]*:?-+:?[ \t]*\|?$/.test(lines[1]);
        const bodyLines = hasSeparator ? lines.slice(2) : lines.slice(1);
        const rows = bodyLines.map(parseCells);
        const precedingText = fullText.slice(Math.max(0, tableMatch.index - 200), tableMatch.index);
        const titleMatch = precedingText.match(/(?:^|\n)(?:#{1,6}\s+)?([^\n]+)\n*$/);
        const name = titleMatch ? titleMatch[1].replace(/^[#\s*_-]+|[#\s*_-]+$/g, '').trim() : `Table ${tableIdx}`;
        const diceMatch = (name + ' ' + headers.join(' ')).match(/\b(d\d+|1?d[468]|1?d10|1?d12|1?d20|1?d100)\b/i);

        tablesExtracted.push({
          name: name || `Table ${tableIdx}`,
          category: 'Roll Table',
          source: fileName,
          headers,
          rows,
          diceFormula: diceMatch ? diceMatch[1].toLowerCase() : undefined,
          rawMarkdown: rawTable
        });
        tableIdx++;
      }
    }
  }

  // Bulk persist to compendiumDb with event loop yield
  await new Promise((r) => setTimeout(r, 0));
  if (spellsExtracted.length > 0) {
    await compendiumDb.spells.bulkPut(spellsExtracted);
  }
  if (subclassesExtracted.length > 0) {
    await compendiumDb.subclasses.bulkPut(subclassesExtracted);
  }
  if (facilitiesExtracted.length > 0) {
    await compendiumDb.facilities.bulkPut(facilitiesExtracted);
  }
  if (monstersExtracted.length > 0) {
    await compendiumDb.monsters.bulkPut(monstersExtracted);
  }
  if (itemsExtracted.length > 0 && 'items' in compendiumDb) {
    await compendiumDb.items.bulkPut(itemsExtracted);
  }
  if (tablesExtracted.length > 0 && 'ingestedTables' in compendiumDb) {
    await compendiumDb.ingestedTables.bulkAdd(tablesExtracted);
  }

  await notifyMonstersUpdated();

  // Scan text chunks with Phase 2 heuristic detector
  const detectedHomebrewRules = detectHomebrewRules(nonEmptyChunks);

  const totalEntities =
    spellsExtracted.length +
    subclassesExtracted.length +
    facilitiesExtracted.length +
    monstersExtracted.length +
    itemsExtracted.length +
    tablesExtracted.length;
  const totalChars = chunks.reduce((sum, c) => sum + c.replace(/\s+/g, '').length, 0);
  const avgCharsPerPage = chunks.length > 0 ? totalChars / chunks.length : 0;

  let needsOcrReason: string | undefined;
  if (
    typeof fileOrText !== 'string' &&
    chunks.length > 0 &&
    (nonEmptyChunks.length === 0 || (totalEntities === 0 && avgCharsPerPage < 25))
  ) {
    needsOcrReason =
      nonEmptyChunks.length === 0
        ? `No selectable text across ${chunks.length} page(s) — scanned PDF requires OCR`
        : `Low text density (${Math.round(avgCharsPerPage)} chars/page across ${chunks.length} pages) — scanned PDF requires OCR`;
    if (!warnings.includes(needsOcrReason)) {
      warnings.push(needsOcrReason);
    }
  }

  return {
    packageId,
    sourceName: fileName,
    spellsExtracted,
    subclassesExtracted,
    monstersExtracted,
    facilitiesExtracted,
    itemsExtracted,
    tablesExtracted,
    detectedHomebrewRules,
    rawChunks: nonEmptyChunks,
    pagesProcessed: chunks.length,
    lastCompletedPage: (options?.resumeFromPage ?? 0) + chunks.length,
    needsOcrReason,
    warnings,
  };
}
