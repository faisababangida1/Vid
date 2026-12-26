import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { CRAFT_MOTION_GRAMMAR_PREFIX } from './craftSystemPrefix';
import { scrubCorporateSlop } from '../engine/visualDirection';

export const PRIMARY_DIRECTOR_MODEL = 'gemini-3.5-flash-lite' as const;
export const FALLBACK_DIRECTOR_MODEL = 'gemini-3.1-flash-lite' as const;
export const PRO_DIRECTOR_MODEL = 'gemini-3.8-flash' as const;

export const GOOGLE_V1BETA_INTERACTIONS_URL =
  'https://generativelanguage.googleapis.com/v1beta/interactions';

export const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// Unified TTS (gemini-3.8-flash-lite-tts) and Audio Transcription (gemini-3.5-transcribe)
// require v1beta Interactions API (SDK 3.0+ defaults to v1).
export const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

export function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function sanitizeTrailerCopy(input: string, maxWords?: number): string {
  let cleaned = scrubCorporateSlop(
    (input || '')
      .replace(/\[[^\]]*\]/g, ' ')
      .replace(/[\u2014\u2013]/g, ' ')
      .replace(/_/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  );

  if (maxWords && maxWords > 0) {
    const words = cleaned.split(' ').filter(Boolean);
    if (words.length > maxWords) {
      cleaned = words.slice(0, maxWords).join(' ');
    }
  }
  return cleaned;
}

export function normalizeHex(candidate: string | undefined, fallback: string): string {
  if (!candidate) return fallback;
  const match = candidate.trim().match(/^#?([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/);
  if (!match) return fallback;
  const hex = match[1];
  if (hex.length === 3) {
    return `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`.toUpperCase();
  }
  return `#${hex.toUpperCase()}`;
}

export function isQuotaOrRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? `${err.name} ${err.message}` : String(err || '');
  const status = (err as { status?: number })?.status;
  return (
    status === 429 ||
    /\b429\b|RESOURCE_EXHAUSTED|quota|rate\s*limit|too\s*many\s*requests/i.test(msg)
  );
}

export function isTransientUpstreamError(err: unknown): boolean {
  const status = (err as { status?: number })?.status;
  const msg = err instanceof Error ? `${err.name} ${err.message}` : String(err || '');
  return (
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    /\b(502|503|504)\b|UNAVAILABLE|HIGH_DEMAND|high demand|DEADLINE_EXCEEDED|INTERNAL|ECONNRESET|ETIMEDOUT/i.test(
      msg
    )
  );
}

export function isModelNotFoundError(err: unknown): boolean {
  const status = (err as { status?: number })?.status;
  const msg = err instanceof Error ? `${err.name} ${err.message}` : String(err || '');
  return status === 404 || /\b404\b|NOT_FOUND|is not found|not supported/i.test(msg);
}

export function formatGeminiApiError(err: unknown, fallbackMessage: string): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  let extracted = raw;
  const jsonStart = raw.indexOf('{');
  if (jsonStart !== -1) {
    try {
      const parsed = JSON.parse(raw.slice(jsonStart)) as {
        error?: { code?: number; status?: string; message?: string };
      };
      if (parsed?.error?.message) {
        extracted = parsed.error.message;
      }
    } catch {
      // Keep original error message string
    }
  }

  const status = (err as { status?: number })?.status;
  if (
    status === 403 ||
    /\b(PERMISSION_DENIED|API_KEY_INVALID|API key not valid)\b/i.test(raw)
  ) {
    return `${extracted} Please verify your Gemini API key in the Settings > Secrets panel.`;
  }
  if (isQuotaOrRateLimitError(err)) {
    return `${extracted} Upgrading to a billing-enabled API key in Settings > Secrets increases your quota.`;
  }
  return extracted || fallbackMessage;
}

/**
 * Structured Director / Compiler caller:
 * - Primary: `gemini-3.5-flash-lite` (ThinkingLevel.MINIMAL)
 * - Fallback: `gemini-3.1-flash-lite` (ThinkingLevel.MINIMAL)
 * - Optional Pro Director (`useProDirector: true`): `gemini-3.8-flash` (ThinkingLevel.LOW) first
 *
 * Always places the immutable >= 4,096 token `CRAFT_MOTION_GRAMMAR_PREFIX` at the exact front
 * of `systemInstruction` and appends volatile task briefs after it for implicit prefix caching.
 */
