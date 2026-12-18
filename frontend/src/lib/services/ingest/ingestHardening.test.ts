import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const mockPages: string[] = [];
let mockFailOnPage: number | null = null;

vi.mock('pdfjs-dist', () => {
  return {
    version: '4.0.379',
    GlobalWorkerOptions: { workerSrc: '' },
    getDocument: () => ({
      promise: Promise.resolve({
        numPages: mockPages.length,
        getPage: async (pageNum: number) => {
          if (mockFailOnPage === pageNum) {
            await new Promise((r) => setTimeout(r, 80));
          }
          const str = mockPages[pageNum - 1] ?? '';
          return {
            getViewport: () => ({ width: 612, height: 792 }),
            getTextContent: async () => ({
              items: str
                ? [{ str, transform: [1, 0, 0, 1, 50, 700], width: 200, height: 12 }]
                : [],
            }),
            cleanup: () => {},
          };
        },
        destroy: async () => {},
      }),
    }),
  };
});

import { compendiumDb } from '../../db/compendiumDb';
import { extractAndStoreCompendiumSource } from '../../importers/pdfRuleExtractor';
import { clearAllIngestCheckpoints, computeFastContentHash, getIngestCheckpoint, saveIngestCheckpoint } from './ingestCheckpointStore';
import { ingestPipelineStore } from './ingestPipelineStore.svelte';
import { preClassifyWithWorker, terminatePreClassifyWorker } from './preClassifyWorkerClient';
import { validateStagedEntitiesJsonl, validateStagedPackManifest } from './stagedPackGate';
import { routeAsset } from './subsystemRouter';

