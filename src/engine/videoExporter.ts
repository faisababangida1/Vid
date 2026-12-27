import {
  AudioBufferSource,
  BufferTarget,
  CanvasSource,
  EncodedPacket,
  EncodedVideoPacketSource,
  Mp4OutputFormat,
  Output,
  Quality,
  canEncodeAudio,
  getFirstEncodableAudioCodec,
  getFirstEncodableVideoCodec,
  type VideoCodec,
} from 'mediabunny';
import { registerAacEncoder } from '@mediabunny/aac-encoder';
import {
  ASPECT_RATIO_DIMENSIONS,
  type AspectRatioPreset,
  type TrailerProject,
} from '../types/trailer';
import {
  encodeAudioBufferToWavBase64,
  renderOfflineAudioMixdown,
} from './audioEngine';
import { detectSoftwareWebGL, ThreeMotionStageEngine } from './threeMotionStage';
import { getTotalFrames, resolveSceneAtFrame } from './timeline';
import { buildStorySlug } from './brandUtils';
import { safeFetchJson } from '../utils/safeFetchJson';

export type ExportQualityPreset =
  | 'fast_540p'
  | 'hd_720p'
  | 'full_1080p'
  | 'master_60fps';

export type ExportRenderEngine = 'browser_webcodecs' | 'server_ffmpeg';

export interface ExportPresetSpec {
  id: ExportQualityPreset;
  label: string;
  shortDesc: string;
  shortEdgePx: number;
  fps: 24 | 30 | 60;
  desktopOnly?: boolean;
}

export const EXPORT_QUALITY_PRESETS: Record<ExportQualityPreset, ExportPresetSpec> = {
  fast_540p: {
    id: 'fast_540p',
    label: 'Fast 540p',
    shortDesc: 'Mobile-safe · 24fps',
    shortEdgePx: 540,
    fps: 24,
  },
  hd_720p: {
    id: 'hd_720p',
    label: 'Social HD 720p',
    shortDesc: 'Cloud default · 30fps',
    shortEdgePx: 720,
    fps: 30,
  },
  full_1080p: {
    id: 'full_1080p',
    label: 'Full HD 1080p',
    shortDesc: 'Crisp · 30fps',
    shortEdgePx: 1080,
    fps: 30,
  },
  master_60fps: {
    id: 'master_60fps',
    label: 'Master 1080p',
    shortDesc: 'Desktop · 60fps',
    shortEdgePx: 1080,
    fps: 60,
    desktopOnly: true,
  },
};

export function isMobileOrLowMemoryDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) {
    return true;
  }
  const devMem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  if (typeof devMem === 'number' && devMem <= 4) {
    return true;
  }
  if (typeof window !== 'undefined' && window.innerWidth > 0 && window.innerWidth < 768) {
    return true;
  }
  return false;
}

export function resolveExportDimensions(
  aspectRatio: AspectRatioPreset,
  preset: ExportQualityPreset
): { width: number; height: number; fps: 24 | 30 | 60 } {
  // Mobile Memory Guard: default & cap 1080p to 30fps on mobile/low-memory devices
  const guardedPreset: ExportQualityPreset =
    preset === 'master_60fps' && isMobileOrLowMemoryDevice() ? 'full_1080p' : preset;
  const spec = EXPORT_QUALITY_PRESETS[guardedPreset] || EXPORT_QUALITY_PRESETS.full_1080p;
  const full = ASPECT_RATIO_DIMENSIONS[aspectRatio];
  const fullShortEdge = Math.min(full.width, full.height);
  const scale = spec.shortEdgePx / fullShortEdge;
  // H.264 / YUV420 requires even pixel dimensions
  const width = Math.max(2, Math.round((full.width * scale) / 2) * 2);
  const height = Math.max(2, Math.round((full.height * scale) / 2) * 2);
  return { width, height, fps: spec.fps };
}

export interface ExportProgressUpdate {
  phase: 'mixing_audio' | 'encoding_frames' | 'finalizing' | 'done';
  currentFrame: number;
  totalFrames: number;
  percent: number;
  containerLabel: string;
}

export interface ExportedVideoResult {
  exportId: string;
  blob: Blob;
  downloadUrl: string;
  filename: string;
  containerLabel: string;
  durationSec: number;
  fileSizeMb: number;
  width: number;
  height: number;
  fps: 24 | 30 | 60;
}

