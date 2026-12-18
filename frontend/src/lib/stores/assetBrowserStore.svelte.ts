// src/lib/stores/assetBrowserStore.svelte.ts
// Asynchronous non-blocking campaign image asset store and indexer

import { apiFetch } from '../network/backendHealth';

export type AssetCategory = 'all' | 'map' | 'token' | 'prop' | 'handout';

export interface CampaignAsset {
  id: string;
  name: string;
  filename: string;
  relative_path: string;
  url: string;
  category: 'map' | 'token' | 'prop' | 'handout';
  size_bytes: number;
  extension: string;
}

function normalizeBrowseEntry(entry: unknown): CampaignAsset | null {
  if (typeof entry === 'string') {
    const cleanRel = entry.trim().replace(/^\/+/, '').replace(/\\/g, '/');
    if (!cleanRel) return null;
    const parts = cleanRel.split('/');
    const filename = parts[parts.length - 1] || cleanRel;
    const dotIdx = filename.lastIndexOf('.');
    const extension = dotIdx >= 0 ? filename.slice(dotIdx + 1).toLowerCase() : '';
    const name = dotIdx > 0 ? filename.slice(0, dotIdx) : filename;
    const lower = cleanRel.toLowerCase();
    const category: CampaignAsset['category'] = lower.includes('token')
      ? 'token'
      : lower.includes('prop')
        ? 'prop'
        : lower.includes('handout')
          ? 'handout'
          : 'map';
    return {
      id: cleanRel,
      name,
      filename,
      relative_path: cleanRel,
      url: `/api/campaign/assets/${encodeURI(cleanRel)}`,
      category,
      size_bytes: 0,
      extension,
    };
  }

  if (entry && typeof entry === 'object') {
    const raw = entry as Partial<CampaignAsset>;
    const rel = String(raw.relative_path || raw.url || raw.filename || '').trim();
    const filename = String(raw.filename || rel.split('/').pop() || raw.name || '').trim();
    if (!filename && !rel) return null;
    const dotIdx = filename.lastIndexOf('.');
    const extension = String(raw.extension || (dotIdx >= 0 ? filename.slice(dotIdx + 1) : '')).toLowerCase();
    const cat = raw.category;
    const category: CampaignAsset['category'] =
      cat === 'map' || cat === 'token' || cat === 'prop' || cat === 'handout' ? cat : 'map';
    return {
      id: String(raw.id || rel || filename),
      name: String(raw.name || (dotIdx > 0 ? filename.slice(0, dotIdx) : filename)),
      filename,
      relative_path: rel || filename,
      url: String(raw.url || `/api/campaign/assets/${encodeURI(rel || filename)}`),
      category,
      size_bytes: typeof raw.size_bytes === 'number' ? raw.size_bytes : 0,
      extension,
    };
  }

  return null;
}

class AssetBrowserStore {
  isOpen = $state(false);
  isLoading = $state(false);
  assets = $state<CampaignAsset[]>([]);
  searchQuery = $state('');
  selectedCategory = $state<AssetCategory>('all');
  errorMessage = $state<string | null>(null);

  // Derived filtered asset list
  filteredAssets = $derived.by(() => {
    let list = this.assets;

    if (this.selectedCategory !== 'all') {
      list = list.filter((a) => a.category === this.selectedCategory);
    }

    if (this.searchQuery.trim()) {
      const q = this.searchQuery.toLowerCase().trim();
      list = list.filter(
        (a) =>
          a.name.toLowerCase().includes(q) ||
          a.filename.toLowerCase().includes(q) ||
          a.relative_path.toLowerCase().includes(q)
      );
    }

    return list;
  });

  categoryCounts = $derived.by(() => {
    const counts: Record<AssetCategory, number> = {
      all: this.assets.length,
      map: 0,
      token: 0,
      prop: 0,
      handout: 0,
    };
    for (const a of this.assets) {
      if (counts[a.category] !== undefined) {
        counts[a.category]++;
      }
    }
    return counts;
  });

  async refreshAssets() {
    this.isLoading = true;
    this.errorMessage = null;
    try {
      const res = await apiFetch('/api/campaign/assets/browse');
      if (!res) {
        this.errorMessage = 'Backend offline — local asset index unavailable';
      } else if (res.ok) {
        const data = await res.json();
        const rawList = Array.isArray(data) ? data : Array.isArray(data?.assets) ? data.assets : [];
        this.assets = rawList
          .map(normalizeBrowseEntry)
          .filter((a: CampaignAsset | null): a is CampaignAsset => a !== null);
      } else {
        this.errorMessage = `Failed to index assets: HTTP ${res.status}`;
      }
    } catch (err) {
      this.errorMessage = err instanceof Error ? err.message : 'Network error loading assets';
    } finally {
      this.isLoading = false;
    }
  }

  open() {
    this.isOpen = true;
    if (this.assets.length === 0) {
      this.refreshAssets().catch(() => {});
    }
  }

  close() {
    this.isOpen = false;
  }

  toggle() {
    if (this.isOpen) {
      this.close();
    } else {
      this.open();
    }
  }
}

export const assetBrowserStore = new AssetBrowserStore();
