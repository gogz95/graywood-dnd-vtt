<script lang="ts">
  // SoundboardDrawer.svelte — Floating Multi-Bus Ambient & SFX Soundboard Overlay
  // Strict Zero-Blur Directive: No full-screen dimming, no backdrop blur.
  // Floats at bottom-right or docked with drag/minimize so tactical mat stays 100% visible.

  import { onMount, onDestroy } from 'svelte';
  import { audioEngine, type AudioCatalogEntry, type SfxEntry, type TrackEntry } from '../../audio/AudioEngine';
  import {
    deleteCampaignSoundboardPreset,
    loadCampaignSoundboardPresets,
    saveCampaignSoundboardPreset,
    serializeSoundboardPreset,
    stripDmOnlyPresetPads,
    type SoundboardPresetV1,
    type SoundboardStem,
  } from '../../audio/soundboardPresets';
  import { safeStorageGetItem } from '../../utils/safeStorage';
  import { sendWsEvent } from '../../../stores/websocketStore';
  import { floatingWindowsStore } from '../../stores/floatingWindowsStore.svelte';

  let {
    isOpen = $bindable(false),
    isMinimized = $bindable(false)
  }: {
    isOpen?: boolean;
    isMinimized?: boolean;
  } = $props();

  // Multi-bus volume states
  let masterVol = $state(audioEngine.getMasterVolume());
  let ambienceVol = $state(audioEngine.getAmbienceVolume());
  let combatMusicVol = $state(audioEngine.getCombatMusicVolume());
  let sfxVol = $state(audioEngine.getSfxVolume());

  // Multi-bus mute states
  let isMasterMuted = $state(false);
  let isAmbienceMuted = $state(false);
  let isCombatMuted = $state(false);
  let isSfxMuted = $state(false);

  // File drop & picker state
  let fileInputRef = $state<HTMLInputElement | null>(null);
  let isDropping = $state(false);

  // Tracks, SFX buttons & indexed catalog
  let tracks = $state<TrackEntry[]>([...audioEngine.getTracks()]);
  let sfxButtons = $state<SfxEntry[]>([...audioEngine.getSfxButtons()]);
  let catalogEntries = $state<AudioCatalogEntry[]>([...audioEngine.getCatalog()]);
  let activeTrackId = $state<string | null>(audioEngine.getActiveTrackId());

  // Preset management, catalog filter & WS broadcast state
  const campaignId = safeStorageGetItem('vtt_campaign_name') || 'default';
  let broadcastToTable = $state(true);
  let catalogQuery = $state('');
  let catalogStemFilter = $state<'all' | SoundboardStem>('all');
  let savedPresets = $state<SoundboardPresetV1[]>(loadCampaignSoundboardPresets(campaignId));
  let presetNameInput = $state('');
  let presetFeedback = $state<string | null>(null);
  let presetError = $state<string | null>(null);
  let presetImportInputRef = $state<HTMLInputElement | null>(null);
  let isScanningCatalog = $state(false);

  let filteredCatalog = $derived.by(() => {
    const q = catalogQuery.trim().toLowerCase();
    return catalogEntries.filter((entry) => {
      if (catalogStemFilter !== 'all' && entry.stem !== catalogStemFilter) return false;
      if (!q) return true;
      return (
        entry.label.toLowerCase().includes(q) ||
        entry.category.toLowerCase().includes(q) ||
        entry.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  });

  // Feedback on trigger
  let lastTriggeredSfx = $state<string | null>(null);
  let feedbackTimer: ReturnType<typeof setTimeout> | null = null;

  // Dragging state
  let isDragging = $state(false);
  let panelX = $state<number | null>(null);
  let panelY = $state<number | null>(null);
  let dragOffset = { x: 0, y: 0 };

  // Polling to keep track status in sync
  let pollInterval: ReturnType<typeof setInterval> | null = null;

  function handleKeydown(e: KeyboardEvent) {
    const target = e.target as HTMLElement;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
      return;
    }

    const numpadMap: Record<string, number> = {
      Numpad1: 1, Numpad2: 2, Numpad3: 3, Numpad4: 4, Numpad5: 5,
      Numpad6: 6, Numpad7: 7, Numpad8: 8, Numpad9: 9,
      Digit1: 1, Digit2: 2, Digit3: 3, Digit4: 4, Digit5: 5,
      Digit6: 6, Digit7: 7, Digit8: 8, Digit9: 9,
    };

    const key = numpadMap[e.code];
    if (key !== undefined) {
      const sfx = sfxButtons.find(s => s.hotkey === key);
      if (sfx) {
        triggerSfxWithoutFocus(sfx.id, sfx.label);
      }
    }
  }

  function triggerSfxWithoutFocus(sfxId: string, label: string) {
    audioEngine.triggerSfx(sfxId);
    const pad = sfxButtons.find((s) => s.id === sfxId);
    if (broadcastToTable && !pad?.dmOnly) {
      sendWsEvent({
        type: 'SOUNDBOARD_TRIGGER',
        padId: sfxId,
        stem: pad?.stem ?? 'sfx',
        label,
        url: pad?.url ?? null,
        ducking: pad?.ducking,
      });
    }
    lastTriggeredSfx = label;
    if (feedbackTimer) clearTimeout(feedbackTimer);
    feedbackTimer = setTimeout(() => {
      lastTriggeredSfx = null;
    }, 1200);
  }

  function handlePointerDown(e: MouseEvent) {
    if ((e.target as HTMLElement).closest('button, input')) return;
    isDragging = true;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    dragOffset = {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
    window.addEventListener('mousemove', handlePointerMove);
    window.addEventListener('mouseup', handlePointerUp);
  }

  function handlePointerMove(e: MouseEvent) {
    if (!isDragging) return;
    panelX = Math.max(10, Math.min(window.innerWidth - 380, e.clientX - dragOffset.x));
    panelY = Math.max(10, Math.min(window.innerHeight - 80, e.clientY - dragOffset.y));
  }

  function handlePointerUp() {
    isDragging = false;
    window.removeEventListener('mousemove', handlePointerMove);
    window.removeEventListener('mouseup', handlePointerUp);
  }

  onMount(() => {
    window.addEventListener('keydown', handleKeydown);
    pollInterval = setInterval(() => {
      activeTrackId = audioEngine.getActiveTrackId();
      tracks = [...audioEngine.getTracks()];
      sfxButtons = [...audioEngine.getSfxButtons()];
      catalogEntries = [...audioEngine.getCatalog()];
    }, 500);
  });

  onDestroy(() => {
    window.removeEventListener('keydown', handleKeydown);
    window.removeEventListener('mousemove', handlePointerMove);
    window.removeEventListener('mouseup', handlePointerUp);
    if (pollInterval) clearInterval(pollInterval);
    if (feedbackTimer) clearTimeout(feedbackTimer);
  });

  // Volume handlers
  function updateMaster(val: number) {
    masterVol = val;
    if (!isMasterMuted) audioEngine.setMasterVolume(val);
  }

  function updateAmbience(val: number) {
    ambienceVol = val;
    if (!isAmbienceMuted) audioEngine.setAmbienceVolume(val);
  }

  function updateCombatMusic(val: number) {
    combatMusicVol = val;
    if (!isCombatMuted) audioEngine.setCombatMusicVolume(val);
  }

  function updateSfx(val: number) {
    sfxVol = val;
    if (!isSfxMuted) audioEngine.setSfxVolume(val);
  }

  function toggleMasterMute() {
    isMasterMuted = !isMasterMuted;
    audioEngine.setMasterVolume(isMasterMuted ? 0 : masterVol);
  }

  function toggleAmbienceMute() {
    isAmbienceMuted = !isAmbienceMuted;
    audioEngine.setAmbienceVolume(isAmbienceMuted ? 0 : ambienceVol);
  }

  function toggleCombatMute() {
    isCombatMuted = !isCombatMuted;
    audioEngine.setCombatMusicVolume(isCombatMuted ? 0 : combatMusicVol);
  }

  function toggleSfxMute() {
    isSfxMuted = !isSfxMuted;
    audioEngine.setSfxVolume(isSfxMuted ? 0 : sfxVol);
  }

  async function handleAudioFiles(files: FileList | File[]) {
    for (const file of Array.from(files)) {
      if (file.type.startsWith('audio/') || /\.(mp3|wav|ogg|webm|flac|m4a)$/i.test(file.name)) {
        const isSfx = file.name.toLowerCase().includes('sfx') || file.name.toLowerCase().includes('hit') || file.name.toLowerCase().includes('dice');
        await audioEngine.loadAudioFile(file, !isSfx);
      }
    }
    tracks = [...audioEngine.getTracks()];
    sfxButtons = [...audioEngine.getSfxButtons()];
    catalogEntries = [...audioEngine.getCatalog()];
  }

  function toggleTrack(id: string) {
    const track = tracks.find((t) => t.id === id);
    if (activeTrackId === id) {
      audioEngine.stopTrack('ambience');
      activeTrackId = null;
      if (broadcastToTable) {
        sendWsEvent({ type: 'SOUNDBOARD_STOP', stem: 'ambience' });
      }
    } else {
      audioEngine.playTrack(id);
      activeTrackId = id;
      if (broadcastToTable && track) {
        sendWsEvent({
          type: 'SOUNDBOARD_TRIGGER',
          padId: track.id,
          stem: track.isAmbience ? 'ambience' : 'combatMusic',
          url: track.url,
          label: track.label,
          loop: track.loop,
        });
      }
    }
  }

  function saveCurrentPreset() {
    presetError = null;
    const name = presetNameInput.trim() || `Soundboard ${savedPresets.length + 1}`;
    const preset = audioEngine.exportSoundboardPreset(name, { campaignId });
    const res = saveCampaignSoundboardPreset(preset, campaignId);
    if (!res.saved) {
      presetError = res.errors.join(' · ');
      return;
    }
    savedPresets = loadCampaignSoundboardPresets(campaignId);
    presetNameInput = '';
    presetFeedback = `Saved "${name}" (${preset.pads.length} pads)`;
  }

  function applyPreset(preset: SoundboardPresetV1) {
    presetError = null;
    const res = audioEngine.importSoundboardPreset(preset, { replace: false });
    if (!res.valid) {
      presetError = res.errors.join(' · ');
      return;
    }
    masterVol = audioEngine.getMasterVolume();
    ambienceVol = audioEngine.getAmbienceVolume();
    combatMusicVol = audioEngine.getCombatMusicVolume();
    sfxVol = audioEngine.getSfxVolume();
    tracks = [...audioEngine.getTracks()];
    sfxButtons = [...audioEngine.getSfxButtons()];
    catalogEntries = [...audioEngine.getCatalog()];
    presetFeedback = `Applied "${preset.name}" (${res.imported} pads)`;
    if (broadcastToTable) {
      sendWsEvent({ type: 'SOUNDBOARD_PRESET', preset: stripDmOnlyPresetPads(preset) });
    }
  }

  function removeSavedPreset(presetId: string) {
    if (deleteCampaignSoundboardPreset(presetId, campaignId)) {
      savedPresets = loadCampaignSoundboardPresets(campaignId);
    }
  }

  function exportPresetJson() {
    const preset = audioEngine.exportSoundboardPreset(
      presetNameInput.trim() || 'Graywood Soundboard Preset',
      { campaignId }
    );
    const json = serializeSoundboardPreset(preset);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'soundboard-preset.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    presetFeedback = `Exported "${preset.name}"`;
  }

  async function handlePresetImport(e: Event) {
    presetError = null;
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const res = audioEngine.importSoundboardPreset(text, { replace: false });
      if (!res.valid || !res.preset) {
        presetError = res.errors.join(' · ') || 'Invalid preset JSON';
        return;
      }
      saveCampaignSoundboardPreset(res.preset, campaignId);
      savedPresets = loadCampaignSoundboardPresets(campaignId);
      tracks = [...audioEngine.getTracks()];
      sfxButtons = [...audioEngine.getSfxButtons()];
      catalogEntries = [...audioEngine.getCatalog()];
      presetFeedback = `Imported "${res.preset.name}" (${res.imported} pads)`;
    } catch (err: any) {
      presetError = err?.message || 'Failed reading preset file';
    } finally {
      input.value = '';
    }
  }

  async function scanCampaignAudio() {
    isScanningCatalog = true;
    try {
      const count = await audioEngine.indexCampaignAudioAssets();
      tracks = [...audioEngine.getTracks()];
      sfxButtons = [...audioEngine.getSfxButtons()];
      catalogEntries = [...audioEngine.getCatalog()];
      presetFeedback = count > 0 ? `Indexed ${count} campaign audio files` : 'No new campaign audio files found';
    } finally {
      isScanningCatalog = false;
    }
  }

  function triggerCatalogEntry(entry: AudioCatalogEntry) {
    if (entry.stem === 'sfx') {
      const id = entry.id.startsWith('sfx-') ? entry.id : `sfx-${entry.id}`;
      audioEngine.addSfxButton({
        id,
        label: entry.label,
        hotkey: null,
        url: entry.url,
        procedural: !entry.url,
        stem: 'sfx',
        assetId: entry.assetId ?? null,
      });
      triggerSfxWithoutFocus(id, entry.label);
    } else if (entry.url) {
      audioEngine.addTrack({
        id: entry.id,
        label: entry.label,
        url: entry.url,
        loop: entry.loop ?? true,
        isAmbience: entry.stem === 'ambience',
        assetId: entry.assetId ?? null,
      });
      toggleTrack(entry.id);
    }
  }

  // Pre-configured instant trigger tiles
  const INSTANT_TILES = [
    { id: 'sfx-nat20',  label: 'Nat 20',      icon: '🌟', hotkey: '7', color: 'from-amber-600 to-yellow-500' },
    { id: 'sfx-nat1',   label: 'Nat 1',       icon: '💀', hotkey: '8', color: 'from-rose-700 to-red-600' },
    { id: 'sfx-clash',  label: 'Clash',       icon: '⚔️', hotkey: null, color: 'from-slate-700 to-slate-600' },
    { id: 'sfx-combat', label: 'Combat Pulse',icon: '🎺', hotkey: '5', color: 'from-orange-700 to-amber-700' },
    { id: 'sfx-roar',   label: 'Beast Roar',  icon: '🐉', hotkey: '9', color: 'from-emerald-700 to-teal-700' },
    { id: 'sfx-secret', label: 'Secret Chime',icon: '✨', hotkey: '6', color: 'from-cyan-700 to-blue-700' },
    { id: 'sfx-bell',   label: 'Bell Warning',icon: '🔔', hotkey: '2', color: 'from-indigo-700 to-purple-700' },
    { id: 'sfx-rest',   label: 'Short Rest',  icon: '🏕️', hotkey: '4', color: 'from-violet-700 to-purple-800' },
    { id: 'sfx-door',   label: 'Dungeon Door',icon: '🚪', hotkey: '3', color: 'from-stone-700 to-stone-600' },
    { id: 'sfx-dice',   label: 'Dice Roll',   icon: '🎲', hotkey: '1', color: 'from-slate-700 to-zinc-700' },
  ];
</script>

{#if isOpen || floatingWindowsStore.windows.audio.isOpen}
  <div
    style={panelX !== null && panelY !== null
      ? `position: fixed; left: ${panelX}px; top: ${panelY}px; z-index: 9999; width: 440px; max-height: 85vh;`
      : 'position: fixed; right: 24px; top: 64px; z-index: 9999; width: 440px; max-height: 85vh;'}
    class="bg-slate-900/95 border border-slate-700/80 rounded-xl shadow-2xl flex flex-col pointer-events-auto backdrop-blur-none overflow-hidden select-none"
    role="dialog"
    aria-label="Audio Studio & Soundboard"
  >
    <!-- Draggable Header -->
    <div
      role="presentation"
      onmousedown={handlePointerDown}
      class="px-4 py-2.5 bg-slate-950 border-b border-slate-800 flex items-center justify-between cursor-move select-none"
    >
      <div class="flex items-center gap-2">
        <span class="text-sm">🎵</span>
        <span class="text-xs font-bold uppercase tracking-wider text-slate-200">Audio Studio & Soundboard</span>
        {#if lastTriggeredSfx}
          <span class="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-950 text-amber-300 border border-amber-800 animate-pulse">
            ▶ {lastTriggeredSfx}
          </span>
        {/if}
      </div>
      <div class="flex items-center gap-1.5">
        <button
          type="button"
          onclick={() => isMinimized = !isMinimized}
          class="text-slate-400 hover:text-slate-200 text-xs px-1.5 py-0.5 rounded transition"
          title={isMinimized ? 'Expand' : 'Minimize'}
        >
          {isMinimized ? '▲' : '▼'}
        </button>
        <button
          type="button"
          onclick={() => { isOpen = false; floatingWindowsStore.close('audio'); }}
          class="text-slate-400 hover:text-rose-400 text-sm px-1.5 py-0.5 rounded transition"
          title="Close"
        >
          ✕
        </button>
      </div>
    </div>

    <!-- Scrollable Audio Busses & SFX Grid -->
    {#if !isMinimized}
      <div class="p-4 overflow-y-auto max-h-[calc(85vh-45px)] space-y-4">

        <!-- ── 1. Independent Multi-Bus Volume Faders ──────────────────────── -->
        <div class="bg-slate-950/70 border border-slate-800/80 rounded-xl p-3 space-y-2.5">
          <div class="flex items-center justify-between text-[10px] uppercase font-bold text-slate-400 tracking-wider">
            <span>Volume Busses</span>
            <div class="flex items-center gap-2">
              <button
                type="button"
                onclick={() => audioEngine.duckStems({ durationMs: 2500, floorRatio: 0.25 })}
                class="px-1.5 py-0.5 rounded bg-amber-950/60 hover:bg-amber-900/60 text-amber-300 border border-amber-800/60 font-semibold normal-case"
                title="Temporarily duck ambience & combat music for narration"
              >
                Duck Stems
              </button>
              <button
                type="button"
                onclick={() => (broadcastToTable = !broadcastToTable)}
                class="px-1.5 py-0.5 rounded font-semibold normal-case border {broadcastToTable
                  ? 'bg-emerald-950/60 text-emerald-300 border-emerald-700/60'
                  : 'bg-slate-900 text-slate-400 border-slate-700'}"
                title="Broadcast soundboard cues & presets to /projector and /play"
              >
                {broadcastToTable ? 'WS Sync On' : 'Local Only'}
              </button>
            </div>
          </div>

          <div class="space-y-2 text-xs">
            <!-- Master Bus -->
            <div class="flex items-center gap-2">
              <button
                type="button"
                onclick={toggleMasterMute}
                class="w-14 text-[10px] font-bold uppercase shrink-0 text-left transition-colors {isMasterMuted ? 'text-rose-400 line-through' : 'text-slate-400 hover:text-slate-200'}"
                title="Toggle Master Mute"
              >
                {isMasterMuted ? '🔇 Muted' : '🔊 Master'}
              </button>
              <input
                type="range"
                min="0"
                max="1"
                step="0.01"
                value={isMasterMuted ? 0 : masterVol}
                oninput={(e) => updateMaster(parseFloat((e.target as HTMLInputElement).value))}
                class="flex-1 accent-indigo-500 h-1.5 bg-slate-800 rounded-lg cursor-pointer"
                tabindex="-1"
              />
              <span class="w-8 text-right font-mono text-[10px] text-slate-400">{isMasterMuted ? '0%' : `${Math.round(masterVol * 100)}%`}</span>
            </div>

            <!-- Ambience Bus -->
            <div class="flex items-center gap-2">
              <button
                type="button"
                onclick={toggleAmbienceMute}
                class="w-14 text-[10px] font-bold uppercase shrink-0 text-left transition-colors {isAmbienceMuted ? 'text-rose-400 line-through' : 'text-slate-400 hover:text-slate-200'}"
                title="Toggle Ambience Mute"
              >
                {isAmbienceMuted ? '🔇 Muted' : '🌿 Ambient'}
              </button>
              <input
                type="range"
                min="0"
                max="1"
                step="0.01"
                value={isAmbienceMuted ? 0 : ambienceVol}
                oninput={(e) => updateAmbience(parseFloat((e.target as HTMLInputElement).value))}
                class="flex-1 accent-cyan-500 h-1.5 bg-slate-800 rounded-lg cursor-pointer"
                tabindex="-1"
              />
              <span class="w-8 text-right font-mono text-[10px] text-slate-400">{isAmbienceMuted ? '0%' : `${Math.round(ambienceVol * 100)}%`}</span>
            </div>

            <!-- Combat Music Bus -->
            <div class="flex items-center gap-2">
              <button
                type="button"
                onclick={toggleCombatMute}
                class="w-14 text-[10px] font-bold uppercase shrink-0 text-left transition-colors {isCombatMuted ? 'text-rose-400 line-through' : 'text-slate-400 hover:text-slate-200'}"
                title="Toggle Music Mute"
              >
                {isCombatMuted ? '🔇 Muted' : '⚔️ Music'}
              </button>
              <input
                type="range"
                min="0"
                max="1"
                step="0.01"
                value={isCombatMuted ? 0 : combatMusicVol}
                oninput={(e) => updateCombatMusic(parseFloat((e.target as HTMLInputElement).value))}
                class="flex-1 accent-rose-500 h-1.5 bg-slate-800 rounded-lg cursor-pointer"
                tabindex="-1"
              />
              <span class="w-8 text-right font-mono text-[10px] text-slate-400">{isCombatMuted ? '0%' : `${Math.round(combatMusicVol * 100)}%`}</span>
            </div>

            <!-- SFX Bus -->
            <div class="flex items-center gap-2">
              <button
                type="button"
                onclick={toggleSfxMute}
                class="w-14 text-[10px] font-bold uppercase shrink-0 text-left transition-colors {isSfxMuted ? 'text-rose-400 line-through' : 'text-slate-400 hover:text-slate-200'}"
                title="Toggle SFX Mute"
              >
                {isSfxMuted ? '🔇 Muted' : '⚡ SFX'}
              </button>
              <input
                type="range"
                min="0"
                max="1"
                step="0.01"
                value={isSfxMuted ? 0 : sfxVol}
                oninput={(e) => updateSfx(parseFloat((e.target as HTMLInputElement).value))}
                class="flex-1 accent-amber-500 h-1.5 bg-slate-800 rounded-lg cursor-pointer"
                tabindex="-1"
              />
              <span class="w-8 text-right font-mono text-[10px] text-slate-400">{isSfxMuted ? '0%' : `${Math.round(sfxVol * 100)}%`}</span>
            </div>
          </div>
        </div>

        <!-- ── 2. Quick-Tap SFX Tiles (Focus-Safe) ───────────────────────── -->
        <div class="space-y-2">
          <div class="flex items-center justify-between text-[10px] uppercase font-bold text-slate-400 tracking-wider">
            <span>Instant Trigger SFX</span>
            <span class="text-slate-500">NumPad 1-9 Active</span>
          </div>

          <div class="grid grid-cols-2 gap-1.5">
            {#each INSTANT_TILES as tile}
              <button
                type="button"
                tabindex="-1"
                onclick={(e) => { e.preventDefault(); triggerSfxWithoutFocus(tile.id, tile.label); }}
                class="p-2 rounded-xl bg-slate-950/80 hover:bg-slate-800 border border-slate-800/80 hover:border-slate-700 text-left transition-all active:scale-95 group flex items-center justify-between"
              >
                <div class="flex items-center gap-2 min-w-0">
                  <span class="text-base">{tile.icon}</span>
                  <span class="text-xs font-bold text-slate-200 truncate group-hover:text-amber-400">{tile.label}</span>
                </div>
                {#if tile.hotkey}
                  <kbd class="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-[9px] font-mono text-slate-400 group-hover:text-slate-200">
                    {tile.hotkey}
                  </kbd>
                {/if}
              </button>
            {/each}
          </div>
        </div>

        <!-- ── 3. Ambience Track Crossfader ──────────────────────────────── -->
        <div class="space-y-2 pt-1 border-t border-slate-800">
          <div class="flex items-center justify-between text-[10px] uppercase font-bold text-slate-400 tracking-wider">
            <span>Ambience &amp; Music Loop</span>
            {#if activeTrackId}
              <button
                type="button"
                tabindex="-1"
                onclick={() => {
                  audioEngine.stopTrack('all');
                  activeTrackId = null;
                  if (broadcastToTable) sendWsEvent({ type: 'SOUNDBOARD_STOP', stem: 'all' });
                }}
                class="text-rose-400 hover:text-rose-300 font-bold"
              >
                ⏹ Stop
              </button>
            {/if}
          </div>

          {#if tracks.length === 0}
            <div class="text-[11px] text-slate-500 p-2 text-center rounded-lg bg-slate-950/40 border border-slate-800/50">
              No ambience files registered. Audio synthesizers are ready.
            </div>
          {:else}
            <div class="space-y-1 max-h-28 overflow-y-auto pr-1">
              {#each tracks as track (track.id)}
                <button
                  type="button"
                  tabindex="-1"
                  onclick={() => toggleTrack(track.id)}
                  class="w-full text-left p-1.5 rounded-lg border text-xs flex items-center justify-between transition-colors {activeTrackId === track.id ? 'bg-indigo-950/60 border-indigo-500/60 text-indigo-200' : 'bg-slate-950/40 border-slate-800 text-slate-400 hover:text-slate-200'}"
                >
                  <span class="truncate font-semibold">{track.label}</span>
                  <span class="text-[10px] font-mono ml-2 shrink-0">{activeTrackId === track.id ? '▶ Playing' : 'Select'}</span>
                </button>
              {/each}
            </div>
          {/if}

          <!-- ── 4. Dropzone & File Picker ──────────────────────────────── -->
          <div
            role="region"
            aria-label="Audio file dropzone"
            ondragover={(e) => { e.preventDefault(); isDropping = true; }}
            ondragleave={() => isDropping = false}
            ondrop={(e) => {
              e.preventDefault();
              isDropping = false;
              if (e.dataTransfer?.files) handleAudioFiles(e.dataTransfer.files);
            }}
            class="mt-2 p-2.5 rounded-xl border border-dashed text-center transition-colors {isDropping ? 'border-indigo-400 bg-indigo-950/40 text-indigo-200' : 'border-slate-800 bg-slate-950/40 text-slate-400 hover:border-slate-700'}"
          >
            <input
              bind:this={fileInputRef}
              type="file"
              multiple
              accept="audio/*,.mp3,.wav,.ogg,.webm,.flac,.m4a"
              class="hidden"
              onchange={(e) => {
                const target = e.target as HTMLInputElement;
                if (target.files) handleAudioFiles(target.files);
              }}
            />
            <button
              type="button"
              onclick={() => fileInputRef?.click()}
              class="text-xs text-indigo-400 hover:text-indigo-300 font-semibold flex items-center justify-center gap-1.5 mx-auto"
            >
              <span>📥</span> Drop Audio or Browse (.mp3, .wav, .ogg)
            </button>
          </div>

          <!-- ── 5. JSON Presets (Campaign Persistence & Import/Export) ───── -->
          <div class="mt-3 pt-2 border-t border-slate-800 space-y-2">
            <div class="flex items-center justify-between text-[10px] uppercase font-bold text-slate-400 tracking-wider">
              <span>JSON Pad Presets</span>
              <div class="flex items-center gap-1.5 normal-case">
                <button
                  type="button"
                  onclick={exportPresetJson}
                  class="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
                >
                  Export JSON
                </button>
                <button
                  type="button"
                  onclick={() => presetImportInputRef?.click()}
                  class="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
                >
                  Import JSON
                </button>
                <input
                  bind:this={presetImportInputRef}
                  type="file"
                  accept=".json,application/json"
                  class="hidden"
                  onchange={handlePresetImport}
                />
              </div>
            </div>

            <div class="flex items-center gap-1.5">
              <input
                type="text"
                bind:value={presetNameInput}
                placeholder="Preset name (e.g. Tavern Brawl)"
                class="flex-1 px-2 py-1 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-200 placeholder:text-slate-600"
              />
              <button
                type="button"
                onclick={saveCurrentPreset}
                class="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
              >
                Save
              </button>
            </div>

            {#if presetError}
              <div class="p-1.5 rounded bg-rose-950/70 border border-rose-800 text-rose-300 text-[11px]">{presetError}</div>
            {/if}
            {#if presetFeedback}
              <div class="p-1.5 rounded bg-emerald-950/60 border border-emerald-800/70 text-emerald-300 text-[11px]">{presetFeedback}</div>
            {/if}

            {#if savedPresets.length > 0}
              <div class="space-y-1 max-h-24 overflow-y-auto pr-1">
                {#each savedPresets as preset (preset.id)}
                  <div class="flex items-center justify-between gap-2 px-2 py-1 rounded-lg bg-slate-950/60 border border-slate-800 text-xs">
                    <span class="truncate text-slate-200 font-medium">{preset.name} <span class="text-[10px] text-slate-500">({preset.pads.length})</span></span>
                    <div class="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onclick={() => applyPreset(preset)}
                        class="px-1.5 py-0.5 rounded bg-indigo-950 hover:bg-indigo-900 text-indigo-300 text-[10px] border border-indigo-800"
                      >
                        Apply
                      </button>
                      <button
                        type="button"
                        onclick={() => removeSavedPreset(preset.id)}
                        class="px-1.5 py-0.5 rounded bg-slate-900 hover:bg-rose-950 text-slate-400 hover:text-rose-300 text-[10px]"
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                {/each}
              </div>
            {/if}
          </div>

          <!-- ── 6. Indexed SFX & Audio Catalog ───────────────────────────── -->
          <div class="mt-3 pt-2 border-t border-slate-800 space-y-2">
            <div class="flex items-center justify-between text-[10px] uppercase font-bold text-slate-400 tracking-wider">
              <span>Indexed Audio Catalog ({filteredCatalog.length})</span>
              <button
                type="button"
                onclick={scanCampaignAudio}
                disabled={isScanningCatalog}
                class="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-indigo-300 border border-slate-700 normal-case disabled:opacity-50"
              >
                {isScanningCatalog ? 'Scanning...' : 'Scan Campaign Audio'}
              </button>
            </div>

            <div class="flex items-center gap-1 text-[10px]">
              {#each [
                { id: 'all', label: 'All' },
                { id: 'sfx', label: 'SFX' },
                { id: 'ambience', label: 'Ambience' },
                { id: 'combatMusic', label: 'Combat' },
              ] as pill}
                <button
                  type="button"
                  onclick={() => (catalogStemFilter = pill.id as 'all' | SoundboardStem)}
                  class="px-2 py-0.5 rounded border {catalogStemFilter === pill.id
                    ? 'bg-indigo-950 text-indigo-200 border-indigo-600'
                    : 'bg-slate-950 text-slate-400 border-slate-800'}"
                >
                  {pill.label}
                </button>
              {/each}
              <input
                type="text"
                bind:value={catalogQuery}
                placeholder="Filter..."
                class="ml-auto w-28 px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-[11px] text-slate-200"
              />
            </div>

            <div class="space-y-1 max-h-24 overflow-y-auto pr-1">
              {#each filteredCatalog as item (item.id)}
                <button
                  type="button"
                  onclick={() => triggerCatalogEntry(item)}
                  class="w-full text-left px-2 py-1 rounded bg-slate-950/60 hover:bg-slate-800 border border-slate-800/80 flex items-center justify-between text-[11px]"
                >
                  <span class="truncate text-slate-200">{item.label}</span>
                  <span class="text-[9px] font-mono text-slate-500 uppercase ml-2 shrink-0">{item.stem}</span>
                </button>
              {/each}
            </div>
          </div>
        </div>
      </div>
    {/if}
  </div>
{/if}
