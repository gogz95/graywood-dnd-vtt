// frontend/src/lib/audio/soundboardPresets.ts
// Schema-validated versioned JSON soundboard presets and campaign-scoped persistence.

import { safeStorageGetItem, safeStorageSetItem } from '../utils/safeStorage';

export type SoundboardStem = 'sfx' | 'ambience' | 'combatMusic';

export interface SoundboardDuckingConfig {
  enabled: boolean;
  floorRatio?: number;
  durationMs?: number;
  stems?: Array<'ambience' | 'combatMusic'>;
}

export interface SoundboardPadPreset {
  id: string;
  label: string;
  stem: SoundboardStem;
  category?: string;
  hotkey: number | null;
  url: string | null;
  assetId?: string | null;
  procedural: boolean;
  volume?: number;
  loop?: boolean;
  fadeMs?: number;
  ducking?: SoundboardDuckingConfig;
  dmOnly?: boolean;
}

export interface SoundboardPresetV1 {
  schemaVersion: 1;
  id: string;
  name: string;
  campaignId?: string;
  updatedAt: string;
  volumes?: {
    master?: number;
    ambience?: number;
    combatMusic?: number;
    sfx?: number;
  };
  ducking?: {
    enabled: boolean;
    floorRatio: number;
    durationMs: number;
    stems: Array<'ambience' | 'combatMusic'>;
  };
  pads: SoundboardPadPreset[];
}

export interface SoundboardPresetValidationResult {
  valid: boolean;
  errors: string[];
  preset?: SoundboardPresetV1;
}

export const VALID_SOUNDBOARD_STEMS: readonly SoundboardStem[] = ['sfx', 'ambience', 'combatMusic'];
const VALID_DUCK_STEMS = new Set(['ambience', 'combatMusic']);

const PRESET_STORAGE_PREFIX = 'vtt_addon:soundboard:presets:';
const ACTIVE_PRESET_STORAGE_PREFIX = 'vtt_addon:soundboard:active_preset:';
const memoryPresetStore = new Map<string, string>();

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function isSafeAudioUrl(url: string): boolean {
  const trimmed = url.trim().toLowerCase();
  if (!trimmed) return false;
  if (
    trimmed.startsWith('javascript:') ||
    trimmed.startsWith('vbscript:') ||
    trimmed.startsWith('data:text/html')
  ) {
    return false;
  }
  return true;
}

function validateDuckingBlock(
  raw: unknown,
  path: string,
  errors: string[],
  requireFull: boolean
): void {
  if (!isPlainObject(raw)) {
    errors.push(`${path} must be an object`);
    return;
  }
  if (typeof raw.enabled !== 'boolean') {
    errors.push(`${path}.enabled must be a boolean`);
  }
  if (raw.floorRatio !== undefined || requireFull) {
    if (
      typeof raw.floorRatio !== 'number' ||
      !Number.isFinite(raw.floorRatio) ||
      raw.floorRatio <= 0 ||
      raw.floorRatio > 1
    ) {
      errors.push(`${path}.floorRatio must be in (0, 1]`);
    }
  }
  if (raw.durationMs !== undefined || requireFull) {
    if (
      typeof raw.durationMs !== 'number' ||
      !Number.isFinite(raw.durationMs) ||
      raw.durationMs < 50 ||
      raw.durationMs > 30_000
    ) {
      errors.push(`${path}.durationMs must be in [50, 30000]`);
    }
  }
  if (raw.stems !== undefined || requireFull) {
    if (
      !Array.isArray(raw.stems) ||
      raw.stems.length === 0 ||
      raw.stems.some((s) => typeof s !== 'string' || !VALID_DUCK_STEMS.has(s))
    ) {
      errors.push(`${path}.stems must be a non-empty subset of ['ambience', 'combatMusic']`);
    }
  }
}

