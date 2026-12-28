import {
  ASPECT_RATIO_DIMENSIONS,
  type AspectRatioPreset,
} from '../types/trailer';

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
  const guardedPreset: ExportQualityPreset =
    preset === 'master_60fps' && isMobileOrLowMemoryDevice() ? 'full_1080p' : preset;
  const spec = EXPORT_QUALITY_PRESETS[guardedPreset] || EXPORT_QUALITY_PRESETS.full_1080p;
  const full = ASPECT_RATIO_DIMENSIONS[aspectRatio];
  const fullShortEdge = Math.min(full.width, full.height);
  const scale = spec.shortEdgePx / fullShortEdge;
  const width = Math.max(2, Math.round((full.width * scale) / 2) * 2);
  const height = Math.max(2, Math.round((full.height * scale) / 2) * 2);
  return { width, height, fps: spec.fps };
}

export function resolveLivePreviewDimensions(
  aspectRatio: AspectRatioPreset,
  maxShortEdgePx = 540
): { width: number; height: number } {
  const full = ASPECT_RATIO_DIMENSIONS[aspectRatio];
  const fullShort = Math.min(full.width, full.height);
  const cap = Math.max(240, Math.min(fullShort, maxShortEdgePx));
  const scale = cap / fullShort;
  return {
    width: Math.max(2, Math.round((full.width * scale) / 2) * 2),
    height: Math.max(2, Math.round((full.height * scale) / 2) * 2),
  };
}

let cachedSoftwareWebGL: boolean | null = null;

function isLikelySoftwareWebGL(): boolean {
  if (cachedSoftwareWebGL !== null) return cachedSoftwareWebGL;
  if (typeof document === 'undefined') {
    cachedSoftwareWebGL = false;
    return false;
  }
  try {
    const canvas = document.createElement('canvas');
    const gl =
      (canvas.getContext('webgl2') as WebGL2RenderingContext | null) ||
      (canvas.getContext('webgl') as WebGLRenderingContext | null);
    if (!gl) {
      cachedSoftwareWebGL = true;
      return true;
    }
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = ext
      ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '')
      : String(gl.getParameter(gl.RENDERER) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    cachedSoftwareWebGL = /swiftshader|llvmpipe|softpipe|mesa offscreen|microsoft basic render/i.test(
      renderer
    );
    return cachedSoftwareWebGL;
  } catch {
    cachedSoftwareWebGL = false;
    return false;
  }
}

export async function detectRecommendedExportPreset(): Promise<{
  preset: ExportQualityPreset;
  hasHardwareEncoder: boolean;
}> {
  const isMobile = isMobileOrLowMemoryDevice();
  if (isLikelySoftwareWebGL()) {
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
