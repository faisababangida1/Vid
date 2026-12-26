import { isE2bConfigured } from './e2bAdapter';
import { isNimbleConfigured } from './nimbleAdapter';
import { getS3StorageConfig, pingYandexS3 } from './storageAdapter';
import { isTelnyxConfigured } from './telnyxVoiceAdapter';
import {
  VOYAGE_EMBEDDING_MODEL,
  isVoyageConfigured,
  isYandexPostgresConfigured,
  pingYandexPostgres,
} from './vaultStoreAdapter';

export interface ConnectionProbeResult {
  id:
    | 'gemini'
    | 'yandex_postgres'
    | 'yandex_s3'
    | 'voyage'
    | 'e2b'
    | 'nimble'
    | 'telnyx';
  label: string;
  status: 'ok' | 'error' | 'fallback';
  latencyMs: number;
  detail: string;
}

function sanitizeErrorDetail(raw: unknown, fallback: string): string {
  const msg = raw instanceof Error ? raw.message : String(raw || fallback);
  // Strip any accidental bearer/key/connection-string fragments
  return (
    msg
      .replace(/Bearer\s+[^\s]+/gi, 'Bearer [redacted]')
      .replace(/Basic\s+[^\s]+/gi, 'Basic [redacted]')
      .replace(/postgres(?:ql)?:\/\/[^\s]+/gi, '[redacted-db-url]')
      .replace(/AIza[0-9A-Za-z_-]{10,}/g, '[redacted-key]')
      .slice(0, 160) || fallback
  );
}

async function extractUpstreamError(resp: globalThis.Response): Promise<string> {
  try {
    const raw = (await resp.text()).trim();
    if (!raw) return '';
    try {
      const parsed = JSON.parse(raw) as {
        error?: { message?: string } | string;
        message?: string;
        detail?: string | Array<{ msg?: string; message?: string; loc?: Array<string | number> }> | Record<string, unknown>;
        errors?: Array<{ detail?: string; title?: string; message?: string }>;
      };
      const detailText =
        typeof parsed.detail === 'string'
          ? parsed.detail
          : Array.isArray(parsed.detail)
            ? parsed.detail
                .map((d) => {
                  const loc = Array.isArray(d.loc) ? d.loc.join('.') : '';
                  const m = d.msg || d.message || JSON.stringify(d);
                  return loc ? `${loc}: ${m}` : m;
                })
                .join('; ')
            : parsed.detail && typeof parsed.detail === 'object'
              ? JSON.stringify(parsed.detail)
              : '';
      const candidate =
        (typeof parsed.error === 'string' ? parsed.error : parsed.error?.message) ||
        parsed.message ||
        detailText ||
        parsed.errors?.[0]?.detail ||
        parsed.errors?.[0]?.message ||
        parsed.errors?.[0]?.title ||
        '';
      if (candidate) return sanitizeErrorDetail(candidate, '');
    } catch {
      // Plain text or HTML upstream error body
    }
    return sanitizeErrorDetail(raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(), '');
  } catch {
    return '';
  }
}

async function pingGemini(): Promise<ConnectionProbeResult> {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) {
    return {
      id: 'gemini',
      label: 'Gemini API',
      status: 'error',
      latencyMs: 0,
      detail: 'Missing GEMINI_API_KEY in server environment variables — set GEMINI_API_KEY in Vercel/server env to enable AI directing, Omni video, and TTS.',
    };
  }
  const started = Date.now();
  try {
    const resp = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', {
      method: 'GET',
      headers: { 'x-goog-api-key': key },
      signal: AbortSignal.timeout(5_000),
    });
    const latencyMs = Date.now() - started;
    if (resp.ok) {
      return {
        id: 'gemini',
        label: 'Gemini API',
        status: 'ok',
        latencyMs,
        detail: 'Gemini v1beta endpoint reachable and authenticated.',
      };
    }
    const reason = await extractUpstreamError(resp);
    return {
      id: 'gemini',
      label: 'Gemini API',
      status: 'error',
      latencyMs,
      detail: reason
        ? `Gemini HTTP ${resp.status}: ${reason}`
        : `Gemini returned HTTP ${resp.status} — verify GEMINI_API_KEY.`,
    };
  } catch (err) {
    return {
      id: 'gemini',
      label: 'Gemini API',
      status: 'error',
      latencyMs: Date.now() - started,
      detail: sanitizeErrorDetail(err, 'Failed to reach Gemini API.'),
    };
  }
}

async function pingYandexDb(): Promise<ConnectionProbeResult> {
  if (!isYandexPostgresConfigured()) {
    return {
      id: 'yandex_postgres',
      label: 'Yandex PostgreSQL',
      status: 'fallback',
      latencyMs: 0,
      detail: 'YANDEX_DATABASE_URL is not set — Brand Vault persisted via local store + browser IndexedDB.',
    };
  }
  const res = await pingYandexPostgres();
  return {
    id: 'yandex_postgres',
    label: 'Yandex PostgreSQL',
    status: res.ok ? 'ok' : 'error',
    latencyMs: res.latencyMs,
    detail: res.detail,
  };
}

