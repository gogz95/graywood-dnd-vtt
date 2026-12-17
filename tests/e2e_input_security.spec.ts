import { test, expect } from '@playwright/test';

test.describe('Real UI Input Boundaries & XSS Sanitization', () => {
  test('1. Malformed dice inputs in ChatDrawer and XSS payloads in HandoutStudio are safely neutralized', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/', { waitUntil: 'domcontentloaded' });

    const skipBtn = page.locator('[role="dialog"] button', { hasText: /Skip/i }).first();
    await expect(skipBtn).toBeVisible({ timeout: 10000 });
    await skipBtn.click();
    await expect(page.locator('[role="dialog"]')).toHaveCount(0);

    // 1. Test malformed dice formulas in real ChatDrawer input
    await page.locator('button', { hasText: /Tabletop Chat/i }).first().click();
    const chatDrawer = page.locator('aside[aria-label="Tabletop Chat Feed"]');
    await expect(chatDrawer).toBeVisible();

    const chatInput = chatDrawer.locator('input[placeholder*="Message or /r"]');
    for (const formula of ['/r 1000000d20', '/r -4d6', '/r 1d0', '/r ((((1d20+', '/r NaN']) {
      await chatInput.fill(formula);
      await chatInput.press('Enter');
    }

    // Valid roll continues working after bad inputs
    await chatInput.fill('/r 1d20+2');
    await chatInput.press('Enter');
    await expect(chatDrawer).toContainText(/\[1d20\s*\([^)]+\)\s*\+\s*2\]/);

    // Close chat drawer before navigating
    await chatDrawer.locator('button[title="Close Drawer"]').click();
    await expect(chatDrawer).toHaveCount(0);

    // 2. Navigate via real sidebar to Journal & Lore -> Handouts and inject XSS payloads
    await page.locator('aside button', { hasText: /Journal & Lore/i }).first().click();
    await page.locator('aside[aria-label="Workspace Navigation Sidebar"] nav button', { hasText: /Handouts/i }).first().click();

    const handoutTextarea = page.locator('#handout-doc-content');
    await expect(handoutTextarea).toBeVisible({ timeout: 10000 });

    const xssPayload = [
      '# Dispatch',
      '<img src=x onerror="window.__xss_detected = true">',
      '<script>window.__xss_detected = true</script>',
      '[Trap Link](javascript:alert(1))',
    ].join('\n\n');

    await handoutTextarea.fill(xssPayload);

    const previewMain = page.locator('main main').first();
    await expect(previewMain).toContainText('Trap Link');
    await expect(previewMain.locator('script')).toHaveCount(0);
    await expect(previewMain.locator('[onerror]')).toHaveCount(0);
    await expect(previewMain.locator('a[href^="javascript:"]')).toHaveCount(0);

    const xssTriggered = await page.evaluate(() => (window as any).__xss_detected === true);
    expect(xssTriggered).toBe(false);
    expect(pageErrors).toEqual([]);
  });

  test('2. ?mode=barebones keeps zero addon nodes and accepts safe dice expressions in Chat', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/?mode=barebones', { waitUntil: 'domcontentloaded' });

    const skipBtn = page.locator('[role="dialog"] button', { hasText: /Skip/i }).first();
    await expect(skipBtn).toBeVisible({ timeout: 10000 });
    await skipBtn.click();

    await expect(page.locator('[data-addon]')).toHaveCount(0);
    await expect(page.locator('aside[aria-label="Macro & Quick-Action Hotbar"]')).toHaveCount(0);

    await page.locator('button', { hasText: /Tabletop Chat/i }).first().click();
    const chatDrawer = page.locator('aside[aria-label="Tabletop Chat Feed"]');
    await expect(chatDrawer).toBeVisible();
    await chatDrawer.locator('input[placeholder*="Message or /r"]').fill('/r 1d8+1');
    await chatDrawer.locator('input[placeholder*="Message or /r"]').press('Enter');
    await expect(chatDrawer).toContainText(/\[1d8\s*\([^)]+\)\s*\+\s*1\]/);
  });
});
