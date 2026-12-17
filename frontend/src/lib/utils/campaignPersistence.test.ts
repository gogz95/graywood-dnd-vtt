import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  buildCampaignBundle,
  K_BATTLEMAT_STATE,
  restoreCampaignBundle,
  type CampaignBundle,
} from './campaignPersistence';
import { canvasStore, CANVAS_STATE_SCHEMA_VERSION } from '../../stores/canvasStore.svelte';

describe('campaignPersistence battlemat alignment', () => {
  let store: Map<string, string>;

  beforeEach(() => {
    store = new Map<string, string>();
    vi.stubGlobal('window', {
      dispatchEvent: vi.fn(),
    });
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
      setItem: (key: string, value: string) => store.set(key, String(value)),
      removeItem: (key: string) => store.delete(key),
      clear: () => store.clear(),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('exports and restores full vtt_battlemat_state including tokens, walls, grid, and fog', () => {
    canvasStore.setBackgroundTexture('/maps/crypt.webp');
    canvasStore.setGridSize(75);
    canvasStore.setGridOpacity(0.5);
    canvasStore.setWallsAndDoors(
      [{ id: 'w-1', x1: 10, y1: 20, x2: 110, y2: 20, blocksVision: true, blocksMovement: true }],
      []
    );
    canvasStore.setTokens([
      {
        id: 'tok-kael',
        name: 'Kaelen',
        x: 3,
        y: 4,
        color: '#22c55e',
        isPlayer: true,
        hp: 25,
        maxHp: 30,
        isVisible: true,
        conditions: [],
        isOrbSealed: false,
        sizeInCells: 1,
        sightRadiusFeet: 30,
      },
    ]);
    canvasStore.carveFog(['3,4']);

    const bundle = buildCampaignBundle();
    expect(bundle.battlemat?.mapImageUrl).toBe('/maps/crypt.webp');
    expect(bundle.battlemat?.gridSize).toBe(75);
    expect(bundle.battlemat?.tokens).toHaveLength(1);
    expect(bundle.battlemat?.walls).toHaveLength(1);
    expect(bundle.battlemat?.fogExplored).toEqual(['3,4']);

    // Simulate blank state before restore
    store.clear();
    canvasStore.setTokens([]);
    canvasStore.setWallsAndDoors([], []);
    canvasStore.clearFog();
    canvasStore.setBackgroundTexture('');
    canvasStore.setGridSize(60);

    const res = restoreCampaignBundle(bundle);
    expect(res.success).toBe(true);

    const restoredRaw = store.get(K_BATTLEMAT_STATE);
    expect(restoredRaw).toBeDefined();
    const restoredEnvelope = JSON.parse(restoredRaw!);
    expect(restoredEnvelope.schemaVersion).toBe(CANVAS_STATE_SCHEMA_VERSION);
    expect(restoredEnvelope.mapImageUrl).toBe('/maps/crypt.webp');
    expect(restoredEnvelope.tokens).toHaveLength(1);

    expect(canvasStore.mapImageUrl).toBe('/maps/crypt.webp');
    expect(canvasStore.gridSize).toBe(75);
    expect(canvasStore.tokens[0]?.name).toBe('Kaelen');
    expect(canvasStore.walls).toHaveLength(1);
    expect(canvasStore.fogExplored).toEqual(['3,4']);
  });

  it('restores legacy battlemat bundles into vtt_battlemat_state and canvasStore', () => {
    const legacyBundle: CampaignBundle = {
      metadata: {
        campaignName: 'Legacy Keep',
        schemaVersion: '1.0.0',
        exportTimestamp: 1700000000,
        appVersion: '1.0.0',
      },
      party: [],
      encounters: {},
      calendar: null,
      compendium: [],
      battlemat: {
        mapImageUrl: '/maps/legacy.png',
        gridSize: 80,
        gridOpacity: 0.25,
        gridSnap: false,
      },
    };

    const res = restoreCampaignBundle(legacyBundle);
    expect(res.success).toBe(true);
    expect(store.get(K_BATTLEMAT_STATE)).toBeDefined();
    expect(canvasStore.mapImageUrl).toBe('/maps/legacy.png');
    expect(canvasStore.gridSize).toBe(80);
    expect(store.get('vtt_battlemat_grid_snap')).toBe('false');
  });
});
