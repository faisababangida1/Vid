import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const RENDER_BASE_DIR = process.env.VERCEL
  ? '/tmp/pulsecut/renders'
  : path.resolve(os.tmpdir(), 'pulsecut-studio-renders');
export const MEDIA_STORE_DIR = process.env.VERCEL
  ? '/tmp/pulsecut/media'
  : path.resolve(os.tmpdir(), 'pulsecut-media-store');
export const UUID_V4_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

let resolvedFfmpegBin = '/usr/bin/ffmpeg';
let hasRealFfmpeg = false;

export function getFfmpegState(): { available: boolean; bin: string } {
  return { available: hasRealFfmpeg, bin: resolvedFfmpegBin };
}

export function setFfmpegState(state: { available: boolean; bin: string }): void {
  hasRealFfmpeg = state.available;
  resolvedFfmpegBin = state.bin;
}

/**
 * Verifies at server startup whether a real working ffmpeg binary with H.264 (libx264) encoding
 * is actually executable in this container environment (never trusting fs.existsSync alone).
 */
export async function probeRealFfmpegBinary(): Promise<{ available: boolean; bin: string }> {
  const candidates = ['/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg', 'ffmpeg'];
  for (const candidate of candidates) {
    if (candidate.startsWith('/') && !fs.existsSync(candidate)) {
      continue;
    }
    const ok = await new Promise<boolean>((resolve) => {
      try {
        const child = spawn(candidate, ['-hide_banner', '-encoders'], {
          shell: false,
          stdio: ['ignore', 'pipe', 'ignore'],
        });
        let stdout = '';
        const timer = setTimeout(() => {
          child.kill('SIGKILL');
          resolve(false);
        }, 2500);
        child.stdout.on('data', (chunk: Buffer) => {
          if (stdout.length < 120_000) {
            stdout += chunk.toString('utf8');
          }
        });
        child.on('error', () => {
          clearTimeout(timer);
          resolve(false);
        });
        child.on('close', (code) => {
          clearTimeout(timer);
          resolve(code === 0 && /libx264/i.test(stdout));
        });
      } catch {
        resolve(false);
      }
    });
    if (ok) {
      return { available: true, bin: candidate };
    }
  }
  return { available: false, bin: '/usr/bin/ffmpeg' };
}

export interface StoredMediaEntry {
  id: string;
  filePath: string;
  mimeType: string;
  size: number;
  createdAt: number;
}

const mediaAssetRegistry = new Map<string, StoredMediaEntry>();

export function saveMediaAsset(buffer: Buffer, mimeType: string, ext: string): string {
  const id = crypto.randomUUID();
  const safeExt = ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'bin';
  fs.mkdirSync(MEDIA_STORE_DIR, { recursive: true });
  const filePath = path.resolve(MEDIA_STORE_DIR, `${id}.${safeExt}`);
  if (!filePath.startsWith(MEDIA_STORE_DIR + path.sep)) {
    throw new Error('Media path escaped confinement directory.');
  }
  fs.writeFileSync(filePath, buffer);
  mediaAssetRegistry.set(id, {
    id,
    filePath,
    mimeType,
    size: buffer.byteLength,
    createdAt: Date.now(),
  });
  return `/api/media/${id}`;
}

export function saveMediaBuffer(
  buffer: Buffer,
  mimeType: string,
  prefix = 'media'
): { url: string } {
  const ext = mimeType.includes('mp4')
    ? 'mp4'
    : mimeType.includes('mpeg')
      ? 'mp3'
      : mimeType.includes('jpeg')
        ? 'jpg'
        : mimeType.includes('png')
          ? 'png'
          : prefix.replace(/[^a-z0-9]/gi, '').slice(0, 6) || 'bin';
  return { url: saveMediaAsset(buffer, mimeType, ext) };
}

export function getMediaAsset(id: string): StoredMediaEntry | undefined {
  return mediaAssetRegistry.get(id);
}

setInterval(() => {
  const cutoff = Date.now() - 2 * 60 * 60 * 1000;
  for (const [id, item] of mediaAssetRegistry.entries()) {
    if (item.createdAt < cutoff) {
      mediaAssetRegistry.delete(id);
      if (item.filePath.startsWith(MEDIA_STORE_DIR + path.sep)) {
        try {
          fs.rmSync(item.filePath, { force: true });
        } catch {
          // Ignore cleanup race
        }
      }
    }
  }
}, 180_000).unref();

export interface ServerRenderSession {
  id: string;
  dir: string;
  fps: 30 | 60;
  width: number;
  height: number;
  nextFrameIndex: number;
  totalFrames: number;
  createdAt: number;
}

export const activeRenderSessions = new Map<string, ServerRenderSession>();

export function resolveConfinedSessionDir(sessionId: string): string {
  if (!UUID_V4_RE.test(sessionId)) {
    throw new Error('Invalid render session identifier.');
  }
  fs.mkdirSync(RENDER_BASE_DIR, { recursive: true });
  const resolved = path.resolve(RENDER_BASE_DIR, sessionId);
  if (!resolved.startsWith(RENDER_BASE_DIR + path.sep)) {
    throw new Error('Render session path escaped confinement root.');
  }
  return resolved;
}

export function cleanupRenderSession(sessionId: string): void {
  const session = activeRenderSessions.get(sessionId);
  activeRenderSessions.delete(sessionId);
  const targetDir = session?.dir;
  if (targetDir && targetDir.startsWith(RENDER_BASE_DIR + path.sep)) {
    try {
      fs.rmSync(targetDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup race
    }
  }
}

setInterval(() => {
  const cutoff = Date.now() - 10 * 60 * 1000;
  for (const [id, sess] of activeRenderSessions.entries()) {
    if (sess.createdAt < cutoff) {
      cleanupRenderSession(id);
    }
  }
}, 90_000).unref();

export function runFfmpegEncode(args: string[], timeoutMs = 180_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(resolvedFfmpegBin, args, {
      shell: false,
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderrTail = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('Server FFmpeg render timed out.'));
    }, timeoutMs);

    child.stderr.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-1600);
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`FFmpeg exited with code ${code}: ${stderrTail.slice(-320)}`));
      }
    });
  });
}
