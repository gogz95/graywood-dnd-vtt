<!-- src/lib/components/navigation/Header.svelte -->
<!-- Clean Top Workspace Header with Brand, Standardized 6 Views, Cast Dropdown & Utilities -->

<script lang="ts">
  import { uiStore, type ActiveWorkspaceView } from '../../stores/uiStore.svelte';
  import { chatStore } from '../../stores/chatStore.svelte';
  import { floatingWindowsStore } from '../../stores/floatingWindowsStore.svelte';
  import { projectorStore } from '../../stores/projectorStore.svelte';
  import { curtainStore } from '../../stores/curtainStore.svelte';
  import { canvasStore } from '../../../stores/canvasStore.svelte';
  import { broadcaster } from '../../services/broadcaster';
  import { sanitizeUrl } from '../../utils/htmlSanitizer';
  import AddonSlotHost from '../system/AddonSlotHost.svelte';

  let {
    campaignName = 'Default Campaign',
    onOpenSettings = () => { uiStore.isSettingsOpen = true; },
    onOpenPlayerPortal = () => {},
    onOpenPairing = () => {},
    onToggleCombat = () => {},
    onToggleCompendium = () => {},
    onOpenIngest = () => {},
    onOpenEncounters = () => {},
    isCompendiumOpen = false,
  }: {
    campaignName?: string;
    onOpenSettings?: () => void;
    onOpenPlayerPortal?: () => void;
    onOpenPairing?: () => void;
    onToggleCombat?: () => void;
    onToggleCompendium?: () => void;
    onOpenIngest?: () => void;
    onOpenEncounters?: () => void;
    isCompendiumOpen?: boolean;
  } = $props();

  let isCastMenuOpen = $state(false);
  let isCastHandoutOpen = $state(false);
  let castHandoutTitle = $state('');
  let castHandoutUrl = $state('');
  let castHandoutError = $state<string | null>(null);

  function setCastSource(source: 'battlemap' | 'atlas' | 'blackout') {
    projectorStore.setCastingSource(source);
    isCastMenuOpen = false;
  }

  function handleCastHandout() {
    isCastMenuOpen = false;
    castHandoutError = null;
    isCastHandoutOpen = true;
  }

  function submitCastHandout() {
    const cleanTitle = castHandoutTitle.trim();
    if (!cleanTitle) {
      castHandoutError = 'Handout title is required.';
      return;
    }
    const safeUrl = sanitizeUrl(castHandoutUrl, { allowDataImage: true });
    if (!safeUrl) {
      castHandoutError = 'Enter a valid relative (/assets/...) or http(s) image URL.';
      return;
    }
    broadcaster.showHandout({
      mediaId: `cast-${Date.now()}`,
      title: cleanTitle,
      url: safeUrl,
      caption: 'Cast to Player & Projector Screen from DM Workstation',
    });
    castHandoutTitle = '';
    castHandoutUrl = '';
    castHandoutError = null;
    isCastHandoutOpen = false;
  }

  function openProjectorTab() {
    isCastMenuOpen = false;
    if (typeof window === 'undefined') return;

    // Native Tauri: spawn/focus the borderless "Player View" window on the
    // secondary display via WebviewWindowBuilder (open_projector_window).
    const win = window as unknown as {
      __TAURI__?: { core?: { invoke: (cmd: string, args?: unknown) => Promise<unknown> } };
      __TAURI_INTERNALS__?: { invoke: (cmd: string, args?: unknown) => Promise<unknown> };
    };
    const invokeFn = win.__TAURI__?.core?.invoke ?? win.__TAURI_INTERNALS__?.invoke;
    if (typeof invokeFn === 'function') {
      invokeFn('open_projector_window', {}).catch((err) => {
        console.warn('Native projector window failed, opening browser tab:', err);
        window.open('/projector', '_blank');
      });
      return;
    }

    // Browser fallback
    window.open('/projector', '_blank');
  }

  function toggleAudioMixer() {
    uiStore.isSoundboardOpen = !uiStore.isSoundboardOpen;
    floatingWindowsStore.toggleWindow('audio');
  }
</script>

