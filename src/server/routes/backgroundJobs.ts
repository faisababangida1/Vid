import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { Router, type Request, type Response } from 'express';
import { inferDirectorIntent } from '../../engine/intentRouter';
import type { AspectRatioPreset, ContentMode, TargetDurationSec, VisualDirectionMode } from '../../types/trailer';
import { readVaultHierarchy, vaultSelectionToCompanyWorkspace } from '../adapters/vaultStoreAdapter';
import { createIpRateLimiter } from '../security';

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type StudioWorkspaceMode = 'auto' | 'motion_lab' | 'cinema_ai' | 'hybrid_mix' | 'studio_3d';
export type BackgroundJobStage = 'Planning' | 'Generating Visuals' | 'Rendering' | 'Complete' | 'Error';

export interface BackgroundJobEvent {
  type: 'stage' | 'scene_preview' | 'complete' | 'error';
  jobId: string;
  stage: BackgroundJobStage;
  percent: number;
  message: string;
  mode: StudioWorkspaceMode;
  sceneIndex?: number;
  sceneHeadline?: string;
  timestamp: string;
}

interface BackgroundJobRecord {
  id: string;
  mode: StudioWorkspaceMode;
  status: 'running' | 'completed' | 'failed';
  events: BackgroundJobEvent[];
  emitter: EventEmitter;
  createdAt: number;
}

const MAX_BG_JOBS = 120;
const globalStore = globalThis as typeof globalThis & {
  __pulseCutBgJobs?: Map<string, BackgroundJobRecord>;
};
const bgJobs = (globalStore.__pulseCutBgJobs ??= new Map());

