// llmGuardrails.ts — Endpoint & Prompt Safety Guardrails for Local Ollama Copilot / Archivist

export const DEFAULT_LLM_ENDPOINT = '/api/proxy/llm';
export const MAX_LLM_PROMPT_CHARS = 4000;
export const ALLOWED_COPILOT_COMMANDS = ['/npc', '/scene', '/trap', '/rule'] as const;

export type EndpointValidationResult =
  | { ok: true; url: string }
  | { ok: false; error: string };

const PRIVATE_LAN_IPV4 =
  /^(127\.\d{1,3}\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})$/;

/**
 * Validates that an LLM endpoint URL targets only the local proxy (`/api/proxy/llm`)
 * or a local/LAN Ollama instance (`http(s)://127.0.0.1|localhost|[::1]|RFC1918`).
 * Blocks SSRF/metadata/javascript schemes and embedded credentials.
 */
export function validateLlmEndpointUrl(rawUrl: string): EndpointValidationResult {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return { ok: true, url: DEFAULT_LLM_ENDPOINT };
  }

  if (trimmed === '/api/proxy/llm' || trimmed.startsWith('/api/proxy/llm?')) {
    return { ok: true, url: trimmed };
  }

  if (trimmed.startsWith('/')) {
    return {
      ok: false,
      error: 'Relative LLM endpoints must use /api/proxy/llm.',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Invalid LLM endpoint URL format.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      ok: false,
      error: `Blocked unsafe protocol "${parsed.protocol}" for LLM endpoint.`,
    };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Credentials are not permitted inside LLM endpoint URLs.' };
  }

  const host = parsed.hostname.toLowerCase();
  if (host.startsWith('169.254.') || host === '0.0.0.0' || host === 'metadata.google.internal') {
    return { ok: false, error: `Blocked restricted metadata/wildcard host "${host}".` };
  }

  const isLocalHost =
    host === 'localhost' ||
    host === '[::1]' ||
    host === '::1' ||
    PRIVATE_LAN_IPV4.test(host);

  if (!isLocalHost) {
    return {
      ok: false,
      error: `Blocked non-local LLM endpoint host "${host}". Configure a localhost or LAN host.`,
    };
  }

  return { ok: true, url: parsed.toString() };
}

/**
 * Enforces prompt size limits and slash-command allowlist before dispatching to Ollama.
 */
export function sanitizeCopilotPrompt(rawPrompt: string):
  | { ok: true; text: string; command: string | null }
  | { ok: false; error: string } {
  const trimmed = (rawPrompt || '').trim();
  if (!trimmed) {
    return { ok: false, error: 'Prompt cannot be empty.' };
  }
  if (trimmed.length > MAX_LLM_PROMPT_CHARS) {
    return {
      ok: false,
      error: `Prompt exceeds ${MAX_LLM_PROMPT_CHARS} character safety limit.`,
    };
  }

  if (trimmed.startsWith('/')) {
    const cmd = trimmed.split(/\s+/)[0].toLowerCase();
    if (!(ALLOWED_COPILOT_COMMANDS as readonly string[]).includes(cmd)) {
      return {
        ok: false,
        error: `Unsupported command "${cmd}". Allowed commands: ${ALLOWED_COPILOT_COMMANDS.join(', ')}.`,
      };
    }
    return { ok: true, text: trimmed, command: cmd };
  }

  return { ok: true, text: trimmed, command: null };
}
