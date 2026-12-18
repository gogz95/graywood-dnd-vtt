import { test, expect } from '@playwright/test';

const liveUrl = process.env.GRAYWOOD_LIVE_SERVER_URL;

test.describe('Dual-Process Smoke: Real graywood_server + Chromium', () => {
  test.skip(!liveUrl, 'Set GRAYWOOD_LIVE_SERVER_URL to run live graywood_server smoke check');

  test('1. /api/health responds ok and unauthenticated /api/companion/network-info does not leak active_pin', async ({
    request,
  }) => {
    const healthRes = await request.get(`${liveUrl}/api/health`);
    expect(healthRes.status()).toBe(200);
    const healthBody = await healthRes.json();
    expect(healthBody).toMatchObject({ status: 'ok' });

    const infoRes = await request.get(`${liveUrl}/api/companion/network-info`, {
      headers: { 'x-forwarded-for': '203.0.113.10' },
    });
    expect([401, 403]).toContain(infoRes.status());
    const infoText = await infoRes.text();
    expect(infoText).not.toContain('active_pin');
  });

  test('2. Chromium loads workstation from live server and exchanges CLIENT_HELLO -> STATE_SNAPSHOT over real WebSocket', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(liveUrl!, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('body')).toBeVisible();

    const wsBase = liveUrl!.replace(/^http/i, 'ws').replace(/\/$/, '');
    const snapshot = await page.evaluate(async (targetWsUrl) => {
      return await new Promise<Record<string, unknown>>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error('Timed out waiting for STATE_SNAPSHOT from real graywood_server WS'));
        }, 8000);
        const ws = new WebSocket(`${targetWsUrl}/ws`);
        ws.onopen = () => {
          ws.send(JSON.stringify({ type: 'CLIENT_HELLO', role: 'player' }));
        };
        ws.onerror = () => {
          clearTimeout(timer);
          reject(new Error('WebSocket connection error against graywood_server'));
        };
        ws.onmessage = (ev) => {
          const parsed = JSON.parse(String(ev.data)) as Record<string, unknown>;
          if (parsed.type === 'STATE_SNAPSHOT') {
            clearTimeout(timer);
            ws.close();
            resolve(parsed);
          }
        };
      });
    }, wsBase);

    expect(snapshot.type).toBe('STATE_SNAPSHOT');
    expect(pageErrors).toEqual([]);
  });
});
