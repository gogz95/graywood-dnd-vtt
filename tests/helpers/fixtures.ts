import { test as base, expect, type Page } from '@playwright/test';
import {
  assertZeroAddonElements,
  setEnabledAddons,
  toggleAddon,
  type AddonId,
} from './addons';
import {
  installApiMocks,
  type ApiMockController,
  type ApiRouteHandler,
} from './apiMock';
import {
  openBarebones,
  openVtt,
  openWithAddons,
  type OpenVttOptions,
  type OpenVttResult,
} from './bootstrap';
import {
  readStorage,
  resetVttState,
  seedStorage,
  type ResetVttStateOptions,
} from './storage';

export interface VttTestHelper {
  open: (options?: OpenVttOptions) => Promise<OpenVttResult>;
  openBarebones: (
    options?: Omit<OpenVttOptions, 'mode' | 'enabledAddons'> & {
      verifyZeroAddons?: boolean;
    }
  ) => Promise<OpenVttResult>;
  openWithAddons: (
    enabledAddons: ReadonlyArray<AddonId | string>,
    options?: Omit<OpenVttOptions, 'mode' | 'enabledAddons'>
  ) => Promise<OpenVttResult>;
  setEnabledAddons: (
    enabledAddons: ReadonlyArray<AddonId | string>,
    options?: { reload?: boolean }
  ) => Promise<void>;
  toggleAddon: (
    addonId: AddonId | string,
    enabled: boolean,
    options?: { reload?: boolean }
  ) => Promise<string[]>;
  assertZeroAddons: (options?: {
    includeSlots?: boolean;
    timeout?: number;
  }) => Promise<void>;
  resetState: (options?: ResetVttStateOptions) => Promise<void>;
  mockApi: (
    overrides?: Record<string, ApiRouteHandler>
  ) => Promise<ApiMockController>;
  seedStorage: (entries: Record<string, unknown>) => Promise<void>;
  readStorage: <T = unknown>(key: string) => Promise<T | null>;
}

export const test = base.extend<{
  vtt: VttTestHelper;
  barebonesPage: Page;
}>({
  vtt: async ({ page }, use) => {
    const controllers: ApiMockController[] = [];

    const track = (result: OpenVttResult): OpenVttResult => {
      if (result.apiMocks) {
        controllers.push(result.apiMocks);
      }
      return result;
    };

    const helper: VttTestHelper = {
      open: async (options) => track(await openVtt(page, options)),
      openBarebones: async (options) => track(await openBarebones(page, options)),
      openWithAddons: async (enabledAddons, options) =>
        track(await openWithAddons(page, enabledAddons, options)),
      setEnabledAddons: (enabledAddons, options) =>
        setEnabledAddons(page, enabledAddons, options),
      toggleAddon: (addonId, enabled, options) =>
        toggleAddon(page, addonId, enabled, options),
      assertZeroAddons: (options) => assertZeroAddonElements(page, options),
      resetState: (options) => resetVttState(page, options),
      mockApi: async (overrides) => {
        const controller = await installApiMocks(page, overrides);
        controllers.push(controller);
        return controller;
      },
      seedStorage: (entries) => seedStorage(page, entries),
      readStorage: <T = unknown>(key: string) => readStorage<T>(page, key),
    };

    try {
      await use(helper);
    } finally {
      for (const controller of controllers) {
        await controller.restore().catch(() => {});
      }
      await resetVttState(page).catch(() => {});
    }
  },

  barebonesPage: async ({ page }, use) => {
    const result = await openBarebones(page, { mockApi: true });
    try {
      await use(page);
    } finally {
      await result.apiMocks?.restore().catch(() => {});
      await resetVttState(page).catch(() => {});
    }
  },
});

export { expect };
