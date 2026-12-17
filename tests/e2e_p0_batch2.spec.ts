import { test, expect } from '@playwright/test';

test.describe('P0 Repair Batch 2: /portal PIN Auth, CommandPalette, Modal Collisions & Escape Closing', () => {
  test('1. /portal rejects bogus 4-digit PINs and accepts valid table or roster PINs', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/portal', { waitUntil: 'domcontentloaded' });

    const pinInput = page.locator('input[type="password"]');
    const joinBtn = page.locator('button', { hasText: /Join Session/i });

    await expect(pinInput).toBeVisible({ timeout: 10000 });
    await expect(page.locator('canvas')).toHaveCount(0);

    // Wrong 4-digit PIN must be rejected
    await pinInput.fill('9999');
    await joinBtn.click();
    await expect(page.getByText('Invalid 4-digit table PIN')).toBeVisible();
    await expect(page.locator('canvas')).toHaveCount(0);

    // Hardcoded old '0000' must also be rejected when active PIN is default 1337
    await pinInput.fill('0000');
    await joinBtn.click();
    await expect(page.getByText('Invalid 4-digit table PIN')).toBeVisible();
    await expect(page.locator('canvas')).toHaveCount(0);

    // Valid default master PIN '1337' must authenticate and render battlemat canvas
    await pinInput.fill('1337');
    await joinBtn.click();
    await expect(page.locator('canvas')).toBeVisible({ timeout: 5000 });
  });

  test('2. CommandPalette (Ctrl+K) searches and executes actions without inspectingSpell or page errors', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/', { waitUntil: 'domcontentloaded' });

    const skipBtn = page.locator('[role="dialog"] button', { hasText: /Skip/i }).first();
    await expect(skipBtn).toBeVisible({ timeout: 10000 });
    await skipBtn.click();

    // Open CommandPalette with Ctrl+K
    await page.keyboard.press('Control+k');
    const searchInput = page.locator('[role="dialog"][aria-label="Tactical Command Palette"] input[type="text"]');
    await expect(searchInput).toBeVisible({ timeout: 5000 });

    // Search for seeded spell "Fireball" and select it
    await searchInput.fill('Fireball');
    const fireballItem = page.locator('div[role="button"]', { hasText: 'Fireball' }).first();
    await expect(fireballItem).toBeVisible({ timeout: 5000 });
    await fireballItem.click();
    await expect(searchInput).toBeHidden();

    // Re-open and run Audio: Stop All Audio cleanly
    await page.keyboard.press('Control+k');
    await expect(searchInput).toBeVisible();
    await searchInput.fill('stop audio');
    const stopAudioItem = page.locator('div[role="button"]', { hasText: 'Audio: Stop All Audio' }).first();
    await expect(stopAudioItem).toBeVisible();
    await stopAudioItem.click();
    await expect(searchInput).toBeHidden();

    // Verify FTS spell inspection path doesn't fail either when Escape closes palette
    await page.keyboard.press('Control+k');
    await expect(searchInput).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(searchInput).toBeHidden();

    expect(pageErrors).toEqual([]);
  });

  test('3. Pairing & Ingest do not stack duplicate modals, and Escape closes all target modals cleanly', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/', { waitUntil: 'domcontentloaded' });

    const skipBtn = page.locator('[role="dialog"] button', { hasText: /Skip/i }).first();
    await expect(skipBtn).toBeVisible({ timeout: 10000 });
    await skipBtn.click();
    await expect(page.locator('[role="dialog"]')).toHaveCount(0);

    // 1. Connect Phones -> single PairingModal, Escape closes
    await page.locator('header button', { hasText: /Connect Phones/i }).first().click();
    await expect(page.locator('[role="dialog"]')).toHaveCount(1);
    await expect(page.locator('[role="dialog"]')).toContainText('Connect Mobile Companions');
    await page.keyboard.press('Escape');
    await expect(page.locator('[role="dialog"]')).toHaveCount(0);

    // 2. Sidebar Asset Ingest Pipeline -> single UniversalIngestModal, Escape closes
    await page.locator('aside button', { hasText: /^📚\s*Compendium/i }).first().click();
    const ingestSideBtn = page.locator('aside button', { hasText: /Asset Ingest Pipeline/i }).first();
    await expect(ingestSideBtn).toBeVisible();
    await ingestSideBtn.click();
    await expect(page.locator('[role="dialog"]')).toHaveCount(1);
    await expect(page.locator('[role="dialog"]')).toContainText('Universal Asset Ingestion Pipeline');
    await page.keyboard.press('Escape');
    await expect(page.locator('[role="dialog"]')).toHaveCount(0);

    // 3. SettingsModal -> Escape closes
    await page.locator('aside button[title*="Settings"]').first().click();
    await expect(page.locator('[role="dialog"]')).toHaveCount(1);
    await expect(page.locator('[role="dialog"]')).toContainText('Workstation Settings');
    await page.keyboard.press('Escape');
    await expect(page.locator('[role="dialog"]')).toHaveCount(0);

    // 4. GridCalibrationModal -> Escape closes
    await page.locator('aside button', { hasText: /Grid Calibration/i }).first().click();
    await expect(page.locator('[role="dialog"][aria-label="3-Point Grid Alignment"]')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('[role="dialog"]')).toHaveCount(0);

    // 5. MerchantShopModal (Ctrl+Shift+M) -> Escape closes
    await page.keyboard.press('Control+Shift+M');
    await expect(page.locator('[role="dialog"][aria-label="Merchant Marketplace"]')).toBeVisible({ timeout: 5000 });
    await page.keyboard.press('Escape');
    await expect(page.locator('[role="dialog"]')).toHaveCount(0);

    // 6. QuestTrackerModal (Ctrl+Shift+Q) -> Escape closes
    await page.keyboard.press('Control+Shift+Q');
    await expect(page.locator('[role="dialog"][aria-label="Quest Dependency Graph"]')).toBeVisible({ timeout: 5000 });
    await page.keyboard.press('Escape');
    await expect(page.locator('[role="dialog"]')).toHaveCount(0);

    // 7. CalendarTimelineModal (Ctrl+Shift+C) -> Escape closes
    await page.keyboard.press('Control+Shift+C');
    await expect(page.locator('[role="dialog"][aria-label="Campaign Calendar & Timeline"]')).toBeVisible({ timeout: 5000 });
    await page.keyboard.press('Escape');
    await expect(page.locator('[role="dialog"]')).toHaveCount(0);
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
