import type { Page, Request, Route } from '@playwright/test';

export interface ApiMockStaticResponse {
  status?: number;
  body?: unknown;
  contentType?: string;
  headers?: Record<string, string>;
}

export type ApiRouteHandler =
  | ApiMockStaticResponse
  | ((route: Route, request: Request) => Promise<void> | void);

export interface RecordedApiRequest {
  method: string;
  url: string;
  pathname: string;
  postData: string | null;
}

export interface ApiMockController {
  requests: RecordedApiRequest[];
  restore: () => Promise<void>;
}

export function isLiveBackendEnabled(): boolean {
  const flag = process.env.VTT_LIVE_BACKEND;
  return flag === '1' || flag?.toLowerCase() === 'true';
}

export const DEFAULT_API_STUBS: Readonly<Record<string, ApiMockStaticResponse>> = {
  '/api/plugins/external': { body: [] },
  '/api/campaign/time': { body: { seconds: 0 } },
  '/api/campaign/time/advance': { body: { ok: true, seconds: 0 } },
  '/api/scene/curtain': { body: { ok: true, visible: false } },
  '/api/lore/search': { body: { results: [] } },
  '/api/characters/roster': { body: [] },
  '/api/compendium/items': { body: [] },
  '/api/campaign/assets': { body: [] },
  '/api/companion/status': { body: { online: false, clients: 0 } },
};

function findMatchingHandler(
  pathname: string,
  table: Readonly<Record<string, ApiRouteHandler>>
): ApiRouteHandler | undefined {
  if (pathname in table) {
    return table[pathname];
  }
  const prefixMatch = Object.keys(table)
    .filter((pattern) => pathname.startsWith(pattern))
    .sort((a, b) => b.length - a.length)[0];
  return prefixMatch ? table[prefixMatch] : undefined;
}

/**
 * Intercepts `**\/api/**` requests with deterministic JSON stubs unless `VTT_LIVE_BACKEND` is enabled.
 */
export async function installApiMocks(
  page: Page,
  overrides: Record<string, ApiRouteHandler> = {},
  options: {
    passthroughLive?: boolean;
    passthroughUnmatched?: boolean;
    fallbackStatus?: number;
  } = {}
): Promise<ApiMockController> {
  const {
    passthroughLive = true,
    passthroughUnmatched = false,
    fallbackStatus = 200,
  } = options;

  if (passthroughLive && isLiveBackendEnabled()) {
    return {
      requests: [],
      restore: async () => {},
    };
  }

  const requests: RecordedApiRequest[] = [];
  const routePattern = '**/api/**';

  const handler = async (route: Route, request: Request): Promise<void> => {
    const urlStr = request.url();
    let pathname = urlStr;
    try {
      pathname = new URL(urlStr).pathname;
    } catch {
      // Keep raw URL when unparseable
    }

    requests.push({
      method: request.method(),
      url: urlStr,
      pathname,
      postData: request.postData(),
    });

    const match =
      findMatchingHandler(pathname, overrides) ??
      findMatchingHandler(pathname, DEFAULT_API_STUBS);

    if (typeof match === 'function') {
      await match(route, request);
      return;
    }

    if (match) {
      const contentType = match.contentType ?? 'application/json';
      const body =
        match.body === undefined
          ? ''
          : typeof match.body === 'string'
            ? match.body
            : JSON.stringify(match.body);
      await route.fulfill({
        status: match.status ?? 200,
        contentType,
        headers: match.headers,
        body,
      });
      return;
    }

    if (passthroughUnmatched) {
      await route.continue();
      return;
    }

    await route.fulfill({
      status: fallbackStatus,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true }),
    });
  };

  await page.route(routePattern, handler);

  return {
    requests,
    restore: async () => {
      if (!page.isClosed()) {
        await page.unroute(routePattern, handler).catch(() => {});
      }
    },
  };
}
