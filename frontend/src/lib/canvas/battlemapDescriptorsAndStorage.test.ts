import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { validateAndNormalizeBattlemapDescriptor } from './battlemapDescriptors';
import { VideoBackgroundRenderer } from './VideoBackgroundRenderer';
import { disposeOverheadRoofTiles, type OverheadRoofTile } from './OverheadTileLayer';
import { FLOOR_FOG_STORAGE_KEY, mapLayers } from '../stores/mapLayerStore.svelte';
import {
  GRID_CALIBRATION_STORAGE_KEY,
  loadGridCalibration,
  saveGridCalibration,
} from '../services/gridCalibration';
import { evaluateStorageHealth, requestPersistentStorage } from '../services/storageMonitor';
import { systemBus } from '../services/systemBus';

function installBrowserStubs(storageOverrides?: {
  usage?: number;
  quota?: number;
  persisted?: boolean;
  persistResult?: boolean;
}) {
  const localMap = new Map<string, string>();
  const target = new EventTarget();
  const revokeSpy = vi.fn();

  vi.stubGlobal('localStorage', {
    getItem: (k: string) => localMap.get(k) ?? null,
    setItem: (k: string, v: string) => localMap.set(k, String(v)),
    removeItem: (k: string) => localMap.delete(k),
    clear: () => localMap.clear(),
  });

  vi.stubGlobal('window', {
    location: { search: '', pathname: '/' },
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
  });

  vi.stubGlobal('URL', {
    ...URL,
    revokeObjectURL: revokeSpy,
  });

  if (storageOverrides) {
    vi.stubGlobal('navigator', {
      storage: {
        estimate: vi.fn(async () => ({
          usage: storageOverrides.usage ?? 100,
          quota: storageOverrides.quota ?? 1000,
        })),
        persisted: vi.fn(async () => storageOverrides.persisted ?? false),
        persist: vi.fn(async () => storageOverrides.persistResult ?? true),
      },
    });
  }

  return { localMap, target, revokeSpy };
}

