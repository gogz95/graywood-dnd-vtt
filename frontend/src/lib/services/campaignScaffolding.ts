import { compendiumDb } from '$lib/db/compendiumDb';
import { apiFetch } from '$lib/network/backendHealth';
import { campaignDirectoryStore } from '$lib/stores/campaignDirectoryStore.svelte';
import {
  safeStorageGetItem,
  safeStorageSetItem,
} from '$lib/utils/safeStorage';

export const REQUIRED_CAMPAIGN_SUBDIRS = [
  'Ingest/Source material',
  'Ingest/Image',
  'Ingest/Audio',
  'Ingest/Video',
  'maps',
  'tokens',
  'audio',
] as const;

export type ScaffoldMode = 'backend' | 'fs_access' | 'browser_local';

export interface SubdirStatus {
  path: string;
  existed: boolean;
  created: boolean;
}

export interface TriagedFile {
  filename: string;
  destination: string;
}

export interface ScaffoldReport {
  root_path: string;
  subdirs: SubdirStatus[];
  triaged: TriagedFile[];
  triage_errors: string[];
  mode?: ScaffoldMode;
  srd_seeded?: boolean;
}

export interface SrdSeedSummary {
  seeded: boolean;
  monstersCount: number;
  spellsCount: number;
  itemsCount: number;
  rulesCount?: number;
  reason: string;
}

export interface ScaffoldResult {
  report: ScaffoldReport;
  srd: SrdSeedSummary | null;
}

export interface DirectoryHandleLike {
  name: string;
  getDirectoryHandle(
    name: string,
    options?: { create?: boolean }
  ): Promise<DirectoryHandleLike>;
}

const STORAGE_KEY_SCAFFOLD = 'vtt_campaign_scaffold';
const STORAGE_KEY_SEED_SRD = 'vtt_seed_srd';

export function validateCampaignDirectoryPath(
  rawPath: string
): { valid: true; normalized: string } | { valid: false; error: string } {
  const trimmed = rawPath.trim();
  if (!trimmed) {
    return {
      valid: false,
      error: 'Enter a campaign directory path or click Browse…',
    };
  }

  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    if (code === 0 || code < 32) {
      return {
        valid: false,
        error: 'Campaign directory path contains invalid control characters.',
      };
    }
  }

  const normalizedSlashes = trimmed.replace(/\\/g, '/');
  const segments = normalizedSlashes.split('/');
  if (segments.some((seg) => seg === '..')) {
    return {
      valid: false,
      error: 'Parent directory traversal ("..") is not allowed in campaign paths.',
    };
  }

  const withoutDrive = /^[A-Za-z]:[\\/]/.test(trimmed)
    ? trimmed.slice(2)
    : trimmed;
  if (/[*?"<>|:]/.test(withoutDrive)) {
    return {
      valid: false,
      error: 'Campaign directory path contains unsupported characters (* ? " < > | :).',
    };
  }

  const cleaned =
    trimmed.length > 3 ? trimmed.replace(/[\\/]+$/, '') : trimmed;
  return { valid: true, normalized: cleaned };
}

export async function scaffoldDirectoryHandle(
  dirHandle: DirectoryHandleLike
): Promise<ScaffoldReport> {
  const subdirs: SubdirStatus[] = [];

  for (const rel of REQUIRED_CAMPAIGN_SUBDIRS) {
    const parts = rel.split('/');
    let current = dirHandle;
    let existed = true;
    let created = false;

    for (const part of parts) {
      try {
        current = await current.getDirectoryHandle(part, { create: false });
      } catch (err: any) {
        const isNotFound =
          err?.name === 'NotFoundError' ||
          err?.message?.toLowerCase?.().includes('not found');
        if (!isNotFound) {
          throw err;
        }
        existed = false;
        current = await current.getDirectoryHandle(part, { create: true });
        created = true;
      }
    }

    subdirs.push({
      path: rel,
      existed: existed && !created,
      created,
    });
  }

  return {
    root_path: dirHandle.name,
    subdirs,
    triaged: [],
    triage_errors: [],
    mode: 'fs_access',
  };
}

