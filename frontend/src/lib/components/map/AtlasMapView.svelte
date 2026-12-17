<!-- src/lib/components/map/AtlasMapView.svelte -->
<!-- Overland World Atlas Vector Map with POI pins, GeoJSON layers, Pan/Zoom & Azgaar Ingestion -->

<script lang="ts">
  import { onMount } from 'svelte';
  import { mapsDb } from '../../db/mapsDb';
  import type { WorldAtlasMap, MapPoiPin, TacticalBattlemap, MapPinCategory } from '../../types/maps';
  import { importAzgaarGeoJson } from '../../importers/azgaarImporter';
  import { importUniversalMap } from '../../services/mapImporter';
  import { projectorStore } from '../../stores/projectorStore.svelte';
  import AtlasRuler from '../atlas/AtlasRuler.svelte';

  let {
    isDm = false,
    activeMapId = null,
  }: {
    isDm?: boolean;
    activeMapId?: string | null;
  } = $props();

  let allAtlases = $state<WorldAtlasMap[]>([]);
  let currentAtlas = $state<WorldAtlasMap | null>(null);
  let selectedPin = $state<MapPoiPin | null>(null);
  let isUploading = $state(false);
  let importError = $state<string | null>(null);

  // Tactical map linking & Pin editor
  let tacticalMapsList = $state<TacticalBattlemap[]>([]);
  let editingPin = $state<MapPoiPin | null>(null);
  let isEditingPin = $state(false);

  // Category filters
  let enabledCategories = $state<Record<MapPinCategory, boolean>>({
    settlement: true,
    dungeon: true,
    hazard: true,
    quest: true,
    shop: true,
  });

  // Vector Layer Visibility Toggles
  let showBorders = $state(true);
  let showRoutes = $state(true);
  let hoveredPin = $state<MapPoiPin | null>(null);

  // Ruler & Measurement
  let rulerActive = $state(false);
  let rulerWaypoints = $state<Array<{ x: number; y: number }>>([]);
  let rulerMouse = $state<{ x: number; y: number } | null>(null);

  // Pan & Zoom
  let panX = $state(0);
  let panY = $state(0);
  let zoom = $state(1);
  let isDragging = $state(false);
  let dragStartX = 0;
  let dragStartY = 0;

  // Filtered pins for projector / players: strictly filter out secret pins & apply category filter
  let displayPins = $derived(
    currentAtlas?.poiPins.filter(p => {
      const isSec = p.isSecret || p.is_secret;
      if (!isDm && isSec) return false;
      const cat = p.category || 'settlement';
      return enabledCategories[cat] !== false;
    }) || []
  );

  async function loadAtlases() {
    try {
      allAtlases = await mapsDb.atlasMaps.toArray();
      tacticalMapsList = await mapsDb.tacticalMaps.toArray();
      const targetId = activeMapId || projectorStore.activeMapId;
      if (targetId) {
        currentAtlas = allAtlases.find(a => a.id === targetId) || allAtlases[0] || null;
      } else if (allAtlases.length > 0) {
        currentAtlas = allAtlases[0];
      }
    } catch {
      // ignore
    }
  }

  onMount(() => {
    loadAtlases();
    const handleRefresh = () => { loadAtlases(); };
    window.addEventListener('vtt:maps-updated', handleRefresh);
    window.addEventListener('vtt:campaign-assets-refreshed', handleRefresh);
    return () => {
      window.removeEventListener('vtt:maps-updated', handleRefresh);
      window.removeEventListener('vtt:campaign-assets-refreshed', handleRefresh);
    };
  });

  $effect(() => {
    const targetId = activeMapId || projectorStore.activeMapId;
    if (targetId && allAtlases.length > 0) {
      const found = allAtlases.find(a => a.id === targetId);
      if (found) currentAtlas = found;
    }
  });

  function selectAtlas(id: string) {
    const found = allAtlases.find(a => a.id === id);
    if (found) {
      currentAtlas = found;
      if (isDm) {
        projectorStore.setActiveMap(found.id);
      }
    }
  }

  let activeSvgUrl = $state<string | null>(null);

  $effect(() => {
    if (currentAtlas?.textureBlob) {
      const url = URL.createObjectURL(currentAtlas.textureBlob);
      activeSvgUrl = url;
      return () => {
        URL.revokeObjectURL(url);
      };
    } else {
      activeSvgUrl = null;
    }
  });

  async function handleFileUpload(e: Event) {
    const input = e.target as HTMLInputElement;
    if (!input.files || input.files.length === 0) return;
    const file = input.files[0];
    isUploading = true;
    try {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.map') || lower.endsWith('.svg')) {
        const res = await importUniversalMap(file, file.name);
        if (res.success) {
          importError = null;
          await loadAtlases();
          const target = allAtlases.find(a => a.name === res.name) || allAtlases[allAtlases.length - 1];
          if (target) {
            currentAtlas = target;
            if (isDm) projectorStore.setActiveMap(target.id);
          }
        } else {
          importError = `Import warning: ${res.error || 'Failed to parse map'}`;
        }
      } else {
        importError = null;
        const imported = await importAzgaarGeoJson(file, file.name.replace(/\.[^/.]+$/, ''));
        allAtlases = [...allAtlases, imported];
        currentAtlas = imported;
        if (isDm) {
          projectorStore.setActiveMap(imported.id);
        }
      }
    } catch (err: any) {
      importError = `Import failed: ${err?.message || 'Invalid map file'}`;
    } finally {
      isUploading = false;
      input.value = '';
    }
  }

  async function enterEncounterMap(linkedTacticalMapId: string) {
    const battlemap = await mapsDb.tacticalMaps.get(linkedTacticalMapId);
    if (battlemap) {
      localStorage.setItem('vtt_active_battlemap_id', battlemap.id);

      // Smooth projector transition: blackout then reveal battlemap
      projectorStore.setCastingSource('blackout');
      setTimeout(() => {
        projectorStore.setActiveMap(battlemap.id);
        projectorStore.setCastingSource('battlemap');
      }, 350);

      // Switch DM workspace to tactical battlemat tab
      window.dispatchEvent(new CustomEvent('vtt:switch-tab', { detail: { tab: 'battlemat' } }));
      window.dispatchEvent(new CustomEvent('vtt:load-battle-map', {
        detail: { fileName: battlemap.name }
      }));
    }
  }

  async function openPinEditor(pin: MapPoiPin) {
    editingPin = { ...pin };
    try {
      tacticalMapsList = await mapsDb.tacticalMaps.toArray();
    } catch (_) {}
    isEditingPin = true;
  }

  async function saveEditedPin() {
    if (!currentAtlas || !editingPin) return;
    const updatedPins = currentAtlas.poiPins.map(p => p.id === editingPin!.id ? { ...editingPin! } : p);
    currentAtlas = { ...currentAtlas, poiPins: updatedPins };
    await mapsDb.atlasMaps.update(currentAtlas.id, { poiPins: updatedPins });
    if (selectedPin && selectedPin.id === editingPin.id) {
      selectedPin = { ...editingPin };
    }
    isEditingPin = false;
    editingPin = null;
  }

  function handleMouseDown(e: MouseEvent) {
    if (rulerActive && e.button === 0) {
      const mapX = (e.clientX - panX) / zoom;
      const mapY = (e.clientY - panY) / zoom;
      rulerWaypoints = [...rulerWaypoints, { x: mapX, y: mapY }];
      return;
    }
    if (e.button !== 0 && e.button !== 1) return;
    isDragging = true;
    dragStartX = e.clientX - panX;
    dragStartY = e.clientY - panY;
  }

  function handleMouseMove(e: MouseEvent) {
    if (rulerActive) {
      rulerMouse = {
        x: (e.clientX - panX) / zoom,
        y: (e.clientY - panY) / zoom,
      };
    }
    if (!isDragging) return;
    panX = e.clientX - dragStartX;
    panY = e.clientY - dragStartY;
  }

  function handleMouseUp() {
    isDragging = false;
  }

  function handleWheel(e: WheelEvent) {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 0.85;
    zoom = Math.min(5, Math.max(0.2, zoom * factor));
  }

  function resetView() {
    panX = 0;
    panY = 0;
    zoom = 1;
  }

  function getPinEmoji(icon?: string, category?: MapPinCategory): string {
    if (category) {
      switch (category) {
        case 'settlement': return '🏰';
        case 'dungeon': return '💀';
        case 'hazard': return '⚠️';
        case 'quest': return '📜';
        case 'shop': return '🪙';
      }
    }
    switch (icon) {
      case 'castle': return '🏰';
      case 'dungeon': return '💀';
      case 'hazard': return '⚠️';
      case 'quest': return '📜';
      case 'shop': return '🪙';
      case 'anchor': return '⚓';
      default: return '📍';
    }
  }

  function coordinatesToSvgPath(geom: any): string {
    if (!geom || !geom.coordinates) return '';
    const type = geom.type;
    if (type === 'LineString') {
      return `M ${geom.coordinates.map((pt: any) => `${pt[0]},${pt[1]}`).join(' L ')}`;
    }
    if (type === 'MultiLineString') {
      return geom.coordinates
        .map((line: any[]) => `M ${line.map((pt: any) => `${pt[0]},${pt[1]}`).join(' L ')}`)
        .join(' ');
    }
    if (type === 'Polygon') {
      return geom.coordinates
        .map((ring: any[]) => `M ${ring.map((pt: any) => `${pt[0]},${pt[1]}`).join(' L ')} Z`)
        .join(' ');
    }
    if (type === 'MultiPolygon') {
      return geom.coordinates
        .map((poly: any[][]) =>
          poly.map((ring: any[]) => `M ${ring.map((pt: any) => `${pt[0]},${pt[1]}`).join(' L ')} Z`).join(' ')
        )
        .join(' ');
    }
    return '';
  }

  function getRouteStyle(props: any): { stroke: string; strokeWidth: number; strokeDasharray?: string } {
    const type = (props?.type || '').toLowerCase();
    const isRiver = type === 'river' || props?.river !== undefined;
    const isRoad = type === 'road' || type === 'trail' || type === 'route';
    const isSea = type === 'sea' || type === 'lane' || type === 'ocean';

    if (isRiver) {
      return { stroke: 'rgba(56, 189, 248, 0.75)', strokeWidth: 2.5 };
    }
    if (isSea) {
      return { stroke: 'rgba(14, 165, 233, 0.5)', strokeWidth: 1.5, strokeDasharray: '6 4' };
    }
    if (isRoad) {
      return { stroke: 'rgba(245, 158, 11, 0.8)', strokeWidth: 2, strokeDasharray: '4 3' };
    }
    return { stroke: 'rgba(251, 191, 36, 0.6)', strokeWidth: 1.8 };
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  class="relative w-full h-full bg-slate-950 text-slate-100 overflow-hidden select-none"
  role="region"
  aria-label="World Atlas Map Viewer"
  onmousedown={handleMouseDown}
  onmousemove={handleMouseMove}
  onmouseup={handleMouseUp}
  onmouseleave={handleMouseUp}
  onwheel={handleWheel}
>
  <!-- Background Pattern -->
  <div class="absolute inset-0 opacity-15 pointer-events-none bg-[radial-gradient(#334155_1px,transparent_1px)] [background-size:24px_24px]"></div>

  <!-- DM Controls Overlay Header -->
  {#if isDm}
    <div class="absolute top-3 left-4 z-20 flex items-center gap-2 bg-slate-900/90 backdrop-blur-md border border-slate-800 p-2 rounded-xl shadow-xl text-xs">
      <span class="font-bold text-amber-400 uppercase text-[10px] tracking-wider">Atlas:</span>
      {#if allAtlases.length > 0}
        <select
          value={currentAtlas?.id || ''}
          onchange={(e) => selectAtlas((e.target as HTMLSelectElement).value)}
          class="bg-slate-950 border border-slate-800 rounded px-2 py-1 text-slate-200 focus:outline-none focus:border-indigo-500 font-semibold text-xs"
        >
          {#each allAtlases as atlas}
            <option value={atlas.id}>{atlas.name}</option>
          {/each}
        </select>
      {:else}
        <span class="text-slate-500 italic">No Atlas Maps Loaded</span>
      {/if}

      <!-- Upload Azgaar / Vector Map Button -->
      <label class="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-500 text-white rounded font-bold cursor-pointer transition-colors flex items-center gap-1">
        <span>📥</span>
        <span>{isUploading ? 'Importing…' : 'Import Map (.map, .geojson)'}</span>
        <input type="file" accept=".map,.geojson,.json" onchange={handleFileUpload} class="hidden" disabled={isUploading} />
      </label>

      <!-- Overland Ruler Button -->
      <button
        type="button"
        onclick={() => rulerActive = !rulerActive}
        class="px-2.5 py-1 rounded font-bold transition-colors flex items-center gap-1 {rulerActive
          ? 'bg-amber-500 text-slate-950 font-black'
          : 'bg-slate-800 hover:bg-slate-750 text-slate-300'}"
        title="Toggle Overland Travel Distance Ruler"
      >
        <span>📏</span>
        <span>{rulerActive ? 'Measuring…' : 'Ruler'}</span>
      </button>

      <!-- Category Filter Toggles -->
      <div class="flex items-center gap-1 border-l border-slate-700/60 pl-2">
        <button
          type="button"
          onclick={() => enabledCategories.settlement = !enabledCategories.settlement}
          class="px-2 py-0.5 rounded text-[11px] font-bold transition-all {enabledCategories.settlement ? 'bg-amber-600/30 text-amber-300 border border-amber-500/50' : 'bg-slate-800 text-slate-500 line-through'}"
          title="Toggle Settlements"
        >
          🏰 Settlements
        </button>
        <button
          type="button"
          onclick={() => enabledCategories.dungeon = !enabledCategories.dungeon}
          class="px-2 py-0.5 rounded text-[11px] font-bold transition-all {enabledCategories.dungeon ? 'bg-rose-600/30 text-rose-300 border border-rose-500/50' : 'bg-slate-800 text-slate-500 line-through'}"
          title="Toggle Dungeons"
        >
          💀 Dungeons
        </button>
        <button
          type="button"
          onclick={() => enabledCategories.hazard = !enabledCategories.hazard}
          class="px-2 py-0.5 rounded text-[11px] font-bold transition-all {enabledCategories.hazard ? 'bg-yellow-600/30 text-yellow-300 border border-yellow-500/50' : 'bg-slate-800 text-slate-500 line-through'}"
          title="Toggle Hazards"
        >
          ⚠️ Hazards
        </button>
        <button
          type="button"
          onclick={() => enabledCategories.quest = !enabledCategories.quest}
          class="px-2 py-0.5 rounded text-[11px] font-bold transition-all {enabledCategories.quest ? 'bg-indigo-600/30 text-indigo-300 border border-indigo-500/50' : 'bg-slate-800 text-slate-500 line-through'}"
          title="Toggle Quests"
        >
          📜 Quests
        </button>
        <button
          type="button"
          onclick={() => enabledCategories.shop = !enabledCategories.shop}
          class="px-2 py-0.5 rounded text-[11px] font-bold transition-all {enabledCategories.shop ? 'bg-emerald-600/30 text-emerald-300 border border-emerald-500/50' : 'bg-slate-800 text-slate-500 line-through'}"
          title="Toggle Shops"
        >
          🪙 Shops
        </button>

        <!-- Vector Overlay Toggles (Borders & Routes) -->
        <button
          type="button"
          onclick={() => showBorders = !showBorders}
          class="px-2 py-0.5 rounded text-[11px] font-bold transition-all {showBorders ? 'bg-indigo-600/40 text-indigo-300 border border-indigo-400/60' : 'bg-slate-800 text-slate-500 line-through'}"
          title="Toggle Political & Provincial Borders"
        >
          🌐 Borders
        </button>
        <button
          type="button"
          onclick={() => showRoutes = !showRoutes}
          class="px-2 py-0.5 rounded text-[11px] font-bold transition-all {showRoutes ? 'bg-sky-600/40 text-sky-300 border border-sky-400/60' : 'bg-slate-800 text-slate-500 line-through'}"
          title="Toggle Rivers, Roads & Sea Lanes"
        >
          🌊 Routes
        </button>
      </div>

      <button
        type="button"
        onclick={resetView}
        class="px-2 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded font-semibold transition-colors"
        title="Reset Pan and Zoom"
      >
        🎯 Reset View
      </button>
    </div>
    {#if importError}
      <div class="absolute top-16 left-4 z-30 bg-rose-950/95 border border-rose-600/70 rounded-xl px-3.5 py-2 text-xs text-rose-200 shadow-xl flex items-center gap-2.5" role="alert">
        <span>⚠️ {importError}</span>
        <button type="button" onclick={() => importError = null} class="text-rose-300 hover:text-white font-bold">✕</button>
      </div>
    {/if}
  {/if}

  <!-- Transformable Map Surface -->
  <div
    class="absolute inset-0 origin-center transition-transform duration-75 ease-out"
    style="transform: translate({panX}px, {panY}px) scale({zoom}); cursor: {isDragging ? 'grabbing' : 'grab'};"
  >
    {#if currentAtlas}
      {@const mapW = currentAtlas.width || 4000}
      {@const mapH = currentAtlas.height || 3000}
      {@const viewBoxStr = currentAtlas.bbox
        ? `${currentAtlas.bbox[0]} ${currentAtlas.bbox[1]} ${currentAtlas.bbox[2] - currentAtlas.bbox[0]} ${currentAtlas.bbox[3] - currentAtlas.bbox[1]}`
        : `0 0 ${mapW} ${mapH}`}
      {#if activeSvgUrl}
        <img
          src={activeSvgUrl}
          alt={currentAtlas.name}
          class="absolute inset-0 w-[4000px] h-[3000px] object-contain pointer-events-none"
        />
      {/if}

      <!-- Vector Graphics Layer (Borders, Rivers, Roads, Maritime Lanes) -->
      <svg
        class="absolute inset-0 pointer-events-none"
        style="width: {mapW}px; height: {mapH}px;"
        viewBox={viewBoxStr}
      >
        <!-- Political & Cultural Borders -->
        {#if showBorders && currentAtlas.vectorLayers?.bordersGeoJson?.features}
          {#each currentAtlas.vectorLayers.bordersGeoJson.features as feature}
            {@const pathD = coordinatesToSvgPath(feature.geometry)}
            {#if pathD}
              <path
                d={pathD}
                fill="rgba(99, 102, 241, 0.05)"
                stroke="rgba(165, 180, 252, 0.6)"
                stroke-width="2"
                stroke-dasharray="6 3"
              />
            {/if}
          {/each}
        {/if}

        <!-- Rivers, Roads & Sea Lanes -->
        {#if showRoutes && currentAtlas.vectorLayers?.routesGeoJson?.features}
          {#each currentAtlas.vectorLayers.routesGeoJson.features as feature}
            {@const pathD = coordinatesToSvgPath(feature.geometry)}
            {@const style = getRouteStyle(feature.properties)}
            {#if pathD}
              <path
                d={pathD}
                fill="none"
                stroke={style.stroke}
                stroke-width={style.strokeWidth}
                stroke-dasharray={style.strokeDasharray}
              />
            {/if}
          {/each}
        {/if}
      </svg>

      <!-- POI Burg Pins with Interactive Tooltips -->
      {#each displayPins as pin (pin.id)}
        {@const pinTitle = pin.title || pin.label || 'Point of Interest'}
        {@const isSec = pin.isSecret || pin.is_secret}
        {@const targetMap = pin.target_map_id || pin.linkedTacticalMapId}
        <div
          class="absolute -translate-x-1/2 -translate-y-1/2 transition-transform hover:scale-125 z-10 cursor-pointer"
          style="left: {pin.x}px; top: {pin.y}px;"
          role="button"
          tabindex="0"
          onmouseenter={() => hoveredPin = pin}
          onmouseleave={() => { if (hoveredPin?.id === pin.id) hoveredPin = null; }}
          onclick={(e) => {
            e.stopPropagation();
            selectedPin = pin;
          }}
          ondblclick={(e) => {
            e.stopPropagation();
            if (targetMap) {
              enterEncounterMap(targetMap);
            }
          }}
          oncontextmenu={(e) => {
            if (isDm) {
              e.preventDefault();
              e.stopPropagation();
              openPinEditor(pin);
            }
          }}
          onkeydown={(e) => {
            if (e.key === 'Enter') selectedPin = pin;
          }}
        >
          <div class="flex flex-col items-center group relative">
            <div
              class="w-7 h-7 rounded-full flex items-center justify-center shadow-lg border text-sm transition-all {isSec
                ? 'bg-rose-950 border-rose-500/80 text-rose-200'
                : 'bg-slate-900 border-amber-500/80 text-amber-200 group-hover:border-amber-400'}"
            >
              <span>{getPinEmoji(pin.icon, pin.category)}</span>
            </div>
            <span class="mt-0.5 px-1.5 py-0.5 rounded bg-slate-950/90 border border-slate-800 text-[10px] font-bold text-slate-200 whitespace-nowrap shadow flex items-center gap-1">
              <span>{pinTitle}</span>
              {#if targetMap}
                <span class="text-[9px] text-amber-400" title="Linked Battlemat (Double-click to open)">⚔️</span>
              {/if}
              {#if isDm && isSec}
                <span class="text-[9px] text-rose-400 font-normal">[Secret]</span>
              {/if}
            </span>

            <!-- Hover Tooltip (Burg Name, Population, Province) -->
            {#if hoveredPin?.id === pin.id && (pin.population !== undefined || pin.province || pin.description)}
              <div class="absolute bottom-full mb-1 left-1/2 -translate-x-1/2 w-48 p-2 rounded-xl bg-slate-950/95 border border-amber-500/50 shadow-2xl backdrop-blur-md pointer-events-none z-30 text-left text-xs animate-in fade-in zoom-in-95 duration-100">
                <div class="font-bold text-amber-300 text-xs truncate">{pinTitle}</div>
                {#if pin.province}
                  <div class="text-[10px] text-indigo-300 font-medium truncate">Province: {pin.province}</div>
                {/if}
                {#if pin.population !== undefined}
                  <div class="text-[10px] text-emerald-400 font-mono">Population: {Number(pin.population).toLocaleString()}</div>
                {/if}
                {#if pin.description}
                  <div class="text-[10px] text-slate-400 mt-0.5 line-clamp-2">{pin.description}</div>
                {/if}
              </div>
            {/if}
          </div>
        </div>
      {/each}

      <!-- Multi-Point Overland Ruler -->
      {#if rulerActive}
        <AtlasRuler
          scale={currentAtlas.scale}
          bind:waypoints={rulerWaypoints}
          currentMouse={rulerMouse}
          bind:isMeasuring={rulerActive}
          onClear={() => { rulerWaypoints = []; rulerActive = false; }}
        />
      {/if}
    {:else}
      <div class="w-full h-full flex flex-col items-center justify-center text-slate-500">
        <span class="text-4xl mb-2">🗺️</span>
        <span class="text-sm font-semibold">No Overland World Atlas Loaded</span>
        {#if isDm}
          <span class="text-xs text-slate-600 mt-1">Import an Azgaar GeoJSON sourcebook to display map features.</span>
        {/if}
      </div>
    {/if}
  </div>

  <!-- Selected Pin POI Drawer / Popover -->
  {#if selectedPin}
    <div
      class="absolute bottom-5 right-5 w-80 bg-slate-900/95 backdrop-blur-md border border-amber-500/50 rounded-2xl shadow-2xl p-4 z-30 space-y-2 animate-in fade-in"
    >
      <div class="flex items-start justify-between">
        <div class="flex items-center gap-2">
          <span class="text-xl">{getPinEmoji(selectedPin.icon)}</span>
          <div>
            <h4 class="font-bold text-sm text-amber-300 leading-tight">{selectedPin.label}</h4>
            {#if isDm && selectedPin.isSecret}
              <span class="text-[9px] uppercase font-bold text-rose-400">Secret POI (DM Only)</span>
            {/if}
          </div>
        </div>
        <button
          type="button"
          onclick={() => selectedPin = null}
          class="text-slate-400 hover:text-slate-200 text-sm font-bold"
        >
          ✕
        </button>
      </div>

      {#if selectedPin.description}
        <p class="text-xs text-slate-300 leading-relaxed bg-slate-950/60 p-2.5 rounded-xl border border-slate-800">
          {selectedPin.description}
        </p>
      {/if}

      {#if selectedPin.linkedTacticalMapId}
        <div class="pt-2 border-t border-slate-800 space-y-1.5">
          <button
            type="button"
            onclick={() => enterEncounterMap(selectedPin!.linkedTacticalMapId!)}
            class="w-full py-1.5 px-3 bg-gradient-to-r from-amber-600 to-amber-500 hover:from-amber-500 hover:to-amber-400 active:scale-95 text-slate-950 font-black text-xs rounded-xl shadow-md flex items-center justify-center gap-1.5 transition-all"
          >
            <span>⚔️</span>
            <span>Enter Encounter Map</span>
          </button>
        </div>
      {/if}

      {#if isDm}
        <div class="pt-1">
          <button
            type="button"
            onclick={() => openPinEditor(selectedPin!)}
            class="w-full py-1 text-center text-[10px] font-bold text-slate-400 hover:text-slate-200 rounded hover:bg-slate-800 transition-colors"
          >
            ⚙ Edit POI Details
          </button>
        </div>
      {/if}
    </div>
  {/if}

  <!-- DM POI Pin Editor Modal -->
  {#if isEditingPin && editingPin}
    <div
      class="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in"
      onclick={() => isEditingPin = false}
      role="presentation"
    >
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <div
        class="w-full max-w-md bg-slate-900 border border-slate-700/80 rounded-2xl shadow-2xl p-5 space-y-4"
        onclick={(e) => e.stopPropagation()}
        role="dialog"
        tabindex="-1"
        aria-label="Edit Map POI Pin"
      >
        <div class="flex items-center justify-between border-b border-slate-800 pb-2">
          <h3 class="text-sm font-black text-slate-100 uppercase tracking-wider">Edit Map POI Pin</h3>
          <button
            type="button"
            onclick={() => isEditingPin = false}
            class="text-slate-400 hover:text-slate-200"
          >
            ✕
          </button>
        </div>

        <div class="space-y-3 text-xs">
          <div>
            <label for="atlas-pin-label" class="text-[10px] font-bold uppercase text-slate-400 block mb-1">Pin Title</label>
            <input
              id="atlas-pin-label"
              type="text"
              bind:value={editingPin.title}
              placeholder="e.g. Iron Citadel..."
              class="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-1.5 text-slate-200 focus:outline-none focus:border-amber-500"
            />
          </div>

          <div>
            <label for="atlas-pin-category" class="text-[10px] font-bold uppercase text-slate-400 block mb-1">Pin Category</label>
            <select
              id="atlas-pin-category"
              bind:value={editingPin.category}
              class="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-1.5 text-slate-200 focus:outline-none focus:border-amber-500"
            >
              <option value="settlement">🏰 Settlements</option>
              <option value="dungeon">💀 Dungeons</option>
              <option value="hazard">⚠️ Hazards</option>
              <option value="quest">📜 Quests</option>
              <option value="shop">🪙 Shops</option>
            </select>
          </div>

          <div>
            <label for="atlas-pin-desc" class="text-[10px] font-bold uppercase text-slate-400 block mb-1">Description / Lore</label>
            <textarea
              id="atlas-pin-desc"
              bind:value={editingPin.description}
              rows="3"
              class="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-slate-200 focus:outline-none focus:border-amber-500"
            ></textarea>
          </div>

          <div>
            <label for="atlas-pin-battlemap" class="text-[10px] font-bold uppercase text-slate-400 block mb-1">Target Battlemat (Direct Tactical Open)</label>
            <select
              id="atlas-pin-battlemap"
              bind:value={editingPin.target_map_id}
              class="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-1.5 text-slate-200 focus:outline-none focus:border-amber-500"
            >
              <option value="">-- No Linked Battlemat --</option>
              {#each tacticalMapsList as tMap}
                <option value={tMap.id}>{tMap.name}</option>
              {/each}
            </select>
          </div>

          <div>
            <label for="atlas-pin-lore" class="text-[10px] font-bold uppercase text-slate-400 block mb-1">Target Lore Document ID (Optional)</label>
            <input
              id="atlas-pin-lore"
              type="text"
              bind:value={editingPin.target_lore_id}
              placeholder="e.g. doc-iron-citadel"
              class="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-1.5 text-slate-200 focus:outline-none focus:border-amber-500"
            />
          </div>

          <div class="flex items-center gap-2 pt-1">
            <input
              type="checkbox"
              id="pin-secret-checkbox"
              bind:checked={editingPin.isSecret}
              class="rounded bg-slate-950 border-slate-800 text-amber-500 focus:ring-amber-500"
            />
            <label for="pin-secret-checkbox" class="text-xs text-slate-300 font-semibold cursor-pointer">
              Secret Marker (Filter Out from Player Projector &amp; Companion Portal)
            </label>
          </div>
        </div>

        <div class="flex items-center justify-end gap-2 border-t border-slate-800 pt-3">
          <button
            type="button"
            onclick={() => isEditingPin = false}
            class="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-750 text-slate-300 text-xs font-bold transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onclick={saveEditedPin}
            class="px-4 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black transition-colors shadow"
          >
            Save Changes
          </button>
        </div>
      </div>
    </div>
  {/if}

  <!-- Scale Indicator Bottom-Right -->
  {#if currentAtlas}
    <div class="absolute bottom-3 right-4 z-10 pointer-events-none bg-slate-950/80 border border-slate-800 px-3 py-1 rounded-xl text-[10px] font-mono text-slate-400">
      <span>100 px = {Math.round(100 * currentAtlas.scale.unitsPerPixel)} {currentAtlas.scale.unitName}</span>
      <span class="ml-2 text-slate-600">|</span>
      <span class="ml-2">Zoom: {Math.round(zoom * 100)}%</span>
    </div>
  {/if}
</div>
