import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router, type Request, type Response } from 'express';
import type { VisualDirectionMode } from '../../types/trailer';
import {
  createV1BetaInteraction,
  downloadGoogleMediaUri,
  extractGoogleErrorMessage,
  extractMediaFromInteraction,
  formatGeminiApiError,
  getV1BetaInteraction,
  sanitizeTrailerCopy,
  sleepMs,
} from '../clients';
import {
  MEDIA_STORE_DIR,
  UUID_V4_RE,
  activeRenderSessions,
  cleanupRenderSession,
  getFfmpegState,
  getMediaAsset,
  resolveConfinedSessionDir,
  runFfmpegEncode,
  saveMediaAsset,
} from '../mediaStore';
import { isE2bConfigured, renderVideoInE2bSandbox } from '../adapters/e2bAdapter';
import {
  YANDEX_GATEWAY_SAFE_BYTES,
  getS3StorageConfig,
  uploadMediaToYandexS3,
} from '../adapters/storageAdapter';
import { createIpRateLimiter } from '../security';

const S3_OFFLOAD_THRESHOLD_BYTES = 1_500_000; // 1.5 MB threshold (well below Yandex API Gateway's 2.5 MB cap)

async function saveMediaAssetOrS3(
  buffer: Buffer,
  mimeType: string,
  ext: string,
  prefix: string
): Promise<string> {
  const shouldOffload =
    getS3StorageConfig().configured &&
    (ext === 'mp4' ||
      buffer.byteLength >= S3_OFFLOAD_THRESHOLD_BYTES ||
      process.env.NODE_ENV === 'production');

  if (shouldOffload) {
    const uploaded = await uploadMediaToYandexS3({
      buffer,
      mimeType,
      ext,
      folder: 'media',
      prefix,
    });
    if (uploaded.ok && uploaded.downloadUrl) {
      return uploaded.downloadUrl;
    }
  }
  return saveMediaAsset(buffer, mimeType, ext);
}

interface AsyncOmniJobState {
  jobId: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  progressText: string;
  model: string;
  interactionId?: string;
  videoUrl?: string;
  mimeType?: string;
  source?: 'omni';
  modelUsed?: string;
  durationSec?: number;
  error?: string;
  httpStatus?: number;
  createdAt: number;
  updatedAt: number;
}

const omniMediaJobs = new Map<string, AsyncOmniJobState>();

function pruneExpiredOmniJobs(): void {
  const cutoff = Date.now() - 30 * 60 * 1000;
  for (const [id, job] of omniMediaJobs.entries()) {
    if (job.updatedAt < cutoff) {
      omniMediaJobs.delete(id);
    }
  }
}