export function loadPersistedScaffold(): {
  rootPath: string | null;
  report: ScaffoldReport | null;
  seedSrd: boolean;
} {
  const rawSeed = safeStorageGetItem(STORAGE_KEY_SEED_SRD);
  const seedSrd = rawSeed === null ? true : rawSeed === 'true';

  const rawScaffold = safeStorageGetItem(STORAGE_KEY_SCAFFOLD);
  if (rawScaffold) {
    try {
      const parsed = JSON.parse(rawScaffold) as ScaffoldReport;
      if (
        parsed &&
        typeof parsed.root_path === 'string' &&
        Array.isArray(parsed.subdirs)
      ) {
        return {
          rootPath: parsed.root_path,
          report: parsed,
          seedSrd,
        };
      }
    } catch {
      // Ignore corrupted local cache
    }
  }

  return {
    rootPath: campaignDirectoryStore.directoryPath,
    report: null,
    seedSrd,
  };
}

export async function persistScaffoldState(
  rootPath: string,
  report: ScaffoldReport,
  seedSrd: boolean
): Promise<void> {
  safeStorageSetItem(STORAGE_KEY_SCAFFOLD, JSON.stringify(report));
  safeStorageSetItem(STORAGE_KEY_SEED_SRD, String(seedSrd));

  if (typeof window !== 'undefined' && compendiumDb.campaignFlags) {
    await compendiumDb.campaignFlags.bulkPut([
      { key: 'campaignRootDir', value: rootPath },
      { key: 'campaignScaffold', value: report },
      { key: 'seedSrdBaseline', value: seedSrd },
    ]);
  }
}

export async function seedSrdBaselineIfRequested(
  seedSrd: boolean
): Promise<SrdSeedSummary | null> {
  safeStorageSetItem(STORAGE_KEY_SEED_SRD, String(seedSrd));
  if (!seedSrd) return null;

  const { seedSrdCompendiumIfEmpty } = await import('$lib/services/srdSeedService');
  const res = await seedSrdCompendiumIfEmpty();
  if (
    !res.seeded &&
    res.monstersCount + res.spellsCount + res.itemsCount === 0
  ) {
    throw new Error(
      res.reason || 'Failed to seed 5e SRD 5.1 Core Rules Baseline.'
    );
  }
  return res;
}

export async function verifyAndScaffoldCampaignPath(
  rawPath: string,
  options: { seedSrd: boolean; dirHandle?: DirectoryHandleLike | null }
): Promise<ScaffoldResult> {
  let report: ScaffoldReport;

  if (options.dirHandle) {
    report = await scaffoldDirectoryHandle(options.dirHandle);
  } else {
    const validation = validateCampaignDirectoryPath(rawPath);
    if (!validation.valid) {
      throw new Error(validation.error);
    }
    const cleanPath = validation.normalized;

    const res = await apiFetch('/api/campaign/directory/verify-scaffold', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        root_path: cleanPath,
        seed_srd: options.seedSrd,
      }),
    });

    if (res) {
      if (!res.ok) {
        let errMessage = `Directory verification failed (HTTP ${res.status})`;
        const rawText = await res.text();
        if (rawText) {
          try {
            const parsed = JSON.parse(rawText) as { error?: string };
            if (parsed?.error) errMessage = parsed.error;
          } catch {
            errMessage = rawText;
          }
        }
        throw new Error(errMessage);
      }

      const data = (await res.json()) as ScaffoldReport;
      report = {
        ...data,
        root_path: data.root_path || cleanPath,
        subdirs: Array.isArray(data.subdirs)
          ? data.subdirs
          : REQUIRED_CAMPAIGN_SUBDIRS.map((p) => ({
              path: p,
              existed: false,
              created: true,
            })),
        triaged: Array.isArray(data.triaged) ? data.triaged : [],
        triage_errors: Array.isArray(data.triage_errors)
          ? data.triage_errors
          : [],
        mode: 'backend',
      };
    } else {
      const prior = loadPersistedScaffold();
      const samePriorPath =
        prior.report?.root_path?.toLowerCase() === cleanPath.toLowerCase();
      const priorSet = new Set(
        samePriorPath
          ? (prior.report?.subdirs ?? [])
              .filter((s) => s.existed || s.created)
              .map((s) => s.path)
          : []
      );

      report = {
        root_path: cleanPath,
        subdirs: REQUIRED_CAMPAIGN_SUBDIRS.map((p) => ({
          path: p,
          existed: priorSet.has(p),
          created: !priorSet.has(p),
        })),
        triaged: [],
        triage_errors: [],
        mode: 'browser_local',
      };
    }
  }

  const srd = await seedSrdBaselineIfRequested(options.seedSrd);
  report = {
    ...report,
    srd_seeded: options.seedSrd,
  };

  campaignDirectoryStore.applyLocalDirectory(report.root_path, report.subdirs);
  await persistScaffoldState(report.root_path, report, options.seedSrd);

  return { report, srd };
}
