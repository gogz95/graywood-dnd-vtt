// frontend/src/lib/canvas/viewportMath.ts
// Finite, bounded viewport transform helpers shared across canvas, stores, and projector sync.

export const MIN_CANVAS_ZOOM = 0.25;
export const MAX_CANVAS_ZOOM = 4.0;
export const MIN_STORE_ZOOM = 0.05;
export const MAX_STORE_ZOOM = 20.0;
export const MAX_PAN_OFFSET = 100_000;

export interface ViewportBounds {
  minZoom?: number;
  maxZoom?: number;
  maxOffset?: number;
}

export function clampFinite(
  val: unknown,
  min: number,
  max: number,
  fallback: number
): number {
  const safeFallback = Number.isFinite(fallback)
    ? Math.max(min, Math.min(max, fallback))
    : min;
  if (typeof val !== 'number' || !Number.isFinite(val)) {
    return safeFallback;
  }
  return Math.max(min, Math.min(max, val));
}

export function sanitizeViewportTransform(
  vp: Partial<{ x: number; y: number; zoom: number }> | null | undefined,
  fallback: { x: number; y: number; zoom: number },
  bounds?: ViewportBounds
): { x: number; y: number; zoom: number } {
  const minZoom = bounds?.minZoom ?? MIN_STORE_ZOOM;
  const maxZoom = bounds?.maxZoom ?? MAX_STORE_ZOOM;
  const maxOffset = bounds?.maxOffset ?? MAX_PAN_OFFSET;

  const safeFallback = {
    x: clampFinite(fallback?.x, -maxOffset, maxOffset, 0),
    y: clampFinite(fallback?.y, -maxOffset, maxOffset, 0),
    zoom: clampFinite(fallback?.zoom, minZoom, maxZoom, 1),
  };

  if (!vp || typeof vp !== 'object') {
    return safeFallback;
  }

  return {
    x: clampFinite(vp.x, -maxOffset, maxOffset, safeFallback.x),
    y: clampFinite(vp.y, -maxOffset, maxOffset, safeFallback.y),
    zoom: clampFinite(vp.zoom, minZoom, maxZoom, safeFallback.zoom),
  };
}

export function computeScreenToWorld(
  screenX: number,
  screenY: number,
  rectLeft: number,
  rectTop: number,
  viewport: { x: number; y: number; zoom: number }
): { wx: number; wy: number } {
  if (
    !Number.isFinite(screenX) ||
    !Number.isFinite(screenY) ||
    !Number.isFinite(rectLeft) ||
    !Number.isFinite(rectTop)
  ) {
    return { wx: 0, wy: 0 };
  }

  const safeVp = sanitizeViewportTransform(viewport, { x: 0, y: 0, zoom: 1 });
  const wx = (screenX - rectLeft - safeVp.x) / safeVp.zoom;
  const wy = (screenY - rectTop - safeVp.y) / safeVp.zoom;

  return {
    wx: Number.isFinite(wx) ? wx : 0,
    wy: Number.isFinite(wy) ? wy : 0,
  };
}

export function computeWheelZoomViewport(
  current: { x: number; y: number; zoom: number },
  deltaY: number,
  cursorOffsetX: number,
  cursorOffsetY: number,
  bounds?: ViewportBounds
): { x: number; y: number; zoom: number } {
  const minZoom = bounds?.minZoom ?? MIN_CANVAS_ZOOM;
  const maxZoom = bounds?.maxZoom ?? MAX_CANVAS_ZOOM;
  const maxOffset = bounds?.maxOffset ?? MAX_PAN_OFFSET;

  const safe = sanitizeViewportTransform(
    current,
    { x: 0, y: 0, zoom: 1 },
    { minZoom, maxZoom, maxOffset }
  );

  if (!Number.isFinite(deltaY) || deltaY === 0) {
    return safe;
  }

  const factor = deltaY < 0 ? 1.1 : 0.9;
  const nextZoom = clampFinite(safe.zoom * factor, minZoom, maxZoom, safe.zoom);

  if (!Number.isFinite(cursorOffsetX) || !Number.isFinite(cursorOffsetY)) {
    return { x: safe.x, y: safe.y, zoom: nextZoom };
  }

  const wx = (cursorOffsetX - safe.x) / safe.zoom;
  const wy = (cursorOffsetY - safe.y) / safe.zoom;
  const nextX = cursorOffsetX - wx * nextZoom;
  const nextY = cursorOffsetY - wy * nextZoom;

  return sanitizeViewportTransform(
    { x: nextX, y: nextY, zoom: nextZoom },
    safe,
    { minZoom, maxZoom, maxOffset }
  );
}
