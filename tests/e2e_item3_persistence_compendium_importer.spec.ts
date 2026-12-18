import { test, expect } from '@playwright/test';

test.describe('Roadmap Item 3: Compendium Routing, Battlemat Persistence, Map Importer & Barebones', () => {
  test('1. Compendium sidebar Equipment & Items renders Items instead of Spells and stays in sync', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/', { waitUntil: 'domcontentloaded' });

    const skipBtn = page.locator('[role="dialog"] button', { hasText: /Skip/i }).first();
    await expect(skipBtn).toBeVisible({ timeout: 10000 });
    await skipBtn.click();

    const sidebar = page.locator('aside[aria-label="Workspace Navigation Sidebar"]');
    await sidebar.getByRole('button', { name: /Compendium/i }).first().click();

    const equipBtn = sidebar.getByRole('button', { name: /Equipment & Items/i });
    await expect(equipBtn).toBeVisible();
    await equipBtn.click();

    // CompendiumBrowser must open on Items tab (showing Equipment/Items filter & cards, NOT Spells)
    await expect(page.getByText('5e SRD 5.1 Compendium')).toBeVisible();
    await expect(page.getByRole('option', { name: 'All Rarities' }).locator('..')).toBeVisible();
    await expect(page.getByText('Potion of Healing').first()).toBeVisible();
    await expect(page.getByText('Fireball')).toHaveCount(0);

    // Sidebar Equipment & Items stays active instead of snapping back to Spells
    await expect(equipBtn).toHaveAttribute('aria-current', 'page');

    // Switching to Spells from sidebar switches CompendiumBrowser to Spells
    const spellsSideBtn = sidebar.getByRole('button', { name: /Spells/i });
    await spellsSideBtn.click();
    await expect(page.getByText('Fireball').first()).toBeVisible();
    await expect(spellsSideBtn).toHaveAttribute('aria-current', 'page');

    // Clicking Items tab inside CompendiumBrowser syncs sidebar back to Equipment & Items
    await page.getByRole('button', { name: /Items/i }).last().click();
    await expect(page.getByText('Potion of Healing').first()).toBeVisible();
    await expect(equipBtn).toHaveAttribute('aria-current', 'page');

    expect(pageErrors).toEqual([]);
  });

  test('2. Battlemat state and campaign bundle persistence align on vtt_battlemat_state across reload', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript(() => {
      if (!localStorage.getItem('__item3_seeded')) {
        localStorage.setItem('__item3_seeded', '1');
        localStorage.setItem('vtt_setup_complete', 'true');
        localStorage.setItem(
          'vtt_battlemat_state',
          JSON.stringify({
            schemaVersion: 1,
            tokens: [
              {
                id: 'tok-item3',
                name: 'Vesper',
                x: 4,
                y: 5,
                color: '#22c55e',
                isPlayer: true,
                hp: 27,
                maxHp: 30,
                isVisible: true,
                conditions: [],
                isOrbSealed: false,
                sizeInCells: 1,
                sightRadiusFeet: 30,
                elevation: 0,
              },
            ],
            walls: [
              {
                id: 'w-item3',
                x1: 0,
                y1: 0,
                x2: 200,
                y2: 0,
                blocksVision: true,
                blocksMovement: true,
              },
            ],
            doors: [],
            cityMap: null,
            mapImageUrl: '/maps/item3_crypt.webp',
            mapWidth: 1200,
            mapHeight: 800,
            gridSize: 72,
            gridOpacity: 0.4,
            gridColor: '#6366f1',
            activeTokenId: null,
            lockProjectorPan: false,
            dmViewport: { x: 0, y: 0, zoom: 1 },
            projectorViewport: { x: 0, y: 0, zoom: 1 },
            aoeTemplates: [],
            ruler: null,
            fogExplored: ['4,5'],
            dynamicLightingEnabled: true,
            wallVisibilityEnabled: true,
            effects: [],
            overheadTiles: [],
            triggerZones: [],
            addonState: {},
          })
        );
      }
    });

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('canvas').first()).toBeVisible({ timeout: 10000 });

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('canvas').first()).toBeVisible({ timeout: 10000 });
    await expect(page.getByRole('button', { name: 'Reveal All' })).toBeVisible();

    const persisted = await page.evaluate(() => {
      const raw = localStorage.getItem('vtt_battlemat_state');
      return raw ? JSON.parse(raw) : null;
    });
    expect(persisted?.mapImageUrl).toBe('/maps/item3_crypt.webp');
    expect(persisted?.gridSize).toBe(72);
    expect(persisted?.tokens?.[0]?.name).toBe('Vesper');
    expect(persisted?.fogExplored).toEqual(['4,5']);

    // Perform a live UI mutation after reload and verify it persists across another reload
    await page.getByRole('button', { name: 'Reveal All' }).click();
    await expect(page.getByRole('button', { name: 'Undo Battlemat Action' })).toBeEnabled();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('canvas').first()).toBeVisible({ timeout: 10000 });
    const persistedAfterMutation = await page.evaluate(() => {
      const raw = localStorage.getItem('vtt_battlemat_state');
      return raw ? JSON.parse(raw) : null;
    });
    expect(persistedAfterMutation?.fogExplored?.length ?? 0).toBeGreaterThan(100);
    expect(pageErrors).toEqual([]);
  });

  test('3. map-importers plugin registers imported .uvtt maps into active mapsDb.tacticalMaps and active map state', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/', { waitUntil: 'domcontentloaded' });

    const skipBtn = page.locator('[role="dialog"] button', { hasText: /Skip/i }).first();
    await expect(skipBtn).toBeVisible({ timeout: 10000 });
    await skipBtn.click();

    const importBtn = page.locator('button[title="Import Map (.uvtt / .dd2vtt / GeoJSON)"]');
    await expect(importBtn).toBeVisible({ timeout: 10000 });

    const fileInput = importBtn.locator('xpath=following-sibling::input[@type="file"]').first();
    const uvttJson = JSON.stringify({
      format: 0.3,
      name: 'Sunken Crypt UVTT',
      resolution: { pixels_per_grid: 68 },
      line_of_sight: [
        [
          { x: 1, y: 1 },
          { x: 8, y: 1 },
          { x: 8, y: 6 },
        ],
      ],
    });

    await fileInput.setInputFiles({
      name: 'sunken_crypt.uvtt',
      mimeType: 'application/json',
      buffer: Buffer.from(uvttJson, 'utf-8'),
    });

    await expect
      .poll(() => page.evaluate(() => localStorage.getItem('vtt_active_battlemap_id')))
      .toMatch(/^scene_uvtt_/);

    await expect(
      page.locator('#workstation-active-map-select option', { hasText: 'Sunken Crypt UVTT' })
    ).toHaveCount(1, { timeout: 10000 });

    const dbCheck = await page.evaluate(async () => {
      const req = indexedDB.open('VttMapsDatabase');
      return await new Promise<{ activeId: string | null; names: string[] }>((resolve, reject) => {
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('tacticalMaps', 'readonly');
          const store = tx.objectStore('tacticalMaps');
          const getAllReq = store.getAll();
          getAllReq.onsuccess = () => {
            const rows = (getAllReq.result || []) as Array<{ name: string }>;
            resolve({
              activeId: localStorage.getItem('vtt_active_battlemap_id'),
              names: rows.map((r) => r.name),
            });
          };
          getAllReq.onerror = () => reject(getAllReq.error);
        };
      });
    });

    expect(dbCheck.names).toContain('Sunken Crypt UVTT');
    expect(pageErrors).toEqual([]);
  });

  test('4. ?mode=barebones preserves zero addon nodes and zero addon chunk fetches', async ({
    page,
  }) => {
    const addonRequests: string[] = [];
    page.on('request', (req) => {
      const url = req.url();
      if (
        (url.includes('/src/plugins/') && !url.includes('/src/plugins/viewports/')) ||
        url.includes('/addons/')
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
    await expect(page.locator('aside[aria-label="Macro & Quick-Action Hotbar"]')).toHaveCount(0);
    expect(addonRequests).toEqual([]);
  });
});
