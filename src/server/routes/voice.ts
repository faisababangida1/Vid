import { Router, type Request, type Response } from 'express';
import {
  getDirectorVoicePreset,
  type DirectorVoicePreset,
} from '../../utils/directorVoices';
import {
  isTelnyxConfigured,
  synthesizeTelnyxSpeechBytes,
  transcribeMicWithTelnyx,
} from '../adapters/telnyxVoiceAdapter';
import { audioAi, formatGeminiApiError } from '../clients';
import { saveMediaAsset } from '../mediaStore';
import { createIpRateLimiter } from '../security';

interface GeminiBinaryTtsResult {
  ok: boolean;
  provider: 'gemini_tts';
  buffer?: Buffer;
  mimeType?: string;
  voice?: string;
  error?: string;
}

async function synthesizeGeminiTtsBytes(
  text: string,
  preset: DirectorVoicePreset
): Promise<GeminiBinaryTtsResult> {
  if (!process.env.GEMINI_API_KEY?.trim()) {
    return {
      ok: false,
      provider: 'gemini_tts',
      voice: preset.geminiVoice,
      error: 'GEMINI_API_KEY is not configured.',
    };
  }
  try {
    const cleanText = text.replace(/\s+/g, ' ').trim().slice(0, 480);
    const ttsInteraction = await audioAi.interactions.create({
      model: 'gemini-3.8-flash-lite-tts',
      input: [
        {
          type: 'text',
          text: cleanText,
          annotations: [
            {
              type: 'speech_metadata',
              style: preset.geminiStyle,
            },
          ],
        },
      ],
      response_format: { type: 'audio' },
      generation_config: {
        speech_config: [{ language: 'en-US', voice: preset.geminiVoice }],
      },
      store: false,
    });
    if (ttsInteraction?.output_audio?.data) {
      const wavBuf = Buffer.from(ttsInteraction.output_audio.data, 'base64');
      if (wavBuf.byteLength > 44) {
        return {
          ok: true,
          provider: 'gemini_tts',
          buffer: wavBuf,
          mimeType: ttsInteraction.output_audio.mime_type || 'audio/wav',
          voice: preset.geminiVoice,
        };
      }
    }
    return {
      ok: false,
      provider: 'gemini_tts',
      voice: preset.geminiVoice,
      error: 'Gemini TTS returned an empty audio buffer.',
    };
  } catch (err: unknown) {
    const status = (err as { status?: number })?.status;
    const msg = formatGeminiApiError(err, 'Gemini TTS synthesis failed.');
    return {
      ok: false,
      provider: 'gemini_tts',
      voice: preset.geminiVoice,
      error: status ? `Gemini TTS HTTP ${status}: ${msg}` : `Gemini TTS error: ${msg}`,
    };
  }
}

async function synthesizeDirectorAudio(text: string, rawVoice?: string): Promise<{
  ok: boolean;
  provider?: 'telnyx' | 'gemini_tts';
  voiceUsed?: string;
  mimeType?: string;
  buffer?: Buffer;
  fallbackReason?: string;
  allowBrowserFallback: boolean;
  error?: string;
}> {
  const preset = getDirectorVoicePreset(rawVoice);
  const telnyxConfigured = isTelnyxConfigured();
  const geminiConfigured = Boolean(process.env.GEMINI_API_KEY?.trim());
  const allowBrowserFallback = !telnyxConfigured && !geminiConfigured;
  const errors: string[] = [];

  if (preset.provider === 'gemini_tts') {
    // User explicitly selected a Gemini TTS voice -> try Gemini first, then Telnyx fallback
    const geminiRes = await synthesizeGeminiTtsBytes(text, preset);
    if (geminiRes.ok && geminiRes.buffer) {
      return {
        ok: true,
        provider: 'gemini_tts',
        voiceUsed: preset.id,
        mimeType: geminiRes.mimeType || 'audio/wav',
        buffer: geminiRes.buffer,
        allowBrowserFallback: false,
      };
    }
    if (geminiRes.error) errors.push(geminiRes.error);

    if (telnyxConfigured) {
      const telnyxRes = await synthesizeTelnyxSpeechBytes(text, preset.telnyxVoice);
      if (telnyxRes.ok && telnyxRes.buffer) {
        return {
          ok: true,
          provider: 'telnyx',
          voiceUsed: telnyxRes.voice || preset.telnyxVoice,
          mimeType: telnyxRes.mimeType || 'audio/mpeg',
          buffer: telnyxRes.buffer,
          fallbackReason: geminiRes.error,
          allowBrowserFallback: false,
        };
      }
      if (telnyxRes.error) errors.push(telnyxRes.error);
    }
  } else {
    // Default chain: Telnyx Neural TTS -> Gemini TTS (gemini-3.8-flash-lite-tts)
    const telnyxRes = await synthesizeTelnyxSpeechBytes(text, preset.telnyxVoice);
    if (telnyxRes.ok && telnyxRes.buffer) {
      return {
        ok: true,
        provider: 'telnyx',
        voiceUsed: telnyxRes.voice || preset.id,
        mimeType: telnyxRes.mimeType || 'audio/mpeg',
        buffer: telnyxRes.buffer,
        allowBrowserFallback: false,
      };
    }
    if (telnyxRes.error) errors.push(telnyxRes.error);

    if (geminiConfigured) {
      const geminiRes = await synthesizeGeminiTtsBytes(text, preset);
      if (geminiRes.ok && geminiRes.buffer) {
        return {
          ok: true,
          provider: 'gemini_tts',
          voiceUsed: geminiRes.voice || preset.geminiVoice,
          mimeType: geminiRes.mimeType || 'audio/wav',
          buffer: geminiRes.buffer,
          fallbackReason: telnyxRes.error,
          allowBrowserFallback: false,
        };
      }
      if (geminiRes.error) errors.push(geminiRes.error);
    }
  }

  return {
    ok: false,
    allowBrowserFallback,
    error: errors.join(' | ') || 'Neural TTS synthesis failed.',
  };
}

