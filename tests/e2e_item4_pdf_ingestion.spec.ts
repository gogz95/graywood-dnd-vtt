import { test, expect } from '@playwright/test';

test.describe('Roadmap Item 4: PDF Ingestion, Parsing & Batch Queue Resilience', () => {
  test('1. Missing/0B SOURCE & corrupt PDF fail cleanly while valid monster book completes in the same batch', async ({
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
    await sidebar.getByRole('button', { name: /Asset Ingest Pipeline/i }).click();

    const modal = page.locator('[role="dialog"][aria-labelledby="ingest-modal-title"]');
    await expect(modal).toBeVisible();

    const fileInput = modal.locator('input[type="file"]');
    const buildMinimalPdf = (lines: string[]): Buffer => {
      const escaped = lines.map((l) =>
        `(${l.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')}) Tj 0 -16 Td`
      );
      const streamBody = `BT\n/F1 12 Tf\n50 760 Td\n${escaped.join('\n')}\nET\n`;
      const objects = [
        '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
        '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
        '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n',
        '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
        `5 0 obj\n<< /Length ${Buffer.byteLength(streamBody, 'latin1')} >>\nstream\n${streamBody}endstream\nendobj\n`,
      ];
      let pdf = '%PDF-1.4\n';
      const offsets: number[] = [0];
      for (const obj of objects) {
        offsets.push(Buffer.byteLength(pdf, 'latin1'));
        pdf += obj;
      }
      const xrefOffset = Buffer.byteLength(pdf, 'latin1');
      pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
      for (let i = 1; i < offsets.length; i++) {
        pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
      }
      pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
      return Buffer.from(pdf, 'latin1');
    };

    const validMonsterPdf = buildMinimalPdf([
      'Ash Wyvern',
      'Large dragon, unaligned',
      'Armor Class 16 (natural armor)',
      'Hit Points 110 (13d10 + 39)',
      'Speed 20 ft., fly 80 ft.',
      'Challenge 6 (2,300 XP)',
      'Frost Beetle Swarm',
      'Swarm of Tiny beasts, unaligned',
      'AC 13',
      'HP 22 (5d8)',
      'CR 1/2',
      'Cinder Bolt',
      '1st-level evocation',
      'Casting Time: 1 action',
      'Range: 90 feet',
      'Components: V, S',
      'Duration: Instantaneous',
      'Hurls a bolt of cinders.',
      'Ember Amulet',
      'Wondrous item, uncommon (requires attunement)',
      'Grants fire resistance once per short rest.',
    ]);

    await fileInput.setInputFiles([
      {
        name: 'SOURCE',
        mimeType: 'application/octet-stream',
        buffer: Buffer.alloc(0),
      },
      {
        name: 'corrupt_sourcebook.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('NOT A REAL PDF FILE', 'utf-8'),
      },
      {
        name: 'creature_tome.pdf',
        mimeType: 'application/pdf',
        buffer: validMonsterPdf,
      },
    ]);

    // Extensionless SOURCE file must NOT show ".SOURCE · 0 B"
    await expect(modal.getByText('.SOURCE')).toHaveCount(0);
    await expect(modal.getByText('SOURCE · 0 B')).toBeVisible();
    await expect(modal.getByText('3 items ready to ingest')).toBeVisible();

    await modal.getByRole('button', { name: /Start Ingestion/i }).click();

    // Missing/corrupt files fail explicitly; valid monster book finishes Done in the same batch
    await expect(modal.getByText('Failed', { exact: true })).toHaveCount(2, { timeout: 15000 });
    await expect(modal.getByText('Done', { exact: true })).toHaveCount(1);
    await expect(modal.getByText(/empty \(0 B\) or unreadable/i)).toBeVisible();
    await expect(modal.getByText(/Invalid PDF header/i)).toBeVisible();
    await expect(modal.getByText(/extracted 2 monsters, 1 spells/i)).toBeVisible();

    // Clear Finished removes ONLY Done entries while preserving Failed (and needs_ocr) retryable items
    await expect(modal.getByRole('button', { name: 'Export Pack' })).toBeVisible();
    await modal.getByRole('button', { name: 'Clear Finished' }).click();
    await expect(modal.getByText('Done', { exact: true })).toHaveCount(0);
    await expect(modal.getByText('Failed', { exact: true })).toHaveCount(2);

    // Retry Failed re-queues the 2 preserved failed items cleanly
    const retryBtn = modal.getByRole('button', { name: 'Retry Failed' });
    await expect(retryBtn).toBeVisible();
    await retryBtn.click();
    await expect(modal.getByText('2 items ready to ingest')).toBeVisible();
    await expect(modal.getByText('Queued', { exact: true })).toHaveCount(2);

    // Verify extracted Ash Wyvern is live in Monster Manual UI and persists across reload
    await modal.getByRole('button', { name: 'Close Ingestion Modal' }).click();
    await expect(modal).toBeHidden();
    await sidebar.getByRole('button', { name: /Bestiary/i }).first().click();
    await sidebar.getByRole('button', { name: /Monster Manual/i }).click();
    await expect(page.getByText('Ash Wyvern').first()).toBeVisible({ timeout: 10000 });

    await page.reload({ waitUntil: 'domcontentloaded' });
    const skipAfterReload = page.locator('[role="dialog"] button', { hasText: /Skip/i }).first();
    if (await skipAfterReload.isVisible()) {
      await skipAfterReload.click();
    }
    const reloadedSidebar = page.locator('aside[aria-label="Workspace Navigation Sidebar"]');
    await reloadedSidebar.getByRole('button', { name: /Bestiary/i }).first().click();
    await reloadedSidebar.getByRole('button', { name: /Monster Manual/i }).click();
    await expect(page.getByText('Ash Wyvern').first()).toBeVisible({ timeout: 10000 });

    expect(pageErrors).toEqual([]);
  });

  test('2. ?mode=barebones preserves zero addon nodes and zero addon chunk fetches', async ({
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
