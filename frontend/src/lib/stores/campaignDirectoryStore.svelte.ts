// src/lib/stores/campaignDirectoryStore.svelte.ts
// Svelte 5 Rune-based Campaign Directory Storage & Unified Asset Pipeline Store

import { compendiumDb } from '../db/compendiumDb';
import { apiFetch } from '../network/backendHealth';
import {
  safeStorageGetItem,
  safeStorageRemoveItem,
  safeStorageSetItem,
} from '../utils/safeStorage';

export interface SubfolderStats {
  name: string;
  path: string;
  file_count: number;
}

export interface CampaignDirInfo {
  root_path: string;
  name: string;
  subfolders: SubfolderStats[];
}

const STORAGE_KEY_PATH = 'vtt_campaign_directory_path';
const STORAGE_KEY_INFO = 'vtt_campaign_directory_info';

class CampaignDirectoryStore {
  directoryPath = $state<string | null>(null);
  dirInfo = $state<CampaignDirInfo | null>(null);
  isLoading = $state(false);
  errorMessage = $state<string | null>(null);
  activeAssetList = $state<string[]>([]);

  isConfigured = $derived(!!this.directoryPath);
  mapsStats = $derived(this.dirInfo?.subfolders.find((s) => s.name === 'maps') ?? null);
  audioStats = $derived(this.dirInfo?.subfolders.find((s) => s.name === 'audio') ?? null);
  compendiumsStats = $derived(this.dirInfo?.subfolders.find((s) => s.name === 'compendiums') ?? null);
  tokensStats = $derived(this.dirInfo?.subfolders.find((s) => s.name === 'tokens') ?? null);
  mapFiles = $derived(
    this.activeAssetList.filter((f) => {
      const lower = f.toLowerCase();
      return (
        lower.startsWith('maps/') ||
        lower.startsWith('maps\\') ||
        lower.endsWith('.dd2vtt') ||
        lower.endsWith('.uvtt') ||
        lower.endsWith('.png') ||
        lower.endsWith('.webp') ||
        lower.endsWith('.jpg') ||
        lower.endsWith('.jpeg') ||
        lower.endsWith('.ds') ||
        lower.endsWith('.geojson')
      );
    })
  );
  audioFiles = $derived(
    this.activeAssetList.filter((f) => {
      const lower = f.toLowerCase();
      return (
        lower.startsWith('audio/') ||
        lower.startsWith('audio\\') ||
        lower.endsWith('.mp3') ||
        lower.endsWith('.ogg') ||
        lower.endsWith('.wav') ||
        lower.endsWith('.m4a') ||
        lower.endsWith('.flac') ||
        lower.endsWith('.webm')
      );
    })
  );
  journalFiles = $derived(
    this.activeAssetList.filter((f) => {
      const lower = f.toLowerCase();
      return (
        lower.startsWith('journal/') ||
        lower.startsWith('journal\\') ||
        lower.endsWith('.md') ||
        lower.endsWith('.markdown') ||
        lower.endsWith('.txt')
      );
    })
  );

  constructor() {
    this.hydrateFromStorage();
    this.refresh();
  }