function createUniqueExportId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `exp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function buildUniqueExportFilename(project: TrailerProject): string {
  const brandSlug =
    (project.brand.productName || 'nguru-os')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'nguru-os';
  const storySlug = buildStorySlug(
    project.storySlug ||
      project.scenes[0]?.displayText ||
      project.scenes[0]?.kineticText.headline ||
      'launch-film'
  );
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `${brandSlug}-${storySlug}-${stamp}.mp4`;
}

let wasmAacRegistered = false;

/**
 * Recommends the fastest crash-free default preset for the current GPU/CPU environment:
 * - Mobile / Low-Memory devices -> crisp Social HD 720p @ 30fps (`hd_720p`), with 1080p 30fps optional
 * - Headless CPU/Software WebGL -> fast 540p @ 30fps (`fast_540p`)
 * - Desktop Hardware GPU WebCodecs -> crisp 1080p @ 30fps (`full_1080p`)
 */
export async function detectRecommendedExportPreset(): Promise<{
  preset: ExportQualityPreset;
  hasHardwareEncoder: boolean;
}> {
  const isMobile = isMobileOrLowMemoryDevice();
  if (detectSoftwareWebGL()) {
    return { preset: 'fast_540p', hasHardwareEncoder: false };
  }
  if (typeof VideoEncoder === 'undefined' || typeof VideoEncoder.isConfigSupported !== 'function') {
    return { preset: isMobile ? 'fast_540p' : 'full_1080p', hasHardwareEncoder: false };
  }
  try {
    const hw = await VideoEncoder.isConfigSupported({
      codec: 'avc1.4d0028',
      width: isMobile ? 540 : 1080,
      height: isMobile ? 960 : 1920,
      framerate: isMobile ? 24 : 30,
      bitrate: isMobile ? 2_200_000 : 5_500_000,
      hardwareAcceleration: 'prefer-hardware',
    });
    if (hw?.supported) {
      return { preset: isMobile ? 'fast_540p' : 'full_1080p', hasHardwareEncoder: true };
    }
  } catch {
    // Hardware probe unsupported
  }
  return { preset: isMobile ? 'fast_540p' : 'full_1080p', hasHardwareEncoder: false };
}

function computeTargetBitrate(width: number, height: number, fps: number): number {
  const area = width * height;
  const fpsFactor = fps > 35 ? 1.45 : 1.0;
  if (area <= 560_000) return Math.round(2_000_000 * fpsFactor);
  if (area <= 950_000) return Math.round(3_400_000 * fpsFactor);
  return Math.round(5_600_000 * fpsFactor);
}

export interface H264ProbeCandidate {
  codec: string;
  levelLabel: string;
  profileLabel: string;
  fps: 30 | 60;
  config: VideoEncoderConfig;
}

/**
 * Deterministic H.264 MP4 WebCodecs Probe Ladder:
 * Starts at H.264 Level 4.2 (`avc1.64002a` / `avc1.4d002a`) for 1080x1920 60fps
 * and steps cleanly down to Level 4.0 (`avc1.4d0028` / `avc1.42e028`) at 30fps
 * (plus Level 3.1 `avc1.4d001f` / `avc1.42e01f` for <= 720p30) on constrained GPUs.
 * Never falls back to social-rejected WebM.
 */
export function buildH264ProbeLadder(
  width: number,
  height: number,
  requestedFps: 30 | 60,
  isSoftwareEnv = false
): H264ProbeCandidate[] {
  const candidates: H264ProbeCandidate[] = [];
  const area = width * height;

  const pushTier = (
    codec: string,
    levelLabel: string,
    profileLabel: string,
    fps: 30 | 60,
    preferHw: boolean
  ) => {
    const config: VideoEncoderConfig = {
      codec,
      width,
      height,
      framerate: fps,
      bitrate: computeTargetBitrate(width, height, fps),
      bitrateMode: 'variable',
      latencyMode: 'realtime',
      ...(preferHw ? { hardwareAcceleration: 'prefer-hardware' as const } : {}),
      alpha: 'discard',
    };
    candidates.push({ codec, levelLabel, profileLabel, fps, config });
  };

  // Tier 1: H.264 Level 4.2 (1080x1920 @ 60fps capable) — High & Main profiles
  if (requestedFps === 60) {
    if (!isSoftwareEnv) {
      pushTier('avc1.64002a', 'L4.2', 'H.264 High HW', 60, true);
      pushTier('avc1.4d002a', 'L4.2', 'H.264 Main HW', 60, true);
    }
    pushTier('avc1.64002a', 'L4.2', 'H.264 High', 60, false);
    pushTier('avc1.4d002a', 'L4.2', 'H.264 Main', 60, false);
  }

  // Tier 2: H.264 Level 4.0 (1080x1920 @ 30fps universal social standard)
  if (!isSoftwareEnv) {
    pushTier('avc1.640028', 'L4.0', 'H.264 High HW', 30, true);
    pushTier('avc1.4d0028', 'L4.0', 'H.264 Main HW', 30, true);
    pushTier('avc1.42e028', 'L4.0', 'H.264 Baseline HW', 30, true);
  }
  pushTier('avc1.4d0028', 'L4.0', 'H.264 Main', 30, false);
  pushTier('avc1.42e028', 'L4.0', 'H.264 Baseline', 30, false);
  pushTier('avc1.640028', 'L4.0', 'H.264 High', 30, false);

  // Tier 3: H.264 Level 3.1 fallback for <= 720p30 constrained devices
  if (area <= 921_600) {
    pushTier('avc1.4d001f', 'L3.1', 'H.264 Main', 30, false);
    pushTier('avc1.42e01f', 'L3.1', 'H.264 Baseline', 30, false);
  }

  return candidates;
}

interface ResolvedVideoPipeline {
  container: 'mp4';
  codec: VideoCodec;
  encoderConfig: VideoEncoderConfig;
  effectiveFps: 30 | 60;
  tierLabel: string;
}

async function probeFastVideoPipeline(
  width: number,
  height: number,
  requestedFps: 30 | 60,
  isSoftwareEnv: boolean
): Promise<ResolvedVideoPipeline | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoEncoder.isConfigSupported !== 'function') {
    return null;
  }

  const ladder = buildH264ProbeLadder(width, height, requestedFps, isSoftwareEnv);
  for (const step of ladder) {
    try {
      const sup = await VideoEncoder.isConfigSupported(step.config);
      if (sup?.supported) {
        return {
          container: 'mp4',
          codec: 'avc',
          encoderConfig: sup.config || step.config,
          effectiveFps: step.fps,
          tierLabel: `${step.profileLabel} ${step.levelLabel} · ${Math.min(width, height)}p${step.fps}`,
        };
      }
    } catch {
      // Continue down H.264 probe ladder cleanly
    }
  }

  return null;
}

function waitForDequeue(encoder: VideoEncoder, timeoutMs = 4000): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      encoder.removeEventListener('dequeue', finish);
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    encoder.addEventListener('dequeue', finish, { once: true });
  });
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Sequential Single-Video Decoder Guard for 30s–120s Mobile Exports:
 * Hydrates AT MOST ONE HTMLVideoElement at a time for the active scene's B-roll clip,
 * releasing the previous decoder immediately (`pause(); removeAttribute('src'); load()`)
 * on clip switch so Android Chrome VRAM/RAM never spikes on long 60s–120s films.
 */
class SequentialExportVideoLoader {
  private activeKey: string | null = null;
  private activeVideo: HTMLVideoElement | null = null;
  private ownsActiveVideo = false;
  private readonly singleMap = new Map<string, HTMLVideoElement>();
  private readonly failedKeys = new Set<string>();

  private resolveTargetBrollKey(
    frameIndex: number,
    project: TrailerProject
  ): { key: string; url: string } | null {
    const brollMap = project.brollVideos;
    if (!brollMap) return null;
    const resolved = resolveSceneAtFrame(
      frameIndex,
      project.scenes,
      project.format.bpm,
      project.format.fps
    );
    const scene = project.scenes[resolved.sceneIndex];
    if (!scene || scene.visualWorld !== 'full_bleed_broll') return null;

    const candidates = [
      scene.brollAssetId,
      typeof scene.clipSlotIndex === 'number' ? `omni-slot-${scene.clipSlotIndex}` : undefined,
      `broll-${scene.id}`,
    ].filter((k): k is string => Boolean(k));

    for (const key of candidates) {
      const asset = brollMap[key];
      if (asset?.url) {
        return { key, url: asset.url };
      }
    }
    return null;
  }

  private releaseOwnedVideo(): void {
    if (this.activeVideo && this.ownsActiveVideo) {
      try {
        this.activeVideo.pause();
        this.activeVideo.removeAttribute('src');
        this.activeVideo.load();
      } catch {
        // Ignore cleanup failures
      }
    }
    this.activeKey = null;
    this.activeVideo = null;
    this.ownsActiveVideo = false;
    this.singleMap.clear();
  }

  public async ensureForFrame(
    frameIndex: number,
    project: TrailerProject,
    externalCache?: Map<string, HTMLVideoElement>
  ): Promise<Map<string, HTMLVideoElement>> {
    const target = this.resolveTargetBrollKey(frameIndex, project);
    if (!target) {
      if (this.activeKey !== null) {
        this.releaseOwnedVideo();
      }
      return this.singleMap;
    }

    if (this.activeKey === target.key && this.activeVideo) {
      return this.singleMap;
    }

    if (this.failedKeys.has(target.key)) {
      return this.singleMap;
    }

    // Release previous decoder BEFORE opening the next clip so decoder count stays <= 1
    this.releaseOwnedVideo();

    const preloaded = externalCache?.get(target.key);
    if (preloaded && preloaded.readyState >= 2) {
      this.activeKey = target.key;
      this.activeVideo = preloaded;
      this.ownsActiveVideo = false;
      this.singleMap.set(target.key, preloaded);
      return this.singleMap;
    }

    const loaded = await new Promise<HTMLVideoElement | null>((resolve) => {
      const vid = document.createElement('video');
      vid.muted = true;
      vid.playsInline = true;
      vid.loop = true;
      vid.preload = 'auto';
      vid.crossOrigin = 'anonymous';
      let settled = false;
      const done = (result: HTMLVideoElement | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        vid.onloadeddata = null;
        vid.onerror = null;
        resolve(result);
      };
      const timer = setTimeout(() => {
        if (vid.readyState >= 2) {
          done(vid);
        } else {
          try {
            vid.pause();
            vid.removeAttribute('src');
            vid.load();
          } catch {
            // Ignore cleanup failure
          }
          done(null);
        }
      }, 4500);
      vid.onloadeddata = () => done(vid);
      vid.onerror = () => done(null);
      vid.src = target.url;
    });

    if (loaded) {
      this.activeKey = target.key;
      this.activeVideo = loaded;
      this.ownsActiveVideo = true;
      this.singleMap.set(target.key, loaded);
    } else {
      this.failedKeys.add(target.key);
    }
    return this.singleMap;
  }

  public dispose(): void {
    this.releaseOwnedVideo();
    this.failedKeys.clear();
  }
}

function canvasToJpegBase64(canvas: HTMLCanvasElement, quality = 0.9): Promise<string> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          const dataUrl = canvas.toDataURL('image/jpeg', quality);
          const idx = dataUrl.indexOf(',');
          resolve(idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl);
          return;
        }
        const reader = new FileReader();
        reader.onloadend = () => {
          const res = String(reader.result || '');
          const idx = res.indexOf(',');
          resolve(idx >= 0 ? res.slice(idx + 1) : res);
        };
        reader.onerror = () => reject(new Error('Failed reading rendered JPEG frame.'));
        reader.readAsDataURL(blob);
      },
      'image/jpeg',
      quality
    );
  });
}

/**
 * Server-Side FFmpeg 1080p Safe Export Pipeline (`POST /api/render-server/*`):
 * Streams batches of single-context rendered JPEG frames + mastered -16 LUFS WAV audio
 * to the Express backend's `/usr/bin/ffmpeg` (`libx264 yuv420p + AAC faststart`),
 * keeping mobile browser RAM near zero so 1080p exports never hit WebCodecs OOM.
 */
