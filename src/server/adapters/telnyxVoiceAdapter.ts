import { saveMediaBuffer } from '../mediaStore';

export function isTelnyxConfigured(): boolean {
  return Boolean(process.env.TELNYX_API_KEY?.trim());
}

export interface VoiceSttResult {
  ok: boolean;
  provider: 'telnyx' | 'web_speech_fallback';
  transcript?: string;
  fallbackToWebSpeech?: boolean;
  error?: string;
}

export interface VoiceTtsResult {
  ok: boolean;
  provider: 'telnyx' | 'web_speech_fallback';
  audioUrl?: string;
  mimeType?: string;
  fallbackToWebSpeech?: boolean;
  error?: string;
}

/**
 * Transcribes short push-to-talk audio clips via Telnyx Voice AI STT when `TELNYX_API_KEY`
 * is set, or cleanly instructs the client to use its built-in Web Speech API fallback.
 */
export async function transcribeMicWithTelnyx(params: {
  audioBase64: string;
  mimeType?: string;
}): Promise<VoiceSttResult> {
  const apiKey = process.env.TELNYX_API_KEY?.trim();
  if (!apiKey) {
    return {
      ok: false,
      provider: 'web_speech_fallback',
      fallbackToWebSpeech: true,
      error: 'Telnyx Voice AI not configured — using browser Web Speech recognition.',
    };
  }

  try {
    const cleanB64 = params.audioBase64.replace(/^data:[^;]+;base64,/, '');
    const buf = Buffer.from(cleanB64, 'base64');
    if (buf.byteLength < 64 || buf.byteLength > 8 * 1024 * 1024) {
      return { ok: false, provider: 'telnyx', error: 'Invalid audio payload size.' };
    }

    const form = new FormData();
    const mime = params.mimeType || 'audio/webm';
    form.append('file', new Blob([new Uint8Array(buf)], { type: mime }), 'voice-input.webm');
    form.append('model', 'distil-whisper/distil-large-v2');

    const resp = await fetch('https://api.telnyx.com/v2/ai/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
    });
    if (!resp.ok) {
      return {
        ok: false,
        provider: 'web_speech_fallback',
        fallbackToWebSpeech: true,
        error: `Telnyx STT HTTP ${resp.status}`,
      };
    }

    const data = (await resp.json()) as { text?: string };
    const transcript = String(data.text || '').trim();
    if (!transcript) {
      return { ok: false, provider: 'telnyx', error: 'No speech detected in recording.' };
    }
    return { ok: true, provider: 'telnyx', transcript };
  } catch (err) {
    return {
      ok: false,
      provider: 'web_speech_fallback',
      fallbackToWebSpeech: true,
      error: err instanceof Error ? err.message : 'Telnyx STT failed',
    };
  }
}

export interface TelnyxBinaryTtsResult {
  ok: boolean;
  provider: 'telnyx';
  buffer?: Buffer;
  audioUrl?: string;
  mimeType?: string;
  voice?: string;
  httpStatus?: number;
  error?: string;
}

function sanitizeTelnyxErrorText(raw: string): string {
  return raw
    .replace(/Bearer\s+[^\s]+/gi, 'Bearer [redacted]')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
}

const TELNYX_VOICE_ID_CANDIDATES: Record<string, string[]> = {
  'Telnyx.Ultra.Clara': [
    'Telnyx.Ultra.01eaafa9-308a-4276-a017-6ab0cf061b1f', // Clara - Instructor (en-US)
    'Telnyx.Ultra.Clara',
    'Telnyx.KokoroTTS.af_heart',
  ],
  'Telnyx.Ultra.aura': [
    'Telnyx.Ultra.63927f41-9616-4ac2-89cf-f3afa346e0ef', // Selene - Soothing Aura (en-US)
    'Telnyx.Ultra.aura',
    'Telnyx.KokoroTTS.af_nova',
  ],
};

