import type { Page } from '@playwright/test';
import {
  assertZeroAddonElements,
  configureAddonsInitScript,
  type AddonId,
  type AddonPreset,
} from './addons';
import {
  installApiMocks,
  type ApiMockController,
  type ApiRouteHandler,
} from './apiMock';
import { WIZARD_COMPLETED_KEYS, seedStorageInitScript } from './storage';

export interface OpenVttOptions {
  mode?: AddonPreset;
  enabledAddons?: ReadonlyArray<AddonId | string>;
  path?: string;
  query?: Record<string, string>;
  skipWizard?: boolean;
  storage?: Record<string, unknown>;
  mockApi?: boolean | Record<string, ApiRouteHandler>;
  timeout?: number;
  waitUntil?: 'domcontentloaded' | 'load' | 'networkidle';
}

export interface OpenVttResult {
  url: string;
  apiMocks: ApiMockController | null;
}

export function getVttBaseUrl(): string {
  return process.env.VTT_URL || 'http://localhost:5173';
}

export function buildVttUrl(pathname = '/', query?: Record<string, string>): string {
  const url = new URL(pathname, getVttBaseUrl());
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      url.searchParams.set(key, value);
    }
  }
  return url.toString();
}

/**
 * Clicks the onboarding skip control if the modal appeared despite storage flags.
 */
export async function dismissSetupWizard(page: Page, timeout = 1500): Promise<void> {
  const skipBtn = page.locator('button:has-text("✕ Skip"), button:has-text("Skip")').first();
  if (await skipBtn.isVisible({ timeout }).catch(() => false)) {
    await skipBtn.click({ force: true }).catch(() => {});
    await page.locator('dialog').waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
  }
}

/**
 * Navigates to the VTT app with deterministic wizard, addon, storage, and API setup.
 */
export async function openVtt(
  page: Page,
  options: OpenVttOptions = {}
): Promise<OpenVttResult> {
  const {
    mode,
    enabledAddons,
    path = '/',
    query = {},
    skipWizard = true,
    storage,
    mockApi = false,
    timeout = 30000,
    waitUntil = 'domcontentloaded',
  } = options;

  const effectiveMode: AddonPreset | undefined =
    mode ?? (enabledAddons ? 'full' : undefined);

  if (skipWizard) {
    const wizardEntries: Record<string, string> = {};
    for (const key of WIZARD_COMPLETED_KEYS) {
      wizardEntries[key] = 'true';
    }
    await seedStorageInitScript(page, wizardEntries);
  }

  const finalQuery: Record<string, string> = { ...query };
  if (effectiveMode) {
    await configureAddonsInitScript(page, {
      mode: effectiveMode,
      enabledAddons,
    });
    finalQuery.mode = effectiveMode;
  }

  if (storage) {
    await seedStorageInitScript(page, storage);
  }

  let apiMocks: ApiMockController | null = null;
  if (mockApi) {
    const overrides = typeof mockApi === 'object' ? mockApi : undefined;
    apiMocks = await installApiMocks(page, overrides);
  }

  const url = buildVttUrl(path, finalQuery);
  await page.goto(url, { waitUntil, timeout });

  if (skipWizard) {
    await dismissSetupWizard(page);
  }

  return { url, apiMocks };
}

/**
 * Opens the app in `?mode=barebones` and verifies zero `[data-addon]` elements exist.
 */
export async function openBarebones(
  page: Page,
  options: Omit<OpenVttOptions, 'mode' | 'enabledAddons'> & {
    verifyZeroAddons?: boolean;
  } = {}
): Promise<OpenVttResult> {
  const { verifyZeroAddons = true, ...rest } = options;
  const result = await openVtt(page, {
    ...rest,
    mode: 'barebones',
    enabledAddons: [],
  });

  if (verifyZeroAddons) {
    await assertZeroAddonElements(page);
  }

  return result;
}

/**
 * Opens the app in `?mode=full` with only the specified addon IDs enabled.
 */
export async function openWithAddons(
  page: Page,
  enabledAddons: ReadonlyArray<AddonId | string>,
  options: Omit<OpenVttOptions, 'mode' | 'enabledAddons'> = {}
): Promise<OpenVttResult> {
  return openVtt(page, {
    ...options,
    mode: 'full',
    enabledAddons,
  });
}
