<!-- src/lib/components/setup/Step2Scaffolding.svelte -->
<!-- Campaign Directory Verification & Auto-Scaffolding – Step 2 of Setup Wizard -->

<script lang="ts">
  import { onMount } from "svelte";
  import { campaignDirectoryStore } from "$lib/stores/campaignDirectoryStore.svelte";
  import {
    REQUIRED_CAMPAIGN_SUBDIRS,
    loadPersistedScaffold,
    seedSrdBaselineIfRequested,
    verifyAndScaffoldCampaignPath,
    type DirectoryHandleLike,
    type ScaffoldReport,
    type SubdirStatus,
    type SrdSeedSummary,
  } from "$lib/services/campaignScaffolding";

  // ── Props ────────────────────────────────────────────────────────────────
  let {
    selectedDirectory = $bindable(),
    onDirectoryConfirmed,
  }: {
    selectedDirectory?: string | null;
    onDirectoryConfirmed?: (path: string) => void;
  } = $props();

  // ── State ────────────────────────────────────────────────────────────────
  let isSelectingFolder = $state(false);
  let isVerifying = $state(false);
  let report = $state<ScaffoldReport | null>(null);
  let srdSummary = $state<SrdSeedSummary | null>(null);
  let verifyError = $state<string | null>(null);
  let manualPath = $state("");
  let seedSrd = $state(true); // SRD 5.1 baseline seeding toggle
  let selectedHandle = $state<DirectoryHandleLike | null>(null);

  onMount(() => {
    const persisted = loadPersistedScaffold();
    seedSrd = persisted.seedSrd;
    if (persisted.report) {
      report = persisted.report;
    }
    if (persisted.rootPath && !manualPath) {
      manualPath = persisted.rootPath;
      if (!selectedDirectory) {
        selectedDirectory = persisted.rootPath;
      }
    }
  });

  $effect(() => {
    if (selectedDirectory && !manualPath) manualPath = selectedDirectory;
  });

  // ── Core logic ───────────────────────────────────────────────────────────
  async function runVerify(
    path: string | undefined | null,
    dirHandle?: DirectoryHandleLike | null
  ): Promise<boolean> {
    const cleanPath = path?.trim() ?? "";
    isVerifying = true;
    verifyError = null;
    srdSummary = null;

    try {
      const handleToUse =
        dirHandle ??
        (selectedHandle && cleanPath === selectedHandle.name
          ? selectedHandle
          : null);
      const res = await verifyAndScaffoldCampaignPath(cleanPath, {
        seedSrd,
        dirHandle: handleToUse,
      });
      report = res.report;
      srdSummary = res.srd;
      manualPath = res.report.root_path;
      selectedDirectory = res.report.root_path;
      onDirectoryConfirmed?.(res.report.root_path);
      return true;
    } catch (err: any) {
      report = null;
      verifyError = err?.message ?? "Failed to verify campaign directory";
      return false;
    } finally {
      isVerifying = false;
    }
  }

  export async function confirmAndProceed(): Promise<boolean> {
    const cleanPath = manualPath.trim();
    if (verifyError && cleanPath) {
      return await runVerify(cleanPath);
    }
    if (cleanPath && (!report || report.root_path !== cleanPath)) {
      return await runVerify(cleanPath);
    }
    if (seedSrd && (!srdSummary || !report)) {
      try {
        srdSummary = await seedSrdBaselineIfRequested(true);
      } catch (err: any) {
        verifyError = err?.message ?? "Failed to seed 5e SRD 5.1 baseline";
        return false;
      }
    } else if (!seedSrd) {
      await seedSrdBaselineIfRequested(false);
    }
    return true;
  }

  async function handleBrowse(): Promise<void> {
    isSelectingFolder = true;
    verifyError = null;
    try {
      let resolvedPath: string | null = null;
      let resolvedHandle: DirectoryHandleLike | null = null;
      const win = typeof window !== 'undefined' ? (window as any) : {};

      // 1. Try Tauri v2 plugin-dialog
      let dialog = win.__TAURI__?.dialog ?? win.__TAURI_PLUGIN_DIALOG__;
      if (!dialog) {
        try {
          const mod = '@tauri-apps/plugin-dialog';
          dialog = await import(/* @vite-ignore */ mod);
        } catch {
          // Not running inside Tauri shell
        }
      }

      if (dialog && typeof dialog.open === 'function') {
        const selected = await dialog.open({
          directory: true,
          multiple: false,
          title: 'Select Campaign Directory',
        });
        if (selected) {
          resolvedPath = Array.isArray(selected) ? selected[0] : selected;
        }
      }

      // 2. Try Tauri IPC command open_directory_dialog
      if (!resolvedPath && win.__TAURI__?.core?.invoke) {
        try {
          const ipcPath = await win.__TAURI__.core.invoke('open_directory_dialog');
          if (ipcPath && typeof ipcPath === 'string' && ipcPath.trim()) {
            resolvedPath = ipcPath.trim();
          }
        } catch (ipcErr) {
          console.warn('[FolderPicker] IPC open_directory_dialog failed:', ipcErr);
        }
      }

      // 3. Try desktop backend picker (only resolves when Axum backend is online)
      if (!resolvedPath) {
        const info: any = await campaignDirectoryStore.selectDirectory();
        if (info) {
          resolvedPath =
            typeof info === 'string'
              ? info
              : (info.root_path ?? info.path ?? info.directoryPath);
        }
      }

      // 4. Browser File System Access API fallback (Chromium/Edge)
      if (!resolvedPath && typeof win.showDirectoryPicker === 'function') {
        try {
          const dirHandle = (await win.showDirectoryPicker({
            mode: 'readwrite',
          })) as DirectoryHandleLike;
          if (dirHandle?.name) {
            resolvedHandle = dirHandle;
            resolvedPath = dirHandle.name;
            selectedHandle = dirHandle;
          }
        } catch (pickerErr: any) {
          if (pickerErr?.name === 'AbortError') {
            return;
          }
          throw pickerErr;
        }
      }

      if (resolvedPath && typeof resolvedPath === 'string' && resolvedPath.trim()) {
        const clean = resolvedPath.trim();
        manualPath = clean;
        selectedDirectory = clean;
        await runVerify(clean, resolvedHandle);
      } else if (campaignDirectoryStore.errorMessage) {
        verifyError = campaignDirectoryStore.errorMessage;
      } else {
        verifyError =
          'Folder picker unavailable in this browser without the desktop backend. Enter or paste a campaign directory path above and click Verify & Scaffold.';
      }
    } catch (err: any) {
      console.error('[FolderPicker]', err);
      verifyError = err?.message ?? 'Failed to open folder picker';
    } finally {
      isSelectingFolder = false;
    }
  }

  // ── Display helpers ──────────────────────────────────────────────────────
  function subdirIcon(s: SubdirStatus): string {
    if (s.existed) return "✓";
    if (s.created) return "+";
    return "✕";
  }

  function subdirColor(s: SubdirStatus): string {
    if (s.existed) return "text-emerald-400";
    if (s.created) return "text-sky-400";
    return "text-rose-400";
  }

  let displaySubdirs = $derived<SubdirStatus[]>(
    report
      ? report.subdirs
      : REQUIRED_CAMPAIGN_SUBDIRS.map((p) => ({
          path: p,
          existed: false,
          created: false,
        })),
  );
