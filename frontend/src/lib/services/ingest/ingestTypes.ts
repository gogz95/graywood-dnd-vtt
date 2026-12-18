// src/lib/services/ingest/ingestTypes.ts
// Universal Ingestion Types and Subsystem Routing Definitions

export type AssetCategory = 'source' | 'image' | 'audio' | 'video';

export type IngestItemStatus = 'queued' | 'scanning' | 'processing' | 'done' | 'needs_ocr' | 'cancelled' | 'error';

export type LicenseTier = 'SRD-5.1' | 'CC-BY-4.0' | 'OGL-1.0a' | 'USER_HOMEBREW' | 'RESTRICTED';

export type StagedReviewStatus = 'staged' | 'approved' | 'rejected';

export interface StagedEntityProvenance {
  source_hash: string;
  page: number;
  licenseTier: LicenseTier;
  sourceName?: string;
}

export interface IngestCheckpoint {
  itemKey: string;
  contentHash: string;
  status: IngestItemStatus;
  lastCompletedPage: number;
  totalPages: number;
  lastCompletedWindow: number;
  totalWindows: number;
  updatedAt: number;
  summary?: string;
  needsOcrReason?: string;
}

export interface StagedPackManifest {
  schemaVersion: 1;
  packId: string;
  generatedAt: string;
  licenseTier: LicenseTier;
  sources: Array<{
    name: string;
    source_hash: string;
    status: IngestItemStatus;
    summary?: string;
    needsOcrReason?: string;
  }>;
  counts: {
    monsters: number;
    spells: number;
    items: number;
    journals: number;
  };
}

export interface StagedEntityLine {
  entityType: 'monster' | 'spell' | 'item' | 'journal';
  id: string;
  name: string;
  sourceBook?: string;
  packageId?: string;
  provenance: StagedEntityProvenance;
  reviewStatus?: StagedReviewStatus;
  data: Record<string, unknown>;
}

export interface IngestScanEntry {
  name: string;
  relative_path: string;
  full_path?: string;
  category: AssetCategory;
  extension: string;
  size_bytes: number;
  mime_type: string;
  width?: number;
  height?: number;
  grid_size?: number;
  content?: string;
}

export interface IngestScanResult {
  root_path: string;
  total_files: number;
  total_bytes: number;
  entries: IngestScanEntry[];
}

export interface IngestQueueItem {
  id: string;
  name: string;
  relativePath: string;
  fullPath?: string;
  category: AssetCategory;
  extension: string;
  sizeBytes: number;
  mimeType: string;
  file?: File | Blob;
  status: IngestItemStatus;
  progress: number; // 0 to 100
  message?: string;
  error?: string;
  resultSummary?: string;
  width?: number;
  height?: number;
  gridSize?: number;
  content?: string;
  contentHash?: string;
  checkpointPage?: number;
  totalPages?: number;
  needsOcrReason?: string;
  forceRescan?: boolean;
  durationMs?: number;
}

export interface IngestCategorySummary {
  total: number;
  completed: number;
  failed: number;
}
