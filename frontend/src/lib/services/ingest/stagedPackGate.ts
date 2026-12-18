// frontend/src/lib/services/ingest/stagedPackGate.ts
// Strict validation & manual review gate for pack.manifest.json + entities.jsonl before live compendium promotion.

import { compendiumDb } from '../../db/compendiumDb';
import { notifyMonstersUpdated } from '../ingestPipeline';
import type {
  IngestItemStatus,
  LicenseTier,
  StagedEntityLine,
  StagedPackManifest,
  StagedReviewStatus,
} from './ingestTypes';

export const VALID_LICENSE_TIERS: readonly LicenseTier[] = [
  'SRD-5.1',
  'CC-BY-4.0',
  'OGL-1.0a',
  'USER_HOMEBREW',
  'RESTRICTED',
];

const VALID_ITEM_STATUSES: readonly IngestItemStatus[] = [
  'queued',
  'scanning',
  'processing',
  'done',
  'needs_ocr',
  'cancelled',
  'error',
];

const VALID_ENTITY_TYPES = new Set(['monster', 'spell', 'item', 'journal']);
const VALID_REVIEW_STATUSES = new Set<StagedReviewStatus>(['staged', 'approved', 'rejected']);

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function isNonNegativeInt(val: unknown): val is number {
  return typeof val === 'number' && Number.isInteger(val) && val >= 0;
}

export function validateStagedPackManifest(raw: unknown): {
  valid: boolean;
  errors: string[];
  manifest?: StagedPackManifest;
} {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { valid: false, errors: ['Invalid pack.manifest.json: malformed JSON'] };
    }
  }

  if (!isPlainObject(parsed)) {
    return { valid: false, errors: ['Invalid pack.manifest.json: root must be a JSON object'] };
  }

  const errors: string[] = [];

  if (parsed.schemaVersion !== 1) {
    errors.push('Invalid pack.manifest.json: schemaVersion must be 1');
  }
  if (typeof parsed.packId !== 'string' || parsed.packId.trim().length === 0) {
    errors.push('Invalid pack.manifest.json: packId must be a non-empty string');
  }
  if (typeof parsed.generatedAt !== 'string' || Number.isNaN(Date.parse(parsed.generatedAt))) {
    errors.push('Invalid pack.manifest.json: generatedAt must be a valid ISO timestamp');
  }
  if (!VALID_LICENSE_TIERS.includes(parsed.licenseTier as LicenseTier)) {
    errors.push(`Invalid pack.manifest.json: licenseTier must be one of ${VALID_LICENSE_TIERS.join(', ')}`);
  }

  if (!Array.isArray(parsed.sources)) {
    errors.push('Invalid pack.manifest.json: sources must be an array');
  } else {
    parsed.sources.forEach((src, index) => {
      if (!isPlainObject(src)) {
        errors.push(`Invalid pack.manifest.json: sources[${index}] must be an object`);
        return;
      }
      if (typeof src.name !== 'string' || src.name.trim().length === 0) {
        errors.push(`Invalid pack.manifest.json: sources[${index}].name must be a non-empty string`);
      }
      if (typeof src.source_hash !== 'string' || src.source_hash.trim().length < 8) {
        errors.push(`Invalid pack.manifest.json: sources[${index}].source_hash must be at least 8 characters`);
      }
      if (!VALID_ITEM_STATUSES.includes(src.status as IngestItemStatus)) {
        errors.push(`Invalid pack.manifest.json: sources[${index}].status is invalid`);
      }
    });
  }

  if (!isPlainObject(parsed.counts)) {
    errors.push('Invalid pack.manifest.json: counts object is required');
  } else {
    for (const key of ['monsters', 'spells', 'items', 'journals'] as const) {
      if (!isNonNegativeInt(parsed.counts[key])) {
        errors.push(`Invalid pack.manifest.json: counts.${key} must be a non-negative integer`);
      }
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: [],
    manifest: parsed as unknown as StagedPackManifest,
  };
}

