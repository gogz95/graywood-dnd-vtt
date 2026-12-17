// htmlSanitizer.ts — XSS & URL Sanitization Helpers for Untrusted Markdown/Handout/Wiki Content

const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(raw: string): string {
  return String(raw ?? '').replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

const DATA_IMAGE_SAFE_REGEX = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;

/**
 * Validates and normalizes URLs before placing them into `<a href>` / `<img>` / handout casts.
 * Allows relative paths, `#anchors`, `http://`, `https://`, and safe raster `data:image/*;base64`.
 * Rejects `javascript:`, `vbscript:`, `data:text/html`, and SVG scripts.
 */
export function sanitizeUrl(
  rawUrl: string,
  options: { allowDataImage?: boolean } = {}
): string | null {
  const cleaned = String(rawUrl ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, '')
    .trim();
  if (!cleaned) return null;

  if (
    cleaned.startsWith('/') ||
    cleaned.startsWith('./') ||
    cleaned.startsWith('../') ||
    cleaned.startsWith('#')
  ) {
    if (cleaned.startsWith('//')) return null; // disallow protocol-relative remote redirect
    return cleaned;
  }

  if (options.allowDataImage && DATA_IMAGE_SAFE_REGEX.test(cleaned)) {
    return cleaned;
  }

  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Strips executable HTML elements, inline `on*` event attributes, and unsafe URLs
 * from HTML strings prior to Svelte `{@html ...}` injection.
 */
export function sanitizeRenderedHtml(html: string): string {
  if (!html) return '';
  let safe = html;

  // 1. Remove dangerous container tags and their contents
  safe = safe.replace(
    /<(script|style|iframe|object|embed|svg|math|form|textarea|template)\b[\s\S]*?<\/\1>/gi,
    ''
  );
  // 2. Remove standalone/unclosed dangerous tags
  safe = safe.replace(
    /<\/?(script|style|iframe|object|embed|svg|math|meta|link|base|form)\b[^>]*>/gi,
    ''
  );
  // 3. Remove inline event handlers (onerror=, onclick=, onload=, etc.) inside HTML tags
  safe = safe.replace(
    /<([a-z][a-z0-9:-]*)\b([^>]*)>/gi,
    (_tagFull, tagName: string, attrs: string) => {
      let cleanAttrs = attrs.replace(
        /\s+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi,
        ''
      );
      // 4. Neutralize unsafe href/src attributes inside HTML tags
      cleanAttrs = cleanAttrs.replace(
        /\s+(href|src)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
        (_attrFull, attr: string, q1?: string, q2?: string, q3?: string) => {
          const val = q1 ?? q2 ?? q3 ?? '';
          const checked = sanitizeUrl(val, { allowDataImage: attr.toLowerCase() === 'src' });
          if (!checked) {
            return attr.toLowerCase() === 'href' ? ' href="#"' : ' src=""';
          }
          return ` ${attr}="${escapeHtml(checked)}"`;
        }
      );
      return `<${tagName}${cleanAttrs}>`;
    }
  );

  return safe;
}
