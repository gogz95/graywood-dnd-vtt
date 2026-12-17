// srdBaseline.ts — Core 5e SRD Baseline Currency, Party Stash & Lore Feature Gate

export const SRD_CURRENCY_KEYS = ['cp', 'sp', 'ep', 'gp', 'pp'] as const;

const LORE_FLAG_KEY = 'vtt_enable_custom_lore';
const PARTY_GOLD_KEY = 'vtt_party_gold_gp';
const PARTY_STASH_KEY = 'vtt_party_stash_items';

export interface PartyStashEntry {
  id: string;
  name: string;
  valueGp: number;
  acquiredAt: number;
}

/**
 * Returns true only when campaign-specific custom lore/currency extensions are explicitly enabled.
 * Always false in `?mode=barebones` and clean pure-5e SRD sessions.
 */
export function isCustomLoreEnabled(): boolean {
  if (typeof window !== 'undefined') {
    const search = window.location.search.toLowerCase();
    if (search.includes('mode=barebones')) return false;
  }
  if (typeof localStorage === 'undefined') return false;
  try {
    return localStorage.getItem(LORE_FLAG_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setCustomLoreEnabled(enabled: boolean): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(LORE_FLAG_KEY, enabled ? 'true' : 'false');
  } catch {
    // ignore storage quota errors
  }
}

export function getPartyGoldGp(defaultGp = 500): number {
  if (typeof localStorage === 'undefined') return defaultGp;
  try {
    const raw = localStorage.getItem(PARTY_GOLD_KEY);
    if (raw === null) return defaultGp;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : defaultGp;
  } catch {
    return defaultGp;
  }
}

export function setPartyGoldGp(gp: number): number {
  const safe = Number.isFinite(gp) ? Math.max(0, Math.floor(gp)) : 0;
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(PARTY_GOLD_KEY, String(safe));
    } catch {
      // ignore storage quota errors
    }
  }
  return safe;
}

export function adjustPartyGoldGp(deltaGp: number, defaultGp = 500): number {
  const current = getPartyGoldGp(defaultGp);
  return setPartyGoldGp(current + Math.trunc(deltaGp));
}

export function getPartyStashItems(): PartyStashEntry[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(PARTY_STASH_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function addPartyStashItem(name: string, valueGp = 0): PartyStashEntry[] {
  const cleanName = String(name || '').trim();
  if (!cleanName) return getPartyStashItems();
  const next: PartyStashEntry[] = [
    {
      id: `stash-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      valueGp: Math.max(0, Number(valueGp) || 0),
      acquiredAt: Date.now(),
    },
    ...getPartyStashItems(),
  ].slice(0, 200);
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(PARTY_STASH_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  }
  return next;
}