export function validateSoundboardPreset(raw: unknown): SoundboardPresetValidationResult {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { valid: false, errors: ['Malformed soundboard preset JSON'] };
    }
  }

  if (!isPlainObject(parsed)) {
    return { valid: false, errors: ['Soundboard preset root must be a JSON object'] };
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
  if (typeof parsed.updatedAt !== 'string' || Number.isNaN(Date.parse(parsed.updatedAt))) {
    errors.push('updatedAt must be a valid ISO timestamp');
  }

  if (parsed.volumes !== undefined) {
    if (!isPlainObject(parsed.volumes)) {
      errors.push('volumes must be an object');
    } else {
      for (const bus of ['master', 'ambience', 'combatMusic', 'sfx'] as const) {
        const v = parsed.volumes[bus];
        if (v !== undefined && (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1)) {
          errors.push(`volumes.${bus} must be a finite number in [0, 1]`);
        }
      }
    }
  }

  if (parsed.ducking !== undefined) {
    validateDuckingBlock(parsed.ducking, 'ducking', errors, true);
  }

  if (!Array.isArray(parsed.pads)) {
    errors.push('pads must be an array');
  } else {
    parsed.pads.forEach((pad, idx) => {
      if (!isPlainObject(pad)) {
        errors.push(`pads[${idx}] must be an object`);
        return;
      }
      if (typeof pad.id !== 'string' || pad.id.trim().length === 0) {
        errors.push(`pads[${idx}].id must be a non-empty string`);
      }
      if (typeof pad.label !== 'string' || pad.label.trim().length === 0) {
        errors.push(`pads[${idx}].label must be a non-empty string`);
      }
      if (!VALID_SOUNDBOARD_STEMS.includes(pad.stem as SoundboardStem)) {
        errors.push(`pads[${idx}].stem must be one of ${VALID_SOUNDBOARD_STEMS.join(', ')}`);
      }
      if (
        pad.hotkey !== null &&
        (typeof pad.hotkey !== 'number' || !Number.isInteger(pad.hotkey) || pad.hotkey < 1 || pad.hotkey > 9)
      ) {
        errors.push(`pads[${idx}].hotkey must be null or integer 1..9`);
      }
      if (pad.url !== null && (typeof pad.url !== 'string' || !isSafeAudioUrl(pad.url))) {
        errors.push(`pads[${idx}].url must be null or a safe audio URL`);
      }
      if (
        pad.assetId !== undefined &&
        pad.assetId !== null &&
        (typeof pad.assetId !== 'string' || pad.assetId.trim().length === 0)
      ) {
        errors.push(`pads[${idx}].assetId must be null or a non-empty string`);
      }
      if (typeof pad.procedural !== 'boolean') {
        errors.push(`pads[${idx}].procedural must be a boolean`);
      }
      if (
        pad.volume !== undefined &&
        (typeof pad.volume !== 'number' || !Number.isFinite(pad.volume) || pad.volume < 0 || pad.volume > 1)
      ) {
        errors.push(`pads[${idx}].volume must be in [0, 1]`);
      }
      if (pad.loop !== undefined && typeof pad.loop !== 'boolean') {
        errors.push(`pads[${idx}].loop must be a boolean`);
      }
      if (
        pad.fadeMs !== undefined &&
        (typeof pad.fadeMs !== 'number' || !Number.isFinite(pad.fadeMs) || pad.fadeMs < 0 || pad.fadeMs > 15_000)
      ) {
        errors.push(`pads[${idx}].fadeMs must be in [0, 15000]`);
      }
      if (pad.dmOnly !== undefined && typeof pad.dmOnly !== 'boolean') {
        errors.push(`pads[${idx}].dmOnly must be a boolean`);
      }
      if (pad.ducking !== undefined) {
        validateDuckingBlock(pad.ducking, `pads[${idx}].ducking`, errors, false);
      }
    });
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: [],
    preset: parsed as unknown as SoundboardPresetV1,
  };
}

function sanitizeCampaignSlug(campaignId?: string): string {
  const cleaned = (campaignId || 'default').replace(/[^a-zA-Z0-9._-]/g, '_');
  return cleaned || 'default';
}

export function getSoundboardPresetStorageKey(campaignId?: string): string {
  return `${PRESET_STORAGE_PREFIX}${sanitizeCampaignSlug(campaignId)}`;
}

export function getActiveSoundboardPresetKey(campaignId?: string): string {
  return `${ACTIVE_PRESET_STORAGE_PREFIX}${sanitizeCampaignSlug(campaignId)}`;
}

function readPersistedString(key: string): string | null {
  return safeStorageGetItem(key) ?? memoryPresetStore.get(key) ?? null;
}

function writePersistedString(key: string, value: string): void {
  memoryPresetStore.set(key, value);
  safeStorageSetItem(key, value);
}

export function loadCampaignSoundboardPresets(campaignId?: string): SoundboardPresetV1[] {
  const key = getSoundboardPresetStorageKey(campaignId);
  const raw = readPersistedString(key);
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    const valid: SoundboardPresetV1[] = [];
    for (const item of arr) {
      const res = validateSoundboardPreset(item);
      if (res.valid && res.preset) {
        valid.push(res.preset);
      }
    }
    return valid;
  } catch {
    return [];
  }
}

export function saveCampaignSoundboardPreset(
  preset: SoundboardPresetV1,
  campaignId?: string
): { saved: boolean; errors: string[] } {
  const check = validateSoundboardPreset(preset);
  if (!check.valid || !check.preset) {
    return { saved: false, errors: check.errors };
  }
  const resolvedCampaignId = campaignId || check.preset.campaignId || 'default';
  const normalized: SoundboardPresetV1 = {
    ...check.preset,
    campaignId: resolvedCampaignId,
  };
  const key = getSoundboardPresetStorageKey(resolvedCampaignId);
  const existing = loadCampaignSoundboardPresets(resolvedCampaignId).filter(
    (p) => p.id !== normalized.id
  );
  const next = [normalized, ...existing].slice(0, 32);
  writePersistedString(key, JSON.stringify(next));
  writePersistedString(getActiveSoundboardPresetKey(resolvedCampaignId), normalized.id);
  return { saved: true, errors: [] };
}

export function deleteCampaignSoundboardPreset(presetId: string, campaignId?: string): boolean {
  const key = getSoundboardPresetStorageKey(campaignId);
  const existing = loadCampaignSoundboardPresets(campaignId);
  const next = existing.filter((p) => p.id !== presetId);
  if (next.length === existing.length) return false;
  writePersistedString(key, JSON.stringify(next));
  return true;
}

export function serializeSoundboardPreset(preset: SoundboardPresetV1): string {
  return JSON.stringify(preset, null, 2);
}

export function stripDmOnlyPresetPads(preset: SoundboardPresetV1): SoundboardPresetV1 {
  return {
    ...preset,
    pads: preset.pads.filter((p) => !p.dmOnly),
  };
}
