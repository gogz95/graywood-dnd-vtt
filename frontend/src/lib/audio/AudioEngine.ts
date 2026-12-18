// AudioEngine.ts — Production-Ready Multi-Bus Web Audio Engine
// Ambience, Combat Music, and SFX Busses with cross-stem ducking, catalog indexing & validated presets
// Synthesizer Fallbacks: Web Audio procedural synthesizers working out of the box

import { apiFetch } from '../network/backendHealth';
import {
  type SoundboardDuckingConfig,
  type SoundboardPadPreset,
  type SoundboardPresetV1,
  type SoundboardStem,
  validateSoundboardPreset,
} from './soundboardPresets';

export type {
  SoundboardDuckingConfig,
  SoundboardPadPreset,
  SoundboardPresetV1,
  SoundboardStem,
};

export interface TrackEntry {
  id: string;
  label: string;
  url: string;
  loop: boolean;
  isAmbience: boolean;
  assetId?: string | null;
  volume?: number;
}

export interface SfxEntry {
  id: string;
  label: string;
  hotkey: number | null; // 1-9 maps to NumPad1-9
  url: string | null;    // null = procedural synthesis
  procedural: boolean;
  stem?: SoundboardStem;
  category?: string;
  assetId?: string | null;
  volume?: number;
  loop?: boolean;
  fadeMs?: number;
  ducking?: SoundboardDuckingConfig;
  dmOnly?: boolean;
}

export type SoundboardPreset = SoundboardPresetV1;

export interface AudioCatalogEntry {
  id: string;
  label: string;
  stem: SoundboardStem;
  category: string;
  url: string | null;
  assetId?: string | null;
  tags: string[];
  source: 'builtin' | 'ingested' | 'campaign';
  loop?: boolean;
}

export type SoundboardSyncEvent =
  | {
      type: 'SOUNDBOARD_TRIGGER';
      padId?: string;
      id?: string;
      stem?: SoundboardStem;
      url?: string | null;
      label?: string;
      loop?: boolean;
      fadeMs?: number;
      volume?: number;
      ducking?: SoundboardDuckingConfig;
      dmOnly?: boolean;
      dm_only?: boolean;
      isSecret?: boolean;
      is_secret?: boolean;
    }
  | {
      type: 'SOUNDBOARD_STOP' | 'AUDIO_STOP';
      stem?: SoundboardStem | 'all' | 'ambient' | 'music' | 'ambience' | 'combatMusic';
      bus?: 'all' | 'ambient' | 'music' | 'sfx' | 'ambience' | 'combatMusic';
    }
  | {
      type: 'SOUNDBOARD_PRESET';
      preset: unknown;
      replace?: boolean;
      dmOnly?: boolean;
      dm_only?: boolean;
      isSecret?: boolean;
      is_secret?: boolean;
    }
  | {
      type: 'AUDIO_PLAY';
      bus?: 'ambient' | 'music' | 'sfx';
      url: string;
      track_id?: string | null;
      label?: string;
      dmOnly?: boolean;
      dm_only?: boolean;
      isSecret?: boolean;
      is_secret?: boolean;
    };

export class AudioEngine {
  private ctx: AudioContext | null = null;

  // Master -> Bus chains
  private masterGain: GainNode | null = null;
  private ambienceGain: GainNode | null = null;
  private combatMusicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;

  // Volume levels (0.0 - 1.0)
  private masterVol = 0.8;
  private ambienceVol = 0.7;
  private combatMusicVol = 0.75;
  private sfxVol = 0.8;

  // Currently playing ambience & combat music sources
  private activeAmbienceSource: AudioBufferSourceNode | null = null;
  private activeAmbienceGainNode: GainNode | null = null;
  private activeAmbienceTrackId: string | null = null;
  private activeCombatSource: AudioBufferSourceNode | null = null;
  private activeCombatGainNode: GainNode | null = null;
  private activeCombatTrackId: string | null = null;

  // Buffer cache & tracked resources for teardown
  private bufferCache = new Map<string, AudioBuffer>();
  private fadeTimers = new Set<ReturnType<typeof setTimeout>>();
  private objectUrls = new Set<string>();
  private duckTimer: ReturnType<typeof setTimeout> | null = null;
  private isDucked = false;
  private trackEventListener: ((event: Event) => void) | null = null;
  private gestureUnlockBound: (() => void) | null = null;
  private syncListeners = new Set<EventListener>();

  // Registered tracks, sfx buttons & indexed catalog
  private tracks: TrackEntry[] = [];
  private sfxButtons: SfxEntry[] = [];
  private catalog: AudioCatalogEntry[] = [];

  // Output configuration
  private selectedDeviceId = 'default';
  private bufferSize = 256;

  constructor() {
    if (typeof window !== 'undefined') {
      this.ensureGestureUnlock();
      this.attachTrackRegistrationListener();
    }
  }

  private scheduleTimeout(fn: () => void, delayMs: number): ReturnType<typeof setTimeout> {
    const timer = setTimeout(() => {
      this.fadeTimers.delete(timer);
      fn();
    }, delayMs);
    this.fadeTimers.add(timer);
    return timer;
  }

  private ensureGestureUnlock(): void {
    if (
      typeof window === 'undefined' ||
      typeof window.addEventListener !== 'function' ||
      this.gestureUnlockBound
    ) {
      return;
    }
    const unlock = () => {
      this.resumeContext().catch((err) => {
        console.warn('[AudioEngine] User-gesture AudioContext unlock deferred:', err);
      });
      if (typeof window.removeEventListener === 'function') {
        window.removeEventListener('pointerdown', unlock);
        window.removeEventListener('keydown', unlock);
      }
      this.gestureUnlockBound = null;
    };
    this.gestureUnlockBound = unlock;
    window.addEventListener('pointerdown', unlock, { once: true, passive: true });
    window.addEventListener('keydown', unlock, { once: true, passive: true });
  }