export function validateStagedEntitiesJsonl(
  jsonl: string,
  manifest?: StagedPackManifest
): {
  valid: boolean;
  errors: string[];
  entities: StagedEntityLine[];
} {
  const errors: string[] = [];
  const entities: StagedEntityLine[] = [];
  const actualCounts = { monsters: 0, spells: 0, items: 0, journals: 0 };
  const manifestHashes = new Set((manifest?.sources ?? []).map((s) => s.source_hash));

  const rawLines = jsonl.split(/\r?\n/);
  rawLines.forEach((rawLine, idx) => {
    const trimmed = rawLine.trim();
    if (!trimmed) return;
    const lineNum = idx + 1;

    let obj: unknown;
    try {
      obj = JSON.parse(trimmed);
    } catch {
      errors.push(`Line ${lineNum}: malformed JSON`);
      return;
    }

    if (!isPlainObject(obj)) {
      errors.push(`Line ${lineNum}: entity must be a JSON object`);
      return;
    }

    if (typeof obj.entityType !== 'string' || !VALID_ENTITY_TYPES.has(obj.entityType)) {
      errors.push(`Line ${lineNum}: invalid entityType "${String(obj.entityType)}"`);
      return;
    }
    if (typeof obj.id !== 'string' || obj.id.trim().length === 0) {
      errors.push(`Line ${lineNum}: id must be a non-empty string`);
      return;
    }
    if (typeof obj.name !== 'string' || obj.name.trim().length === 0) {
      errors.push(`Line ${lineNum}: name must be a non-empty string`);
      return;
    }
    if (!isPlainObject(obj.data)) {
      errors.push(`Line ${lineNum}: data must be a JSON object`);
      return;
    }

    if (!isPlainObject(obj.provenance)) {
      errors.push(`Line ${lineNum}: provenance object is required`);
      return;
    }
    const prov = obj.provenance;
    if (typeof prov.source_hash !== 'string' || prov.source_hash.trim().length < 8) {
      errors.push(`Line ${lineNum}: provenance.source_hash must be at least 8 characters`);
      return;
    }
    if (typeof prov.page !== 'number' || !Number.isInteger(prov.page) || prov.page < 1) {
      errors.push(`Line ${lineNum}: provenance.page must be an integer >= 1`);
      return;
    }
    if (!VALID_LICENSE_TIERS.includes(prov.licenseTier as LicenseTier)) {
      errors.push(`Line ${lineNum}: provenance.licenseTier is invalid`);
      return;
    }
    if (
      manifest &&
      manifest.sources.length > 0 &&
      prov.source_hash !== 'compendium-export' &&
      !manifestHashes.has(prov.source_hash)
    ) {
      errors.push(`Line ${lineNum}: provenance.source_hash "${prov.source_hash}" is not declared in manifest sources`);
      return;
    }

    let reviewStatus: StagedReviewStatus = 'staged';
    if (obj.reviewStatus !== undefined) {
      if (!VALID_REVIEW_STATUSES.has(obj.reviewStatus as StagedReviewStatus)) {
        errors.push(`Line ${lineNum}: invalid reviewStatus "${String(obj.reviewStatus)}"`);
        return;
      }
      reviewStatus = obj.reviewStatus as StagedReviewStatus;
    }

    if (obj.entityType === 'monster') actualCounts.monsters++;
    else if (obj.entityType === 'spell') actualCounts.spells++;
    else if (obj.entityType === 'item') actualCounts.items++;
    else if (obj.entityType === 'journal') actualCounts.journals++;

    entities.push({
      entityType: obj.entityType as StagedEntityLine['entityType'],
      id: obj.id,
      name: obj.name,
      sourceBook: typeof obj.sourceBook === 'string' ? obj.sourceBook : undefined,
      packageId: typeof obj.packageId === 'string' ? obj.packageId : undefined,
      provenance: {
        source_hash: prov.source_hash,
        page: prov.page,
        licenseTier: prov.licenseTier as LicenseTier,
        sourceName: typeof prov.sourceName === 'string' ? prov.sourceName : undefined,
      },
      reviewStatus,
      data: obj.data,
    });
  });

  if (manifest) {
    for (const key of ['monsters', 'spells', 'items', 'journals'] as const) {
      if (actualCounts[key] !== manifest.counts[key]) {
        errors.push(
          `Count mismatch for ${key}: manifest declares ${manifest.counts[key]}, entities.jsonl contains ${actualCounts[key]}`
        );
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    entities,
  };
}

export async function promoteApprovedStagedEntities(entities: StagedEntityLine[]): Promise<{
  promoted: number;
  skippedStaged: number;
  rejectedRemoved: number;
  errors: string[];
}> {
  let promoted = 0;
  let skippedStaged = 0;
  let rejectedRemoved = 0;
  const errors: string[] = [];

  for (const entity of entities) {
    const status = entity.reviewStatus ?? 'staged';

    if (status === 'staged') {
      skippedStaged++;
      continue;
    }

    if (status === 'rejected') {
      try {
        if (entity.entityType === 'monster') {
          const existing = await compendiumDb.monsters.get(entity.id);
          if (existing?.origin === 'USER_IMPORT') {
            await compendiumDb.monsters.delete(entity.id);
            rejectedRemoved++;
          }
        } else if (entity.entityType === 'spell') {
          const existing = await compendiumDb.spells.get(entity.id);
          if (existing?.origin === 'USER_IMPORT') {
            await compendiumDb.spells.delete(entity.id);
            rejectedRemoved++;
          }
        } else if (entity.entityType === 'item') {
          const existing = await compendiumDb.items.get(entity.id);
          if (existing?.origin === 'USER_IMPORT') {
            await compendiumDb.items.delete(entity.id);
            rejectedRemoved++;
          }
        } else if (entity.entityType === 'journal') {
          const existing = await compendiumDb.journal.get(entity.id);
          if (existing) {
            await compendiumDb.journal.delete(entity.id);
            rejectedRemoved++;
          }
        }
      } catch (err: any) {
        errors.push(`Failed removing rejected ${entity.entityType} "${entity.name}": ${err?.message || String(err)}`);
      }
      continue;
    }

    // status === 'approved' — enforce provenance before promotion
    if (
      !entity.provenance ||
      typeof entity.provenance.source_hash !== 'string' ||
      entity.provenance.source_hash.trim().length < 8 ||
      !Number.isInteger(entity.provenance.page) ||
      entity.provenance.page < 1 ||
      !VALID_LICENSE_TIERS.includes(entity.provenance.licenseTier)
    ) {
      errors.push(`Rejected promotion for "${entity.name}": incomplete or invalid provenance`);
      continue;
    }

    const provenanceAnchor = {
      source: entity.sourceBook || entity.provenance.sourceName || 'Pack',
      page: entity.provenance.page,
    };

    try {
      if (entity.entityType === 'monster') {
        await compendiumDb.monsters.put({
          ...(entity.data as any),
          id: entity.id,
          name: entity.name,
          sourceBook: entity.sourceBook || provenanceAnchor.source,
          packageId: entity.packageId || 'staged-pack',
          origin: 'USER_IMPORT',
          provenance: provenanceAnchor,
        });
        promoted++;
      } else if (entity.entityType === 'spell') {
        await compendiumDb.spells.put({
          ...(entity.data as any),
          id: entity.id,
          name: entity.name,
          sourceBook: entity.sourceBook || provenanceAnchor.source,
          packageId: entity.packageId || 'staged-pack',
          origin: 'USER_IMPORT',
          provenance: provenanceAnchor,
        });
        promoted++;
      } else if (entity.entityType === 'item') {
        await compendiumDb.items.put({
          ...(entity.data as any),
          id: entity.id,
          name: entity.name,
          sourceBook: entity.sourceBook || provenanceAnchor.source,
          packageId: entity.packageId || 'staged-pack',
          origin: 'USER_IMPORT',
          provenance: provenanceAnchor,
        });
        promoted++;
      } else if (entity.entityType === 'journal') {
        await compendiumDb.journal.put({
          ...(entity.data as any),
          id: entity.id,
          title: entity.name,
          sourceBook: entity.sourceBook || provenanceAnchor.source,
          packageId: entity.packageId || 'staged-pack',
        });
        promoted++;
      }
    } catch (err: any) {
      errors.push(`Failed promoting ${entity.entityType} "${entity.name}": ${err?.message || String(err)}`);
    }
  }

  if (promoted > 0 || rejectedRemoved > 0) {
    await notifyMonstersUpdated();
  }

  return { promoted, skippedStaged, rejectedRemoved, errors };
}
