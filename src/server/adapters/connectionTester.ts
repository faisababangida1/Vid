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

async function pingGemini(): Promise<ConnectionProbeResult> {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) {
    return {
      id: 'gemini',
      label: 'Gemini API',
      status: 'fallback',
      latencyMs: 0,
      detail: 'GEMINI_API_KEY is not set — deterministic fallback active.',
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
    return {
      id: 'gemini',
      label: 'Gemini API',
      status: 'error',
      latencyMs,
      detail: `Gemini returned HTTP ${resp.status} — verify GEMINI_API_KEY.`,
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
      detail: 'YANDEX_DATABASE_URL is blank — using local data/vault.json.',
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
      detail: 'YANDEX_S3_* keys are blank — using local asset storage.',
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
      detail: 'VOYAGE_API_KEY is blank — using local cosine embeddings.',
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
    return {
      id: 'voyage',
      label: 'Voyage AI',
      status: 'error',
      latencyMs,
      detail: `Voyage AI returned HTTP ${resp.status} — verify VOYAGE_API_KEY.`,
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
      detail: 'E2B_API_KEY is blank — using local CPU/WebCodecs fallback.',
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
    return {
      id: 'e2b',
      label: 'E2B Cloud Sandboxes',
      status: 'error',
      latencyMs,
      detail: `E2B returned HTTP ${resp.status} — verify E2B_API_KEY.`,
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
      detail: 'NIMBLE_API_KEY is blank — using curated niche benchmarks.',
    };
  }
  const started = Date.now();
  try {
    const resp = await fetch('https://api.webit.live/api/v1/realtime/serp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Basic ${key}`,
      },
      body: JSON.stringify({
        search_engine: 'google_search',
        query: 'short form video hooks',
        num_results: 1,
      }),
      signal: AbortSignal.timeout(5_000),
    });
    const latencyMs = Date.now() - started;
    if (resp.ok) {
      return {
        id: 'nimble',
        label: 'Nimble Trend Radar',
        status: 'ok',
        latencyMs,
        detail: 'Nimble live SERP endpoint authenticated.',
      };
    }
    return {
      id: 'nimble',
      label: 'Nimble Trend Radar',
      status: 'error',
      latencyMs,
      detail: `Nimble returned HTTP ${resp.status} — verify NIMBLE_API_KEY.`,
    };
  } catch (err) {
    return {
      id: 'nimble',
      label: 'Nimble Trend Radar',
      status: 'error',
      latencyMs: Date.now() - started,
      detail: sanitizeErrorDetail(err, 'Failed to reach Nimble API.'),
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
      detail: 'TELNYX_API_KEY is blank — using browser Web Speech fallback.',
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
    return {
      id: 'telnyx',
      label: 'Telnyx Voice AI',
      status: 'error',
      latencyMs,
      detail: `Telnyx returned HTTP ${resp.status} — verify TELNYX_API_KEY.`,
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

/**
 * Live-pings all configured Active Studio Engine providers in parallel with strict 5s timeouts.
 * Never returns raw keys, secrets, tokens, or connection URLs.
 */
export async function runActiveConnectionTests(): Promise<{
  checkedAt: string;
  results: ConnectionProbeResult[];
}> {
  const results = await Promise.all([
    pingGemini(),
    pingYandexDb(),
    pingYandexBucket(),
    pingVoyage(),
    pingE2b(),
    pingNimble(),
    pingTelnyx(),
  ]);
  return {
    checkedAt: new Date().toISOString(),
    results,
  };
}
