// src/lib/services/ingest/ingestPipelineStore.svelte.ts
// Svelte 5 Rune-based Universal Ingestion Pipeline Store

import { classifyAsset } from './assetClassifier';
import { routeAsset } from './subsystemRouter';
import {
  preClassifyWithWorker,
  terminatePreClassifyWorker,
} from './preClassifyWorkerClient';
import { compendiumDb } from '../../db/compendiumDb';
import { notifyMonstersUpdated } from '../ingestPipeline';
import { apiFetch } from '../../network/backendHealth';
import {
  clearIngestCheckpoint,
  computeFastContentHash,
  getIngestCheckpoint,
  normalizeCheckpointKey,
  saveIngestCheckpoint,
} from './ingestCheckpointStore';
import {
  promoteApprovedStagedEntities,
  validateStagedEntitiesJsonl,
  validateStagedPackManifest,
} from './stagedPackGate';
import type {
  AssetCategory,
  IngestQueueItem,
  IngestScanResult,
  IngestScanEntry,
  LicenseTier,
  StagedPackManifest,
  StagedEntityLine,
  StagedReviewStatus,
} from './ingestTypes';

export interface IngestPdfProgressPayload {
  filename: string;
  status: string;
  count: number;
  total: number;
}

function isTauriEnvironment(): boolean {
  return typeof window !== 'undefined' && ('__TAURI_INTERNALS__' in window || '__TAURI__' in window);
}

class IngestPipelineStore {
  queue = $state<IngestQueueItem[]>([]);
  isScanning = $state(false);
  isProcessing = $state(false);
  isModalOpen = $state(false);
  activeFilter = $state<string>('all');
  errorMessage = $state<string | null>(null);
  lastScanRoot = $state<string | null>(null);
  pdfProgress = $state<IngestPdfProgressPayload | null>(null);
  stagedManifest = $state<StagedPackManifest | null>(null);
  stagedEntities = $state<StagedEntityLine[]>([]);
  reviewFilter = $state<'all' | StagedReviewStatus>('all');
  stagedValidationErrors = $state<string[]>([]);
  lastPromotionSummary = $state<string | null>(null);
  private activeAbortController: AbortController | null = null;
  private itemAbortControllers = new Map<string, AbortController>();
  private itemTimeoutMs = 120_000;

  constructor() {
    if (isTauriEnvironment()) {
      import('@tauri-apps/api/event')
        .then(({ listen }) => {
          listen<IngestPdfProgressPayload>('pdf-ingest-progress', (event) => {
            this.pdfProgress = event.payload;
            if (
              event.payload.status === 'completed' ||
              event.payload.status === 'error' ||
              event.payload.status === 'timeout'
            ) {
              setTimeout(() => {
                if (this.pdfProgress?.filename === event.payload.filename) {
                  this.pdfProgress = null;
                }
              }, 4000);
            }
          });
        })
        .catch((err) => {
          console.warn('[IngestPipeline] Failed to attach pdf-ingest-progress listener:', err);
        });
    }
  }

  openModal() {
    this.isModalOpen = true;
  }

  closeModal() {
    this.isModalOpen = false;
  }

  toggleModal() {
    this.isModalOpen = !this.isModalOpen;
  }

  // Derived Statistics
  totalCount = $derived(this.queue.length);
  queuedCount = $derived(this.queue.filter((i) => i.status === 'queued').length);
  processingCount = $derived(this.queue.filter((i) => i.status === 'processing').length);
  doneCount = $derived(this.queue.filter((i) => i.status === 'done').length);
  needsOcrCount = $derived(this.queue.filter((i) => i.status === 'needs_ocr').length);
  cancelledCount = $derived(this.queue.filter((i) => i.status === 'cancelled').length);
  errorCount = $derived(this.queue.filter((i) => i.status === 'error').length);

  filteredStagedEntities = $derived(
    this.reviewFilter === 'all'
      ? this.stagedEntities
      : this.stagedEntities.filter((e) => (e.reviewStatus ?? 'staged') === this.reviewFilter)
  );

  stagedReviewCounts = $derived.by(() => {
    let staged = 0;
    let approved = 0;
    let rejected = 0;
    for (const e of this.stagedEntities) {
      const s = e.reviewStatus ?? 'staged';
      if (s === 'approved') approved++;
      else if (s === 'rejected') rejected++;
      else staged++;
    }
    return { all: this.stagedEntities.length, staged, approved, rejected };
  });