async function exportTrailerVideoViaE2bCloud(
  project: TrailerProject,
  onProgress: (update: ExportProgressUpdate) => void,
  abortSignal: AbortSignal | undefined
): Promise<ExportedVideoResult> {
  const cloudDims = resolveExportDimensions(project.format.aspectRatio, 'hd_720p');
  const fps: 24 | 30 = 24;
  const totalSec = Math.max(
    0.5,
    project.scenes.reduce((acc, s) => acc + Math.max(0.5, s.durationSec ?? 2.0), 0)
  );
  const totalFrames = Math.max(12, Math.round(totalSec * fps));
  const containerLabel = `Cloud FFmpeg (E2B · 720p${fps} MP4)`;

  onProgress({
    phase: 'mixing_audio',
    currentFrame: 0,
    totalFrames,
    percent: 12,
    containerLabel: 'Preparing scenes & audio for E2B Cloud FFmpeg...',
  });

  let audioWavBase64: string | undefined;
  const hasNarrationOrAudio = Boolean(
    (project.voiceVolume > 0 && (project.unifiedVoiceoverUrl || project.unifiedVoiceoverWavBase64)) ||
      (project.musicVolume > 0 && (project.lyriaMusicUrl || project.lyriaMusicBase64))
  );
  if (hasNarrationOrAudio) {
    try {
      const mixed = await Promise.race([
        renderOfflineAudioMixdown(project, totalSec),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 6_000)),
      ]);
      if (mixed) {
        audioWavBase64 = encodeAudioBufferToWavBase64(mixed);
      }
    } catch {
      // Cloud sandbox adds silent AAC bed if audio mixdown fails or times out
    }
  }

  onProgress({
    phase: 'encoding_frames',
    currentFrame: Math.round(totalFrames * 0.45),
    totalFrames,
    percent: 48,
    containerLabel: `Rendering ${totalSec.toFixed(1)}s 720p MP4 in E2B Cloud Sandbox...`,
  });

  const resp = await fetch('/api/render-cloud', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      width: cloudDims.width,
      height: cloudDims.height,
      fps,
      productName: project.brand.productName || 'PulseCut',
      domain: project.brand.publicDomain || project.brand.url || '',
      audioWavBase64,
      returnUrl: true,
      scenes: project.scenes.map((sc) => ({
        headline: sc.kineticText?.headline || sc.displayText || '',
        subtitle: sc.kineticText?.sublabel || sc.narrationLine || '',
        durationSec: Math.max(0.5, Math.min(30, sc.durationSec ?? 2.0)),
        bgHex: project.brand.backgroundHex || '#111618',
        accentHex: project.brand.accentHex || '#F4835B',
        textHex: '#E6EDE8',
      })),
    }),
    signal: abortSignal,
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(
      errText
        ? `Cloud FFmpeg (E2B) HTTP ${resp.status}: ${errText.slice(0, 180)}`
        : `Cloud FFmpeg (E2B) failed with HTTP ${resp.status}.`
    );
  }

  const contentType = (resp.headers.get('content-type') || '').toLowerCase();
  const exportId = project.exportId || createUniqueExportId();
  const filename = buildUniqueExportFilename(project);
  let blob: Blob;
  let downloadUrl: string;
  let durationSec = totalFrames / fps;

  let byteLength = 0;

  if (contentType.includes('application/json')) {
    const json = (await resp.json()) as {
      downloadUrl?: string;
      durationSec?: number;
      byteLength?: number;
      error?: string;
    };
    if (!json.downloadUrl) {
      throw new Error(json.error || 'E2B Cloud FFmpeg did not return a download URL.');
    }
    durationSec = Number(json.durationSec) || durationSec;
    downloadUrl = json.downloadUrl;
    byteLength = Number(json.byteLength) || 0;
    try {
      const dlRes = await fetch(downloadUrl, { signal: abortSignal });
      if (dlRes.ok) {
        blob = await dlRes.blob();
        byteLength = blob.size || byteLength;
      } else {
        blob = new Blob([], { type: 'video/mp4' });
      }
    } catch {
      // Allow direct S3 presigned URL playback/download even if bucket CORS blocks fetch()
      blob = new Blob([], { type: 'video/mp4' });
    }
  } else {
    const mp4ArrayBuffer = await resp.arrayBuffer();
    if (!mp4ArrayBuffer || mp4ArrayBuffer.byteLength < 256) {
      throw new Error('E2B Cloud FFmpeg returned an empty MP4 stream.');
    }
    blob = new Blob([mp4ArrayBuffer], { type: 'video/mp4' });
    byteLength = blob.size;
    downloadUrl = URL.createObjectURL(blob);
  }

  onProgress({
    phase: 'done',
    currentFrame: totalFrames,
    totalFrames,
    percent: 100,
    containerLabel,
  });

  return {
    exportId,
    blob,
    downloadUrl,
    filename,
    containerLabel,
    durationSec,
    fileSizeMb: Number(((byteLength || blob.size) / (1024 * 1024)).toFixed(2)),
    width: cloudDims.width,
    height: cloudDims.height,
    fps,
  };
}

