<script lang="ts">
  // PluginSettingsTab.svelte — Addon Manager & Preset Switcher
  import { pluginHost } from '../../services/pluginHost.svelte';

  let searchQuery = $state('');
  let pendingId = $state<string | null>(null);

  const filteredAddons = $derived.by(() => {
    const q = searchQuery.toLowerCase().trim();
    if (!q) return pluginHost.allAddons;
    return pluginHost.allAddons.filter(
      (a) =>
        a.name.toLowerCase().includes(q) ||
        a.id.toLowerCase().includes(q) ||
        a.description.toLowerCase().includes(q) ||
        (a.category && a.category.toLowerCase().includes(q))
    );
  });

  async function handleToggle(id: string) {
    if (pendingId === id || pluginHost.isPending(id)) return;
    pendingId = id;
    try {
      await pluginHost.toggle(id);
    } finally {
      pendingId = null;
    }
  }
</script>

<div class="space-y-4">
  <!-- Header & Preset Controls -->
  <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-900/60 p-4 rounded-xl border border-slate-800">
    <div>
      <h3 class="text-sm font-bold text-slate-100 flex items-center gap-2">
        <span>🧩 Addon Manager</span>
        <span class="text-[11px] font-mono px-2 py-0.5 rounded-full bg-indigo-950 text-indigo-300 border border-indigo-800/50">
          {pluginHost.activePluginCount} / {pluginHost.allAddons.length} Active
        </span>
      </h3>
      <p class="text-xs text-slate-400 mt-1">
        Enable or disable modular VTT addons. Changes persist locally in <code class="text-slate-300">vtt_enabled_plugins</code>.
      </p>
    </div>

    <div class="flex items-center gap-1.5 flex-wrap">
      <button
        type="button"
        onclick={() => pluginHost.setPreset('barebones')}
        class="px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors {pluginHost.isBarebonesMode
          ? 'bg-amber-950/80 text-amber-300 border-amber-600'
          : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'}"
      >
        Barebones Core
      </button>
      <button
        type="button"
        onclick={() => pluginHost.setPreset('full')}
        class="px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors {!pluginHost.isBarebonesMode
          ? 'bg-indigo-950/80 text-indigo-300 border-indigo-600'
          : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'}"
      >
        Full Suite
      </button>
      <button
        type="button"
        onclick={() => pluginHost.disableAll()}
        disabled={pluginHost.activePluginCount === 0}
        class="px-2.5 py-1.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-slate-300 text-xs font-semibold rounded-lg border border-slate-700 transition-colors"
      >
        Disable All
      </button>
    </div>
  </div>

  <!-- Search Input -->
  <div class="relative">
    <input
      type="text"
      bind:value={searchQuery}
      placeholder="Filter addons by name, id, or category…"
      class="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
    />
    {#if searchQuery}
      <button
        type="button"
        onclick={() => (searchQuery = '')}
        class="absolute right-2.5 top-1.5 text-slate-500 hover:text-slate-300 text-xs"
        aria-label="Clear addon search"
      >
        ✕
      </button>
    {/if}
  </div>

  <!-- Addon List -->
  {#if filteredAddons.length === 0}
    <div class="text-center py-10 px-4 rounded-xl border border-dashed border-slate-800 bg-slate-950/40 text-xs text-slate-400">
      No registered addons match "{searchQuery}".
    </div>
  {:else}
    <div class="space-y-2 max-h-[420px] overflow-y-auto pr-1">
      {#each filteredAddons as addon (addon.id)}
        <div
          class="p-3 rounded-xl border flex items-center justify-between gap-3 transition-colors {addon.enabled
            ? 'bg-indigo-950/25 border-indigo-700/60'
            : 'bg-slate-900/50 border-slate-800'}"
        >
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="text-xs font-bold text-slate-100">{addon.name}</span>
              <span class="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 font-mono">
                v{addon.version}
              </span>
              {#if addon.category}
                <span class="text-[10px] px-1.5 py-0.5 rounded bg-slate-950 text-indigo-300 border border-slate-800 uppercase">
                  {addon.category}
                </span>
              {/if}
              {#if addon.slotCount > 0}
                <span class="text-[10px] text-slate-500 font-mono">
                  {addon.slotCount} slot{addon.slotCount === 1 ? '' : 's'}
                </span>
              {/if}
            </div>
            <p class="text-[11px] text-slate-400 mt-0.5 truncate" title={addon.description}>
              {addon.description || addon.id}
            </p>
            {#if addon.error}
              <p class="text-[10px] text-rose-400 mt-0.5 truncate" title={addon.error}>
                ⚠ Auto-disabled: {addon.error}
              </p>
            {/if}
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={addon.enabled}
            aria-label={addon.enabled ? `Disable ${addon.name}` : `Enable ${addon.name}`}
            disabled={pendingId === addon.id || pluginHost.isPending(addon.id)}
            onclick={() => handleToggle(addon.id)}
            class="relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-50 {addon.enabled
              ? 'bg-emerald-600 border-emerald-500'
              : 'bg-slate-800 border-slate-700'}"
          >
            <span
              class="inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform {addon.enabled
                ? 'translate-x-4'
                : 'translate-x-0.5'}"
            ></span>
          </button>
        </div>
      {/each}
    </div>
  {/if}
</div>
