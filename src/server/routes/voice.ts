import { Router, type Request, type Response } from 'express';
import {
  isTelnyxConfigured,
  synthesizeReplyWithTelnyx,
  transcribeMicWithTelnyx,
} from '../adapters/telnyxVoiceAdapter';
import { createIpRateLimiter } from '../security';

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

  router.post('/api/voice/tts', voiceLimiter, async (req: Request, res: Response) => {
    try {
      const { text } = (req.body || {}) as { text?: string };
      if (!text || typeof text !== 'string') {
        res.status(400).json({ error: 'Text is required.' });
        return;
      }
      const result = await synthesizeReplyWithTelnyx(text);
      res.json(result);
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
