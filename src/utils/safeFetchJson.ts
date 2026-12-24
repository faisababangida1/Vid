export type SafeJsonParseResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };

/**
 * Safely parses a JSON string without throwing uncaught SyntaxError exceptions
 * (such as "Unterminated string in JSON at position ...") on truncated or HTML responses.
 */
export function safeParseJson<T = Record<string, unknown>>(
  rawText: string
): SafeJsonParseResult<T> {
  const trimmed = (rawText || '').trim();
  if (!trimmed) {
    return {
      ok: false,
      error: 'Server returned an empty response. Please try again.',
    };
  }

  try {
    const parsed = JSON.parse(trimmed) as T;
    return { ok: true, data: parsed };
  } catch {
    if (trimmed.startsWith('<!DOCTYPE') || trimmed.startsWith('<html') || trimmed.startsWith('<')) {
      return {
        ok: false,
        error: 'Server returned an unexpected gateway page instead of JSON. Please retry.',
      };
    }
    return {
      ok: false,
      error:
        'Network response was interrupted before completing. Media payloads are streamed via /api/media; please retry.',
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
 * preventing truncated mobile/proxy payloads from ever crashing the studio UI.
 */
export async function safeFetchJson<T = Record<string, unknown>>(
  url: string,
  init?: RequestInit
): Promise<SafeFetchJsonResponse<T>> {
  try {
    const res = await fetch(url, init);
    const rawText = await res.text();
    const parsed = safeParseJson<T>(rawText);

    if (!parsed.ok) {
      return {
        ok: false,
        status: res.status,
        data: null,
        error: parsed.error,
      };
    }

    const maybeErr = (parsed.data as unknown as { error?: unknown })?.error;
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        data: parsed.data,
        error:
          typeof maybeErr === 'string' && maybeErr.trim()
            ? maybeErr.trim()
            : `Request failed with HTTP ${res.status}.`,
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
        error: 'Request canceled.',
      };
    }
    return {
      ok: false,
      status: 0,
      data: null,
      error: err instanceof Error ? err.message : 'Network request failed.',
    };
  }
}