async function runOmniBrollJobWorker(params: {
  jobId: string;
  prompt: string;
  aspectRatio: '9:16' | '16:9';
  duration: '4s' | '5s' | '6s' | '8s' | '10s' | '12s';
}): Promise<void> {
  const { jobId, prompt, aspectRatio, duration } = params;
  const updateJob = (patch: Partial<AsyncOmniJobState>) => {
    const existing = omniMediaJobs.get(jobId);
    if (!existing) return;
    omniMediaJobs.set(jobId, { ...existing, ...patch, updatedAt: Date.now() });
  };

  try {
    updateJob({ status: 'running', progressText: 'Submitting Omni 1.2 Flash render job...' });

    const createRes = await createV1BetaInteraction(
      {
        model: 'gemini-omni-1.2-flash',
        background: true,
        input: prompt,
        response_format: {
          type: 'video',
          aspect_ratio: aspectRatio,
          resolution: '720p',
          duration,
          delivery: 'uri',
        },
      },
      45_000
    );

    if (!createRes.ok || !createRes.data) {
      updateJob({
        status: 'failed',
        httpStatus: createRes.status,
        error:
          createRes.errorMessage || `Omni 1.2 Flash rejected request (HTTP ${createRes.status}).`,
        progressText: `Omni failed (HTTP ${createRes.status})`,
      });
      return;
    }

    let currentData: Record<string, unknown> = createRes.data;
    const interactionId = String(
      currentData.id ||
        (typeof currentData.name === 'string' ? currentData.name.split('/').pop() : '') ||
        ''
    ).trim();

    updateJob({
      interactionId: interactionId || undefined,
      progressText: 'Omni 1.2 Flash rendering live clip...',
    });

    const startedAt = Date.now();
    let statusStr = String(currentData.status || '').toLowerCase();

    if (
      interactionId &&
      statusStr !== 'completed' &&
      !extractMediaFromInteraction(currentData, 'video')
    ) {
      for (let poll = 0; poll < 65; poll++) {
        await sleepMs(4000);
        const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
        updateJob({ progressText: `Rendering Omni video (${elapsedSec}s)...` });

        const pollRes = await getV1BetaInteraction(interactionId, 20_000);
        if (!pollRes.ok) {
          if (pollRes.status >= 500 || pollRes.status === 429) continue;
          updateJob({
            status: 'failed',
            httpStatus: pollRes.status,
            error: pollRes.errorMessage,
            progressText: `Omni poll failed (HTTP ${pollRes.status})`,
          });
          return;
        }
        if (pollRes.data) {
          currentData = pollRes.data;
          statusStr = String(currentData.status || '').toLowerCase();
          if (statusStr === 'completed' || extractMediaFromInteraction(currentData, 'video')) {
            break;
          }
          if (statusStr === 'failed' || statusStr === 'cancelled') {
            const errMsg = extractGoogleErrorMessage(currentData, 502, JSON.stringify(currentData));
            updateJob({
              status: 'failed',
              httpStatus: 502,
              error: `Omni interaction ${statusStr}: ${errMsg}`,
              progressText: `Omni render ${statusStr}`,
            });
            return;
          }
        }
      }
    }

    const extracted = extractMediaFromInteraction(currentData, 'video');
    if (!extracted || (!extracted.data && !extracted.uri)) {
      updateJob({
        status: 'failed',
        httpStatus: 502,
        error: `Gemini Omni 1.2 Flash finished (${statusStr || 'timeout'}) without returning playable video data.`,
        progressText: 'Omni returned no video payload',
      });
      return;
    }

    updateJob({ progressText: 'Saving Omni MP4 to local studio media cache...' });

    let videoBuf: Buffer;
    let mimeType = extracted.mimeType || 'video/mp4';
    if (extracted.data) {
      videoBuf = Buffer.from(extracted.data, 'base64');
    } else {
      const downloaded = await downloadGoogleMediaUri(extracted.uri!, mimeType);
      videoBuf = downloaded.buffer;
      mimeType = downloaded.mimeType || 'video/mp4';
    }

    const videoUrl = await saveMediaAssetOrS3(videoBuf, mimeType, 'mp4', 'omni-broll');
    updateJob({
      status: 'completed',
      videoUrl,
      mimeType,
      source: 'omni',
      modelUsed: 'gemini-omni-1.2-flash',
      durationSec: parseInt(duration, 10) || 5,
      progressText: 'Omni 1.2 Flash clip ready',
    });
  } catch (err: unknown) {
    updateJob({
      status: 'failed',
      httpStatus: 500,
      error: err instanceof Error ? err.message : 'Unexpected Omni worker error.',
      progressText: 'Omni worker failed',
    });
  }
}

