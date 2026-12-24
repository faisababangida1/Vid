import crypto from 'node:crypto';
import type { AspectRatioPreset } from '../../types/trailer';
import { saveMediaBuffer } from '../mediaStore';

export type RunwareVideoModelId = 'wan-3.0' | 'ltx-2.5' | 'kling-4.0';

export const RUNWARE_MODEL_AIR_CATALOG: Record<
  RunwareVideoModelId | 'texture-4k',
  { airId: string; label: string; kind: 'video' | 'image'; licenseNote: string }
> = {
  'wan-3.0': {
    airId: 'runware:wan-3.0@1',
    label: 'Wan 3.0 Cinema',
    kind: 'video',
    licenseNote: 'Commercial API',
  },
  'ltx-2.5': {
    airId: 'runware:ltx-2.5@1',
    label: 'LTX-2.5 Fast Motion',
    kind: 'video',
    licenseNote: 'Commercial API',
  },
  'kling-4.0': {
    airId: 'runware:kling-4.0@1',
    label: 'Kling 4.0 Commercial',
    kind: 'video',
    licenseNote: 'Commercial API',
  },
  'texture-4k': {
    airId: 'runware:flux-pro-4k@1',
    label: 'Runware 4K Texture Plate',
    kind: 'image',
    licenseNote: 'Commercial API',
  },
};

export function isRunwareConfigured(): boolean {
  return Boolean(process.env.RUNWARE_API_KEY?.trim());
}

export interface RunwareGenerationResult {
  ok: boolean;
  provider: 'runware' | 'fallback_needed';
  mediaUrl?: string;
  mimeType?: string;
  modelUsed?: string;
  error?: string;
}

/**
 * Unified Runware Video Adapter (Wan 3.0, LTX-2.5, Kling 4.0) with graceful fallback signal
 * when `RUNWARE_API_KEY` is unset so the pipeline routes cleanly to Gemini Omni 1.2 Flash.
 */
export async function generateRunwareVideoClip(params: {
  prompt: string;
  aspectRatio: AspectRatioPreset;
  durationSec: number;
  model?: RunwareVideoModelId;
}): Promise<RunwareGenerationResult> {
  const apiKey = process.env.RUNWARE_API_KEY?.trim();
  if (!apiKey) {
    return {
      ok: false,
      provider: 'fallback_needed',
      error: 'Runware not configured; falling back to Gemini Omni 1.2 Flash.',
    };
  }

  const chosenModel = params.model || 'ltx-2.5';
  const catalog = RUNWARE_MODEL_AIR_CATALOG[chosenModel];
  const dims =
    params.aspectRatio === '9:16'
      ? { width: 720, height: 1280 }
      : params.aspectRatio === '1:1'
        ? { width: 1024, height: 1024 }
        : { width: 1280, height: 720 };

  try {
    const taskUUID = crypto.randomUUID();
    const resp = await fetch('https://api.runware.ai/v1', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify([
        {
          taskType: 'videoInference',
          taskUUID,
          model: catalog.airId,
          positivePrompt: params.prompt.slice(0, 1200),
          width: dims.width,
          height: dims.height,
          duration: Math.max(4, Math.min(10, Math.round(params.durationSec))),
          outputFormat: 'MP4',
          deliveryMethod: 'sync',
        },
      ]),
    });

    if (!resp.ok) {
      return {
        ok: false,
        provider: 'fallback_needed',
        error: `Runware returned HTTP ${resp.status}`,
      };
    }

    const payload = (await resp.json()) as {
      data?: Array<{ videoURL?: string; videoBase64Data?: string }>;
    };
    const item = payload.data?.[0];
    if (item?.videoBase64Data) {
      const buf = Buffer.from(item.videoBase64Data, 'base64');
      const stored = saveMediaBuffer(buf, 'video/mp4', 'runware-vid');
      return {
        ok: true,
        provider: 'runware',
        mediaUrl: stored.url,
        mimeType: 'video/mp4',
        modelUsed: `Runware ${catalog.label}`,
      };
    }
    if (item?.videoURL && /^https:\/\//i.test(item.videoURL)) {
      const dl = await fetch(item.videoURL);
      if (dl.ok) {
        const buf = Buffer.from(await dl.arrayBuffer());
        const stored = saveMediaBuffer(buf, 'video/mp4', 'runware-vid');
        return {
          ok: true,
          provider: 'runware',
          mediaUrl: stored.url,
          mimeType: 'video/mp4',
          modelUsed: `Runware ${catalog.label}`,
        };
      }
    }
    return {
      ok: false,
      provider: 'fallback_needed',
      error: 'Runware returned no video asset.',
    };
  } catch (err) {
    return {
      ok: false,
      provider: 'fallback_needed',
      error: err instanceof Error ? err.message : 'Runware request failed',
    };
  }
}

/**
 * Unified Runware 4K Texture / Still Plate Adapter.
 */
export async function generateRunware4kImage(params: {
  prompt: string;
  aspectRatio: AspectRatioPreset;
}): Promise<RunwareGenerationResult> {
  const apiKey = process.env.RUNWARE_API_KEY?.trim();
  if (!apiKey) {
    return {
      ok: false,
      provider: 'fallback_needed',
      error: 'Runware not configured; falling back to Nano Banana 3.',
    };
  }

  const dims =
    params.aspectRatio === '9:16'
      ? { width: 1080, height: 1920 }
      : params.aspectRatio === '1:1'
        ? { width: 1536, height: 1536 }
        : { width: 1920, height: 1080 };

  try {
    const resp = await fetch('https://api.runware.ai/v1', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify([
        {
          taskType: 'imageInference',
          taskUUID: crypto.randomUUID(),
          model: RUNWARE_MODEL_AIR_CATALOG['texture-4k'].airId,
          positivePrompt: params.prompt.slice(0, 1200),
          width: dims.width,
          height: dims.height,
          outputFormat: 'JPEG',
          numberResults: 1,
        },
      ]),
    });

    if (!resp.ok) {
      return {
        ok: false,
        provider: 'fallback_needed',
        error: `Runware image HTTP ${resp.status}`,
      };
    }

    const payload = (await resp.json()) as {
      data?: Array<{ imageURL?: string; imageBase64Data?: string }>;
    };
    const item = payload.data?.[0];
    if (item?.imageBase64Data) {
      const buf = Buffer.from(item.imageBase64Data, 'base64');
      const stored = saveMediaBuffer(buf, 'image/jpeg', 'runware-4k');
      return {
        ok: true,
        provider: 'runware',
        mediaUrl: stored.url,
        mimeType: 'image/jpeg',
        modelUsed: 'Runware 4K Texture Plate',
      };
    }
    if (item?.imageURL && /^https:\/\//i.test(item.imageURL)) {
      const dl = await fetch(item.imageURL);
      if (dl.ok) {
        const buf = Buffer.from(await dl.arrayBuffer());
        const stored = saveMediaBuffer(buf, 'image/jpeg', 'runware-4k');
        return {
          ok: true,
          provider: 'runware',
          mediaUrl: stored.url,
          mimeType: 'image/jpeg',
          modelUsed: 'Runware 4K Texture Plate',
        };
      }
    }
    return {
      ok: false,
      provider: 'fallback_needed',
      error: 'Runware returned no image asset.',
    };
  } catch (err) {
    return {
      ok: false,
      provider: 'fallback_needed',
      error: err instanceof Error ? err.message : 'Runware image request failed',
    };
  }
}
