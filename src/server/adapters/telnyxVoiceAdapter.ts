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

/**
 * Synthesizes brief conversational Director replies via Telnyx Voice AI TTS when configured,
 * returning a lightweight `/api/media/:id` URL, or signaling browser SpeechSynthesis fallback.
 */
export async function synthesizeReplyWithTelnyx(text: string): Promise<VoiceTtsResult> {
  const apiKey = process.env.TELNYX_API_KEY?.trim();
  if (!apiKey) {
    return {
      ok: false,
      provider: 'web_speech_fallback',
      fallbackToWebSpeech: true,
    };
  }

  try {
    const voice = process.env.TELNYX_VOICE_ID?.trim() || 'Telnyx.NaturalHD.astra';
    const resp = await fetch('https://api.telnyx.com/v2/ai/audio/speech', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        voice,
        text: text.slice(0, 600),
        format: 'mp3',
      }),
    });

    if (!resp.ok) {
      return {
        ok: false,
        provider: 'web_speech_fallback',
        fallbackToWebSpeech: true,
        error: `Telnyx TTS HTTP ${resp.status}`,
      };
    }

    const buf = Buffer.from(await resp.arrayBuffer());
    const stored = saveMediaBuffer(buf, 'audio/mpeg', 'telnyx-tts');
    return {
      ok: true,
      provider: 'telnyx',
      audioUrl: stored.url,
      mimeType: 'audio/mpeg',
    };
  } catch {
    return {
      ok: false,
      provider: 'web_speech_fallback',
      fallbackToWebSpeech: true,
    };
  }
}
