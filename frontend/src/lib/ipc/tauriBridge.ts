import type { ActiveCombatant, MonsterStatBlock } from '../../types/combat';
import { apiFetch } from '../network/backendHealth';

export interface SpawnCombatantPayload {
  encounter_id: string;
  monster_compendium_id: string;
  custom_name?: string;
  initiative?: number;
  canvas_x: number;
  canvas_y: number;
}

export interface SpawnCombatantResult {
  combatant: ActiveCombatant;
  token_id: string;
  canvas_x: number;
  canvas_y: number;
}

export interface ExportArchiveResult {
  success: boolean;
  message: string;
  archive_path: string;
}

function isTauriEnvironment(): boolean {
  return typeof window !== 'undefined' && ('__TAURI_INTERNALS__' in window || '__TAURI__' in window);
}

/**
 * Spawns a monster onto the tactical battle mat canvas, persists it in SQLite `active_combatants`,
 * maps AC/HP/multiattack, and triggers real-time WebSocket broadcast.
 * Uses native Tauri IPC if running in desktop app, or falls back to REST API over LAN.
 */
export async function spawnCombatantToken(
  payload: SpawnCombatantPayload
): Promise<SpawnCombatantResult> {
  if (isTauriEnvironment()) {
    try {
      const tauri = (window as unknown as { __TAURI__?: { core?: { invoke: (cmd: string, args: unknown) => Promise<SpawnCombatantResult> } } }).__TAURI__;
      if (tauri?.core?.invoke) {
        return await tauri.core.invoke('spawn_combatant_token', payload);
      }
    } catch (ipcErr) {
      console.warn('Tauri IPC failed, falling back to REST endpoint:', ipcErr);
    }
  }

  // REST API fallback for web browser & LAN mobile clients
  const response = await fetch('/api/encounter/spawn_token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Failed to spawn combatant token: ${errorText}`);
  }

  return (await response.json()) as SpawnCombatantResult;
}

/**
 * Packages the campaign SQLite database, asset directory, and metadata
 * into a compressed `.zip` archive file for disaster recovery.
 */
