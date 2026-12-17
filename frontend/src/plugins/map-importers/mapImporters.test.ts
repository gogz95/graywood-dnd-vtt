import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { importMapFile } from './index';
import { mapsDb } from '$lib/db/mapsDb';
import { dexieDb } from '$lib/db/dexieDb';
import { mapStore } from '$lib/stores/mapStore.svelte';
import { canvasStore } from '../../stores/canvasStore.svelte';

describe('map-importers plugin active map/scene registration', () => {
  let localStore: Map<string, string>;
  let dispatchedEvents: string[];

  beforeEach(async () => {
    localStore = new Map<string, string>();
    dispatchedEvents = [];
    vi.stubGlobal('window', {
      innerWidth: 1280,
      innerHeight: 720,
      dispatchEvent: vi.fn((ev: Event) => {
        dispatchedEvents.push(ev.type);
        return true;
      }),
    });
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => (localStore.has(key) ? localStore.get(key)! : null),
      setItem: (key: string, value: string) => localStore.set(key, String(value)),
      removeItem: (key: string) => localStore.delete(key),
      clear: () => localStore.clear(),
    });
    await mapsDb.tacticalMaps.clear();
    await dexieDb.scenes.clear();
  });

  afterEach(async () => {
    await mapsDb.tacticalMaps.clear();
    await dexieDb.scenes.clear();
    vi.unstubAllGlobals();
  });

  it('registers imported .uvtt maps into mapsDb.tacticalMaps, mapStore, canvasStore, and dexieDb.scenes', async () => {
    const uvttPayload = {
      format: 0.3,
      name: 'Sunken Shrine UVTT',
      resolution: { pixels_per_grid: 70 },
      line_of_sight: [
        [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 10, y: 8 },
        ],
      ],
      portals: [
        {
          bounds: [
            { x: 4, y: 8 },
            { x: 5, y: 8 },
          ],
          closed: true,
        },
      ],
    };

    const file = new File([JSON.stringify(uvttPayload)], 'sunken_shrine.uvtt', {
      type: 'application/json',
    });

    const scene = await importMapFile(file);
    expect(scene.name).toBe('Sunken Shrine UVTT');
    expect(scene.walls).toHaveLength(3);

    const tacticalMaps = await mapsDb.tacticalMaps.toArray();
    expect(tacticalMaps).toHaveLength(1);
    expect(tacticalMaps[0].id).toBe(scene.id);
    expect(tacticalMaps[0].name).toBe('Sunken Shrine UVTT');
    expect(tacticalMaps[0].walls).toHaveLength(3);

    const legacyScenes = await dexieDb.scenes.toArray();
    expect(legacyScenes).toHaveLength(1);
    expect(legacyScenes[0].id).toBe(scene.id);

    expect(localStore.get('vtt_active_battlemap_id')).toBe(scene.id);
    expect(mapStore.activeMapId).toBe(scene.id);
    expect(mapStore.activeMapName).toBe('Sunken Shrine UVTT');
    expect(canvasStore.walls).toHaveLength(3);
    expect(canvasStore.gridSize).toBe(70);
    expect(dispatchedEvents).toContain('vtt:maps-updated');
    expect(dispatchedEvents).toContain('vtt:load-battle-map');
  });
});
