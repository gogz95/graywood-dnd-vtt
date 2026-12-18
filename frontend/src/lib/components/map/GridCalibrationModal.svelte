<!-- src/lib/components/map/GridCalibrationModal.svelte -->
<script lang="ts">
  import {
    computeGridCalibration,
    loadGridCalibration,
    saveGridCalibration,
    type GridConfig,
  } from '../../services/gridCalibration';
  import { broadcastBattlematUpdate } from '../../services/battlematSyncBridge';
  import { canvasStore } from '../../../stores/canvasStore.svelte';

  let {
    isOpen = $bindable(false),
    onApply,
  }: {
    isOpen: boolean;
    onApply: (config: GridConfig) => void;
  } = $props();

  const savedCal = loadGridCalibration();
  let p1 = $state({ x: 0, y: 0 });
  let p2 = $state({ x: 180, y: 180 });
  let unitsWide = $state(3);
  let unitsHigh = $state(3);
  let physicalPpi = $state(savedCal?.physicalPpi ?? 96);
  let feetPerSquare = $state(savedCal?.feetPerSquare ?? 5);
  let pickStep = $state<1 | 2>(1);

  const previewWidth = 320;
  const previewHeight = 180;
  const mapWidth = $derived(canvasStore.mapWidth && canvasStore.mapWidth > 0 ? canvasStore.mapWidth : 1000);
  const mapHeight = $derived(canvasStore.mapHeight && canvasStore.mapHeight > 0 ? canvasStore.mapHeight : 600);
  const p1Left = $derived(Math.min(100, Math.max(0, (p1.x / mapWidth) * 100)));
  const p1Top = $derived(Math.min(100, Math.max(0, (p1.y / mapHeight) * 100)));
  const p2Left = $derived(Math.min(100, Math.max(0, (p2.x / mapWidth) * 100)));
  const p2Top = $derived(Math.min(100, Math.max(0, (p2.y / mapHeight) * 100)));

  const derivedConfig = $derived(
    computeGridCalibration({
      p1,
      p2,
      gridUnitsWide: Math.max(1, unitsWide),
      gridUnitsHigh: Math.max(1, unitsHigh),
    })
  );

  function handleSurfaceClick(e: MouseEvent) {
    const el = e.currentTarget as HTMLElement;
    const rect = el.getBoundingClientRect();
    const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const relY = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
    const picked = {
      x: Math.round(relX * mapWidth),
      y: Math.round(relY * mapHeight),
    };
    if (pickStep === 1) {
      p1 = picked;
      pickStep = 2;
    } else {
      p2 = picked;
      pickStep = 1;
    }
  }

  function resetPoints() {
    p1 = { x: 0, y: 0 };
    p2 = { x: 180, y: 180 };
    pickStep = 1;
  }

  function handleSave() {
    const rawConfig = computeGridCalibration({
      p1,
      p2,
      gridUnitsWide: Math.max(1, unitsWide),
      gridUnitsHigh: Math.max(1, unitsHigh),
    });
    const config = saveGridCalibration({
      ...rawConfig,
      physicalPpi,
      feetPerSquare,
    });
    canvasStore.setGridSize(config.pixelsPerSquare);
    broadcastBattlematUpdate({
      type: 'GRID_UPDATE',
      gridSize: config.pixelsPerSquare,
      gridColor: canvasStore.gridColor || '#6366f1',
      offsetX: config.offsetX,
      offsetY: config.offsetY,
      physicalPpi: config.physicalPpi,
      feetPerSquare: config.feetPerSquare,
    });
    onApply(config);
    isOpen = false;
  }

  function handleWindowKeyDown(e: KeyboardEvent) {
    if (!isOpen) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      isOpen = false;
    }
  }
</script>

<svelte:window onkeydown={handleWindowKeyDown} />

