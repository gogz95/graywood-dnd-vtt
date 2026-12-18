import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { AudioEngine, audioEngine } from './AudioEngine';
import { soundEngine } from '../../plugins/soundboard/services/soundEngine';
import {
  deleteCampaignSoundboardPreset,
  getSoundboardPresetStorageKey,
  loadCampaignSoundboardPresets,
  saveCampaignSoundboardPreset,
  serializeSoundboardPreset,
  stripDmOnlyPresetPads,
  validateSoundboardPreset,
} from './soundboardPresets';

function installFakeDomGlobals(MockAC?: unknown) {
  const store = new Map<string, string>();
  const target = new EventTarget();
  const localStorageStub = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, String(v)),
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear(),
  };
  const windowStub = {
    location: { search: '', pathname: '/' },
    AudioContext: MockAC,
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
  };
  vi.stubGlobal('localStorage', localStorageStub);
  vi.stubGlobal('window', windowStub);
  return { localStorageStub, windowStub };
}

function createFakeAudioContextMock(createdInstances: unknown[]) {
  return class MockAudioContext {
    state: AudioContextState = 'running';
    currentTime = 1;
    sampleRate = 44100;
    destination = {};
    closed = false;

    constructor() {
      createdInstances.push(this);
    }

    createGain() {
      const gainObj = {
        value: 1,
        setValueAtTime: vi.fn((v: number) => {
          gainObj.value = v;
        }),
        linearRampToValueAtTime: vi.fn((v: number) => {
          gainObj.value = v;
        }),
        exponentialRampToValueAtTime: vi.fn((v: number) => {
          gainObj.value = v;
        }),
        cancelScheduledValues: vi.fn(),
      };
      return {
        gain: gainObj,
        connect: vi.fn(),
        disconnect: vi.fn(),
      };
    }

    createOscillator() {
      return {
        type: 'sine',
        frequency: {
          setValueAtTime: vi.fn(),
          linearRampToValueAtTime: vi.fn(),
          exponentialRampToValueAtTime: vi.fn(),
        },
        connect: vi.fn(),
        disconnect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      };
    }

    createBiquadFilter() {
      return {
        type: 'lowpass',
        frequency: {
          setValueAtTime: vi.fn(),
          linearRampToValueAtTime: vi.fn(),
          exponentialRampToValueAtTime: vi.fn(),
        },
        Q: { setValueAtTime: vi.fn() },
        connect: vi.fn(),
      };
    }

    resume = vi.fn(async () => {
      this.state = 'running';
    });

    close = vi.fn(async () => {
      this.closed = true;
      this.state = 'closed';
    });
  };
}