  filteredQueue = $derived(
    this.queue
      .filter((i) => {
        const ext = (i.extension || '').toLowerCase();
        const rel = (i.relativePath || '').toLowerCase();
        return (
          ext !== 'js' &&
          ext !== 'ts' &&
          !rel.includes('plugins/') &&
          !rel.startsWith('plugins\\') &&
          !rel.includes('node_modules')
        );
      })
      .filter((i) => (this.activeFilter === 'all' ? true : i.category === this.activeFilter))
  );

  overallProgressPercent = $derived.by(() => {
    if (this.queue.length === 0) return 0;
    const settled = this.doneCount + this.needsOcrCount + this.errorCount + this.cancelledCount;
    return Math.round((settled / this.queue.length) * 100);
  });

  categoryCounts = $derived.by<Record<AssetCategory, number>>(() => ({
    source: this.queue.filter((i) => i.category === 'source').length,
    image: this.queue.filter((i) => i.category === 'image').length,
    audio: this.queue.filter((i) => i.category === 'audio').length,
    video: this.queue.filter((i) => i.category === 'video').length,
  }));

  monitoredCounts = $derived.by(() => {
    let monsters = 0;
    let spells = 0;
    let tables = 0;
    let equipment = 0;

    for (const item of this.queue) {
      if (item.status === 'done' && item.resultSummary) {
        const mMatch = item.resultSummary.match(/(\d+)\s+monsters?/i);
        const sMatch = item.resultSummary.match(/(\d+)\s+spells?/i);
        const tMatch = item.resultSummary.match(/(\d+)\s+tables?/i);
        const eMatch = item.resultSummary.match(/(\d+)\s+(?:items?|equipment)/i);
        if (mMatch) monsters += parseInt(mMatch[1], 10);
        if (sMatch) spells += parseInt(sMatch[1], 10);
        if (tMatch) tables += parseInt(tMatch[1], 10);
        if (eMatch) equipment += parseInt(eMatch[1], 10);
      }
    }

    return { monsters, spells, tables, equipment };
  });

