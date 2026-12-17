import { expect, type Page } from '@playwright/test';

export const ENABLED_PLUGINS_KEY = 'vtt_enabled_plugins';
export const ADDON_PRESET_KEY = 'vtt_addon_preset';
export const ADDON_STORAGE_PREFIX = 'vtt_addon:';

export const ALL_ADDON_IDS = [
  'ai-copilot',
  'bastions',
  'calendar',
  'combat-automation',
  'cover-calculator',
  'crafting',
  'dnd-beyond',
  'lore-wiki',
  'map-importers',
  'smart-lighting',
  'soundboard',
  'tabletop-hardware',
  'weather',
] as const;

export type AddonId = (typeof ALL_ADDON_IDS)[number];
export type AddonPreset = 'barebones' | 'full';

export interface ConfigureAddonsOptions {
  mode: AddonPreset;
  enabledAddons?: ReadonlyArray<AddonId | string>;
}

/**
 * Configures addon preset and explicit enabled plugin IDs prior to app hydration.
 */
export async function configureAddonsInitScript(
  page: Page,
  options: ConfigureAddonsOptions
): Promise<void> {
  const { mode, enabledAddons } = options;
  const deduped = enabledAddons ? Array.from(new Set(enabledAddons)) : undefined;

  await page.addInitScript(
    ({
      presetKey,
      pluginsKey,
      targetMode,
      addonIds,
    }: {
      presetKey: string;
      pluginsKey: string;
      targetMode: AddonPreset;
      addonIds: string[] | undefined;
    }) => {
      localStorage.setItem(presetKey, targetMode);
      if (targetMode === 'barebones') {
        localStorage.setItem(pluginsKey, '[]');
      } else if (addonIds !== undefined) {
        localStorage.setItem(pluginsKey, JSON.stringify(addonIds));
      } else {
        localStorage.removeItem(pluginsKey);
      }
    },
    {
      presetKey: ADDON_PRESET_KEY,
      pluginsKey: ENABLED_PLUGINS_KEY,
      targetMode: mode,
      addonIds: deduped,
    }
  );
}

/**
 * Persists an explicit list of enabled addon IDs and optionally reloads to apply.
 */
export async function setEnabledAddons(
  page: Page,
  enabledAddons: ReadonlyArray<AddonId | string>,
  options: { reload?: boolean } = {}
): Promise<void> {
  const deduped = Array.from(new Set(enabledAddons));
  await page.evaluate(
    ({
      presetKey,
      pluginsKey,
      addonIds,
    }: {
      presetKey: string;
      pluginsKey: string;
      addonIds: string[];
    }) => {
      localStorage.setItem(presetKey, 'full');
      localStorage.setItem(pluginsKey, JSON.stringify(addonIds));
    },
    {
      presetKey: ADDON_PRESET_KEY,
      pluginsKey: ENABLED_PLUGINS_KEY,
      addonIds: deduped,
    }
  );

  if (options.reload !== false) {
    await page.reload({ waitUntil: 'domcontentloaded' });
  }
}

/**
 * Toggles a single addon on or off in `vtt_enabled_plugins`, optionally reloading.
 */
export async function toggleAddon(
  page: Page,
  addonId: AddonId | string,
  enabled: boolean,
  options: { reload?: boolean } = {}
): Promise<string[]> {
  const updated = await page.evaluate(
    ({
      presetKey,
      pluginsKey,
      id,
      shouldEnable,
    }: {
      presetKey: string;
      pluginsKey: string;
      id: string;
      shouldEnable: boolean;
    }) => {
      let current: string[] = [];
      try {
        const raw = localStorage.getItem(pluginsKey);
        if (raw) {
          const parsed: unknown = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            current = parsed.filter((item): item is string => typeof item === 'string');
          }
        }
      } catch {
        current = [];
      }

      const nextSet = new Set(current);
      if (shouldEnable) {
        nextSet.add(id);
      } else {
        nextSet.delete(id);
      }

      const next = Array.from(nextSet);
      const nextPreset: AddonPreset = shouldEnable
        ? 'full'
        : next.length === 0
          ? 'barebones'
          : 'full';
      localStorage.setItem(presetKey, nextPreset);
      localStorage.setItem(pluginsKey, JSON.stringify(next));
      return next;
    },
    {
      presetKey: ADDON_PRESET_KEY,
      pluginsKey: ENABLED_PLUGINS_KEY,
      id: addonId,
      shouldEnable: enabled,
    }
  );

  if (options.reload !== false) {
    await page.reload({ waitUntil: 'domcontentloaded' });
  }

  return updated;
}

/**
 * Asserts that barebones mode mounted zero `[data-addon]` (and optionally `[data-addon-slot]`) DOM nodes.
 */
export async function assertZeroAddonElements(
  page: Page,
  options: { includeSlots?: boolean; timeout?: number } = {}
): Promise<void> {
  const { includeSlots = true, timeout = 5000 } = options;
  await expect(page.locator('[data-addon]')).toHaveCount(0, { timeout });
  if (includeSlots) {
    await expect(page.locator('[data-addon-slot]')).toHaveCount(0, { timeout });
  }
}
