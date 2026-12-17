import { test, expect } from '@playwright/test';

test.describe('Roadmap Item 6: Secondary Modals, Lore Decoupling & Sanitization', () => {
  test('1. GridCalibration, Merchant persistence, Quest rewards/reset, non-blocking Cast & Handout XSS guard', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/', { waitUntil: 'domcontentloaded' });

    const skipBtn = page.locator('[role="dialog"] button', { hasText: /Skip/i }).first();
    await expect(skipBtn).toBeVisible({ timeout: 10000 });
    await skipBtn.click();

    // 1. Interactive 2-Point GridCalibrationModal
    const sidebar = page.locator('aside[aria-label="Workspace Navigation Sidebar"]');
    await sidebar.getByRole('button', { name: /Grid Calibration/i }).click();

    const gridDialog = page.locator('[role="dialog"][aria-label="3-Point Grid Alignment"]');
    await expect(gridDialog).toBeVisible();

    const surface = gridDialog.getByRole('button', { name: 'Interactive Grid Calibration Surface' });
    const box = await surface.boundingBox();
    expect(box).not.toBeNull();
    // Pick two points interactively on the calibration surface
    await surface.click({ position: { x: 20, y: 20 } });
    await surface.click({ position: { x: 220, y: 140 } });

    await gridDialog.getByLabel('P1 X').fill('0');
    await gridDialog.getByLabel('P1 Y').fill('0');
    await gridDialog.getByLabel('P2 X').fill('240');
    await gridDialog.getByLabel('P2 Y').fill('240');
    await expect(gridDialog.getByTestId('calibrated-cell-size')).toHaveText('80px');

    await gridDialog.getByRole('button', { name: 'Apply Grid Snapping' }).click();
    await expect(gridDialog).toBeHidden();

    const savedGridSize = await page.evaluate(() => {
      const raw = localStorage.getItem('vtt_battlemat_state');
      const parsed = raw ? JSON.parse(raw) : {};
      const data = parsed?.data ?? parsed;
      return data?.gridSize;
    });
    expect(savedGridSize).toBe(80);

    // 2. MerchantShopModal: SRD GP deduction & reload persistence
    await page.keyboard.press('Control+k');
    await page.getByText('Marketplace: Procedural Merchant Shop').click();

    const shopDialog = page.locator('[role="dialog"][aria-label="Merchant Marketplace"]');
    await expect(shopDialog).toBeVisible();
    await expect(shopDialog.getByTestId('merchant-funds-gp')).toHaveText('500 GP');

    // Longsword costs 15 GP (< 500 GP)
    const buyBtn = shopDialog.getByRole('button', { name: 'Sell to Actor' }).first();
    await expect(buyBtn).toBeEnabled();
    await buyBtn.click();

    const fundsAfterBuy = await shopDialog.getByTestId('merchant-funds-gp').textContent();
    expect(Number((fundsAfterBuy || '').replace(/\D+/g, ''))).toBeLessThan(500);
    await shopDialog.getByRole('button', { name: 'Done' }).click();

    // Reload page and confirm party gold & shop stock persisted cleanly
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(sidebar).toBeVisible({ timeout: 10000 });

    await page.keyboard.press('Control+k');
    await page.getByText('Marketplace: Procedural Merchant Shop').click();
    await expect(shopDialog).toBeVisible();
    const fundsAfterReload = await shopDialog.getByTestId('merchant-funds-gp').textContent();
    expect(fundsAfterReload).toBe(fundsAfterBuy);
    const fundsNumeric = Number((fundsAfterReload || '').replace(/\D+/g, ''));
    await shopDialog.getByRole('button', { name: 'Done' }).click();

    // 3. QuestTrackerModal: rewards award once + inline Reset to Starter + zero Aleamos lore
    await page.keyboard.press('Control+k');
    await page.getByText('Quests: Campaign Dependency DAG Tracker').click();

    const questDialog = page.locator('[role="dialog"][aria-label="Quest Dependency Graph"]');
    await expect(questDialog).toBeVisible();
    await expect(questDialog).not.toContainText('Aleamos');

    await questDialog.getByRole('button', { name: /Arrival in Graywood/i }).click();
    await questDialog.getByRole('button', { name: /✓ Complete/i }).click();

    await expect(questDialog.getByTestId('quest-rewards-claimed')).toBeVisible();
    const partyGoldAfterQuest = Number(
      ((await questDialog.getByTestId('quest-party-gold').textContent()) || '').replace(/\D+/g, '')
    );
    expect(partyGoldAfterQuest).toBe(fundsNumeric + 25);

    // Inline 2-click Reset to Starter (no blocking confirm())
    await questDialog.getByRole('button', { name: 'Reset to Starter' }).click();
    await questDialog.getByRole('button', { name: /Confirm Reset Starter/i }).click();
    await expect(questDialog.getByRole('button', { name: /✓ Complete/i })).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect(questDialog).toBeHidden();

    // 4. Non-blocking Cast Handout dialog + URL guardrail
    await page.getByRole('button', { name: '📺 Cast ▼' }).click();
    await page.getByRole('button', { name: /Show Handout \/ Art/i }).click();
    const castDialog = page.locator('[role="dialog"][aria-label="Cast Handout Image"]');
    await expect(castDialog).toBeVisible();
    await castDialog.getByLabel('Handout Title').fill('Dungeon Clue');
    await castDialog.getByLabel('Handout Image URL').fill('javascript:alert(1)');
    await castDialog.getByRole('button', { name: 'Cast to Projector' }).click();
    await expect(castDialog.getByText(/valid relative/i)).toBeVisible();

    await castDialog.getByLabel('Handout Image URL').fill('/assets/maps/clue.webp');
    await castDialog.getByRole('button', { name: 'Cast to Projector' }).click();
    await expect(castDialog).toBeHidden();

    // 5. HandoutStudio XSS neutralization
    await sidebar.getByRole('button', { name: /Journal/i }).first().click();
    await sidebar.getByRole('button', { name: /Handouts/i }).first().click();
    const mdTextarea = page.locator('textarea').first();
    await expect(mdTextarea).toBeVisible({ timeout: 10000 });
    await mdTextarea.fill('# Notice\n<img src=x onerror="window.__item6Xss=1">\n**Safe Bold**');
    await expect(page.getByText('Safe Bold')).toBeVisible();
    expect(await page.evaluate(() => (window as any).__item6Xss)).toBeUndefined();

    expect(pageErrors).toEqual([]);
  });

  test('2. ?mode=barebones preserves zero addon chunks and zero [data-addon] nodes', async ({
    page,
  }) => {
    const addonRequests: string[] = [];
    page.on('request', (req) => {
      const url = req.url();
      if (
        (url.includes('/src/plugins/') && !url.includes('/src/plugins/viewports/')) ||
        uContainsAddon(url)
      ) {
        addonRequests.push(url);
      }
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/?mode=barebones', { waitUntil: 'domcontentloaded' });

    const skipBtn = page.locator('[role="dialog"] button', { hasText: /Skip/i }).first();
    await expect(skipBtn).toBeVisible({ timeout: 10000 });
    await skipBtn.click();

    await expect(page.locator('[data-addon]')).toHaveCount(0);
    expect(addonRequests).toEqual([]);
  });
});

function uContainsAddon(url: string): boolean {
  return url.includes('/addons/') || url.includes('combat-automation') || url.includes('ai-copilot');
}
