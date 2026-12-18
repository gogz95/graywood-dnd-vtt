<!-- frontend/src/lib/components/dm/StorageQuotaBanner.svelte -->
<!-- Non-intrusive browser storage persistence & quota warning banner -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { evaluateStorageHealth } from '../../services/storageMonitor';
  import { systemBus } from '../../services/systemBus';

  const DISMISS_KEY = 'vtt_storage_banner_dismissed';

  let visible = $state(false);
  let warningText = $state<string>('');

  function isDismissed(): boolean {
    if (typeof sessionStorage === 'undefined') return false;
    try {
      return sessionStorage.getItem(DISMISS_KEY) === '1';
    } catch {
      return false;
    }
  }

  function dismiss() {
    visible = false;
    if (typeof sessionStorage !== 'undefined') {
      try {
        sessionStorage.setItem(DISMISS_KEY, '1');
      } catch {
        // ignore storage errors
      }
    }
  }

  function triggerBackup() {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('vtt:open-import-export'));
    }
  }

  onMount(() => {
    const unsub = systemBus.on('STORAGE_QUOTA_WARNING', (payload: any) => {
      if (isDismissed()) return;
      if (payload?.message) {
        warningText = String(payload.message);
        visible = true;
      } else if (typeof payload?.usagePercent === 'number') {
        warningText = `Browser storage is at ${payload.usagePercent.toFixed(0)}% capacity. Export a campaign backup soon.`;
        visible = true;
      }
    });

    if (!isDismissed()) {
      void evaluateStorageHealth({ requestPersist: true }).then((report) => {
        if (report.shouldWarn && report.message && !isDismissed()) {
          warningText = report.message;
          visible = true;
        }
      });
    }

    return unsub;
  });
</script>

{#if visible}
  <div
    role="status"
    aria-live="polite"
    data-testid="storage-quota-banner"
    class="fixed bottom-3 left-16 z-30 max-w-md bg-amber-950/95 border border-amber-700/70 text-amber-100 rounded-xl shadow-xl px-3 py-2 text-xs flex items-center gap-2.5 pointer-events-auto"
  >
    <span class="text-sm shrink-0">💾</span>
    <span class="flex-1 leading-snug text-amber-200">{warningText}</span>
    <button
      type="button"
      onclick={triggerBackup}
      class="shrink-0 px-2 py-1 rounded bg-amber-600 hover:bg-amber-500 text-slate-950 font-bold text-[11px] transition-colors"
    >
      Backup
    </button>
    <button
      type="button"
      onclick={dismiss}
      aria-label="Dismiss storage warning"
      class="shrink-0 px-1.5 py-0.5 rounded text-amber-300 hover:text-white hover:bg-amber-900/60"
    >
      ✕
    </button>
  </div>
{/if}
