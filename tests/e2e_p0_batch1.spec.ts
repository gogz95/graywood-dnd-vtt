import { test, expect } from '@playwright/test';

test.describe('P0 Repair Batch 1: F9 Curtain, Sidebar Plugin Tabs, Toolbar & Core Routing', () => {
  test('1. F9 curtain syncs cleanly to /projector without BroadcastChannel storm and hides empty combat banner', async ({ context }) => {
    const dmPage = await context.newPage();
    await dmPage.setViewportSize({ width: 1440, height: 900 });
    await dmPage.goto('/', { waitUntil: 'domcontentloaded' });

    const skipBtn = dmPage.locator('[role="dialog"] button', { hasText: /Skip/i }).first();
    await expect(skipBtn).toBeVisible({ timeout: 10000 });
    await skipBtn.click();
    await expect(dmPage.locator('[role="dialog"]')).toHaveCount(0);

    const projPage = await context.newPage();
    await projPage.setViewportSize({ width: 1440, height: 900 });
    await projPage.goto('/projector', { waitUntil: 'domcontentloaded' });
    await expect(projPage.locator('body')).toContainText('PROJECTOR DISPLAY');

    // Empty-combat banner must NOT render "? 's Turn" when no combat is active
    await expect(projPage.locator('aside[aria-label="Combat Turn Advance Banner"]')).toHaveCount(0);
    await expect(projPage.locator('body')).not.toContainText("'s Turn");

    // Spy on vtt_projector_stream BroadcastChannel for ping-pong storm
    await projPage.evaluate(() => {
      (window as any).__curtainMsgCount = 0;
      const bc = new BroadcastChannel('vtt_projector_stream');
      bc.onmessage = (ev) => {
        if (ev.data?.type === 'PROJECTOR_CURTAIN_TOGGLE') {
          (window as any).__curtainMsgCount += 1;
        }
      };
      (window as any).__curtainSpy = bc;
    });

    await dmPage.bringToFront();
    await dmPage.keyboard.press('F9');

    await expect(projPage.locator('#projector-curtain')).toBeVisible({ timeout: 5000 });
    await expect(dmPage.locator('header button', { hasText: /Curtain Active/i })).toBeVisible();

    // Wait 500ms and ensure no infinite message storm occurred
    await projPage.waitForTimeout(500);
    const stormCount = await projPage.evaluate(() => {
      (window as any).__curtainSpy?.close();
      return (window as any).__curtainMsgCount as number;
    });
    expect(stormCount).toBeLessThanOrEqual(2);

    // Toggle F9 back off cleanly
    await dmPage.keyboard.press('F9');
    await expect(projPage.locator('#projector-curtain')).toHaveCount(0, { timeout: 5000 });
    await expect(dmPage.locator('header button', { hasText: /^🌑\s*Curtain\s*\(F9\)$/i })).toBeVisible();
  });

  test('2. Drawing toolbar is unobstructed by ActionHotbar, Encounters header button works, and Campaign Notes opens LoreWikiView', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/', { waitUntil: 'domcontentloaded' });

    const skipBtn = page.locator('[role="dialog"] button', { hasText: /Skip/i }).first();
    await expect(skipBtn).toBeVisible({ timeout: 10000 });
    await skipBtn.click();

    // Ensure battlemat is active
    const wallBtn = page.locator('main button', { hasText: /Wall Line/i }).first();
    const revealFogBtn = page.locator('main button', { hasText: /Reveal Fog/i }).first();
    const hotbar = page.locator('aside[aria-label="Macro & Quick-Action Hotbar"]');

    await expect(wallBtn).toBeVisible();
    await expect(revealFogBtn).toBeVisible();
    await expect(hotbar).toBeVisible();

    // Verify zero bounding-box overlap between hotbar and drawing toolbar buttons
    const hotbarBox = await hotbar.boundingBox();
    const wallBox = await wallBtn.boundingBox();
    const fogBox = await revealFogBtn.boundingBox();
    expect(hotbarBox).not.toBeNull();
    expect(wallBox).not.toBeNull();
    expect(fogBox).not.toBeNull();
    expect(wallBox!.y + wallBox!.height).toBeLessThanOrEqual(hotbarBox!.y);
    expect(fogBox!.y + fogBox!.height).toBeLessThanOrEqual(hotbarBox!.y);

    // Normal clicks (no force: true) must succeed
    await wallBtn.click();
    await expect(wallBtn).toHaveClass(/bg-amber-600/);
    await revealFogBtn.click();
    await expect(revealFogBtn).toHaveClass(/bg-emerald-600/);

    // Header Encounters button must open EncounterDashboard
    await page.locator('header button', { hasText: /Encounters/i }).first().click();
    await expect(page.locator('main').first().locator('button', { hasText: /\+ New/i }).first()).toBeVisible();
    await expect(page.locator('main').first()).toContainText('Party CR:');

    // Expand Journal & Lore -> click Campaign Notes -> verify LoreWikiView (NOT HandoutStudioView)
    await page.locator('aside button', { hasText: /Journal & Lore/i }).first().click();
    const notesBtn = page.locator('aside button', { hasText: /Campaign Notes/i }).first();
    await expect(notesBtn).toBeVisible();
    await notesBtn.click();
    const loreSearch = page.locator('main input[placeholder*="Search entities, tags, notes"]');
    await expect(loreSearch).toBeVisible({ timeout: 10000 });
    await expect(page.locator('main button', { hasText: /Broadcast to Party/i })).toBeHidden();

    // Click Handouts -> verify HandoutStudioView opens
    await page.locator('aside[aria-label="Workspace Navigation Sidebar"] nav button', { hasText: /📜\s*Handouts/i }).first().click();
    await expect(page.locator('main button', { hasText: /Broadcast to Party/i })).toBeVisible({ timeout: 10000 });
    await expect(loreSearch).toBeHidden();
  });

  test('3. Sidebar plugin tabs map icons cleanly and stay open with real controls when clicked', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/', { waitUntil: 'domcontentloaded' });

    const skipBtn = page.locator('[role="dialog"] button', { hasText: /Skip/i }).first();
    await expect(skipBtn).toBeVisible({ timeout: 10000 });
    await skipBtn.click();

    const pluginNavButtons = page.locator('aside nav .border-t button');
    await expect(pluginNavButtons.first()).toBeVisible({ timeout: 10000 });

    const allNavText = await page.locator('aside nav .border-t').innerText();
    for (const rawIcon of ['volume-2', 'book-open', 'sparkles', 'cloud-download', 'flask-conical', 'castle', 'lightbulb']) {
      expect(allNavText).not.toContain(rawIcon);
    }

    const calendarBtn = pluginNavButtons.filter({ hasText: /Calendar & Time/i }).first();
    await expect(calendarBtn).toBeVisible();
    await calendarBtn.click();

    const mountedPanel = page.locator('aside .max-h-72');
    await expect(mountedPanel).toBeVisible();
    await page.waitForTimeout(350);
    await expect(mountedPanel).toBeVisible();
    await expect(mountedPanel).toContainText('Calendar & Time');
    expect(await mountedPanel.locator('button').count()).toBeGreaterThan(0);

    // Switch to Audio & SFX sidebar plugin tab and verify interactive controls mount
    const audioBtn = pluginNavButtons.filter({ hasText: /Audio & SFX/i }).first();
    await expect(audioBtn).toBeVisible();
    await audioBtn.click();
    await expect(mountedPanel).toBeVisible();
    await expect(mountedPanel).toContainText('Audio & SFX');
    expect(await mountedPanel.locator('button').count()).toBeGreaterThan(0);
    expect(pageErrors).toEqual([]);
  });

  test('4. ?mode=barebones isolation preserves zero addon nodes and zero hotbar', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/?mode=barebones', { waitUntil: 'domcontentloaded' });

    const skipBtn = page.locator('[role="dialog"] button', { hasText: /Skip/i }).first();
    await expect(skipBtn).toBeVisible({ timeout: 10000 });
    await skipBtn.click();

    await expect(page.locator('[data-addon]')).toHaveCount(0);
    await expect(page.locator('aside[aria-label="Macro & Quick-Action Hotbar"]')).toHaveCount(0);

    // Drawing toolbar remains clickable in barebones mode
    const wallBtn = page.locator('main button', { hasText: /Wall Line/i }).first();
    await expect(wallBtn).toBeVisible();
    await wallBtn.click();
    await expect(wallBtn).toHaveClass(/bg-amber-600/);
  });
});