describe('P2 Soundboard Presets, Catalog Indexing & WS Sync', () => {
  beforeEach(() => {
    installFakeDomGlobals();
    audioEngine.stopAll();
  });

  afterEach(() => {
    soundEngine.dispose();
    audioEngine.dispose();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('rejects malformed soundboard preset JSON & bad schemas without breaking existing pads', () => {
    const engine = new AudioEngine();
    engine.addSfxButton({
      id: 'pad-existing',
      label: 'Existing Bell',
      hotkey: 1,
      url: null,
      procedural: true,
      stem: 'sfx',
    });

    expect(validateSoundboardPreset('{not json').valid).toBe(false);
    expect(
      validateSoundboardPreset({
        schemaVersion: 2,
        id: 'p1',
        name: 'Bad Version',
        updatedAt: 'invalid-date',
        pads: [],
      }).valid
    ).toBe(false);

    const badImport = engine.importSoundboardPreset({
      schemaVersion: 1,
      id: 'p-bad',
      name: 'Unsafe Pad',
      updatedAt: new Date().toISOString(),
      volumes: { master: 1.5 },
      ducking: { enabled: true, floorRatio: 2, durationMs: 10, stems: ['invalid' as any] },
      pads: [
        {
          id: 'bad-url',
          label: 'XSS',
          stem: 'bad_stem' as any,
          hotkey: 12,
          url: 'javascript:alert(1)',
          procedural: false,
          volume: -1,
        },
      ],
    });

    expect(badImport.valid).toBe(false);
    expect(badImport.imported).toBe(0);
    expect(badImport.errors.length).toBeGreaterThanOrEqual(5);
    expect(engine.getSfxButtons().map((b) => b.id)).toEqual(['pad-existing']);
    engine.dispose();
  });

  it('round-trips JSON preset export/import and persists per-campaign presets under vtt_addon:soundboard', () => {
    const engineA = new AudioEngine();
    engineA.setMasterVolume(0.75);
    engineA.setAmbienceVolume(0.5);
    engineA.setCombatMusicVolume(0.9);
    engineA.setSfxVolume(0.85);

    engineA.addSfxButton({
      id: 'pad-thunder',
      label: 'Thunderclap',
      hotkey: 2,
      url: '/audio/thunder.ogg',
      assetId: 'asset-thunder-1',
      procedural: false,
      stem: 'sfx',
      category: 'Weather',
      volume: 0.9,
      ducking: { enabled: true, floorRatio: 0.3, durationMs: 600, stems: ['ambience', 'combatMusic'] },
      dmOnly: false,
    });
    engineA.addSfxButton({
      id: 'pad-ambush',
      label: 'Secret Ambush Cue',
      hotkey: 9,
      url: null,
      procedural: true,
      stem: 'combatMusic',
      dmOnly: true,
    });

    const exported = engineA.exportSoundboardPreset('Storm Front', {
      id: 'storm-front-1',
      campaignId: 'iron-coast',
    });
    const json = serializeSoundboardPreset(exported);
    const saveRes = saveCampaignSoundboardPreset(exported, 'iron-coast');
    expect(saveRes.saved).toBe(true);
    expect(getSoundboardPresetStorageKey('iron-coast')).toBe('vtt_addon:soundboard:presets:iron-coast');

    const loadedList = loadCampaignSoundboardPresets('iron-coast');
    expect(loadedList).toHaveLength(1);
    expect(loadedList[0].name).toBe('Storm Front');

    const engineB = new AudioEngine();
    const importRes = engineB.importSoundboardPreset(json, { replace: true });
    expect(importRes.valid).toBe(true);
    expect(importRes.imported).toBe(2);
    expect(engineB.getAmbienceVolume()).toBe(0.5);
    expect(engineB.getCombatMusicVolume()).toBe(0.9);
    expect(engineB.getSfxButtons().find((p) => p.id === 'pad-thunder')).toMatchObject({
      assetId: 'asset-thunder-1',
      stem: 'sfx',
      volume: 0.9,
      ducking: { enabled: true, floorRatio: 0.3, durationMs: 600 },
    });

    const stripped = stripDmOnlyPresetPads(exported);
    expect(stripped.pads.map((p) => p.id)).toEqual(['pad-thunder']);
    expect(deleteCampaignSoundboardPreset('storm-front-1', 'iron-coast')).toBe(true);
    expect(loadCampaignSoundboardPresets('iron-coast')).toHaveLength(0);

    engineA.dispose();
    engineB.dispose();
  });

  it('indexes vtt:audio-track-registered and campaign audio catalog entries without duplicating AudioContext', async () => {
    const created: unknown[] = [];
    const { windowStub } = installFakeDomGlobals(createFakeAudioContextMock(created));

    // Attach listeners + allocate single shared AudioContext
    await audioEngine.resumeContext();
    expect(created).toHaveLength(1);

    windowStub.dispatchEvent(
      new CustomEvent('vtt:audio-track-registered', {
        detail: { id: 'storm-rain', name: 'Storm Rain.ogg', bus: 'ambient', url: '/assets/storm-rain.ogg' },
      })
    );

    const indexed = await audioEngine.indexCampaignAudioAssets(async () =>
      new Response(
        JSON.stringify({
          assets: [
            { id: 'a1', name: 'sword-hit-sfx.wav', url: '/assets/sword-hit-sfx.wav' },
            { id: 'a2', name: 'boss-battle.mp3', url: '/assets/boss-battle.mp3' },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    expect(indexed).toBe(2);
    expect(audioEngine.getCatalog({ stem: 'ambience' }).map((c) => c.id)).toContain('storm-rain');
    expect(audioEngine.getCatalog({ stem: 'sfx', query: 'sword-hit-sfx' })).toHaveLength(1);
    expect(audioEngine.getCatalog({ stem: 'combatMusic' }).map((c) => c.id)).toContain('a2');

    // Triggering plugin SoundEngine should reuse shared AudioContext rather than allocating a second one
    soundEngine.playTurnChime();
    expect(created).toHaveLength(1);

    soundEngine.dispose();
    expect((created[0] as { closed: boolean }).closed).toBe(false);

    audioEngine.dispose();
    expect((created[0] as { closed: boolean }).closed).toBe(true);
  });

  it('ducks both ambience and combatMusic stems safely even from 0 volume and cleans up listeners/timers on dispose', async () => {
    vi.useFakeTimers();
    const created: unknown[] = [];
    const { windowStub } = installFakeDomGlobals(createFakeAudioContextMock(created));
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    const engine = new AudioEngine();
    await engine.resumeContext();
    engine.setAmbienceVolume(0.8);
    engine.setCombatMusicVolume(0);

    engine.duckStems({ durationMs: 400, floorRatio: 0.25, stems: ['ambience', 'combatMusic'] });
    expect(engine.getIsDucked()).toBe(true);

    vi.advanceTimersByTime(450);
    expect(engine.getIsDucked()).toBe(false);

    const detachSync = engine.attachRemoteSyncListener({ allowDmOnly: false });
    engine.dispose();
    detachSync();
    revokeSpy.mockRestore();

    windowStub.dispatchEvent(
      new CustomEvent('vtt:soundboard-sync', {
        detail: { type: 'SOUNDBOARD_STOP', stem: 'all' },
      })
    );
    expect(engine.getIsDucked()).toBe(false);
  });

  it('filters dmOnly triggers/presets and guards unauthenticated /play remote sync frames', async () => {
    const created: unknown[] = [];
    const { windowStub } = installFakeDomGlobals(createFakeAudioContextMock(created));

    const engine = new AudioEngine();
    engine.addSfxButton({
      id: 'sfx-secret',
      label: 'Hidden Trap Trigger',
      hotkey: null,
      url: null,
      procedural: true,
      stem: 'sfx',
      dmOnly: true,
    });

    const blocked = await engine.applyRemoteSyncEvent(
      { type: 'SOUNDBOARD_TRIGGER', padId: 'sfx-secret', dmOnly: true },
      { allowDmOnly: false }
    );
    expect(blocked).toBe(false);

    const presetApplied = await engine.applyRemoteSyncEvent(
      {
        type: 'SOUNDBOARD_PRESET',
        replace: true,
        preset: {
          schemaVersion: 1,
          id: 'p-sync',
          name: 'Synced Board',
          updatedAt: new Date().toISOString(),
          pads: [
            { id: 'pub-bell', label: 'Public Bell', stem: 'sfx', hotkey: 1, url: null, procedural: true, dmOnly: false },
            { id: 'dm-cue', label: 'DM Spoiler', stem: 'sfx', hotkey: 2, url: null, procedural: true, dmOnly: true },
          ],
        },
      },
      { allowDmOnly: false }
    );
    expect(presetApplied).toBe(true);
    expect(engine.getSfxButtons().map((p) => p.id)).toEqual(['pub-bell']);

    let authed = false;
    const detach = engine.attachRemoteSyncListener({
      allowDmOnly: false,
      guard: () => authed,
    });

    windowStub.dispatchEvent(
      new CustomEvent('vtt:soundboard-sync', {
        detail: { type: 'SOUNDBOARD_TRIGGER', padId: 'pub-bell' },
      })
    );
    expect(created).toHaveLength(0);

    authed = true;
    windowStub.dispatchEvent(
      new CustomEvent('vtt:soundboard-sync', {
        detail: { type: 'SOUNDBOARD_TRIGGER', padId: 'pub-bell' },
      })
    );
    await vi.waitFor(() => expect(created).toHaveLength(1));

    detach();
    engine.dispose();
  });
});
