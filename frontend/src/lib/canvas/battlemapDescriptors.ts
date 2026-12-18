// frontend/src/lib/canvas/battlemapDescriptors.ts
// Multi-format battlemap descriptor validation and normalization across raster, video, tiled, and UVTT/vector scenes.

export type BattlemapFormat =
  | 'static_raster'
  | 'animated_video'
  | 'tiled_modular'
  | 'uvtt_vector';

export interface BattlemapGridCalibration {
  pixelsPerSquare: number;
  offsetX: number;
  offsetY: number;
  physicalPpi: number;
  feetPerSquare: number;
}

export interface BattlemapFloorDescriptor {
  id: string;
  name: string;
  elevationFt: number;
  assetUrl: string;
  fogExplored?: string[];
}

export interface BattlemapDescriptorBase {
  schemaVersion: 1;
  id: string;
  name: string;
  format: BattlemapFormat;
  width: number;
  height: number;
  gridCalibration?: BattlemapGridCalibration;
  floors?: BattlemapFloorDescriptor[];
}

export interface StaticRasterBattlemapDescriptor extends BattlemapDescriptorBase {
  format: 'static_raster';
  url: string;
  mimeType?: string;
}

export interface AnimatedVideoBattlemapDescriptor extends BattlemapDescriptorBase {
  format: 'animated_video';
  url: string;
  mimeType: string;
  loop: boolean;
  muted: boolean;
  playbackRate: number;
  posterUrl?: string;
}

export interface TiledModularTileDescriptor {
  id: string;
  url: string;
  x: number;
  y: number;
  width: number;
  height: number;
  zIndex?: number;
  opacity?: number;
}

export interface TiledModularBattlemapDescriptor extends BattlemapDescriptorBase {
  format: 'tiled_modular';
  tileSizePx: number;
  tiles: TiledModularTileDescriptor[];
}

export interface UvttVectorWallDescriptor {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  type: 'wall' | 'door_closed' | 'door_open' | 'window';
}

export interface UvttVectorLightDescriptor {
  id: string;
  x: number;
  y: number;
  range: number;
  color: string;
  intensity: number;
}

export interface UvttVectorPortalDescriptor {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  closed: boolean;
  isSecret: boolean;
}

export interface UvttVectorBattlemapDescriptor extends BattlemapDescriptorBase {
  format: 'uvtt_vector';
  imageUrl?: string;
  pixelsPerGrid: number;
  walls: UvttVectorWallDescriptor[];
  lights: UvttVectorLightDescriptor[];
  portals?: UvttVectorPortalDescriptor[];
}

export type BattlemapDescriptor =
  | StaticRasterBattlemapDescriptor
  | AnimatedVideoBattlemapDescriptor
  | TiledModularBattlemapDescriptor
  | UvttVectorBattlemapDescriptor;

export interface BattlemapDescriptorValidationResult {
  valid: boolean;
  errors: string[];
  descriptor?: BattlemapDescriptor;
}

const VALID_FORMATS = new Set<BattlemapFormat>([
  'static_raster',
  'animated_video',
  'tiled_modular',
  'uvtt_vector',
]);

