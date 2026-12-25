import { Router, type Request, type Response } from 'express';
import {
  isTelnyxConfigured,
  synthesizeReplyWithTelnyx,
  transcribeMicWithTelnyx,
} from '../adapters/telnyxVoiceAdapter';
import { audioAi } from '../clients';
import { saveMediaAsset } from '../mediaStore';
import { createIpRateLimiter } from '../security';

async function synthesizeReplyWithGeminiTts(text: string): Promise<{
  ok: boolean;
  provider: 'gemini_tts' | 'web_speech_fallback';
  audioUrl?: string;
}> {
  if (!process.env.GEMINI_API_KEY?.trim()) {
    return { ok: false, provider: 'web_speech_fallback' };
  }
  try {
    const cleanText = text.replace(/\s+/g, ' ').trim().slice(0, 340);
    const ttsInteraction = await audioAi.interactions.create({
      model: 'gemini-3.8-flash-lite-tts',
      input: [
        {
          type: 'text',
          text: cleanText,
          annotations: [
            {
              type: 'speech_metadata',
              style: 'Warm, calm, concise personal Creative Director voice, clear conversational pacing',
            },
          ],
        },
      ],
      response_format: { type: 'audio' },
      generation_config: {
        speech_config: [{ language: 'en-US', voice: 'Kore' }],
      },
    });
    if (ttsInteraction?.output_audio?.data) {
      const wavBuf = Buffer.from(ttsInteraction.output_audio.data, 'base64');
      if (wavBuf.byteLength > 44) {
        const audioUrl = saveMediaAsset(wavBuf, 'audio/wav', 'wav');
        return { ok: true, provider: 'gemini_tts', audioUrl };
      }
    }
  } catch {
    // Fall through cleanly to browser Web Speech API
  }
  return { ok: false, provider: 'web_speech_fallback' };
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
      fallback: 'web_speech_api',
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

  // Chain: Telnyx TTS -> Gemini 3.8 Flash-Lite TTS -> Browser Web Speech API
  router.post('/api/voice/tts', voiceLimiter, async (req: Request, res: Response) => {
    try {
      const { text } = (req.body || {}) as { text?: string };
      if (!text || typeof text !== 'string' || !text.trim()) {
        res.status(400).json({ error: 'Text is required.' });
        return;
      }

      // 1. Primary: Telnyx TTS
      const telnyxResult = await synthesizeReplyWithTelnyx(text);
      if (telnyxResult.ok && telnyxResult.audioUrl) {
        res.json(telnyxResult);
        return;
      }

      // 2. Secondary: Gemini TTS (lightweight /api/media/:id WAV)
      const geminiResult = await synthesizeReplyWithGeminiTts(text);
      if (geminiResult.ok && geminiResult.audioUrl) {
        res.json(geminiResult);
        return;
      }

      // 3. Final fallback: Browser Web Speech API
      res.json({
        ok: false,
        provider: 'web_speech_fallback',
        fallbackToWebSpeech: true,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        provider: 'web_speech_fallback',
        fallbackToWebSpeech: true,
        error: err instanceof Error ? err.message : 'Voice synthesis failed.',
      });
    }
  });

  return router;
}