async function callTelnyxSpeechEndpoint(
  apiKey: string,
  cleanText: string,
  voiceId: string
): Promise<TelnyxBinaryTtsResult> {
  try {
    const resp = await fetch('https://api.telnyx.com/v2/text-to-speech/speech', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        text: cleanText,
        voice: voiceId,
        output_type: 'binary_output',
      }),
      signal: AbortSignal.timeout(12_000),
    });

    if (!resp.ok) {
      const errBody = await resp.text().catch(() => '');
      let detail = '';
      try {
        const parsed = JSON.parse(errBody) as {
          errors?: Array<{ detail?: string; title?: string; message?: string }>;
          error?: { message?: string } | string;
          message?: string;
        };
        detail =
          parsed.errors?.[0]?.detail ||
          parsed.errors?.[0]?.message ||
          parsed.errors?.[0]?.title ||
          (typeof parsed.error === 'string' ? parsed.error : parsed.error?.message) ||
          parsed.message ||
          '';
      } catch {
        detail = errBody;
      }
      const cleanDetail = sanitizeTelnyxErrorText(detail);
      return {
        ok: false,
        provider: 'telnyx',
        voice: voiceId,
        httpStatus: resp.status,
        error: cleanDetail
          ? `Telnyx HTTP ${resp.status}: ${cleanDetail}`
          : `Telnyx HTTP ${resp.status}`,
      };
    }

    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.byteLength < 64) {
      return {
        ok: false,
        provider: 'telnyx',
        voice: voiceId,
        httpStatus: resp.status,
        error: `Telnyx HTTP ${resp.status}: Empty audio payload returned.`,
      };
    }

    const mimeType = resp.headers.get('content-type')?.split(';')[0]?.trim() || 'audio/mpeg';
    return {
      ok: true,
      provider: 'telnyx',
      buffer: buf,
      mimeType,
      voice: voiceId,
      httpStatus: resp.status,
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Network error calling Telnyx TTS';
    return {
      ok: false,
      provider: 'telnyx',
      voice: voiceId,
      httpStatus: 502,
      error: `Telnyx request failed: ${sanitizeTelnyxErrorText(msg)}`,
    };
  }
}

/**
 * Synthesizes natural neural speech via Telnyx's official REST endpoint:
 * POST https://api.telnyx.com/v2/text-to-speech/speech
 * with `{ text, voice, output_type: "binary_output" }` returning real `audio/mpeg` bytes.
 */
export async function synthesizeTelnyxSpeechBytes(
  text: string,
  selectedVoice?: string
): Promise<TelnyxBinaryTtsResult> {
  const apiKey = process.env.TELNYX_API_KEY?.trim();
  const requestedVoice = (selectedVoice || 'Telnyx.Ultra.Clara').trim() || 'Telnyx.Ultra.Clara';
  if (!apiKey) {
    return {
      ok: false,
      provider: 'telnyx',
      voice: requestedVoice,
      httpStatus: 0,
      error: 'TELNYX_API_KEY is not configured.',
    };
  }

  const cleanText = text.replace(/\s+/g, ' ').trim().slice(0, 600);
  const candidates = TELNYX_VOICE_ID_CANDIDATES[requestedVoice] || [
    requestedVoice,
    'Telnyx.Ultra.01eaafa9-308a-4276-a017-6ab0cf061b1f',
    'Telnyx.KokoroTTS.af_heart',
  ];

  let lastResult: TelnyxBinaryTtsResult = {
    ok: false,
    provider: 'telnyx',
    voice: requestedVoice,
    httpStatus: 502,
    error: 'Telnyx TTS synthesis failed.',
  };

  for (const voiceId of candidates) {
    const res = await callTelnyxSpeechEndpoint(apiKey, cleanText, voiceId);
    if (res.ok && res.buffer) {
      return {
        ...res,
        voice: requestedVoice,
      };
    }
    lastResult = res;
    // Stop retrying immediately on auth/billing/rate-limit errors
    if (res.httpStatus === 401 || res.httpStatus === 402 || res.httpStatus === 403 || res.httpStatus === 429) {
      break;
    }
  }

  return lastResult;
}

/**
 * Legacy helper storing synthesized Telnyx audio into ephemeral media store for `/api/voice/tts`.
 */
export async function synthesizeReplyWithTelnyx(
  text: string,
  selectedVoice?: string
): Promise<VoiceTtsResult> {
  const res = await synthesizeTelnyxSpeechBytes(text, selectedVoice);
  if (!res.ok || !res.buffer) {
    return {
      ok: false,
      provider: 'web_speech_fallback',
      fallbackToWebSpeech: !isTelnyxConfigured(),
      error: res.error,
    };
  }
  const stored = saveMediaBuffer(res.buffer, res.mimeType || 'audio/mpeg', 'telnyx-tts');
  return {
    ok: true,
    provider: 'telnyx',
    audioUrl: stored.url,
    mimeType: res.mimeType || 'audio/mpeg',
  };
}