const VALID_WALL_TYPES = new Set(['wall', 'door_closed', 'door_open', 'window']);

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function isSafeResourceUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('data:text/html')
  ) {
    return false;
  }
  return true;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function inferVideoMimeType(url: string): string {
  if (/\.webm([?#]|$)/i.test(url)) return 'video/webm';
  if (/\.ogg([?#]|$)/i.test(url)) return 'video/ogg';
  return 'video/mp4';
}

function normalizeGridCalibration(
  raw: unknown,
  errors: string[]
): BattlemapGridCalibration | undefined {
  if (raw === undefined) return undefined;
  if (!isPlainObject(raw)) {
    errors.push('gridCalibration must be an object');
    return undefined;
  }
  if (
    typeof raw.pixelsPerSquare !== 'number' ||
    !Number.isFinite(raw.pixelsPerSquare) ||
    raw.pixelsPerSquare <= 0
  ) {
    errors.push('gridCalibration.pixelsPerSquare must be a positive number');
    return undefined;
  }
  const offsetX = raw.offsetX ?? 0;
  const offsetY = raw.offsetY ?? 0;
  if (
    typeof offsetX !== 'number' ||
    !Number.isFinite(offsetX) ||
    typeof offsetY !== 'number' ||
    !Number.isFinite(offsetY)
  ) {
    errors.push('gridCalibration.offsetX and offsetY must be finite numbers');
    return undefined;
  }
  const physicalPpi = raw.physicalPpi ?? 96;
  if (
    typeof physicalPpi !== 'number' ||
    !Number.isFinite(physicalPpi) ||
    physicalPpi < 20 ||
    physicalPpi > 400
  ) {
    errors.push('gridCalibration.physicalPpi must be in [20, 400]');
    return undefined;
  }
  const feetPerSquare = raw.feetPerSquare ?? 5;
  if (
    typeof feetPerSquare !== 'number' ||
    !Number.isFinite(feetPerSquare) ||
    feetPerSquare < 1 ||
    feetPerSquare > 100
  ) {
    errors.push('gridCalibration.feetPerSquare must be in [1, 100]');
    return undefined;
  }

  return {
    pixelsPerSquare: clamp(Math.round(raw.pixelsPerSquare), 10, 400),
    offsetX,
    offsetY,
    physicalPpi: clamp(Math.round(physicalPpi), 20, 400),
    feetPerSquare,
  };
}

export function validateAndNormalizeBattlemapDescriptor(
  raw: unknown
): BattlemapDescriptorValidationResult {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { valid: false, errors: ['Malformed battlemap descriptor JSON'] };
    }
  }

  if (!isPlainObject(parsed)) {
    return { valid: false, errors: ['Battlemap descriptor root must be an object'] };
  }

  const errors: string[] = [];

  if (parsed.schemaVersion !== 1) {
    errors.push('schemaVersion must be 1');
  }
  if (typeof parsed.id !== 'string' || parsed.id.trim().length === 0) {
    errors.push('id must be a non-empty string');
  }
  if (typeof parsed.name !== 'string' || parsed.name.trim().length === 0) {
    errors.push('name must be a non-empty string');
  }
  if (typeof parsed.format !== 'string' || !VALID_FORMATS.has(parsed.format as BattlemapFormat)) {
    errors.push('format must be one of static_raster, animated_video, tiled_modular, uvtt_vector');
  }
  if (typeof parsed.width !== 'number' || !Number.isFinite(parsed.width) || parsed.width <= 0) {
    errors.push('width must be a positive finite number');
  }
  if (typeof parsed.height !== 'number' || !Number.isFinite(parsed.height) || parsed.height <= 0) {
    errors.push('height must be a positive finite number');
  }

  const gridCalibration = normalizeGridCalibration(parsed.gridCalibration, errors);

  let floors: BattlemapFloorDescriptor[] | undefined;
  if (parsed.floors !== undefined) {
    if (!Array.isArray(parsed.floors)) {
      errors.push('floors must be an array');
    } else {
      floors = [];
      parsed.floors.forEach((f, idx) => {
        if (!isPlainObject(f)) {
          errors.push(`floors[${idx}] must be an object`);
          return;
        }
        if (typeof f.id !== 'string' || f.id.trim().length === 0) {
          errors.push(`floors[${idx}].id must be a non-empty string`);
        }
        if (typeof f.name !== 'string' || f.name.trim().length === 0) {
          errors.push(`floors[${idx}].name must be a non-empty string`);
        }
        if (typeof f.elevationFt !== 'number' || !Number.isFinite(f.elevationFt)) {
          errors.push(`floors[${idx}].elevationFt must be a finite number`);
        }
        if (!isSafeResourceUrl(f.assetUrl)) {
          errors.push(`floors[${idx}].assetUrl must be a safe non-empty URL`);
        }
        if (errors.length === 0 && isSafeResourceUrl(f.assetUrl)) {
          floors!.push({
            id: String(f.id),
            name: String(f.name),
            elevationFt: Number(f.elevationFt),
            assetUrl: f.assetUrl,
            fogExplored: Array.isArray(f.fogExplored)
              ? f.fogExplored.filter((c): c is string => typeof c === 'string')
              : undefined,
          });
        }
      });
    }
  }

  const base: Omit<BattlemapDescriptorBase, 'format'> = {
    schemaVersion: 1,
    id: typeof parsed.id === 'string' ? parsed.id.trim() : '',
    name: typeof parsed.name === 'string' ? parsed.name.trim() : '',
    width: typeof parsed.width === 'number' ? parsed.width : 0,
    height: typeof parsed.height === 'number' ? parsed.height : 0,
    ...(gridCalibration ? { gridCalibration } : {}),
    ...(floors ? { floors } : {}),
  };

  let normalized: BattlemapDescriptor | undefined;

  if (parsed.format === 'static_raster') {
    if (!isSafeResourceUrl(parsed.url)) {
      errors.push('static_raster requires a valid, safe url');
    } else if (errors.length === 0) {
      normalized = {
        ...base,
        format: 'static_raster',
        url: parsed.url.trim(),
        ...(typeof parsed.mimeType === 'string' ? { mimeType: parsed.mimeType } : {}),
      };
    }
  } else if (parsed.format === 'animated_video') {
    if (!isSafeResourceUrl(parsed.url)) {
      errors.push('animated_video requires a valid, safe url');
    } else {
      const mimeType =
        typeof parsed.mimeType === 'string' && parsed.mimeType.trim().length > 0
          ? parsed.mimeType.trim()
          : inferVideoMimeType(parsed.url);
      if (!mimeType.toLowerCase().startsWith('video/')) {
        errors.push('animated_video.mimeType must start with video/');
      }
      if (parsed.posterUrl !== undefined && !isSafeResourceUrl(parsed.posterUrl)) {
        errors.push('animated_video.posterUrl is unsafe or invalid');
      }
      const rawRate = parsed.playbackRate ?? 1;
      if (typeof rawRate !== 'number' || !Number.isFinite(rawRate)) {
        errors.push('animated_video.playbackRate must be finite');
      } else if (errors.length === 0) {
        normalized = {
          ...base,
          format: 'animated_video',
          url: parsed.url.trim(),
          mimeType,
          loop: parsed.loop !== undefined ? Boolean(parsed.loop) : true,
          muted: parsed.muted !== undefined ? Boolean(parsed.muted) : true,
          playbackRate: clamp(rawRate, 0.25, 4),
          ...(typeof parsed.posterUrl === 'string' ? { posterUrl: parsed.posterUrl.trim() } : {}),
        };
      }
    }
  } else if (parsed.format === 'tiled_modular') {
    if (
      typeof parsed.tileSizePx !== 'number' ||
      !Number.isFinite(parsed.tileSizePx) ||
      parsed.tileSizePx <= 0
    ) {
      errors.push('tiled_modular.tileSizePx must be a positive number');
    }
    if (!Array.isArray(parsed.tiles) || parsed.tiles.length === 0) {
      errors.push('tiled_modular.tiles must be a non-empty array');
    } else {
      const tiles: TiledModularTileDescriptor[] = [];
      parsed.tiles.forEach((tile, idx) => {
        if (!isPlainObject(tile)) {
          errors.push(`tiles[${idx}] must be an object`);
          return;
        }
        if (typeof tile.id !== 'string' || tile.id.trim().length === 0) {
          errors.push(`tiles[${idx}].id must be a non-empty string`);
        }
        if (!isSafeResourceUrl(tile.url)) {
          errors.push(`tiles[${idx}].url must be a valid safe URL`);
        }
        if (
          typeof tile.x !== 'number' ||
          !Number.isFinite(tile.x) ||
          typeof tile.y !== 'number' ||
          !Number.isFinite(tile.y)
        ) {
          errors.push(`tiles[${idx}].x and y must be finite numbers`);
        }
        if (
          typeof tile.width !== 'number' ||
          !Number.isFinite(tile.width) ||
          tile.width <= 0 ||
          typeof tile.height !== 'number' ||
          !Number.isFinite(tile.height) ||
          tile.height <= 0
        ) {
          errors.push(`tiles[${idx}].width and height must be positive finite numbers`);
        }
        if (errors.length === 0 && isSafeResourceUrl(tile.url)) {
          tiles.push({
            id: String(tile.id).trim(),
            url: tile.url.trim(),
            x: Number(tile.x),
            y: Number(tile.y),
            width: Number(tile.width),
            height: Number(tile.height),
            ...(typeof tile.zIndex === 'number' && Number.isFinite(tile.zIndex)
              ? { zIndex: tile.zIndex }
              : {}),
            ...(typeof tile.opacity === 'number' && Number.isFinite(tile.opacity)
              ? { opacity: clamp(tile.opacity, 0, 1) }
              : {}),
          });
        }
      });
      if (errors.length === 0) {
        normalized = {
          ...base,
          format: 'tiled_modular',
          tileSizePx: Number(parsed.tileSizePx),
          tiles,
        };
      }
    }
  } else if (parsed.format === 'uvtt_vector') {
    if (
      typeof parsed.pixelsPerGrid !== 'number' ||
      !Number.isFinite(parsed.pixelsPerGrid) ||
      parsed.pixelsPerGrid <= 0
    ) {
      errors.push('uvtt_vector.pixelsPerGrid must be a positive number');
    }
    if (parsed.imageUrl !== undefined && !isSafeResourceUrl(parsed.imageUrl)) {
      errors.push('uvtt_vector.imageUrl is invalid or unsafe');
    }
    const walls: UvttVectorWallDescriptor[] = [];
    if (!Array.isArray(parsed.walls)) {
      errors.push('uvtt_vector.walls must be an array');
    } else {
      parsed.walls.forEach((w, idx) => {
        if (!isPlainObject(w)) {
          errors.push(`walls[${idx}] must be an object`);
          return;
        }
        if (
          typeof w.id !== 'string' ||
          w.id.trim().length === 0 ||
          typeof w.x1 !== 'number' ||
          !Number.isFinite(w.x1) ||
          typeof w.y1 !== 'number' ||
          !Number.isFinite(w.y1) ||
          typeof w.x2 !== 'number' ||
          !Number.isFinite(w.x2) ||
          typeof w.y2 !== 'number' ||
          !Number.isFinite(w.y2)
        ) {
          errors.push(`walls[${idx}] has invalid id or coordinates`);
          return;
        }
        const wallType =
          typeof w.type === 'string' && VALID_WALL_TYPES.has(w.type)
            ? (w.type as UvttVectorWallDescriptor['type'])
            : 'wall';
        walls.push({ id: w.id.trim(), x1: w.x1, y1: w.y1, x2: w.x2, y2: w.y2, type: wallType });
      });
    }

    const lights: UvttVectorLightDescriptor[] = [];
    if (!Array.isArray(parsed.lights)) {
      errors.push('uvtt_vector.lights must be an array');
    } else {
      parsed.lights.forEach((l, idx) => {
        if (!isPlainObject(l)) {
          errors.push(`lights[${idx}] must be an object`);
          return;
        }
        if (
          typeof l.id !== 'string' ||
          l.id.trim().length === 0 ||
          typeof l.x !== 'number' ||
          !Number.isFinite(l.x) ||
          typeof l.y !== 'number' ||
          !Number.isFinite(l.y) ||
          typeof l.range !== 'number' ||
          !Number.isFinite(l.range) ||
          l.range <= 0
        ) {
          errors.push(`lights[${idx}] has invalid id, coordinates, or range`);
          return;
        }
        const color =
          typeof l.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(l.color.trim())
            ? l.color.trim()
            : '#fbbf24';
        const rawIntensity = typeof l.intensity === 'number' && Number.isFinite(l.intensity) ? l.intensity : 1;
        lights.push({
          id: l.id.trim(),
          x: l.x,
          y: l.y,
          range: l.range,
          color,
          intensity: clamp(rawIntensity, 0, 2),
        });
      });
    }

    const portals: UvttVectorPortalDescriptor[] = [];
    if (Array.isArray(parsed.portals)) {
      parsed.portals.forEach((p, idx) => {
        if (!isPlainObject(p)) {
          errors.push(`portals[${idx}] must be an object`);
          return;
        }
        if (
          typeof p.id !== 'string' ||
          p.id.trim().length === 0 ||
          typeof p.x1 !== 'number' ||
          !Number.isFinite(p.x1) ||
          typeof p.y1 !== 'number' ||
          !Number.isFinite(p.y1) ||
          typeof p.x2 !== 'number' ||
          !Number.isFinite(p.x2) ||
          typeof p.y2 !== 'number' ||
          !Number.isFinite(p.y2)
        ) {
          errors.push(`portals[${idx}] has invalid id or coordinates`);
          return;
        }
        portals.push({
          id: p.id.trim(),
          x1: p.x1,
          y1: p.y1,
          x2: p.x2,
          y2: p.y2,
          closed: Boolean(p.closed),
          isSecret: Boolean(p.isSecret),
        });
      });
    }

    if (errors.length === 0) {
      normalized = {
        ...base,
        format: 'uvtt_vector',
        ...(typeof parsed.imageUrl === 'string' ? { imageUrl: parsed.imageUrl.trim() } : {}),
        pixelsPerGrid: Number(parsed.pixelsPerGrid),
        walls,
        lights,
        ...(parsed.portals !== undefined ? { portals } : {}),
      };
    }
  }

  if (errors.length > 0 || !normalized) {
    return { valid: false, errors };
  }

  return { valid: true, errors: [], descriptor: normalized };
}
