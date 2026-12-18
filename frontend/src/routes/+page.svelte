<script lang="ts">
  // +page.svelte — Production Root Workspace Shell for 5e VTT
  // Integrates Central Viewport Switcher, Dual Right Utility Dock (Archivist & Co-Pilot),
  // and Global Header with Scannable QR Code Player Join Portal.

  import { onMount, type Component } from 'svelte';
  import SidebarNav, { type DmTab } from '../lib/components/navigation/SidebarNav.svelte';

  // Subsystem Views
  import PartyRosterView from '../lib/components/party/PartyRosterView.svelte';
  import EncounterDashboard from '../lib/components/dm/EncounterDashboard.svelte';
  import StorageQuotaBanner from '../lib/components/dm/StorageQuotaBanner.svelte';
  import TacticalMat from '../lib/components/canvas/TacticalMat.svelte';
  import FirstRunWizardModal from '../lib/components/modals/FirstRunWizardModal.svelte';
  import Header from '../lib/components/navigation/Header.svelte';
  import { uiStore } from '../lib/stores/uiStore.svelte';
  import { ingestPipelineStore } from '../lib/services/ingest/ingestPipelineStore.svelte';
  import { assetBrowserStore } from '../lib/stores/assetBrowserStore.svelte';
  import { campaignDirectoryStore } from '../lib/stores/campaignDirectoryStore.svelte';
  import type { UniversalIngestionReport } from '../lib/importers/universalIngestionEngine';
  import { importUniversalMap } from '../lib/services/mapImporter';

  import CommandPalette from '../lib/components/navigation/CommandPalette.svelte';
  import { hotkeyManager } from '../lib/services/hotkeyManager';
  import { projectorStore } from '../lib/stores/projectorStore.svelte';
  import { canvasStore } from '../stores/canvasStore.svelte';
  import { pluginHost } from '../lib/services/pluginHost.svelte';
  import AddonSlotHost from '../lib/components/system/AddonSlotHost.svelte';

  import InitiativeRibbon from '../lib/components/combat/InitiativeRibbon.svelte';
  import ChatDrawer from '../lib/components/chat/ChatDrawer.svelte';
  import { physicalDiceService } from '../lib/services/physicalDiceService.svelte';
  import { latestDiceRollStore } from '../stores/websocketStore';

  // Floating Window Shells & Panels
  import FloatingPanel from '../lib/components/ui/FloatingPanel.svelte';
  import { floatingWindowsStore } from '../lib/stores/floatingWindowsStore.svelte';

  import { getLanIp } from '../lib/services/networkDiscovery';


  // Utilities
  import { initAutoSaver } from '../lib/utils/campaignPersistence';
  import { registerGlobalDropZone } from '../lib/utils/assetDrop';
  import { safeStorageGetItem } from '../lib/utils/safeStorage';

  // ── State ──────────────────────────────────────────────────────────────────
  let activeTab = $state<DmTab>(pluginHost.isBarebonesMode ? 'battlemat' : 'party');
  let dmMapMode = $state<'tactical' | 'atlas'>('tactical');
  let campaignName = $state(safeStorageGetItem('vtt_campaign_name') || 'My 5e Campaign');

  // Modals & Popovers
  let isSettingsOpen = $state(false);
  let isPlayerPortalOpen = $state(false);
  let isPairingModalOpen = $state(false);
  let isBestiaryOpen = $state(false);
  let isMapManagerOpen = $state(false);
  let isScenePickerOpen = $state(false);
  let isIngestModalOpen = $state(false);
  let isCompendiumTrayOpen = $state(false);
  let isQuickIngestOpen = $state(false);
  let isCommandPaletteOpen = $state(false);
  let isCheatSheetOpen = $state(false);
  let isNpcGeneratorOpen = $state(false);
  let isMerchantShopOpen = $state(false);
  let isCalendarModalOpen = $state(false);
  let isQuestTrackerOpen = $state(false);
  let isImportExportOpen = $state(false);
  let isGeneratorHubOpen = $state(false);
  let quickIngestToast = $state<string | null>(null);

  const isLoreWikiEnabled = $derived(!pluginHost.isBarebonesMode && pluginHost.isEnabled('lore-wiki'));
  type LazyComp = Component<any>;
  const lazyLoaded = $state<Record<string, LazyComp | undefined>>({});
  const lazyPromises = new Map<string, Promise<LazyComp>>();

  function ensureLazy(key: string, loader: () => Promise<{ default: LazyComp }>) {
    if (lazyLoaded[key] || lazyPromises.has(key)) return;
    const p = loader()
      .then((m) => {
        lazyLoaded[key] = m.default;
        return m.default;
      })
      .catch((err) => {
        lazyPromises.delete(key);
        throw err;
      });
    lazyPromises.set(key, p);
    p.catch(() => {});
  }

  let pendingDiceRoll = $state<{
    formula: string;
    result: number;
    seed?: number;
    vectors?: Array<{ x: number; y: number; angle: number; velocity: number }>;
    roller?: string;
  } | null>(null);

  $effect(() => {
    if (activeTab === 'lore' && isLoreWikiEnabled) {
      ensureLazy('loreWiki', () => import('../lib/components/lore/LoreWikiView.svelte'));
    }
    if (activeTab === 'handouts' && isLoreWikiEnabled) {
      ensureLazy('handoutStudio', () => import('../lib/components/handouts/HandoutStudioView.svelte'));
    }
    if (activeTab === 'holdings') {
      ensureLazy('unifiedHoldings', () => import('../lib/components/downtime/UnifiedHoldingsView.svelte'));
    }
    if (uiStore.activeView === 'bestiary') {
      ensureLazy('fullBestiary', () => import('../lib/components/bestiary/FullBestiaryView.svelte'));
    }
    if (uiStore.activeView === 'compendium' || isCompendiumTrayOpen) {
      ensureLazy('compendiumBrowser', () => import('../lib/components/compendium/CompendiumBrowser.svelte'));
    }
    if (activeTab === 'battlemat' && dmMapMode === 'atlas') {
      ensureLazy('atlasMapView', () => import('../lib/components/map/AtlasMapView.svelte'));
    }
    if (uiStore.isSettingsOpen) {
      ensureLazy('settingsModal', () => import('../lib/components/settings/SettingsModal.svelte'));
    }
    if (isPlayerPortalOpen) {
      ensureLazy('playerPortalModal', () => import('../lib/components/player/PlayerCompanionPortalModal.svelte'));
    }
    if (isPairingModalOpen) {
      ensureLazy('pairingModal', () => import('../lib/components/setup/PairingModal.svelte'));
    }
    if (isMapManagerOpen) {
      ensureLazy('mapManagerModal', () => import('../lib/components/map/MapManagerModal.svelte'));
    }
    if (isScenePickerOpen) {
      ensureLazy('scenePickerModal', () => import('../lib/components/navigation/ScenePickerModal.svelte'));
    }
    if (isImportExportOpen) {
      ensureLazy('importExportModal', () => import('../lib/components/navigation/ImportExportModal.svelte'));
    }
    if (assetBrowserStore.isOpen) {
      ensureLazy('imageBrowserDrawer', () => import('../lib/components/assets/ImageBrowserDrawer.svelte'));
    }
    if (isQuickIngestOpen) {
      ensureLazy('dropzoneImporter', () => import('../lib/components/ingest/DropzoneImporter.svelte'));
    }
    if (isCheatSheetOpen) {
      ensureLazy('hotkeysModal', () => import('../lib/components/navigation/HotkeysModal.svelte'));
    }
    if (!pluginHost.isBarebonesMode) {
      ensureLazy('actionHotbar', () => import('../lib/components/navigation/ActionHotbar.svelte'));
      if (isBestiaryOpen) {
        ensureLazy('bestiaryDrawer', () => import('../lib/components/bestiary/BestiaryDrawer.svelte'));
      }
      if (floatingWindowsStore.windows.bestiary.isOpen) {
        ensureLazy('floatingBestiary', () => import('../lib/components/bestiary/FloatingBestiaryWindow.svelte'));
      }
      if (floatingWindowsStore.windows.sources.isOpen) {
        ensureLazy('sourceExplorer', () => import('../lib/components/sources/SourceExplorerDrawer.svelte'));
      }
      if (ingestPipelineStore.isModalOpen) {
        ensureLazy('universalIngest', () => import('../lib/components/ingest/UniversalIngestModal.svelte'));
      }
      if (isCalendarModalOpen) {
        ensureLazy('calendarModal', () => import('../lib/components/modals/CalendarTimelineModal.svelte'));
      }
      if (physicalDiceService.currentPrompt) {
        ensureLazy('physicalDicePrompt', () => import('../lib/components/modals/PhysicalDicePromptModal.svelte'));
      }
      if (latestDiceRollStore.current || pendingDiceRoll !== null) {
        ensureLazy('dice3DOverlay', () => import('../lib/components/dice/Dice3DOverlay.svelte'));
      }
      if (isNpcGeneratorOpen) {
        ensureLazy('npcGenerator', () => import('../lib/components/modals/NpcGeneratorModal.svelte'));
      }
      if (isMerchantShopOpen) {
        ensureLazy('merchantShop', () => import('../lib/components/modals/MerchantShopModal.svelte'));
      }
      if (isQuestTrackerOpen) {
        ensureLazy('questTracker', () => import('../lib/components/modals/QuestTrackerModal.svelte'));
      }
      if (isGeneratorHubOpen) {
        ensureLazy('generatorHub', () => import('../lib/components/generators/GeneratorHubModal.svelte'));
      }
    }
  });

  async function handleQuickIngestComplete(report: UniversalIngestionReport) {
    await campaignDirectoryStore.refreshAssets();
    const count = report.successful.length;
    const msg = count > 0
      ? `Ingested ${count} asset(s) successfully! Active campaign index refreshed.`
      : 'No files were ingested.';
    quickIngestToast = msg;
    setTimeout(() => {
      if (quickIngestToast === msg) quickIngestToast = null;
    }, 4500);
  }

  $effect(() => {
    if (uiStore.activeView === 'canvas') {
      if (activeTab !== 'encounter') {
        activeTab = 'battlemat';
        dmMapMode = 'tactical';
      }
    } else if (uiStore.activeView === 'atlas') {
      activeTab = 'battlemat';
      dmMapMode = 'atlas';
    } else if (uiStore.activeView === 'bestiary') {
      // Bestiary handles full-page overlay
    } else if (uiStore.activeView === 'compendium') {
      activeTab = 'lore';
    } else if (uiStore.activeView === 'party') {
      activeTab = 'party';
    } else if (uiStore.activeView === 'journal') {
      if (activeTab !== 'lore' && activeTab !== 'handouts') {
        activeTab = 'lore';
      }
    }
  });

  let stopAutoSaver: (() => void) | null = null;
  let dropCleanup: (() => void) | null = null;

  onMount(() => {
    stopAutoSaver = initAutoSaver();
    getLanIp().catch(() => {});
    import('../lib/services/srdSeedService')
      .then((m) => m.seedSrdCompendiumIfEmpty())
      .catch(() => {});

    const handleSwitchTab = (e: Event) => {
      const detail = (e as CustomEvent<{ tab: DmTab }>).detail;
      if (detail?.tab) {
        activeTab = detail.tab;
      }
    };

    const handleOpenIngest = () => {
      isQuickIngestOpen = true;
    };

    // Register Tactical DM Shortcuts via HotkeyManager
    hotkeyManager.register({
      id: 'toggle-staging-curtain',
      key: 'b',
      ctrlOrMeta: true,
      description: 'Toggle DM Staging Curtain ("Blackout Veil")',
      category: 'screen' as any,
      action: () => {
        projectorStore.toggleCurtain(canvasStore.mapImageUrl || undefined);
      }
    });

    hotkeyManager.register({
      id: 'toggle-staging-curtain-f9',
      key: 'F9',
      description: 'Toggle Projector Privacy Curtain / Blackout Mode (F9)',
      category: 'screen' as any,
      action: () => {
        projectorStore.toggleCurtain(canvasStore.mapImageUrl || undefined);
      }
    });

    hotkeyManager.register({
      id: 'toggle-compendium',
      key: 'b',
      alt: true,
      description: 'Toggle Compendium Browser Drawer (Alt+B)',
      category: 'navigation',
      action: () => {
        isCompendiumTrayOpen = !isCompendiumTrayOpen;
      }
    });

    hotkeyManager.register({
      id: 'toggle-journal',
      key: 'j',
      ctrlOrMeta: true,
      description: 'Toggle Campaign Journal Drawer',
      category: 'navigation',
      action: () => {
        activeTab = activeTab === 'lore' ? 'party' : 'lore';
      }
    });

    hotkeyManager.register({
      id: 'open-command-palette',
      key: 'k',
      ctrlOrMeta: true,
      description: 'Open Quick Command Palette / Search',
      category: 'navigation',
      action: () => {
        isCommandPaletteOpen = !isCommandPaletteOpen;
      }
    });

    hotkeyManager.register({
      id: 'toggle-cheat-sheet-f1',
      key: 'F1',
      description: 'Open Keyboard Shortcuts & Cheat Sheet Modal',
      category: 'general',
      action: () => {
        isCheatSheetOpen = !isCheatSheetOpen;
      }
    });

    hotkeyManager.register({
      id: 'toggle-cheat-sheet-question',
      key: '?',
      description: 'Open Keyboard Shortcuts & Cheat Sheet Modal',
      category: 'general',
      action: () => {
        isCheatSheetOpen = !isCheatSheetOpen;
      }
    });

    hotkeyManager.register({
      id: 'toggle-ingest',
      key: 'i',
      ctrlOrMeta: true,
      description: 'Toggle Quick Asset Ingest Tray',
      category: 'general',
      action: () => {
        isQuickIngestOpen = !isQuickIngestOpen;
      }
    });

    const unbindHotkeys = hotkeyManager.init();

    window.addEventListener('vtt:switch-tab', handleSwitchTab);
    window.addEventListener('vtt:open-ingest-modal', handleOpenIngest);

    const handleOpenImportExport = () => {
      isImportExportOpen = true;
    };
    window.addEventListener('vtt:open-import-export', handleOpenImportExport);

    const handleOpenGeneratorHub = () => {
      isGeneratorHubOpen = true;
    };
    window.addEventListener('vtt:open-generator-hub', handleOpenGeneratorHub);

    const handleToast = (e: Event) => {
      const detail = (e as CustomEvent<{ message: string }>).detail;
      if (detail?.message) {
        quickIngestToast = detail.message;
        setTimeout(() => {
          if (quickIngestToast === detail.message) quickIngestToast = null;
        }, 4500);
      }
    };
    window.addEventListener('vtt:toast', handleToast);

    const handleOpenNpcGen = () => {
      isNpcGeneratorOpen = true;
    };
    window.addEventListener('vtt:open-npc-generator', handleOpenNpcGen);

    hotkeyManager.register({
      id: 'toggle-npc-generator',
      key: 'n',
      ctrlOrMeta: true,
      shift: true,
      description: 'Toggle Procedural 5e NPC Generator Modal',
      category: 'general',
      action: () => {
        isNpcGeneratorOpen = !isNpcGeneratorOpen;
      }
    });

    const handleOpenMerchantShop = () => {
      isMerchantShopOpen = true;
    };
    window.addEventListener('vtt:open-merchant-shop', handleOpenMerchantShop);

    hotkeyManager.register({
      id: 'toggle-merchant-shop',
      key: 'm',
      ctrlOrMeta: true,
      shift: true,
      description: 'Toggle Procedural Merchant Marketplace Modal',
      category: 'general',
      action: () => {
        isMerchantShopOpen = !isMerchantShopOpen;
      }
    });

    const handleOpenCalendar = () => {
      isCalendarModalOpen = true;
    };
    const handleOpenQuests = () => {
      isQuestTrackerOpen = true;
    };
    window.addEventListener('vtt:open-calendar', handleOpenCalendar);
    window.addEventListener('vtt:open-quests', handleOpenQuests);

    hotkeyManager.register({
      id: 'toggle-calendar-timeline',
      key: 'c',
      ctrlOrMeta: true,
      shift: true,
      description: 'Toggle Campaign Calendar & Timeline Drawer',
      category: 'general',
      action: () => {
        isCalendarModalOpen = !isCalendarModalOpen;
      }
    });

    hotkeyManager.register({
      id: 'toggle-quest-tracker',
      key: 'q',
      ctrlOrMeta: true,
      shift: true,
      description: 'Toggle Quest Dependency DAG Tracker',
      category: 'general',
      action: () => {
        isQuestTrackerOpen = !isQuestTrackerOpen;
      }
    });

    dropCleanup = registerGlobalDropZone(async (asset) => {
      if (asset.category === 'audio') {
        floatingWindowsStore.open('audio');
      } else if (asset.category === 'map' && asset.file) {
        const res = await importUniversalMap(asset.file, asset.fileName);
        if (res.success) {
          activeTab = 'battlemat';
          dmMapMode = 'tactical';
          await campaignDirectoryStore.refreshAssets();
        }
      } else if ((asset.category === 'text' || asset.category === 'pdf') && asset.file) {
        ingestPipelineStore.addFiles([asset.file]);
        ingestPipelineStore.openModal();
      }
    });

    const handlePreMountDiceRoll = (e: Event) => {
      if (pluginHost.isBarebonesMode || lazyLoaded.dice3DOverlay) return;
      const detail = (e as CustomEvent).detail;
      if (detail) {
        pendingDiceRoll = {
          formula: detail.formula || '1d20',
          result: detail.result ?? 20,
          seed: detail.seed,
          vectors: detail.vectors,
          roller: detail.character_name || detail.character_id || 'Table'
        };
      }
    };
    window.addEventListener('vtt:dice-roll', handlePreMountDiceRoll);

    return () => {
      stopAutoSaver?.();
      dropCleanup?.();
      unbindHotkeys();
      window.removeEventListener('vtt:dice-roll', handlePreMountDiceRoll);
      window.removeEventListener('vtt:switch-tab', handleSwitchTab);
      window.removeEventListener('vtt:open-ingest-modal', handleOpenIngest);
      window.removeEventListener('vtt:open-import-export', handleOpenImportExport);
      window.removeEventListener('vtt:open-generator-hub', handleOpenGeneratorHub);
      window.removeEventListener('vtt:toast', handleToast);
      window.removeEventListener('vtt:open-npc-generator', handleOpenNpcGen);
      window.removeEventListener('vtt:open-merchant-shop', handleOpenMerchantShop);
      window.removeEventListener('vtt:open-calendar', handleOpenCalendar);
      window.removeEventListener('vtt:open-quests', handleOpenQuests);
    };
  });