{#if isOpen}
  <div
    role="presentation"
    class="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in select-none"
  >
    <div
      role="dialog"
      aria-modal="true"
      aria-label="3-Point Grid Alignment"
      tabindex="-1"
      class="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-2xl space-y-4 text-xs"
    >
      <div class="flex items-center justify-between border-b border-slate-800 pb-2">
        <h3 class="font-bold text-slate-100 uppercase tracking-wider">3-Point Grid Alignment</h3>
        <button
          type="button"
          onclick={() => (isOpen = false)}
          class="text-slate-400 hover:text-white"
          aria-label="Close Calibration Modal"
        >
          ✕
        </button>
      </div>

      <!-- Interactive Point-Picking Calibration Surface -->
      <div class="space-y-1.5">
        <div class="flex items-center justify-between text-[11px]">
          <span class="text-slate-300 font-semibold">
            Click map preview to pick {pickStep === 1 ? 'Point 1 (Top-Left)' : 'Point 2 (Bottom-Right)'}
          </span>
          <button
            type="button"
            onclick={resetPoints}
            class="text-[10px] text-indigo-400 hover:text-indigo-300 font-semibold"
          >
            Reset Points
          </button>
        </div>

        <button
          type="button"
          aria-label="Interactive Grid Calibration Surface"
          onclick={handleSurfaceClick}
          class="relative w-full overflow-hidden rounded-xl border border-slate-700 bg-slate-950 cursor-crosshair block text-left"
          style="height: {previewHeight}px; background-image: linear-gradient(to right, rgba(99,102,241,0.18) 1px, transparent 1px), linear-gradient(to bottom, rgba(99,102,241,0.18) 1px, transparent 1px); background-size: 24px 24px;"
        >
          {#if canvasStore.mapImageUrl}
            <img
              src={canvasStore.mapImageUrl}
              alt="Calibration Map Preview"
              class="absolute inset-0 w-full h-full object-contain opacity-65 pointer-events-none"
            />
          {/if}
          <div
            class="absolute border-2 border-dashed border-amber-400 bg-amber-400/10 pointer-events-none"
            style="left: {Math.min(p1Left, p2Left)}%; top: {Math.min(p1Top, p2Top)}%; width: {Math.abs(p2Left - p1Left)}%; height: {Math.abs(p2Top - p1Top)}%;"
          ></div>
          <span
            class="absolute -translate-x-1/2 -translate-y-1/2 w-3 h-3 rounded-full bg-emerald-400 border border-slate-950 pointer-events-none"
            style="left: {p1Left}%; top: {p1Top}%;"
            title="P1"
          ></span>
          <span
            class="absolute -translate-x-1/2 -translate-y-1/2 w-3 h-3 rounded-full bg-amber-400 border border-slate-950 pointer-events-none"
            style="left: {p2Left}%; top: {p2Top}%;"
            title="P2"
          ></span>
        </button>
      </div>

      <div class="grid grid-cols-4 gap-2">
        <label class="space-y-1 block">
          <span class="text-slate-400 text-[10px] font-semibold block">P1 X</span>
          <input
            type="number"
            aria-label="P1 X"
            bind:value={p1.x}
            class="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 text-slate-100"
          />
        </label>
        <label class="space-y-1 block">
          <span class="text-slate-400 text-[10px] font-semibold block">P1 Y</span>
          <input
            type="number"
            aria-label="P1 Y"
            bind:value={p1.y}
            class="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 text-slate-100"
          />
        </label>
        <label class="space-y-1 block">
          <span class="text-slate-400 text-[10px] font-semibold block">P2 X</span>
          <input
            type="number"
            aria-label="P2 X"
            bind:value={p2.x}
            class="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 text-slate-100"
          />
        </label>
        <label class="space-y-1 block">
          <span class="text-slate-400 text-[10px] font-semibold block">P2 Y</span>
          <input
            type="number"
            aria-label="P2 Y"
            bind:value={p2.y}
            class="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 text-slate-100"
          />
        </label>
      </div>

      <div class="grid grid-cols-2 gap-2">
        <label class="space-y-1 block">
          <span class="text-slate-400 text-[10px] font-semibold block">Grid Squares Wide</span>
          <input
            type="number"
            bind:value={unitsWide}
            min="1"
            class="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 text-slate-100"
          />
        </label>
        <label class="space-y-1 block">
          <span class="text-slate-400 text-[10px] font-semibold block">Grid Squares High</span>
          <input
            type="number"
            bind:value={unitsHigh}
            min="1"
            class="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 text-slate-100"
          />
        </label>
        <label class="space-y-1 block">
          <span class="text-slate-400 text-[10px] font-semibold block">Physical Display PPI (1&quot; Scale)</span>
          <input
            type="number"
            bind:value={physicalPpi}
            min="20"
            max="400"
            class="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 text-slate-100"
          />
        </label>
        <label class="space-y-1 block">
          <span class="text-slate-400 text-[10px] font-semibold block">Feet Per Square</span>
          <input
            type="number"
            bind:value={feetPerSquare}
            min="1"
            max="100"
            class="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 text-slate-100"
          />
        </label>
      </div>

      <div class="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-[11px] font-mono">
        <span class="text-slate-400">Cell Size: <strong class="text-indigo-300" data-testid="calibrated-cell-size">{derivedConfig.pixelsPerSquare}px</strong></span>
        <span class="text-slate-400">Offset: ({derivedConfig.offsetX}, {derivedConfig.offsetY})</span>
      </div>

      <button
        type="button"
        onclick={handleSave}
        class="w-full py-2 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-xl transition-all"
      >
        Apply Grid Snapping
      </button>
    </div>
  </div>
{/if}