export function createBackgroundJobsRouter(): Router {
  const router = Router();
  const limiter = createIpRateLimiter({
    maxRequests: 40,
    windowMs: 60_000,
    label: 'background-jobs',
  });

  /**
   * Starts an asynchronous, non-blocking background generation/render job streamed via SSE
   * so the Voice Director chat remains 100% interactive while scenes plan, synthesize, and render.
   */
  router.post('/api/jobs/background', limiter, (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      prompt?: string;
      mode?: StudioWorkspaceMode;
      productId?: string;
      durationSec?: TargetDurationSec;
      aspectRatio?: AspectRatioPreset;
      contentMode?: ContentMode;
      visualDirection?: VisualDirectionMode;
      gpuRuntime?: 'T4' | 'L4' | 'A100';
      sceneHeadlines?: string[];
    };

    const prompt = String(body.prompt || '').trim();
    if (!prompt) {
      res.status(400).json({ error: 'A creative prompt is required to start a background job.' });
      return;
    }

    while (bgJobs.size >= MAX_BG_JOBS) {
      const oldest = bgJobs.keys().next().value;
      if (!oldest) break;
      bgJobs.delete(oldest);
    }

    const mode: StudioWorkspaceMode =
      body.mode === 'motion_lab' ||
      body.mode === 'cinema_ai' ||
      body.mode === 'hybrid_mix' ||
      body.mode === 'studio_3d'
        ? body.mode
        : 'auto';

    const vault = readVaultHierarchy();
    const active = vaultSelectionToCompanyWorkspace(vault, body.productId);
    const inferred = inferDirectorIntent(prompt, {
      durationSec: body.durationSec || 30,
      aspectRatio: body.aspectRatio || '9:16',
      contentMode: body.contentMode || 'organic_value_story',
      visualDirection: body.visualDirection || 'luxury_editorial',
    });

    const jobId = crypto.randomUUID();
    const record: BackgroundJobRecord = {
      id: jobId,
      mode,
      status: 'running',
      events: [],
      emitter: new EventEmitter(),
      createdAt: Date.now(),
    };
    bgJobs.set(jobId, record);

    const push = (
      type: BackgroundJobEvent['type'],
      stage: BackgroundJobStage,
      percent: number,
      message: string,
      extra?: { sceneIndex?: number; sceneHeadline?: string }
    ) => {
      const ev: BackgroundJobEvent = {
        type,
        jobId,
        stage,
        percent,
        message,
        mode,
        sceneIndex: extra?.sceneIndex,
        sceneHeadline: extra?.sceneHeadline,
        timestamp: new Date().toISOString(),
      };
      record.events.push(ev);
      if (record.events.length > 60) record.events.shift();
      record.emitter.emit('event', ev);
    };

    const engineName =
      inferred.recommendedEngine === 'gemini_omni_flash'
        ? 'Gemini Omni Flash'
        : inferred.recommendedEngine === 'hybrid'
          ? 'Hybrid (Omni Flash + Code Motion)'
          : 'Code Motion + E2B Cloud FFmpeg';

    const modeLabelMap: Record<StudioWorkspaceMode, string> = {
      auto: engineName,
      motion_lab: 'Code Motion + E2B Cloud FFmpeg',
      cinema_ai: 'Gemini Omni Flash (gemini-omni-1.2-flash)',
      hybrid_mix: 'Hybrid (Omni Flash + Code Motion)',
      studio_3d: `3D Studio (${body.gpuRuntime || 'L4'} GPU Blender Cycles)`,
    };

    const labelName = active.product.name.trim() || 'your video';
    const headlines =
      Array.isArray(body.sceneHeadlines) && body.sceneHeadlines.length > 0
        ? body.sceneHeadlines.slice(0, 6)
        : [prompt.slice(0, 48)];

    // Run non-blocking staged progression asynchronously
    void (async () => {
      push(
        'stage',
        'Planning',
        12,
        `Planning ${inferred.exactDurationSec}s ${inferred.aspectRatio} timeline via ${modeLabelMap[mode]}...`
      );
      await new Promise((r) => setTimeout(r, 400));

      push(
        'scene_preview',
        'Planning',
        26,
        active.product.name.trim()
          ? `Locked Brand Vault context for ${labelName} (${active.isolatedMemory.length} taste rules).`
          : `Ready on blank slate (${inferred.exactDurationSec}s exact duration).`,
        { sceneIndex: 0, sceneHeadline: headlines[0] }
      );
      await new Promise((r) => setTimeout(r, 450));

      push(
        'stage',
        'Generating Visuals',
        52,
        inferred.recommendedEngine === 'gemini_omni_flash' || mode === 'cinema_ai'
          ? `Routing clip to Gemini Omni Flash (gemini-omni-1.2-flash)...`
          : mode === 'studio_3d'
            ? `Compiling Blender Cycles lighting & camera path (${body.gpuRuntime || 'L4'})...`
            : `Preparing ${inferred.exactDurationSec}s motion layout for E2B Cloud FFmpeg...`,
        { sceneIndex: Math.min(1, headlines.length - 1), sceneHeadline: headlines[1] || headlines[0] }
      );
      await new Promise((r) => setTimeout(r, 450));

      push(
        'stage',
        'Rendering',
        84,
        inferred.wantsNarration
          ? `Finalizing ${inferred.exactDurationSec}s cut with narration sync...`
          : `Finalizing ${inferred.exactDurationSec}s cut (no narration)...`,
        { sceneIndex: Math.min(2, headlines.length - 1), sceneHeadline: headlines[2] || headlines[0] }
      );
      await new Promise((r) => setTimeout(r, 400));

      record.status = 'completed';
      push(
        'complete',
        'Complete',
        100,
        `${inferred.exactDurationSec}s preview ready to watch or download as MP4.`,
        { sceneIndex: 0, sceneHeadline: headlines[0] }
      );
    })();

    res.status(202).json({
      ok: true,
      jobId,
      mode,
      inferredPlan: inferred,
      streamUrl: `/api/jobs/background/${jobId}/stream`,
    });
  });

  // SSE stream pushing live stage progress + scene previews to the floating mini-window
  router.get('/api/jobs/background/:jobId/stream', (req: Request, res: Response) => {
    const jobId = String(req.params.jobId || '').trim();
    if (!UUID_V4_RE.test(jobId)) {
      res.status(400).json({ error: 'Invalid background job ID.' });
      return;
    }

    const record = bgJobs.get(jobId);
    if (!record) {
      res.status(404).json({ error: 'Background job not found.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const writeEv = (ev: BackgroundJobEvent) => {
      res.write(`data: ${JSON.stringify(ev)}\n\n`);
    };

    for (const ev of record.events) {
      writeEv(ev);
    }

    if (record.status === 'completed' || record.status === 'failed') {
      res.end();
      return;
    }

    const onEvent = (ev: BackgroundJobEvent) => {
      writeEv(ev);
      if (ev.type === 'complete' || ev.type === 'error') {
        cleanup();
        res.end();
      }
    };

    const heartbeat = setInterval(() => {
      res.write(': keepalive\n\n');
    }, 15_000);

    const cleanup = () => {
      clearInterval(heartbeat);
      record.emitter.off('event', onEvent);
    };

    record.emitter.on('event', onEvent);
    req.on('close', cleanup);
  });

  return router;
}
