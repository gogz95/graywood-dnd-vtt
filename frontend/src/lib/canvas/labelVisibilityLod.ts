// frontend/src/lib/canvas/labelVisibilityLod.ts
// Role-gated visibility helpers (dm / players / shared-on-reveal) and zoom LOD / text-size clamping.

export type LayerVisibility = 'dm' | 'players' | 'shared' | 'shared-on-reveal';

export interface VisibilityTaggedItem {
  layer?: LayerVisibility;
  visibility?: LayerVisibility;
  revealed?: boolean;
  isSecret?: boolean;
  is_secret?: boolean;
  dmOnly?: boolean;
  dm_only?: boolean;
}

/**
 * Returns true if the item is permitted to render in the requested perspective.
 * Player view fails closed: `dm`, secret flags, and unrevealed `shared-on-reveal` entries are hidden.
 */
export function isVisibleForRole(item: VisibilityTaggedItem, isDmView: boolean): boolean {
  if (isDmView) return true;
  if (item.isSecret || item.is_secret || item.dmOnly || item.dm_only) return false;

  const vis = item.visibility ?? item.layer ?? 'players';
  if (vis === 'dm') return false;
  if (vis === 'shared-on-reveal') return item.revealed === true;
  if (vis === 'players' || vis === 'shared') return true;
  return false;
}

export function filterForRoleView<T extends VisibilityTaggedItem>(
  items: readonly T[],
  isDmView: boolean
): T[] {
  return items.filter((item) => isVisibleForRole(item, isDmView));
}

export function shouldRenderAtZoom(
  zoom: number,
  options?: {
    minZoom?: number;
    maxZoom?: number;
    baseFontSize?: number;
    minScreenPx?: number;
  }
): boolean {
  const z = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  if (options?.minZoom !== undefined && z < options.minZoom) return false;
  if (options?.maxZoom !== undefined && z > options.maxZoom) return false;
  if (options?.baseFontSize !== undefined) {
    const threshold = options.minScreenPx ?? 6;
    if (options.baseFontSize * z < threshold) return false;
  }
  return true;
}

export function computeClampedWorldFontSize(
  baseFontSize: number,
  zoom: number,
  minScreenPx = 9,
  maxScreenPx = 28
): number {
  const z = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const base = Number.isFinite(baseFontSize) && baseFontSize > 0 ? baseFontSize : 18;
  const screenPx = Math.max(minScreenPx, Math.min(maxScreenPx, base * z));
  return Math.max(4, Math.round(screenPx / z));
}

export function computeClampedPinScale(
  zoom: number,
  minScale = 0.65,
  maxScale = 1.5
): number {
  const z = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  return Math.max(minScale, Math.min(maxScale, 1 / z));
}