  private hydrateFromStorage() {
    const storedPath = safeStorageGetItem(STORAGE_KEY_PATH);
    if (storedPath) this.directoryPath = storedPath;

    const storedInfo = safeStorageGetItem(STORAGE_KEY_INFO);
    if (storedInfo) {
      try {
        const parsed = JSON.parse(storedInfo);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          this.dirInfo = parsed as CampaignDirInfo;
        }
      } catch (err) {
        console.warn('[campaignDirectoryStore] Ignoring corrupted cached dirInfo:', err);
      }
    }
  }

  async initFromDexie(): Promise<void> {
    if (typeof window === 'undefined') return;
    try {
      if (compendiumDb.campaignFlags) {
        const rootDirFlag = await compendiumDb.campaignFlags.get('campaignRootDir');
        if (rootDirFlag && typeof rootDirFlag.value === 'string' && rootDirFlag.value.trim() !== '') {
          if (!this.directoryPath) {
            this.directoryPath = rootDirFlag.value.trim();
          }
        }
      }
    } catch (err) {
      console.warn('[campaignDirectoryStore] Dexie initFromDexie fallback:', err);
    }
  }

  private persist() {
    if (this.directoryPath) {
      safeStorageSetItem(STORAGE_KEY_PATH, this.directoryPath);
    } else {
      safeStorageRemoveItem(STORAGE_KEY_PATH);
    }

    if (this.dirInfo) {
      try {
        safeStorageSetItem(STORAGE_KEY_INFO, JSON.stringify(this.dirInfo));
      } catch (err) {
        console.warn('[campaignDirectoryStore] Failed persisting dirInfo:', err);
      }
    } else {
      safeStorageRemoveItem(STORAGE_KEY_INFO);
    }

    if (typeof window !== 'undefined' && compendiumDb.campaignFlags) {
      if (this.directoryPath) {
        compendiumDb.campaignFlags.put({ key: 'campaignRootDir', value: this.directoryPath }).catch(() => {});
      }
    }
  }

  async checkHealth(): Promise<{ accessible: boolean; path?: string | null }> {
    if (typeof window === 'undefined') return { accessible: false };
    try {
      const res = await apiFetch('/api/campaign/directory/status');
      if (res && res.ok) {
        const data = await res.json();
        return { accessible: !!data.accessible, path: data.path };
      }
      return { accessible: false };
    } catch {
      return { accessible: false };
    }
  }

  async refresh(): Promise<void> {
    if (typeof window === 'undefined') return;
    await this.initFromDexie();
    try {
      const statusRes = await apiFetch('/api/campaign/directory/status');
      if (!statusRes) {
        return;
      }
      if (statusRes.ok) {
        const status = await statusRes.json();
        if (status.accessible && status.path) {
          this.directoryPath = status.path;
          this.persist();
          return;
        } else if (this.directoryPath) {
          await this.setDirectory(this.directoryPath);
          return;
        }
      }

      const res = await apiFetch('/api/campaign/directory/current');
      if (res && res.ok) {
        const data = await res.json();
        if (data?.root_path || data?.path) {
          const p = data.root_path ?? data.path;
          this.directoryPath = p;
          this.persist();
        } else if (this.directoryPath) {
          await this.setDirectory(this.directoryPath);
        }
      }
    } catch (err) {
      console.warn('[campaignDirectoryStore] Refresh falling back to cached directory state:', err);
    }
    await this.loadAssetList();
  }

  async loadAssetList(): Promise<string[]> {
    if (typeof window === 'undefined') return [];
    try {
      const res = await apiFetch('/api/campaign/assets');
      if (res && res.ok) {
        const files: string[] = await res.json();
        this.activeAssetList = files;
        return files;
      }
    } catch (err) {
      console.warn('[campaignDirectoryStore] Asset list fetch fallback:', err);
    }
    return this.activeAssetList;
  }

  async refreshAssets(): Promise<string[]> {
    await this.refresh();
    const assets = await this.loadAssetList();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('vtt:campaign-assets-refreshed', { detail: { assets } })
      );
      window.dispatchEvent(new CustomEvent('vtt:maps-updated'));
    }
    return assets;
  }

  async selectDirectory(): Promise<CampaignDirInfo | string | null> {
    this.isLoading = true;
    this.errorMessage = null;

    try {
      const win = typeof window !== 'undefined' ? (window as any) : {};
      let dialog = win.__TAURI__?.dialog ?? win.__TAURI_PLUGIN_DIALOG__;
      if (!dialog) {
        try {
          const mod = '@tauri-apps/plugin-dialog';
          dialog = await import(/* @vite-ignore */ mod);
        } catch (err) {
          console.warn('[campaignDirectoryStore] Tauri dialog module unavailable:', err);
        }
      }

      if (dialog && typeof dialog.open === 'function') {
        const selected = await dialog.open({
          directory: true,
          multiple: false,
          title: 'Select Campaign Directory',
        });

        if (!selected) {
          return null;
        }

        const selectedPath = Array.isArray(selected) ? selected[0] : selected;
        if (typeof selectedPath === 'string' && selectedPath.trim()) {
          const cleanPath = selectedPath.trim();
          const info = await this.setDirectory(cleanPath);
          return info ?? cleanPath;
        }
        return null;
      }

      const res = await apiFetch('/api/campaign/directory/select', {
        method: 'POST',
        timeoutMs: 60_000,
      });

      if (!res) {
        return null;
      }

      if (!res.ok) {
        throw new Error(`Failed to select directory: HTTP ${res.status}`);
      }

      const data: any = await res.json();
      if (!data) return null;

      if (typeof data === 'string') {
        const cleanPath = data.trim();
        if (cleanPath) {
          const info = await this.setDirectory(cleanPath);
          return info ?? cleanPath;
        }
        return null;
      }

      const pathStr = data.root_path ?? data.path ?? data.directoryPath;
      if (pathStr) {
        this.dirInfo = data.root_path ? data : {
          root_path: pathStr,
          name: pathStr.split(/[\\/]/).filter(Boolean).pop() || 'Campaign',
          subfolders: data.subfolders ?? [],
        };
        this.directoryPath = pathStr;
        this.persist();
        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('vtt:campaign-directory-changed', { detail: this.dirInfo })
          );
        }
        return this.dirInfo;
      }
      return null;
    } catch (err: any) {
      console.error('[FolderPicker]', err);
      this.errorMessage = err?.message || 'Error selecting folder';
      return null;
    } finally {
      this.isLoading = false;
    }
  }

  applyLocalDirectory(
    rootPath: string,
    subdirs?: Array<{ path: string }>
  ): CampaignDirInfo {
    const cleanPath = rootPath.trim();
    const subfolders: SubfolderStats[] = (subdirs ?? []).map((s) => ({
      name: s.path,
      path: s.path,
      file_count: 0,
    }));
    const cleanInfo: CampaignDirInfo = {
      root_path: cleanPath,
      name: cleanPath.split(/[\\/]/).filter(Boolean).pop() || 'Campaign',
      subfolders,
    };
    this.dirInfo = cleanInfo;
    this.directoryPath = cleanPath;
    this.errorMessage = null;
    this.persist();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('vtt:campaign-directory-changed', { detail: cleanInfo })
      );
    }
    return cleanInfo;
  }

  async setDirectory(path: string): Promise<CampaignDirInfo | null> {
    this.isLoading = true;
    this.errorMessage = null;

    try {
      const res = await apiFetch('/api/campaign/directory/set', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path }),
      });

      if (!res) {
        return this.applyLocalDirectory(path);
      }

      if (!res.ok) {
        throw new Error(`Failed to set directory: HTTP ${res.status}`);
      }

      const data: any = await res.json();
      const resolvedPath = data?.root_path || data?.path || path;
      const cleanInfo: CampaignDirInfo = data?.root_path
        ? data
        : {
            root_path: resolvedPath,
            name: resolvedPath.split(/[\\/]/).filter(Boolean).pop() || 'Campaign',
            subfolders: data?.subfolders ?? [],
          };
      this.dirInfo = cleanInfo;
      this.directoryPath = resolvedPath;
      this.persist();
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('vtt:campaign-directory-changed', { detail: cleanInfo })
        );
      }
      return cleanInfo;
    } catch (err: any) {
      this.errorMessage = err?.message || 'Error setting directory';
      return null;
    } finally {
      this.isLoading = false;
    }
  }

  getAssetUrl(subfolder: 'maps' | 'audio' | 'compendiums' | 'tokens' | 'journal' | string, filename: string): string {
    return `/api/campaign/assets/${subfolder}/${encodeURIComponent(filename)}`;
  }

  async saveAsset(
    subfolder: 'maps' | 'audio' | 'compendiums' | 'tokens' | 'journal' | string,
    filename: string,
    dataBase64: string
  ): Promise<{ success: boolean; url?: string; error?: string }> {
    try {
      const res = await fetch('/api/campaign/assets/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subfolder, filename, data_base64: dataBase64 }),
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || res.statusText);
      }

      const result = await res.json();
      await this.refresh();
      return result;
    } catch (err: any) {
      return { success: false, error: err?.message || 'Failed to save asset' };
    }
  }

  async exportCampaignBundle(outputPath?: string): Promise<{ success: boolean; message: string; archive_path?: string; error?: string }> {
    this.isLoading = true;
    try {
      const res = await fetch('/api/campaign/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ output_path: outputPath || null }),
      });

      if (!res.ok) {
        const errText = await res.text();
        throw new Error(errText || res.statusText);
      }

      const data = await res.json();
      return { success: true, message: data.message, archive_path: data.archive_path };
    } catch (err: any) {
      return { success: false, message: 'Export failed', error: err?.message || 'Export error' };
    } finally {
      this.isLoading = false;
    }
  }

  async importCampaignBundle(
    opts: { archivePath?: string; archiveBase64?: string; targetCampaignName?: string; targetDirectory?: string }
  ): Promise<{ success: boolean; message: string; active_campaign_dir?: string; error?: string }> {
    this.isLoading = true;
    try {
      const res = await fetch('/api/campaign/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          archive_path: opts.archivePath || null,
          archive_base64: opts.archiveBase64 || null,
          target_campaign_name: opts.targetCampaignName || null,
          target_directory: opts.targetDirectory || null,
        }),
      });

      if (!res.ok) {
        const errText = await res.text();
        throw new Error(errText || res.statusText);
      }

      const data = await res.json();
      if (data.active_campaign_dir) {
        this.directoryPath = data.active_campaign_dir;
        this.persist();
      }
      await this.refresh();
      return { success: true, message: data.message, active_campaign_dir: data.active_campaign_dir };
    } catch (err: any) {
      return { success: false, message: 'Import failed', error: err?.message || 'Import error' };
    } finally {
      this.isLoading = false;
    }
  }
}

export const campaignDirectoryStore = new CampaignDirectoryStore();