export function createMediaRouter(): Router {
  const router = Router();
  const mediaGenRateLimit = createIpRateLimiter({
    windowMs: 60_000,
    maxRequests: 24,
    label: 'media generation',
  });

  router.get('/api/capabilities', (_req: Request, res: Response) => {
    const hasE2bCloudFfmpeg = isE2bConfigured();
    const hasLocalFfmpeg = getFfmpegState().available;
    res.json({
      hasFfmpeg: hasE2bCloudFfmpeg || hasLocalFfmpeg,
      hasE2bCloudFfmpeg,
      hasLocalFfmpeg,
    });
  });

  // Cloud FFmpeg (E2B) 720p MP4 Export Route — 0% mobile browser RAM load
  router.post('/api/render-cloud', mediaGenRateLimit, async (req: Request, res: Response) => {
    try {
      if (!isE2bConfigured()) {
        res.status(501).json({
          ok: false,
          error: 'E2B_API_KEY is not configured — switch to Browser WebCodecs fallback.',
        });
        return;
      }

      const body = (req.body || {}) as {
        width?: number;
        height?: number;
        fps?: number;
        productName?: string;
        domain?: string;
        companyId?: string;
        subBrandId?: string;
        productId?: string;
        audioWavBase64?: string;
        returnUrl?: boolean;
        scenes?: Array<{
          headline?: string;
          subtitle?: string;
          durationSec?: number;
          bgHex?: string;
          accentHex?: string;
          textHex?: string;
        }>;
      };

      const renderResult = await renderVideoInE2bSandbox({
        width: Number(body.width) || 720,
        height: Number(body.height) || 1280,
        fps: Number(body.fps) || 24,
        productName: String(body.productName || 'PulseCut Studio'),
        domain: String(body.domain || ''),
        audioWavBase64: typeof body.audioWavBase64 === 'string' ? body.audioWavBase64 : undefined,
        scenes: Array.isArray(body.scenes)
          ? body.scenes.map((sc) => ({
              headline: String(sc?.headline || ''),
              subtitle: String(sc?.subtitle || ''),
              durationSec: Number(sc?.durationSec) || 2.5,
              bgHex: sc?.bgHex,
              accentHex: sc?.accentHex,
              textHex: sc?.textHex,
            }))
          : [],
      });

      // Always offload exported MP4s to Yandex S3 when configured so responses stay tiny JSON (< 1 KB)
      // and never hit Yandex API Gateway's 2.5 MB response payload limit.
      if (getS3StorageConfig().configured) {
        const uploaded = await uploadMediaToYandexS3({
          buffer: renderResult.mp4Buffer,
          mimeType: 'video/mp4',
          ext: 'mp4',
          folder: 'exports',
          prefix: 'e2b-export',
        });
        if (uploaded.ok && uploaded.downloadUrl) {
          res.json({
            ok: true,
            engine: 'e2b_ffmpeg',
            sandboxId: renderResult.sandboxId,
            downloadUrl: uploaded.downloadUrl,
            publicUrl: uploaded.publicUrl,
            bucket: uploaded.bucket,
            s3Key: uploaded.key,
            provider: 's3_yandex',
            width: renderResult.width,
            height: renderResult.height,
            fps: renderResult.fps,
            durationSec: renderResult.durationSec,
            elapsedMs: renderResult.elapsedMs,
            byteLength: renderResult.mp4Buffer.byteLength,
          });
          return;
        }
        if (
          process.env.NODE_ENV === 'production' &&
          renderResult.mp4Buffer.byteLength > YANDEX_GATEWAY_SAFE_BYTES
        ) {
          res.status(502).json({
            ok: false,
            error:
              uploaded.error ||
              'Rendered MP4 exceeds the 2.5 MB gateway response limit and Yandex S3 upload failed.',
          });
          return;
        }
      } else if (
        process.env.NODE_ENV === 'production' &&
        renderResult.mp4Buffer.byteLength > YANDEX_GATEWAY_SAFE_BYTES
      ) {
        res.status(413).json({
          ok: false,
          error:
            'Rendered MP4 exceeds the 2.5 MB gateway response limit; configure YANDEX_S3_* credentials for direct S3 download URLs.',
        });
        return;
      }

      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Content-Length', String(renderResult.mp4Buffer.byteLength));
      res.setHeader('X-Render-Engine', 'e2b_ffmpeg');
      res.setHeader('X-Render-Elapsed-Ms', String(renderResult.elapsedMs));
      res.send(renderResult.mp4Buffer);
    } catch (err: unknown) {
      res.status(502).json({
        ok: false,
        error:
          err instanceof Error ? err.message : 'E2B Cloud FFmpeg export failed unexpectedly.',
      });
    }
  });

  router.get('/api/jobs/:jobId', (req: Request, res: Response) => {
    pruneExpiredOmniJobs();
    const jobId = String(req.params.jobId || '').trim();
    if (!UUID_V4_RE.test(jobId)) {
      res.status(400).json({ error: 'Invalid job identifier.' });
      return;
    }
    const job = omniMediaJobs.get(jobId);
    if (!job) {
      res.status(404).json({ error: 'Job expired or not found.' });
      return;
    }
    res.json({
      jobId: job.jobId,
      status: job.status,
      progressText: job.progressText,
      videoUrl: job.videoUrl,
      mimeType: job.mimeType,
      source: job.source,
      modelUsed: job.modelUsed,
      durationSec: job.durationSec,
      error: job.error,
      httpStatus: job.httpStatus,
    });
  });

  router.post('/api/test-live-models', mediaGenRateLimit, async (_req: Request, res: Response) => {
    const hasApiKey = Boolean(process.env.GEMINI_API_KEY?.trim());
    if (!hasApiKey) {
      res.json({
        checkedAt: new Date().toISOString(),
        hasApiKey: false,
        models: [
          {
            id: 'gemini-omni-1.2-flash',
            label: 'Omni 1.2 Flash Video',
            ready: false,
            httpStatus: 500,
            latencyMs: 0,
            message: 'Server media API key is not configured.',
          },
          {
            id: 'lyria-3.5',
            label: 'Lyria 3.5 Music',
            ready: false,
            httpStatus: 500,
            latencyMs: 0,
            message: 'Server media API key is not configured.',
          },
          {
            id: 'gemini-nano-banana-3',
            label: 'Nano Banana 3 Photos',
            ready: false,
            httpStatus: 500,
            latencyMs: 0,
            message: 'Server media API key is not configured.',
          },
        ],
      });
      return;
    }

    const probeOmni = async () => {
      const t0 = Date.now();
      const resp = await createV1BetaInteraction(
        {
          model: 'gemini-omni-1.2-flash',
          background: true,
          input:
            'Sunlit African primary school courtyard in warm morning daylight, calm camera drift, no text',
          response_format: {
            type: 'video',
            aspect_ratio: '9:16',
            resolution: '720p',
            duration: '4s',
            delivery: 'uri',
          },
        },
        20_000
      );
      const latencyMs = Date.now() - t0;
      const interactionId = String(resp.data?.id || '');
      if (resp.ok) {
        return {
          id: 'gemini-omni-1.2-flash',
          label: 'Omni 1.2 Flash Video',
          ready: true,
          httpStatus: resp.status,
          latencyMs,
          message: interactionId
            ? `Live /v1beta/interactions accepted async video job (${interactionId.slice(0, 14)}...)`
            : 'Live /v1beta/interactions accepted video request.',
        };
      }
      return {
        id: 'gemini-omni-1.2-flash',
        label: 'Omni 1.2 Flash Video',
        ready: false,
        httpStatus: resp.status,
        latencyMs,
        message: resp.errorMessage,
      };
    };

    const probeLyria = async () => {
      const t0 = Date.now();
      const [primary, fallback] = await Promise.all([
        createV1BetaInteraction(
          {
            model: 'lyria-3.5',
            input:
              'Subtle warm modern instrumental underscore, soft piano and clean rhythm, no vocals, 15 seconds',
          },
          18_000
        ),
        createV1BetaInteraction(
          {
            model: 'lyria-3-clip-preview',
            input:
              'Subtle warm modern instrumental underscore, soft piano and clean rhythm, no vocals, 15 seconds',
          },
          18_000
        ),
      ]);
      const latencyMs = Date.now() - t0;
      if (primary.ok) {
        return {
          id: 'lyria-3.5',
          label: 'Lyria 3.5 Music',
          ready: true,
          httpStatus: primary.status,
          latencyMs,
          fallbackModel: 'lyria-3-clip-preview',
          fallbackReady: fallback.ok,
          message: 'Live /v1beta/interactions lyria-3.5 ready.',
        };
      }
      if (fallback.ok) {
        return {
          id: 'lyria-3.5',
          label: 'Lyria 3.5 Music',
          ready: false,
          httpStatus: fallback.status,
          latencyMs,
          fallbackModel: 'lyria-3-clip-preview',
          fallbackReady: true,
          message: `lyria-3.5 returned HTTP ${primary.status}; fallback lyria-3-clip-preview is LIVE on /v1beta/interactions.`,
        };
      }
      return {
        id: 'lyria-3.5',
        label: 'Lyria 3.5 Music',
        ready: false,
        httpStatus: primary.status,
        latencyMs,
        fallbackModel: 'lyria-3-clip-preview',
        fallbackReady: false,
        message: `lyria-3.5: ${primary.errorMessage} | fallback lyria-3-clip-preview: ${fallback.errorMessage}`,
      };
    };

    const probeNanoBanana = async () => {
      const t0 = Date.now();
      const primary = await createV1BetaInteraction(
        {
          model: 'gemini-nano-banana-3',
          input: 'Warm sunlit classroom wooden desk with neat exercise book, 35mm photography, no text',
          response_format: { type: 'image', aspect_ratio: '9:16', image_size: '1K' },
        },
        30_000
      );
      if (primary.ok) {
        return {
          id: 'gemini-nano-banana-3',
          label: 'Nano Banana 3 Photos',
          ready: true,
          httpStatus: primary.status,
          latencyMs: Date.now() - t0,
          message: 'Live /v1beta/interactions gemini-nano-banana-3 ready.',
        };
      }
      const fallback = await createV1BetaInteraction(
        {
          model: 'gemini-3.1-flash-lite-image',
          input: 'Warm sunlit classroom wooden desk with neat exercise book, 35mm photography, no text',
          response_format: { type: 'image', aspect_ratio: '9:16', image_size: '1K' },
        },
        30_000
      );
      const latencyMs = Date.now() - t0;
      if (fallback.ok) {
        return {
          id: 'gemini-nano-banana-3',
          label: 'Nano Banana 3 Photos',
          ready: true,
          httpStatus: fallback.status,
          latencyMs,
          fallbackModel: 'gemini-3.1-flash-lite-image',
          fallbackReady: true,
          message: `gemini-nano-banana-3 returned HTTP ${primary.status}; fallback gemini-3.1-flash-lite-image is LIVE.`,
        };
      }
      return {
        id: 'gemini-nano-banana-3',
        label: 'Nano Banana 3 Photos',
        ready: false,
        httpStatus: primary.status,
        latencyMs,
        fallbackModel: 'gemini-3.1-flash-lite-image',
        fallbackReady: false,
        message: `gemini-nano-banana-3: ${primary.errorMessage}`,
      };
    };

    const models = await Promise.all([probeOmni(), probeLyria(), probeNanoBanana()]);
    res.json({ checkedAt: new Date().toISOString(), hasApiKey: true, models });
  });

  router.get('/api/media/:id', async (req: Request, res: Response) => {
    const id = String(req.params.id || '').trim();
    if (!UUID_V4_RE.test(id)) {
      res.status(400).json({ error: 'Invalid media identifier.' });
      return;
    }
    const entry = getMediaAsset(id);
    if (!entry || !entry.filePath.startsWith(MEDIA_STORE_DIR + path.sep) || !fs.existsSync(entry.filePath)) {
      res.status(404).json({ error: 'Media asset expired or not found.' });
      return;
    }

    const totalSize = entry.size;
    const rangeHeader = req.headers.range;

    // Protect Yandex API Gateway's 2.5 MB limit by offloading oversized local media to Yandex S3
    if (!rangeHeader && totalSize > YANDEX_GATEWAY_SAFE_BYTES && getS3StorageConfig().configured) {
      try {
        const ext = path.extname(entry.filePath).replace(/^\./, '') || 'bin';
        const uploaded = await uploadMediaToYandexS3({
          buffer: fs.readFileSync(entry.filePath),
          mimeType: entry.mimeType,
          ext,
          folder: 'media',
          prefix: 'media-offload',
        });
        if (uploaded.ok && uploaded.downloadUrl) {
          res.redirect(302, uploaded.downloadUrl);
          return;
        }
      } catch {
        // Fall through to local stream if S3 upload fails
      }
    }

    res.setHeader('Content-Type', entry.mimeType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'public, max-age=3600');

    if (rangeHeader) {
      const match = rangeHeader.match(/bytes=(\d*)-(\d*)/);
      if (match) {
        const start = match[1] ? parseInt(match[1], 10) : 0;
        const end = match[2] ? Math.min(totalSize - 1, parseInt(match[2], 10)) : totalSize - 1;
        if (start >= 0 && start <= end && end < totalSize) {
          res.status(206);
          res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
          res.setHeader('Content-Length', String(end - start + 1));
          fs.createReadStream(entry.filePath, { start, end }).pipe(res);
          return;
        }
      }
    }

    res.setHeader('Content-Length', String(totalSize));
    fs.createReadStream(entry.filePath).pipe(res);
  });

  router.post('/api/generate-music', mediaGenRateLimit, async (req: Request, res: Response) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({ error: 'GEMINI_API_KEY is not configured.' });
        return;
      }

      const rawDirection = String(req.body?.visualDirection || 'luxury_editorial');
      const visualDirection: VisualDirectionMode =
        rawDirection === 'kinetic_collage' || rawDirection === 'dark_tech_launch'
          ? rawDirection
          : 'luxury_editorial';
      const productName = sanitizeTrailerCopy(String(req.body?.productName || 'Brand Film'), 5);
      const requestedDuration = Math.max(30, Math.min(120, Number(req.body?.durationSec) || 35));

      const moodTone =
        visualDirection === 'kinetic_collage'
          ? 'Three-act editorial groove with Rhodes chords and crisp percussion: Act 1 tense curious minimal intro, Act 2 dramatic rhythmic drop on the narrative turn, Act 3 warm confident bright lift on resolution'
          : visualDirection === 'dark_tech_launch'
            ? 'Three-act modern cinematic analog synth score: Act 1 tense minimal curious pulse, Act 2 deep dramatic sub-drop on the turning point, Act 3 sleek confident uplifting harmonic lift on resolution'
            : 'Three-act cinematic felt-piano and warm acoustic underscore: Act 1 tense curious minimal intro, Act 2 dramatic rhythmic drop on the turning point, Act 3 warm confident uplifting crescendo on resolution';

      const prompt = `${moodTone}. Pure instrumental, no vocals, clear vocal headroom for spoken voiceover, ${requestedDuration} seconds total duration, tailored for ${productName}.`;

      const attemptLyriaOnV1Beta = async (
        modelId: 'lyria-3.5' | 'lyria-3-pro-preview' | 'lyria-3-clip-preview'
      ) => {
        const timeoutMs = modelId === 'lyria-3-pro-preview' ? 60_000 : 45_000;
        let resp = await createV1BetaInteraction({ model: modelId, input: prompt }, timeoutMs);
        if (!resp.ok && resp.status === 400 && /response_format/i.test(resp.errorMessage)) {
          resp = await createV1BetaInteraction(
            { model: modelId, input: prompt, response_format: { type: 'audio' } },
            timeoutMs
          );
        }
        if (!resp.ok || !resp.data) {
          return { ok: false as const, status: resp.status, error: resp.errorMessage };
        }

        const extracted = extractMediaFromInteraction(resp.data, 'audio');
        if (!extracted || (!extracted.data && !extracted.uri)) {
          return {
            ok: false as const,
            status: 502,
            error: `${modelId} returned HTTP ${resp.status} without audio bytes.`,
          };
        }

        let buf: Buffer;
        let mimeType = extracted.mimeType || 'audio/wav';
        if (extracted.data) {
          buf = Buffer.from(extracted.data, 'base64');
        } else {
          const downloaded = await downloadGoogleMediaUri(extracted.uri!, mimeType);
          buf = downloaded.buffer;
          mimeType = downloaded.mimeType || 'audio/wav';
        }
        const ext = mimeType.includes('mpeg') || mimeType.includes('mp3') ? 'mp3' : 'wav';
        const audioUrl = await saveMediaAssetOrS3(buf, mimeType, ext, 'lyria-score');
        return { ok: true as const, audioUrl, mimeType, modelUsed: modelId };
      };

      const candidates: Array<'lyria-3.5' | 'lyria-3-pro-preview' | 'lyria-3-clip-preview'> =
        requestedDuration > 35
          ? ['lyria-3.5', 'lyria-3-pro-preview', 'lyria-3-clip-preview']
          : ['lyria-3.5', 'lyria-3-clip-preview'];

      const errors: string[] = [];
      let primaryStatus = 502;
      for (const modelId of candidates) {
        const result = await attemptLyriaOnV1Beta(modelId);
        if (result.ok) {
          res.json({
            audioUrl: result.audioUrl,
            mimeType: result.mimeType,
            modelUsed: result.modelUsed,
          });
          return;
        }
        if (errors.length === 0) primaryStatus = result.status;
        errors.push(`${modelId} (${result.error})`);
      }

      res.status(primaryStatus >= 400 && primaryStatus < 600 ? primaryStatus : 502).json({
        error: errors.join(' | '),
        httpStatus: primaryStatus,
        model: 'lyria-3.5',
      });
    } catch (err: unknown) {
      const msg = formatGeminiApiError(err, 'Studio music generation failed.');
      res.status(500).json({ error: msg, model: 'lyria-3.5' });
    }
  });

  router.post('/api/generate-broll', mediaGenRateLimit, async (req: Request, res: Response) => {
    try {
      pruneExpiredOmniJobs();
      const aspectRatio = String(req.body?.aspectRatio || '9:16');
      const allowedDurs = ['4s', '5s', '6s', '8s', '10s', '12s'] as const;
      const durationChoice: '4s' | '5s' | '6s' | '8s' | '10s' | '12s' = allowedDurs.includes(
        req.body?.duration
      )
        ? req.body.duration
        : '10s';
      const query = sanitizeTrailerCopy(
        String(req.body?.query || 'modern business team working in sunlit office'),
        18
      );
      const casting = String(req.body?.visualCastingAndSetting || '').trim().slice(0, 480);
      const rawPrompt = String(
        req.body?.prompt ||
          `Cinematic live-action documentary footage of ${query}, warm natural daylight, authentic human motion, shallow depth of field, handheld camera movement, zero text overlays.`
      )
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 1400);
      const castingClause =
        casting && !rawPrompt.toLowerCase().includes(casting.slice(0, 24).toLowerCase())
          ? ` MANDATORY LOCAL CASTING & SETTING: ${casting}`
          : '';
      const prompt = `${rawPrompt}${castingClause} Natural live-action motion, realistic skin tones and authentic local setting, warm cinematic lighting, zero on-screen text, zero logos, zero watermarks, never radio studios or mixing consoles.`;

      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({
          error: 'GEMINI_API_KEY is not configured for Gemini Omni 1.2 Flash video generation.',
          model: 'gemini-omni-1.2-flash',
        });
        return;
      }

      const omniAspect: '9:16' | '16:9' = aspectRatio === '9:16' ? '9:16' : '16:9';
      const jobId = crypto.randomUUID();
      const now = Date.now();
      omniMediaJobs.set(jobId, {
        jobId,
        status: 'queued',
        progressText: `Queued Omni 1.2 Flash ${durationChoice} live clip...`,
        model: 'gemini-omni-1.2-flash',
        createdAt: now,
        updatedAt: now,
      });

      void runOmniBrollJobWorker({
        jobId,
        prompt,
        aspectRatio: omniAspect,
        duration: durationChoice,
      });

      res.status(202).json({
        jobId,
        status: 'queued',
        model: 'gemini-omni-1.2-flash',
        progressText: `Queued Omni 1.2 Flash ${durationChoice} live clip...`,
      });
    } catch (err: unknown) {
      const msg = formatGeminiApiError(
        err,
        'Failed to start Gemini Omni 1.2 Flash background job.'
      );
      res.status(500).json({ error: msg, model: 'gemini-omni-1.2-flash' });
    }
  });

  router.post(
    '/api/generate-editorial-prop',
    mediaGenRateLimit,
    async (req: Request, res: Response) => {
      try {
        if (!process.env.GEMINI_API_KEY) {
          res.status(500).json({ error: 'GEMINI_API_KEY is not configured.' });
          return;
        }

        const rawAspect = String(req.body?.aspectRatio || '9:16');
        const aspectRatio: '9:16' | '16:9' | '1:1' =
          rawAspect === '16:9' ? '16:9' : rawAspect === '1:1' ? '1:1' : '9:16';
        const sceneIndex = Number.isFinite(Number(req.body?.sceneIndex))
          ? Number(req.body.sceneIndex)
          : 0;

        const casting = String(req.body?.visualCastingAndSetting || '').trim().slice(0, 460);
        const rawPrompt = String(
          req.body?.prompt ||
            'Editorial 35mm commercial photograph of a modern sunlit workspace with authentic human focus and warm daylight'
        )
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 950);

        const framingAngles = [
          'medium documentary close-up, warm natural morning sunlight',
          'over-the-shoulder editorial framing, shallow depth of field, subtle film grain',
          'cinematic portrait composition, natural window light, rich warm tones',
          'intimate storytelling framing, authentic textures and calm warm lighting',
        ];
        const angleCue = framingAngles[Math.abs(sceneIndex) % framingAngles.length];
        const castingClause =
          casting && !rawPrompt.toLowerCase().includes(casting.slice(0, 24).toLowerCase())
            ? ` MANDATORY LOCAL CASTING & SETTING: ${casting}`
            : '';

        const prompt = `${rawPrompt}.${castingClause} Ultra-realistic full-bleed 35mm commercial photography, ${angleCue}, rich dynamic range, authentic local people and real spaces, zero text overlays, zero watermarks, zero logos, never radio studios or mixing consoles.`;

        const modelCandidates = [
          'gemini-nano-banana-3',
          'gemini-nano-banana-2.1',
          'gemini-3.1-flash-lite-image',
          'gemini-3.1-flash-image',
        ] as const;

        let finalBuf: Buffer | null = null;
        let mimeType = 'image/png';
        let modelUsed: string = modelCandidates[0];
        let lastError = 'Image generation failed.';
        let lastStatus = 502;

        for (const candidateModel of modelCandidates) {
          const resp = await createV1BetaInteraction(
            {
              model: candidateModel,
              input: prompt,
              response_format: {
                type: 'image',
                aspect_ratio: aspectRatio,
                image_size: '1K',
              },
            },
            75_000
          );

          if (!resp.ok || !resp.data) {
            lastError = `${candidateModel}: ${resp.errorMessage}`;
            lastStatus = resp.status;
            continue;
          }

          const extracted = extractMediaFromInteraction(resp.data, 'image');
          if (extracted?.data) {
            finalBuf = Buffer.from(extracted.data, 'base64');
            mimeType = extracted.mimeType || 'image/png';
            modelUsed = candidateModel;
            break;
          }
          if (extracted?.uri) {
            try {
              const downloaded = await downloadGoogleMediaUri(extracted.uri, 'image/png');
              finalBuf = downloaded.buffer;
              mimeType = downloaded.mimeType || 'image/png';
              modelUsed = candidateModel;
              break;
            } catch (dlErr: unknown) {
              lastError = dlErr instanceof Error ? dlErr.message : 'Failed downloading image URI.';
            }
          }
        }

        if (!finalBuf) {
          res.status(lastStatus >= 400 && lastStatus < 600 ? lastStatus : 502).json({
            error: lastError,
            httpStatus: lastStatus,
            model: 'gemini-nano-banana-3',
          });
          return;
        }

        const ext = mimeType.includes('jpeg') || mimeType.includes('jpg') ? 'jpg' : 'png';
        const imageUrl = await saveMediaAssetOrS3(finalBuf, mimeType, ext, 'editorial-photo');
        res.json({ imageUrl, mimeType, modelUsed, isFullBleedPhoto: true });
      } catch (err: unknown) {
        const msg = formatGeminiApiError(err, 'Editorial photography generation failed.');
        res.status(500).json({ error: msg, model: 'gemini-nano-banana-3' });
      }
    }
  );

  router.post('/api/render-server/start', async (req: Request, res: Response) => {
    try {
      if (!getFfmpegState().available) {
        res.status(501).json({
          error: 'FFmpeg is unavailable on this server; using Browser WebCodecs automatically.',
        });
        return;
      }

      const fps: 30 | 60 = Number(req.body?.fps) === 60 ? 60 : 30;
      const width = Math.max(200, Math.min(2160, Math.round(Number(req.body?.width) || 1080)));
      const height = Math.max(200, Math.min(2160, Math.round(Number(req.body?.height) || 1920)));
      const totalFrames = Math.max(
        10,
        Math.min(4000, Math.round(Number(req.body?.totalFrames) || 900))
      );
      const audioWavBase64 = String(req.body?.audioWavBase64 || '');
      if (!audioWavBase64 || audioWavBase64.length < 64) {
        res.status(400).json({ error: 'Mastered WAV audio payload is required.' });
        return;
      }

      const sessionId = crypto.randomUUID();
      const sessionDir = resolveConfinedSessionDir(sessionId);
      fs.mkdirSync(sessionDir, { recursive: true });

      const audioPath = path.resolve(sessionDir, 'master_audio.wav');
      if (!audioPath.startsWith(sessionDir + path.sep)) {
        cleanupRenderSession(sessionId);
        throw new Error('Invalid audio path.');
      }
      fs.writeFileSync(audioPath, Buffer.from(audioWavBase64, 'base64'));

      activeRenderSessions.set(sessionId, {
        id: sessionId,
        dir: sessionDir,
        fps,
        width,
        height,
        nextFrameIndex: 0,
        totalFrames,
        createdAt: Date.now(),
      });

      res.json({ sessionId, jobId: sessionId });
    } catch (err: unknown) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to initialize server FFmpeg session.',
      });
    }
  });

  router.post('/api/render-server/chunk', async (req: Request, res: Response) => {
    try {
      const sessionId = String(req.body?.sessionId || req.body?.jobId || '');
      const session = activeRenderSessions.get(sessionId);
      if (!session) {
        res.status(404).json({ error: 'Render session expired or not found.' });
        return;
      }

      const rawFrames = Array.isArray(req.body?.framesJpegBase64)
        ? req.body.framesJpegBase64
        : Array.isArray(req.body?.framesBase64)
          ? req.body.framesBase64
          : [];
      if (!rawFrames.length || rawFrames.length > 40) {
        res.status(400).json({ error: 'Frame batch must contain 1 to 40 JPEG frames.' });
        return;
      }

      for (const rawFrame of rawFrames) {
        if (session.nextFrameIndex >= 4000) break;
        const cleanB64 = String(rawFrame || '').replace(/^data:image\/jpe?g;base64,/i, '');
        const frameName = `frame_${String(session.nextFrameIndex).padStart(6, '0')}.jpg`;
        const framePath = path.resolve(session.dir, frameName);
        if (!framePath.startsWith(session.dir + path.sep)) {
          throw new Error('Frame path escaped session directory.');
        }
        fs.writeFileSync(framePath, Buffer.from(cleanB64, 'base64'));
        session.nextFrameIndex += 1;
      }

      res.json({ writtenFrames: session.nextFrameIndex });
    } catch (err: unknown) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to write frame batch.',
      });
    }
  });

  const finalizeHandler = async (req: Request, res: Response) => {
    const sessionId = String(req.body?.sessionId || req.body?.jobId || '');
    const session = activeRenderSessions.get(sessionId);
    if (!session) {
      res.status(404).json({ error: 'Render session expired or not found.' });
      return;
    }

    try {
      if (session.nextFrameIndex < 2) {
        res.status(400).json({ error: 'Not enough rendered frames uploaded to encode MP4.' });
        return;
      }

      const inputPattern = path.resolve(session.dir, 'frame_%06d.jpg');
      const audioPath = path.resolve(session.dir, 'master_audio.wav');
      const outputMp4Path = path.resolve(session.dir, 'output.mp4');

      if (
        !inputPattern.startsWith(session.dir + path.sep) ||
        !audioPath.startsWith(session.dir + path.sep) ||
        !outputMp4Path.startsWith(session.dir + path.sep)
      ) {
        throw new Error('Confined FFmpeg path check failed.');
      }

      const evenW = Math.max(2, Math.floor(session.width / 2) * 2);
      const evenH = Math.max(2, Math.floor(session.height / 2) * 2);

      await runFfmpegEncode([
        '-y',
        '-framerate',
        String(session.fps),
        '-i',
        inputPattern,
        '-i',
        audioPath,
        '-vf',
        `scale=${evenW}:${evenH}`,
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '20',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '160k',
        '-movflags',
        '+faststart',
        '-shortest',
        outputMp4Path,
      ]);

      const mp4Buffer = fs.readFileSync(outputMp4Path);

      // Upload exported MP4 directly to Yandex S3 and return a tiny JSON presigned download URL
      // to stay well below Yandex API Gateway's 2.5 MB response payload limit.
      if (getS3StorageConfig().configured) {
        const uploaded = await uploadMediaToYandexS3({
          buffer: mp4Buffer,
          mimeType: 'video/mp4',
          ext: 'mp4',
          folder: 'exports',
          prefix: 'ffmpeg-export',
        });
        if (uploaded.ok && uploaded.downloadUrl) {
          res.json({
            ok: true,
            engine: 'server_ffmpeg',
            downloadUrl: uploaded.downloadUrl,
            publicUrl: uploaded.publicUrl,
            bucket: uploaded.bucket,
            s3Key: uploaded.key,
            provider: 's3_yandex',
            width: evenW,
            height: evenH,
            fps: session.fps,
            byteLength: mp4Buffer.byteLength,
          });
          return;
        }
        if (
          process.env.NODE_ENV === 'production' &&
          mp4Buffer.byteLength > YANDEX_GATEWAY_SAFE_BYTES
        ) {
          res.status(502).json({
            ok: false,
            error:
              uploaded.error ||
              'Exported MP4 exceeds the 2.5 MB gateway response limit and Yandex S3 upload failed.',
          });
          return;
        }
      } else if (
        process.env.NODE_ENV === 'production' &&
        mp4Buffer.byteLength > YANDEX_GATEWAY_SAFE_BYTES
      ) {
        res.status(413).json({
          ok: false,
          error:
            'Exported MP4 exceeds the 2.5 MB gateway response limit; configure YANDEX_S3_* credentials for direct S3 download URLs.',
        });
        return;
      }

      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Content-Length', String(mp4Buffer.byteLength));
      res.send(mp4Buffer);
    } catch (err: unknown) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Server FFmpeg H.264 encode failed.',
      });
    } finally {
      cleanupRenderSession(sessionId);
    }
  };

  router.post('/api/render-server/finalize', finalizeHandler);
  router.post('/api/render-server', finalizeHandler);

  router.post('/api/render-server/cancel', (req: Request, res: Response) => {
    const sessionId = String(req.body?.sessionId || req.body?.jobId || '');
    if (UUID_V4_RE.test(sessionId)) {
      cleanupRenderSession(sessionId);
    }
    res.json({ ok: true });
  });

  return router;
}