export function createVoiceRouter(): Router {
  const router = Router();
  const voiceLimiter = createIpRateLimiter({
    maxRequests: 40,
    windowMs: 60_000,
    label: 'voice',
  });

  router.get('/api/voice/capabilities', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      telnyxConfigured: isTelnyxConfigured(),
      geminiTtsConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      fallback:
        !isTelnyxConfigured() && !process.env.GEMINI_API_KEY?.trim()
          ? 'web_speech_api'
          : 'neural_only',
    });
  });

  router.post('/api/voice/stt', voiceLimiter, async (req: Request, res: Response) => {
    try {
      const { audioBase64, mimeType } = (req.body || {}) as {
        audioBase64?: string;
        mimeType?: string;
      };
      if (!audioBase64 || typeof audioBase64 !== 'string') {
        res.status(400).json({ error: 'Audio payload is required.' });
        return;
      }
      const result = await transcribeMicWithTelnyx({ audioBase64, mimeType });
      res.json(result);
    } catch (err) {
      res.status(500).json({
        ok: false,
        provider: 'web_speech_fallback',
        fallbackToWebSpeech: true,
        error: err instanceof Error ? err.message : 'Voice transcription failed.',
      });
    }
  });

  /**
   * Primary neural Director TTS endpoint:
   * - Telnyx Neural TTS (`POST https://api.telnyx.com/v2/text-to-speech/speech`, `output_type: "binary_output"`) -> returns real `audio/mpeg` bytes
   * - Fallback: Gemini TTS (`gemini-3.8-flash-lite-tts`) -> returns real `audio/wav` bytes
   * - NEVER silently falls back to robotic browser speech when TELNYX_API_KEY or GEMINI_API_KEY is configured.
   */
  router.post('/api/director-tts', voiceLimiter, async (req: Request, res: Response) => {
    try {
      const { text, voice } = (req.body || {}) as { text?: string; voice?: string };
      if (!text || typeof text !== 'string' || !text.trim()) {
        res.status(400).json({ ok: false, allowBrowserFallback: false, error: 'Text is required.' });
        return;
      }

      const result = await synthesizeDirectorAudio(text, voice);
      if (result.ok && result.buffer) {
        res.setHeader('Content-Type', result.mimeType || 'audio/mpeg');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-TTS-Provider', result.provider || 'telnyx');
        if (result.voiceUsed) {
          res.setHeader('X-TTS-Voice', result.voiceUsed);
        }
        if (result.fallbackReason) {
          res.setHeader(
            'X-TTS-Fallback-Reason',
            result.fallbackReason.replace(/[\r\n]+/g, ' ').slice(0, 180)
          );
        }
        res.status(200).send(result.buffer);
        return;
      }

      res.status(result.allowBrowserFallback ? 503 : 502).json({
        ok: false,
        allowBrowserFallback: result.allowBrowserFallback,
        error: result.error || 'Neural TTS unavailable.',
      });
    } catch (err) {
      const configured =
        isTelnyxConfigured() || Boolean(process.env.GEMINI_API_KEY?.trim());
      res.status(502).json({
        ok: false,
        allowBrowserFallback: !configured,
        error: err instanceof Error ? err.message : 'Director TTS failed.',
      });
    }
  });

  // Backwards-compatible JSON wrapper for /api/voice/tts using the exact same neural TTS chain
  router.post('/api/voice/tts', voiceLimiter, async (req: Request, res: Response) => {
    try {
      const { text, voice } = (req.body || {}) as { text?: string; voice?: string };
      if (!text || typeof text !== 'string' || !text.trim()) {
        res.status(400).json({ ok: false, error: 'Text is required.' });
        return;
      }

      const result = await synthesizeDirectorAudio(text, voice);
      if (result.ok && result.buffer && result.provider) {
        const ext = result.mimeType?.includes('wav') ? 'wav' : 'mp3';
        const audioUrl = saveMediaAsset(result.buffer, result.mimeType || 'audio/mpeg', ext);
        res.json({
          ok: true,
          provider: result.provider,
          voiceUsed: result.voiceUsed,
          audioUrl,
          mimeType: result.mimeType,
        });
        return;
      }

      res.status(result.allowBrowserFallback ? 503 : 502).json({
        ok: false,
        provider: result.allowBrowserFallback ? 'web_speech_fallback' : 'none',
        fallbackToWebSpeech: result.allowBrowserFallback,
        allowBrowserFallback: result.allowBrowserFallback,
        error: result.error || 'Neural TTS synthesis failed.',
      });
    } catch (err) {
      const configured =
        isTelnyxConfigured() || Boolean(process.env.GEMINI_API_KEY?.trim());
      res.status(502).json({
        ok: false,
        provider: configured ? 'none' : 'web_speech_fallback',
        fallbackToWebSpeech: !configured,
        allowBrowserFallback: !configured,
        error: err instanceof Error ? err.message : 'Voice synthesis failed.',
      });
    }
  });

  return router;
}