</script>

<div class="space-y-3">
  <h3 class="font-bold text-sm text-slate-200">
    Campaign Directory &amp; Auto-Scaffolding
  </h3>
  <p class="text-[11px] text-slate-400">
    Select or create a root folder on disk. Graywood VTT verifies all required
    subdirectories, creates any missing ones, and triages loose files by type.
  </p>

  <div class="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
    <!-- Path row -->
    <div class="flex items-center justify-between gap-3">
      <div class="truncate flex-1">
        <span class="text-[10px] uppercase font-bold text-slate-400 block mb-1"
          >Active Campaign Root Folder</span
        >
        <input
          id="step2-manual-path"
          type="text"
          bind:value={manualPath}
          placeholder="Paste a path or click Browse…"
          class="w-full text-xs font-mono text-indigo-200 bg-slate-900 border border-slate-700/60 rounded px-2.5 py-1.5 focus:outline-none focus:border-indigo-500"
          onkeydown={(e) => {
            if (e.key === "Enter") runVerify(manualPath);
          }}
        />
      </div>
      <button
        type="button"
        onclick={handleBrowse}
        disabled={isSelectingFolder || isVerifying}
        id="step2-browse-btn"
        class="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-bold rounded-lg transition-colors flex items-center gap-1.5 self-end shrink-0 shadow"
      >
        <span>{isSelectingFolder ? "⏳" : "📁"}</span>
        <span>{isSelectingFolder ? "Selecting…" : "Browse…"}</span>
      </button>
    </div>

    <!-- SRD 5.1 Seeding Option -->
    <div
      class="flex items-start gap-2.5 p-3 rounded-lg bg-slate-900 border border-slate-800"
    >
      <input
        type="checkbox"
        id="seed-srd-checkbox"
        bind:checked={seedSrd}
        class="mt-0.5 rounded bg-slate-950 border-slate-700 text-indigo-600 focus:ring-indigo-500 w-4 h-4 cursor-pointer"
      />
      <label
        for="seed-srd-checkbox"
        class="text-xs text-slate-300 cursor-pointer select-none"
      >
        <span class="font-medium text-slate-200 block"
          >Seed 5e SRD 5.1 Core Rules Baseline</span
        >
        <span class="text-[10px] text-slate-400 block"
          >Populates 300+ SRD Spells, Subclasses, Monsters, and Facilities into
          the campaign database during setup.</span
        >
      </label>
    </div>

    <!-- Manual apply button (shown before first verify or when edited) -->
    {#if manualPath.trim() && (!report || report.root_path !== manualPath.trim()) && !isVerifying}
      <button
        type="button"
        onclick={() => runVerify(manualPath)}
        id="step2-apply-path-btn"
        class="w-full py-1.5 text-xs font-bold bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg text-slate-300 transition-colors"
      >
        ↵ Verify &amp; Scaffold this path
      </button>
    {/if}

    <!-- Spinner -->
    {#if isVerifying}
      <div class="flex items-center gap-2 text-xs text-slate-400">
        <span class="animate-spin inline-block">⏳</span>
        <span>Verifying filesystem structure &amp; seeding compendium…</span>
      </div>
    {/if}

    <!-- Error -->
    {#if verifyError}
      <div
        class="p-2.5 rounded-lg bg-rose-950/60 border border-rose-800/60 text-rose-300 text-[11px] flex items-center gap-2"
      >
        <span>⚠️</span><span>{verifyError}</span>
      </div>
    {/if}

    <!-- Subdirectory status grid -->
    <div>
      <span class="text-[10px] uppercase font-bold text-slate-400 block mb-1.5">
        {report
          ? "Filesystem Verification Result"
          : "Required Campaign Subdirectories"}
      </span>
      <div class="grid grid-cols-2 gap-1.5 font-mono text-[10px]">
        {#each displaySubdirs as sub (sub.path)}
          <div
            class="flex items-center gap-1.5 px-2 py-1 bg-slate-900/80 rounded border
            {report
              ? sub.existed || sub.created
                ? 'border-slate-700'
                : 'border-rose-800/50'
              : 'border-slate-800'} text-slate-300 transition-colors"
          >
            <span
              class="font-bold shrink-0 {report
                ? subdirColor(sub)
                : 'text-slate-600'}"
            >
              {report ? subdirIcon(sub) : "○"}
            </span>
            <span class="truncate">{sub.path}/</span>
            {#if report && sub.created}
              <span class="ml-auto text-sky-500/80 text-[9px] shrink-0"
                >new</span
              >
            {/if}
          </div>
        {/each}
      </div>
    </div>

    <!-- Triage summary -->
    {#if report && report.triaged.length > 0}
      <div class="pt-1 border-t border-slate-800">
        <span
          class="text-[10px] uppercase font-bold text-slate-400 block mb-1.5"
        >
          Loose Files Triaged ({report.triaged.length})
        </span>
        <div class="space-y-0.5 max-h-24 overflow-y-auto pr-1">
          {#each report.triaged as f (f.filename)}
            <div
              class="flex items-center gap-1.5 font-mono text-[10px] text-slate-300"
            >
              <span class="text-sky-400 shrink-0">→</span>
              <span class="truncate flex-1">{f.filename}</span>
              <span class="text-slate-500 shrink-0">{f.destination}/</span>
            </div>
          {/each}
        </div>
      </div>
    {/if}

    <!-- Triage errors -->
    {#if report && report.triage_errors.length > 0}
      <div class="text-[10px] text-amber-400 font-mono space-y-0.5">
        {#each report.triage_errors as err}<div>⚠ {err}</div>{/each}
      </div>
    {/if}

    <!-- Success banner -->
    {#if report && !verifyError}
      <div
        data-testid="step2-scaffold-success"
        class="p-2.5 rounded-lg bg-emerald-950/40 border border-emerald-700/40 text-emerald-300 text-[11px] space-y-1"
      >
        <div class="flex items-center justify-between gap-2">
          <span class="flex items-center gap-2">
            <span>✓</span>
            <span>All 7 directories verified &amp; campaign ready.</span>
          </span>
          <span class="px-1.5 py-0.5 rounded bg-emerald-900/60 border border-emerald-700/50 text-[9px] font-mono uppercase">
            {report.mode === 'backend'
              ? 'Desktop Disk'
              : report.mode === 'fs_access'
                ? 'Browser Folder'
                : 'Browser-Local'}
          </span>
        </div>
        {#if srdSummary}
          <div class="text-[10px] text-emerald-200/90 font-mono">
            SRD 5.1 Baseline: {srdSummary.monstersCount} monsters, {srdSummary.spellsCount} spells, {srdSummary.itemsCount} items ready.
          </div>
        {/if}
      </div>
    {/if}
  </div>
</div>