  /**
   * Scans campaign directory or user-selected folder via Rust crawler.
   */
  async scanCampaignFolder(path?: string): Promise<IngestScanResult | null> {
    this.isScanning = true;
    this.errorMessage = null;

    try {
      let scanResult: IngestScanResult | null = null;

      if (isTauriEnvironment()) {
        try {
          const tauri = (window as any).__TAURI__;
          if (tauri?.core?.invoke) {
            scanResult = await tauri.core.invoke('scan_ingest_directory', {
              target_path: path,
            });
          }
        } catch (ipcErr) {
          console.warn('Tauri IPC scan failed, falling back to REST endpoint:', ipcErr);
        }
      }

      if (!scanResult) {
        const res = await apiFetch('/api/campaign/ingest/scan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: path || null }),
        });

        if (!res) {
          throw new Error(
            'Local backend is offline. Use Browse Files or Drag & Drop to ingest files directly in the browser.'
          );
        }
        if (!res.ok) {
          throw new Error(`Folder scan failed: HTTP ${res.status}`);
        }
        scanResult = await res.json();
      }

      if (scanResult && scanResult.entries) {
        this.lastScanRoot = scanResult.root_path;
        await this.addScannedEntries(scanResult.entries);
      }

      return scanResult;
    } catch (err: any) {
      this.errorMessage = err?.message || 'Failed to scan ingest folder';
      return null;
    } finally {
      this.isScanning = false;
    }
  }

  /**
   * Adds files discovered by the native crawler into the ingestion queue in non-blocking batches.
   */
  async addScannedEntries(entries: IngestScanEntry[]): Promise<void> {
    const existingPaths = new Set(this.queue.map((q) => q.relativePath));
    const batchSize = 50;

    for (let i = 0; i < entries.length; i += batchSize) {
      const slice = entries.slice(i, i + batchSize);
      const newItems: IngestQueueItem[] = [];

      for (const entry of slice) {
        if (existingPaths.has(entry.relative_path)) continue;

        const ext = (entry.extension || '').toLowerCase();
        const rel = (entry.relative_path || '').toLowerCase();
        if (
          ext === 'js' ||
          ext === 'ts' ||
          rel.includes('plugins/') ||
          rel.startsWith('plugins\\') ||
          rel.startsWith('.git') ||
          rel.includes('node_modules')
        ) {
          continue;
        }

        existingPaths.add(entry.relative_path);

        newItems.push({
          id: `ingest-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          name: entry.name,
          relativePath: entry.relative_path,
          fullPath: entry.full_path,
          category: entry.category,
          extension: entry.extension,
          sizeBytes: entry.size_bytes,
          mimeType: entry.mime_type,
          width: entry.width,
          height: entry.height,
          gridSize: entry.grid_size,
          content: entry.content,
          status: 'queued',
          progress: 0,
        });
      }

      if (newItems.length > 0) {
        this.queue = [...this.queue, ...newItems];
      }

      // Yield to allow the webview DOM paint cycle to breathe
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  /**
   * Adds flat or batch files selected from drag-and-drop or file browsing.
   */
  addFiles(files: FileList | File[]): void {
    const fileArray = Array.from(files);
    const newItems: IngestQueueItem[] = [];

    for (const file of fileArray) {
      const dotIdx = file.name.lastIndexOf('.');
      const ext = dotIdx > 0 ? file.name.slice(dotIdx + 1).toLowerCase() : '';
      const category = classifyAsset(file.name, file.type);

      newItems.push({
        id: `ingest-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        name: file.name,
        relativePath: file.name,
        category,
        extension: ext,
        sizeBytes: file.size,
        mimeType: file.type,
        file,
        status: 'queued',
        progress: 0,
      });
    }

    this.queue = [...this.queue, ...newItems];
  }

  setItemTimeoutMs(ms: number): void {
    if (Number.isFinite(ms) && ms > 0) {
      this.itemTimeoutMs = ms;
    }
  }

  /**
   * Non-blocking queue processor with concurrency, checkpoints, and per-item abort/timeout telemetry.
   */
  async startIngestion(concurrency = 2): Promise<void> {
    if (this.isProcessing) return;
    this.isProcessing = true;
    this.errorMessage = null;
    const controller = new AbortController();
    this.activeAbortController = controller;

    const processOneItem = async (item: IngestQueueItem) => {
      const itemController = new AbortController();
      const onBatchAbort = () => itemController.abort();
      controller.signal.addEventListener('abort', onBatchAbort, { once: true });
      this.itemAbortControllers.set(item.id, itemController);
      const startedAt = Date.now();

      if (controller.signal.aborted || itemController.signal.aborted) {
        item.status = 'cancelled';
        item.progress = 100;
        item.message = 'Cancelled';
        item.durationMs = Date.now() - startedAt;
        this.itemAbortControllers.delete(item.id);
        controller.signal.removeEventListener('abort', onBatchAbort);
        return;
      }
      item.status = 'processing';
      item.progress = 10;
      item.error = undefined;
      item.needsOcrReason = undefined;
      item.message = 'Checking content hash & checkpoints...';

      const checkpointKey = normalizeCheckpointKey(item.relativePath, item.name);
      let itemHash = item.contentHash;
      let resumeFromPage = item.checkpointPage ?? 0;

      let timedOut = false;
      let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
      const itemTimeoutPromise = new Promise<never>((_, reject) => {
        timeoutHandle = setTimeout(() => {
          timedOut = true;
          itemController.abort();
          reject(new Error(`Ingestion timed out after ${Math.round(this.itemTimeoutMs / 1000)}s for "${item.name}"`));
        }, this.itemTimeoutMs);
        itemController.signal.addEventListener(
          'abort',
          () => {
            if (timedOut) {
              reject(new Error(`Ingestion timed out after ${Math.round(this.itemTimeoutMs / 1000)}s for "${item.name}"`));
            } else {
              reject(new DOMException(`Cancelled ingestion for "${item.name}"`, 'AbortError'));
            }
          },
          { once: true }
        );
      });

      try {
        await Promise.race([
          (async () => {
            if (!itemHash) {
              itemHash = await computeFastContentHash(
                item.file ?? item.content ?? item.relativePath ?? item.name,
                item.name,
                item.sizeBytes
              );
              item.contentHash = itemHash;
            }

            const existingCp = !item.forceRescan ? getIngestCheckpoint(checkpointKey) : null;
            if (existingCp && existingCp.contentHash === itemHash) {
              if (existingCp.status === 'done') {
                item.status = 'done';
                item.progress = 100;
                item.checkpointPage = existingCp.lastCompletedPage;
                item.totalPages = existingCp.totalPages;
                item.resultSummary =
                  existingCp.summary || 'Skipped via completed checkpoint (unchanged hash)';
                item.message = 'Resumed from completed checkpoint (unchanged hash)';
                return;
              }
              if (existingCp.lastCompletedPage > 0 && existingCp.lastCompletedPage < existingCp.totalPages) {
                resumeFromPage = existingCp.lastCompletedPage;
                item.checkpointPage = existingCp.lastCompletedPage;
                item.totalPages = existingCp.totalPages;
                item.message = `Resuming from page ${existingCp.lastCompletedPage + 1}/${existingCp.totalPages}...`;
              }
            }

            if (item.category === 'source' && item.file) {
              if (item.file.size === 0) {
                throw new Error(`Source file "${item.name}" is empty (0 B) or unreadable.`);
              }
              try {
                const pre = await preClassifyWithWorker(
                  item.file as File,
                  item.name,
                  (percent, msg) => {
                    item.progress = Math.max(5, Math.round(percent * 0.3));
                    item.message = msg;
                  },
                  30000,
                  itemController.signal
                );
                item.message = `Worker pre-classified as ${pre.detectedFormat} (${pre.chunksCount} chunks)`;
              } catch (workerErr: any) {
                if (workerErr?.name === 'AbortError' || itemController.signal.aborted) {
                  throw workerErr;
                }
                if (item.file.size === 0) {
                  throw new Error(workerErr?.message || `Source file "${item.name}" is empty (0 B) or unreadable.`);
                }
                console.warn('[IngestPipeline] Pre-classify worker unavailable, falling back to main thread:', workerErr);
              }
            }

            const result = await routeAsset(
              item,
              (percent, msg) => {
                item.progress = percent;
                item.message = msg;
              },
              {
                signal: itemController.signal,
                resumeFromPage,
                onCheckpoint: (completedPage, totalPages) => {
                  item.checkpointPage = completedPage;
                  item.totalPages = totalPages;
                  if (itemHash) {
                    saveIngestCheckpoint({
                      itemKey: checkpointKey,
                      contentHash: itemHash,
                      status: 'processing',
                      lastCompletedPage: completedPage,
                      totalPages,
                      lastCompletedWindow: completedPage,
                      totalWindows: totalPages,
                      updatedAt: Date.now(),
                    });
                  }
                },
              }
            );

            if (itemController.signal.aborted) {
              throw new DOMException(`Cancelled ingestion for "${item.name}"`, 'AbortError');
            }

            const finalStatus = result.status === 'needs_ocr' ? 'needs_ocr' : 'done';
            item.status = finalStatus;
            item.progress = 100;
            item.message = result.summary;
            item.resultSummary = result.summary;
            item.needsOcrReason =
              finalStatus === 'needs_ocr'
                ? result.needsOcrReason || result.summary
                : undefined;
            item.forceRescan = false;
            if (result.pagesProcessed && result.pagesProcessed > 0) {
              item.totalPages = resumeFromPage + result.pagesProcessed;
              item.checkpointPage = item.totalPages;
            }
            if (itemHash) {
              saveIngestCheckpoint({
                itemKey: checkpointKey,
                contentHash: itemHash,
                status: finalStatus,
                lastCompletedPage: item.checkpointPage ?? item.totalPages ?? 1,
                totalPages: item.totalPages ?? 1,
                lastCompletedWindow: item.checkpointPage ?? item.totalPages ?? 1,
                totalWindows: item.totalPages ?? 1,
                updatedAt: Date.now(),
                summary: item.resultSummary,
                needsOcrReason: item.needsOcrReason,
              });
            }
          })(),
          itemTimeoutPromise,
        ]);
      } catch (err: any) {
        const isTimeout = timedOut || (err instanceof Error && /timed out/i.test(err.message));
        if (!isTimeout && (err?.name === 'AbortError' || itemController.signal.aborted)) {
          item.status = 'cancelled';
          item.progress = 100;
          item.message = item.checkpointPage
            ? `Cancelled at page ${item.checkpointPage}`
            : 'Cancelled';
          if (itemHash) {
            saveIngestCheckpoint({
              itemKey: checkpointKey,
              contentHash: itemHash,
              status: 'cancelled',
              lastCompletedPage: item.checkpointPage ?? resumeFromPage,
              totalPages: item.totalPages ?? 0,
              lastCompletedWindow: item.checkpointPage ?? resumeFromPage,
              totalWindows: item.totalPages ?? 0,
              updatedAt: Date.now(),
            });
          }
        } else {
          const errorMessage = err?.message || 'Ingestion routing failed';
          console.error(`[IngestPipeline] Job failed for ${item.name}:`, err);
          item.status = 'error';
          item.progress = 100;
          item.error = errorMessage;
          item.message = `Failed: ${errorMessage}`;
          if (itemHash) {
            saveIngestCheckpoint({
              itemKey: checkpointKey,
              contentHash: itemHash,
              status: 'error',
              lastCompletedPage: item.checkpointPage ?? resumeFromPage,
              totalPages: item.totalPages ?? 0,
              lastCompletedWindow: item.checkpointPage ?? resumeFromPage,
              totalWindows: item.totalPages ?? 0,
              updatedAt: Date.now(),
            });
          }
        }
      } finally {
        if (timeoutHandle !== undefined) clearTimeout(timeoutHandle);
        item.durationMs = Date.now() - startedAt;
        this.itemAbortControllers.delete(item.id);
        controller.signal.removeEventListener('abort', onBatchAbort);
      }
    };

    try {
      while (true) {
        if (controller.signal.aborted) break;
        const queuedItems = this.queue.filter((item) => item.status === 'queued');
        if (queuedItems.length === 0) break;

        // Serialize large PDFs / heavy payloads (>= 10MB PDF or >= 25MB asset) to avoid OOM
        const nextItem = queuedItems[0];
        const isHeavy =
          nextItem.sizeBytes >= 25 * 1024 * 1024 ||
          (nextItem.extension.toLowerCase() === 'pdf' && nextItem.sizeBytes >= 10 * 1024 * 1024);
        const batch = isHeavy
          ? [nextItem]
          : queuedItems
              .filter(
                (i) =>
                  i.sizeBytes < 25 * 1024 * 1024 &&
                  !(i.extension.toLowerCase() === 'pdf' && i.sizeBytes >= 10 * 1024 * 1024)
              )
              .slice(0, concurrency);

        await Promise.all(batch.map((item) => processOneItem(item)));

        // Yield to allow the webview DOM paint cycle to breathe
        await new Promise((r) => setTimeout(r, 0));
      }
    } finally {
      this.activeAbortController = null;
      this.isProcessing = false;
      try {
        const { syncHydratedToDexie } = await import('../ingestService');
        await syncHydratedToDexie();
      } catch (syncErr) {
        console.warn('[IngestPipeline] Failed to sync hydrated SQLite records to Dexie:', syncErr);
      }
      await notifyMonstersUpdated();
    }
  }

  /**
   * Cancels the currently running ingestion batch cleanly via AbortController.
   */
  cancelIngestion(): void {
    if (!this.activeAbortController) return;
    this.activeAbortController.abort();
    for (const item of this.queue) {
      if (item.status === 'queued') {
        item.status = 'cancelled';
        item.message = 'Cancelled';
      }
    }
    this.queue = [...this.queue];
  }

  /**
   * Re-queues failed or cancelled items for another ingestion pass without losing completed items.
   */
  retryFailed(): void {
    for (const item of this.queue) {
      if (item.status === 'error' || item.status === 'cancelled') {
        item.status = 'queued';
        item.progress = 0;
        item.error = undefined;
        item.message = undefined;
      }
    }
    this.queue = [...this.queue];
  }

  /**
   * Removes finished items from the queue while preserving retryable failures and needs_ocr items.
   */
  clearCompleted(): void {
    this.queue = this.queue.filter(
      (item) => item.status !== 'done'
    );
  }

  /**
   * Cancels one queued or in-flight item cleanly.
   */
  cancelItem(itemId: string): void {
    const ctrl = this.itemAbortControllers.get(itemId);
    if (ctrl) {
      ctrl.abort();
    }
    const item = this.queue.find((q) => q.id === itemId);
    if (item && (item.status === 'queued' || item.status === 'processing')) {
      item.status = 'cancelled';
      item.progress = 100;
      item.message = item.checkpointPage ? `Cancelled at page ${item.checkpointPage}` : 'Cancelled';
      this.queue = [...this.queue];
    }
  }

  /**
   * Re-queues one error, cancelled, or needs_ocr item from its last completed checkpoint.
   */
  retryItem(itemId: string): void {
    const item = this.queue.find((q) => q.id === itemId);
    if (!item) return;
    if (item.status === 'error' || item.status === 'cancelled' || item.status === 'needs_ocr') {
      item.status = 'queued';
      item.progress = 0;
      item.error = undefined;
      item.needsOcrReason = undefined;
      item.message = item.checkpointPage
        ? `Ready to resume from page ${item.checkpointPage + 1}`
        : undefined;
      this.queue = [...this.queue];
    }
  }

  /**
   * Clears any persisted checkpoint and forces a clean re-scan from page 1 for one item.
   */
  forceRescanItem(itemId: string): void {
    const item = this.queue.find((q) => q.id === itemId);
    if (!item) return;
    const key = normalizeCheckpointKey(item.relativePath, item.name);
    clearIngestCheckpoint(key);
    item.forceRescan = true;
    item.checkpointPage = 0;
    item.status = 'queued';
    item.progress = 0;
    item.error = undefined;
    item.needsOcrReason = undefined;
    item.resultSummary = undefined;
    item.message = 'Forced full re-scan queued';
    this.queue = [...this.queue];
  }

  /**
   * Clears the entire queue and tears down the background pre-classify worker.
   */
  clearAll(): void {
    this.cancelIngestion();
    this.itemAbortControllers.clear();
    this.queue = [];
    this.stagedManifest = null;
    this.stagedEntities = [];
    this.stagedValidationErrors = [];
    this.lastPromotionSummary = null;
    this.reviewFilter = 'all';
    terminatePreClassifyWorker();
  }

  /**
   * Builds a staged `pack.manifest.json` and `entities.jsonl` bundle from imported Dexie records.
   */
  async exportStagedPack(
    licenseTier: LicenseTier = 'USER_HOMEBREW'
  ): Promise<{ manifest: StagedPackManifest; entitiesJsonl: string; entities: StagedEntityLine[] }> {
    const [monsters, spells, items, journals] = await Promise.all([
      compendiumDb.monsters.where('origin').equals('USER_IMPORT').toArray(),
      compendiumDb.spells.where('origin').equals('USER_IMPORT').toArray(),
      compendiumDb.items.where('origin').equals('USER_IMPORT').toArray(),
      compendiumDb.journal.toArray(),
    ]);

    const hashBySource = new Map<string, string>();
    for (const q of this.queue) {
      if (q.contentHash) {
        hashBySource.set(q.name, q.contentHash);
      }
    }
    const resolveHash = (sourceBook?: string) =>
      (sourceBook ? hashBySource.get(sourceBook) : undefined) || 'compendium-export';

    const lines: StagedEntityLine[] = [
      ...monsters.map((m) => ({
        entityType: 'monster' as const,
        id: m.id,
        name: m.name,
        sourceBook: m.sourceBook,
        packageId: m.packageId,
        provenance: {
          source_hash: resolveHash(m.sourceBook),
          page: m.provenance?.page && m.provenance.page >= 1 ? m.provenance.page : 1,
          licenseTier,
          sourceName: m.sourceBook,
        },
        reviewStatus: 'staged' as StagedReviewStatus,
        data: m as unknown as Record<string, unknown>,
      })),
      ...spells.map((s) => ({
        entityType: 'spell' as const,
        id: s.id,
        name: s.name,
        sourceBook: s.sourceBook,
        packageId: s.packageId,
        provenance: {
          source_hash: resolveHash(s.sourceBook),
          page: s.provenance?.page && s.provenance.page >= 1 ? s.provenance.page : 1,
          licenseTier,
          sourceName: s.sourceBook,
        },
        reviewStatus: 'staged' as StagedReviewStatus,
        data: s as unknown as Record<string, unknown>,
      })),
      ...items.map((i) => ({
        entityType: 'item' as const,
        id: i.id,
        name: i.name,
        sourceBook: i.sourceBook,
        packageId: i.packageId,
        provenance: {
          source_hash: resolveHash(i.sourceBook),
          page: i.provenance?.page && i.provenance.page >= 1 ? i.provenance.page : 1,
          licenseTier,
          sourceName: i.sourceBook,
        },
        reviewStatus: 'staged' as StagedReviewStatus,
        data: i as unknown as Record<string, unknown>,
      })),
      ...journals.map((j) => ({
        entityType: 'journal' as const,
        id: j.id,
        name: j.title,
        sourceBook: j.sourceBook,
        packageId: j.packageId,
        provenance: {
          source_hash: resolveHash(j.sourceBook),
          page: 1,
          licenseTier,
          sourceName: j.sourceBook,
        },
        reviewStatus: 'staged' as StagedReviewStatus,
        data: j as unknown as Record<string, unknown>,
      })),
    ];

    const manifest: StagedPackManifest = {
      schemaVersion: 1,
      packId: `graywood-pack-${Date.now()}`,
      generatedAt: new Date().toISOString(),
      licenseTier,
      sources: this.queue.map((q) => ({
        name: q.name,
        source_hash: q.contentHash || 'compendium-export',
        status: q.status,
        summary: q.resultSummary ?? q.error ?? q.message,
        needsOcrReason: q.needsOcrReason,
      })),
      counts: {
        monsters: monsters.length,
        spells: spells.length,
        items: items.length,
        journals: journals.length,
      },
    };

    const entitiesJsonl = lines.map((line) => JSON.stringify(line)).join('\n');
    return { manifest, entitiesJsonl, entities: lines };
  }

  async stageCurrentPackForReview(licenseTier: LicenseTier = 'USER_HOMEBREW'): Promise<void> {
    const { manifest, entities } = await this.exportStagedPack(licenseTier);
    this.stagedManifest = manifest;
    this.stagedEntities = entities;
    this.stagedValidationErrors = [];
    this.lastPromotionSummary = null;
  }

  loadStagedPack(
    manifestInput: unknown,
    entitiesJsonl: string
  ): { valid: boolean; errors: string[] } {
    const manifestRes = validateStagedPackManifest(manifestInput);
    if (!manifestRes.valid || !manifestRes.manifest) {
      this.stagedValidationErrors = manifestRes.errors;
      return { valid: false, errors: manifestRes.errors };
    }
    const entitiesRes = validateStagedEntitiesJsonl(entitiesJsonl, manifestRes.manifest);
    if (!entitiesRes.valid) {
      this.stagedValidationErrors = entitiesRes.errors;
      return { valid: false, errors: entitiesRes.errors };
    }
    this.stagedManifest = manifestRes.manifest;
    this.stagedEntities = entitiesRes.entities;
    this.stagedValidationErrors = [];
    this.lastPromotionSummary = null;
    return { valid: true, errors: [] };
  }

  setStagedEntityReviewStatus(id: string, status: StagedReviewStatus): void {
    this.stagedEntities = this.stagedEntities.map((entry) =>
      entry.id === id ? { ...entry, reviewStatus: status } : entry
    );
  }

  approveAllStaged(): void {
    this.stagedEntities = this.stagedEntities.map((entry) => ({
      ...entry,
      reviewStatus: 'approved',
    }));
  }

  rejectAllStaged(): void {
    this.stagedEntities = this.stagedEntities.map((entry) => ({
      ...entry,
      reviewStatus: 'rejected',
    }));
  }

  async promoteApprovedStagedPack() {
    const res = await promoteApprovedStagedEntities(this.stagedEntities);
    this.stagedValidationErrors = res.errors;
    this.lastPromotionSummary = `Promoted ${res.promoted} approved, skipped ${res.skippedStaged} staged, removed ${res.rejectedRemoved} rejected`;
    return res;
  }

  /**
   * Hard Reset Compendium Cache:
   * Confirmation-gated purge that clears parsed user compendium records from Dexie
   * while preserving campaign disk files.
   */
  async hardResetCompendiumCache(): Promise<void> {
    await compendiumDb.transaction(
      'rw',
      [
        compendiumDb.spells,
        compendiumDb.subclasses,
        compendiumDb.monsters,
        compendiumDb.facilities,
        compendiumDb.media,
        compendiumDb.ingestedTables,
      ],
      async () => {
        await compendiumDb.spells.where('origin').equals('USER_IMPORT').delete();
        await compendiumDb.subclasses.where('origin').equals('USER_IMPORT').delete();
        await compendiumDb.monsters.where('origin').equals('USER_IMPORT').delete();
        await compendiumDb.facilities.where('origin').equals('USER_IMPORT').delete();
        await compendiumDb.media.clear();
        await compendiumDb.ingestedTables.clear();
      }
    );

    // Re-verify SRD 5.1 seeds
    await compendiumDb.ensureSrdBaseline();
    await notifyMonstersUpdated();
  }
}

export const ingestPipelineStore = new IngestPipelineStore();
