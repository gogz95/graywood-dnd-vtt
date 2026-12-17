// frontend/src/lib/canvas/viewportEngine.ts
// Physical TV 1-Inch Scale Calculator & Viewport Zoom Engine

import { safeStorageSetItem } from '../utils/safeStorage';
import {
  clampFinite,
  sanitizeViewportTransform,
  MIN_STORE_ZOOM,
  MAX_STORE_ZOOM,
  MAX_PAN_OFFSET,
} from './viewportMath';

/**
 * Calculates physical pixels-per-inch (PPI) from display resolution and diagonal in inches:
 * PPI = sqrt(width^2 + height^2) / diagonal
 */
export function calculatePhysicalPpi(
  widthPx: number,
  heightPx: number,
  diagonalInches: number
): number {
  if (
    !Number.isFinite(diagonalInches) ||
    !Number.isFinite(widthPx) ||
    !Number.isFinite(heightPx) ||
    diagonalInches <= 0 ||
    widthPx <= 0 ||
    heightPx <= 0
  ) {
    return 96;
  }
  const diagonalPx = Math.sqrt(widthPx * widthPx + heightPx * heightPx);
  return Math.round((diagonalPx / diagonalInches) * 100) / 100;
}

/**
 * Calculates the exact canvas zoom ratio required to render each tactical 5ft grid cell
 * at exactly 1.0 real-world physical inch (25.4mm) on the display glass:
 * Zoom = physicalPpi / gridSize
 */
export function calculateOneInchScaleZoom(
  physicalPpi: number,
  gridSize: number
): number {
  if (!Number.isFinite(gridSize) || gridSize <= 0) return 1.0;
  const ppi = clampFinite(physicalPpi, 20, 400, 96);
  return clampFinite(ppi / gridSize, MIN_STORE_ZOOM, MAX_STORE_ZOOM, 1.0);
}

/**
 * Computes viewport translation so a designated world focal point (e.g. active token)
 * remains stationary at screen center during zoom adjustment:
 */
export function lockViewportToPhysicalScale(
  currentVp: { x: number; y: number; zoom: number },
  screenWidthPx: number,
  screenHeightPx: number,
  physicalPpi: number,
  gridSize: number
): { x: number; y: number; zoom: number } {
  const safeVp = sanitizeViewportTransform(currentVp, { x: 0, y: 0, zoom: 1 });
  const safeWidth = clampFinite(screenWidthPx, 1, 32_768, 1920);
  const safeHeight = clampFinite(screenHeightPx, 1, 32_768, 1080);
  const targetZoom = calculateOneInchScaleZoom(physicalPpi, gridSize);

  // Compute world coordinates at current screen center
  const centerWorldX = (safeWidth * 0.5 - safeVp.x) / safeVp.zoom;
  const centerWorldY = (safeHeight * 0.5 - safeVp.y) / safeVp.zoom;

  // New viewport offsets to keep world center aligned
  const nextX = safeWidth * 0.5 - centerWorldX * targetZoom;
  const nextY = safeHeight * 0.5 - centerWorldY * targetZoom;

  return sanitizeViewportTransform(
    { x: Math.round(nextX), y: Math.round(nextY), zoom: targetZoom },
    safeVp,
    { minZoom: MIN_STORE_ZOOM, maxZoom: MAX_STORE_ZOOM, maxOffset: MAX_PAN_OFFSET }
  );
}

/**
 * Locks viewport to 1-inch physical scale given display pixels-per-inch (PPI).
 * Automatically calculates zoom ratio from active grid size, centers focal point,
 * and updates canvasStore.projectorViewport in real-time.
 */
export function lockToOneInchScale(
  ppi: number,
  currentVp?: { x: number; y: number; zoom: number },
  gridSize?: number,
  screenWidth?: number,
  screenHeight?: number
): { x: number; y: number; zoom: number } {
  const effectivePpi = clampFinite(ppi, 20, 400, 96);
  safeStorageSetItem('vtt_projector_physical_ppi', String(effectivePpi));

  // Fallback defaults for headless / test environments
  let vp: { x: number; y: number; zoom: number } = currentVp ?? { x: 0, y: 0, zoom: 1.0 };
  let gSize = gridSize ?? 60;
  if (!currentVp) {
    try {
      const { canvasStore } = require('../../stores/canvasStore.svelte');
      if (canvasStore?.projectorViewport) {
        vp = canvasStore.projectorViewport;
      }
      gSize = gridSize ?? canvasStore?.gridSize ?? 60;
    } catch {
      // keep default vp
    }
  }

  const w = screenWidth ?? (typeof window !== 'undefined' ? window.innerWidth : 1920);
  const h = screenHeight ?? (typeof window !== 'undefined' ? window.innerHeight : 1080);

  const locked = lockViewportToPhysicalScale(vp, w, h, effectivePpi, gSize);

  try {
    const { canvasStore } = require('../../stores/canvasStore.svelte');
    canvasStore?.setProjectorViewport?.(locked);
  } catch {
    // headless or test fallback
  }

  return locked;
}