describe('P2 Battlemap Descriptors, GPU Disposal & Storage Backup UX', () => {
  beforeEach(() => {
    installBrowserStubs();
    mapLayers.resetPersistedFloorFogs();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('validates and normalizes static_raster, animated_video, tiled_modular, and uvtt_vector descriptors while rejecting bad schemas', () => {
    expect(validateAndNormalizeBattlemapDescriptor('{bad-json').valid).toBe(false);

    const staticOk = validateAndNormalizeBattlemapDescriptor({
      schemaVersion: 1,
      id: 'map-tavern',
      name: 'Oak & Ember Tavern',
      format: 'static_raster',
      width: 2400,
      height: 1800,
      url: '/assets/tavern.webp',
      gridCalibration: { pixelsPerSquare: 70, offsetX: 12, offsetY: 8, physicalPpi: 110, feetPerSquare: 5 },
    });
    expect(staticOk.valid).toBe(true);
    expect(staticOk.descriptor?.gridCalibration?.physicalPpi).toBe(110);

    const videoOk = validateAndNormalizeBattlemapDescriptor({
      schemaVersion: 1,
      id: 'map-river',
      name: 'Flooded Gorge',
      format: 'animated_video',
      width: 1920,
      height: 1080,
      url: 'blob:river-clip.webm',
      playbackRate: 99,
    });
    expect(videoOk.valid).toBe(true);
    if (videoOk.descriptor?.format === 'animated_video') {
      expect(videoOk.descriptor.mimeType).toBe('video/webm');
      expect(videoOk.descriptor.muted).toBe(true);
      expect(videoOk.descriptor.loop).toBe(true);
      expect(videoOk.descriptor.playbackRate).toBe(4);
    }

    const tiledOk = validateAndNormalizeBattlemapDescriptor({
      schemaVersion: 1,
      id: 'map-tiles',
      name: 'Crypt Chunks',
      format: 'tiled_modular',
      width: 1024,
      height: 1024,
      tileSizePx: 512,
      tiles: [{ id: 't1', url: '/tiles/t1.png', x: 0, y: 0, width: 512, height: 512, opacity: 1.5 }],
    });
    expect(tiledOk.valid).toBe(true);
    if (tiledOk.descriptor?.format === 'tiled_modular') {
      expect(tiledOk.descriptor.tiles[0].opacity).toBe(1);
    }

    const uvttOk = validateAndNormalizeBattlemapDescriptor({
      schemaVersion: 1,
      id: 'map-uvtt',
      name: 'Shadow Vault',
      format: 'uvtt_vector',
      width: 1400,
      height: 1400,
      pixelsPerGrid: 70,
      walls: [{ id: 'w1', x1: 0, y1: 0, x2: 140, y2: 0 }],
      lights: [{ id: 'l1', x: 70, y: 70, range: 300, intensity: 5 }],
    });
    expect(uvttOk.valid).toBe(true);
    if (uvttOk.descriptor?.format === 'uvtt_vector') {
      expect(uvttOk.descriptor.lights[0].color).toBe('#fbbf24');
      expect(uvttOk.descriptor.lights[0].intensity).toBe(2);
    }

    const rejected = validateAndNormalizeBattlemapDescriptor({
      schemaVersion: 1,
      id: 'bad',
      name: 'Unsafe',
      format: 'tiled_modular',
      width: -10,
      height: 500,
      tileSizePx: 0,
      tiles: [{ id: '', url: 'javascript:alert(1)', x: 0, y: 0, width: 0, height: 10 }],
    });
    expect(rejected.valid).toBe(false);
    expect(rejected.errors.length).toBeGreaterThanOrEqual(4);
  });

  it('revokes blob URLs and disposes video elements, Pixi textures, and overhead tiles cleanly', async () => {
    const { revokeSpy } = installBrowserStubs();
    const fakeVideo: any = {
      src: '',
      loop: false,
      muted: false,
      playbackRate: 1,
      autoplay: false,
      readyState: 2,
      videoWidth: 1280,
      videoHeight: 720,
      pause: vi.fn(),
      play: vi.fn(async () => {}),
      load: vi.fn(),
      removeAttribute: vi.fn(() => {
        fakeVideo.src = '';
      }),
      onloadedmetadata: null,
      onerror: null,
    };

    const renderer = new VideoBackgroundRenderer();
    vi.stubGlobal('document', {
      createElement: () => fakeVideo,
    });

    await renderer.loadVideo('blob:animated-dungeon-1', { loop: true, muted: true });
    expect(renderer.getVideoElement()).toBe(fakeVideo);

    renderer.destroy();
    expect(fakeVideo.pause).toHaveBeenCalled();
    expect(fakeVideo.removeAttribute).toHaveBeenCalledWith('src');
    expect(revokeSpy).toHaveBeenCalledWith('blob:animated-dungeon-1');
    expect(renderer.getVideoElement()).toBeNull();
    expect(renderer.getSprite()).toBeNull();

    const roofImage = { src: 'blob:roof-tile-1' } as unknown as HTMLImageElement;
    const roofTiles: OverheadRoofTile[] = [
      {
        id: 'roof-1',
        x: 0,
        y: 0,
        width: 300,
        height: 300,
        image: roofImage,
        imageUrl: 'blob:roof-tile-1',
        currentOpacity: 1,
      },
    ];
    const disposedCount = disposeOverheadRoofTiles(roofTiles);
    expect(disposedCount).toBe(1);
    expect(revokeSpy).toHaveBeenCalledWith('blob:roof-tile-1');
    expect(roofTiles[0].image).toBeNull();
    expect((roofImage as { src: string }).src).toBe('');
  });

  it('persists per-floor fog masks and PPI/inch grid calibration across reloads', () => {
    const { localMap } = installBrowserStubs();

    mapLayers.saveFloorFog('floor-ground', ['1,2', '3,4']);
    mapLayers.saveFloorFog('floor-upper', ['9,9']);
    expect(JSON.parse(localMap.get(FLOOR_FOG_STORAGE_KEY) || '{}')).toEqual({
      'floor-ground': ['1,2', '3,4'],
      'floor-upper': ['9,9'],
    });

    // Reset memory map and verify hydratePersistedFogs restores from storage
    (mapLayers as any).floorFogMap.clear();
    mapLayers.hydratePersistedFogs();
    expect(mapLayers.getFloorFog('floor-ground')).toEqual(['1,2', '3,4']);
    expect(mapLayers.getFloorFog('floor-upper')).toEqual(['9,9']);

    const saved = saveGridCalibration(
      { pixelsPerSquare: 72, offsetX: 6, offsetY: 12, physicalPpi: 108, feetPerSquare: 5 },
      'map-dungeon-1'
    );
    expect(saved.physicalPpi).toBe(108);
    expect(localMap.get('vtt_projector_physical_ppi')).toBe('108');
    expect(localMap.get(`${GRID_CALIBRATION_STORAGE_KEY}:map-dungeon-1`)).toBeDefined();

    const loaded = loadGridCalibration('map-dungeon-1');
    expect(loaded).toEqual({
      pixelsPerSquare: 72,
      offsetX: 6,
      offsetY: 12,
      physicalPpi: 108,
      feetPerSquare: 5,
    });
  });

  it('requests navigator.storage.persist() and emits quota/eviction banner warnings when tight or denied', async () => {
    const events: any[] = [];
    const unsub = systemBus.on('STORAGE_QUOTA_WARNING', (payload) => events.push(payload));

    // Case 1: Persistence granted + low usage -> no warning
    installBrowserStubs({ usage: 200, quota: 1000, persisted: false, persistResult: true });
    const persistRes = await requestPersistentStorage();
    expect(persistRes).toEqual({ persisted: true, status: 'granted' });
    const healthy = await evaluateStorageHealth({ requestPersist: true });
    expect(healthy.shouldWarn).toBe(false);
    expect(healthy.warningReason).toBeNull();
    expect(events).toHaveLength(0);

    // Case 2: Persistence denied -> warns persistence_denied
    installBrowserStubs({ usage: 200, quota: 1000, persisted: false, persistResult: false });
    const denied = await evaluateStorageHealth({ requestPersist: true });
    expect(denied.shouldWarn).toBe(true);
    expect(denied.warningReason).toBe('persistence_denied');
    expect(denied.message).toMatch(/evictable/i);

    // Case 3: Persistence granted + usage >= 80% -> warns quota_tight
    installBrowserStubs({ usage: 850, quota: 1000, persisted: true, persistResult: true });
    const tight = await evaluateStorageHealth({ requestPersist: true });
    expect(tight.shouldWarn).toBe(true);
    expect(tight.warningReason).toBe('quota_tight');
    expect(tight.message).toMatch(/85% full/i);

    // Case 4: Both denied and tight -> warns both
    installBrowserStubs({ usage: 920, quota: 1000, persisted: false, persistResult: false });
    const both = await evaluateStorageHealth({ requestPersist: true });
    expect(both.shouldWarn).toBe(true);
    expect(both.warningReason).toBe('both');
    expect(events.length).toBeGreaterThanOrEqual(3);

    unsub();
  });
});
