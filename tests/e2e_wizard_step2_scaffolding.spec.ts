import { test, expect } from '@playwright/test';

const REQUIRED_SUBDIRS = [
  'Ingest/Source material/',
  'Ingest/Image/',
  'Ingest/Audio/',
  'Ingest/Video/',
  'maps/',
  'tokens/',
  'audio/',
];

test.describe('Roadmap Item 1: Setup Wizard Step 2 Campaign Scaffolding', () => {
  test('1. Manual path validation, 7-subdir scaffolding, SRD seeding, Step 3 handoff, and reload persistence', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/', { waitUntil: 'domcontentloaded' });

    const wizard = page.locator('[role="dialog"][aria-label="Graywood VTT Setup Wizard"]');
    await expect(wizard).toBeVisible({ timeout: 10000 });

    // Advance Step 1 -> Step 2
    await wizard.locator('button', { hasText: /^Next Step$/i }).click();
    const pathInput = wizard.locator('#step2-manual-path');
    await expect(pathInput).toBeVisible();

    // Invalid path shows validation error (never "Service Unavailable")
    await pathInput.fill('E:\\Campaigns\\Bad*Name');
    await wizard.locator('#step2-apply-path-btn').click();
    await expect(wizard).toContainText('unsupported characters');
    await expect(wizard).not.toContainText('Service Unavailable');

    // Valid path verifies all 7 subdirs and seeds SRD baseline
    await pathInput.fill('E:\\Campaigns\\TestVault');
    await wizard.locator('#step2-apply-path-btn').click();

    const successBanner = wizard.locator('[data-testid="step2-scaffold-success"]');
    await expect(successBanner).toBeVisible({ timeout: 10000 });
    await expect(successBanner).toContainText('All 7 directories verified');
    await expect(successBanner).toContainText('SRD 5.1 Baseline:');
    await expect(wizard).not.toContainText('Service Unavailable');

    for (const sub of REQUIRED_SUBDIRS) {
      await expect(wizard).toContainText(sub);
    }

    // Remains on Step 2 until DM clicks Next Step
    await expect(wizard).toContainText('Step 2 of 3');
    await wizard.locator('button', { hasText: /^Next Step$/i }).click();

    // Step 3 displays selected campaign directory
    await expect(wizard).toContainText('Step 3 of 3');
    await expect(wizard).toContainText('E:\\Campaigns\\TestVault');

    // Complete wizard
    await wizard.locator('button', { hasText: /Next Step \(Launch Workstation\)/i }).click();
    await expect(wizard).toHaveCount(0);

    // Verify localStorage + Dexie persistence survives reload
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(wizard).toHaveCount(0);

    const persisted = await page.evaluate(async () => {
      const scaffoldRaw = localStorage.getItem('vtt_campaign_scaffold');
      const dirPath = localStorage.getItem('vtt_campaign_directory_path');
      const seedSrd = localStorage.getItem('vtt_seed_srd');

      const dbCounts = await new Promise<{ monsters: number; spells: number; items: number }>((resolve, reject) => {
        const req = indexedDB.open('vtt_compendium_database');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction(['monsters', 'spells', 'items'], 'readonly');
          const mReq = tx.objectStore('monsters').count();
          const sReq = tx.objectStore('spells').count();
          const iReq = tx.objectStore('items').count();
          tx.oncomplete = () => {
            resolve({ monsters: mReq.result, spells: sReq.result, items: iReq.result });
            db.close();
          };
          tx.onerror = () => reject(tx.error);
        };
      });

      return { scaffoldRaw, dirPath, seedSrd, dbCounts };
    });

    expect(persisted.dirPath).toBe('E:\\Campaigns\\TestVault');
    expect(persisted.seedSrd).toBe('true');
    const parsedScaffold = JSON.parse(persisted.scaffoldRaw || '{}');
    expect(parsedScaffold.root_path).toBe('E:\\Campaigns\\TestVault');
    expect(parsedScaffold.subdirs).toHaveLength(7);
    expect(persisted.dbCounts.monsters).toBeGreaterThan(0);
    expect(persisted.dbCounts.spells).toBeGreaterThan(0);
    expect(persisted.dbCounts.items).toBeGreaterThan(0);
  });

  test('2. Browse button uses Browser File System Access API when backend is offline and scaffolds all 7 folders', async ({ page }) => {
    await page.addInitScript(() => {
      const createdPaths: string[] = [];
      (window as any).__createdFolderPaths = createdPaths;

      function makeHandle(prefix: string): any {
        const map = new Map<string, any>();
        return {
          name: prefix || 'PickedCampaign',
          async getDirectoryHandle(name: string, options?: { create?: boolean }) {
            if (map.has(name)) return map.get(name);
            if (options?.create) {
              const full = prefix ? `${prefix}/${name}` : name;
              createdPaths.push(full);
              const child = makeHandle(full);
              map.set(name, child);
              return child;
            }
            const err = new Error(`Not found: ${name}`);
            err.name = 'NotFoundError';
            throw err;
          },
        };
      }

      (window as any).showDirectoryPicker = async () => makeHandle('');
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/', { waitUntil: 'domcontentloaded' });

    const wizard = page.locator('[role="dialog"][aria-label="Graywood VTT Setup Wizard"]');
    await expect(wizard).toBeVisible({ timeout: 10000 });
    await wizard.locator('button', { hasText: /^Next Step$/i }).click();

    await wizard.locator('#step2-browse-btn').click();

    const successBanner = wizard.locator('[data-testid="step2-scaffold-success"]');
    await expect(successBanner).toBeVisible({ timeout: 10000 });
    await expect(successBanner).toContainText('Browser Folder');
    await expect(wizard).not.toContainText('Service Unavailable');

    const createdPaths = await page.evaluate(() => (window as any).__createdFolderPaths as string[]);
    expect(createdPaths).toEqual(
      expect.arrayContaining([
        'Ingest',
        'Ingest/Source material',
        'Ingest/Image',
        'Ingest/Audio',
        'Ingest/Video',
        'maps',
        'tokens',
        'audio',
      ])
    );
  });

  test('3. Browse button without backend or showDirectoryPicker gives actionable guidance instead of Service Unavailable', async ({ page }) => {
    await page.addInitScript(() => {
      try {
        delete (window as any).showDirectoryPicker;
      } catch {
        (window as any).showDirectoryPicker = undefined;
      }
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/', { waitUntil: 'domcontentloaded' });

    const wizard = page.locator('[role="dialog"][aria-label="Graywood VTT Setup Wizard"]');
    await expect(wizard).toBeVisible({ timeout: 10000 });
    await wizard.locator('button', { hasText: /^Next Step$/i }).click();

    await wizard.locator('#step2-browse-btn').click();

    await expect(wizard).toContainText('Enter or paste a campaign directory path above');
    await expect(wizard).not.toContainText('Service Unavailable');
  });

  test('4. ?mode=barebones isolation remains intact with zero addon nodes', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/?mode=barebones', { waitUntil: 'domcontentloaded' });

    const skipBtn = page.locator('[role="dialog"] button', { hasText: /Skip/i }).first();
    await expect(skipBtn).toBeVisible({ timeout: 10000 });
    await skipBtn.click();

    await expect(page.locator('[data-addon]')).toHaveCount(0);
    await expect(page.locator('aside[aria-label="Macro & Quick-Action Hotbar"]')).toHaveCount(0);
  });
});
