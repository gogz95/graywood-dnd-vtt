// frontend/src/lib/services/ingest/ingestCheckpointStore.ts
// Persistent per-item checkpoint store and bounded-memory content hashing for resumable ingestion.

import type { IngestCheckpoint } from './ingestTypes';

const STORAGE_KEY = 'vtt_ingest_checkpoints_v1';
const MAX_CHECKPOINTS = 128;
const HASH_WINDOW_BYTES = 65536;

const memoryCheckpoints = new Map<string, IngestCheckpoint>();

function readStorageMap(): Record<string, IngestCheckpoint> {
  if (typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as Record<string, IngestCheckpoint>;
        }
      }
    } catch {
      // Fall back to in-memory checkpoint map when localStorage is unavailable
    }
  }
  const out: Record<string, IngestCheckpoint> = {};
  for (const [k, v] of memoryCheckpoints.entries()) {
    out[k] = v;
  }
  return out;
}

function writeStorageMap(entries: Record<string, IngestCheckpoint>): void {
  const sorted = Object.values(entries)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    .slice(0, MAX_CHECKPOINTS);

  const trimmed: Record<string, IngestCheckpoint> = {};
  memoryCheckpoints.clear();
  for (const entry of sorted) {
    trimmed[entry.itemKey] = entry;
    memoryCheckpoints.set(entry.itemKey, entry);
  }

  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
    } catch {
      // Non-fatal: in-memory fallback already updated
    }
  }
}

export function normalizeCheckpointKey(relativePath: string, name: string): string {
  const normalized = (relativePath || name || 'unknown').replace(/\\/g, '/').trim().toLowerCase();
  return normalized || 'unknown';
}

export function getIngestCheckpoint(itemKey: string): IngestCheckpoint | null {
  const map = readStorageMap();
  return map[itemKey] ?? null;
}

export function saveIngestCheckpoint(checkpoint: IngestCheckpoint): void {
  const map = readStorageMap();
  map[checkpoint.itemKey] = checkpoint;
  writeStorageMap(map);
}

export function clearIngestCheckpoint(itemKey: string): void {
  const map = readStorageMap();
  if (itemKey in map) {
    delete map[itemKey];
    writeStorageMap(map);
  } else {
    memoryCheckpoints.delete(itemKey);
  }
}

export function clearAllIngestCheckpoints(): void {
  memoryCheckpoints.clear();
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
  }
}

export function listIngestCheckpoints(): IngestCheckpoint[] {
  return Object.values(readStorageMap()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

function fnv1a64Hex(bytes: Uint8Array): string {
  let h1 = 0xcbf29ce4n;
  let h2 = 0x84222325n;
  let hash = (h1 << 32n) | h2;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= BigInt(bytes[i]);
    hash = (hash * prime) & mask;
  }
  return hash.toString(16).padStart(16, '0');
}

async function readBoundedBytes(blob: Blob): Promise<Uint8Array> {
  const total = blob.size;
  const headBuf = await blob.slice(0, Math.min(total, HASH_WINDOW_BYTES)).arrayBuffer();
  const head = new Uint8Array(headBuf);
  if (total <= HASH_WINDOW_BYTES) return head;

  const tailStart = Math.max(HASH_WINDOW_BYTES, total - HASH_WINDOW_BYTES);
  const tailBuf = await blob.slice(tailStart, total).arrayBuffer();
  const tail = new Uint8Array(tailBuf);

  const combined = new Uint8Array(head.length + tail.length);
  combined.set(head, 0);
  combined.set(tail, head.length);
  return combined;
}

/**
 * Computes a bounded-memory content hash from file header/tail slices + size/name metadata.
 * Avoids buffering 100MB+ PDF payloads in RAM.
 */
export async function computeFastContentHash(
  input: File | Blob | ArrayBuffer | Uint8Array | string,
  name: string,
  sizeBytes?: number
): Promise<string> {
  const encoder = new TextEncoder();
  let sampleBytes: Uint8Array;
  let reportedSize = sizeBytes ?? 0;

  if (typeof input === 'string') {
    const encoded = encoder.encode(input);
    reportedSize = sizeBytes ?? encoded.byteLength;
    if (encoded.byteLength <= HASH_WINDOW_BYTES * 2) {
      sampleBytes = encoded;
    } else {
      sampleBytes = new Uint8Array(HASH_WINDOW_BYTES * 2);
      sampleBytes.set(encoded.subarray(0, HASH_WINDOW_BYTES), 0);
      sampleBytes.set(encoded.subarray(encoded.byteLength - HASH_WINDOW_BYTES), HASH_WINDOW_BYTES);
    }
  } else if (input instanceof Uint8Array) {
    reportedSize = sizeBytes ?? input.byteLength;
    sampleBytes = input.subarray(0, Math.min(input.byteLength, HASH_WINDOW_BYTES * 2));
  } else if (input instanceof ArrayBuffer) {
    reportedSize = sizeBytes ?? input.byteLength;
    sampleBytes = new Uint8Array(input, 0, Math.min(input.byteLength, HASH_WINDOW_BYTES * 2));
  } else {
    reportedSize = sizeBytes ?? input.size;
    sampleBytes = await readBoundedBytes(input);
  }

  const meta = encoder.encode(`${name}:${reportedSize}:`);
  const payload = new Uint8Array(meta.length + sampleBytes.length);
  payload.set(meta, 0);
  payload.set(sampleBytes, meta.length);

  if (typeof globalThis !== 'undefined' && globalThis.crypto?.subtle?.digest) {
    try {
      const digest = await globalThis.crypto.subtle.digest('SHA-256', payload);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    } catch {
      // Fall through to deterministic FNV-1a 64-bit hash
    }
  }

  return fnv1a64Hex(payload);
}