export async function exportCampaignArchive(
  outputPath?: string
): Promise<ExportArchiveResult> {
  if (isTauriEnvironment()) {
    try {
      const tauri = (window as unknown as { __TAURI__?: { core?: { invoke: (cmd: string, args: unknown) => Promise<string> } } }).__TAURI__;
      if (tauri?.core?.invoke) {
        const msg = await tauri.core.invoke('export_campaign_archive', {
          path: outputPath ?? 'campaign_backup.zip',
        });
        return {
          success: true,
          message: msg,
          archive_path: outputPath ?? 'campaign_backup.zip',
        };
      }
    } catch (ipcErr) {
      console.warn('Tauri IPC failed, falling back to REST endpoint:', ipcErr);
    }
  }

  // REST API fallback
  const response = await fetch('/api/campaign/export', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      output_path: outputPath,
    }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Failed to export campaign archive: ${errorText}`);
  }

  return (await response.json()) as ExportArchiveResult;
}

export interface SaveMapVectorGeometryPayload {
  map_id: string;
  name: string;
  grid_size: number;
  walls: Array<{
    id: string;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    blocks_light?: boolean;
    blocks_movement?: boolean;
  }>;
}

/**
 * Opens a native OS file-selection dialog (desktop) with a browser `<input>`
 * fallback. Returns the selected path, or an empty string when cancelled.
 */
export async function openFileDialog(): Promise<string> {
  if (isTauriEnvironment()) {
    try {
      const tauri = (window as unknown as { __TAURI__?: { core?: { invoke: (cmd: string, args?: unknown) => Promise<string> } } }).__TAURI__;
      if (tauri?.core?.invoke) {
        return await tauri.core.invoke('open_file_dialog');
      }
    } catch (ipcErr) {
      console.warn('Tauri IPC open_file_dialog failed, falling back to browser picker:', ipcErr);
    }
  }

  // Browser fallback: hidden file input so web/LAN surfaces keep working.
  return await new Promise<string>((resolve) => {
    try {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.png,.jpg,.jpeg,.webp,.mp4,.webm,.dd2vtt,.uvtt,.json';
      input.onchange = () => resolve(input.files?.[0]?.name ?? '');
      input.oncancel = () => resolve('');
      input.click();
      // Safety net: resolve empty if the dialog never settles (e.g. headless).
      window.setTimeout(() => resolve(''), 60000);
    } catch {
      resolve('');
    }
  });
}

/**
 * Opens a native OS folder-selection dialog (desktop). Returns the selected
 * directory path, or an empty string when cancelled / unavailable.
 */
export async function openDirectoryDialog(): Promise<string> {
  if (isTauriEnvironment()) {
    try {
      const tauri = (window as unknown as { __TAURI__?: { core?: { invoke: (cmd: string, args?: unknown) => Promise<string> } } }).__TAURI__;
      if (tauri?.core?.invoke) {
        return await tauri.core.invoke('open_directory_dialog');
      }
    } catch (ipcErr) {
      console.warn('Tauri IPC open_directory_dialog failed:', ipcErr);
    }
  }
  return '';
}

/**
 * Persists vector wall geometry to SQLite via Tauri IPC or LAN REST fallback.
 */
export async function saveMapVectorGeometry(
  payload: SaveMapVectorGeometryPayload
): Promise<{ success: boolean; walls_saved: number }> {
  if (isTauriEnvironment()) {
    try {
      const tauri = (window as unknown as { __TAURI__?: { core?: { invoke: (cmd: string, args: unknown) => Promise<number> } } }).__TAURI__;
      if (tauri?.core?.invoke) {
        const count = await tauri.core.invoke('save_map_vector_geometry', { request: payload });
        return { success: true, walls_saved: count };
      }
    } catch (ipcErr) {
      console.warn('Tauri IPC save_map_vector_geometry failed, falling back to REST:', ipcErr);
    }
  }

  const response = await fetch('/api/map/save_vector', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new Error(`Failed to save vector geometry to SQLite: ${response.statusText}`);
  }

  return (await response.json()) as { success: boolean; walls_saved: number };
}

export interface FtsSearchResult {
  entity_id: string;
  title: string;
  snippet: string;
  category: string;
  rank: number;
}

/**
 * Executes a full-text search against the SQLite FTS5 index via Tauri IPC or LAN REST fallback.
 */
export async function searchCampaignFts(query: string): Promise<FtsSearchResult[]> {
  if (!query || !query.trim()) return [];

  if (isTauriEnvironment()) {
    try {
      const tauri = (window as unknown as {
        __TAURI__?: {
          core?: {
            invoke: (cmd: string, args: unknown) => Promise<FtsSearchResult[]>;
          };
        };
      }).__TAURI__;
      if (tauri?.core?.invoke) {
        return await tauri.core.invoke('search_campaign_fts', { query });
      }
    } catch (ipcErr) {
      console.warn('Tauri IPC search_campaign_fts failed, falling back to REST:', ipcErr);
    }
  }

  try {
    const res = await apiFetch(`/api/lore/search?q=${encodeURIComponent(query)}`);
    if (res && res.ok) {
      const data = await res.json();
      const rows = Array.isArray(data)
        ? data
        : Array.isArray(data?.matches)
          ? data.matches
          : [];
      return rows.map((item: any) => ({
        entity_id: item.id || item.chunk_id || '',
        title: item.title || item.document_title || item.source_file || '',
        snippet: item.snippet || item.content_text || '',
        category: item.category || 'lore',
        rank: item.rank || 0,
      }));
    }
    if (res && !res.ok) {
      console.warn(`REST fallback search_campaign_fts returned HTTP ${res.status}`);
    }
  } catch (err) {
    console.warn('REST fallback search_campaign_fts failed:', err);
  }

  return [];
}