export async function generateStructuredFlashLite(options: {
  taskInstruction: string;
  contents: unknown;
  responseSchema: Record<string, unknown>;
  useProDirector?: boolean;
}): Promise<{ text: string; modelUsed: string }> {
  const systemInstruction = `${CRAFT_MOTION_GRAMMAR_PREFIX}\n\n${options.taskInstruction}`;

  const attempts: Array<{
    model:
      | typeof PRIMARY_DIRECTOR_MODEL
      | typeof FALLBACK_DIRECTOR_MODEL
      | typeof PRO_DIRECTOR_MODEL;
    thinkingLevel: ThinkingLevel;
    backoffBeforeMs: number;
  }> = options.useProDirector
    ? [
        { model: PRO_DIRECTOR_MODEL, thinkingLevel: ThinkingLevel.LOW, backoffBeforeMs: 0 },
        { model: PRIMARY_DIRECTOR_MODEL, thinkingLevel: ThinkingLevel.MINIMAL, backoffBeforeMs: 500 },
        { model: FALLBACK_DIRECTOR_MODEL, thinkingLevel: ThinkingLevel.MINIMAL, backoffBeforeMs: 900 },
      ]
    : [
        { model: PRIMARY_DIRECTOR_MODEL, thinkingLevel: ThinkingLevel.MINIMAL, backoffBeforeMs: 0 },
        { model: PRIMARY_DIRECTOR_MODEL, thinkingLevel: ThinkingLevel.MINIMAL, backoffBeforeMs: 650 },
        { model: FALLBACK_DIRECTOR_MODEL, thinkingLevel: ThinkingLevel.MINIMAL, backoffBeforeMs: 900 },
        { model: FALLBACK_DIRECTOR_MODEL, thinkingLevel: ThinkingLevel.MINIMAL, backoffBeforeMs: 1600 },
      ];

  let lastErr: unknown;
  for (const attempt of attempts) {
    if (attempt.backoffBeforeMs > 0) {
      await sleepMs(attempt.backoffBeforeMs);
    }
    try {
      const resp = await ai.models.generateContent({
        model: attempt.model,
        contents: options.contents as Parameters<typeof ai.models.generateContent>[0]['contents'],
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: attempt.thinkingLevel },
          responseMimeType: 'application/json',
          responseSchema: options.responseSchema,
        },
      });
      return { text: resp.text ?? '', modelUsed: attempt.model };
    } catch (err: unknown) {
      lastErr = err;
      const canFallback =
        isTransientUpstreamError(err) ||
        isQuotaOrRateLimitError(err) ||
        isModelNotFoundError(err);
      if (!canFallback && attempt.model === FALLBACK_DIRECTOR_MODEL) {
        break;
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Gemini generation request failed.');
}

export interface DirectorChatHistoryTurn {
  role: 'user' | 'assistant';
  text: string;
}

/**
 * Live conversational Creative Director helper powered by `gemini-3.5-flash-lite`
 * via the `@google/genai` Interactions API (`store: false`, `thinking_level: "minimal"`).
 * Includes prior chat history and active Brand Vault context so greetings, questions,
 * brainstorming, and voice switches get natural, context-aware replies.
 */
export async function generateConversationalDirectorReply(options: {
  systemInstruction: string;
  message: string;
  history?: DirectorChatHistoryTurn[];
}): Promise<{ reply: string; modelUsed: string }> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  const recentHistory = Array.isArray(options.history)
    ? options.history
        .filter((t) => t && typeof t.text === 'string' && t.text.trim().length > 0)
        .slice(-12)
    : [];

  const transcriptLines = recentHistory.map(
    (turn) => `${turn.role === 'assistant' ? 'Director' : 'User'}: ${turn.text.trim().slice(0, 600)}`
  );
  const inputPrompt =
    transcriptLines.length > 0
      ? `RECENT CONVERSATION:\n${transcriptLines.join('\n')}\n\nLATEST USER MESSAGE:\n${options.message.trim().slice(0, 1400)}`
      : options.message.trim().slice(0, 1400);

  const interaction = await ai.interactions.create({
    model: PRIMARY_DIRECTOR_MODEL,
    input: inputPrompt,
    system_instruction: options.systemInstruction,
    generation_config: {
      thinking_level: 'minimal',
    },
    store: false,
  });

  const reply = (interaction.output_text || '').trim();
  if (!reply) {
    throw new Error('Gemini returned an empty conversational reply.');
  }

  return {
    reply,
    modelUsed: PRIMARY_DIRECTOR_MODEL,
  };
}

