// frontend/src/lib/utils/safeStorage.ts
// Versioned, corruption-resistant localStorage helpers with QuotaExceededError handling.

const warnedQuotaKeys = new Set<string>();

export function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { name?: unknown; code?: unknown };
  return (
    candidate.name === 'QuotaExceededError' ||
    candidate.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    candidate.code === 22 ||
    candidate.code === 1014
  );
}

export function safeStorageGetItem(key: string): string | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function safeStorageSetItem(
  key: string,
  value: string
): { ok: boolean; quotaExceeded: boolean } {
  if (typeof localStorage === 'undefined') {
    return { ok: false, quotaExceeded: false };
  }
  try {
    localStorage.setItem(key, value);
    warnedQuotaKeys.delete(key);
    return { ok: true, quotaExceeded: false };
  } catch (err) {
    const quotaExceeded = isQuotaExceededError(err);
    if (quotaExceeded && !warnedQuotaKeys.has(key)) {
      warnedQuotaKeys.add(key);
      console.warn(`[safeStorage] QuotaExceededError writing "${key}"; continuing in-memory.`);
    }
    return { ok: false, quotaExceeded };
  }
}

export function safeStorageRemoveItem(key: string): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    localStorage.removeItem(key);
    warnedQuotaKeys.delete(key);
    return true;
  } catch {
    return false;
  }
}

export function readVersionedStorage<T>(
  key: string,
  opts: {
    schemaVersion: number;
    fallback: () => T;
    parse: (raw: unknown, fromVersion: number) => T | null;
  }
): { value: T; migrated: boolean; fellBack: boolean } {
  const raw = safeStorageGetItem(key);
  if (!raw) {
    return { value: opts.fallback(), migrated: false, fellBack: false };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { value: opts.fallback(), migrated: false, fellBack: true };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { value: opts.fallback(), migrated: false, fellBack: true };
  }

  const record = parsed as Record<string, unknown>;
  const fromVersion =
    typeof record.schemaVersion === 'number' &&
    Number.isInteger(record.schemaVersion) &&
    record.schemaVersion >= 0
      ? record.schemaVersion
      : 0;

  if (fromVersion > opts.schemaVersion) {
    return { value: opts.fallback(), migrated: false, fellBack: true };
  }

  try {
    const value = opts.parse(record, fromVersion);
    if (value === null) {
      return { value: opts.fallback(), migrated: false, fellBack: true };
    }
    return {
      value,
      migrated: fromVersion < opts.schemaVersion,
      fellBack: false,
    };
  } catch {
    return { value: opts.fallback(), migrated: false, fellBack: true };
  }
}

export function writeVersionedStorage<T extends Record<string, unknown>>(
  key: string,
  schemaVersion: number,
  data: T
): { ok: boolean; quotaExceeded: boolean } {
  try {
    const serialized = JSON.stringify({ ...data, schemaVersion });
    return safeStorageSetItem(key, serialized);
  } catch {
    return { ok: false, quotaExceeded: false };
  }
}

export function readVersionedList<T>(
  key: string,
  opts: {
    schemaVersion: number;
    parseItem: (raw: unknown) => T | null;
  }
): { items: T[]; migrated: boolean; fellBack: boolean } {
  const raw = safeStorageGetItem(key);
  if (!raw) {
    return { items: [], migrated: false, fellBack: false };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { items: [], migrated: false, fellBack: true };
  }

  let rawItems: unknown[] | null = null;
  let fromVersion = 0;

  if (Array.isArray(parsed)) {
    rawItems = parsed;
    fromVersion = 0;
  } else if (parsed && typeof parsed === 'object') {
    const record = parsed as Record<string, unknown>;
    fromVersion =
      typeof record.schemaVersion === 'number' &&
      Number.isInteger(record.schemaVersion) &&
      record.schemaVersion >= 0
        ? record.schemaVersion
        : 0;

    if (fromVersion > opts.schemaVersion) {
      return { items: [], migrated: false, fellBack: true };
    }
    if (Array.isArray(record.items)) {
      rawItems = record.items;
    }
  }

  if (!rawItems) {
    return { items: [], migrated: false, fellBack: true };
  }

  const items: T[] = [];
  for (const entry of rawItems) {
    try {
      const item = opts.parseItem(entry);
      if (item !== null) {
        items.push(item);
      }
    } catch {
      // Skip malformed entry
    }
  }

  return {
    items,
    migrated: fromVersion < opts.schemaVersion,
    fellBack: false,
  };
}

export function writeVersionedList<T>(
  key: string,
  schemaVersion: number,
  items: T[]
): { ok: boolean; quotaExceeded: boolean } {
  try {
    const serialized = JSON.stringify({ schemaVersion, items });
    return safeStorageSetItem(key, serialized);
  } catch {
    return { ok: false, quotaExceeded: false };
  }
}