async function pingYandexBucket(): Promise<ConnectionProbeResult> {
  if (!getS3StorageConfig().configured) {
    return {
      id: 'yandex_s3',
      label: 'Yandex S3 Storage',
      status: 'fallback',
      latencyMs: 0,
      detail: 'YANDEX_S3_* keys are not set — using local asset storage + browser IndexedDB.',
    };
  }
  const res = await pingYandexS3();
  return {
    id: 'yandex_s3',
    label: 'Yandex S3 Storage',
    status: res.ok ? 'ok' : 'error',
    latencyMs: res.latencyMs,
    detail: res.detail,
  };
}

async function pingVoyage(): Promise<ConnectionProbeResult> {
  const key = process.env.VOYAGE_API_KEY?.trim();
  if (!key || !isVoyageConfigured()) {
    return {
      id: 'voyage',
      label: 'Voyage AI',
      status: 'fallback',
      latencyMs: 0,
      detail: 'VOYAGE_API_KEY is not set — using local cosine embeddings.',
    };
  }
  const started = Date.now();
  try {
    const resp = await fetch('https://api.voyageai.com/v1/embeddings', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model: VOYAGE_EMBEDDING_MODEL,
        input: ['pulsecut health check'],
      }),
      signal: AbortSignal.timeout(5_000),
    });
    const latencyMs = Date.now() - started;
    if (resp.ok) {
      return {
        id: 'voyage',
        label: 'Voyage AI',
        status: 'ok',
        latencyMs,
        detail: `Voyage embeddings live (${VOYAGE_EMBEDDING_MODEL}).`,
      };
    }
    const reason = await extractUpstreamError(resp);
    return {
      id: 'voyage',
      label: 'Voyage AI',
      status: 'error',
      latencyMs,
      detail: reason
        ? `Voyage AI HTTP ${resp.status}: ${reason}`
        : `Voyage AI returned HTTP ${resp.status} — verify VOYAGE_API_KEY.`,
    };
  } catch (err) {
    return {
      id: 'voyage',
      label: 'Voyage AI',
      status: 'error',
      latencyMs: Date.now() - started,
      detail: sanitizeErrorDetail(err, 'Failed to reach Voyage AI.'),
    };
  }
}

async function pingE2b(): Promise<ConnectionProbeResult> {
  const key = process.env.E2B_API_KEY?.trim();
  if (!key || !isE2bConfigured()) {
    return {
      id: 'e2b',
      label: 'E2B Cloud Sandboxes',
      status: 'fallback',
      latencyMs: 0,
      detail: 'E2B_API_KEY is not set — using local CPU/WebCodecs fallback.',
    };
  }
  const started = Date.now();
  try {
    const resp = await fetch('https://api.e2b.dev/templates', {
      method: 'GET',
      headers: { 'X-API-Key': key },
      signal: AbortSignal.timeout(5_000),
    });
    const latencyMs = Date.now() - started;
    if (resp.ok) {
      return {
        id: 'e2b',
        label: 'E2B Cloud Sandboxes',
        status: 'ok',
        latencyMs,
        detail: 'E2B sandbox API authenticated and ready.',
      };
    }
    const reason = await extractUpstreamError(resp);
    return {
      id: 'e2b',
      label: 'E2B Cloud Sandboxes',
      status: 'error',
      latencyMs,
      detail: reason
        ? `E2B HTTP ${resp.status}: ${reason}`
        : `E2B returned HTTP ${resp.status} — verify E2B_API_KEY.`,
    };
  } catch (err) {
    return {
      id: 'e2b',
      label: 'E2B Cloud Sandboxes',
      status: 'error',
      latencyMs: Date.now() - started,
      detail: sanitizeErrorDetail(err, 'Failed to reach E2B API.'),
    };
  }
}

