import type { Page } from '@playwright/test';

export const WIZARD_COMPLETED_KEYS = [
  'graywood_wizard_completed',
  'vtt_setup_completed',
  'vtt_setup_complete',
  'hasCompletedWizard',
  'vtt_wizard_completed',
  'graywood_setup_dismissed',
] as const;

export const STORAGE_KEY_PREFIXES = ['vtt_', 'graywood_', 'vtt_addon:'] as const;

export const STANDALONE_STORAGE_KEYS = ['hasCompletedWizard', 'wizardCompleted'] as const;

export function serializeStorageValue(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function toSerializedEntries(entries: Record<string, unknown>): Array<[string, string]> {
  return Object.entries(entries).map(([key, value]) => [key, serializeStorageValue(value)]);
}

/**
 * Installs an init script that populates `localStorage` before page scripts run.
 */
export async function seedStorageInitScript(
  page: Page,
  entries: Record<string, unknown>
): Promise<void> {
  const serialized = toSerializedEntries(entries);
  await page.addInitScript((pairs: Array<[string, string]>) => {
    for (const [key, value] of pairs) {
      localStorage.setItem(key, value);
    }
  }, serialized);
}

/**
 * Writes key/value pairs directly to `localStorage` on the active document.
 */
export async function seedStorage(
  page: Page,
  entries: Record<string, unknown>
): Promise<void> {
  const serialized = toSerializedEntries(entries);
  await page.evaluate((pairs: Array<[string, string]>) => {
    for (const [key, value] of pairs) {
      localStorage.setItem(key, value);
    }
  }, serialized);
}

/**
 * Reads a `localStorage` entry and parses JSON when applicable.
 */
export async function readStorage<T = unknown>(page: Page, key: string): Promise<T | null> {
  const raw = await page.evaluate((targetKey: string) => localStorage.getItem(targetKey), key);
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return raw as unknown as T;
  }
}

export interface ResetVttStateOptions {
  preserveWizard?: boolean;
  clearIndexedDb?: boolean;
}

/**
 * Cleans all VTT campaign, addon, and session storage state between tests.
 */
export async function resetVttState(
  page: Page,
  options: ResetVttStateOptions = {}
): Promise<void> {
  if (page.isClosed()) return;

  const { preserveWizard = false, clearIndexedDb = false } = options;

  await page
    .evaluate(
      async ({
        prefixes,
        standaloneKeys,
        wizardKeys,
        keepWizard,
        wipeIdb,
      }: {
        prefixes: readonly string[];
        standaloneKeys: readonly string[];
        wizardKeys: readonly string[];
        keepWizard: boolean;
        wipeIdb: boolean;
      }) => {
        try {
          const keysToRemove: string[] = [];
          for (let i = 0; i < localStorage.length; i += 1) {
            const key = localStorage.key(i);
            if (!key) continue;
            if (
              prefixes.some((prefix) => key.startsWith(prefix)) ||
              standaloneKeys.includes(key)
            ) {
              keysToRemove.push(key);
            }
          }
          for (const key of keysToRemove) {
            localStorage.removeItem(key);
          }

          sessionStorage.clear();

          if (keepWizard) {
            for (const key of wizardKeys) {
              localStorage.setItem(key, 'true');
            }
          }
        } catch {
          // Ignore about:blank or opaque-origin SecurityError
        }

        if (wipeIdb && typeof indexedDB !== 'undefined') {
          try {
            const dbNames = new Set<string>(['graywood_compendium', 'vtt_compendium']);
            if (typeof indexedDB.databases === 'function') {
              const dbs = await indexedDB.databases();
              for (const info of dbs) {
                if (info.name) dbNames.add(info.name);
              }
            }
            await Promise.all(
              Array.from(dbNames).map(
                (name) =>
                  new Promise<void>((resolve) => {
                    const req = indexedDB.deleteDatabase(name);
                    req.onsuccess = () => resolve();
                    req.onerror = () => resolve();
                    req.onblocked = () => resolve();
                  })
              )
            );
          } catch {
            // Ignore IndexedDB cleanup errors on restricted origins
          }
        }
      },
      {
        prefixes: [...STORAGE_KEY_PREFIXES],
        standaloneKeys: [...STANDALONE_STORAGE_KEYS],
        wizardKeys: [...WIZARD_COMPLETED_KEYS],
        keepWizard: preserveWizard,
        wipeIdb: clearIndexedDb,
      }
    )
    .catch(() => {
      // Ignore teardown evaluation errors if page navigated/closed concurrently
    });
}
