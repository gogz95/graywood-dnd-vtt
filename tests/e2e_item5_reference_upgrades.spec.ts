import { test, expect } from '@playwright/test';

test.describe('Roadmap Item 5: Reference-Backed Upgrades', () => {
  test('1. Expanded SRD seeding, Battlemat Undo/Redo toolbar, ISO QR + PIN rotation & combat Rest flow', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/', { waitUntil: 'domcontentloaded' });

    const skipBtn = page.locator('[role="dialog"] button', { hasText: /Skip/i }).first();
    await expect(skipBtn).toBeVisible({ timeout: 10000 });
    await skipBtn.click();

    // 1. Expanded SRD 5.1 baseline counts verified in live Compendium UI
    const sidebar = page.locator('aside[aria-label="Workspace Navigation Sidebar"]');
    await sidebar.getByRole('button', { name: /Compendium/i }).first().click();

    const monsterBadge = sidebar
      .getByRole('button', { name: /Monster Manual/i })
      .locator('span')
      .last();
    await expect(async () => {
      const txt = (await monsterBadge.textContent())?.trim() || '0';
      expect(Number(txt)).toBeGreaterThanOrEqual(60);
    }).toPass({ timeout: 10000 });

    const spellsBadge = sidebar.getByRole('button', { name: /Spells/i }).locator('span').last();
    expect(Number(((await spellsBadge.textContent()) || '0').trim())).toBeGreaterThanOrEqual(60);

    const equipBadge = sidebar
      .getByRole('button', { name: /Equipment & Items/i })
      .locator('span')
      .last();
    expect(Number(((await equipBadge.textContent()) || '0').trim())).toBeGreaterThanOrEqual(55);

    // 2. Switch to Battlemat & test Undo/Redo ring buffer via toolbar controls
    await sidebar.getByRole('button', { name: /Battlemaps/i }).click();

    const undoBtn = page.getByRole('button', { name: 'Undo Battlemat Action' });
    const redoBtn = page.getByRole('button', { name: 'Redo Battlemat Action' });
    await expect(undoBtn).toBeDisabled();
    await expect(redoBtn).toBeDisabled();

    await page.getByRole('button', { name: 'Reveal All' }).click();
    await expect(undoBtn).toBeEnabled();

    const afterRevealCount = await page.evaluate(() => {
      const raw = localStorage.getItem('vtt_battlemat_state');
      const parsed = raw ? JSON.parse(raw) : {};
      const data = parsed?.data ?? parsed;
      return Array.isArray(data?.fogExplored) ? data.fogExplored.length : 0;
    });
    expect(afterRevealCount).toBeGreaterThan(100);

    await undoBtn.click();
    await expect(redoBtn).toBeEnabled();
    const afterUndoCount = await page.evaluate(() => {
      const raw = localStorage.getItem('vtt_battlemat_state');
      const parsed = raw ? JSON.parse(raw) : {};
      const data = parsed?.data ?? parsed;
      return Array.isArray(data?.fogExplored) ? data.fogExplored.length : 0;
    });
    expect(afterUndoCount).toBe(0);

    await redoBtn.click();
    const afterRedoCount = await page.evaluate(() => {
      const raw = localStorage.getItem('vtt_battlemat_state');
      const parsed = raw ? JSON.parse(raw) : {};
      const data = parsed?.data ?? parsed;
      return Array.isArray(data?.fogExplored) ? data.fogExplored.length : 0;
    });
    expect(afterRedoCount).toBe(afterRevealCount);

    // 3. LAN ISO 18004 QR Code & PIN rotation in PairingModal
    await page.getByRole('button', { name: /Connect Phones/i }).click();
    const pairingDialog = page.locator('[role="dialog"][aria-labelledby="pairing-modal-title"]');
    await expect(pairingDialog).toBeVisible();

    const qrSvg = pairingDialog.locator('svg[data-qr-version]');
    await expect(qrSvg).toBeVisible();
    const qrVersion = Number(await qrSvg.getAttribute('data-qr-version'));
    const qrModules = Number(await qrSvg.getAttribute('data-qr-modules'));
    expect(qrVersion).toBeGreaterThanOrEqual(2);
    expect(qrModules).toBe(17 + qrVersion * 4);

    const pinInput = pairingDialog.getByLabel('Custom 4-digit Table PIN');
    await pinInput.fill('7391');
    await pairingDialog.getByRole('button', { name: 'Apply PIN' }).click();

    await expect(pairingDialog.getByTestId('active-table-pin')).toHaveText('7391');
    await expect(pairingDialog.locator('input[readonly]')).toHaveValue(/pin=7391/);
    expect(await page.evaluate(() => localStorage.getItem('vtt_active_pin'))).toBe('7391');

    await pairingDialog.getByRole('button', { name: 'Done' }).click();
    await expect(pairingDialog).toBeHidden();

    // Reopen Connect Phones modal and confirm PIN persisted in UI
    await page.getByRole('button', { name: /Connect Phones/i }).click();
    await expect(pairingDialog).toBeVisible();
    await expect(pairingDialog.getByTestId('active-table-pin')).toHaveText('7391');
    await pairingDialog.getByRole('button', { name: 'Done' }).click();
    await expect(pairingDialog).toBeHidden();

    // Verify fog mutation survives a full page reload
    await page.reload({ waitUntil: 'domcontentloaded' });
    const skipAfterReload = page.locator('[role="dialog"] button', { hasText: /Skip/i }).first();
    if (await skipAfterReload.isVisible()) {
      await skipAfterReload.click();
    }
    const persistedAfterReload = await page.evaluate(() => {
      const raw = localStorage.getItem('vtt_battlemat_state');
      const parsed = raw ? JSON.parse(raw) : {};
      const data = parsed?.data ?? parsed;
      return Array.isArray(data?.fogExplored) ? data.fogExplored.length : 0;
    });
    expect(persistedAfterReload).toBe(afterRevealCount);

    // 4. combat-automation Short/Long Rest slot interactive trigger
    const restBtn = page.locator('#rest-trigger-btn');
    await expect(restBtn).toBeVisible();
    await restBtn.click();
    await expect(page.locator('#long-rest-btn')).toBeVisible();
    await page.locator('#long-rest-btn').click();
    await expect(page.locator('#rest-popover')).toBeHidden();

    expect(pageErrors).toEqual([]);
  });

  test('2. ?mode=barebones preserves zero addon chunks and zero [data-addon] nodes', async ({
    page,
  }) => {
    const fetchedUrls: string[] = [];
    page.on('request', (req) => fetchedUrls.push(req.url()));

    await page.goto('/?mode=barebones', { waitUntil: 'networkidle' });
    const skipBtn = page.locator('[role="dialog"] button', { hasText: /Skip/i }).first();
    if (await skipBtn.isVisible()) {
      await skipBtn.click();
    }

    const addonNodes = await page.locator('[data-addon]').count();
    expect(addonNodes).toBe(0);

    const addonChunks = fetchedUrls.filter(
      (u) =>
        u.includes('/src/plugins/') ||
        u.includes('/addons/') ||
        u.includes('combat-automation') ||
        u.includes('ai-copilot')
    );
    expect(addonChunks).toEqual([]);
  });
});