</script>

<svelte:window
  onkeydown={(e) => {
    if (e.key === 'Escape') {
      if (isQuickIngestOpen) {
        e.preventDefault();
        isQuickIngestOpen = false;
      } else if (isCompendiumTrayOpen) {
        e.preventDefault();
        isCompendiumTrayOpen = false;
      }
    }
  }}
/>

<div class="h-screen w-screen bg-slate-950 text-slate-100 flex flex-col font-sans select-none overflow-hidden">

  <!-- ═════════════════════════════════════════════════════════════════════════
       1. GLOBAL WORKSPACE HEADER
  ══════════════════════════════════════════════════════════════════════════ -->
  <Header
    {campaignName}
    onOpenSettings={() => uiStore.isSettingsOpen = true}
    onOpenPlayerPortal={() => isPlayerPortalOpen = true}
    onOpenPairing={() => isPairingModalOpen = true}
    onToggleCombat={() => activeTab = activeTab === 'encounter' ? 'battlemat' : 'encounter'}
    onToggleCompendium={() => isCompendiumTrayOpen = !isCompendiumTrayOpen}
    onOpenIngest={() => isQuickIngestOpen = true}
    onOpenEncounters={() => { uiStore.setActiveView('canvas'); activeTab = 'encounter'; }}
    isCompendiumOpen={isCompendiumTrayOpen}
  />

  <!-- ═════════════════════════════════════════════════════════════════════════
       2. WORKSPACE BODY: SIDEBAR + CENTRAL FULL-WIDTH STAGE
  ══════════════════════════════════════════════════════════════════════════ -->
  <div class="flex-1 flex min-h-0 overflow-hidden relative">

    <!-- Collapsible Multi-Level Sidebar Accordion Navigation -->
    <SidebarNav bind:activeTab bind:dmMapMode />

    <!-- Central Stage Viewport Switcher -->
    <main class="flex-1 min-w-0 min-h-0 overflow-hidden flex flex-col relative bg-slate-950">
      <!-- Tactical Combat Initiative Strip (Synchronous with Combat Tracker) -->
      <InitiativeRibbon isDm={true} />
      {#if !pluginHost.isBarebonesMode}
        <StorageQuotaBanner />
      {/if}

      <div class="flex-1 relative overflow-hidden">
        <!-- 🐉 Full-Page Bestiary View (Elevated Full-Site Tab) -->
        {#if uiStore.activeView === 'bestiary' && lazyLoaded.fullBestiary}
          {@const FullBestiary = lazyLoaded.fullBestiary}
          <div class="absolute inset-0 z-10">
            <FullBestiary />
          </div>
        {/if}

        <!-- 📚 Full-Page Compendium Browser (Spells, Items, Monsters) -->
        {#if uiStore.activeView === 'compendium' && lazyLoaded.compendiumBrowser}
          {@const CompendiumPage = lazyLoaded.compendiumBrowser}
          <div class="absolute inset-0 z-10">
            <CompendiumPage />
          </div>
        {/if}

        <!-- 👥 Party Roster with nested Economy/Stash -->
        <div class="absolute inset-0 {uiStore.activeView !== 'bestiary' && uiStore.activeView !== 'compendium' && activeTab === 'party' ? '' : 'hidden'}">
          <PartyRosterView />
        </div>

        <!-- ⚔️ Encounter & Combat -->
        <div class="absolute inset-0 {activeTab === 'encounter' ? '' : 'hidden'}">
          <EncounterDashboard />
        </div>

        <!-- 🗺️ Tactical Mat PixiJS Canvas / Overland World Atlas -->
        <div class="absolute inset-0 {activeTab === 'battlemat' ? '' : 'hidden'}">
          {#if dmMapMode === 'atlas'}
            {#if lazyLoaded.atlasMapView}
              {@const AtlasMapViewComp = lazyLoaded.atlasMapView}
              <AtlasMapViewComp isDm={true} />
            {/if}
          {:else}
            <TacticalMat />
          {/if}
        </div>

        <!-- 🏰 Unified Holdings & Downtime (Strongholds, Guild, Crafting) -->
        {#if uiStore.activeView !== 'bestiary' && activeTab === 'holdings' && lazyLoaded.unifiedHoldings}
          {@const UnifiedHoldings = lazyLoaded.unifiedHoldings}
          <div class="absolute inset-0">
            <UnifiedHoldings />
          </div>
        {/if}

        <!-- 📚 Lore Wiki & Relational Graph -->
        <div class="absolute inset-0 {activeTab === 'lore' ? '' : 'hidden'}">
          {#if isLoreWikiEnabled}
            {#if lazyLoaded.loreWiki}
              {@const LoreWiki = lazyLoaded.loreWiki}
              <LoreWiki />
            {/if}
          {:else if activeTab === 'lore'}
            <div class="h-full flex items-center justify-center text-xs text-slate-400">
              Lore Wiki &amp; Handouts addon is disabled. Enable it in Settings &rarr; Addons.
            </div>
          {/if}
        </div>

        <!-- 📜 Handout Studio -->
        <div class="absolute inset-0 {activeTab === 'handouts' ? '' : 'hidden'}">
          {#if isLoreWikiEnabled}
            {#if lazyLoaded.handoutStudio}
              {@const HandoutStudio = lazyLoaded.handoutStudio}
              <HandoutStudio />
            {/if}
          {:else if activeTab === 'handouts'}
            <div class="h-full flex items-center justify-center text-xs text-slate-400">
              Lore Wiki &amp; Handouts addon is disabled. Enable it in Settings &rarr; Addons.
            </div>
          {/if}
        </div>
      </div>
    </main>

  </div>

  {#if !pluginHost.isBarebonesMode && lazyLoaded.bestiaryDrawer}
    {@const BestiaryDrawerComp = lazyLoaded.bestiaryDrawer}
    <!-- Global Non-Blocking Floating Panels, Modals, and Overlays -->
    <BestiaryDrawerComp bind:isOpen={isBestiaryOpen} />
  {/if}
  {#if lazyLoaded.settingsModal}
    {@const SettingsModalComp = lazyLoaded.settingsModal}
    <SettingsModalComp bind:isOpen={uiStore.isSettingsOpen} />
  {/if}
  {#if lazyLoaded.playerPortalModal}
    {@const PlayerPortalComp = lazyLoaded.playerPortalModal}
    <PlayerPortalComp bind:isOpen={isPlayerPortalOpen} />
  {/if}
  {#if lazyLoaded.pairingModal}
    {@const PairingModalComp = lazyLoaded.pairingModal}
    <PairingModalComp bind:isOpen={isPairingModalOpen} />
  {/if}

  {#if !pluginHost.isBarebonesMode}
    <FloatingPanel id="sources" title="Local Source Engine & Rulebook Explorer" icon="📚">
      {#if lazyLoaded.sourceExplorer}
        {@const SourceExplorer = lazyLoaded.sourceExplorer}
        <SourceExplorer />
      {/if}
    </FloatingPanel>
  {/if}

  <!-- Interactive Session Chat & Universal Dice Drawer -->
  <ChatDrawer isDm={true} userName="Dungeon Master" playerName="DM" />

  {#if !pluginHost.isBarebonesMode}
    <!-- Persistent Macro & Quick-Action Hotbar -->
    {#if lazyLoaded.actionHotbar}
      {@const ActionHotbarComp = lazyLoaded.actionHotbar}
      <ActionHotbarComp />
    {/if}

    <!-- Global Physical Tabletop Dice Manual Input Modal -->
    {#if lazyLoaded.physicalDicePrompt}
      {@const PhysicalDicePromptComp = lazyLoaded.physicalDicePrompt}
      <PhysicalDicePromptComp />
    {/if}
  {/if}

  <!-- Global Tactical Command Palette (Ctrl+K) -->
  <CommandPalette bind:isOpen={isCommandPaletteOpen} />

  <!-- Tactical DM Cheat Sheet & Shortcuts Modal (F1 / ?) -->
  {#if lazyLoaded.hotkeysModal}
    {@const HotkeysModalComp = lazyLoaded.hotkeysModal}
    <HotkeysModalComp bind:isOpen={isCheatSheetOpen} />
  {/if}

  {#if !pluginHost.isBarebonesMode}
    <!-- Procedural 5e NPC Generator & Markov Name Engine Modal (Ctrl+Shift+N) -->
    {#if lazyLoaded.npcGenerator}
      {@const NpcGeneratorComp = lazyLoaded.npcGenerator}
      <NpcGeneratorComp bind:isOpen={isNpcGeneratorOpen} />
    {/if}

    <!-- Procedural Merchant Marketplace & Transaction Drawer (Ctrl+Shift+M) -->
    {#if lazyLoaded.merchantShop}
      {@const MerchantShopComp = lazyLoaded.merchantShop}
      <MerchantShopComp bind:isOpen={isMerchantShopOpen} />
    {/if}

    <!-- Campaign Calendar & Timeline Engine Modal (Ctrl+Shift+C) -->
    {#if lazyLoaded.calendarModal}
      {@const CalendarTimelineComp = lazyLoaded.calendarModal}
      <CalendarTimelineComp bind:isOpen={isCalendarModalOpen} />
    {/if}

    <!-- Quest DAG Dependency Tracker Modal (Ctrl+Shift+Q) -->
    {#if lazyLoaded.questTracker}
      {@const QuestTrackerComp = lazyLoaded.questTracker}
      <QuestTrackerComp bind:isOpen={isQuestTrackerOpen} />
    {/if}
  {/if}

  <!-- Initial Setup Wizard Modal -->
  <FirstRunWizardModal />

  <!-- Universal Map Manager Modal -->
  {#if lazyLoaded.mapManagerModal}
    {@const MapManagerComp = lazyLoaded.mapManagerModal}
    <MapManagerComp bind:isOpen={isMapManagerOpen} />
  {/if}

  <!-- Tactical Scene Picker Modal -->
  {#if lazyLoaded.scenePickerModal}
    {@const ScenePickerComp = lazyLoaded.scenePickerModal}
    <ScenePickerComp bind:isOpen={isScenePickerOpen} />
  {/if}

  <!-- Campaign Vault & Ecosystem Migrations Modal -->
  {#if lazyLoaded.importExportModal}
    {@const ImportExportComp = lazyLoaded.importExportModal}
    <ImportExportComp bind:isOpen={isImportExportOpen} />
  {/if}

  {#if !pluginHost.isBarebonesMode}
    <!-- Sandboxed Procedural Map Generator Hub Modal -->
    {#if lazyLoaded.generatorHub}
      {@const GeneratorHubComp = lazyLoaded.generatorHub}
      <GeneratorHubComp bind:isOpen={isGeneratorHubOpen} />
    {/if}

    <!-- Universal Multi-Category Asset Ingestion Pipeline Modal -->
    {#if lazyLoaded.universalIngest}
      {@const UniversalIngestComp = lazyLoaded.universalIngest}
      <UniversalIngestComp bind:isOpen={ingestPipelineStore.isModalOpen} />
    {/if}

    <!-- Floating Detachable Bestiary HUD Window -->
    {#if lazyLoaded.floatingBestiary}
      {@const FloatingBestiaryComp = lazyLoaded.floatingBestiary}
      <FloatingBestiaryComp onDock={() => (isBestiaryOpen = true)} />
    {/if}
  {/if}

  <!-- Campaign Image Browser Drawer (Maps, Tokens, Props, Handouts) -->
  {#if lazyLoaded.imageBrowserDrawer}
    {@const ImageBrowserComp = lazyLoaded.imageBrowserDrawer}
    <ImageBrowserComp
      bind:isOpen={assetBrowserStore.isOpen}
      onClose={() => assetBrowserStore.close()}
    />
  {/if}

  <!-- ═════════════════════════════════════════════════════════════════════════
       COMPENDIUM BROWSER SLIDE-OUT TRAY (Ctrl+B)
  ══════════════════════════════════════════════════════════════════════════ -->
  {#if isCompendiumTrayOpen}
    <div
      class="fixed inset-0 z-40 bg-slate-950/60 backdrop-blur-sm transition-opacity"
      role="presentation"
      onclick={() => (isCompendiumTrayOpen = false)}
    ></div>

    <div
      class="fixed inset-y-0 right-0 z-40 w-full max-w-2xl bg-slate-900 border-l border-slate-800 shadow-2xl flex flex-col transition-transform duration-300 ease-out"
      role="dialog"
      aria-label="5e SRD Compendium Browser"
    >
      <div class="flex items-center justify-between px-4 py-2.5 bg-slate-950 border-b border-slate-800 shrink-0">
        <div class="flex items-center gap-2">
          <span class="text-lg">🏛️</span>
          <h2 class="text-xs font-black uppercase tracking-wider text-slate-100">
            5e SRD Compendium Tray
          </h2>
          <span class="text-[10px] font-mono text-slate-400 bg-slate-800 px-1.5 py-0.5 rounded border border-slate-700">
            Ctrl+B
          </span>
        </div>
        <button
          type="button"
          onclick={() => (isCompendiumTrayOpen = false)}
          class="p-1 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors"
          aria-label="Close Compendium Tray"
        >
          ✕
        </button>
      </div>

      <div class="flex-1 min-h-0 overflow-hidden">
        {#if lazyLoaded.compendiumBrowser}
          {@const CompendiumTrayComp = lazyLoaded.compendiumBrowser}
          <CompendiumTrayComp />
        {/if}
      </div>
    </div>
  {/if}

  <!-- ═════════════════════════════════════════════════════════════════════════
       INGESTION QUICK-DROP MODAL / TRAY (Ctrl+I)
  ══════════════════════════════════════════════════════════════════════════ -->
  {#if isQuickIngestOpen}
    <div
      class="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4 transition-opacity"
      role="presentation"
      onclick={(e) => { if (e.target === e.currentTarget) isQuickIngestOpen = false; }}
    >
      <div
        class="w-full max-w-2xl bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl p-6 space-y-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="quick-ingest-title"
      >
        <div class="flex items-center justify-between border-b border-slate-800 pb-3">
          <div class="flex items-center gap-2.5">
            <span class="text-2xl">📥</span>
            <div>
              <h2 id="quick-ingest-title" class="text-sm font-black uppercase tracking-wider text-slate-100">
                Quick Campaign Asset Ingestion
              </h2>
              <p class="text-xs text-slate-400">
                Drop .dd2vtt battlemaps, tokens, audio, or lore markdown into active campaign storage
              </p>
            </div>
          </div>
          <button
            type="button"
            onclick={() => (isQuickIngestOpen = false)}
            class="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors"
          >
            ✕
          </button>
        </div>

        {#if lazyLoaded.dropzoneImporter}
          {@const DropzoneImporterComp = lazyLoaded.dropzoneImporter}
          <DropzoneImporterComp
            onComplete={handleQuickIngestComplete}
          />
        {/if}
      </div>
    </div>
  {/if}

  <!-- Floating Desktop Toast Notification -->
  {#if quickIngestToast}
    <aside
      aria-label="Notification"
      class="fixed bottom-6 right-6 z-50 max-w-md bg-slate-900/95 border border-indigo-500/80 rounded-2xl shadow-2xl p-4 text-xs font-semibold text-slate-100 flex items-center justify-between gap-3 backdrop-blur-md animate-in fade-in slide-in-from-bottom-3"
    >
      <div class="flex items-center gap-2.5">
        <span class="text-base text-indigo-400">🗺️</span>
        <span>{quickIngestToast}</span>
      </div>
      <button
        type="button"
        onclick={() => (quickIngestToast = null)}
        class="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
        aria-label="Dismiss toast"
      >
        ✕
      </button>
    </aside>
  {/if}

  <!-- Dynamic Addon HUD Dock & Modals -->
  <AddonSlotHost slot="hud_dock" className="fixed bottom-4 left-16 z-30 flex items-center gap-2 pointer-events-auto" />
  <AddonSlotHost slot="modal" />

  {#if !pluginHost.isBarebonesMode && lazyLoaded.dice3DOverlay}
    {@const Dice3DOverlayComp = lazyLoaded.dice3DOverlay}
    <!-- 3D Physics Synchronized Dice Overlay -->
    <Dice3DOverlayComp theme="gemstone" initialRoll={pendingDiceRoll} />
  {/if}
</div>