async function exportTrailerVideoViaServerFfmpeg(
  project: TrailerProject,
  imageCache: Map<string, HTMLImageElement>,
  videoCache: Map<string, HTMLVideoElement> | undefined,
  onProgress: (update: ExportProgressUpdate) => void,
  abortSignal: AbortSignal | undefined,
  targetSpec: { width: number; height: number; fps: 24 | 30 | 60 }
): Promise<ExportedVideoResult> {
  const effectiveFps: 30 | 60 = targetSpec.fps === 60 ? 60 : 30;
  const exportProject: TrailerProject =
    effectiveFps === project.format.fps
      ? project
      : {
          ...project,
          format: { ...project.format, fps: effectiveFps },
        };

  const totalFrames = getTotalFrames(
    exportProject.scenes,
    exportProject.format.bpm,
    effectiveFps
  );
  const durationSec = totalFrames / effectiveFps;
  const containerLabel = `MP4 (Server FFmpeg H.264 · ${Math.min(targetSpec.width, targetSpec.height)}p${effectiveFps} + AAC)`;

  if (abortSignal?.aborted) {
    throw new Error('Video export canceled.');
  }

  onProgress({
    phase: 'mixing_audio',
    currentFrame: 0,
    totalFrames,
    percent: 4,
    containerLabel: 'Mastering -16 LUFS audio & initializing Server FFmpeg...',
  });

  const mixedAudioBuffer = await renderOfflineAudioMixdown(exportProject, durationSec);
  const audioWavBase64 = encodeAudioBufferToWavBase64(mixedAudioBuffer);

  if (abortSignal?.aborted) {
    throw new Error('Video export canceled.');
  }

  const startParsed = await safeFetchJson<{ sessionId?: string; jobId?: string; error?: string }>(
    '/api/render-server/start',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        width: targetSpec.width,
        height: targetSpec.height,
        fps: effectiveFps,
        totalFrames,
        audioWavBase64,
      }),
      signal: abortSignal,
    }
  );
  const sessionId = String(startParsed.data?.sessionId || startParsed.data?.jobId || '');
  if (!startParsed.ok || !sessionId) {
    throw new Error(
      startParsed.error || 'Server FFmpeg unavailable; switching to Browser WebCodecs.'
    );
  }

  const exportCanvas = document.createElement('canvas');
  exportCanvas.width = targetSpec.width;
  exportCanvas.height = targetSpec.height;
  const exportStage = new ThreeMotionStageEngine(exportCanvas, {
    preferWebGL2: true,
    isExportStage: true,
    isMobileMemoryGuard: true,
    targetWidth: targetSpec.width,
    targetHeight: targetSpec.height,
  });
  await exportStage.ensureInitialized(targetSpec.width, targetSpec.height);

  const BATCH_SIZE = 10;
  let batchFrames: string[] = [];
  let batchStartFrame = 0;
  const sequentialVideoLoader = new SequentialExportVideoLoader();

  try {
    for (let f = 0; f < totalFrames; f++) {
      if (abortSignal?.aborted) {
        throw new Error('Video export canceled.');
      }

      const activeVideoMap = await sequentialVideoLoader.ensureForFrame(
        f,
        exportProject,
        videoCache
      );
      await exportStage.renderFrameAt(f, exportProject, imageCache, activeVideoMap);
      const jpegBase64 = await canvasToJpegBase64(exportCanvas, 0.9);
      if (batchFrames.length === 0) {
        batchStartFrame = f;
      }
      batchFrames.push(jpegBase64);

      if (batchFrames.length >= BATCH_SIZE || f === totalFrames - 1) {
        const chunkParsed = await safeFetchJson<{ writtenFrames?: number; error?: string }>(
          '/api/render-server/chunk',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              sessionId,
              jobId: sessionId,
              startFrameIndex: batchStartFrame,
              framesJpegBase64: batchFrames,
            }),
            signal: abortSignal,
          }
        );
        batchFrames = [];
        if (!chunkParsed.ok) {
          throw new Error(chunkParsed.error || 'Server FFmpeg chunk upload failed.');
        }

        const pct = Math.min(92, Math.round(8 + ((f + 1) / totalFrames) * 84));
        onProgress({
          phase: 'encoding_frames',
          currentFrame: f + 1,
          totalFrames,
          percent: pct,
          containerLabel,
        });
        await yieldToEventLoop();
      }
    }

    onProgress({
      phase: 'finalizing',
      currentFrame: totalFrames,
      totalFrames,
      percent: 96,
      containerLabel,
    });

    const finalRes = await fetch('/api/render-server', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, jobId: sessionId }),
      signal: abortSignal,
    });
    if (!finalRes.ok) {
      const errText = await finalRes.text().catch(() => '');
      throw new Error(errText || 'Server FFmpeg MP4 muxing failed.');
    }

    const exportId = project.exportId || createUniqueExportId();
    const filename = buildUniqueExportFilename(exportProject);
    const finalContentType = (finalRes.headers.get('content-type') || '').toLowerCase();
    let blob: Blob;
    let downloadUrl: string;
    let byteLength = 0;

    if (finalContentType.includes('application/json')) {
      const json = (await finalRes.json()) as {
        downloadUrl?: string;
        byteLength?: number;
        error?: string;
      };
      if (!json.downloadUrl) {
        throw new Error(json.error || 'Server FFmpeg did not return a download URL.');
      }
      downloadUrl = json.downloadUrl;
      byteLength = Number(json.byteLength) || 0;
      try {
        const dlRes = await fetch(downloadUrl, { signal: abortSignal });
        if (dlRes.ok) {
          blob = await dlRes.blob();
          byteLength = blob.size || byteLength;
        } else {
          blob = new Blob([], { type: 'video/mp4' });
        }
      } catch {
        blob = new Blob([], { type: 'video/mp4' });
      }
    } else {
      const mp4ArrayBuffer = await finalRes.arrayBuffer();
      if (!mp4ArrayBuffer || mp4ArrayBuffer.byteLength < 256) {
        throw new Error('Server FFmpeg returned an empty MP4 stream.');
      }
      blob = new Blob([mp4ArrayBuffer], { type: 'video/mp4' });
      byteLength = blob.size;
      downloadUrl = URL.createObjectURL(blob);
    }

    onProgress({
      phase: 'done',
      currentFrame: totalFrames,
      totalFrames,
      percent: 100,
      containerLabel,
    });

    return {
      exportId,
      blob,
      downloadUrl,
      filename,
      containerLabel,
      durationSec,
      fileSizeMb: Number(((byteLength || blob.size) / (1024 * 1024)).toFixed(2)),
      width: targetSpec.width,
      height: targetSpec.height,
      fps: effectiveFps,
    };
  } catch (err) {
    void fetch('/api/render-server/cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, jobId: sessionId }),
    }).catch(() => {});
    throw err;
  } finally {
    sequentialVideoLoader.dispose();
    exportStage.dispose(true);
    exportCanvas.width = 0;
    exportCanvas.height = 0;
  }
}