export interface V1BetaInteractionResponse {
  ok: boolean;
  status: number;
  data: Record<string, unknown> | null;
  errorMessage: string;
  rawBody: string;
}

export function extractGoogleErrorMessage(
  parsed: unknown,
  fallbackStatus: number,
  rawBody: string
): string {
  if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    const errObj =
      obj.error && typeof obj.error === 'object' ? (obj.error as Record<string, unknown>) : null;
    if (errObj) {
      const code = errObj.code ?? fallbackStatus;
      const statusText = errObj.status ? ` ${String(errObj.status)}` : '';
      const msg = String(errObj.message || '').trim();
      if (msg) return `HTTP ${code}${statusText}: ${msg}`.slice(0, 320);
    }
    if (typeof obj.message === 'string' && obj.message.trim()) {
      return `HTTP ${fallbackStatus}: ${obj.message.trim()}`.slice(0, 320);
    }
  }
  const cleanRaw = rawBody.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  return cleanRaw
    ? `HTTP ${fallbackStatus}: ${cleanRaw.slice(0, 260)}`
    : `HTTP ${fallbackStatus}: Upstream request failed`;
}

export async function createV1BetaInteraction(
  payload: Record<string, unknown>,
  timeoutMs = 90_000
): Promise<V1BetaInteractionResponse> {
  const apiKey = process.env.GEMINI_API_KEY?.trim() || '';
  if (!apiKey) {
    return {
      ok: false,
      status: 500,
      data: null,
      errorMessage: 'GEMINI_API_KEY is not configured on the server.',
      rawBody: '',
    };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(GOOGLE_V1BETA_INTERACTIONS_URL, {
      method: 'POST',
      headers: {
        'x-goog-api-key': apiKey,
        'Content-Type': 'application/json',
        'User-Agent': 'aistudio-build',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const rawBody = await response.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : null;
    } catch {
      parsed = null;
    }
    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        data: parsed,
        errorMessage: extractGoogleErrorMessage(parsed, response.status, rawBody),
        rawBody,
      };
    }
    return {
      ok: true,
      status: response.status,
      data: parsed,
      errorMessage: '',
      rawBody,
    };
  } catch (err: unknown) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      status: isAbort ? 504 : 502,
      data: null,
      errorMessage: isAbort
        ? `Request timed out after ${Math.round(timeoutMs / 1000)}s`
        : err instanceof Error
          ? err.message
          : 'Network error contacting Google Interactions API',
      rawBody: '',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function getV1BetaInteraction(
  interactionId: string,
  timeoutMs = 20_000
): Promise<V1BetaInteractionResponse> {
  const apiKey = process.env.GEMINI_API_KEY?.trim() || '';
  const cleanId = interactionId.replace(/^interactions\//i, '').trim();
  const url = `${GOOGLE_V1BETA_INTERACTIONS_URL}/${encodeURIComponent(cleanId)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        'x-goog-api-key': apiKey,
        'User-Agent': 'aistudio-build',
      },
      signal: controller.signal,
    });
    const rawBody = await response.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : null;
    } catch {
      parsed = null;
    }
    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        data: parsed,
        errorMessage: extractGoogleErrorMessage(parsed, response.status, rawBody),
        rawBody,
      };
    }
    return {
      ok: true,
      status: response.status,
      data: parsed,
      errorMessage: '',
      rawBody,
    };
  } catch (err: unknown) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      status: isAbort ? 504 : 502,
      data: null,
      errorMessage: isAbort
        ? `Status poll timed out after ${Math.round(timeoutMs / 1000)}s`
        : err instanceof Error
          ? err.message
          : 'Network error polling Google Interactions API',
      rawBody: '',
    };
  } finally {
    clearTimeout(timer);
  }
}

export interface ExtractedInteractionMedia {
  data?: string;
  uri?: string;
  mimeType?: string;
}

export function extractMediaFromInteraction(
  data: Record<string, unknown> | null,
  kind: 'audio' | 'video' | 'image'
): ExtractedInteractionMedia | null {
  if (!data) return null;

  const readCandidate = (
    obj: Record<string, unknown> | undefined | null
  ): ExtractedInteractionMedia | null => {
    if (!obj || typeof obj !== 'object') return null;
    const bType = String(obj.type || '').toLowerCase();
    const bMime = String(obj.mime_type || obj.mimeType || '').toLowerCase();
    const dataStr =
      typeof obj.data === 'string' && obj.data.length > 16
        ? obj.data
        : typeof (obj.inlineData as Record<string, unknown> | undefined)?.data === 'string'
          ? String((obj.inlineData as Record<string, unknown>).data)
          : undefined;
    const uriStr =
      typeof obj.uri === 'string' && obj.uri.trim()
        ? obj.uri.trim()
        : typeof obj.file_uri === 'string' && obj.file_uri.trim()
          ? obj.file_uri.trim()
          : typeof obj.fileUri === 'string' && obj.fileUri.trim()
            ? obj.fileUri.trim()
            : typeof obj.video_uri === 'string' && obj.video_uri.trim()
              ? obj.video_uri.trim()
              : undefined;
    if (!dataStr && !uriStr) return null;
    const matches =
      !bType && !bMime
        ? true
        : bType === kind || bType.includes(kind) || bMime.startsWith(`${kind}/`);
    if (!matches) return null;
    return {
      data: dataStr,
      uri: uriStr,
      mimeType:
        typeof obj.mime_type === 'string'
          ? obj.mime_type
          : typeof obj.mimeType === 'string'
            ? obj.mimeType
            : undefined,
    };
  };

  const directKey =
    kind === 'audio' ? 'output_audio' : kind === 'video' ? 'output_video' : 'output_image';
  const directHit = readCandidate(data[directKey] as Record<string, unknown> | undefined);
  if (directHit) return directHit;

  if (Array.isArray(data.outputs)) {
    for (const out of data.outputs) {
      const hit = readCandidate(out as Record<string, unknown>);
      if (hit) return hit;
    }
  }

  if (Array.isArray(data.steps)) {
    for (const step of data.steps) {
      if (!step || typeof step !== 'object') continue;
      const stepObj = step as Record<string, unknown>;
      const contentArrays = [
        Array.isArray(stepObj.content) ? stepObj.content : [],
        Array.isArray(stepObj.outputs) ? stepObj.outputs : [],
        Array.isArray(stepObj.parts) ? stepObj.parts : [],
      ];
      for (const arr of contentArrays) {
        for (const item of arr) {
          const hit = readCandidate(item as Record<string, unknown>);
          if (hit) return hit;
        }
      }
      const nestedDirect = readCandidate(stepObj[directKey] as Record<string, unknown> | undefined);
      if (nestedDirect) return nestedDirect;
    }
  }

  return null;
}

export async function downloadGoogleMediaUri(
  rawUri: string,
  defaultMime: string
): Promise<{ buffer: Buffer; mimeType: string }> {
  const apiKey = process.env.GEMINI_API_KEY?.trim() || '';
  let resolvedUrl = rawUri.trim();
  if (/^files\//i.test(resolvedUrl)) {
    resolvedUrl = `https://generativelanguage.googleapis.com/v1beta/${resolvedUrl}`;
  }

  const isGoogleFileApi =
    /^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/files\/[^/?#]+$/i.test(resolvedUrl);
  if (isGoogleFileApi) {
    for (let attempt = 0; attempt < 15; attempt++) {
      const metaRes = await fetch(resolvedUrl, {
        headers: { 'x-goog-api-key': apiKey, 'User-Agent': 'aistudio-build' },
      });
      if (metaRes.ok) {
        try {
          const meta = (await metaRes.json()) as Record<string, unknown>;
          const fileState = String(meta.state || '').toUpperCase();
          if (!fileState || fileState === 'ACTIVE') break;
          if (fileState === 'FAILED') {
            throw new Error('Google File API asset processing failed.');
          }
        } catch {
          break;
        }
      } else {
        break;
      }
      await sleepMs(2000);
    }
    resolvedUrl = `${resolvedUrl}:download?alt=media`;
  } else if (
    /^https:\/\/generativelanguage\.googleapis\.com\//i.test(resolvedUrl) &&
    !resolvedUrl.includes('alt=media')
  ) {
    resolvedUrl += resolvedUrl.includes('?') ? '&alt=media' : '?alt=media';
  }

  const dlRes = await fetch(resolvedUrl, {
    headers: {
      'x-goog-api-key': apiKey,
      'User-Agent': 'aistudio-build',
    },
  });
  if (!dlRes.ok) {
    const errText = await dlRes.text().catch(() => '');
    throw new Error(
      `Failed to download Google media URI (HTTP ${dlRes.status}): ${errText.slice(0, 180)}`
    );
  }
  const ab = await dlRes.arrayBuffer();
  const mimeType = dlRes.headers.get('content-type')?.split(';')[0]?.trim() || defaultMime;
  return { buffer: Buffer.from(ab), mimeType };
}