<header class="h-11 bg-slate-900 border-b border-slate-800 flex items-center justify-between px-4 z-30 shrink-0 select-none">
  <!-- ═════════════════════════════════════════════════════════════════════════
       LEFT: BRAND & CAMPAIGN IDENTIFIER
  ══════════════════════════════════════════════════════════════════════════ -->
  <div class="flex items-center gap-2.5 min-w-0">
    <div class="w-2.5 h-2.5 rounded-full bg-emerald-500 shadow-sm shadow-emerald-500/60 shrink-0"></div>
    <span class="font-black text-xs text-slate-200 uppercase tracking-widest whitespace-nowrap">
      Graywood VTT
    </span>
    <span class="text-slate-700 text-xs hidden sm:inline">|</span>
    <span class="text-xs text-slate-400 font-semibold truncate max-w-[110px] md:max-w-xs" title={campaignName}>
      {campaignName}
    </span>
  </div>

  <!-- ═════════════════════════════════════════════════════════════════════════
       CENTER: ACTIVE WORKSPACE CONTEXT BADGE (Top Tabs moved to SidebarNav)
  ══════════════════════════════════════════════════════════════════════════ -->
  <div class="hidden md:flex items-center gap-2 px-3 py-1 bg-slate-950/60 border border-slate-800/80 rounded-xl text-xs">
    <span class="text-slate-500 font-medium">Workspace:</span>
    <span class="font-bold text-slate-200 capitalize flex items-center gap-1.5">
      {#if uiStore.activeView === 'canvas'}
        <span>⚔️</span> Tactical Canvas
      {:else if uiStore.activeView === 'atlas'}
        <span>🗺️</span> World Atlas
      {:else if uiStore.activeView === 'bestiary'}
        <span>🐉</span> Bestiary
      {:else if uiStore.activeView === 'compendium'}
        <span>📚</span> Compendium
      {:else if uiStore.activeView === 'party'}
        <span>👥</span> Party & Roster
      {:else if uiStore.activeView === 'journal'}
        <span>📜</span> Journal & Lore
      {/if}
    </span>
  </div>

  <!-- ═════════════════════════════════════════════════════════════════════════
       RIGHT: UTILITY TRAY & MODAL CONTROLS (Part 1)
  ══════════════════════════════════════════════════════════════════════════ -->
  <div class="flex items-center gap-1.5 shrink-0 relative">
    <!-- Dynamic Plugin Header Actions -->
    <AddonSlotHost slot="header_action" className="flex items-center gap-1.5" itemClass="flex items-center" />

    <!-- Compact Projector / Cast Dropdown Menu (Part 1.2) -->
    <div class="relative">
      <button
        type="button"
        onclick={() => isCastMenuOpen = !isCastMenuOpen}
        class="px-2.5 py-1 rounded-lg text-xs font-bold transition-all border flex items-center gap-1.5 {isCastMenuOpen || projectorStore.castSource !== 'blackout'
          ? 'bg-indigo-950/80 text-indigo-300 border-indigo-700/80 shadow-sm'
          : 'bg-slate-950 hover:bg-slate-800 text-slate-300 border-slate-800'}"
        title="Projector Screen & Player Screen Casting Controls"
      >
        <span class="text-sm">📺</span>
        <span class="hidden md:inline">Cast</span>
        <span class="text-[9px] text-slate-500">▼</span>
      </button>

      {#if isCastMenuOpen}
        <!-- Backdrop click-catcher -->
        <div
          class="fixed inset-0 z-40"
          onclick={() => isCastMenuOpen = false}
          role="presentation"
        ></div>

        <!-- Sleek Dropdown -->
        <div class="absolute right-0 top-full mt-1.5 z-50 w-60 bg-slate-900 border border-slate-700/90 rounded-xl shadow-2xl py-1.5 text-xs animate-in fade-in zoom-in-95">
          <div class="px-3 py-1 text-[10px] font-mono uppercase tracking-wider text-slate-500 border-b border-slate-800">
            Projector Stream Target
          </div>

          <button
            type="button"
            onclick={() => setCastSource('battlemap')}
            class="w-full text-left px-3 py-2 flex items-center justify-between hover:bg-slate-800 text-slate-200 transition-colors {projectorStore.castSource === 'battlemap' ? 'text-indigo-400 font-bold bg-slate-800/50' : ''}"
          >
            <span class="flex items-center gap-2">
              <span>⚔️</span>
              <span>Show Active Battlemap</span>
            </span>
            {#if projectorStore.castSource === 'battlemap'}
              <span class="text-[10px] text-indigo-400">LIVE</span>
            {/if}
          </button>

          <button
            type="button"
            onclick={() => setCastSource('atlas')}
            class="w-full text-left px-3 py-2 flex items-center justify-between hover:bg-slate-800 text-slate-200 transition-colors {projectorStore.castSource === 'atlas' ? 'text-indigo-400 font-bold bg-slate-800/50' : ''}"
          >
            <span class="flex items-center gap-2">
              <span>🗺️</span>
              <span>Show World Atlas</span>
            </span>
            {#if projectorStore.castSource === 'atlas'}
              <span class="text-[10px] text-indigo-400">LIVE</span>
            {/if}
          </button>

          <button
            type="button"
            onclick={handleCastHandout}
            class="w-full text-left px-3 py-2 flex items-center gap-2 hover:bg-slate-800 text-slate-200 transition-colors"
          >
            <span>📜</span>
            <span>Show Handout / Art</span>
          </button>

          <div class="my-1 border-t border-slate-800"></div>

          <button
            type="button"
            onclick={() => setCastSource(projectorStore.castSource === 'blackout' ? 'battlemap' : 'blackout')}
            class="w-full text-left px-3 py-2 flex items-center justify-between hover:bg-slate-800 text-slate-200 transition-colors"
          >
            <span class="flex items-center gap-2">
              <span>🌑</span>
              <span>Toggle Blackout Curtain</span>
            </span>
            {#if projectorStore.castSource === 'blackout'}
              <span class="text-[10px] text-amber-400 font-bold">BLACKOUT</span>
            {/if}
          </button>

          <button
            type="button"
            onclick={openProjectorTab}
            class="w-full text-left px-3 py-2 flex items-center gap-2 hover:bg-slate-800 text-indigo-300 font-semibold transition-colors"
          >
            <span>↗</span>
            <span>Open Projector Screen (New Tab)</span>
          </button>
        </div>
      {/if}
    </div>

    <!-- 🎥 Mirror TV Camera Toggle (projectorStore.isCameraLocked) -->
    <button
      type="button"
      onclick={() => projectorStore.toggleCameraLock()}
      class="px-2.5 py-1 text-xs font-bold rounded-lg border transition-all flex items-center gap-1.5 {projectorStore.isCameraLocked
        ? 'bg-indigo-950/80 text-indigo-300 border-indigo-700/80 shadow-sm'
        : 'bg-slate-950 hover:bg-slate-800 text-slate-300 border-slate-800'}"
      title="Mirror TV Camera — when ON, /projector follows DM pans & zooms; when OFF the projector camera is decoupled"
    >
      <span class={projectorStore.isCameraLocked ? 'text-indigo-400' : 'text-slate-400'}>🎥</span>
      <span class="hidden md:inline">{projectorStore.isCameraLocked ? 'Mirror TV Camera' : 'TV Decoupled'}</span>
    </button>

    <!-- 🌑 Staging Curtain Toggle ("Blackout Veil" - F9 / Ctrl+B) -->
    <button
      type="button"
      onclick={() => projectorStore.toggleCurtain(canvasStore.mapImageUrl || undefined)}
      class="px-2.5 py-1 text-xs font-bold rounded-lg border transition-all flex items-center gap-1.5 {curtainStore.active
        ? 'bg-rose-950/90 text-rose-300 border-rose-500 shadow-md shadow-rose-900/50 animate-pulse'
        : 'bg-slate-950 hover:bg-slate-800 text-slate-300 border-slate-800'}"
      title="DM Privacy Curtain / Blackout Mode (F9 / Ctrl+B)"
    >
      <span class={curtainStore.active ? 'text-rose-400' : 'text-slate-400'}>🌑</span>
      <span class="hidden md:inline">{curtainStore.active ? 'Curtain Active' : 'Curtain'}</span>
      <span class="hidden lg:inline text-[10px] font-mono text-slate-500 font-normal">(F9)</span>
    </button>

    <!-- 🏛️ Compendium Quick Tray Toggle (Alt+B) -->
    <button
      type="button"
      onclick={onToggleCompendium}
      class="px-2.5 py-1 text-xs font-bold rounded-lg border transition-all flex items-center gap-1.5 {isCompendiumOpen
        ? 'bg-cyan-950/80 text-cyan-300 border-cyan-700/80 shadow-sm'
        : 'bg-slate-950 hover:bg-slate-800 text-slate-300 border-slate-800'}"
      title="5e SRD Compendium Browser (Ctrl+B)"
    >
      <span>🏛️</span>
      <span class="hidden md:inline">Compendium</span>
    </button>

    <!-- ⚔️ Pre-Made Encounters Quick Launcher -->
    <button
      type="button"
      onclick={onOpenEncounters}
      class="px-2.5 py-1 text-xs font-bold rounded-lg border transition-all flex items-center gap-1.5 bg-slate-950 hover:bg-slate-800 text-rose-300 border-slate-800"
      title="Pre-Made Tactical Encounters (Triboar Trail & Starter Bosses)"
    >
      <span>⚔️</span>
      <span class="hidden md:inline">Encounters</span>
    </button>

    <!-- 📥 Ingestion Quick-Drop Toggle (Ctrl+I) -->
    <button
      type="button"
      onclick={onOpenIngest}
      class="px-2.5 py-1 text-xs font-bold rounded-lg border transition-all flex items-center gap-1.5 bg-slate-950 hover:bg-slate-800 text-slate-300 border-slate-800"
      title="Quick Ingest Campaign Assets (Ctrl+I)"
    >
      <span>📥</span>
      <span class="hidden md:inline">Ingest</span>
    </button>

    <!-- Player Join Portal Button -->
    <button
      type="button"
      onclick={onOpenPlayerPortal}
      class="px-2.5 py-1 text-xs font-bold rounded-lg border transition-all flex items-center gap-1.5 bg-indigo-950/70 hover:bg-indigo-900/80 text-indigo-300 border-indigo-800/50"
      title="Open Scannable QR Code & Player Mobile Companion Portal"
    >
      <span>📱</span>
      <span class="hidden md:inline">Portal</span>
    </button>

    <!-- Connect Phones QR Pairing Button -->
    <button
      type="button"
      onclick={onOpenPairing}
      class="px-2.5 py-1 text-xs font-bold rounded-lg border transition-all flex items-center gap-1.5 bg-sky-950/80 hover:bg-sky-900/90 text-sky-300 border-sky-700/80 shadow-sm shadow-sky-950/40"
      title="Zero-Configuration Mobile LAN Pairing & Dynamic QR Code"
    >
      <span>📶</span>
      <span class="hidden sm:inline">Connect Phones</span>
    </button>

    <!-- Universal Dice Tray & Session Chat Toggle -->
    <button
      type="button"
      onclick={() => chatStore.toggle()}
      class="px-2.5 py-1 rounded-lg text-xs font-bold transition-colors border {chatStore.isOpen
        ? 'bg-amber-500 text-slate-950 border-amber-400 font-black shadow'
        : 'bg-slate-950 hover:bg-slate-800 text-amber-400 border-slate-800'}"
      title="Session Chat & Universal Dice Log"
    >
      <span>🎲</span>
      <span class="hidden md:inline ml-1">Dice</span>
    </button>
  </div>

  {#if isCastHandoutOpen}
    <div
      class="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
      role="presentation"
      onclick={(e) => { if (e.target === e.currentTarget) isCastHandoutOpen = false; }}
      onkeydown={(e) => { if (e.key === 'Escape') isCastHandoutOpen = false; }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Cast Handout Image"
        tabindex="-1"
        class="w-full max-w-sm bg-slate-900 border border-slate-700 rounded-2xl p-4 shadow-2xl space-y-3 text-xs text-slate-100"
      >
        <div class="flex items-center justify-between border-b border-slate-800 pb-2">
          <h3 class="font-bold uppercase tracking-wider text-indigo-300">Cast Handout / Art</h3>
          <button
            type="button"
            onclick={() => (isCastHandoutOpen = false)}
            class="text-slate-400 hover:text-white"
            aria-label="Close Cast Handout Dialog"
          >
            ✕
          </button>
        </div>

        <label class="block space-y-1">
          <span class="text-[10px] font-bold uppercase text-slate-400">Handout Title</span>
          <input
            type="text"
            aria-label="Handout Title"
            placeholder="e.g. Ancient Vault Key"
            bind:value={castHandoutTitle}
            class="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-100 focus:outline-none focus:border-indigo-500"
          />
        </label>

        <label class="block space-y-1">
          <span class="text-[10px] font-bold uppercase text-slate-400">Image URL</span>
          <input
            type="text"
            aria-label="Handout Image URL"
            placeholder="/assets/maps/clue.webp or https://..."
            bind:value={castHandoutUrl}
            class="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-100 focus:outline-none focus:border-indigo-500"
          />
        </label>

        {#if castHandoutError}
          <p class="text-[11px] text-rose-400 font-semibold">{castHandoutError}</p>
        {/if}

        <div class="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onclick={() => (isCastHandoutOpen = false)}
            class="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold"
          >
            Cancel
          </button>
          <button
            type="button"
            onclick={submitCastHandout}
            class="px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-bold"
          >
            Cast to Projector
          </button>
        </div>
      </div>
    </div>
  {/if}
</header>
