import { test, expect } from '@playwright/test';

test.describe('Roadmap Item 2: WebSocket & Companion Sync', () => {
  test('1. /mobile companion receives AuthSuccess + CombatantSync and emits canonical UpdateHp and CharacterSync payloads', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const receivedFrames: Array<Record<string, any>> = [];

    await page.routeWebSocket('**/ws/companion', (ws) => {
      ws.onMessage((raw) => {
        const msg = JSON.parse(String(raw));
        receivedFrames.push(msg);

        if (msg.type === 'Auth') {
          ws.send(
            JSON.stringify({
              type: 'AuthSuccess',
              session_id: 'ses-test-1',
              campaign_name: 'Graywood Campaign',
              character_id: 'char-kael',
              character_name: 'Kaelen',
            })
          );
          ws.send(
            JSON.stringify({
              type: 'CombatantSync',
              combatants: [
                {
                  id: 'char-kael',
                  name: 'Kaelen',
                  hp: 24,
                  max_hp: 32,
                  temp_hp: 4,
                  ac: 17,
                  initiative: 15,
                  is_player: true,
                  conditions: [],
                },
              ],
            })
          );
        }
      });
    });

    await page.goto('/mobile');
    await expect(page.getByRole('heading', { name: 'Join Table Session' })).toBeVisible();

    await page.locator('#char-name-input').fill('Kaelen');
    for (const digit of ['4', '2', '4', '2']) {
      await page.getByRole('button', { name: digit, exact: true }).click();
    }

    await expect(page.getByText('Connected', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Kaelen' })).toBeVisible();
    await expect(page.getByText('+4 Temp')).toBeVisible();

    // Quick -5: absorbs +4 Temp HP and 1 real HP -> 23 HP, 0 Temp HP
    await page.getByRole('button', { name: '-5', exact: true }).click();
    await expect
      .poll(() =>
        receivedFrames.find(
          (f) => f.type === 'UpdateHp' && f.entity_id === 'char-kael' && f.current_hp === 23
        )
      )
      .toEqual({
        type: 'UpdateHp',
        entity_id: 'char-kael',
        current_hp: 23,
        temp_hp: 0,
      });

    // Calculator Temp HP: sets temp_hp = 6 and emits canonical UpdateHp
    await page.getByRole('button', { name: 'Damage / Heal Calc' }).click();
    await page.getByPlaceholder('Enter amount…').fill('6');
    await page.getByRole('button', { name: /Temp HP/i }).click();
    await expect(page.getByText('+6 Temp')).toBeVisible();

    await expect
      .poll(() =>
        receivedFrames.find(
          (f) => f.type === 'UpdateHp' && f.entity_id === 'char-kael' && f.temp_hp === 6
        )
      )
      .toEqual({
        type: 'UpdateHp',
        entity_id: 'char-kael',
        current_hp: 23,
        temp_hp: 6,
      });

    // Spell slot toggle emits CharacterSync with character_id + current_hp + temp_hp + spell_slots
    await page.getByRole('button', { name: /Spells/i }).click();
    await page.getByRole('button', { name: 'Toggle spell slot level 1 bubble 2' }).click();

    await expect
      .poll(() =>
        receivedFrames.find(
          (f) => f.type === 'CharacterSync' && f.spell_slots?.['1']?.used === 2
        )
      )
      .toMatchObject({
        type: 'CharacterSync',
        character_id: 'char-kael',
        character_name: 'Kaelen',
        current_hp: 23,
        temp_hp: 6,
        spell_slots: {
          '1': { total: 4, used: 2 },
        },
      });

    expect(pageErrors).toEqual([]);
  });

  test('2. /play WebSocket handshake sends CLIENT_HELLO + AUTH_REQUEST and handles AUTH_SUCCESS, STATE_SNAPSHOT, HP_UPDATE, and AUTH_FAILURE', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const wsFrames: Array<Record<string, any>> = [];

    await page.routeWebSocket('**/ws*', (ws) => {
      ws.onMessage((raw) => {
        const msg = JSON.parse(String(raw));
        wsFrames.push(msg);

        if (msg.type === 'CLIENT_HELLO') {
          ws.send(
            JSON.stringify({
              type: 'STATE_SNAPSHOT',
              tokens: [
                {
                  instance_id: 'tok-kael',
                  id: 'tok-kael',
                  scene_id: 'scene-vault',
                  entity_id: 'char-kael',
                  name: 'Kaelen',
                  x: 120,
                  y: 240,
                  elevation: 15,
                },
              ],
              payload: {
                activeSceneId: 'scene-vault',
                scene_id: 'scene-vault',
                tokens: [
                  {
                    instance_id: 'tok-kael',
                    id: 'tok-kael',
                    scene_id: 'scene-vault',
                    entity_id: 'char-kael',
                    name: 'Kaelen',
                    x: 120,
                    y: 240,
                    elevation: 15,
                  },
                ],
                combat: { encounter_id: 'encounter-001', round: 1, current_turn_index: 0 },
              },
            })
          );
        } else if (msg.type === 'AUTH_REQUEST') {
          if (msg.pin === '4242') {
            ws.send(
              JSON.stringify({
                type: 'AUTH_SUCCESS',
                character_id: 'char-kael',
                character_name: 'Kaelen',
                session_id: 'char-kael',
                campaign_name: 'Graywood',
                token: 'signed-tok-kael',
                role: 'player',
              })
            );
            ws.send(
              JSON.stringify({
                type: 'HP_UPDATE',
                character_id: 'char-kael',
                current_hp: 19,
                temp_hp: 5,
              })
            );
            ws.send(
              JSON.stringify({
                type: 'CHARACTER_SYNC',
                character_id: 'char-kael',
                character_name: 'Kaelen',
                current_hp: 19,
                temp_hp: 5,
                spell_slots: { '1': { total: 4, used: 2 } },
              })
            );
          } else {
            ws.send(
              JSON.stringify({
                type: 'AUTH_FAILURE',
                message: 'Invalid PIN',
              })
            );
          }
        }
      });
    });

    await page.addInitScript(() => {
      (window as any).__syncEvents = [];
      window.addEventListener('vtt:character-sync', (ev: any) => {
        (window as any).__syncEvents.push(ev.detail);
      });
      localStorage.setItem(
        'vtt_party_roster',
        JSON.stringify([
          {
            id: 'char-kael',
            name: 'Kaelen',
            playerName: 'Tester',
            class: 'Fighter',
            level: 3,
            pin: '4242',
            hpCurrent: 28,
            hpMax: 32,
            ac: 16,
            speed: 30,
            passivePerception: 12,
            isOnline: true,
            isNpc: false,
            conditions: [],
          },
        ])
      );
    });

    await page.goto('/play?pin=4242');

    await expect
      .poll(() => wsFrames.some((f) => f.type === 'CLIENT_HELLO'))
      .toBe(true);
    await expect
      .poll(() => wsFrames.some((f) => f.type === 'AUTH_REQUEST' && f.pin === '4242'))
      .toBe(true);

    await expect
      .poll(() =>
        page.evaluate(() => ({
          token: sessionStorage.getItem('vtt_last_player_token'),
          syncCount: ((window as any).__syncEvents || []).length,
        }))
      )
      .toEqual({
        token: 'signed-tok-kael',
        syncCount: 1,
      });

    // Assert real rendered /play UI displays character name and synced HP update (19 / 32 HP)
    await expect(page.getByRole('heading', { name: 'Kaelen' })).toBeVisible({ timeout: 10000 });
    await expect(page.getByText('19 / 32 HP')).toBeVisible({ timeout: 10000 });

    // Wrong PIN clears credentials and keeps auth locked
    await page.goto('/play?pin=0000');
    await expect
      .poll(() => wsFrames.some((f) => f.type === 'AUTH_REQUEST' && f.pin === '0000'))
      .toBe(true);
    await expect(page.getByText('Invalid PIN')).toBeVisible();
    const tokenAfterBadPin = await page.evaluate(() =>
      sessionStorage.getItem('vtt_last_player_token')
    );
    expect(tokenAfterBadPin).toBeNull();
    expect(pageErrors).toEqual([]);
  });

  test('3. ?mode=barebones preserves zero addon nodes and zero addon chunk fetches', async ({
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

    await page.goto('/?mode=barebones', { waitUntil: 'domcontentloaded' });
    const skipBtn = page.locator('[role="dialog"] button', { hasText: /Skip/i }).first();
    await expect(skipBtn).toBeVisible({ timeout: 10000 });
    await skipBtn.click();

    await expect(page.locator('[data-addon]')).toHaveCount(0);
    await expect(page.locator('aside[aria-label="Macro & Quick-Action Hotbar"]')).toHaveCount(0);
    expect(addonRequests).toEqual([]);
  });
});
