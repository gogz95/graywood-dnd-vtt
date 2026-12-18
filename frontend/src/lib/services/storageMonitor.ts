// src/lib/services/storageMonitor.ts
// IndexedDB Quota Monitor & Storage Health Diagnostics
// Coordinates storage warnings via systemBus and provides cleanup optimizations

import { systemBus } from './systemBus';
import { mapsDb } from '../db/mapsDb';
import { compendiumDb } from '../db/compendiumDb';
import { journalDb } from '../db/journalDb';

export const STORAGE_WARN_THRESHOLD_PERCENT = 80;

export type StoragePersistenceStatus = 'granted' | 'denied' | 'unsupported';

export interface StorageEstimateResult {
  usageBytes: number;
  quotaBytes: number;
  usagePercent: number;
}

export interface StorageHealthReport {
  estimate: StorageEstimateResult;
  persisted: boolean;
  persistenceStatus: StoragePersistenceStatus;
  shouldWarn: boolean;
  warningReason: 'quota_tight' | 'persistence_denied' | 'both' | null;
  message: string | null;
}

export interface StorageBreakdownResult {
  estimate: StorageEstimateResult;
  mapsCount: number;
  atlasCount: number;
  journalCount: number;
  monstersCount: number;
  spellsCount: number;
}

export async function requestPersistentStorage(): Promise<{
  persisted: boolean;
  status: StoragePersistenceStatus;
}> {
  if (typeof navigator === 'undefined' || !navigator.storage) {
    return { persisted: false, status: 'unsupported' };
  }
  try {
    if (typeof navigator.storage.persisted === 'function') {
      const already = await navigator.storage.persisted();
      if (already) {
        return { persisted: true, status: 'granted' };
      }
    }
    if (typeof navigator.storage.persist === 'function') {
      const granted = await navigator.storage.persist();
      return { persisted: Boolean(granted), status: granted ? 'granted' : 'denied' };
    }
    return { persisted: false, status: 'unsupported' };
  } catch {
    return { persisted: false, status: 'unsupported' };
  }
}

export async function evaluateStorageHealth(options?: {
  requestPersist?: boolean;
  warnThresholdPercent?: number;
}): Promise<StorageHealthReport> {
  const threshold = options?.warnThresholdPercent ?? STORAGE_WARN_THRESHOLD_PERCENT;
  const estimate = await getStorageEstimate();

  let persistenceStatus: StoragePersistenceStatus = 'unsupported';
  let persisted = false;

  if (options?.requestPersist !== false) {
    const res = await requestPersistentStorage();
    persisted = res.persisted;
    persistenceStatus = res.status;
  } else if (typeof navigator !== 'undefined' && navigator.storage?.persisted) {
    try {
      persisted = await navigator.storage.persisted();
      persistenceStatus = persisted ? 'granted' : 'denied';
    } catch {
      persistenceStatus = 'unsupported';
    }
  }

  const isQuotaTight = estimate.usagePercent >= threshold;
  const isPersistenceDenied = persistenceStatus === 'denied';
  const shouldWarn = isQuotaTight || isPersistenceDenied;

  let warningReason: StorageHealthReport['warningReason'] = null;
  let message: string | null = null;
  if (isQuotaTight && isPersistenceDenied) {
    warningReason = 'both';
    message = `Browser storage is at ${estimate.usagePercent.toFixed(0)}% capacity and eviction protection was denied. Export a campaign backup soon.`;
  } else if (isQuotaTight) {
    warningReason = 'quota_tight';
    message = `Browser storage is ${estimate.usagePercent.toFixed(0)}% full. Export a campaign backup or prune unused maps.`;
  } else if (isPersistenceDenied) {
    warningReason = 'persistence_denied';
    message =
      'Browser storage is marked evictable under disk pressure (persistent storage not granted). Keep regular campaign backups.';
  }

  if (shouldWarn) {
    systemBus.emit('STORAGE_QUOTA_WARNING', {
      usageBytes: estimate.usageBytes,
      quotaBytes: estimate.quotaBytes,
      usagePercent: estimate.usagePercent,
      persisted,
      warningReason,
      message,
    });
  }

  return {
    estimate,
    persisted,
    persistenceStatus,
    shouldWarn,
    warningReason,
    message,
  };
}

export async function getStorageEstimate(): Promise<StorageEstimateResult> {
  if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.estimate) {
    try {
      const { usage = 0, quota = 0 } = await navigator.storage.estimate();
      const usagePercent = quota > 0 ? (usage / quota) * 100 : 0;

      if (usagePercent >= 80) {
        systemBus.emit('STORAGE_QUOTA_WARNING', {
          usageBytes: usage,
          quotaBytes: quota,
          usagePercent,
        });
      }

      return {
        usageBytes: usage,
        quotaBytes: quota,
        usagePercent,
      };
    } catch {
      // ignore
    }
  }

  return {
    usageBytes: 0,
    quotaBytes: 0,
    usagePercent: 0,
  };
}

export async function getStorageBreakdown(): Promise<StorageBreakdownResult> {
  const estimate = await getStorageEstimate();
  const [mapsCount, atlasCount, journalCount, monstersCount, spellsCount] = await Promise.all([
    mapsDb.tacticalMaps.count().catch(() => 0),
    mapsDb.atlasMaps.count().catch(() => 0),
    journalDb.journals.count().catch(() => 0),
    compendiumDb.monsters.count().catch(() => 0),
    compendiumDb.spells.count().catch(() => 0),
  ]);

  return {
    estimate,
    mapsCount,
    atlasCount,
    journalCount,
    monstersCount,
    spellsCount,
  };
}

export async function optimizeStorage(): Promise<{ freedItems: number }> {
  let freed = 0;

  try {
    // 1. Clean unlinked/empty texture blobs or orphan tokens
    const maps = await mapsDb.tacticalMaps.toArray();
    for (const map of maps) {
      if (map.tokens && map.tokens.length > 0) {
        const validTokens = map.tokens.filter((t) => t && t.tokenId);
        if (validTokens.length !== map.tokens.length) {
          await mapsDb.tacticalMaps.update(map.id, { tokens: validTokens, updatedAt: Date.now() });
          freed++;
        }
      }
    }

    // 2. Clean temporary caches in browser cache storage if available
    if (typeof caches !== 'undefined') {
      const cacheNames = await caches.keys();
      for (const name of cacheNames) {
        if (name.includes('temp') || name.includes('preview')) {
          await caches.delete(name);
          freed++;
        }
      }
    }
  } catch {
    // ignore cleanup errors
  }

  return { freedItems: freed };
}
