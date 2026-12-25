export type SafeJsonParseResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };

export interface SafeParseJsonContext {
  status?: number;
  url?: string;
  contentType?: string | null;
}

function extractHtmlTitle(html: string): string {
  const m = /<title[^>]*>([^<]{1,120})<\/title>/i.exec(html);
  return m ? m[1].replace(/\s+/g, ' ').trim() : '';
}

function cleanSnippet(raw: string, maxLen = 140): string {
  return raw
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function formatEndpointPrefix(ctx?: SafeParseJsonContext): string {
  const parts: string[] = [];
  if (typeof ctx?.status === 'number' && ctx.status > 0) {
    parts.push(`HTTP ${ctx.status}`);
  }
  if (ctx?.url) {
    parts.push(ctx.url);
  }
  return parts.length > 0 ? `${parts.join(' ')}: ` : '';
}

/**
 * Safely parses a JSON string without throwing uncaught SyntaxError exceptions,
 * surfacing the real HTTP status, endpoint, HTML fallback reason, or raw text snippet.
 */
export function safeParseJson<T = Record<string, unknown>>(
  rawText: string,
  context?: SafeParseJsonContext
): SafeJsonParseResult<T> {
  const prefix = formatEndpointPrefix(context);
  const trimmed = (rawText || '').trim();
  if (!trimmed) {
    return {
      ok: false,
      error: `${prefix}Server returned an empty response.`,
    };
  }

  try {
    const parsed = JSON.parse(trimmed) as T;
    return { ok: true, data: parsed };
  } catch {
    const looksHtml =
      trimmed.startsWith('<!DOCTYPE') ||
      trimmed.startsWith('<html') ||
      trimmed.startsWith('<HTML') ||
      trimmed.startsWith('<') ||
      Boolean(context?.contentType && /text\/html/i.test(context.contentType));

    if (looksHtml) {
      const title = extractHtmlTitle(trimmed);
      const titleHint = title ? ` ("${title}")` : '';
      return {
        ok: false,
        error: `${prefix}Server returned HTML instead of JSON${titleHint}. Verify /api/* serverless routing is deployed.`,
      };
    }

    const snippet = cleanSnippet(trimmed, 140);
    return {
      ok: false,
      error: snippet
        ? `${prefix}Invalid JSON response — ${snippet}`
        : `${prefix}Server returned an unreadable non-JSON response.`,
    };
  }
}

export interface SafeFetchJsonResponse<T> {
  ok: boolean;
  status: number;
  data: T | null;
  error?: string;
}

/**
 * Fetches an API endpoint and parses JSON defensively via `res.text()` + `safeParseJson`,
 * returning exact HTTP status, endpoint path, and server error message on any failure.
 */
export async function safeFetchJson<T = Record<string, unknown>>(
  url: string,
  init?: RequestInit
): Promise<SafeFetchJsonResponse<T>> {
  try {
    const res = await fetch(url, init);
    const contentType = res.headers.get('content-type');
    const rawText = await res.text();
    const parsed = safeParseJson<T>(rawText, {
      status: res.status,
      url,
      contentType,
    });

    if (!parsed.ok) {
      return {
        ok: false,
        status: res.status,
        data: null,
        error: parsed.error,
      };
    }

    const payload = parsed.data as unknown as {
      error?: unknown;
      message?: unknown;
      detail?: unknown;
    };
    const serverMsg =
      (typeof payload?.error === 'string' && payload.error.trim()) ||
      (typeof payload?.message === 'string' && payload.message.trim()) ||
      (typeof payload?.detail === 'string' && payload.detail.trim()) ||
      '';

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        data: parsed.data,
        error: serverMsg
          ? `HTTP ${res.status} (${url}): ${serverMsg}`
          : `HTTP ${res.status} (${url}): Request failed.`,
      };
    }

    return {
      ok: true,
      status: res.status,
      data: parsed.data,
    };
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'AbortError') {
      return {
        ok: false,
        status: 0,
        data: null,
        error: `Request canceled (${url}).`,
      };
    }
    return {
      ok: false,
      status: 0,
      data: null,
      error:
        err instanceof Error
          ? `Network error calling ${url}: ${err.message}`
          : `Network error calling ${url}.`,
    };
  }
}
