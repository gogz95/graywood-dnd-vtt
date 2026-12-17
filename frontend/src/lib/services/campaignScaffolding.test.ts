import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { compendiumDb } from '$lib/db/compendiumDb';
import { resetBackendHealth } from '$lib/network/backendHealth';
import {
  REQUIRED_CAMPAIGN_SUBDIRS,
  loadPersistedScaffold,
  scaffoldDirectoryHandle,
  validateCampaignDirectoryPath,
  verifyAndScaffoldCampaignPath,
  type DirectoryHandleLike,
} from './campaignScaffolding';

function createMemoryDirHandle(name: string): DirectoryHandleLike & {
  children: Map<string, ReturnType<typeof createMemoryDirHandle>>;
} {
  const children = new Map<string, ReturnType<typeof createMemoryDirHandle>>();
  return {
    name,
    children,
    async getDirectoryHandle(seg: string, options?: { create?: boolean }) {
      const existing = children.get(seg);
      if (existing) return existing;
      if (options?.create) {
        const created = createMemoryDirHandle(seg);
        children.set(seg, created);
        return created;
      }
      const err = new Error(`Directory not found: ${seg}`);
      err.name = 'NotFoundError';
      throw err;
    },
  };
}

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe('campaignScaffolding service', () => {
  beforeEach(async () => {
    const storage = createMemoryStorage();
    vi.stubGlobal('localStorage', storage);
    vi.stubGlobal('window', {
      localStorage: storage,
      dispatchEvent: () => true,
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    resetBackendHealth();
    await compendiumDb.monsters.clear();
    await compendiumDb.spells.clear();
    await compendiumDb.items.clear();
    await compendiumDb.rules.clear();
    await compendiumDb.campaignFlags.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('validates Windows and POSIX paths and rejects empty, traversal, and illegal chars', () => {
    expect(validateCampaignDirectoryPath('   ')).toEqual({
      valid: false,
      error: 'Enter a campaign directory path or click Browse…',
    });
    expect(validateCampaignDirectoryPath('../outside').valid).toBe(false);
    expect(validateCampaignDirectoryPath('E:\\Campaigns\\Bad*Name').valid).toBe(false);
    expect(validateCampaignDirectoryPath('E:\\Campaigns\\TestVault\\')).toEqual({
      valid: true,
      normalized: 'E:\\Campaigns\\TestVault',
    });
    expect(validateCampaignDirectoryPath('/home/dm/graywood/')).toEqual({
      valid: true,
      normalized: '/home/dm/graywood',
    });
  });

  it('scaffolds all 7 subdirectories through a DirectoryHandle and detects existing ones on rerun', async () => {
    const root = createMemoryDirHandle('TestVault');

    const first = await scaffoldDirectoryHandle(root);
    expect(first.mode).toBe('fs_access');
    expect(first.root_path).toBe('TestVault');
    expect(first.subdirs.map((s) => s.path)).toEqual([...REQUIRED_CAMPAIGN_SUBDIRS]);
    expect(first.subdirs.every((s) => s.created && !s.existed)).toBe(true);

    const ingest = root.children.get('Ingest');
    expect(ingest?.children.has('Source material')).toBe(true);
    expect(ingest?.children.has('Image')).toBe(true);
    expect(ingest?.children.has('Audio')).toBe(true);
    expect(ingest?.children.has('Video')).toBe(true);
    expect(root.children.has('maps')).toBe(true);
    expect(root.children.has('tokens')).toBe(true);
    expect(root.children.has('audio')).toBe(true);

    const second = await scaffoldDirectoryHandle(root);
    expect(second.subdirs.every((s) => s.existed && !s.created)).toBe(true);
  });

  it('falls back cleanly when backend returns 503 offline, seeds SRD when checked, and persists across reload', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ error: 'backend_offline' }), {
        status: 503,
        headers: { 'content-type': 'application/json' },
      });

    try {
      const res1 = await verifyAndScaffoldCampaignPath('E:\\Campaigns\\TestVault', {
        seedSrd: true,
      });

      expect(res1.report.mode).toBe('browser_local');
      expect(res1.report.subdirs).toHaveLength(7);
      expect(res1.report.subdirs.every((s) => s.created)).toBe(true);
      expect(res1.srd?.seeded).toBe(true);
      expect(await compendiumDb.monsters.count()).toBeGreaterThan(0);
      expect(await compendiumDb.spells.count()).toBeGreaterThan(0);
      expect(await compendiumDb.items.count()).toBeGreaterThan(0);

      const persisted = loadPersistedScaffold();
      expect(persisted.rootPath).toBe('E:\\Campaigns\\TestVault');
      expect(persisted.seedSrd).toBe(true);
      expect(persisted.report?.subdirs).toHaveLength(7);

      // Rerun with seedSrd: false preserves persisted toggle and marks subdirs as existed
      resetBackendHealth();
      const res2 = await verifyAndScaffoldCampaignPath('E:\\Campaigns\\TestVault', {
        seedSrd: false,
      });
      expect(res2.srd).toBeNull();
      expect(res2.report.subdirs.every((s) => s.existed && !s.created)).toBe(true);
      expect(loadPersistedScaffold().seedSrd).toBe(false);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
