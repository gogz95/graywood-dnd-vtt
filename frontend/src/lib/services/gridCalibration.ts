// src/lib/services/gridCalibration.ts
// 3-Point Calibration Math & Persistent Grid/PPI Calibration Service

import { safeStorageGetItem, safeStorageSetItem } from '../utils/safeStorage';

export interface CalibrationPoints {
  p1: { x: number; y: number };
  p2: { x: number; y: number };
  gridUnitsWide: number;
  gridUnitsHigh: number;
}

export interface GridConfig {
  pixelsPerSquare: number;
  offsetX: number;
  offsetY: number;
  physicalPpi?: number;
  feetPerSquare?: number;
}

export const GRID_CALIBRATION_STORAGE_KEY = 'vtt_grid_calibration_v1';
export const DEFAULT_PHYSICAL_PPI = 96;

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function normalizeGridConfig(raw: Partial<GridConfig>): GridConfig {
  const pixelsPerSquare =
    typeof raw.pixelsPerSquare === 'number' && Number.isFinite(raw.pixelsPerSquare)
      ? clamp(Math.round(raw.pixelsPerSquare), 10, 400)
      : 60;
  const offsetX = typeof raw.offsetX === 'number' && Number.isFinite(raw.offsetX) ? raw.offsetX : 0;
  const offsetY = typeof raw.offsetY === 'number' && Number.isFinite(raw.offsetY) ? raw.offsetY : 0;
  const physicalPpi =
    typeof raw.physicalPpi === 'number' && Number.isFinite(raw.physicalPpi)
      ? clamp(Math.round(raw.physicalPpi), 20, 400)
      : DEFAULT_PHYSICAL_PPI;
  const feetPerSquare =
    typeof raw.feetPerSquare === 'number' && Number.isFinite(raw.feetPerSquare)
      ? clamp(raw.feetPerSquare, 1, 100)
      : 5;

  return { pixelsPerSquare, offsetX, offsetY, physicalPpi, feetPerSquare };
}

export function saveGridCalibration(config: GridConfig, mapId?: string): GridConfig {
  const normalized = normalizeGridConfig(config);
  safeStorageSetItem(GRID_CALIBRATION_STORAGE_KEY, JSON.stringify(normalized));
  if (mapId && mapId.trim().length > 0) {
    safeStorageSetItem(`${GRID_CALIBRATION_STORAGE_KEY}:${mapId.trim()}`, JSON.stringify(normalized));
  }
  if (normalized.physicalPpi !== undefined) {
    safeStorageSetItem('vtt_projector_physical_ppi', String(normalized.physicalPpi));
  }
  return normalized;
}

export function loadGridCalibration(mapId?: string): GridConfig | null {
  const raw =
    (mapId && mapId.trim().length > 0
      ? safeStorageGetItem(`${GRID_CALIBRATION_STORAGE_KEY}:${mapId.trim()}`)
      : null) ?? safeStorageGetItem(GRID_CALIBRATION_STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return normalizeGridConfig(parsed as Partial<GridConfig>);
  } catch {
    return null;
  }
}

export function computeGridCalibration(points: CalibrationPoints): GridConfig {
  const pixelWidth = Math.abs(points.p2.x - points.p1.x);
  const pixelHeight = Math.abs(points.p2.y - points.p1.y);

  const ppx = pixelWidth / Math.max(1, points.gridUnitsWide);
  const ppy = pixelHeight / Math.max(1, points.gridUnitsHigh);
  const pixelsPerSquare = Math.max(10, Math.round((ppx + ppy) / 2));

  const offsetX = points.p1.x % pixelsPerSquare;
  const offsetY = points.p1.y % pixelsPerSquare;

  return { pixelsPerSquare, offsetX, offsetY, physicalPpi: DEFAULT_PHYSICAL_PPI, feetPerSquare: 5 };
}