  private attachTrackRegistrationListener(): void {
    if (
      typeof window === 'undefined' ||
      typeof window.addEventListener !== 'function' ||
      this.trackEventListener
    ) {
      return;
    }
    this.trackEventListener = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          id?: string;
          name?: string;
          bus?: string;
          stem?: SoundboardStem;
          url?: string;
          assetId?: string;
          category?: string;
        }>
      ).detail;
      if (!detail?.url) return;
      const cleanName = (detail.name || detail.id || 'Audio Track').replace(/\.[^/.]+$/, '');
      const trackId = detail.id || `track-${cleanName.toLowerCase().replace(/\s+/g, '-')}`;
      const stem: SoundboardStem =
        detail.stem ??
        (detail.bus === 'sfx' ? 'sfx' : detail.bus === 'music' ? 'combatMusic' : 'ambience');

      this.registerCatalogEntry({
        id: trackId,
        label: cleanName,
        stem,
        category: detail.category || (stem === 'sfx' ? 'SFX' : stem === 'combatMusic' ? 'Combat' : 'Ambience'),
        url: detail.url,
        assetId: detail.assetId ?? detail.id ?? null,
        tags: [stem, 'ingested'],
        source: 'ingested',
        loop: stem !== 'sfx',
      });

      if (stem === 'sfx') {
        this.addSfxButton({
          id: `sfx-${trackId}`,
          label: cleanName,
          hotkey: null,
          url: detail.url,
          procedural: false,
          stem: 'sfx',
          assetId: detail.assetId ?? trackId,
          category: detail.category || 'SFX',
        });
      } else {
        this.addTrack({
          id: trackId,
          label: cleanName,
          url: detail.url,
          loop: true,
          isAmbience: stem === 'ambience',
          assetId: detail.assetId ?? trackId,
        });
      }
    };
    window.addEventListener('vtt:audio-track-registered', this.trackEventListener);
  }

  hasActiveContext(): boolean {
    return Boolean(this.ctx && this.ctx.state !== 'closed');
  }

  getSharedContext(): AudioContext | null {
    if (typeof window === 'undefined') return this.ctx;
    this.ensureGestureUnlock();
    this.attachTrackRegistrationListener();
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      this.setupBusses();
    }
    return this.ctx;
  }

  // -----------------------------------------------------------------------
  // Lifecycle & Autoplay Resume Hook
  // -----------------------------------------------------------------------

  /**
   * Defers AudioContext instantiation until first user gesture.
   * Wraps all playback calls in an explicit resume hook.
   */
  async resumeContext(): Promise<AudioContext> {
    if (typeof window === 'undefined') return (this.ctx || {}) as AudioContext;
    const ctx = this.getSharedContext();
    if (!ctx) return {} as AudioContext;

    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    return ctx;
  }

  private setupBusses(): void {
    if (!this.ctx) return;

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.setValueAtTime(this.masterVol, this.ctx.currentTime);

    this.ambienceGain = this.ctx.createGain();
    this.ambienceGain.gain.setValueAtTime(this.ambienceVol, this.ctx.currentTime);

    this.combatMusicGain = this.ctx.createGain();
    this.combatMusicGain.gain.setValueAtTime(this.combatMusicVol, this.ctx.currentTime);

    this.sfxGain = this.ctx.createGain();
    this.sfxGain.gain.setValueAtTime(this.sfxVol, this.ctx.currentTime);

    this.ambienceGain.connect(this.masterGain);
    this.combatMusicGain.connect(this.masterGain);
    this.sfxGain.connect(this.masterGain);
    this.masterGain.connect(this.ctx.destination);
  }

  // -----------------------------------------------------------------------
  // Volume Controls (Master, Ambience, SFX)
  // -----------------------------------------------------------------------

  getMasterVolume(): number { return this.masterVol; }
  getAmbienceVolume(): number { return this.ambienceVol; }
  getCombatMusicVolume(): number { return this.combatMusicVol; }
  getSfxVolume(): number { return this.sfxVol; }

  setMasterVolume(v: number): void {
    this.masterVol = Math.max(0, Math.min(1, v));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.linearRampToValueAtTime(this.masterVol, this.ctx.currentTime + 0.05);
    }
  }

  setAmbienceVolume(v: number): void {
    this.ambienceVol = Math.max(0, Math.min(1, v));
    if (this.ambienceGain && this.ctx) {
      this.ambienceGain.gain.linearRampToValueAtTime(this.ambienceVol, this.ctx.currentTime + 0.05);
    }
  }

  setCombatMusicVolume(v: number): void {
    this.combatMusicVol = Math.max(0, Math.min(1, v));
    if (this.combatMusicGain && this.ctx) {
      this.combatMusicGain.gain.linearRampToValueAtTime(this.combatMusicVol, this.ctx.currentTime + 0.05);
    }
  }

  setSfxVolume(v: number): void {
    this.sfxVol = Math.max(0, Math.min(1, v));
    if (this.sfxGain && this.ctx) {
      this.sfxGain.gain.linearRampToValueAtTime(this.sfxVol, this.ctx.currentTime + 0.05);
    }
  }

  // -----------------------------------------------------------------------
  // Track & SFX Registry
  // -----------------------------------------------------------------------

  getTracks(): ReadonlyArray<TrackEntry> { return this.tracks; }
  getSfxButtons(): ReadonlyArray<SfxEntry> { return this.sfxButtons; }
  getActiveTrackId(): string | null { return this.activeAmbienceTrackId; }
  getActiveCombatTrackId(): string | null { return this.activeCombatTrackId; }
  getIsDucked(): boolean { return this.isDucked; }

  registerCatalogEntry(entry: AudioCatalogEntry): void {
    const idx = this.catalog.findIndex(
      (c) => c.id === entry.id || (entry.url !== null && c.url === entry.url)
    );
    if (idx >= 0) {
      this.catalog[idx] = entry;
      this.catalog = [...this.catalog];
    } else {
      this.catalog = [...this.catalog, entry];
    }
  }

  getCatalog(filter?: { stem?: SoundboardStem | 'all'; query?: string }): AudioCatalogEntry[] {
    const stemFilter = filter?.stem ?? 'all';
    const q = (filter?.query ?? '').trim().toLowerCase();
    return this.catalog.filter((item) => {
      if (stemFilter !== 'all' && item.stem !== stemFilter) return false;
      if (!q) return true;
      return (
        item.label.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }

  /**
   * Indexes campaign audio assets from `/api/campaign/assets/browse?category=audio`
   * without instantiating any extra AudioContext.
   */
  async indexCampaignAudioAssets(
    fetcher?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response | null>
  ): Promise<number> {
    try {
      const res = fetcher
        ? await fetcher('/api/campaign/assets/browse?category=audio')
        : await apiFetch('/api/campaign/assets/browse?category=audio');
      if (!res || !res.ok) return 0;
      const body = await res.json();
      const rawAssets: Array<{
        id?: string;
        name?: string;
        relative_path?: string;
        path?: string;
        url?: string;
      }> = Array.isArray(body) ? body : Array.isArray(body?.assets) ? body.assets : [];

      let added = 0;
      for (const asset of rawAssets) {
        const name = asset.name || asset.relative_path || asset.path || '';
        if (!/\.(mp3|wav|ogg|flac|webm|m4a)$/i.test(name)) continue;
        const cleanLabel = name.split(/[\\/]/).pop()?.replace(/\.[^/.]+$/, '') || 'Audio';
        const lower = name.toLowerCase();
        const stem: SoundboardStem =
          lower.includes('sfx') || lower.includes('hit') || lower.includes('dice') || lower.includes('door')
            ? 'sfx'
            : lower.includes('combat') || lower.includes('battle') || lower.includes('boss') || lower.includes('music')
              ? 'combatMusic'
              : 'ambience';
        const resolvedUrl =
          asset.url ||
          `/api/campaign/assets/${encodeURI((asset.relative_path || asset.path || name).replace(/\\/g, '/'))}`;
        const id = asset.id || `campaign-${cleanLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

        this.registerCatalogEntry({
          id,
          label: cleanLabel,
          stem,
          category: stem === 'sfx' ? 'Campaign SFX' : stem === 'combatMusic' ? 'Combat Music' : 'Ambience',
          url: resolvedUrl,
          assetId: asset.id ?? id,
          tags: [stem, 'campaign'],
          source: 'campaign',
          loop: stem !== 'sfx',
        });

        if (stem === 'sfx') {
          this.addSfxButton({
            id: `sfx-${id}`,
            label: cleanLabel,
            hotkey: null,
            url: resolvedUrl,
            procedural: false,
            stem: 'sfx',
            assetId: asset.id ?? id,
            category: 'Campaign SFX',
          });
        } else {
          this.addTrack({
            id,
            label: cleanLabel,
            url: resolvedUrl,
            loop: true,
            isAmbience: stem === 'ambience',
            assetId: asset.id ?? id,
          });
        }
        added++;
      }
      return added;
    } catch (err) {
      console.warn('[AudioEngine] Campaign audio catalog scan failed:', err);
      return 0;
    }
  }

  addTrack(entry: TrackEntry): void {
    const idx = this.tracks.findIndex(t => t.id === entry.id);
    if (idx >= 0) {
      this.tracks[idx] = entry;
      this.tracks = [...this.tracks];
    } else {
      this.tracks = [...this.tracks, entry];
    }
    const stem: SoundboardStem = entry.isAmbience !== false ? 'ambience' : 'combatMusic';
    this.registerCatalogEntry({
      id: entry.id,
      label: entry.label,
      stem,
      category: stem === 'ambience' ? 'Ambience' : 'Combat Music',
      url: entry.url,
      assetId: entry.assetId ?? entry.id,
      tags: [stem],
      source: entry.url.startsWith('blob:') ? 'ingested' : 'campaign',
      loop: entry.loop,
    });
  }

  removeTrack(id: string): void {
    if (this.activeAmbienceTrackId === id) {
      this.stopTrack('ambience');
    } else if (this.activeCombatTrackId === id) {
      this.stopTrack('combatMusic');
    }
    this.tracks = this.tracks.filter(t => t.id !== id);
  }

  addSfxButton(entry: SfxEntry): void {
    const normalized: SfxEntry = {
      ...entry,
      stem: entry.stem ?? 'sfx',
    };
    const existingIndex = this.sfxButtons.findIndex(s => s.id === normalized.id);
    if (existingIndex >= 0) {
      this.sfxButtons[existingIndex] = normalized;
      this.sfxButtons = [...this.sfxButtons];
    } else {
      this.sfxButtons = [...this.sfxButtons, normalized];
    }
    this.registerCatalogEntry({
      id: normalized.id,
      label: normalized.label,
      stem: normalized.stem ?? 'sfx',
      category: normalized.category || (normalized.procedural ? 'Procedural SFX' : 'SFX'),
      url: normalized.url,
      assetId: normalized.assetId ?? null,
      tags: [normalized.stem ?? 'sfx', normalized.procedural ? 'procedural' : 'audio'],
      source: normalized.procedural ? 'builtin' : 'ingested',
      loop: normalized.loop ?? false,
    });
  }

  // -----------------------------------------------------------------------
  // Local Asset & Blob Ingestion
  // -----------------------------------------------------------------------

  /**
   * Ingests a local file via URL.createObjectURL and decodeAudioData
   * to eliminate Tauri/browser CORS and asset protocol blocks.
   */
  async loadAudioFile(file: File, isAmbience: boolean, label?: string): Promise<TrackEntry | SfxEntry> {
    const ctx = await this.resumeContext();
    const objectUrl = URL.createObjectURL(file);
    this.objectUrls.add(objectUrl);
    const cleanName = label || file.name.replace(/\.[^/.]+$/, '');

    try {
      const arrayBuffer = await file.arrayBuffer();
      const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
      this.bufferCache.set(objectUrl, audioBuffer);
    } catch (err) {
      console.warn('Audio decoding fallback to direct URL playback:', err);
    }

    if (isAmbience) {
      const newTrack: TrackEntry = {
        id: `track-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        label: cleanName,
        url: objectUrl,
        loop: true,
        isAmbience: true,
      };
      this.addTrack(newTrack);
      return newTrack;
    } else {
      // Find lowest available hotkey slot if open
      const usedHotkeys = new Set(this.sfxButtons.map(s => s.hotkey).filter((h): h is number => h !== null));
      let availableHotkey: number | null = null;
      for (let i = 1; i <= 9; i++) {
        if (!usedHotkeys.has(i)) {
          availableHotkey = i;
          break;
        }
      }

      const newSfx: SfxEntry = {
        id: `sfx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        label: cleanName,
        hotkey: availableHotkey,
        url: objectUrl,
        procedural: false,
      };
      this.addSfxButton(newSfx);
      return newSfx;
    }
  }

  // -----------------------------------------------------------------------
  // Buffer Loading with Memory Cache
  // -----------------------------------------------------------------------

  private async loadBuffer(url: string): Promise<AudioBuffer> {
    const ctx = await this.resumeContext();
    const cached = this.bufferCache.get(url);
    if (cached) return cached;

    const response = await fetch(url);
    const arrayBuffer = await response.arrayBuffer();
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
    this.bufferCache.set(url, audioBuffer);
    return audioBuffer;
  }

  // -----------------------------------------------------------------------
  // Ambience Bus — Looping Playback with Linear Crossfade
  // -----------------------------------------------------------------------

  async playTrack(
    trackId: string,
    options?: { fadeMs?: number; loop?: boolean; volume?: number }
  ): Promise<void> {
    const ctx = await this.resumeContext();
    const track = this.tracks.find(t => t.id === trackId);
    if (!track) return;

    const FADE_DURATION =
      options?.fadeMs !== undefined ? Math.max(0.05, options.fadeMs / 1000) : 1.5;
    const now = ctx.currentTime;
    const isAmbience = track.isAmbience !== false;
    const targetBus = (isAmbience ? this.ambienceGain : this.combatMusicGain) ?? this.masterGain;
    const targetGainLevel =
      options?.volume !== undefined
        ? Math.max(0, Math.min(1, options.volume))
        : track.volume !== undefined
          ? Math.max(0, Math.min(1, track.volume))
          : 1;

    // Crossfade: smoothly fade out previous track on the same bus
    const prevGain = isAmbience ? this.activeAmbienceGainNode : this.activeCombatGainNode;
    const prevSource = isAmbience ? this.activeAmbienceSource : this.activeCombatSource;
    if (prevGain && prevSource) {
      prevGain.gain.setValueAtTime(prevGain.gain.value, now);
      prevGain.gain.linearRampToValueAtTime(0, now + FADE_DURATION);

      this.scheduleTimeout(() => {
        try {
          prevSource.stop();
          prevSource.disconnect();
        } catch (err) {
          console.warn('[AudioEngine] Stopping faded track source after end:', err);
        }
      }, (FADE_DURATION + 0.1) * 1000);
    }

    if (isAmbience) {
      this.activeAmbienceTrackId = trackId;
    } else {
      this.activeCombatTrackId = trackId;
    }

    try {
      const buffer = await this.loadBuffer(track.url);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = options?.loop ?? track.loop;

      const gainNode = ctx.createGain();
      gainNode.gain.setValueAtTime(0, now);
      gainNode.gain.linearRampToValueAtTime(targetGainLevel, now + FADE_DURATION);

      source.connect(gainNode);
      if (targetBus) {
        gainNode.connect(targetBus);
      }
      source.start(0);

      if (isAmbience) {
        this.activeAmbienceSource = source;
        this.activeAmbienceGainNode = gainNode;
      } else {
        this.activeCombatSource = source;
        this.activeCombatGainNode = gainNode;
      }

      source.onended = () => {
        if (isAmbience && this.activeAmbienceTrackId === trackId) {
          this.activeAmbienceTrackId = null;
          this.activeAmbienceSource = null;
          this.activeAmbienceGainNode = null;
        } else if (!isAmbience && this.activeCombatTrackId === trackId) {
          this.activeCombatTrackId = null;
          this.activeCombatSource = null;
          this.activeCombatGainNode = null;
        }
      };
    } catch (err) {
      console.error(`Failed to play track [${trackId}]:`, err);
      if (isAmbience) {
        this.activeAmbienceTrackId = null;
      } else {
        this.activeCombatTrackId = null;
      }
    }
  }

  stopTrack(stem: 'ambience' | 'combatMusic' | 'all' = 'ambience'): void {
    const stopBus = (isAmbience: boolean) => {
      const activeSource = isAmbience ? this.activeAmbienceSource : this.activeCombatSource;
      const activeFade = isAmbience ? this.activeAmbienceGainNode : this.activeCombatGainNode;
      if (activeSource && this.ctx) {
        const now = this.ctx.currentTime;
        if (activeFade) {
          activeFade.gain.setValueAtTime(activeFade.gain.value, now);
          activeFade.gain.linearRampToValueAtTime(0, now + 0.5);
        }
        this.scheduleTimeout(() => {
          try {
            activeSource.stop();
            activeSource.disconnect();
          } catch (err) {
            console.warn('[AudioEngine] Stopping track source after end:', err);
          }
        }, 550);
      }
      if (isAmbience) {
        this.activeAmbienceSource = null;
        this.activeAmbienceGainNode = null;
        this.activeAmbienceTrackId = null;
      } else {
        this.activeCombatSource = null;
        this.activeCombatGainNode = null;
        this.activeCombatTrackId = null;
      }
    };

    if (stem === 'ambience' || stem === 'all') {
      stopBus(true);
    }
    if (stem === 'combatMusic' || stem === 'all') {
      stopBus(false);
    }
  }

  duckStems(options?: {
    durationMs?: number;
    floorRatio?: number;
    stems?: Array<'ambience' | 'combatMusic'>;
  }): void {
    if (!this.ctx) return;
    const durationMs = Math.max(50, Math.min(30_000, options?.durationMs ?? 450));
    const floorRatio = Math.max(0.01, Math.min(1, options?.floorRatio ?? 0.35));
    const stems = options?.stems && options.stems.length > 0 ? options.stems : ['ambience', 'combatMusic'];
    const now = this.ctx.currentTime;

    for (const stem of stems) {
      const node = stem === 'ambience' ? this.ambienceGain : this.combatMusicGain;
      const baseVol = stem === 'ambience' ? this.ambienceVol : this.combatMusicVol;
      if (!node) continue;
      const targetVol = Math.max(0, baseVol * floorRatio);
      node.gain.cancelScheduledValues?.(now);
      node.gain.setValueAtTime(node.gain.value ?? baseVol, now);
      node.gain.linearRampToValueAtTime(targetVol, now + 0.05);
    }

    this.isDucked = true;
    if (this.duckTimer) clearTimeout(this.duckTimer);
    this.duckTimer = setTimeout(() => {
      this.isDucked = false;
      if (this.ctx) {
        const t = this.ctx.currentTime;
        for (const stem of stems) {
          const node = stem === 'ambience' ? this.ambienceGain : this.combatMusicGain;
          const baseVol = stem === 'ambience' ? this.ambienceVol : this.combatMusicVol;
          if (!node) continue;
          node.gain.cancelScheduledValues?.(t);
          node.gain.setValueAtTime(node.gain.value ?? 0, t);
          node.gain.linearRampToValueAtTime(Math.max(0, baseVol), t + 0.4);
        }
      }
      this.duckTimer = null;
    }, durationMs);
  }

  duckAmbience(durationMs = 450, floorRatio = 0.63): void {
    this.duckStems({
      durationMs,
      floorRatio,
      stems: ['ambience', 'combatMusic'],
    });
  }

  exportSoundboardPreset(
    name = 'Custom Soundboard',
    options?: { id?: string; campaignId?: string }
  ): SoundboardPresetV1 {
    return {
      schemaVersion: 1,
      id: options?.id || `preset-${Date.now()}`,
      name,
      campaignId: options?.campaignId,
      updatedAt: new Date().toISOString(),
      volumes: {
        master: this.masterVol,
        ambience: this.ambienceVol,
        combatMusic: this.combatMusicVol,
        sfx: this.sfxVol,
      },
      ducking: {
        enabled: true,
        floorRatio: 0.35,
        durationMs: 450,
        stems: ['ambience', 'combatMusic'],
      },
      pads: this.sfxButtons.map((pad) => ({
        id: pad.id,
        label: pad.label,
        stem: pad.stem ?? 'sfx',
        category: pad.category,
        hotkey: pad.hotkey,
        url: pad.url,
        assetId: pad.assetId ?? null,
        procedural: pad.procedural,
        volume: pad.volume,
        loop: pad.loop,
        fadeMs: pad.fadeMs,
        ducking: pad.ducking,
        dmOnly: pad.dmOnly,
      })),
    };
  }

  importSoundboardPreset(
    presetOrJson: string | unknown,
    options?: { replace?: boolean }
  ): { valid: boolean; imported: number; errors: string[]; preset?: SoundboardPresetV1 } {
    const validation = validateSoundboardPreset(presetOrJson);
    if (!validation.valid || !validation.preset) {
      return {
        valid: false,
        imported: 0,
        errors: validation.errors,
      };
    }

    const parsed = validation.preset;
    if (options?.replace) {
      this.sfxButtons = [];
    }
    if (parsed.volumes) {
      if (parsed.volumes.master !== undefined) this.setMasterVolume(parsed.volumes.master);
      if (parsed.volumes.ambience !== undefined) this.setAmbienceVolume(parsed.volumes.ambience);
      if (parsed.volumes.combatMusic !== undefined) {
        this.setCombatMusicVolume(parsed.volumes.combatMusic);
      }
      if (parsed.volumes.sfx !== undefined) this.setSfxVolume(parsed.volumes.sfx);
    }

    let imported = 0;
    for (const pad of parsed.pads) {
      this.addSfxButton({
        id: pad.id,
        label: pad.label,
        hotkey: pad.hotkey,
        url: pad.url,
        procedural: Boolean(pad.procedural || !pad.url),
        stem: pad.stem,
        category: pad.category,
        assetId: pad.assetId ?? null,
        volume: pad.volume,
        loop: pad.loop,
        fadeMs: pad.fadeMs,
        ducking: pad.ducking,
        dmOnly: pad.dmOnly,
      });
      if ((pad.stem === 'ambience' || pad.stem === 'combatMusic') && pad.url) {
        this.addTrack({
          id: pad.id,
          label: pad.label,
          url: pad.url,
          loop: pad.loop ?? true,
          isAmbience: pad.stem === 'ambience',
          assetId: pad.assetId ?? null,
          volume: pad.volume,
        });
      }
      imported++;
    }

    return {
      valid: true,
      imported,
      errors: [],
      preset: parsed,
    };
  }

  // -----------------------------------------------------------------------
  // SFX Bus — Concurrent One-Shot Playback & Procedural Synthesizers
  // -----------------------------------------------------------------------

  async triggerSfx(sfxId: string): Promise<void> {
    const ctx = await this.resumeContext();
    if (!ctx || !ctx.createGain) return;
    const sfx = this.sfxButtons.find(s => s.id === sfxId);
    if (!sfx) return;

    if (sfx.ducking?.enabled) {
      this.duckStems(sfx.ducking);
    }

    if ((sfx.stem === 'ambience' || sfx.stem === 'combatMusic') && sfx.url) {
      this.addTrack({
        id: sfx.id,
        label: sfx.label,
        url: sfx.url,
        loop: sfx.loop ?? true,
        isAmbience: sfx.stem === 'ambience',
        assetId: sfx.assetId ?? null,
        volume: sfx.volume,
      });
      await this.playTrack(sfx.id, {
        fadeMs: sfx.fadeMs,
        loop: sfx.loop ?? true,
        volume: sfx.volume,
      });
      return;
    }

    if (sfx.procedural || !sfx.url) {
      this.synthesizeSfx(sfxId, ctx);
      return;
    }

    try {
      const buffer = await this.loadBuffer(sfx.url);
      const source = ctx.createBufferSource();
      source.buffer = buffer;

      const gainNode = ctx.createGain();
      const padVol = sfx.volume !== undefined ? Math.max(0, Math.min(1, sfx.volume)) : 1;
      gainNode.gain.setValueAtTime(padVol, ctx.currentTime);

      source.connect(gainNode);
      gainNode.connect(this.sfxGain!);
      source.start(0);
    } catch (err) {
      console.warn(`[AudioEngine] Falling back to procedural SFX for ${sfxId}:`, err);
      this.synthesizeSfx(sfxId, ctx);
    }
  }

  async applyRemoteSyncEvent(
    event: SoundboardSyncEvent,
    options?: { allowDmOnly?: boolean }
  ): Promise<boolean> {
    if (!event || typeof event !== 'object') return false;
    const allowDmOnly = Boolean(options?.allowDmOnly);
    const anyEv = event as Record<string, unknown>;
    if (!allowDmOnly && (anyEv.dmOnly || anyEv.dm_only || anyEv.isSecret || anyEv.is_secret)) {
      return false;
    }

    if (event.type === 'SOUNDBOARD_STOP' || event.type === 'AUDIO_STOP') {
      const target = event.stem ?? event.bus ?? 'all';
      if (target === 'ambient' || target === 'ambience') {
        this.stopTrack('ambience');
      } else if (target === 'music' || target === 'combatMusic') {
        this.stopTrack('combatMusic');
      } else if (target === 'all') {
        this.stopAll();
      }
      return true;
    }

    if (event.type === 'SOUNDBOARD_PRESET') {
      const check = validateSoundboardPreset(event.preset);
      if (!check.valid || !check.preset) return false;
      const safePreset = allowDmOnly
        ? check.preset
        : { ...check.preset, pads: check.preset.pads.filter((p) => !p.dmOnly) };
      return this.importSoundboardPreset(safePreset, { replace: event.replace }).valid;
    }

    if (event.type === 'SOUNDBOARD_TRIGGER') {
      if (event.ducking?.enabled) {
        this.duckStems(event.ducking);
      }
      const targetId = event.padId || event.id;
      if (targetId) {
        const existing = this.sfxButtons.find((s) => s.id === targetId);
        if (existing) {
          if (!allowDmOnly && existing.dmOnly) return false;
          await this.triggerSfx(existing.id);
          return true;
        }
        const existingTrack = this.tracks.find((t) => t.id === targetId);
        if (existingTrack) {
          await this.playTrack(existingTrack.id, {
            fadeMs: event.fadeMs,
            loop: event.loop,
            volume: event.volume,
          });
          return true;
        }
      }
      if (event.url) {
        const stem: SoundboardStem = event.stem ?? 'sfx';
        const tempId = targetId || `sync-${stem}-${Date.now()}`;
        this.addSfxButton({
          id: tempId,
          label: event.label || 'Remote Cue',
          hotkey: null,
          url: event.url,
          procedural: false,
          stem,
          volume: event.volume,
          loop: event.loop,
          fadeMs: event.fadeMs,
        });
        await this.triggerSfx(tempId);
        return true;
      }
      if (targetId) {
        await this.resumeContext().then((ctx) => {
          if (ctx && typeof ctx.createGain === 'function') {
            this.synthesizeSfx(targetId, ctx);
          }
        });
        return true;
      }
      return false;
    }

    if (event.type === 'AUDIO_PLAY' && event.url) {
      const trackId = event.track_id || `remote-${Date.now()}`;
      if (event.bus === 'sfx') {
        this.addSfxButton({
          id: trackId,
          label: event.label || 'SFX',
          hotkey: null,
          url: event.url,
          procedural: false,
          stem: 'sfx',
        });
        await this.triggerSfx(trackId);
      } else {
        this.addTrack({
          id: trackId,
          label: event.label || 'Remote Track',
          url: event.url,
          loop: true,
          isAmbience: event.bus !== 'music',
        });
        await this.playTrack(trackId);
      }
      return true;
    }

    return false;
  }

  attachRemoteSyncListener(options?: {
    allowDmOnly?: boolean;
    guard?: () => boolean;
  }): () => void {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
      return () => {};
    }
    const listener: EventListener = (ev: Event) => {
      if (options?.guard && !options.guard()) return;
      const detail = (ev as CustomEvent<SoundboardSyncEvent>).detail;
      if (detail) {
        void this.applyRemoteSyncEvent(detail, { allowDmOnly: options?.allowDmOnly });
      }
    };
    this.syncListeners.add(listener);
    window.addEventListener('vtt:soundboard-sync', listener);
    return () => {
      this.syncListeners.delete(listener);
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('vtt:soundboard-sync', listener);
      }
    };
  }

  /**
   * 6 Synthesized Fallback Sound Effects:
   * 1. Dice Roll (noise burst + clicking transients)
   * 2. Bell Alert (harmonic bell overtones)
   * 3. Door Creak (FM sawtooth through bandpass filter)
   * 4. Short Rest Chime (peaceful major triad: C5-E5-G5)
   * 5. Combat Alert (dissonant tritone brass pulse: 440 Hz + 622.25 Hz)
   * 6. Secret Chime (ascending shimmer arpeggio: C6-E6-G6-B6)
   */
  synthesizeSfx(sfxId: string, ctx: AudioContext): void {
    const now = ctx.currentTime;

    // 1. Dice Roll: Multi-particle noise burst with clicking transients
    if (sfxId === 'sfx-dice' || sfxId.includes('dice')) {
      for (let i = 0; i < 7; i++) {
        const t = now + i * 0.055 + (Math.random() * 0.015);
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        const filter = ctx.createBiquadFilter();

        osc.type = i % 2 === 0 ? 'sawtooth' : 'triangle';
        osc.frequency.setValueAtTime(900 + Math.random() * 800, t);
        osc.frequency.exponentialRampToValueAtTime(120 + Math.random() * 80, t + 0.06);

        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(1200 + i * 150, t);
        filter.Q.setValueAtTime(3.5, t);

        g.gain.setValueAtTime(0.22, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.065);

        osc.connect(filter);
        filter.connect(g);
        g.connect(this.sfxGain!);

        osc.start(t);
        osc.stop(t + 0.07);
      }
      return;
    }

    // 2. Bell Alert: Harmonic bell tone with decaying overtones
    if (sfxId === 'sfx-bell' || sfxId.includes('bell')) {
      const baseFreq = 587.33; // D5
      const partials = [1.0, 2.756, 5.404, 8.933];
      const amplitudes = [0.4, 0.22, 0.12, 0.06];

      partials.forEach((ratio, i) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(baseFreq * ratio, now);

        g.gain.setValueAtTime(amplitudes[i] ?? 0.1, now);
        const decayTime = 2.8 / (i * 0.45 + 1);
        g.gain.exponentialRampToValueAtTime(0.0001, now + decayTime);

        osc.connect(g);
        g.connect(this.sfxGain!);
        osc.start(now);
        osc.stop(now + decayTime);
      });
      return;
    }

    // 3. Door Creak: FM sawtooth modulated through bandpass filter with pitch drop
    if (sfxId === 'sfx-door' || sfxId.includes('door') || sfxId.includes('creak')) {
      const carrier = ctx.createOscillator();
      const modulator = ctx.createOscillator();
      const modGain = ctx.createGain();
      const filter = ctx.createBiquadFilter();
      const mainGain = ctx.createGain();

      carrier.type = 'sawtooth';
      carrier.frequency.setValueAtTime(140, now);
      carrier.frequency.linearRampToValueAtTime(85, now + 0.85);

      modulator.type = 'sine';
      modulator.frequency.setValueAtTime(28, now);
      modulator.frequency.linearRampToValueAtTime(12, now + 0.85);

      modGain.gain.setValueAtTime(65, now);
      modGain.gain.linearRampToValueAtTime(20, now + 0.85);

      modulator.connect(modGain);
      modGain.connect(carrier.frequency);

      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(450, now);
      filter.frequency.linearRampToValueAtTime(220, now + 0.85);
      filter.Q.setValueAtTime(4.0, now);

      mainGain.gain.setValueAtTime(0.01, now);
      mainGain.gain.linearRampToValueAtTime(0.35, now + 0.08);
      mainGain.gain.exponentialRampToValueAtTime(0.001, now + 0.9);

      carrier.connect(filter);
      filter.connect(mainGain);
      mainGain.connect(this.sfxGain!);

      modulator.start(now);
      carrier.start(now);
      modulator.stop(now + 0.92);
      carrier.stop(now + 0.92);
      return;
    }

    // 4. Short Rest Chime: Peaceful warm major triad (C5, E5, G5)
    if (sfxId === 'sfx-rest' || sfxId.includes('rest') || sfxId.includes('chime')) {
      const triad = [523.25, 659.25, 783.99, 1046.50]; // C5, E5, G5, C6
      triad.forEach((freq, idx) => {
        const noteStart = now + idx * 0.09;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();

        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, noteStart);

        g.gain.setValueAtTime(0.001, noteStart);
        g.gain.linearRampToValueAtTime(0.24, noteStart + 0.04);
        g.gain.exponentialRampToValueAtTime(0.0001, noteStart + 2.2);

        osc.connect(g);
        g.connect(this.sfxGain!);

        osc.start(noteStart);
        osc.stop(noteStart + 2.3);
      });
      return;
    }

    // 5. Combat Alert: Sharp dissonance tritone brass pulse (root + diminished 5th)
    if (sfxId === 'sfx-combat' || sfxId.includes('combat') || sfxId.includes('alert')) {
      const notes = [440.0, 622.25]; // A4 + D#5 (Tritone)
      notes.forEach(f => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        const filter = ctx.createBiquadFilter();

        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(f, now);

        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(2600, now);
        filter.frequency.exponentialRampToValueAtTime(600, now + 0.45);

        g.gain.setValueAtTime(0.42, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.5);

        osc.connect(filter);
        filter.connect(g);
        g.connect(this.sfxGain!);

        osc.start(now);
        osc.stop(now + 0.52);
      });
      return;
    }

    // 6. Secret Chime: Ascending 4-note arpeggio (C6, E6, G6, B6) with high shimmer
    if (sfxId === 'sfx-secret' || sfxId.includes('secret') || sfxId.includes('discovery')) {
      const arpeggio = [1046.50, 1318.51, 1567.98, 1975.53]; // C6, E6, G6, B6 (Maj7)
      arpeggio.forEach((freq, idx) => {
        const noteStart = now + idx * 0.08;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();

        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, noteStart);

        g.gain.setValueAtTime(0.001, noteStart);
        g.gain.linearRampToValueAtTime(0.28, noteStart + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, noteStart + 1.6);

        osc.connect(g);
        g.connect(this.sfxGain!);

        osc.start(noteStart);
        osc.stop(noteStart + 1.7);
      });
      return;
    }

    // Backwards compatibility: Sword Strike
    if (sfxId === 'sfx-sword' || sfxId.includes('sword') || sfxId.includes('hit')) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(1800, now);
      osc.frequency.exponentialRampToValueAtTime(280, now + 0.15);
      g.gain.setValueAtTime(0.4, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
      osc.connect(g);
      g.connect(this.sfxGain!);
      osc.start(now);
      osc.stop(now + 0.2);
      return;
    }

    // Backwards compatibility: Spell Surge
    if (sfxId === 'sfx-spell' || sfxId.includes('spell') || sfxId.includes('magic')) {
      for (let i = 0; i < 3; i++) {
        const t = now + i * 0.04;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(440 * (i + 1), t);
        osc.frequency.exponentialRampToValueAtTime(880 * (i + 1), t + 0.2);
        g.gain.setValueAtTime(0.18, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
        osc.connect(g);
        g.connect(this.sfxGain!);
        osc.start(t);
        osc.stop(t + 0.45);
      }
      return;
    }

    // Natural 20 / Critical Success Fanfare: Radiant brass major chord with sparkling shimmer
    if (sfxId === 'sfx-nat20' || sfxId === 'sfx-crit' || sfxId === 'sfx-critical') {
      const fanfare = [587.33, 739.99, 880.00, 1174.66]; // D5, F#5, A5, D6
      fanfare.forEach((freq, i) => {
        const noteTime = now + i * 0.06;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq, noteTime);

        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(3200, noteTime);
        filter.frequency.exponentialRampToValueAtTime(1000, noteTime + 1.2);

        g.gain.setValueAtTime(0.001, noteTime);
        g.gain.linearRampToValueAtTime(0.3, noteTime + 0.03);
        g.gain.exponentialRampToValueAtTime(0.0001, noteTime + 1.8);

        osc.connect(filter);
        filter.connect(g);
        g.connect(this.sfxGain!);
        osc.start(noteTime);
        osc.stop(noteTime + 1.85);
      });
      return;
    }

    // Natural 1 / Critical Fumble Stinger: Discordant minor descent with gritty distortion
    if (sfxId === 'sfx-nat1' || sfxId === 'sfx-fumble' || sfxId === 'sfx-failure') {
      const fumbleTones = [466.16, 440.00, 415.30, 311.13]; // Bb4 -> A4 -> Ab4 -> Eb4
      fumbleTones.forEach((freq, i) => {
        const noteTime = now + i * 0.12;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq, noteTime);
        osc.frequency.linearRampToValueAtTime(freq * 0.9, noteTime + 0.3);

        g.gain.setValueAtTime(0.28, noteTime);
        g.gain.exponentialRampToValueAtTime(0.001, noteTime + 0.35);

        osc.connect(g);
        g.connect(this.sfxGain!);
        osc.start(noteTime);
        osc.stop(noteTime + 0.38);
      });
      return;
    }

    // Monster Roar: Low frequency throat oscillation with noise modulation
    if (sfxId === 'sfx-roar' || sfxId.includes('roar') || sfxId.includes('monster')) {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const g = ctx.createGain();

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(95, now);
      osc.frequency.linearRampToValueAtTime(140, now + 0.3);
      osc.frequency.exponentialRampToValueAtTime(45, now + 1.2);

      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(320, now);
      filter.Q.setValueAtTime(3.0, now);

      g.gain.setValueAtTime(0.01, now);
      g.gain.linearRampToValueAtTime(0.48, now + 0.15);
      g.gain.exponentialRampToValueAtTime(0.001, now + 1.3);

      osc.connect(filter);
      filter.connect(g);
      g.connect(this.sfxGain!);

      osc.start(now);
      osc.stop(now + 1.35);
      return;
    }

    // Forest Wind & Tension Drone: Low rumbling drone with sweeping bandpass white-noise filter
    if (sfxId === 'sfx-wind' || sfxId.includes('wind') || sfxId.includes('drone')) {
      const droneOsc = ctx.createOscillator();
      const droneGain = ctx.createGain();
      droneOsc.type = 'sawtooth';
      droneOsc.frequency.setValueAtTime(55, now); // A1 bass drone
      droneOsc.frequency.linearRampToValueAtTime(52, now + 3.0);

      droneGain.gain.setValueAtTime(0.01, now);
      droneGain.gain.linearRampToValueAtTime(0.25, now + 0.8);
      droneGain.gain.exponentialRampToValueAtTime(0.001, now + 4.5);

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(160, now);
      filter.frequency.linearRampToValueAtTime(240, now + 2.0);
      filter.frequency.linearRampToValueAtTime(120, now + 4.5);

      droneOsc.connect(filter);
      filter.connect(droneGain);
      droneGain.connect(this.sfxGain!);

      droneOsc.start(now);
      droneOsc.stop(now + 4.6);
      return;
    }

    // Metallic Weapon Clash: High frequency transient with ringing overtone
    if (sfxId === 'sfx-clash' || sfxId.includes('clash')) {
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const g = ctx.createGain();

      osc1.type = 'triangle';
      osc1.frequency.setValueAtTime(2400, now);
      osc1.frequency.exponentialRampToValueAtTime(800, now + 0.1);

      osc2.type = 'square';
      osc2.frequency.setValueAtTime(1480, now);
      osc2.frequency.exponentialRampToValueAtTime(600, now + 0.15);

      g.gain.setValueAtTime(0.35, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);

      osc1.connect(g);
      osc2.connect(g);
      g.connect(this.sfxGain!);

      osc1.start(now);
      osc2.start(now);
      osc1.stop(now + 0.5);
      osc2.stop(now + 0.5);
      return;
    }

    // Generic ping
    const fallbackOsc = ctx.createOscillator();
    const fallbackGain = ctx.createGain();
    fallbackOsc.type = 'sine';
    fallbackOsc.frequency.setValueAtTime(660, now);
    fallbackGain.gain.setValueAtTime(0.25, now);
    fallbackGain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
    fallbackOsc.connect(fallbackGain);
    fallbackGain.connect(this.sfxGain!);
    fallbackOsc.start(now);
    fallbackOsc.stop(now + 0.45);
  }

  // -----------------------------------------------------------------------
  // Output Device & Buffer Configuration
  // -----------------------------------------------------------------------

  async setOutputDevice(deviceId: string): Promise<boolean> {
    this.selectedDeviceId = deviceId;
    if (this.ctx && 'setSinkId' in this.ctx) {
      try {
        await (this.ctx as unknown as { setSinkId: (id: string) => Promise<void> }).setSinkId(deviceId);
        return true;
      } catch (e) {
        console.warn('AudioContext.setSinkId failed:', e);
        return false;
      }
    }
    return true;
  }

  getDeviceId(): string { return this.selectedDeviceId; }
  setBufferSize(size: number): void { this.bufferSize = size; }
  getBufferSize(): number { return this.bufferSize; }

  // -----------------------------------------------------------------------
  // Hotkey Trigger (NumPad 1-9)
  // -----------------------------------------------------------------------

  handleHotkey(numKey: number): void {
    const sfx = this.sfxButtons.find(s => s.hotkey === numKey);
    if (sfx) {
      this.triggerSfx(sfx.id);
    }
  }

  playDiceClatter(): void {
    this.triggerSfx('sfx-dice');
  }

  playProceduralSfx(type: string): void {
    this.triggerSfx(`sfx-${type}`);
  }


  stopAll(): void {
    if (this.activeAmbienceSource) {
      try {
        this.activeAmbienceSource.stop();
        this.activeAmbienceSource.disconnect();
      } catch (err) {
        console.warn('[AudioEngine] Ambience stopAll cleanup warning:', err);
      }
      this.activeAmbienceSource = null;
      this.activeAmbienceGainNode = null;
      this.activeAmbienceTrackId = null;
    }
    if (this.activeCombatSource) {
      try {
        this.activeCombatSource.stop();
        this.activeCombatSource.disconnect();
      } catch (err) {
        console.warn('[AudioEngine] Combat source stopAll cleanup warning:', err);
      }
      this.activeCombatSource = null;
      this.activeCombatGainNode = null;
      this.activeCombatTrackId = null;
    }
  }

  dispose(): void {
    this.stopAll();
    this.isDucked = false;
    for (const timer of this.fadeTimers) {
      clearTimeout(timer);
    }
    this.fadeTimers.clear();
    if (this.duckTimer) {
      clearTimeout(this.duckTimer);
      this.duckTimer = null;
    }
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      if (this.trackEventListener) {
        window.removeEventListener('vtt:audio-track-registered', this.trackEventListener);
        this.trackEventListener = null;
      }
      if (this.gestureUnlockBound) {
        window.removeEventListener('pointerdown', this.gestureUnlockBound);
        window.removeEventListener('keydown', this.gestureUnlockBound);
        this.gestureUnlockBound = null;
      }
      for (const listener of this.syncListeners) {
        window.removeEventListener('vtt:soundboard-sync', listener);
      }
    }
    this.syncListeners.clear();
    for (const url of this.objectUrls) {
      URL.revokeObjectURL(url);
    }
    this.objectUrls.clear();
    this.bufferCache.clear();
    if (this.ctx && typeof this.ctx.close === 'function' && this.ctx.state !== 'closed') {
      this.ctx.close().catch((err) => {
        console.warn('[AudioEngine] AudioContext close failed during dispose:', err);
      });
    }
    this.ctx = null;
    this.masterGain = null;
    this.ambienceGain = null;
    this.combatMusicGain = null;
    this.sfxGain = null;
  }
}

// Singleton export
export const audioEngine = new AudioEngine();

// Seed initial fallback synthesizers and hotkeys (1-6 strictly defined by spec)
audioEngine.addSfxButton({ id: 'sfx-dice',   label: 'Dice Clatter',    hotkey: 1, url: null, procedural: true });
audioEngine.addSfxButton({ id: 'sfx-bell',   label: 'Bell Alert',      hotkey: 2, url: null, procedural: true });
audioEngine.addSfxButton({ id: 'sfx-door',   label: 'Door Creak',      hotkey: 3, url: null, procedural: true });
audioEngine.addSfxButton({ id: 'sfx-rest',   label: 'Short Rest Chime',hotkey: 4, url: null, procedural: true });
audioEngine.addSfxButton({ id: 'sfx-combat', label: 'Combat Alert',    hotkey: 5, url: null, procedural: true });
audioEngine.addSfxButton({ id: 'sfx-secret', label: 'Secret Chime',    hotkey: 6, url: null, procedural: true });
audioEngine.addSfxButton({ id: 'sfx-nat20',  label: 'Nat 20 Fanfare',  hotkey: 7, url: null, procedural: true });
audioEngine.addSfxButton({ id: 'sfx-nat1',   label: 'Nat 1 Stinger',   hotkey: 8, url: null, procedural: true });
audioEngine.addSfxButton({ id: 'sfx-roar',   label: 'Monster Roar',    hotkey: 9, url: null, procedural: true });
audioEngine.addSfxButton({ id: 'sfx-clash',  label: 'Blade Clash',     hotkey: null, url: null, procedural: true });
audioEngine.addSfxButton({ id: 'sfx-sword',  label: 'Sword Strike',    hotkey: null, url: null, procedural: true });
audioEngine.addSfxButton({ id: 'sfx-spell',  label: 'Spell Surge',     hotkey: null, url: null, procedural: true });