async function pingNimble(): Promise<ConnectionProbeResult> {
  const key = process.env.NIMBLE_API_KEY?.trim();
  if (!key || !isNimbleConfigured()) {
    return {
      id: 'nimble',
      label: 'Nimble Trend Radar',
      status: 'fallback',
      latencyMs: 0,
      detail: 'NIMBLE_API_KEY is not set — using curated niche benchmarks.',
    };
  }
  const started = Date.now();
  try {
    let resp = await fetch('https://api.nimbleway.com/v2/usage', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${key}`,
      },
      signal: AbortSignal.timeout(5_000),
    });
    if (resp.status === 404 || resp.status === 405) {
      resp = await fetch('https://api.nimbleway.com/v2/web-router/route', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({
          query: 'short form video hooks',
          optimized_for: 'speed',
        }),
        signal: AbortSignal.timeout(6_000),
      });
    }
    const latencyMs = Date.now() - started;
    if (resp.ok) {
      return {
        id: 'nimble',
        label: 'Nimble Trend Radar',
        status: 'ok',
        latencyMs,
        detail: 'Nimble API (api.nimbleway.com) authenticated via Bearer token.',
      };
    }
    const reason = await extractUpstreamError(resp);
    return {
      id: 'nimble',
      label: 'Nimble Trend Radar',
      status: 'error',
      latencyMs,
      detail: reason
        ? `Nimble HTTP ${resp.status}: ${reason}`
        : `Nimble returned HTTP ${resp.status} — verify NIMBLE_API_KEY.`,
    };
  } catch (err) {
    return {
      id: 'nimble',
      label: 'Nimble Trend Radar',
      status: 'error',
      latencyMs: Date.now() - started,
      detail: sanitizeErrorDetail(err, 'Failed to reach api.nimbleway.com.'),
    };
  }
}

async function pingTelnyx(): Promise<ConnectionProbeResult> {
  const key = process.env.TELNYX_API_KEY?.trim();
  if (!key || !isTelnyxConfigured()) {
    return {
      id: 'telnyx',
      label: 'Telnyx Voice AI',
      status: 'fallback',
      latencyMs: 0,
      detail: 'TELNYX_API_KEY is not set — using Gemini TTS / Web Speech fallback.',
    };
  }
  const started = Date.now();
  try {
    const resp = await fetch('https://api.telnyx.com/v2/balance', {
      method: 'GET',
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(5_000),
    });
    const latencyMs = Date.now() - started;
    if (resp.ok) {
      return {
        id: 'telnyx',
        label: 'Telnyx Voice AI',
        status: 'ok',
        latencyMs,
        detail: 'Telnyx Voice AI API authenticated (default voice ready).',
      };
    }
    const reason = await extractUpstreamError(resp);
    return {
      id: 'telnyx',
      label: 'Telnyx Voice AI',
      status: 'error',
      latencyMs,
      detail: reason
        ? `Telnyx HTTP ${resp.status}: ${reason}`
        : `Telnyx returned HTTP ${resp.status} — verify TELNYX_API_KEY.`,
    };
  } catch (err) {
    return {
      id: 'telnyx',
      label: 'Telnyx Voice AI',
      status: 'error',
      latencyMs: Date.now() - started,
      detail: sanitizeErrorDetail(err, 'Failed to reach Telnyx API.'),
    };
  }
}

export const CONNECTION_TEST_CACHE_TTL_MS = 30_000;

export interface ConnectionTestReport {
  checkedAt: string;
  cached?: boolean;
  cacheTtlMs?: number;
  results: ConnectionProbeResult[];
}

let cachedConnectionReport: ConnectionTestReport | null = null;
let cachedConnectionAtMs = 0;
let inFlightConnectionTest: Promise<ConnectionTestReport> | null = null;

export function clearConnectionTestCache(): void {
  cachedConnectionReport = null;
  cachedConnectionAtMs = 0;
  inFlightConnectionTest = null;
}

/**
 * Live-pings all configured Active Studio Engine providers in parallel with strict 5s timeouts.
 * Caches results for 30 seconds server-side (and deduplicates concurrent requests) so rapid clicks
 * never trip Voyage AI's 3 RPM rate limit. Never returns raw keys, secrets, tokens, or URLs.
 */
export async function runActiveConnectionTests(): Promise<ConnectionTestReport> {
  const now = Date.now();
  if (
    cachedConnectionReport &&
    now - cachedConnectionAtMs < CONNECTION_TEST_CACHE_TTL_MS
  ) {
    return {
      ...cachedConnectionReport,
      cached: true,
      cacheTtlMs: Math.max(0, CONNECTION_TEST_CACHE_TTL_MS - (now - cachedConnectionAtMs)),
    };
  }

  if (inFlightConnectionTest) {
    return inFlightConnectionTest;
  }

  inFlightConnectionTest = (async () => {
    try {
      const results = await Promise.all([
        pingGemini(),
        pingYandexDb(),
        pingYandexBucket(),
        pingVoyage(),
        pingE2b(),
        pingNimble(),
        pingTelnyx(),
      ]);
      const fresh: ConnectionTestReport = {
        checkedAt: new Date().toISOString(),
        cached: false,
        cacheTtlMs: CONNECTION_TEST_CACHE_TTL_MS,
        results,
      };
      cachedConnectionReport = fresh;
      cachedConnectionAtMs = Date.now();
      return fresh;
    } finally {
      inFlightConnectionTest = null;
    }
  })();

  return inFlightConnectionTest;
}