export async function exportTrailerVideo(
  project: TrailerProject,
  imageCache: Map<string, HTMLImageElement>,
  onProgress: (update: ExportProgressUpdate) => void,
  abortSignal?: AbortSignal,
  qualityPreset?: ExportQualityPreset,
  renderEngine: ExportRenderEngine = 'browser_webcodecs',
  videoCache?: Map<string, HTMLVideoElement>,
  options?: { preferE2bCloud?: boolean; hasLocalFfmpeg?: boolean }
): Promise<ExportedVideoResult> {
  const isSoftwareGl = detectSoftwareWebGL();
  const isMobile = isMobileOrLowMemoryDevice();

  // Primary zero-RAM pipeline: Cloud FFmpeg (E2B) whenever configured
  if (renderEngine === 'server_ffmpeg' && options?.preferE2bCloud) {
    try {
      return await exportTrailerVideoViaE2bCloud(project, onProgress, abortSignal);
    } catch (cloudErr: unknown) {
      if (abortSignal?.aborted) {
        throw cloudErr;
      }
      // Fall through cleanly to local server FFmpeg or mobile-safe 540p 24fps WebCodecs
    }
  }

  const chosenPreset: ExportQualityPreset =
    renderEngine === 'browser_webcodecs' && isMobile
      ? 'fast_540p'
      : qualityPreset ?? (await detectRecommendedExportPreset()).preset;
  const targetSpec = resolveExportDimensions(project.format.aspectRatio, chosenPreset);

  if (renderEngine === 'server_ffmpeg' && options?.hasLocalFfmpeg !== false) {
    try {
      return await exportTrailerVideoViaServerFfmpeg(
        project,
        imageCache,
        videoCache,
        onProgress,
        abortSignal,
        targetSpec
      );
    } catch (serverErr: unknown) {
      if (abortSignal?.aborted) {
        throw serverErr;
      }
      // Automatic crash-free fallback to Single-Context Browser WebCodecs (540p 24fps on mobile)
    }
  }

  // Fallback Browser WebCodecs: strictly cap mobile to 540p 24fps to prevent 4GB RAM OOM crashes
  const webcodecsTarget = isMobile
    ? resolveExportDimensions(project.format.aspectRatio, 'fast_540p')
    : targetSpec;

  // 1. Probe fastest supported WebCodecs pipeline for exact dimensions
  const probeFps: 30 | 60 = webcodecsTarget.fps === 60 ? 60 : 30;
  const probedPipeline = await probeFastVideoPipeline(
    webcodecsTarget.width,
    webcodecsTarget.height,
    probeFps,
    isSoftwareGl
  );

  const effectiveFps: 24 | 30 | 60 = isMobile
    ? 24
    : probedPipeline
      ? probedPipeline.effectiveFps
      : webcodecsTarget.fps;
  const exportProject: TrailerProject =
    effectiveFps === project.format.fps
      ? project
      : {
          ...project,
          format: { ...project.format, fps: effectiveFps === 24 ? 30 : effectiveFps },
        };

  const totalFrames = getTotalFrames(
    exportProject.scenes,
    exportProject.format.bpm,
    effectiveFps
  );
  const durationSec = totalFrames / effectiveFps;

  if (abortSignal?.aborted) {
    throw new Error('Video export canceled.');
  }

  onProgress({
    phase: 'mixing_audio',
    currentFrame: 0,
    totalFrames,
    percent: 4,
    containerLabel: 'Mastering -16 LUFS stereo audio & initializing encoder...',
  });

  // 2. Register @mediabunny/aac-encoder conditionally when !(await canEncodeAudio('aac'))
  //    so Firefox & Linux export social-compliant H.264 + 48kHz AAC MP4 instead of WebM!
  let usingWasmAac = false;
  try {
    const hasNativeAac = await canEncodeAudio('aac');
    if (!hasNativeAac) {
      if (!wasmAacRegistered) {
        registerAacEncoder();
        wasmAacRegistered = true;
      }
      usingWasmAac = true;
    }
  } catch {
    if (!wasmAacRegistered) {
      try {
        registerAacEncoder();
        wasmAacRegistered = true;
        usingWasmAac = true;
      } catch {
        // Handled by audio codec probe below
      }
    }
  }

  // 3. Render deterministic stereo mixdown mastered to -16.0 LUFS / -1.0 dBTP at 48kHz
  const mixedAudioBuffer = await renderOfflineAudioMixdown(exportProject, durationSec);

  if (abortSignal?.aborted) {
    throw new Error('Video export canceled.');
  }

  const mp4Format = new Mp4OutputFormat({ fastStart: 'in-memory' });
  const mediumQuality = new Quality('medium');
  const highQuality = new Quality('high');

  let activeVideoCodec: VideoCodec | null = probedPipeline ? probedPipeline.codec : null;
  let fallbackCanvasCodec: VideoCodec | null = null;

  if (!activeVideoCodec) {
    // Try Mediabunny MP4 H.264 codec negotiation before giving up (strictly MP4 — zero WebM output!)
    const mp4SupportedVideo = mp4Format.getSupportedVideoCodecs();
    const orderedMp4Video = (['avc'] as const).filter((c) => mp4SupportedVideo.includes(c));
    fallbackCanvasCodec = orderedMp4Video.length
      ? await getFirstEncodableVideoCodec([...orderedMp4Video], {
          width: targetSpec.width,
          height: targetSpec.height,
          frameRate: effectiveFps,
          quality: mediumQuality,
        })
      : null;
    if (!fallbackCanvasCodec) {
      throw new Error(
        'This browser does not support H.264 MP4 WebCodecs encoding. Switch to Server FFmpeg MP4 or use Chrome, Edge, Safari 16.4+, or Firefox with H.264 support.'
      );
    }
    activeVideoCodec = fallbackCanvasCodec;
  }

  const formatSupportedAudio = mp4Format.getSupportedAudioCodecs();
  const preferredAudioOrder = ['aac', 'mp3', 'opus'] as const;
  const orderedAudioCandidates = [
    ...preferredAudioOrder.filter((c) => formatSupportedAudio.includes(c)),
    ...formatSupportedAudio.filter((c) => !(preferredAudioOrder as readonly string[]).includes(c)),
  ];

  const audioCodec = orderedAudioCandidates.length
    ? await getFirstEncodableAudioCodec(orderedAudioCandidates, {
        numberOfChannels: 2,
        sampleRate: 48000,
        quality: isSoftwareGl || isMobile ? mediumQuality : highQuality,
      })
    : null;

  const videoBadge = probedPipeline ? probedPipeline.tierLabel : `H.264 · ${Math.min(targetSpec.width, targetSpec.height)}p${effectiveFps}`;
  const audioBadge = audioCodec
    ? ` + 48kHz ${audioCodec.toUpperCase()}${usingWasmAac && audioCodec === 'aac' ? ' WASM' : ''}`
    : '';
  const containerLabel = `MP4 FastStart (${videoBadge}${audioBadge})`;

  // 4. Single-Context Offscreen WebGL2 Engine with Mobile Memory Guard (MSAA off, zero multi-pass bloom/MRT)
  const isHighRes1080p = targetSpec.width * targetSpec.height >= 1_800_000;
  const deferHudComposite = isSoftwareGl && Boolean(probedPipeline?.encoderConfig);
  const exportCanvas = document.createElement('canvas');
  exportCanvas.width = targetSpec.width;
  exportCanvas.height = targetSpec.height;
  const exportStage = new ThreeMotionStageEngine(exportCanvas, {
    preferWebGL2: true,
    isExportStage: true,
    isMobileMemoryGuard: isMobile || isHighRes1080p,
    deferHudComposite,
    targetWidth: targetSpec.width,
    targetHeight: targetSpec.height,
  });
  await exportStage.ensureInitialized(targetSpec.width, targetSpec.height);

  let compositeCanvas: HTMLCanvasElement | null = null;
  let compositeCtx: CanvasRenderingContext2D | null = null;
  if (deferHudComposite) {
    compositeCanvas = document.createElement('canvas');
    compositeCanvas.width = targetSpec.width;
    compositeCanvas.height = targetSpec.height;
    compositeCtx = compositeCanvas.getContext('2d', { alpha: false });
  }

  const target = new BufferTarget();
  const output = new Output({
    format: mp4Format,
    target,
  });

  let rawEncoder: VideoEncoder | null = null;
  let outputCancelled = false;
  const sequentialVideoLoader = new SequentialExportVideoLoader();

  const cancelOutputSafely = async () => {
    if (outputCancelled) return;
    outputCancelled = true;
    try {
      await output.cancel();
    } catch {
      // Ignore cancel cleanup failures
    }
  };

  try {
    let audioSource: AudioBufferSource | null = null;
    if (audioCodec) {
      audioSource = new AudioBufferSource({
        codec: audioCodec,
        quality: isSoftwareGl || isMobile ? mediumQuality : highQuality,
      });
      output.addAudioTrack(audioSource);
    }

    let packetVideoSource: EncodedVideoPacketSource | null = null;
    let canvasVideoSource: CanvasSource | null = null;

    if (probedPipeline?.encoderConfig) {
      packetVideoSource = new EncodedVideoPacketSource(activeVideoCodec);
      output.addVideoTrack(packetVideoSource, { frameRate: effectiveFps });
    } else {
      canvasVideoSource = new CanvasSource(exportCanvas, {
        codec: activeVideoCodec,
        quality: mediumQuality,
        latencyMode: 'realtime',
        keyFrameInterval: 3,
      });
      output.addVideoTrack(canvasVideoSource, { frameRate: effectiveFps });
    }

    output.setMetadataTags({
      title: `${exportProject.brand.productName} Launch Film`,
      artist: 'PulseCut Studio',
    });

    await output.start();

    const encodeAudioTask = async () => {
      if (!audioSource) return;
      await audioSource.add(mixedAudioBuffer);
      audioSource.close();
    };

    const encodeVideoTask = async () => {
      if (packetVideoSource && probedPipeline?.encoderConfig) {
        let muxQueue = Promise.resolve();
        let encoderError: Error | null = null;

        const encoder = new VideoEncoder({
          output: (chunk, meta) => {
            const packet = EncodedPacket.fromEncodedChunk(chunk);
            muxQueue = muxQueue.then(() => packetVideoSource!.add(packet, meta));
          },
          error: (err) => {
            encoderError = err instanceof Error ? err : new Error(String(err));
          },
        });
        rawEncoder = encoder;
        encoder.configure(probedPipeline.encoderConfig);

        const frameDurationUs = 1_000_000 / effectiveFps;
        const keyFrameEveryNFrames = effectiveFps * 3;
        // Strict Frame Backpressure: never allow > 2 uncompressed 8 MB 1080p frames in WebCodecs queue!
        const maxQueueDepth = 2;

        for (let f = 0; f < totalFrames; f++) {
          if (abortSignal?.aborted) {
            throw new Error('Video export canceled.');
          }
          if (encoderError) {
            throw encoderError;
          }

          const activeVideoMap = await sequentialVideoLoader.ensureForFrame(
            f,
            exportProject,
            videoCache
          );
          await exportStage.renderFrameAt(f, exportProject, imageCache, activeVideoMap);

          let frameSource: CanvasImageSource = exportCanvas;
          if (compositeCtx && compositeCanvas) {
            compositeCtx.drawImage(exportCanvas, 0, 0);
            compositeCtx.drawImage(exportStage.getHudCanvas(), 0, 0);
            frameSource = compositeCanvas;
          }

          const videoFrame = new VideoFrame(frameSource, {
            timestamp: Math.round(f * frameDurationUs),
            duration: Math.round(frameDurationUs),
          });
          try {
            encoder.encode(videoFrame, { keyFrame: f % keyFrameEveryNFrames === 0 });
          } finally {
            // Immediately release 8 MB uncompressed GPU/RAM frame buffer
            videoFrame.close();
          }

          while (
            encoder.encodeQueueSize > maxQueueDepth &&
            !encoderError &&
            !abortSignal?.aborted
          ) {
            await waitForDequeue(encoder);
          }

          if (f % 4 === 0 || f === totalFrames - 1) {
            const pct = Math.min(95, Math.round(8 + ((f + 1) / totalFrames) * 86));
            onProgress({
              phase: 'encoding_frames',
              currentFrame: f + 1,
              totalFrames,
              percent: pct,
              containerLabel,
            });
            if (f % 8 === 0) {
              await yieldToEventLoop();
            }
          }
        }

        if (abortSignal?.aborted) {
          throw new Error('Video export canceled.');
        }
        if (encoderError) {
          throw encoderError;
        }

        await encoder.flush();
        await muxQueue;
        packetVideoSource.close();
        if (encoder.state !== 'closed') {
          encoder.close();
        }
        rawEncoder = null;
      } else if (canvasVideoSource) {
        const frameDuration = 1 / effectiveFps;
        for (let f = 0; f < totalFrames; f++) {
          if (abortSignal?.aborted) {
            throw new Error('Video export canceled.');
          }
          const activeVideoMap = await sequentialVideoLoader.ensureForFrame(
            f,
            exportProject,
            videoCache
          );
          await exportStage.renderFrameAt(f, exportProject, imageCache, activeVideoMap);
          await canvasVideoSource.add(f * frameDuration, frameDuration);
          if (f % 4 === 0 || f === totalFrames - 1) {
            const pct = Math.min(95, Math.round(8 + ((f + 1) / totalFrames) * 86));
            onProgress({
              phase: 'encoding_frames',
              currentFrame: f + 1,
              totalFrames,
              percent: pct,
              containerLabel,
            });
            if (f % 8 === 0) {
              await yieldToEventLoop();
            }
          }
        }
        canvasVideoSource.close();
      }
    };

    await Promise.all([encodeVideoTask(), encodeAudioTask()]);

    if (abortSignal?.aborted) {
      throw new Error('Video export canceled.');
    }

    onProgress({
      phase: 'finalizing',
      currentFrame: totalFrames,
      totalFrames,
      percent: 98,
      containerLabel,
    });

    await output.finalize();

    const rawBuffer = target.buffer;
    if (!rawBuffer) {
      throw new Error('Mediabunny muxer produced an empty output buffer.');
    }

    const exportId = project.exportId || createUniqueExportId();
    const filename = buildUniqueExportFilename(exportProject);
    const blob = new Blob([rawBuffer], { type: 'video/mp4' });
    const downloadUrl = URL.createObjectURL(blob);

    onProgress({
      phase: 'done',
      currentFrame: totalFrames,
      totalFrames,
      percent: 100,
      containerLabel,
    });

    return {
      exportId,
      blob,
      downloadUrl,
      filename,
      containerLabel,
      durationSec,
      fileSizeMb: Number((blob.size / (1024 * 1024)).toFixed(2)),
      width: targetSpec.width,
      height: targetSpec.height,
      fps: effectiveFps,
    };
  } catch (err) {
    await cancelOutputSafely();
    throw err;
  } finally {
    if (rawEncoder && (rawEncoder as VideoEncoder).state !== 'closed') {
      try {
        (rawEncoder as VideoEncoder).close();
      } catch {
        // Ignore encoder close failures
      }
    }
    sequentialVideoLoader.dispose();
    exportStage.dispose(true);
    exportCanvas.width = 0;
    exportCanvas.height = 0;
    if (compositeCanvas) {
      compositeCanvas.width = 0;
      compositeCanvas.height = 0;
    }
  }
}

export function triggerBlobDownload(blob: Blob, filename: string, existingUrl?: string): void {
  const url = existingUrl || URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  if (!existingUrl) {
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}
