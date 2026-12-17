import { test, expect } from '@playwright/test';

test.describe('Real Combat Tracker & Reload Persistence', () => {
  test('Creates encounter, stages combatants, tracks HP/initiative turns via UI, and persists across reload', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/', { waitUntil: 'domcontentloaded' });

    const skipBtn = page.locator('[role="dialog"] button', { hasText: /Skip/i }).first();
    await expect(skipBtn).toBeVisible({ timeout: 10000 });
    await skipBtn.click();
    await expect(page.locator('[role="dialog"]')).toHaveCount(0);

    // Open Encounters from the header button (no force: true)
    await page.locator('header button', { hasText: /Encounters/i }).first().click();
    const stageMain = page.locator('main').first();
    await expect(stageMain).toContainText('Party CR:');

    // Create a fresh encounter
    await stageMain.locator('button', { hasText: /^\+ New$/ }).click();
    await stageMain.locator('input[placeholder="Encounter name…"]').fill('Cragmaw Ambush');
    await stageMain.locator('button', { hasText: /^Create$/ }).click();
    await expect(stageMain.locator('select').first()).toContainText('Cragmaw Ambush');

    // Add hero combatant (Init 18, HP 30, AC 16)
    await stageMain.locator('button', { hasText: /^\+ Add$/ }).click();
    const nameInput = stageMain.locator('input[placeholder*="Search SRD Monster"]');
    const numInputs = stageMain.locator('.grid-cols-5 input[type="number"]');
    await nameInput.fill('Valen Vanguard');
    await numInputs.nth(0).fill('18');
    await numInputs.nth(1).fill('30');
    await numInputs.nth(2).fill('16');
    await stageMain.locator('button', { hasText: /^Add to Staging$/ }).click();

    // Add monster combatant (Init 12, HP 14, AC 13)
    await stageMain.locator('button', { hasText: /^\+ Add$/ }).click();
    const monsterCheckbox = stageMain.locator('label', { hasText: /Monster \/ NPC/i }).locator('input[type="checkbox"]');
    await nameInput.fill('Goblin Scout');
    await numInputs.nth(0).fill('12');
    await numInputs.nth(1).fill('14');
    await numInputs.nth(2).fill('13');
    await monsterCheckbox.check();
    await stageMain.locator('button', { hasText: /^Add to Staging$/ }).click();

    // Verify both combatants appear
    await expect(stageMain).toContainText('Valen Vanguard');
    await expect(stageMain).toContainText('Goblin Scout');

    // Start Combat, advance turn twice -> Round increments to 2
    await stageMain.locator('button', { hasText: /Begin Combat/i }).click();
    await expect(stageMain).toContainText('Round 1');
    await stageMain.locator('button', { hasText: /^Next ▶$/ }).click();
    await stageMain.locator('button', { hasText: /^Next ▶$/ }).click();
    await expect(stageMain).toContainText('Round 2');

    // Apply -6 damage to Goblin Scout via inline HP delta input
    const goblinRow = stageMain.locator('[role="button"]', { hasText: 'Goblin Scout' }).first();
    await goblinRow.locator('input[placeholder="±HP"]').fill('-6');
    await goblinRow.locator('button', { hasText: /^✓$/ }).click();
    await expect(goblinRow).toContainText('8/14');

    // Reload page, navigate back to Encounters, and assert real state survived reload
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('header button', { hasText: /Encounters/i }).first().click();

    const reloadedMain = page.locator('main').first();
    await expect(reloadedMain.locator('select').first()).toContainText('Cragmaw Ambush');
    await expect(reloadedMain).toContainText('Valen Vanguard');
    const reloadedGoblinRow = reloadedMain.locator('[role="button"]', { hasText: 'Goblin Scout' }).first();
    await expect(reloadedGoblinRow).toContainText('8/14');

    expect(pageErrors).toEqual([]);
  });
});