describe('P2 Queue & Staged Pack Hardening', () => {
  beforeEach(async () => {
    clearAllIngestCheckpoints();
    ingestPipelineStore.clearAll();
    ingestPipelineStore.setItemTimeoutMs(120_000);
    mockPages.length = 0;
    mockFailOnPage = null;
    await compendiumDb.monsters.where('origin').equals('USER_IMPORT').delete();
    await compendiumDb.spells.where('origin').equals('USER_IMPORT').delete();
    await compendiumDb.items.where('origin').equals('USER_IMPORT').delete();
  });

  afterEach(() => {
    terminatePreClassifyWorker();
    clearAllIngestCheckpoints();
    ingestPipelineStore.clearAll();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('clearCompleted retains error, needs_ocr, and cancelled items while removing done items', () => {
    ingestPipelineStore.queue = [
      {
        id: 'q-done',
        name: 'done.md',
        relativePath: 'done.md',
        category: 'source',
        extension: 'md',
        sizeBytes: 100,
        mimeType: 'text/markdown',
        status: 'done',
        progress: 100,
      },
      {
        id: 'q-err',
        name: 'broken.pdf',
        relativePath: 'broken.pdf',
        category: 'source',
        extension: 'pdf',
        sizeBytes: 10,
        mimeType: 'application/pdf',
        status: 'error',
        progress: 100,
        error: 'Corrupt stream',
      },
      {
        id: 'q-ocr',
        name: 'scan.pdf',
        relativePath: 'scan.pdf',
        category: 'source',
        extension: 'pdf',
        sizeBytes: 2048,
        mimeType: 'application/pdf',
        status: 'needs_ocr',
        progress: 100,
        needsOcrReason: 'No selectable text across 2 page(s)',
      },
      {
        id: 'q-cancel',
        name: 'aborted.pdf',
        relativePath: 'aborted.pdf',
        category: 'source',
        extension: 'pdf',
        sizeBytes: 512,
        mimeType: 'application/pdf',
        status: 'cancelled',
        progress: 100,
      },
    ];

    expect(ingestPipelineStore.doneCount).toBe(1);
    expect(ingestPipelineStore.needsOcrCount).toBe(1);
    expect(ingestPipelineStore.errorCount).toBe(1);
    expect(ingestPipelineStore.cancelledCount).toBe(1);

    ingestPipelineStore.clearCompleted();

    expect(ingestPipelineStore.queue.map((i) => i.id)).toEqual(['q-err', 'q-ocr', 'q-cancel']);
    expect(ingestPipelineStore.doneCount).toBe(0);
  });

  it('preClassifyWithWorker correlates out-of-order responses strictly by taskId even for identical filenames', async () => {
    const dispatched: Array<{ id: string; name: string }> = [];
    const listeners = new Map<string, Set<EventListener>>();

    class MockWorker {
      addEventListener(type: string, cb: EventListener) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(cb);
      }
      removeEventListener(type: string, cb: EventListener) {
        listeners.get(type)?.delete(cb);
      }
      postMessage(payload: { tasks: Array<{ id: string; name: string }> }) {
        for (const t of payload.tasks) {
          dispatched.push({ id: t.id, name: t.name });
        }
      }
      terminate() {
        listeners.clear();
      }
    }

    vi.stubGlobal('Worker', MockWorker as unknown as typeof Worker);

    const f1 = new File(['alpha'], 'tome.pdf', { type: 'application/pdf' });
    const f2 = new File(['beta'], 'tome.pdf', { type: 'application/pdf' });

    const p1 = preClassifyWithWorker(f1, 'tome.pdf', undefined, 5000);
    const p2 = preClassifyWithWorker(f2, 'tome.pdf', undefined, 5000);

    await vi.waitFor(() => expect(dispatched).toHaveLength(2));
    const [task1, task2] = dispatched;
    expect(task1.id).not.toBe(task2.id);

    const emit = (type: string, eventObj: any) => {
      for (const cb of [...(listeners.get(type) ?? [])]) {
        cb(eventObj);
      }
    };

    // Out-of-order: task2 completes first, then task1
    emit('message', {
      data: {
        type: 'COMPLETE',
        results: [
          {
            taskId: task2.id,
            fileName: 'tome.pdf',
            detectedFormat: 'markdown',
            chunksCount: 99,
            entitiesCount: 2,
          },
        ],
        unparsedArtifacts: [],
      },
    });
    const res2 = await p2;
    expect(res2).toMatchObject({ detectedFormat: 'markdown', chunksCount: 99, entitiesCount: 2 });

    emit('message', {
      data: {
        type: 'COMPLETE',
        results: [
          {
            taskId: task1.id,
            fileName: 'tome.pdf',
            detectedFormat: 'pdf',
            chunksCount: 11,
            entitiesCount: 1,
          },
        ],
        unparsedArtifacts: [],
      },
    });
    const res1 = await p1;
    expect(res1).toMatchObject({ detectedFormat: 'pdf', chunksCount: 11, entitiesCount: 1 });
  });

  it('preClassifyWithWorker cleans up listeners on abort and timeout', async () => {
    const added = { message: 0, error: 0 };
    const removed = { message: 0, error: 0 };

    class HangingWorker {
      addEventListener(type: 'message' | 'error') {
        added[type]++;
      }
      removeEventListener(type: 'message' | 'error') {
        removed[type]++;
      }
      postMessage() {}
      terminate() {}
    }

    vi.stubGlobal('Worker', HangingWorker as unknown as typeof Worker);

    const ctrl = new AbortController();
    const file = new File(['%PDF-1.4\nhello'], 'abort.pdf', { type: 'application/pdf' });
    const abortPromise = preClassifyWithWorker(file, 'abort.pdf', undefined, 5000, ctrl.signal);
    ctrl.abort();
    await expect(abortPromise).rejects.toMatchObject({ name: 'AbortError' });
    expect(removed.message).toBe(added.message);
    expect(removed.error).toBe(added.error);

    terminatePreClassifyWorker();
    const timeoutFile = new File(['%PDF-1.4\nwait'], 'slow.pdf', { type: 'application/pdf' });
    await expect(preClassifyWithWorker(timeoutFile, 'slow.pdf', undefined, 20)).rejects.toThrow(/timed out/i);
    expect(removed.message).toBe(added.message);
    expect(removed.error).toBe(added.error);
  });

  it('detects scanned / low-text-density PDFs with explicit needs_ocr reason', async () => {
    mockPages.push('', 'p.1');
    const scannedPdf = new File(['%PDF-1.4\n%%EOF'], 'scanned_module.pdf', {
      type: 'application/pdf',
    });

    const extraction = await extractAndStoreCompendiumSource(scannedPdf, 'scanned_module.pdf');
    expect(extraction.needsOcrReason).toMatch(/Low text density|No selectable text/i);

    const routed = await routeAsset({
      id: 'item-ocr',
      name: 'scanned_module.pdf',
      relativePath: 'scanned_module.pdf',
      category: 'source',
      extension: 'pdf',
      sizeBytes: scannedPdf.size,
      mimeType: 'application/pdf',
      file: scannedPdf,
      status: 'queued',
      progress: 0,
    });
    expect(routed.status).toBe('needs_ocr');
    expect(routed.needsOcrReason).toMatch(/Low text density|OCR/i);
  });

  it('persists checkpoints across partial extraction, resumes from last page, skips unchanged hash, and supports cancel + forceRescan', async () => {
    // 1. Partial checkpoint resume on 3-page PDF starting after page 1
    mockPages.push(
      'Page 1 Fluff',
      'Goblin Scout\nSmall humanoid, neutral evil\nArmor Class 14\nHit Points 14 (4d6)\nChallenge 1/2',
      'Page 3 Epilogue'
    );
    const pdfBlob = new File(['%PDF-1.4\n1 0 obj\n%%EOF'], 'resume_tome.pdf', {
      type: 'application/pdf',
    });
    const hash = await computeFastContentHash(pdfBlob, 'resume_tome.pdf', pdfBlob.size);

    saveIngestCheckpoint({
      itemKey: 'resume_tome.pdf',
      contentHash: hash,
      status: 'cancelled',
      lastCompletedPage: 1,
      totalPages: 3,
      lastCompletedWindow: 1,
      totalWindows: 3,
      updatedAt: Date.now(),
    });

    ingestPipelineStore.addFiles([pdfBlob]);
    await ingestPipelineStore.startIngestion(1);

    const item = ingestPipelineStore.queue[0];
    expect(item.status).toBe('done');
    expect(item.checkpointPage).toBe(3);
    expect(item.totalPages).toBe(3);
    expect(item.durationMs).toBeGreaterThanOrEqual(0);
    expect(getIngestCheckpoint('resume_tome.pdf')?.status).toBe('done');

    // 2. Unchanged hash skips re-extraction on Force Re-scan=false vs runs when Force Re-scan=true
    ingestPipelineStore.queue[0].status = 'queued';
    await ingestPipelineStore.startIngestion(1);
    expect(ingestPipelineStore.queue[0].message).toMatch(/Resumed from completed checkpoint/i);

    ingestPipelineStore.forceRescanItem(ingestPipelineStore.queue[0].id);
    expect(getIngestCheckpoint('resume_tome.pdf')).toBeNull();
    expect(ingestPipelineStore.queue[0].status).toBe('queued');
    expect(ingestPipelineStore.queue[0].forceRescan).toBe(true);

    // 3. Per-item timeout marks item error with duration telemetry
    ingestPipelineStore.clearAll();
    mockFailOnPage = 1;
    const slowPdf = new File(['%PDF-1.4\nslow'], 'timeout_tome.pdf', { type: 'application/pdf' });
    ingestPipelineStore.setItemTimeoutMs(25);
    ingestPipelineStore.addFiles([slowPdf]);
    await ingestPipelineStore.startIngestion(1);
    expect(ingestPipelineStore.queue[0].status).toBe('error');
    expect(ingestPipelineStore.queue[0].error).toMatch(/timed out/i);

    // 4. Per-item cancel transitions queued/processing item to cancelled and retryItem re-queues
    ingestPipelineStore.retryItem(ingestPipelineStore.queue[0].id);
    expect(ingestPipelineStore.queue[0].status).toBe('queued');
    ingestPipelineStore.cancelItem(ingestPipelineStore.queue[0].id);
    expect(ingestPipelineStore.queue[0].status).toBe('cancelled');
  });

  it('rejects malformed pack.manifest.json and enforces Staged -> Approved / Rejected review gate before promoting', async () => {
    const badManifest = validateStagedPackManifest('{not valid json');
    expect(badManifest.valid).toBe(false);
    expect(badManifest.errors[0]).toMatch(/malformed JSON/i);

    const invalidFields = validateStagedPackManifest({
      schemaVersion: 2,
      packId: '',
      generatedAt: 'not-a-date',
      licenseTier: 'UNKNOWN_LICENSE',
      sources: [{ name: 'test.pdf', source_hash: 'short', status: 'done' }],
      counts: { monsters: -1, spells: 0, items: 0, journals: 0 },
    });
    expect(invalidFields.valid).toBe(false);
    expect(invalidFields.errors.length).toBeGreaterThanOrEqual(5);

    const validManifest = {
      schemaVersion: 1 as const,
      packId: 'test-pack-1',
      generatedAt: new Date().toISOString(),
      licenseTier: 'CC-BY-4.0' as const,
      sources: [
        {
          name: 'bestiary.pdf',
          source_hash: 'abcd1234ef567890',
          status: 'done' as const,
        },
      ],
      counts: { monsters: 2, spells: 1, items: 0, journals: 0 },
    };

    // Reject entity line with page 0
    const badJsonl = JSON.stringify({
      entityType: 'monster',
      id: 'm-bad-prov',
      name: 'Sidebar Phantom',
      provenance: { source_hash: 'abcd1234ef567890', page: 0, licenseTier: 'CC-BY-4.0' },
      data: { ac: 12, hp: 10 },
    });
    expect(validateStagedEntitiesJsonl(badJsonl, validManifest).valid).toBe(false);

    // Valid pack loaded into review gate: 1 approved, 1 rejected false-positive, 1 still staged
    const entitiesJsonl = [
      JSON.stringify({
        entityType: 'monster',
        id: 'mon-approved-wyrm',
        name: 'Amber Drake',
        sourceBook: 'bestiary.pdf',
        packageId: 'bestiary',
        provenance: { source_hash: 'abcd1234ef567890', page: 14, licenseTier: 'CC-BY-4.0' },
        data: { cr: 4, size: 'Medium', type: 'dragon', alignment: 'unaligned', ac: 16, hp: 65, speed: '30 ft., fly 60 ft.', str: 16, dex: 12, con: 15, int: 8, wis: 10, cha: 10, actions: [] },
      }),
      JSON.stringify({
        entityType: 'monster',
        id: 'mon-false-positive-art',
        name: 'Plate Caption Armor Class',
        sourceBook: 'bestiary.pdf',
        packageId: 'bestiary',
        provenance: { source_hash: 'abcd1234ef567890', page: 15, licenseTier: 'CC-BY-4.0' },
        data: { cr: 0, size: 'Medium', type: 'construct', alignment: 'unaligned', ac: 10, hp: 5, speed: '0 ft.', str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10, actions: [] },
      }),
      JSON.stringify({
        entityType: 'spell',
        id: 'spl-still-staged',
        name: 'Amber Ward',
        sourceBook: 'bestiary.pdf',
        packageId: 'bestiary',
        provenance: { source_hash: 'abcd1234ef567890', page: 16, licenseTier: 'CC-BY-4.0' },
        data: { level: 2, school: 'Abjuration', castingTime: '1 action', range: 'Self', components: 'V', duration: '1 minute', description: 'Test' },
      }),
    ].join('\n');

    // Attempt loading with invalid manifest first — should fail without touching compendiumDb
    const badLoad = ingestPipelineStore.loadStagedPack({ schemaVersion: 99 }, entitiesJsonl);
    expect(badLoad.valid).toBe(false);
    expect(await compendiumDb.monsters.get('mon-approved-wyrm')).toBeUndefined();

    // Load valid staged pack
    const okLoad = ingestPipelineStore.loadStagedPack(validManifest, entitiesJsonl);
    expect(okLoad.valid).toBe(true);
    expect(ingestPipelineStore.stagedReviewCounts).toEqual({
      all: 3,
      staged: 3,
      approved: 0,
      rejected: 0,
    });

    ingestPipelineStore.setStagedEntityReviewStatus('mon-approved-wyrm', 'approved');
    ingestPipelineStore.setStagedEntityReviewStatus('mon-false-positive-art', 'rejected');

    ingestPipelineStore.reviewFilter = 'approved';
    expect(ingestPipelineStore.filteredStagedEntities.map((e) => e.id)).toEqual(['mon-approved-wyrm']);

    ingestPipelineStore.reviewFilter = 'rejected';
    expect(ingestPipelineStore.filteredStagedEntities.map((e) => e.id)).toEqual(['mon-false-positive-art']);

    const promotion = await ingestPipelineStore.promoteApprovedStagedPack();
    expect(promotion).toMatchObject({ promoted: 1, skippedStaged: 1, rejectedRemoved: 0, errors: [] });

    // Only approved entity enters live compendiumDb; rejected & staged do not
    const liveDrake = await compendiumDb.monsters.get('mon-approved-wyrm');
    expect(liveDrake).toBeDefined();
    expect(liveDrake?.provenance).toMatchObject({ source: 'bestiary.pdf', page: 14 });
    expect(await compendiumDb.monsters.get('mon-false-positive-art')).toBeUndefined();
    expect(await compendiumDb.spells.get('spl-still-staged')).toBeUndefined();
  });
});
