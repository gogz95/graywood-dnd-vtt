// frontend/src/lib/network/backendHealth.ts
// Exponential-backoff circuit breaker for core /api/* fetches when the backend (port 4242) is offline.

const BACKOFF_BASE_MS = 5_000;
const BACKOFF_MAX_MS = 60_000;
const DEFAULT_TIMEOUT_MS = 2_500;

let consecutiveFailures = 0;
let nextAllowedProbeAt = 0;

export function isBackendInCooldown(now = Date.now()): boolean {
  return consecutiveFailures > 0 && now < nextAllowedProbeAt;
}

export function getBackendFailureCount(): number {
  return consecutiveFailures;
}

export function recordBackendFailure(now = Date.now()): void {
  consecutiveFailures += 1;
  const backoff = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * Math.pow(2, consecutiveFailures - 1));
  nextAllowedProbeAt = now + backoff;
}

export function recordBackendSuccess(): void {
  consecutiveFailures = 0;
  nextAllowedProbeAt = 0;
}

export function resetBackendHealth(): void {
  recordBackendSuccess();
}

export async function apiFetch(
  input: string | URL,
  init?: RequestInit & { timeoutMs?: number; bypassBackoff?: boolean }
): Promise<Response | null> {
  if (!init?.bypassBackoff && isBackendInCooldown()) {
    return null;
  }
  if (typeof fetch !== 'function') {
    return null;
  }

  const { timeoutMs, bypassBackoff: _bypass, ...rest } = init ?? {};
  const fetchInit: RequestInit = { ...rest };

  if (!fetchInit.signal && typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    fetchInit.signal = AbortSignal.timeout(timeoutMs ?? DEFAULT_TIMEOUT_MS);
  }

  try {
    const res = await fetch(input, fetchInit);
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      recordBackendFailure();
      return null;
    }
    if (res.status === 500) {
      const ct = res.headers?.get?.('content-type') ?? '';
      if (!ct.includes('application/json')) {
        recordBackendFailure();
        return null;
      }
    }
    recordBackendSuccess();
    return res;
  } catch {
    recordBackendFailure();
    return null;
  }
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('online', resetBackendHealth);
}
