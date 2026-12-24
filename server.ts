import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CRAFT_MOTION_GRAMMAR_PREFIX } from './src/server/craftSystemPrefix';
import {
  buildCleanDisplayText,
  buildSpokenTtsScript,
  cleanPublicDomain,
  sanitizeBrandClosingCopy,
  spokenDomainForVoiceover,
} from './src/engine/brandUtils';
import {
  applyVisualDirectionToScenes,
  scrubCorporateSlop,
} from './src/engine/visualDirection';
import {
  DEFAULT_NGURU_STRATEGIST_CONCEPTS,
  INITIAL_BRAND,
  NGURU_WORKSPACE_PRESET,
} from './src/presets/nguruPreset';
import {
  brandProfileToWorkspacePatch,
  buildLiteralSafeSceneAction,
  buildMicroCutTimelineForSettings,
  buildWorkspaceDeepContext,
  resolveDurationPreset,
  resolveVisualCasting,
  workspaceToBrandProfile,
} from './src/engine/workspaceStore';
import {
  CONTENT_MODE_CONFIG,
  NARRATIVE_SCOPE_CONFIG,
  VIRAL_HOOK_FRAMEWORKS,
  VISUAL_DIRECTION_CONFIG,
  type BrandProfile,
  type CompanyWorkspace,
  type ContentMixCategory,
  type ContentMode,
  type DirectorScene,
  type EmotionalBeatRole,
  type HybridVisualTag,
  type MotionGraphicKind,
  type MotionGraphicSpec,
  type NarrativeScope,
  type SfxTriggerType,
  type StrategistBlueprint,
  type StrategistConceptCard,
  type TargetDurationSec,
  type UploadedScreenshot,
  type ViralHookFramework,
  type VisualDirectionMode,
} from './src/types/trailer';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let RESOLVED_FFMPEG_BIN = '/usr/bin/ffmpeg';
let HAS_REAL_FFMPEG = false;

const RENDER_BASE_DIR = path.resolve(os.tmpdir(), 'pulsecut-studio-renders');
const MEDIA_STORE_DIR = path.resolve(os.tmpdir(), 'pulsecut-media-store');
const BRAND_DATA_DIR = path.resolve(__dirname, 'data');
const BRAND_ASSETS_DIR = path.resolve(BRAND_DATA_DIR, 'brand-assets');
const BRAND_KIT_FILE = path.resolve(BRAND_DATA_DIR, 'brand-kit.json');
const WORKSPACES_FILE = path.resolve(BRAND_DATA_DIR, 'workspaces.json');
const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const BRAND_ASSET_FILE_RE = /^[a-z0-9_-]{4,64}\.(png|jpg|jpeg|webp|gif)$/i;

/**
 * Verifies at server startup whether a real working ffmpeg binary with H.264 (libx264) encoding
 * is actually executable in this container environment (never trusting fs.existsSync alone).
 */
async function probeRealFfmpegBinary(): Promise<{ available: boolean; bin: string }> {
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

// ============================================================================
// CONFINED BINARY MEDIA ASSET STORE (/api/media/:id — ZERO GIANT BASE64 JSON!)
// ============================================================================
interface StoredMediaEntry {
  id: string;
  filePath: string;
  mimeType: string;
  size: number;
  createdAt: number;
}

const mediaAssetRegistry = new Map<string, StoredMediaEntry>();

function saveMediaAsset(buffer: Buffer, mimeType: string, ext: string): string {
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

// ============================================================================
// ============================================================================
// PERMANENT SAVED BRAND KIT STORE (data/brand-kit.json + data/brand-assets/*)
// ============================================================================
const BRAND_ASSET_MIME_MAP: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
};

function saveBrandAssetFromDataUrl(dataUrl: string, prefix: 'logo' | 'logo-clean' | 'shot'): string | null {
  const m = /^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl.trim());
  if (!m) return null;
  const rawExt = m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase();
  const buf = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
  if (buf.byteLength < 16 || buf.byteLength > 8 * 1024 * 1024) return null;

  fs.mkdirSync(BRAND_ASSETS_DIR, { recursive: true });
  const hash = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
  const fileName = `${prefix}-${hash}.${rawExt}`;
  const targetPath = path.resolve(BRAND_ASSETS_DIR, fileName);
  if (!targetPath.startsWith(BRAND_ASSETS_DIR + path.sep)) return null;

  if (!fs.existsSync(targetPath)) {
    fs.writeFileSync(targetPath, buf);
  }
  return `/api/brand-kit/assets/${fileName}`;
}

function isSafeBrandAssetUrl(val: string): boolean {
  if (!val) return false;
  if (/^\/api\/brand-kit\/assets\/[a-z0-9_-]{4,64}\.(png|jpg|jpeg|webp|gif)$/i.test(val)) {
    return true;
  }
  if (/^https?:\/\//i.test(val) && val.length <= 2048) {
    return true;
  }
  return false;
}

function normalizeSavedBrandKit(raw: Partial<BrandProfile> | null | undefined): BrandProfile {
  const src = raw || {};
  const publicDomain = cleanPublicDomain(
    String(src.publicDomain || src.url || INITIAL_BRAND.publicDomain),
    'nguru.org'
  );
  const rawUrl = String(src.url || `https://${publicDomain}`).trim();
  const cleanUrl = /os\.nguru\.org/i.test(rawUrl) ? 'https://nguru.org' : rawUrl || `https://${publicDomain}`;

  let safeLogo = '';
  if (typeof src.logoUrl === 'string' && src.logoUrl.trim()) {
    const trimmed = src.logoUrl.trim();
    if (isSafeBrandAssetUrl(trimmed)) {
      safeLogo = trimmed;
    } else if (/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(trimmed) && trimmed.length <= 4_500_000) {
      safeLogo = saveBrandAssetFromDataUrl(trimmed, 'logo') || '';
    }
  }

  let safeCleanLogo: string | undefined = undefined;
  if (typeof src.cleanedLogoDataUrl === 'string' && src.cleanedLogoDataUrl.trim()) {
    const trimmed = src.cleanedLogoDataUrl.trim();
    if (isSafeBrandAssetUrl(trimmed)) {
      safeCleanLogo = trimmed;
    } else if (/^data:image\/png;base64,/i.test(trimmed) && trimmed.length <= 4_500_000) {
      safeCleanLogo = saveBrandAssetFromDataUrl(trimmed, 'logo-clean') || undefined;
    }
  }

  const rawShots = Array.isArray(src.screenshots) ? src.screenshots.slice(0, 4) : [];
  const safeScreenshots: UploadedScreenshot[] = rawShots
    .map((shot, i): UploadedScreenshot | null => {
      if (!shot || typeof shot !== 'object') return null;
      const rawDataUrl = String(shot.dataUrl || '').trim();
      let resolvedUrl = '';
      if (isSafeBrandAssetUrl(rawDataUrl)) {
        resolvedUrl = rawDataUrl;
      } else if (
        rawDataUrl &&
        rawDataUrl.length <= 6_000_000 &&
        /^data:image\/(png|jpe?g|webp|gif);base64,/i.test(rawDataUrl)
      ) {
        resolvedUrl = saveBrandAssetFromDataUrl(rawDataUrl, 'shot') || '';
      }
      if (!resolvedUrl) return null;
      const item: UploadedScreenshot = {
        id: String(shot.id || `shot-${i}`).slice(0, 64),
        name: String(shot.name || `Screenshot ${i + 1}`).slice(0, 80),
        dataUrl: resolvedUrl,
        width: Math.max(64, Math.min(4096, Number(shot.width) || 1280)),
        height: Math.max(64, Math.min(4096, Number(shot.height) || 800)),
      };
      if (typeof shot.featureTag === 'string' && shot.featureTag.trim()) {
        item.featureTag = shot.featureTag.trim().slice(0, 64);
      }
      return item;
    })
    .filter((s): s is UploadedScreenshot => s !== null);

  const fontVibe =
    src.fontVibe === 'editorial_serif' || src.fontVibe === 'technical_mono'
      ? src.fontVibe
      : 'geometric_sans';

  return {
    url: cleanUrl,
    publicDomain,
    companyName: typeof src.companyName === 'string' ? src.companyName.trim().slice(0, 80) : undefined,
    productName: String(src.productName || INITIAL_BRAND.productName).trim().slice(0, 60) || 'Brand Studio',
    spokenPronunciation:
      typeof src.spokenPronunciation === 'string'
        ? src.spokenPronunciation.trim().slice(0, 60)
        : undefined,
    tagline:
      sanitizeBrandClosingCopy(
        String(src.tagline || INITIAL_BRAND.tagline).trim().slice(0, 220),
        publicDomain
      ) || INITIAL_BRAND.tagline,
    primaryHex: normalizeHex(src.primaryHex, INITIAL_BRAND.primaryHex),
    secondaryHex: normalizeHex(src.secondaryHex, INITIAL_BRAND.secondaryHex || '#0B3061'),
    accentHex: normalizeHex(src.accentHex, INITIAL_BRAND.accentHex),
    backgroundHex: normalizeHex(src.backgroundHex, INITIAL_BRAND.backgroundHex),
    fontVibe,
    logoUrl: safeLogo,
    cleanedLogoDataUrl: safeCleanLogo,
    logoHasDarkContent:
      typeof src.logoHasDarkContent === 'boolean' ? src.logoHasDarkContent : undefined,
    deepContext:
      sanitizeBrandClosingCopy(
        String(src.deepContext || INITIAL_BRAND.deepContext).trim().slice(0, 5000),
        publicDomain
      ) || INITIAL_BRAND.deepContext,
    screenshots: safeScreenshots,
  };
}

interface PersistedWorkspacesPayload {
  activeWorkspaceId: string;
  workspaces: CompanyWorkspace[];
}

function normalizeWorkspaceRecord(
  raw: Partial<CompanyWorkspace> | null | undefined,
  fallback: CompanyWorkspace = NGURU_WORKSPACE_PRESET
): CompanyWorkspace {
  const src = raw || {};
  const domain = cleanPublicDomain(String(src.domain || src.url || fallback.domain), fallback.domain || 'example.com');
  const brandNorm = normalizeSavedBrandKit({
    url: src.url || `https://${domain}`,
    publicDomain: domain,
    companyName: src.companyName || fallback.companyName,
    productName: src.productName || fallback.productName,
    spokenPronunciation: src.spokenPronunciation ?? fallback.spokenPronunciation,
    tagline: src.tagline || fallback.tagline,
    primaryHex: src.primaryHex || fallback.primaryHex,
    secondaryHex: src.secondaryHex || fallback.secondaryHex,
    accentHex: src.accentHex || fallback.accentHex,
    backgroundHex: src.backgroundHex || fallback.backgroundHex,
    fontVibe: src.fontVibe || fallback.fontVibe,
    logoUrl: src.logoUrl ?? fallback.logoUrl,
    cleanedLogoDataUrl: src.cleanedLogoDataUrl ?? fallback.cleanedLogoDataUrl,
    logoHasDarkContent: src.logoHasDarkContent ?? fallback.logoHasDarkContent,
    screenshots: Array.isArray(src.taggedUIScreenshots)
      ? src.taggedUIScreenshots
      : fallback.taggedUIScreenshots,
  });

  const safeId =
    String(src.id || fallback.id || `ws-${Date.now()}`)
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 64) || `ws-${Date.now()}`;

  const features = Array.isArray(src.connectedFeaturesList)
    ? src.connectedFeaturesList
        .slice(0, 8)
        .map((f, idx) => ({
          id: String(f?.id || `feat-${idx + 1}`).slice(0, 48),
          tag:
            String(f?.tag || `feature_${idx + 1}`)
              .trim()
              .toLowerCase()
              .replace(/[^a-z0-9_]+/g, '_')
              .slice(0, 48) || `feature_${idx + 1}`,
          title: String(f?.title || `Pillar ${idx + 1}`).trim().slice(0, 80),
          summary: String(f?.summary || '').trim().slice(0, 260),
        }))
        .filter((f) => Boolean(f.title))
    : fallback.connectedFeaturesList;

  const isNguruWs =
    safeId === NGURU_WORKSPACE_PRESET.id ||
    domain.toLowerCase().includes('nguru.org');
  const rawPron = String(src.spokenPronunciation ?? fallback.spokenPronunciation ?? '').trim().slice(0, 60);
  const upgradedPron =
    isNguruWs && (!rawPron || /^ngoo[\s-]?roo$/i.test(rawPron))
      ? 'En-goo-roo'
      : rawPron;
  const audienceProfile =
    String(src.audienceProfile || fallback.audienceProfile).trim().slice(0, 220) ||
    'Modern teams and business owners';
  const rawCasting = String(src.visualCastingAndSetting || '').trim();
  const visualCastingAndSetting =
    rawCasting.slice(0, 600) ||
    (isNguruWs ? NGURU_WORKSPACE_PRESET.visualCastingAndSetting : resolveVisualCasting({ audienceProfile }));

  const rawOrganicCta = String(src.defaultCTAs?.organicCommentCta || fallback.defaultCTAs.organicCommentCta)
    .trim()
    .slice(0, 260);
  const rawDirectCta = String(src.defaultCTAs?.directProductCta || fallback.defaultCTAs.directProductCta)
    .trim()
    .slice(0, 260);
  const rawKeyword = String(src.defaultCTAs?.commentKeyword || fallback.defaultCTAs.commentKeyword || 'SYSTEM')
    .trim()
    .toUpperCase()
    .slice(0, 24);

  const upgradedOrganicCta =
    isNguruWs && (!rawOrganicCta || /Comment "CALM"/i.test(rawOrganicCta))
      ? NGURU_WORKSPACE_PRESET.defaultCTAs.organicCommentCta
      : rawOrganicCta || 'Comment "SYSTEM" below for our 1-page checklist.';
  const upgradedKeyword =
    isNguruWs && (!rawKeyword || rawKeyword === 'CALM' || rawKeyword === 'GUIDE')
      ? NGURU_WORKSPACE_PRESET.defaultCTAs.commentKeyword
      : rawKeyword || 'SYSTEM';
  const upgradedDirectCta =
    isNguruWs && (!rawDirectCta || /^Automate your school operations at nguru\.org$/i.test(rawDirectCta))
      ? NGURU_WORKSPACE_PRESET.defaultCTAs.directProductCta
      : rawDirectCta || `Explore ${domain}`;

  return {
    id: safeId,
    companyName: String(src.companyName || fallback.companyName).trim().slice(0, 80) || brandNorm.productName,
    productName: brandNorm.productName,
    spokenPronunciation: upgradedPron,
    domain,
    url: brandNorm.url,
    tagline: brandNorm.tagline,
    primaryHex: brandNorm.primaryHex,
    secondaryHex: brandNorm.secondaryHex || '#0B3061',
    accentHex: brandNorm.accentHex,
    backgroundHex: brandNorm.backgroundHex,
    fontVibe: brandNorm.fontVibe,
    audienceProfile,
    visualCastingAndSetting,
    corePainPoints: Array.isArray(src.corePainPoints)
      ? src.corePainPoints.map((x) => String(x).trim().slice(0, 200)).filter(Boolean).slice(0, 8)
      : fallback.corePainPoints,
    connectedFeaturesList: features,
    realBenefits: Array.isArray(src.realBenefits)
      ? src.realBenefits.map((x) => String(x).trim().slice(0, 200)).filter(Boolean).slice(0, 8)
      : fallback.realBenefits,
    forbiddenClaims: Array.isArray(src.forbiddenClaims)
      ? src.forbiddenClaims.map((x) => String(x).trim().slice(0, 80)).filter(Boolean).slice(0, 16)
      : fallback.forbiddenClaims,
    logoUrl: brandNorm.logoUrl,
    cleanedLogoDataUrl: brandNorm.cleanedLogoDataUrl,
    logoHasDarkContent: brandNorm.logoHasDarkContent,
    taggedUIScreenshots: brandNorm.screenshots,
    defaultCTAs: {
      organicCommentCta: upgradedOrganicCta,
      commentKeyword: upgradedKeyword,
      directProductCta: upgradedDirectCta,
    },
    updatedAt: typeof src.updatedAt === 'string' ? src.updatedAt : new Date().toISOString(),
  };
}

function writePersistedWorkspaces(payload: PersistedWorkspacesPayload): PersistedWorkspacesPayload {
  if (!WORKSPACES_FILE.startsWith(BRAND_DATA_DIR + path.sep)) {
    throw new Error('Workspaces file path escaped confinement directory.');
  }
  const normalizedList = (payload.workspaces || []).map((w, idx) =>
    normalizeWorkspaceRecord(w, idx === 0 ? NGURU_WORKSPACE_PRESET : w as CompanyWorkspace)
  );
  const safeList = normalizedList.length > 0 ? normalizedList : [normalizeWorkspaceRecord(NGURU_WORKSPACE_PRESET)];
  const activeId = safeList.some((w) => w.id === payload.activeWorkspaceId)
    ? payload.activeWorkspaceId
    : safeList[0].id;
  const out: PersistedWorkspacesPayload = {
    activeWorkspaceId: activeId,
    workspaces: safeList,
  };
  fs.mkdirSync(BRAND_DATA_DIR, { recursive: true });
  const tmpFile = path.resolve(BRAND_DATA_DIR, `workspaces.${process.pid}.tmp.json`);
  if (!tmpFile.startsWith(BRAND_DATA_DIR + path.sep)) {
    throw new Error('Temporary workspaces path escaped confinement directory.');
  }
  fs.writeFileSync(tmpFile, JSON.stringify(out, null, 2), 'utf8');
  fs.renameSync(tmpFile, WORKSPACES_FILE);
  return out;
}

function readPersistedWorkspaces(): PersistedWorkspacesPayload {
  if (WORKSPACES_FILE.startsWith(BRAND_DATA_DIR + path.sep) && fs.existsSync(WORKSPACES_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(WORKSPACES_FILE, 'utf8')) as Partial<PersistedWorkspacesPayload>;
      if (Array.isArray(parsed.workspaces) && parsed.workspaces.length > 0) {
        const list = parsed.workspaces.map((w, i) =>
          normalizeWorkspaceRecord(w, i === 0 ? NGURU_WORKSPACE_PRESET : NGURU_WORKSPACE_PRESET)
        );
        const activeId = list.some((w) => w.id === parsed.activeWorkspaceId)
          ? String(parsed.activeWorkspaceId)
          : list[0].id;
        return { activeWorkspaceId: activeId, workspaces: list };
      }
    } catch {
      // Fall through to clean migration
    }
  }

  // Auto-migrate existing data/brand-kit.json (preserving uploaded logo & screenshots!) into Workspace #1
  let migratedPrimary = normalizeWorkspaceRecord(NGURU_WORKSPACE_PRESET);
  if (BRAND_KIT_FILE.startsWith(BRAND_DATA_DIR + path.sep) && fs.existsSync(BRAND_KIT_FILE)) {
    try {
      const legacyKit = normalizeSavedBrandKit(JSON.parse(fs.readFileSync(BRAND_KIT_FILE, 'utf8')));
      migratedPrimary = normalizeWorkspaceRecord({
        ...NGURU_WORKSPACE_PRESET,
        ...brandProfileToWorkspacePatch(legacyKit),
        id: NGURU_WORKSPACE_PRESET.id,
      });
    } catch {
      // Keep clean preset
    }
  }
  const seeded: PersistedWorkspacesPayload = {
    activeWorkspaceId: migratedPrimary.id,
    workspaces: [migratedPrimary],
  };
  try {
    writePersistedWorkspaces(seeded);
  } catch {
    // Non-fatal on read-only fs
  }
  return seeded;
}

function resolveActiveWorkspaceFromRequest(reqBody: Record<string, unknown> | undefined): CompanyWorkspace {
  const store = readPersistedWorkspaces();
  const bodyWs = reqBody?.workspace as Partial<CompanyWorkspace> | undefined;
  const reqWsId = typeof reqBody?.workspaceId === 'string' ? reqBody.workspaceId : '';
  const matched =
    store.workspaces.find((w) => w.id === (bodyWs?.id || reqWsId)) ||
    store.workspaces.find((w) => w.id === store.activeWorkspaceId) ||
    store.workspaces[0];

  if (bodyWs && typeof bodyWs === 'object' && (bodyWs.productName || bodyWs.companyName)) {
    return normalizeWorkspaceRecord({ ...matched, ...bodyWs }, matched);
  }
  const reqBrand = reqBody?.brand as Partial<BrandProfile> | undefined;
  if (reqBrand && typeof reqBrand === 'object' && reqBrand.productName) {
    return normalizeWorkspaceRecord({ ...matched, ...brandProfileToWorkspacePatch(reqBrand as BrandProfile) }, matched);
  }
  return matched;
}

function readPersistedBrandKit(): BrandProfile {
  try {
    const store = readPersistedWorkspaces();
    const active =
      store.workspaces.find((w) => w.id === store.activeWorkspaceId) || store.workspaces[0];
    if (active) {
      return workspaceToBrandProfile(active);
    }
  } catch {
    // Fallback to legacy brand-kit file
  }
  if (!BRAND_KIT_FILE.startsWith(BRAND_DATA_DIR + path.sep)) {
    return normalizeSavedBrandKit(INITIAL_BRAND);
  }
  try {
    if (fs.existsSync(BRAND_KIT_FILE)) {
      const rawJson = fs.readFileSync(BRAND_KIT_FILE, 'utf8');
      const parsed = JSON.parse(rawJson) as Partial<BrandProfile>;
      return normalizeSavedBrandKit(parsed);
    }
  } catch {
    // Fall back to initial Brand Kit
  }
  return normalizeSavedBrandKit(INITIAL_BRAND);
}

function writePersistedBrandKit(brandInput: Partial<BrandProfile>, workspaceId?: string): BrandProfile {
  if (!BRAND_KIT_FILE.startsWith(BRAND_DATA_DIR + path.sep)) {
    throw new Error('Brand kit file path escaped confinement directory.');
  }
  const normalized = normalizeSavedBrandKit(brandInput);
  fs.mkdirSync(BRAND_DATA_DIR, { recursive: true });
  const tmpFile = path.resolve(BRAND_DATA_DIR, `brand-kit.${process.pid}.tmp.json`);
  if (!tmpFile.startsWith(BRAND_DATA_DIR + path.sep)) {
    throw new Error('Temporary brand kit path escaped confinement directory.');
  }
  fs.writeFileSync(tmpFile, JSON.stringify(normalized, null, 2), 'utf8');
  fs.renameSync(tmpFile, BRAND_KIT_FILE);

  // Keep active workspace in data/workspaces.json synchronized
  try {
    const store = readPersistedWorkspaces();
    const targetId = workspaceId || store.activeWorkspaceId;
    const idx = store.workspaces.findIndex((w) => w.id === targetId);
    if (idx >= 0) {
      store.workspaces[idx] = normalizeWorkspaceRecord(
        {
          ...store.workspaces[idx],
          ...brandProfileToWorkspacePatch(normalized),
        },
        store.workspaces[idx]
      );
      writePersistedWorkspaces(store);
    }
  } catch {
    // Non-fatal sync
  }
  return normalized;
}

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// Unified TTS (gemini-3.8-flash-lite-tts) and Audio Transcription (gemini-3.5-transcribe)
// require v1beta Interactions API (SDK 3.0+ defaults to v1).
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

function isPrivateOrReservedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (
      lower === '::1' ||
      lower === '::' ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('fe80')
    ) {
      return true;
    }
    if (lower.startsWith('::ffff:')) {
      return isPrivateOrReservedIp(lower.slice(7));
    }
  }
  return false;
}

async function assertPublicHttpUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    const withProtocol = /^https?:\/\//i.test(rawUrl.trim())
      ? rawUrl.trim()
      : `https://${rawUrl.trim()}`;
    parsed = new URL(withProtocol);
  } catch {
    throw new Error('Invalid website URL format.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only public http and https URLs are supported.');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new Error('Private or local hostnames are not allowed.');
  }

  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error('Private or loopback IP addresses are not allowed.');
    }
    return parsed;
  }

  const addresses = await dns.lookup(host, { all: true });
  if (!addresses.length) {
    throw new Error('Could not resolve hostname.');
  }
  for (const addr of addresses) {
    if (isPrivateOrReservedIp(addr.address)) {
      throw new Error('Resolved address falls in a restricted network range.');
    }
  }
  return parsed;
}

function isAllowedStockVideoHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return (
    h === 'pexels.com' ||
    h.endsWith('.pexels.com') ||
    h === 'vimeo.com' ||
    h.endsWith('.vimeo.com') ||
    h.endsWith('.vimeocdn.com') ||
    h.endsWith('.akamaized.net')
  );
}

async function fetchSafeBytesWithRedirects(
  initialUrl: URL,
  options: {
    timeoutMs: number;
    maxBytes: number;
    accept: string;
    hostValidator?: (host: string) => boolean;
  }
): Promise<{ buffer: Buffer; contentType: string; finalUrl: URL }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);
  let currentUrl = initialUrl;

  try {
    for (let hop = 0; hop <= 3; hop++) {
      if (options.hostValidator && !options.hostValidator(currentUrl.hostname)) {
        throw new Error('Redirected media host is not on the approved CDN allowlist.');
      }

      const res = await fetch(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (compatible; PulseCutStudio/3.0; +https://pulsecut.studio)',
          Accept: options.accept,
        },
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) break;
        const redirected = new URL(location, currentUrl);
        currentUrl = await assertPublicHttpUrl(redirected.toString());
        continue;
      }

      if (!res.ok) {
        throw new Error(`Remote server returned HTTP ${res.status}`);
      }

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      const reader = res.body?.getReader();
      if (!reader) {
        const ab = await res.arrayBuffer();
        return {
          buffer: Buffer.from(ab).subarray(0, options.maxBytes),
          contentType,
          finalUrl: currentUrl,
        };
      }

      const chunks: Uint8Array[] = [];
      let totalBytes = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          totalBytes += value.byteLength;
          if (totalBytes >= options.maxBytes) {
            void reader.cancel().catch(() => {});
            break;
          }
        }
      }

      const merged = Buffer.concat(chunks.map((c) => Buffer.from(c))).subarray(
        0,
        options.maxBytes
      );
      return { buffer: merged, contentType, finalUrl: currentUrl };
    }
    throw new Error('Too many redirects while fetching external resource.');
  } finally {
    clearTimeout(timer);
  }
}

async function fetchSafeHtmlWithRedirects(
  initialUrl: URL,
  timeoutMs = 3400
): Promise<{ html: string; finalUrl: URL }> {
  const { buffer, finalUrl } = await fetchSafeBytesWithRedirects(initialUrl, {
    timeoutMs,
    maxBytes: 350_000,
    accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
  });
  return { html: buffer.toString('utf8'), finalUrl };
}

function sanitizeTrailerCopy(input: string, maxWords?: number): string {
  let cleaned = scrubCorporateSlop(
    (input || '')
      .replace(/\[[^\]]*\]/g, ' ')
      .replace(/[\u2014\u2013]/g, ' ')
      .replace(/_/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  );

  if (maxWords && maxWords > 0) {
    const words = cleaned.split(' ').filter(Boolean);
    if (words.length > maxWords) {
      cleaned = words.slice(0, maxWords).join(' ');
    }
  }
  return cleaned;
}

function normalizeHex(candidate: string | undefined, fallback: string): string {
  if (!candidate) return fallback;
  const match = candidate.trim().match(/^#?([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/);
  if (!match) return fallback;
  const hex = match[1];
  if (hex.length === 3) {
    return `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`.toUpperCase();
  }
  return `#${hex.toUpperCase()}`;
}

function isUsablePrimaryBrandHex(hex: string): boolean {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  return max >= 65 && min <= 220;
}

function extractMetaContent(html: string, patterns: RegExp[]): string {
  for (const regex of patterns) {
    const m = html.match(regex);
    if (m?.[1]) {
      return m[1]
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .trim();
    }
  }
  return '';
}

const SAFE_RASTER_MIME_RE = /^image\/(png|jpeg|jpg|webp|gif|x-icon|vnd\.microsoft\.icon)\b/i;

async function parseBrandFromHtml(html: string, finalUrl: URL) {
  const ogSiteName = extractMetaContent(html, [
    /<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:site_name["']/i,
  ]);
  const ogTitle = extractMetaContent(html, [
    /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i,
    /<title[^>]*>([^<]+)<\/title>/i,
  ]);
  const description = extractMetaContent(html, [
    /<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+name=["']description["']/i,
    /<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i,
  ]);
  const themeColor = extractMetaContent(html, [
    /<meta[^>]+name=["']theme-color["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+name=["']theme-color["']/i,
  ]);

  const iconHref = extractMetaContent(html, [
    /<link[^>]+rel=["'](?:apple-touch-icon|icon|shortcut icon)["'][^>]+href=["']([^"']+)["']/i,
    /<link[^>]+href=["']([^"']+)["'][^>]+rel=["'](?:apple-touch-icon|icon|shortcut icon)["']/i,
  ]);

  const stylesheetHref = extractMetaContent(html, [
    /<link[^>]+rel=["']stylesheet["'][^>]+href=["']([^"']+)["']/i,
    /<link[^>]+href=["']([^"']+)["'][^>]+rel=["']stylesheet["']/i,
  ]);

  let styleSource = html;
  if (stylesheetHref && !/fonts\.googleapis\.com/i.test(stylesheetHref)) {
    try {
      const cssCandidate = new URL(stylesheetHref, finalUrl);
      const safeCssUrl = await assertPublicHttpUrl(cssCandidate.toString());
      const { buffer: cssBuf } = await fetchSafeBytesWithRedirects(safeCssUrl, {
        timeoutMs: 1400,
        maxBytes: 200_000,
        accept: 'text/css,*/*;q=0.1',
      });
      styleSource = `${html}\n${cssBuf.toString('utf8')}`;
    } catch {
      // Optional CSS enrichment best-effort
    }
  }

  const seenHex = new Set<string>();
  const hexMatches: string[] = [];
  for (const m of styleSource.matchAll(/#([0-9a-fA-F]{6})\b/g)) {
    const up = `#${m[1].toUpperCase()}`;
    if (!seenHex.has(up)) {
      seenHex.add(up);
      hexMatches.push(up);
    }
  }

  const vibrantHexes = hexMatches.filter((hex) => {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const sat = max === 0 ? 0 : (max - min) / max;
    return sat > 0.35 && max > 70 && min <= 215;
  });

  const normalizedTheme = normalizeHex(themeColor, '');
  const primaryHex =
    normalizedTheme && isUsablePrimaryBrandHex(normalizedTheme)
      ? normalizedTheme
      : vibrantHexes[0] || '#10B981';
  const accentHex = vibrantHexes.find((h) => h !== primaryHex) || '#38BDF8';
  const darkFromTheme =
    normalizedTheme &&
    Math.max(
      parseInt(normalizedTheme.slice(1, 3), 16),
      parseInt(normalizedTheme.slice(3, 5), 16),
      parseInt(normalizedTheme.slice(5, 7), 16)
    ) < 42
      ? normalizedTheme
      : '';
  const darkHex =
    darkFromTheme ||
    hexMatches.find((hex) => {
      const r = parseInt(hex.slice(1, 3), 16);
      const g = parseInt(hex.slice(3, 5), 16);
      const b = parseInt(hex.slice(5, 7), 16);
      return Math.max(r, g, b) < 38 && Math.max(r, g, b) > 4;
    }) ||
    '#070C14';

  let fontVibe: 'geometric_sans' | 'editorial_serif' | 'technical_mono' = 'geometric_sans';
  if (/playfair|fraunces|garamond|georgia/i.test(styleSource)) {
    fontVibe = 'editorial_serif';
  } else if (/jetbrains|fira\s*code|ibm\s*plex\s*mono|space\s*mono/i.test(styleSource)) {
    fontVibe = 'technical_mono';
  }

  let resolvedLogoUrl = '';
  if (iconHref) {
    try {
      const u = new URL(iconHref, finalUrl);
      if (u.protocol === 'http:' || u.protocol === 'https:') {
        resolvedLogoUrl = u.toString();
        const safeIconUrl = await assertPublicHttpUrl(resolvedLogoUrl);
        const { buffer: iconBuf, contentType } = await fetchSafeBytesWithRedirects(safeIconUrl, {
          timeoutMs: 1400,
          maxBytes: 150_000,
          accept: 'image/png,image/jpeg,image/webp,image/gif,image/x-icon,*/*;q=0.1',
        });
        const mimeMatch = contentType.match(SAFE_RASTER_MIME_RE);
        if (mimeMatch && iconBuf.byteLength > 0 && iconBuf.byteLength < 150_000) {
          const cleanMime =
            mimeMatch[0].toLowerCase() === 'image/jpg'
              ? 'image/jpeg'
              : mimeMatch[0].toLowerCase();
          resolvedLogoUrl = `data:${cleanMime};base64,${iconBuf.toString('base64')}`;
        }
      }
    } catch {
      // Keep external URL or empty fallback if icon fetch fails
    }
  }

  const rawTitle =
    ogSiteName || ogTitle.split(/[|\-\u2014\u2013:]/)[0]?.trim() || finalUrl.hostname;
  const productName = sanitizeTrailerCopy(rawTitle, 5) || finalUrl.hostname;
  const tagline =
    sanitizeTrailerCopy(description || ogTitle, 16) ||
    `Modern software workspace at ${finalUrl.hostname}`;

  return {
    url: finalUrl.toString(),
    productName,
    tagline,
    primaryHex,
    accentHex,
    backgroundHex: darkHex,
    fontVibe,
    logoUrl: resolvedLogoUrl,
  };
}

function isQuotaOrRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? `${err.name} ${err.message}` : String(err || '');
  const status = (err as { status?: number })?.status;
  return (
    status === 429 ||
    /\b429\b|RESOURCE_EXHAUSTED|quota|rate\s*limit|too\s*many\s*requests/i.test(msg)
  );
}

function isTransientUpstreamError(err: unknown): boolean {
  const status = (err as { status?: number })?.status;
  const msg = err instanceof Error ? `${err.name} ${err.message}` : String(err || '');
  return (
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    /\b(502|503|504)\b|UNAVAILABLE|HIGH_DEMAND|high demand|DEADLINE_EXCEEDED|INTERNAL|ECONNRESET|ETIMEDOUT/i.test(
      msg
    )
  );
}

function formatGeminiApiError(err: unknown, fallbackMessage: string): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  let extracted = raw;
  const jsonStart = raw.indexOf('{');
  if (jsonStart !== -1) {
    try {
      const parsed = JSON.parse(raw.slice(jsonStart)) as {
        error?: { code?: number; status?: string; message?: string };
      };
      if (parsed?.error?.message) {
        extracted = parsed.error.message;
      }
    } catch {
      // Keep original error message string
    }
  }

  const status = (err as { status?: number })?.status;
  if (
    status === 403 ||
    /\b(PERMISSION_DENIED|API_KEY_INVALID|API key not valid)\b/i.test(raw)
  ) {
    return `${extracted} Please verify your Gemini API key in the Settings > Secrets panel.`;
  }
  if (isQuotaOrRateLimitError(err)) {
    return `${extracted} Upgrading to a billing-enabled API key in Settings > Secrets increases your quota.`;
  }
  return extracted || fallbackMessage;
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Frontier Flash-Lite caller: uses `gemini-3.1-flash-lite` primary (with ThinkingLevel.MINIMAL)
 * and automatic fallback to `gemini-4-hydrogen` (with ThinkingLevel.LOW), with exponential
 * backoff across transient 503/429 spikes and implicit 4,500+ token prefix caching.
 */
async function generateStructuredFlashLite(options: {
  taskInstruction: string;
  contents: unknown;
  responseSchema: Record<string, unknown>;
}): Promise<{ text: string; modelUsed: string }> {
  const systemInstruction = `${CRAFT_MOTION_GRAMMAR_PREFIX}\n\n${options.taskInstruction}`;
  const attempts: Array<{
    model: 'gemini-3.1-flash-lite' | 'gemini-4-hydrogen';
    thinkingLevel: ThinkingLevel;
    backoffBeforeMs: number;
  }> = [
    { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, backoffBeforeMs: 0 },
    { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, backoffBeforeMs: 700 },
    { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, backoffBeforeMs: 1100 },
    { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, backoffBeforeMs: 1800 },
  ];

  let lastErr: unknown;
  for (const attempt of attempts) {
    if (attempt.backoffBeforeMs > 0) {
      await sleepMs(attempt.backoffBeforeMs);
    }
    try {
      const resp = await ai.models.generateContent({
        model: attempt.model,
        contents: options.contents as Parameters<typeof ai.models.generateContent>[0]['contents'],
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: attempt.thinkingLevel },
          responseMimeType: 'application/json',
          responseSchema: options.responseSchema,
        },
      });
      return { text: resp.text ?? '', modelUsed: attempt.model };
    } catch (err: unknown) {
      lastErr = err;
      if (
        !isTransientUpstreamError(err) &&
        !isQuotaOrRateLimitError(err) &&
        attempt.model === 'gemini-4-hydrogen'
      ) {
        break;
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Gemini generation request failed.');
}

const DIRECTOR_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    scenes: {
      type: Type.ARRAY,
      description:
        '7 to 14 connected Hybrid Cinema launch film scenes locked to spoken narration and visualWorld grammar.',
      items: {
        type: Type.OBJECT,
        properties: {
          sceneType: {
            type: Type.STRING,
            description:
              'One of: cold_open_tension, kinetic_statement, shader_reveal, ui_3d_showcase, interactive_demo, stat_roll, before_after_split, earned_cta',
          },
          visualWorld: {
            type: Type.STRING,
            description:
              'One of: editorial_color_typography, white_collage_metaphor, full_bleed_broll, light_mode_ui, dark_3d_glass, airy_light_brand_close',
          },
          visualTag: {
            type: Type.STRING,
            description: 'One of: OMNI LIVE VIDEO, REAL PHONE UI, EDITORIAL MOTION',
          },
          featureTag: {
            type: Type.STRING,
            description:
              'Exact feature pillar tag from the active workspace when demonstrating a specific feature, or empty string otherwise.',
          },
          motionGraphic: {
            type: Type.OBJECT,
            description:
              'Code-rendered kinetic motion graphic specification so NO scene is ever blank.',
            properties: {
              kind: {
                type: Type.STRING,
                description:
                  'One of: system_flowchart, live_kpi_counter, problem_vs_solution, kinetic_highlight, notification_card',
              },
              title: { type: Type.STRING },
              subtitle: { type: Type.STRING },
              nodes: { type: Type.ARRAY, items: { type: Type.STRING } },
              metricStart: { type: Type.NUMBER },
              metricValue: { type: Type.NUMBER },
              metricPrefix: { type: Type.STRING },
              metricSuffix: { type: Type.STRING },
              metricLabel: { type: Type.STRING },
              problemTitle: { type: Type.STRING },
              problemItems: { type: Type.ARRAY, items: { type: Type.STRING } },
              solutionTitle: { type: Type.STRING },
              solutionItems: { type: Type.ARRAY, items: { type: Type.STRING } },
              highlightText: { type: Type.STRING },
              highlightBadge: { type: Type.STRING },
              senderName: { type: Type.STRING },
              messagePreview: { type: Type.STRING },
              statusBadge: { type: Type.STRING },
            },
          },
          editorialTheme: {
            type: Type.OBJECT,
            properties: {
              canvasHex: { type: Type.STRING },
              accentStat: {
                type: Type.STRING,
                description: 'Stark Swiss hero metric (e.g. "3 hours", "100% cleared", "4 pillars")',
              },
              iconType: {
                type: Type.STRING,
                description: 'One of: clock, receipts, ledger, alert, check, spark, none',
              },
              cursorTag: {
                type: Type.STRING,
                description: 'Short 2-word cursor label for light_mode_ui / kinetic_collage',
              },
            },
          },
          brollQuery: {
            type: Type.STRING,
            description:
              '3 to 6 word stock video search query matching the real-world human situation in narrationLine.',
          },
          brollPrompt: {
            type: Type.STRING,
            description:
              '1-sentence cinematic commercial B-roll video generation prompt (no text overlays).',
          },
          metaphorPrompt: {
            type: Type.STRING,
            description:
              'Isolated minimalist studio object on a pure solid #FFFFFF white background for white_collage_metaphor beats.',
          },
          durationBeats: {
            type: Type.INTEGER,
            description: 'Initial musical beat estimate (4 to 10 beats).',
          },
          transitionIn: {
            type: Type.STRING,
            description:
              'One of: hard_beat_cut (use ~85-95% of scenes!), match_scale (max 2), whip_pan (max 1).',
          },
          shaderPreset: {
            type: Type.STRING,
            description:
              'One of: dark_aurora, fluted_glass, paper_grain, god_rays, swirl, mesh_gradient, simplex_noise',
          },
          cameraRig: {
            type: Type.OBJECT,
            properties: {
              startZoom: { type: Type.NUMBER },
              endZoom: { type: Type.NUMBER },
              startPanX: { type: Type.NUMBER },
              endPanX: { type: Type.NUMBER },
              startPanY: { type: Type.NUMBER },
              endPanY: { type: Type.NUMBER },
              rotateX: { type: Type.NUMBER },
              rotateY: { type: Type.NUMBER },
              focusBlur: { type: Type.NUMBER },
            },
            required: [
              'startZoom',
              'endZoom',
              'startPanX',
              'endPanX',
              'startPanY',
              'endPanY',
              'rotateX',
              'rotateY',
              'focusBlur',
            ],
          },
          zoomTarget: {
            type: Type.OBJECT,
            properties: {
              enabled: { type: Type.BOOLEAN },
              x: { type: Type.NUMBER },
              y: { type: Type.NUMBER },
              zoom: { type: Type.NUMBER },
              calloutLabel: { type: Type.STRING },
            },
            required: ['enabled', 'x', 'y', 'zoom'],
          },
          uiSimulation: {
            type: Type.OBJECT,
            properties: {
              type: {
                type: Type.STRING,
                description:
                  'One of: none, live_ledger_counter, whatsapp_alert_pop, status_badge_flip, ocr_handwriting_scan, approval_tap_flow, floating_3d_screenshot',
              },
              surfaceTheme: {
                type: Type.STRING,
                description: 'light or dark',
              },
              screenshotIndex: { type: Type.INTEGER },
              title: { type: Type.STRING },
              subtitle: { type: Type.STRING },
              metricPrefix: { type: Type.STRING },
              metricStart: { type: Type.NUMBER },
              metricEnd: { type: Type.NUMBER },
              metricSuffix: { type: Type.STRING },
              badgeBefore: { type: Type.STRING },
              badgeAfter: { type: Type.STRING },
              senderName: { type: Type.STRING },
              messagePreview: { type: Type.STRING },
              buttonLabel: { type: Type.STRING },
              ocrLines: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description:
                  '4 domain-specific structured lines from the product brief when type = ocr_handwriting_scan.',
              },
              comparisonRows: {
                type: Type.OBJECT,
                properties: {
                  before: { type: Type.ARRAY, items: { type: Type.STRING } },
                  after: { type: Type.ARRAY, items: { type: Type.STRING } },
                },
              },
            },
            required: ['type'],
          },
          cursorPath: {
            type: Type.OBJECT,
            properties: {
              enabled: { type: Type.BOOLEAN },
              startX: { type: Type.NUMBER },
              startY: { type: Type.NUMBER },
              controlX: { type: Type.NUMBER },
              controlY: { type: Type.NUMBER },
              endX: { type: Type.NUMBER },
              endY: { type: Type.NUMBER },
              clickBeatOffset: { type: Type.NUMBER },
            },
            required: [
              'enabled',
              'startX',
              'startY',
              'controlX',
              'controlY',
              'endX',
              'endY',
              'clickBeatOffset',
            ],
          },
          kineticText: {
            type: Type.OBJECT,
            properties: {
              headline: {
                type: Type.STRING,
                description:
                  '3 to 7 punchy sentence-case words max. NEVER use em/en dashes or underscores.',
              },
              sublabel: {
                type: Type.STRING,
                description: 'Short 2 to 6 word kicker or clean domain URL on final scene.',
              },
              style: {
                type: Type.STRING,
                description: 'One of: scale_down_fade, line_slide_mask, center_pop',
              },
            },
            required: ['headline', 'style'],
          },
          narrationLine: {
            type: Type.STRING,
            description:
              'Clean verbatim human voiceover line (6 to 13 words). Zero corporate slop, stage directions, brackets, dashes, or underscores.',
          },
          sfxTriggers: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                type: {
                  type: Type.STRING,
                  description: 'One of: whoosh, soft_click, chime, bass_drop, scan_hum',
                },
                beatOffset: { type: Type.NUMBER },
              },
              required: ['type', 'beatOffset'],
            },
          },
        },
        required: [
          'sceneType',
          'durationBeats',
          'transitionIn',
          'shaderPreset',
          'cameraRig',
          'uiSimulation',
          'cursorPath',
          'kineticText',
          'narrationLine',
          'sfxTriggers',
        ],
      },
    },
  },
  required: ['scenes'],
};

const SPARSE_PATCH_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    summary: {
      type: Type.STRING,
      description: 'Concise 1-sentence director note summarizing the applied refinements.',
    },
    patches: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          sceneIndex: {
            type: Type.INTEGER,
            description: '0-based index of the scene to update.',
          },
          durationSec: { type: Type.NUMBER },
          transitionIn: {
            type: Type.STRING,
            description: 'hard_beat_cut, match_scale, or whip_pan',
          },
          shaderPreset: {
            type: Type.STRING,
            description:
              'dark_aurora, fluted_glass, paper_grain, god_rays, swirl, mesh_gradient, or simplex_noise',
          },
          headline: { type: Type.STRING },
          sublabel: { type: Type.STRING },
          kineticStyle: {
            type: Type.STRING,
            description: 'scale_down_fade, line_slide_mask, or center_pop',
          },
          narrationLine: { type: Type.STRING },
          startZoom: { type: Type.NUMBER },
          endZoom: { type: Type.NUMBER },
          rotateX: { type: Type.NUMBER },
          rotateY: { type: Type.NUMBER },
          uiType: {
            type: Type.STRING,
            description:
              'none, live_ledger_counter, whatsapp_alert_pop, status_badge_flip, ocr_handwriting_scan, approval_tap_flow, or floating_3d_screenshot',
          },
          screenshotIndex: { type: Type.INTEGER },
          uiTitle: { type: Type.STRING },
          uiSubtitle: { type: Type.STRING },
          zoomEnabled: { type: Type.BOOLEAN },
          zoomX: { type: Type.NUMBER },
          zoomY: { type: Type.NUMBER },
          zoomFactor: { type: Type.NUMBER },
          calloutLabel: { type: Type.STRING },
        },
        required: ['sceneIndex'],
      },
    },
  },
  required: ['summary', 'patches'],
};

interface WordTimeEntry {
  word: string;
  startMs: number;
  endMs: number;
}

function analyzeWavEnvelope(wavBuffer: Buffer): {
  totalDurationMs: number;
  firstSpeechMs: number;
  lastSpeechMs: number;
} {
  if (wavBuffer.byteLength <= 44 || wavBuffer.toString('ascii', 0, 4) !== 'RIFF') {
    return { totalDurationMs: 28000, firstSpeechMs: 80, lastSpeechMs: 27400 };
  }
  const sampleRate = wavBuffer.readUInt32LE(24) || 24000;
  const channels = wavBuffer.readUInt16LE(22) || 1;
  const bitsPerSample = wavBuffer.readUInt16LE(34) || 16;
  const bytesPerSample = Math.max(2, (bitsPerSample / 8) * channels);

  let dataOffset = 44;
  let dataByteLen = wavBuffer.byteLength - 44;
  for (let pos = 12; pos + 8 <= Math.min(wavBuffer.byteLength, 256); ) {
    const chunkId = wavBuffer.toString('ascii', pos, pos + 4);
    const chunkSize = wavBuffer.readUInt32LE(pos + 4);
    if (chunkId === 'data') {
      dataOffset = pos + 8;
      dataByteLen = Math.min(chunkSize, wavBuffer.byteLength - dataOffset);
      break;
    }
    pos += 8 + chunkSize + (chunkSize % 2);
  }

  const totalSamples = Math.floor(dataByteLen / bytesPerSample);
  const totalDurationMs = Math.max(500, Math.round((totalSamples / sampleRate) * 1000));

  const windowMs = 20;
  const samplesPerWindow = Math.max(1, Math.floor((sampleRate * windowMs) / 1000));
  const rmsWindows: number[] = [];

  for (let s = 0; s < totalSamples; s += samplesPerWindow) {
    const endS = Math.min(totalSamples, s + samplesPerWindow);
    let sumSq = 0;
    for (let i = s; i < endS; i++) {
      const bytePos = dataOffset + i * bytesPerSample;
      if (bytePos + 1 >= wavBuffer.byteLength) break;
      const sample = wavBuffer.readInt16LE(bytePos) / 32768;
      sumSq += sample * sample;
    }
    rmsWindows.push(Math.sqrt(sumSq / Math.max(1, endS - s)));
  }

  const peakRms = rmsWindows.reduce((m, v) => Math.max(m, v), 0.01);
  const speechThreshold = Math.max(0.008, peakRms * 0.08);

  let firstIdx = 0;
  while (firstIdx < rmsWindows.length && rmsWindows[firstIdx] < speechThreshold) {
    firstIdx++;
  }
  let lastIdx = rmsWindows.length - 1;
  while (lastIdx > firstIdx && rmsWindows[lastIdx] < speechThreshold) {
    lastIdx--;
  }

  return {
    totalDurationMs,
    firstSpeechMs: Math.max(20, firstIdx * windowMs),
    lastSpeechMs: Math.min(
      totalDurationMs - 20,
      Math.max((firstIdx + 1) * windowMs, (lastIdx + 1) * windowMs)
    ),
  };
}

function normalizeToken(word: string): string {
  return word.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function alignSceneWordTimestamps(
  scenes: Array<{ id: string; narrationLine: string; plannedDurationSec?: number }>,
  transcribedText: string,
  wavStats: { totalDurationMs: number; firstSpeechMs: number; lastSpeechMs: number },
  targetDurationSec: number,
  minSceneSec = 1.4
): Array<{
  sceneId: string;
  startTimeSec: number;
  durationSec: number;
  jCutLeadMs: number;
  wordTimings: WordTimeEntry[];
}> {
  let rawParsedWords: WordTimeEntry[] = [];
  if (transcribedText) {
    const jsonMatch = transcribedText.match(/\[[\s\S]*\]/);
    if (jsonMatch) {
      try {
        const arr = JSON.parse(jsonMatch[0]);
        if (Array.isArray(arr)) {
          rawParsedWords = arr
            .map((item: Record<string, unknown>) => {
              const word = String(item?.word ?? item?.text ?? '').trim();
              const startRaw = Number(
                item?.startMs ?? item?.start_ms ?? Number(item?.start ?? NaN) * 1000
              );
              const endRaw = Number(
                item?.endMs ?? item?.end_ms ?? Number(item?.end ?? NaN) * 1000
              );
              if (!word || !Number.isFinite(startRaw)) return null;
              return {
                word,
                startMs: Math.max(0, Math.round(startRaw)),
                endMs:
                  Number.isFinite(endRaw) && endRaw > startRaw
                    ? Math.round(endRaw)
                    : Math.round(startRaw + 240),
              };
            })
            .filter((x): x is WordTimeEntry => Boolean(x));
        }
      } catch {
        rawParsedWords = [];
      }
    }
  }

  const lastParsedMs = rawParsedWords.length
    ? rawParsedWords[rawParsedWords.length - 1].endMs
    : 0;
  const hasUsableModelTimestamps =
    rawParsedWords.length >= 8 &&
    lastParsedMs > wavStats.totalDurationMs * 0.45 &&
    lastParsedMs <= wavStats.totalDurationMs * 1.35;

  const sceneWordTokens = scenes.map((s) =>
    s.narrationLine
      .split(/\s+/)
      .map((w) => w.trim())
      .filter(Boolean)
  );

  const totalExpectedWords = sceneWordTokens.reduce((acc, list) => acc + list.length, 0);
  if (totalExpectedWords === 0) {
    const evenDur = Number((targetDurationSec / Math.max(1, scenes.length)).toFixed(3));
    return scenes.map((s, idx) => ({
      sceneId: s.id,
      startTimeSec: Number((idx * evenDur).toFixed(3)),
      durationSec: evenDur,
      jCutLeadMs: idx === 0 ? 0 : 180,
      wordTimings: [],
    }));
  }

  const flatItems: Array<{
    sceneIdx: number;
    wordIdx: number;
    word: string;
    weight: number;
    pauseAfterWeight: number;
  }> = [];

  sceneWordTokens.forEach((words, sIdx) => {
    words.forEach((word, wIdx) => {
      const charWeight = Math.max(0.68, Math.min(1.75, word.length / 5.0));
      const isLastInScene = wIdx === words.length - 1;
      const punctPause = isLastInScene
        ? sIdx < scenes.length - 1
          ? 0.92
          : 0.4
        : /[.!?]$/.test(word)
          ? 0.42
          : /[,;:]$/.test(word)
            ? 0.22
            : 0.04;
      flatItems.push({
        sceneIdx: sIdx,
        wordIdx: wIdx,
        word,
        weight: charWeight,
        pauseAfterWeight: punctPause,
      });
    });
  });

  const totalAcousticWeight =
    flatItems.reduce((acc, it) => acc + it.weight + it.pauseAfterWeight, 0) || 1;
  const activeSpeechSpanMs = Math.max(1200, wavStats.lastSpeechMs - wavStats.firstSpeechMs);

  let cursorMs = wavStats.firstSpeechMs;
  let parsedCursor = 0;
  const timedWordsByScene: WordTimeEntry[][] = scenes.map(() => []);

  flatItems.forEach((item) => {
    const acousticWordMs = (item.weight / totalAcousticWeight) * activeSpeechSpanMs;
    const acousticPauseMs = (item.pauseAfterWeight / totalAcousticWeight) * activeSpeechSpanMs;

    let startMs = Math.round(cursorMs);
    let endMs = Math.round(cursorMs + Math.max(85, acousticWordMs));

    if (hasUsableModelTimestamps && parsedCursor < rawParsedWords.length) {
      const targetNorm = normalizeToken(item.word);
      for (
        let look = parsedCursor;
        look < Math.min(rawParsedWords.length, parsedCursor + 4);
        look++
      ) {
        const cand = rawParsedWords[look];
        if (
          normalizeToken(cand.word) === targetNorm &&
          Math.abs(cand.startMs - startMs) < 2200
        ) {
          startMs = Math.max(startMs - 450, Math.min(wavStats.totalDurationMs - 80, cand.startMs));
          endMs = Math.max(startMs + 85, Math.min(wavStats.totalDurationMs - 20, cand.endMs));
          parsedCursor = look + 1;
          break;
        }
      }
    }

    cursorMs = Math.max(endMs + acousticPauseMs, cursorMs + acousticWordMs + acousticPauseMs);
    timedWordsByScene[item.sceneIdx].push({
      word: item.word,
      startMs,
      endMs,
    });
  });

  let prevEnd = 0;
  for (const list of timedWordsByScene) {
    for (const w of list) {
      if (w.startMs < prevEnd) {
        const dur = Math.max(80, w.endMs - w.startMs);
        w.startMs = prevEnd;
        w.endMs = w.startMs + dur;
      }
      prevEnd = w.endMs + 10;
    }
  }

  // Permanent anti-cutoff guarantee:
  // Every scene gets Math.max(plannedDuration, actualVoiceDuration + 0.35),
  // and the closing CTA scene receives a clean +1.2s tail pad so voiceover NEVER cuts off mid-word!
  const cutTimesSec: number[] = [0];
  for (let i = 0; i < scenes.length; i++) {
    const isLast = i === scenes.length - 1;
    const words = timedWordsByScene[i];
    const startSec = cutTimesSec[i];
    const plannedDur = Math.max(minSceneSec, scenes[i].plannedDurationSec || minSceneSec);
    const voiceEndSec = words.length ? words[words.length - 1].endMs / 1000 : startSec + plannedDur;
    const voiceStartSec = words.length ? words[0].startMs / 1000 : startSec;
    const actualVoiceSpan = Math.max(0.4, voiceEndSec - Math.min(startSec, voiceStartSec));
    const tailPad = isLast ? 1.2 : 0.35;

    let endSec = Math.max(
      startSec + plannedDur,
      startSec + actualVoiceSpan + tailPad,
      voiceEndSec + tailPad
    );
    if (isLast) {
      endSec = Math.max(endSec, wavStats.totalDurationMs / 1000 + 1.2);
    }
    cutTimesSec.push(Number(endSec.toFixed(3)));
  }

  return scenes.map((scene, idx) => {
    const startTimeSec = cutTimesSec[idx];
    const durationSec = Number(Math.max(minSceneSec, cutTimesSec[idx + 1] - startTimeSec).toFixed(3));
    return {
      sceneId: scene.id,
      startTimeSec,
      durationSec,
      jCutLeadMs: idx === 0 ? 0 : 120,
      wordTimings: timedWordsByScene[idx],
    };
  });
}

function extractWavPcmPayload(wavBuffer: Buffer): {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  pcm: Buffer;
} {
  if (wavBuffer.byteLength <= 44 || wavBuffer.toString('ascii', 0, 4) !== 'RIFF') {
    return { sampleRate: 24000, channels: 1, bitsPerSample: 16, pcm: Buffer.alloc(0) };
  }
  const sampleRate = wavBuffer.readUInt32LE(24) || 24000;
  const channels = wavBuffer.readUInt16LE(22) || 1;
  const bitsPerSample = wavBuffer.readUInt16LE(34) || 16;
  for (let pos = 12; pos + 8 <= Math.min(wavBuffer.byteLength, 256); ) {
    const chunkId = wavBuffer.toString('ascii', pos, pos + 4);
    const chunkSize = wavBuffer.readUInt32LE(pos + 4);
    if (chunkId === 'data') {
      const start = pos + 8;
      const end = Math.min(wavBuffer.byteLength, start + chunkSize);
      return { sampleRate, channels, bitsPerSample, pcm: wavBuffer.subarray(start, end) };
    }
    pos += 8 + chunkSize + (chunkSize % 2);
  }
  return { sampleRate, channels, bitsPerSample, pcm: wavBuffer.subarray(44) };
}

function concatenatePcmWavBuffers(wavBuffers: Buffer[], gapMs = 140): Buffer {
  if (wavBuffers.length === 0) return Buffer.alloc(0);
  if (wavBuffers.length === 1) return wavBuffers[0];
  const parsed = wavBuffers.map(extractWavPcmPayload).filter((p) => p.pcm.byteLength > 0);
  if (parsed.length === 0) return wavBuffers[0];

  const { sampleRate, channels, bitsPerSample } = parsed[0];
  const bytesPerSample = Math.max(2, (bitsPerSample / 8) * channels);
  const gapBytes = Math.floor((sampleRate * gapMs) / 1000) * bytesPerSample;
  const silenceBuf = Buffer.alloc(gapBytes);

  const chunks: Buffer[] = [];
  parsed.forEach((p, idx) => {
    chunks.push(p.pcm);
    if (idx < parsed.length - 1 && gapBytes > 0) {
      chunks.push(silenceBuf);
    }
  });
  const combinedPcm = Buffer.concat(chunks);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + combinedPcm.byteLength, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * bytesPerSample, 28);
  header.writeUInt16LE(bytesPerSample, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(combinedPcm.byteLength, 40);
  return Buffer.concat([header, combinedPcm]);
}

/**
 * Optional ElevenLabs Turbo TTS with character/word alignment when ELEVENLABS_API_KEY is configured.
 */
async function synthesizeWithElevenLabs(options: {
  apiKey: string;
  voiceId: string;
  transcript: string;
}): Promise<{
  audioBase64: string;
  totalDurationMs: number;
  firstSpeechMs: number;
  lastSpeechMs: number;
  wordsJson: string;
}> {
  const safeVoiceId = /^[a-zA-Z0-9]{10,36}$/.test(options.voiceId)
    ? options.voiceId
    : 'JBFqnCBsd6RMkjVDRZzb';
  const url = `https://api.elevenlabs.io/v1/text-to-speech/${safeVoiceId}/with-timestamps?output_format=mp3_44100_128`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      'xi-api-key': options.apiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      text: options.transcript,
      model_id: 'eleven_turbo_v2_5',
      voice_settings: {
        stability: 0.42,
        similarity_boost: 0.78,
        style: 0.35,
        use_speaker_boost: true,
      },
    }),
  });

  if (!resp.ok) {
    throw new Error(`ElevenLabs HTTP ${resp.status}`);
  }

  const payload = (await resp.json()) as {
    audio_base64?: string;
    alignment?: {
      characters?: string[];
      character_start_times_seconds?: number[];
      character_end_times_seconds?: number[];
    };
  };

  if (!payload.audio_base64) {
    throw new Error('ElevenLabs returned empty audio_base64.');
  }

  const chars = payload.alignment?.characters || [];
  const starts = payload.alignment?.character_start_times_seconds || [];
  const ends = payload.alignment?.character_end_times_seconds || [];

  const words: WordTimeEntry[] = [];
  let curWord = '';
  let curStart = 0;
  let curEnd = 0;

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const st = Math.round((starts[i] ?? 0) * 1000);
    const en = Math.round((ends[i] ?? (starts[i] ?? 0) + 0.06) * 1000);
    if (/\s/.test(ch)) {
      if (curWord) {
        words.push({ word: curWord, startMs: curStart, endMs: Math.max(curStart + 60, curEnd) });
        curWord = '';
      }
    } else {
      if (!curWord) curStart = st;
      curWord += ch;
      curEnd = en;
    }
  }
  if (curWord) {
    words.push({ word: curWord, startMs: curStart, endMs: Math.max(curStart + 60, curEnd) });
  }

  const firstSpeechMs = words.length ? Math.max(20, words[0].startMs) : 50;
  const lastSpeechMs = words.length ? words[words.length - 1].endMs : 26000;
  const totalDurationMs = Math.max(1000, lastSpeechMs + 280);

  return {
    audioBase64: payload.audio_base64,
    totalDurationMs,
    firstSpeechMs,
    lastSpeechMs,
    wordsJson: JSON.stringify(words),
  };
}

/**
 * Fetches a matching HD stock MP4 clip from Pexels Videos API and proxies its bytes safely
 * so the browser can create a zero-CORS local Blob URL for WebGL/Canvas rendering.
 */
async function fetchPexelsStockBrollMp4(
  query: string,
  aspectRatio: string,
  apiKey: string
): Promise<{ buffer: Buffer; mimeType: string }> {
  const orientation =
    aspectRatio === '9:16' ? 'portrait' : aspectRatio === '1:1' ? 'square' : 'landscape';
  const searchUrl = new URL('https://api.pexels.com/videos/search');
  searchUrl.searchParams.set('query', query.slice(0, 80) || 'modern office workspace');
  searchUrl.searchParams.set('orientation', orientation);
  searchUrl.searchParams.set('per_page', '5');
  searchUrl.searchParams.set('size', 'medium');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  let searchData: {
    videos?: Array<{
      duration?: number;
      video_files?: Array<{
        link?: string;
        file_type?: string;
        width?: number;
        height?: number;
        quality?: string;
      }>;
    }>;
  };
  try {
    const res = await fetch(searchUrl.toString(), {
      headers: { Authorization: apiKey },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Pexels API returned HTTP ${res.status}`);
    }
    searchData = (await res.json()) as typeof searchData;
  } finally {
    clearTimeout(timer);
  }

  const videos = searchData.videos || [];
  let chosenLink = '';
  for (const vid of videos) {
    const files = (vid.video_files || []).filter(
      (f) =>
        f.link &&
        (f.file_type === 'video/mp4' || !f.file_type) &&
        (f.width ?? 720) <= 1920 &&
        (f.height ?? 720) <= 1920
    );
    files.sort(
      (a, b) =>
        Math.abs(Math.min(a.width || 720, a.height || 720) - 720) -
        Math.abs(Math.min(b.width || 720, b.height || 720) - 720)
    );
    if (files[0]?.link) {
      chosenLink = files[0].link;
      break;
    }
  }

  if (!chosenLink) {
    throw new Error('No matching stock B-roll video found for query.');
  }

  const safeMediaUrl = await assertPublicHttpUrl(chosenLink);
  if (!isAllowedStockVideoHost(safeMediaUrl.hostname)) {
    throw new Error('Stock video CDN hostname failed allowlist verification.');
  }

  const { buffer } = await fetchSafeBytesWithRedirects(safeMediaUrl, {
    timeoutMs: 18000,
    maxBytes: 14 * 1024 * 1024,
    accept: 'video/mp4,video/*;q=0.9,*/*;q=0.1',
    hostValidator: isAllowedStockVideoHost,
  });

  if (buffer.byteLength < 8000) {
    throw new Error('Downloaded B-roll video stream was unexpectedly empty.');
  }

  return {
    buffer,
    mimeType: 'video/mp4',
  };
}

// ============================================================================
// SERVER-SIDE FFMPEG RENDER SESSION MANAGER (ZERO MOBILE RAM EXPORT FALLBACK)
// ============================================================================
interface ServerRenderSession {
  id: string;
  dir: string;
  fps: 30 | 60;
  width: number;
  height: number;
  nextFrameIndex: number;
  totalFrames: number;
  createdAt: number;
}

const activeRenderSessions = new Map<string, ServerRenderSession>();

function resolveConfinedSessionDir(sessionId: string): string {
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

function cleanupRenderSession(sessionId: string): void {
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

function runFfmpegEncode(args: string[], timeoutMs = 180_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(RESOLVED_FFMPEG_BIN, args, {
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

const STRATEGIST_BLUEPRINT_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING },
    mixCategory: {
      type: Type.STRING,
      description: 'One of: empathy_60, awe_25, contrarian_15',
    },
    audienceDoor: {
      type: Type.STRING,
      description: 'Specific target viewer & share path (e.g. "Teachers -> Share With Proprietor")',
    },
    hookLine: { type: Type.STRING },
    emotionalAngle: { type: Type.STRING },
    visualDirection: {
      type: Type.STRING,
      description: 'One of: luxury_editorial, kinetic_collage, dark_tech_launch',
    },
    scenes: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          sceneNumber: { type: Type.INTEGER },
          beatRole: {
            type: Type.STRING,
            description: 'One of: mirror, weight, relief, identity',
          },
          durationSec: {
            type: Type.NUMBER,
            description: 'Tight beat duration between 1.5 and 3.5 seconds.',
          },
          visualTag: {
            type: Type.STRING,
            description:
              'One of: "OMNI LIVE VIDEO", "REAL PHONE UI", "EDITORIAL MOTION". Scene 1 MUST be "OMNI LIVE VIDEO". Include at least 2 "OMNI LIVE VIDEO" scenes.',
          },
          headline: {
            type: Type.STRING,
            description: '3 to 7 punchy sentence-case words for displayText. Zero dashes or underscores. Never write "dot org" visually; always write "nguru.org".',
          },
          displayText: {
            type: Type.STRING,
            description: 'Clean on-screen caption text. Always show exact domain like "nguru.org", NEVER "en-guru dot org".',
          },
          narrationLine: {
            type: Type.STRING,
            description: '6 to 13 natural warm spoken words. Clean root website on final beat.',
          },
          spokenText: {
            type: Type.STRING,
            description: 'Spoken voiceover line with natural pronunciation hints (e.g. "en-guru dot org", "En-guru O S"). Never rendered on screen.',
          },
          soundCue: {
            type: Type.STRING,
            description:
              'One of: paper_rustle, camera_shutter, notification_ping, soft_click, whoosh, bass_drop, chime',
          },
          visualNote: { type: Type.STRING },
        },
        required: [
          'sceneNumber',
          'beatRole',
          'durationSec',
          'visualTag',
          'headline',
          'narrationLine',
          'soundCue',
          'visualNote',
        ],
      },
    },
  },
  required: [
    'title',
    'mixCategory',
    'audienceDoor',
    'hookLine',
    'emotionalAngle',
    'visualDirection',
    'scenes',
  ],
};

const STRATEGIST_PITCH_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    concepts: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          mixCategory: {
            type: Type.STRING,
            description: 'One of: empathy_60, awe_25, contrarian_15',
          },
          audienceDoor: { type: Type.STRING },
          title: { type: Type.STRING },
          hookLine: { type: Type.STRING },
          emotionalAngle: { type: Type.STRING },
          visualDirection: {
            type: Type.STRING,
            description: 'One of: luxury_editorial, kinetic_collage, dark_tech_launch',
          },
          creativePrompt: { type: Type.STRING },
          blueprint: STRATEGIST_BLUEPRINT_SCHEMA,
        },
        required: [
          'mixCategory',
          'audienceDoor',
          'title',
          'hookLine',
          'emotionalAngle',
          'visualDirection',
          'creativePrompt',
          'blueprint',
        ],
      },
    },
  },
  required: ['concepts'],
};

const STRATEGIST_CHAT_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    replyText: {
      type: Type.STRING,
      description:
        'Warm, sharp 2-3 sentence Co-Director response explaining how you sharpened the hook, emotional curve, or 2026 hybrid scene plan.',
    },
    blueprint: STRATEGIST_BLUEPRINT_SCHEMA,
  },
  required: ['replyText', 'blueprint'],
};

const ALLOWED_SOUND_CUES: SfxTriggerType[] = [
  'paper_rustle',
  'camera_shutter',
  'notification_ping',
  'soft_click',
  'whoosh',
  'bass_drop',
  'chime',
  'scan_hum',
];

function sanitizeStrategistBlueprint(
  rawBp: Record<string, unknown>,
  cleanDomain: string,
  fallbackVisualDirection: VisualDirectionMode = 'luxury_editorial',
  speechOpts?: { productName?: string; spokenPronunciation?: string },
  contentMode: ContentMode = 'product_showcase',
  commentKeyword = 'GUIDE'
): StrategistBlueprint {
  const rawCat = String(rawBp?.mixCategory || 'empathy_60');
  const mixCategory: ContentMixCategory =
    rawCat === 'awe_25' || rawCat === 'contrarian_15' ? rawCat : 'empathy_60';
  const rawDir = String(rawBp?.visualDirection || fallbackVisualDirection);
  const visualDirection: VisualDirectionMode =
    rawDir === 'kinetic_collage' || rawDir === 'dark_tech_launch' || rawDir === 'luxury_editorial'
      ? rawDir
      : fallbackVisualDirection;

  const rawScenes = Array.isArray(rawBp?.scenes) ? rawBp.scenes.slice(0, 16) : [];
  const spokenDomain = spokenDomainForVoiceover(cleanDomain, cleanDomain, speechOpts);
  let omniCount = 0;

  const scenes = rawScenes.map((s: Record<string, unknown>, idx: number) => {
    const isFirst = idx === 0;
    const isLast = idx === rawScenes.length - 1;
    const rawRole = String(s?.beatRole || '');
    const beatRole: EmotionalBeatRole = isFirst
      ? 'mirror'
      : isLast
        ? 'identity'
        : rawRole === 'weight' || rawRole === 'relief' || rawRole === 'mirror' || rawRole === 'identity'
          ? rawRole
          : idx <= 1
            ? 'weight'
            : 'relief';

    const rawTag = String(s?.visualTag || '').toUpperCase().trim();
    let visualTag: HybridVisualTag =
      rawTag === 'OMNI LIVE VIDEO' || rawTag === 'REAL PHONE UI' || rawTag === 'EDITORIAL MOTION'
        ? (rawTag as HybridVisualTag)
        : isFirst
          ? 'OMNI LIVE VIDEO'
          : isLast
            ? 'EDITORIAL MOTION'
            : idx % 3 === 1
              ? 'EDITORIAL MOTION'
              : idx % 3 === 2
                ? 'REAL PHONE UI'
                : 'OMNI LIVE VIDEO';

    if (isFirst) visualTag = 'OMNI LIVE VIDEO';
    if (isLast) visualTag = 'EDITORIAL MOTION';
    if (visualTag === 'OMNI LIVE VIDEO') omniCount += 1;

    const rawDur = Number(s?.durationSec);
    const clampedDur = isLast
      ? Math.max(2.8, Math.min(4.2, Number.isFinite(rawDur) && rawDur > 0 ? rawDur : 3.4))
      : Math.max(1.5, Math.min(2.6, Number.isFinite(rawDur) && rawDur > 0 ? rawDur : 2.1));
    const durationSec = Number(clampedDur.toFixed(1));

    const headline = buildCleanDisplayText(
      sanitizeTrailerCopy(scrubCorporateSlop(String(s?.headline || '')), 8),
      cleanDomain,
      speechOpts
    );
    const displayText = buildCleanDisplayText(
      sanitizeTrailerCopy(scrubCorporateSlop(String(s?.displayText || headline)), 9),
      cleanDomain,
      speechOpts
    );

    let narrationLine = buildCleanDisplayText(
      sanitizeTrailerCopy(scrubCorporateSlop(String(s?.narrationLine || headline)), 24),
      cleanDomain,
      speechOpts
    );
    if (isLast && contentMode === 'product_showcase' && !narrationLine.toLowerCase().includes(cleanDomain.toLowerCase())) {
      narrationLine = `${narrationLine.replace(/[.!?]+$/, '')}. Visit ${cleanDomain}.`;
    }

    const rawSpoken = String(s?.spokenText || narrationLine).trim();
    let spokenText = buildSpokenTtsScript(scrubCorporateSlop(rawSpoken), cleanDomain, speechOpts);
    if (
      isLast &&
      contentMode === 'product_showcase' &&
      !spokenText.toLowerCase().includes(spokenDomain.toLowerCase())
    ) {
      spokenText = `${spokenText.replace(/[.!?]+$/, '')}. Visit ${spokenDomain}.`;
    }

    const rawCue = String(s?.soundCue || '').trim() as SfxTriggerType;
    const soundCue: SfxTriggerType = ALLOWED_SOUND_CUES.includes(rawCue)
      ? rawCue
      : isFirst
        ? 'bass_drop'
        : isLast
          ? 'chime'
          : visualTag === 'REAL PHONE UI'
            ? 'notification_ping'
            : 'whoosh';

    return {
      sceneNumber: idx + 1,
      beatRole,
      durationSec,
      visualTag,
      featureTag: typeof s?.featureTag === 'string' && s.featureTag.trim() ? s.featureTag.trim() : undefined,
      headline:
        headline ||
        (isLast
          ? contentMode === 'organic_value_story'
            ? `Comment "${commentKeyword}" below`
            : `Visit ${cleanDomain}`
          : 'Clarity every day'),
      displayText:
        displayText ||
        headline ||
        (isLast
          ? contentMode === 'organic_value_story'
            ? `Comment "${commentKeyword}" below`
            : `Visit ${cleanDomain}`
          : 'Clarity every day'),
      narrationLine,
      spokenText,
      soundCue,
      visualNote: buildCleanDisplayText(
        sanitizeTrailerCopy(scrubCorporateSlop(String(s?.visualNote || 'Dynamic hybrid visual beat')), 18),
        cleanDomain,
        speechOpts
      ),
    };
  });

  if (scenes.length >= 4 && omniCount < 2) {
    const reliefIdx = Math.max(1, scenes.length - 2);
    scenes[reliefIdx].visualTag = 'OMNI LIVE VIDEO';
  }

  return {
    title: buildCleanDisplayText(
      sanitizeTrailerCopy(scrubCorporateSlop(String(rawBp?.title || 'Fresh Hybrid Concept')), 10),
      cleanDomain,
      speechOpts
    ),
    mixCategory,
    audienceDoor: buildCleanDisplayText(
      sanitizeTrailerCopy(scrubCorporateSlop(String(rawBp?.audienceDoor || 'Core Audience')), 8),
      cleanDomain,
      speechOpts
    ),
    hookLine: buildCleanDisplayText(
      sanitizeTrailerCopy(scrubCorporateSlop(String(rawBp?.hookLine || scenes[0]?.headline || '')), 18),
      cleanDomain,
      speechOpts
    ),
    emotionalAngle: buildCleanDisplayText(
      sanitizeTrailerCopy(scrubCorporateSlop(String(rawBp?.emotionalAngle || '')), 28),
      cleanDomain,
      speechOpts
    ),
    visualDirection,
    contentMode,
    scenes: scenes.length >= 4 ? scenes : DEFAULT_NGURU_STRATEGIST_CONCEPTS[0].blueprint.scenes,
  };
}

// =============================================================================
// DIRECT GOOGLE /v1beta/interactions REST CLIENT & ASYNC OMNI JOB QUEUE
// =============================================================================
const GOOGLE_V1BETA_INTERACTIONS_URL =
  'https://generativelanguage.googleapis.com/v1beta/interactions';

function buildDynamicWorkspaceFactLock(ws: CompanyWorkspace): string {
  const features = ws.connectedFeaturesList
    .map((f, i) => `${i + 1}. [tag="${f.tag}"] ${f.title}: ${f.summary}`)
    .join('\n');
  const pains = ws.corePainPoints.map((p) => `- ${p}`).join('\n');
  const benefits = ws.realBenefits.map((b) => `- ${b}`).join('\n');
  const forbidden =
    ws.forbiddenClaims.length > 0
      ? ws.forbiddenClaims.map((c) => `"${c}"`).join(', ')
      : 'unverified or hallucinated capabilities';
  const pronRule = ws.spokenPronunciation
    ? `VOICEOVER PRONUNCIATION vs SCREEN TEXT: Visually ALWAYS spell "${ws.productName}" and "${ws.domain}" cleanly on displayText/headline. Strictly in spokenText ONLY, pronounce "${ws.productName}" using "${ws.spokenPronunciation}" and "${ws.domain}" naturally with "dot".`
    : `VOICEOVER PRONUNCIATION vs SCREEN TEXT: Visually ALWAYS spell "${ws.productName}" and "${ws.domain}" cleanly on displayText/headline. In spokenText ONLY, spell out domain dots naturally.`;

  const casting = resolveVisualCasting(ws);
  return `ACTIVE COMPANY WORKSPACE FACT LOCK (ZERO HALLUCINATIONS):
Company: ${ws.companyName} | Product: ${ws.productName} | Root Domain: ${ws.domain}
Target Audience: ${ws.audienceProfile}
MANDATORY LOCAL VISUAL CASTING & SETTING (inject into EVERY visual prompt — NEVER use generic Western/European stock actors or literal errors like radio studios for school broadcasts):
${casting}
Core Audience Pain Points:
${pains || '- Manual operational bottlenecks'}
Connected Product Pillars (ONLY reference these real workflows & tag scenes with the matching [tag]):
${features || '1. [tag="core_workflow"] Core Connected Workflow'}
Verified Real Outcomes:
${benefits || '- Faster predictable operations'}
Default Organic Comment CTA: ${ws.defaultCTAs.organicCommentCta}
Default Product CTA: ${ws.defaultCTAs.directProductCta}
STRICTLY FORBIDDEN CLAIMS (NEVER mention anywhere): ${forbidden}.
${pronRule}`;
}

interface V1BetaInteractionResponse {
  ok: boolean;
  status: number;
  data: Record<string, unknown> | null;
  errorMessage: string;
  rawBody: string;
}

function extractGoogleErrorMessage(parsed: unknown, fallbackStatus: number, rawBody: string): string {
  if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    const errObj = (obj.error && typeof obj.error === 'object'
      ? (obj.error as Record<string, unknown>)
      : null);
    if (errObj) {
      const code = errObj.code ?? fallbackStatus;
      const statusText = errObj.status ? ` ${String(errObj.status)}` : '';
      const msg = String(errObj.message || '').trim();
      if (msg) return `HTTP ${code}${statusText}: ${msg}`.slice(0, 320);
    }
    if (typeof obj.message === 'string' && obj.message.trim()) {
      return `HTTP ${fallbackStatus}: ${obj.message.trim()}`.slice(0, 320);
    }
  }
  const cleanRaw = rawBody.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  return cleanRaw
    ? `HTTP ${fallbackStatus}: ${cleanRaw.slice(0, 260)}`
    : `HTTP ${fallbackStatus}: Upstream request failed`;
}

async function createV1BetaInteraction(
  payload: Record<string, unknown>,
  timeoutMs = 90_000
): Promise<V1BetaInteractionResponse> {
  const apiKey = process.env.GEMINI_API_KEY?.trim() || '';
  if (!apiKey) {
    return {
      ok: false,
      status: 500,
      data: null,
      errorMessage: 'GEMINI_API_KEY is not configured on the server.',
      rawBody: '',
    };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(GOOGLE_V1BETA_INTERACTIONS_URL, {
      method: 'POST',
      headers: {
        'x-goog-api-key': apiKey,
        'Content-Type': 'application/json',
        'User-Agent': 'aistudio-build',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const rawBody = await response.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : null;
    } catch {
      parsed = null;
    }
    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        data: parsed,
        errorMessage: extractGoogleErrorMessage(parsed, response.status, rawBody),
        rawBody,
      };
    }
    return {
      ok: true,
      status: response.status,
      data: parsed,
      errorMessage: '',
      rawBody,
    };
  } catch (err: unknown) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      status: isAbort ? 504 : 502,
      data: null,
      errorMessage: isAbort
        ? `Request timed out after ${Math.round(timeoutMs / 1000)}s`
        : err instanceof Error
          ? err.message
          : 'Network error contacting Google Interactions API',
      rawBody: '',
    };
  } finally {
    clearTimeout(timer);
  }
}

async function getV1BetaInteraction(
  interactionId: string,
  timeoutMs = 20_000
): Promise<V1BetaInteractionResponse> {
  const apiKey = process.env.GEMINI_API_KEY?.trim() || '';
  const cleanId = interactionId.replace(/^interactions\//i, '').trim();
  const url = `${GOOGLE_V1BETA_INTERACTIONS_URL}/${encodeURIComponent(cleanId)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        'x-goog-api-key': apiKey,
        'User-Agent': 'aistudio-build',
      },
      signal: controller.signal,
    });
    const rawBody = await response.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : null;
    } catch {
      parsed = null;
    }
    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        data: parsed,
        errorMessage: extractGoogleErrorMessage(parsed, response.status, rawBody),
        rawBody,
      };
    }
    return {
      ok: true,
      status: response.status,
      data: parsed,
      errorMessage: '',
      rawBody,
    };
  } catch (err: unknown) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      status: isAbort ? 504 : 502,
      data: null,
      errorMessage: isAbort
        ? `Status poll timed out after ${Math.round(timeoutMs / 1000)}s`
        : err instanceof Error
          ? err.message
          : 'Network error polling Google Interactions API',
      rawBody: '',
    };
  } finally {
    clearTimeout(timer);
  }
}

interface ExtractedInteractionMedia {
  data?: string;
  uri?: string;
  mimeType?: string;
}

function extractMediaFromInteraction(
  data: Record<string, unknown> | null,
  kind: 'audio' | 'video' | 'image'
): ExtractedInteractionMedia | null {
  if (!data) return null;

  const readCandidate = (obj: Record<string, unknown> | undefined | null): ExtractedInteractionMedia | null => {
    if (!obj || typeof obj !== 'object') return null;
    const bType = String(obj.type || '').toLowerCase();
    const bMime = String(obj.mime_type || obj.mimeType || '').toLowerCase();
    const dataStr =
      typeof obj.data === 'string' && obj.data.length > 16
        ? obj.data
        : typeof (obj.inlineData as Record<string, unknown> | undefined)?.data === 'string'
          ? String((obj.inlineData as Record<string, unknown>).data)
          : undefined;
    const uriStr =
      typeof obj.uri === 'string' && obj.uri.trim()
        ? obj.uri.trim()
        : typeof obj.file_uri === 'string' && obj.file_uri.trim()
          ? obj.file_uri.trim()
          : typeof obj.fileUri === 'string' && obj.fileUri.trim()
            ? obj.fileUri.trim()
            : typeof obj.video_uri === 'string' && obj.video_uri.trim()
              ? obj.video_uri.trim()
              : undefined;
    if (!dataStr && !uriStr) return null;
    const matches =
      !bType && !bMime
        ? true
        : bType === kind || bType.includes(kind) || bMime.startsWith(`${kind}/`);
    if (!matches) return null;
    return {
      data: dataStr,
      uri: uriStr,
      mimeType:
        typeof obj.mime_type === 'string'
          ? obj.mime_type
          : typeof obj.mimeType === 'string'
            ? obj.mimeType
            : undefined,
    };
  };

  // 1. Direct convenience fields (output_audio, output_video, output_image)
  const directKey =
    kind === 'audio' ? 'output_audio' : kind === 'video' ? 'output_video' : 'output_image';
  const directHit = readCandidate(data[directKey] as Record<string, unknown> | undefined);
  if (directHit) return directHit;

  // 2. Top-level outputs[] array
  if (Array.isArray(data.outputs)) {
    for (const out of data.outputs) {
      const hit = readCandidate(out as Record<string, unknown>);
      if (hit) return hit;
    }
  }

  // 3. steps[].content[] and nested model_output / parts[]
  if (Array.isArray(data.steps)) {
    for (const step of data.steps) {
      if (!step || typeof step !== 'object') continue;
      const stepObj = step as Record<string, unknown>;
      const contentArrays = [
        Array.isArray(stepObj.content) ? stepObj.content : [],
        Array.isArray(stepObj.outputs) ? stepObj.outputs : [],
        Array.isArray(stepObj.parts) ? stepObj.parts : [],
      ];
      for (const arr of contentArrays) {
        for (const item of arr) {
          const hit = readCandidate(item as Record<string, unknown>);
          if (hit) return hit;
        }
      }
      const nestedDirect = readCandidate(stepObj[directKey] as Record<string, unknown> | undefined);
      if (nestedDirect) return nestedDirect;
    }
  }

  return null;
}

async function downloadGoogleMediaUri(
  rawUri: string,
  defaultMime: string
): Promise<{ buffer: Buffer; mimeType: string }> {
  const apiKey = process.env.GEMINI_API_KEY?.trim() || '';
  let resolvedUrl = rawUri.trim();
  if (/^files\//i.test(resolvedUrl)) {
    resolvedUrl = `https://generativelanguage.googleapis.com/v1beta/${resolvedUrl}`;
  }

  // If this is a Google File API metadata URL, wait until state === ACTIVE before downloading bytes
  const isGoogleFileApi =
    /^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/files\/[^/?#]+$/i.test(resolvedUrl);
  if (isGoogleFileApi) {
    for (let attempt = 0; attempt < 15; attempt++) {
      const metaRes = await fetch(resolvedUrl, {
        headers: { 'x-goog-api-key': apiKey, 'User-Agent': 'aistudio-build' },
      });
      if (metaRes.ok) {
        try {
          const meta = (await metaRes.json()) as Record<string, unknown>;
          const fileState = String(meta.state || '').toUpperCase();
          if (!fileState || fileState === 'ACTIVE') break;
          if (fileState === 'FAILED') {
            throw new Error('Google File API asset processing failed.');
          }
        } catch {
          break;
        }
      } else {
        break;
      }
      await sleepMs(2000);
    }
    resolvedUrl = `${resolvedUrl}:download?alt=media`;
  } else if (
    /^https:\/\/generativelanguage\.googleapis\.com\//i.test(resolvedUrl) &&
    !resolvedUrl.includes('alt=media')
  ) {
    resolvedUrl += resolvedUrl.includes('?') ? '&alt=media' : '?alt=media';
  }

  const dlRes = await fetch(resolvedUrl, {
    headers: {
      'x-goog-api-key': apiKey,
      'User-Agent': 'aistudio-build',
    },
  });
  if (!dlRes.ok) {
    const errText = await dlRes.text().catch(() => '');
    throw new Error(
      `Failed to download Google media URI (HTTP ${dlRes.status}): ${errText.slice(0, 180)}`
    );
  }
  const ab = await dlRes.arrayBuffer();
  const mimeType = dlRes.headers.get('content-type')?.split(';')[0]?.trim() || defaultMime;
  return { buffer: Buffer.from(ab), mimeType };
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
    updateJob({
      status: 'running',
      progressText: 'Submitting Omni 1.2 Flash render job...',
    });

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
        error: createRes.errorMessage || `Omni 1.2 Flash rejected request (HTTP ${createRes.status}).`,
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

    // Poll GET /v1beta/interactions/{id} every 4 seconds until completed or failed
    if (interactionId && statusStr !== 'completed' && !extractMediaFromInteraction(currentData, 'video')) {
      for (let poll = 0; poll < 65; poll++) {
        await sleepMs(4000);
        const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
        updateJob({
          progressText: `Rendering Omni video (${elapsedSec}s)...`,
        });

        const pollRes = await getV1BetaInteraction(interactionId, 20_000);
        if (!pollRes.ok) {
          if (pollRes.status >= 500 || pollRes.status === 429) {
            continue;
          }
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

    const videoUrl = saveMediaAsset(videoBuf, mimeType, 'mp4');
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

async function startServer() {
  const ffmpegProbe = await probeRealFfmpegBinary();
  HAS_REAL_FFMPEG = ffmpegProbe.available;
  RESOLVED_FFMPEG_BIN = ffmpegProbe.bin;
  // Ensure initial saved Brand Kit exists on disk at startup
  readPersistedBrandKit();

  const app = express();
  app.use(express.json({ limit: '36mb' }));

  // 0. Server Capabilities Probe (reports real verified FFmpeg availability; never exposes secrets)
  app.get('/api/capabilities', (_req: Request, res: Response) => {
    res.json({
      hasPexelsKey: Boolean(process.env.PEXELS_API_KEY?.trim()),
      hasElevenLabsKey: Boolean(process.env.ELEVENLABS_API_KEY?.trim()),
      hasFfmpeg: HAS_REAL_FFMPEG,
    });
  });

  // 0A-1. Async Media Job Status Polling Endpoint (eliminates 504 Gateway Timeouts on Omni Video)
  app.get('/api/jobs/:jobId', (req: Request, res: Response) => {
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

  // 0A-2. Live Google /v1beta/interactions Model Readiness Probe ("Test APIs" Top-Bar Action)
  app.post('/api/test-live-models', async (_req: Request, res: Response) => {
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
            message: 'GEMINI_API_KEY is not configured in server environment.',
          },
          {
            id: 'lyria-3.5',
            label: 'Lyria 3.5 Music',
            ready: false,
            httpStatus: 500,
            latencyMs: 0,
            message: 'GEMINI_API_KEY is not configured in server environment.',
          },
          {
            id: 'gemini-nano-banana-3',
            label: 'Nano Banana 3 Photos',
            ready: false,
            httpStatus: 500,
            latencyMs: 0,
            message: 'GEMINI_API_KEY is not configured in server environment.',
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
          input: 'Sunlit African primary school courtyard in warm morning daylight, calm camera drift, no text',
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
            input: 'Subtle warm modern instrumental underscore, soft piano and clean rhythm, no vocals, 15 seconds',
          },
          18_000
        ),
        createV1BetaInteraction(
          {
            model: 'lyria-3-clip-preview',
            input: 'Subtle warm modern instrumental underscore, soft piano and clean rhythm, no vocals, 15 seconds',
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
    res.json({
      checkedAt: new Date().toISOString(),
      hasApiKey: true,
      models,
    });
  });

  // 0B. Lightweight Binary Media Streaming Endpoint (supports HTTP 206 Range requests for <video>/<audio>)
  app.get('/api/media/:id', (req: Request, res: Response) => {
    const id = String(req.params.id || '').trim();
    if (!UUID_V4_RE.test(id)) {
      res.status(400).json({ error: 'Invalid media identifier.' });
      return;
    }
    const entry = mediaAssetRegistry.get(id);
    if (!entry || !entry.filePath.startsWith(MEDIA_STORE_DIR + path.sep) || !fs.existsSync(entry.filePath)) {
      res.status(404).json({ error: 'Media asset expired or not found.' });
      return;
    }

    const totalSize = entry.size;
    const rangeHeader = req.headers.range;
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

  // 0C. Permanent Saved Brand Kit & Lightweight Binary Asset Storage
  app.post('/api/brand-kit/assets', (req: Request, res: Response) => {
    try {
      const dataUrl = String(req.body?.dataUrl || '').trim();
      const rawKind = String(req.body?.kind || 'shot');
      const kind: 'logo' | 'logo-clean' | 'shot' =
        rawKind === 'logo' || rawKind === 'logo-clean' ? rawKind : 'shot';
      const assetUrl = saveBrandAssetFromDataUrl(dataUrl, kind);
      if (!assetUrl) {
        res.status(400).json({ error: 'Invalid or oversized image upload (max 8 MB PNG/JPG/WebP).' });
        return;
      }
      res.json({ ok: true, assetUrl });
    } catch (err: unknown) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Could not store brand asset.',
      });
    }
  });

  app.get('/api/brand-kit/assets/:assetId', (req: Request, res: Response) => {
    const assetId = String(req.params.assetId || '').trim();
    if (!BRAND_ASSET_FILE_RE.test(assetId)) {
      res.status(400).json({ error: 'Invalid brand asset ID.' });
      return;
    }
    const filePath = path.resolve(BRAND_ASSETS_DIR, assetId);
    if (!filePath.startsWith(BRAND_ASSETS_DIR + path.sep) || !fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Brand asset not found.' });
      return;
    }
    const ext = path.extname(assetId).replace('.', '').toLowerCase();
    res.setHeader('Content-Type', BRAND_ASSET_MIME_MAP[ext] || 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    fs.createReadStream(filePath).pipe(res);
  });

  // 0C-1. Multi-Company Workspaces Database CRUD (data/workspaces.json)
  app.get('/api/workspaces', (_req: Request, res: Response) => {
    try {
      const store = readPersistedWorkspaces();
      res.json({ ok: true, ...store });
    } catch (err: unknown) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load company workspaces.',
      });
    }
  });

  app.post('/api/workspaces', (req: Request, res: Response) => {
    try {
      const store = readPersistedWorkspaces();
      const incoming = (req.body?.workspace || req.body || {}) as Partial<CompanyWorkspace>;
      const newId =
        String(incoming.id || `ws-${Date.now()}`)
          .trim()
          .replace(/[^a-zA-Z0-9_-]/g, '') || `ws-${Date.now()}`;
      const existingIdx = store.workspaces.findIndex((w) => w.id === newId);
      const created = normalizeWorkspaceRecord(
        {
          ...incoming,
          id: existingIdx >= 0 ? `ws-${Date.now()}` : newId,
          updatedAt: new Date().toISOString(),
        },
        {
          ...NGURU_WORKSPACE_PRESET,
          companyName: incoming.companyName || 'New Company',
          productName: incoming.productName || 'New Product',
          spokenPronunciation: incoming.spokenPronunciation || '',
          domain: incoming.domain || 'example.com',
          url: incoming.url || 'https://example.com',
          logoUrl: '',
          cleanedLogoDataUrl: undefined,
          taggedUIScreenshots: [],
        }
      );
      store.workspaces.push(created);
      if (req.body?.activate !== false) {
        store.activeWorkspaceId = created.id;
      }
      const saved = writePersistedWorkspaces(store);
      res.status(201).json({ ok: true, workspace: created, ...saved });
    } catch (err: unknown) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to create company workspace.',
      });
    }
  });

  app.put('/api/workspaces/:id', (req: Request, res: Response) => {
    try {
      const targetId = String(req.params.id || '').trim();
      const store = readPersistedWorkspaces();
      const idx = store.workspaces.findIndex((w) => w.id === targetId);
      if (idx < 0) {
        res.status(404).json({ error: 'Workspace not found.' });
        return;
      }
      const incoming = (req.body?.workspace || req.body || {}) as Partial<CompanyWorkspace>;
      const updated = normalizeWorkspaceRecord(
        { ...store.workspaces[idx], ...incoming, id: targetId, updatedAt: new Date().toISOString() },
        store.workspaces[idx]
      );
      store.workspaces[idx] = updated;
      if (req.body?.activate === true) {
        store.activeWorkspaceId = targetId;
      }
      const saved = writePersistedWorkspaces(store);
      if (saved.activeWorkspaceId === targetId) {
        try {
          writePersistedBrandKit(workspaceToBrandProfile(updated), targetId);
        } catch {
          // Non-fatal mirror
        }
      }
      res.json({ ok: true, workspace: updated, ...saved });
    } catch (err: unknown) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to update company workspace.',
      });
    }
  });

  app.post('/api/workspaces/:id/duplicate', (req: Request, res: Response) => {
    try {
      const sourceId = String(req.params.id || '').trim();
      const store = readPersistedWorkspaces();
      const source = store.workspaces.find((w) => w.id === sourceId);
      if (!source) {
        res.status(404).json({ error: 'Source workspace not found.' });
        return;
      }
      const copy: CompanyWorkspace = {
        ...source,
        id: `ws-${Date.now()}`,
        companyName: `${source.companyName} Copy`,
        productName: `${source.productName} Copy`,
        updatedAt: new Date().toISOString(),
      };
      store.workspaces.push(copy);
      store.activeWorkspaceId = copy.id;
      const saved = writePersistedWorkspaces(store);
      res.status(201).json({ ok: true, workspace: copy, ...saved });
    } catch (err: unknown) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to duplicate workspace.',
      });
    }
  });

  app.delete('/api/workspaces/:id', (req: Request, res: Response) => {
    try {
      const targetId = String(req.params.id || '').trim();
      const store = readPersistedWorkspaces();
      if (store.workspaces.length <= 1) {
        res.status(400).json({ error: 'At least one company workspace must remain active.' });
        return;
      }
      const nextList = store.workspaces.filter((w) => w.id !== targetId);
      if (nextList.length === store.workspaces.length) {
        res.status(404).json({ error: 'Workspace not found.' });
        return;
      }
      store.workspaces = nextList;
      if (store.activeWorkspaceId === targetId) {
        store.activeWorkspaceId = nextList[0].id;
      }
      const saved = writePersistedWorkspaces(store);
      res.json({ ok: true, ...saved });
    } catch (err: unknown) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to delete workspace.',
      });
    }
  });

  app.get('/api/brand-kit', (_req: Request, res: Response) => {
    try {
      const brandKit = readPersistedBrandKit();
      res.json({ ok: true, brandKit });
    } catch {
      res.json({ ok: true, brandKit: normalizeSavedBrandKit(INITIAL_BRAND) });
    }
  });

  app.put('/api/brand-kit', (req: Request, res: Response) => {
    try {
      const incoming = (req.body?.brandKit || req.body || {}) as Partial<BrandProfile>;
      const workspaceId = typeof req.body?.workspaceId === 'string' ? req.body.workspaceId : undefined;
      const saved = writePersistedBrandKit(incoming, workspaceId);
      res.json({ ok: true, brandKit: saved, savedAt: new Date().toISOString() });
    } catch (err: unknown) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Could not persist Brand Kit.',
      });
    }
  });

  // 0D. In-House AI Creative Strategist — Pitch 4 Fresh Non-Repetitive Concepts tailored to Active Workspace + Mode + Hook Framework
  app.post('/api/strategist-pitch', async (req: Request, res: Response) => {
    try {
      const workspace = resolveActiveWorkspaceFromRequest(req.body);
      const productName = workspace.productName;
      const cleanDomain = cleanPublicDomain(workspace.domain || workspace.url, 'example.com');
      const speechOpts = {
        productName: workspace.productName,
        spokenPronunciation: workspace.spokenPronunciation,
      };
      const brief = buildWorkspaceDeepContext(workspace).slice(0, 3800);
      const contentMode: ContentMode =
        req.body?.contentMode === 'organic_value_story' ? 'organic_value_story' : 'product_showcase';
      const narrativeScope: NarrativeScope =
        req.body?.narrativeScope === 'single_pain_deep_dive'
          ? 'single_pain_deep_dive'
          : 'full_connected_system';
      const hookFramework: ViralHookFramework =
        req.body?.hookFramework && req.body.hookFramework in VIRAL_HOOK_FRAMEWORKS
          ? (req.body.hookFramework as ViralHookFramework)
          : 'behind_the_scenes';
      const commentKeyword =
        String(req.body?.organicCommentKeyword || workspace.defaultCTAs.commentKeyword || 'GUIDE')
          .trim()
          .toUpperCase() || 'GUIDE';
      const rawDur = Number(req.body?.targetDurationSec);
      const targetDurationSec: TargetDurationSec = ([30, 45, 60, 90, 120] as const).includes(
        rawDur as TargetDurationSec
      )
        ? (rawDur as TargetDurationSec)
        : 30;
      const previousTitles = Array.isArray(req.body?.previousTitles)
        ? req.body.previousTitles.map((t: unknown) => String(t)).slice(0, 8)
        : [];

      if (!process.env.GEMINI_API_KEY) {
        res.json({ concepts: DEFAULT_NGURU_STRATEGIST_CONCEPTS, modelUsed: 'seeded_fallback' });
        return;
      }

      const modeSpec = CONTENT_MODE_CONFIG[contentMode];
      const scopeSpec = NARRATIVE_SCOPE_CONFIG[narrativeScope];
      const hookSpec = VIRAL_HOOK_FRAMEWORKS[hookFramework];

      const taskInstruction = `TASK: Act as the In-House AI Creative Strategist for "${workspace.companyName}" / "${productName}" (root domain: "${cleanDomain}").
Pitch 4 completely fresh, non-repetitive short-form video concepts tailored strictly to this workspace.
${previousTitles.length ? `Avoid repeating these previous concept titles: ${previousTitles.join(' | ')}` : ''}

${buildDynamicWorkspaceFactLock(workspace)}

ACTIVE CONTENT MODE: ${modeSpec.label}
${
  contentMode === 'organic_value_story'
    ? `- CRITICAL ORGANIC VALUE RULE: 80–85% of the video MUST be pure audience empathy, relatable struggles, and immediately actionable practical tactics viewers can apply today (NEVER sound like an ad). Only introduce ${productName} softly in the final 15%, and close with an algorithm-friendly engagement CTA: Comment "${commentKeyword}" below or Save & Follow for part 2.`
    : `- PRODUCT SHOWCASE RULE: Direct high-trust explainer walking cleanly from core pain point -> connected product pillars -> measurable outcomes -> clear CTA ("${workspace.defaultCTAs.directProductCta}").`
}

ACTIVE NARRATIVE SCOPE: ${scopeSpec.label} — ${scopeSpec.description}
ACTIVE VIRAL HOOK FRAMEWORK: ${hookSpec.label} — ${hookSpec.pattern} (Formula: ${hookSpec.exampleFormula})
TARGET RUNTIME: ${targetDurationSec}s (use cinematic curiosity-driven 3-act movie pacing with open loops like "Wait until you see what happens in exam week...", rapid 1.5s–2.5s visual pattern-interrupt micro-cuts, ZERO repeated beats, ZERO meaningless percentage bars, and strict local audience casting!).`;

      const { text, modelUsed } = await generateStructuredFlashLite({
        taskInstruction,
        contents: `Workspace: ${workspace.companyName} / ${productName} (${cleanDomain})\nBrief:\n${brief}`,
        responseSchema: STRATEGIST_PITCH_SCHEMA,
      });

      const parsed = JSON.parse(text || '{"concepts":[]}');
      const rawConcepts = Array.isArray(parsed.concepts) ? parsed.concepts.slice(0, 4) : [];
      if (rawConcepts.length < 3) {
        res.json({ concepts: DEFAULT_NGURU_STRATEGIST_CONCEPTS, modelUsed: 'seeded_fallback' });
        return;
      }

      const badgeMap: Record<ContentMixCategory, string> = {
        empathy_60: contentMode === 'organic_value_story' ? 'Organic Value · Empathy' : 'Problem & Proof',
        awe_25: contentMode === 'organic_value_story' ? 'Organic Playbook · Tactic' : 'Connected System',
        contrarian_15: 'Sharp Contrarian Take',
      };

      const concepts: StrategistConceptCard[] = rawConcepts.map(
        (c: Record<string, unknown>, idx: number) => {
          const bp = sanitizeStrategistBlueprint(
            (c.blueprint || c) as Record<string, unknown>,
            cleanDomain,
            idx === 1 ? 'kinetic_collage' : idx === 3 ? 'dark_tech_launch' : 'luxury_editorial',
            speechOpts,
            contentMode,
            commentKeyword
          );
          bp.narrativeScope = narrativeScope;
          bp.hookFramework = hookFramework;
          bp.targetDurationSec = targetDurationSec;
          return {
            id: `pitch-${Date.now()}-${idx}`,
            mixCategory: bp.mixCategory,
            mixBadge: `${badgeMap[bp.mixCategory]} · ${hookSpec.shortLabel}`,
            audienceDoor:
              buildCleanDisplayText(
                sanitizeTrailerCopy(String(c.audienceDoor || bp.audienceDoor), 8),
                cleanDomain,
                speechOpts
              ) || bp.audienceDoor,
            title:
              buildCleanDisplayText(
                sanitizeTrailerCopy(String(c.title || bp.title), 10),
                cleanDomain,
                speechOpts
              ) || bp.title,
            hookLine:
              buildCleanDisplayText(
                sanitizeTrailerCopy(String(c.hookLine || bp.hookLine), 18),
                cleanDomain,
                speechOpts
              ) || bp.hookLine,
            emotionalAngle:
              buildCleanDisplayText(
                sanitizeTrailerCopy(String(c.emotionalAngle || bp.emotionalAngle), 28),
                cleanDomain,
                speechOpts
              ) || bp.emotionalAngle,
            visualDirection: bp.visualDirection,
            contentMode,
            hookFramework,
            creativePrompt: buildCleanDisplayText(
              scrubCorporateSlop(String(c.creativePrompt || bp.emotionalAngle).slice(0, 900)),
              cleanDomain,
              speechOpts
            ),
            blueprint: bp,
          };
        }
      );

      res.json({ concepts, modelUsed });
    } catch (err: unknown) {
      const msg = formatGeminiApiError(err, 'Creative Strategist pitch failed.');
      res.status(isQuotaOrRateLimitError(err) ? 429 : 500).json({ error: msg });
    }
  });

  // 0E. Interactive Co-Director Chat — Refine Hook, Mode, Scope, & Micro-Cut Blueprint Before Producing
  app.post('/api/strategist-chat', async (req: Request, res: Response) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({ error: 'GEMINI_API_KEY is not configured.' });
        return;
      }

      const workspace = resolveActiveWorkspaceFromRequest(req.body);
      const productName = workspace.productName;
      const cleanDomain = cleanPublicDomain(workspace.domain || workspace.url, 'example.com');
      const speechOpts = {
        productName: workspace.productName,
        spokenPronunciation: workspace.spokenPronunciation,
      };
      const brief = buildWorkspaceDeepContext(workspace).slice(0, 3200);
      const userMessage = String(req.body?.userMessage || '').trim().slice(0, 1200);
      const currentBlueprint = req.body?.currentBlueprint || null;
      const history = Array.isArray(req.body?.history) ? req.body.history.slice(-6) : [];
      const fallbackDir: VisualDirectionMode =
        req.body?.visualDirection === 'kinetic_collage' || req.body?.visualDirection === 'dark_tech_launch'
          ? req.body.visualDirection
          : 'luxury_editorial';
      const contentMode: ContentMode =
        req.body?.contentMode === 'organic_value_story' ? 'organic_value_story' : 'product_showcase';
      const narrativeScope: NarrativeScope =
        req.body?.narrativeScope === 'single_pain_deep_dive'
          ? 'single_pain_deep_dive'
          : 'full_connected_system';
      const hookFramework: ViralHookFramework =
        req.body?.hookFramework && req.body.hookFramework in VIRAL_HOOK_FRAMEWORKS
          ? (req.body.hookFramework as ViralHookFramework)
          : 'behind_the_scenes';
      const commentKeyword =
        String(req.body?.organicCommentKeyword || workspace.defaultCTAs.commentKeyword || 'GUIDE')
          .trim()
          .toUpperCase() || 'GUIDE';
      const rawDur = Number(req.body?.targetDurationSec);
      const targetDurationSec: TargetDurationSec = ([30, 45, 60, 90, 120] as const).includes(
        rawDur as TargetDurationSec
      )
        ? (rawDur as TargetDurationSec)
        : 30;

      if (!userMessage) {
        res.status(400).json({ error: 'Type a thought or direction for the Strategist first.' });
        return;
      }

      const taskInstruction = `TASK: Act as an Interactive AI Creative Co-Director for "${workspace.companyName}" / "${productName}" (${cleanDomain}).
${buildDynamicWorkspaceFactLock(workspace)}
- CONTENT MODE: ${CONTENT_MODE_CONFIG[contentMode].label} (${CONTENT_MODE_CONFIG[contentMode].description})
- NARRATIVE SCOPE: ${NARRATIVE_SCOPE_CONFIG[narrativeScope].label} (${NARRATIVE_SCOPE_CONFIG[narrativeScope].description})
- VIRAL HOOK FRAMEWORK: ${VIRAL_HOOK_FRAMEWORKS[hookFramework].label} (${VIRAL_HOOK_FRAMEWORKS[hookFramework].pattern})
- TARGET DURATION: ${targetDurationSec}s with cinematic curiosity-driven pacing, open narrative loops, ZERO repeated filler beats, and rapid 1.5s–2.5s micro-cut scenes (output 6–10 crisp key storyboard beats in the preview blueprint; full production expands seamlessly to the EXACT ${targetDurationSec}s runtime in both Organic Story and Product Ad modes).
- Listen carefully to the founder's note ("${userMessage}"), reply warmly in 2–3 sentences, and output the updated blueprint where Scene 1 opens at 0.0s with OMNI LIVE VIDEO, middle beats alternate OMNI LIVE VIDEO / EDITORIAL MOTION (bold editorial poster typography, clean system flowcharts, smartphone alerts — NEVER meaningless percentage bars or clipped comparison boxes) / REAL PHONE UI (with matching featureTag), and the closing beat ends cleanly on ${
        contentMode === 'organic_value_story'
          ? workspace.defaultCTAs.organicCommentCta
          : workspace.defaultCTAs.directProductCta
      }.`;

      const contents = `Workspace: ${workspace.companyName} / ${productName} (${cleanDomain})
Brief: ${brief}
Current Blueprint: ${currentBlueprint ? JSON.stringify(currentBlueprint) : 'None yet'}
Recent Chat History: ${JSON.stringify(history)}
Founder Note: ${userMessage}`;

      const { text, modelUsed } = await generateStructuredFlashLite({
        taskInstruction,
        contents,
        responseSchema: STRATEGIST_CHAT_SCHEMA,
      });

      const parsed = JSON.parse(text || '{}');
      const blueprint = sanitizeStrategistBlueprint(
        (parsed.blueprint || {}) as Record<string, unknown>,
        cleanDomain,
        fallbackDir,
        speechOpts,
        contentMode,
        commentKeyword
      );
      blueprint.narrativeScope = narrativeScope;
      blueprint.hookFramework = hookFramework;
      blueprint.targetDurationSec = targetDurationSec;
      const replyText = buildCleanDisplayText(
        scrubCorporateSlop(
          String(
            parsed.replyText ||
              `Updated the ${CONTENT_MODE_CONFIG[contentMode].shortLabel} blueprint (${targetDurationSec}s · ${VIRAL_HOOK_FRAMEWORKS[hookFramework].shortLabel}).`
          )
        ),
        cleanDomain,
        speechOpts
      );

      res.json({ replyText, blueprint, modelUsed });
    } catch (err: unknown) {
      const msg = formatGeminiApiError(err, 'Co-Director chat failed.');
      res.status(isQuotaOrRateLimitError(err) ? 429 : 500).json({ error: msg });
    }
  });

  // 1. Smart Website Brand & Raster Logo Extractor
  app.post('/api/extract-brand', async (req: Request, res: Response) => {
    try {
      const rawUrl = String(req.body?.url || '').trim();
      if (!rawUrl) {
        res.status(400).json({ error: 'Please provide a website URL.' });
        return;
      }

      const safeUrl = await assertPublicHttpUrl(rawUrl);
      const { html, finalUrl } = await fetchSafeHtmlWithRedirects(safeUrl, 3400);
      const extracted = await parseBrandFromHtml(html, finalUrl);
      res.json({ brand: extracted });
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.name === 'AbortError'
            ? 'Website took over 3s to respond. You can customize brand details directly below.'
            : err.message
          : 'Failed to extract website brand metadata.';
      res.status(422).json({ error: message });
    }
  });

  // 2. Stage 1 & Stage 3: Company-Agnostic 30s–120s Micro-Cut Hybrid Video Director
  app.post('/api/direct-video', async (req: Request, res: Response) => {
    try {
      const {
        brand,
        format,
        targetDurationSec: rawTargetDur,
        creativePrompt,
        visualDirection: rawDirection,
        approvedBlueprint,
        contentMode: rawContentMode,
        narrativeScope: rawNarrativeScope,
        hookFramework: rawHookFramework,
        organicCommentKeyword: rawCommentKeyword,
      } = req.body || {};

      const workspace = resolveActiveWorkspaceFromRequest(req.body);
      const visualDirection: VisualDirectionMode =
        rawDirection === 'kinetic_collage' || rawDirection === 'dark_tech_launch'
          ? rawDirection
          : 'luxury_editorial';
      const contentMode: ContentMode =
        rawContentMode === 'organic_value_story' ? 'organic_value_story' : 'product_showcase';
      const narrativeScope: NarrativeScope =
        rawNarrativeScope === 'single_pain_deep_dive'
          ? 'single_pain_deep_dive'
          : 'full_connected_system';
      const hookFramework: ViralHookFramework =
        rawHookFramework && rawHookFramework in VIRAL_HOOK_FRAMEWORKS
          ? (rawHookFramework as ViralHookFramework)
          : 'behind_the_scenes';
      const commentKeyword =
        String(rawCommentKeyword || workspace.defaultCTAs.commentKeyword || 'GUIDE')
          .trim()
          .toUpperCase() || 'GUIDE';

      const productName = workspace.productName;
      const cleanDomain = cleanPublicDomain(workspace.domain || workspace.url, 'example.com');
      const speechOpts = {
        productName: workspace.productName,
        spokenPronunciation: workspace.spokenPronunciation,
      };
      const screenshotCount = Math.max(
        0,
        Math.min(8, Number(brand?.screenshotCount ?? workspace.taggedUIScreenshots.length ?? 0))
      );
      const bpm = Number(format?.bpm) === 118 ? 118 : 124;
      const aspectRatio = String(format?.aspectRatio || '9:16');
      const allowedDurations: TargetDurationSec[] = [30, 45, 60, 90, 120];
      const targetDurationSec: TargetDurationSec = allowedDurations.includes(
        Number(rawTargetDur) as TargetDurationSec
      )
        ? (Number(rawTargetDur) as TargetDurationSec)
        : 30;

      const durationPreset = resolveDurationPreset(targetDurationSec);
      const targetSceneCount = durationPreset.recommendedBeats;
      const omniClipPool = durationPreset.omniClips;
      const targetWordsMin = Math.round(targetDurationSec * 2.0);
      const targetWordsMax = Math.round(targetDurationSec * 2.55);

      if (!process.env.GEMINI_API_KEY) {
        const fallbackScenes = buildMicroCutTimelineForSettings(workspace, {
          targetDurationSec,
          contentMode,
          narrativeScope,
          hookFramework,
          visualDirection,
          organicCommentKeyword: commentKeyword,
        });
        const directed = applyVisualDirectionToScenes(
          fallbackScenes,
          visualDirection,
          workspaceToBrandProfile(workspace),
          bpm
        );
        res.json({ scenes: directed, modelUsed: 'workspace_deterministic_fallback' });
        return;
      }

      const blueprintScenes = Array.isArray(approvedBlueprint?.scenes)
        ? approvedBlueprint.scenes.slice(0, 20)
        : [];
      const directionMeta = VISUAL_DIRECTION_CONFIG[visualDirection];
      const modeSpec = CONTENT_MODE_CONFIG[contentMode];
      const scopeSpec = NARRATIVE_SCOPE_CONFIG[narrativeScope];
      const hookSpec = VIRAL_HOOK_FRAMEWORKS[hookFramework];

      const taskInstruction = `TASK: Direct a high-retention 2026 Micro-Cut Hybrid Video (${targetDurationSec}s, EXACTLY ${targetSceneCount} micro-cut scenes, 1.5s–2.5s per beat, closing beat 3.2s–3.6s) in ${aspectRatio} at ${bpm} BPM.

${buildDynamicWorkspaceFactLock(workspace)}

CRITICAL STRUCTURE RULES:
1. VISUAL DIRECTION: "${visualDirection}" (${directionMeta.label}).
2. CONTENT MODE: "${contentMode}" (${modeSpec.label}).
${
  contentMode === 'organic_value_story'
    ? `   - STRICT 80/15 ORGANIC VALUE SPLIT: The first ${Math.floor(targetSceneCount * 0.82)} beats MUST deliver pure audience empathy, relatable struggles, and immediately actionable practical tactics (NEVER sound like a commercial or pitch the product early!). Introduce "${productName}" softly ONLY in the final 15% of beats, and end on "${workspace.defaultCTAs.organicCommentCta}" (Comment "${commentKeyword}" below).`
    : `   - PRODUCT SHOWCASE MODE: Direct high-trust explainer moving crisply from core pain point -> connected product pillars (include an animated system_flowchart beat!) -> measurable outcomes -> clear CTA ("${workspace.defaultCTAs.directProductCta}").`
}
3. NARRATIVE SCOPE: "${narrativeScope}" (${scopeSpec.label}) — ${scopeSpec.description}
4. VIRAL HOOK FRAMEWORK: "${hookFramework}" (${hookSpec.label}) — ${hookSpec.pattern}
5. CINEMATIC CURIOSITY PACING & TRUE 1.5s–2.5s HYBRID PATTERN INTERRUPTS (ZERO REPETITION, ZERO BLANK FRAMES):
   - Write like a gripping short documentary/commercial with open curiosity loops ("Wait until you see what happens in exam week...", "And the third change is the one nobody expects...") and escalating tension -> clear turning point -> calm resolution.
   - EVERY SINGLE ONE of the ${targetSceneCount} scenes MUST have a unique headline and unique narration advancing the story — NEVER loop or repeat earlier headlines or filler cards!
   - Scene 1 (0.0s) MUST ALWAYS be visualTag = "OMNI LIVE VIDEO" with immediate authentic local human action.
   - Rapidly alternate across every 1.5s–2.5s beat between:
     (a) visualTag = "OMNI LIVE VIDEO" (sliced from ONE single cost-optimized ${durationPreset.omniClipDurationSec}s 3-shot multi-cut Omni clip covering Hook Tension, Real Struggle, and Calm Resolution),
     (b) visualTag = "EDITORIAL MOTION" with a populated motionGraphic object:
         * kind = "kinetic_highlight" (bold full-frame Higgsfield-style editorial poster typography — highlightBadge MUST be empty or a short story chapter tag like "ACT I" / "THE TURN", NEVER debug words like "OMNI LIVE VIDEO" or "EDITORIAL MOTION"!)
         * kind = "system_flowchart" (nodes: 3-4 connected pillar titles)
         * kind = "notification_card" (senderName, messagePreview, statusBadge for smartphone WhatsApp/SMS delivery proof)
         * STRICTLY BANNED: NEVER emit meaningless percentage bars ("live_kpi_counter") or fixed-width clipped boxes ("problem_vs_solution")!
     (c) visualTag = "REAL PHONE UI" with exact matching featureTag from the workspace pillars list.
   - EVERY scene MUST carry a valid motionGraphic and authentic local visual prompts matching the workspace's Visual Casting & Setting (NEVER radio studios for school broadcasts; NEVER generic Western stock actors).
6. WORD COUNT BUDGET & EXACT RUNTIME LOCK: Total spoken narration across all ${targetSceneCount} scenes MUST fall between ${targetWordsMin} and ${targetWordsMax} words so the film naturally fills the EXACT ${targetDurationSec}s runtime in BOTH Organic Story and Product Ad modes.
7. ZERO HARDCODED CLICHES OR FORBIDDEN CLAIMS: NEVER copy unrelated company examples, NEVER invent unverified features.`;

      const userPrompt = `Direct a ${targetDurationSec}s (${targetSceneCount} micro-cuts) ${aspectRatio} video:
Company / Product: ${workspace.companyName} / ${productName}
Root Domain: ${cleanDomain}
Content Mode: ${contentMode} | Narrative Scope: ${narrativeScope} | Hook: ${hookFramework}
Uploaded Tagged UI Screenshots: ${
        workspace.taggedUIScreenshots.length > 0
          ? workspace.taggedUIScreenshots.map((s, i) => `#${i} [tag="${s.featureTag || 'general'}"] ${s.name}`).join(', ')
          : 'None'
      }
${
  blueprintScenes.length >= 4
    ? `Approved Blueprint Seed (expand cleanly to ${targetSceneCount} crisp 1.5s-2.5s micro-cuts preserving the exact story arc):\n${JSON.stringify(approvedBlueprint)}\n`
    : ''
}Creative Direction:
${String(creativePrompt || buildWorkspaceDeepContext(workspace)).slice(0, 4200)}`;

      const { text: responseText, modelUsed } = await generateStructuredFlashLite({
        taskInstruction,
        contents: userPrompt,
        responseSchema: DIRECTOR_RESPONSE_SCHEMA,
      });

      const parsed = JSON.parse(responseText || '{"scenes":[]}');
      const rawScenes = Array.isArray(parsed.scenes) ? parsed.scenes.slice(0, 56) : [];
      // Enforce true runtime lock: if LLM returned far fewer scenes than the chosen 30s–120s preset,
      // fall back cleanly to our full non-repeating cinematic arc matching the exact target duration.
      const minRequiredScenes = Math.max(8, Math.floor(targetSceneCount * 0.72));
      if (rawScenes.length < minRequiredScenes) {
        const fallbackScenes = buildMicroCutTimelineForSettings(workspace, {
          targetDurationSec,
          contentMode,
          narrativeScope,
          hookFramework,
          visualDirection,
          organicCommentKeyword: commentKeyword,
        });
        const directed = applyVisualDirectionToScenes(
          fallbackScenes,
          visualDirection,
          workspaceToBrandProfile(workspace),
          bpm
        );
        res.json({ scenes: directed, modelUsed: `${modelUsed}_fallback` });
        return;
      }

      const allowedShaders = [
        'dark_aurora',
        'fluted_glass',
        'paper_grain',
        'god_rays',
        'swirl',
        'mesh_gradient',
        'simplex_noise',
      ];
      const allowedSceneTypes = [
        'cold_open_tension',
        'kinetic_statement',
        'shader_reveal',
        'ui_3d_showcase',
        'interactive_demo',
        'stat_roll',
        'before_after_split',
        'earned_cta',
      ];
      const allowedUiTypes = [
        'none',
        'live_ledger_counter',
        'whatsapp_alert_pop',
        'status_badge_flip',
        'ocr_handwriting_scan',
        'approval_tap_flow',
        'floating_3d_screenshot',
      ];
      const allowedWorlds = [
        'editorial_color_typography',
        'white_collage_metaphor',
        'full_bleed_broll',
        'light_mode_ui',
        'dark_3d_glass',
        'airy_light_brand_close',
      ];
      const allowedIcons = ['clock', 'receipts', 'ledger', 'alert', 'check', 'spark', 'none'];
      const allowedMotionKinds: MotionGraphicKind[] = [
        'system_flowchart',
        'live_kpi_counter',
        'problem_vs_solution',
        'kinetic_highlight',
        'notification_card',
      ];

      let beatCursor = 0;
      let secCursor = 0;
      const closingSec = 3.4;
      const bodyCount = Math.max(1, rawScenes.length - 1);
      const plannedBodySec = Math.min(2.5, Math.max(1.5, (targetDurationSec - closingSec) / bodyCount));
      const softBrandStartIdx = Math.floor(rawScenes.length * 0.82);

      const normalizedScenes: DirectorScene[] = rawScenes.map(
        (scene: Record<string, unknown>, idx: number) => {
          const isFirst = idx === 0;
          const isLast = idx === rawScenes.length - 1;
          const kt = (scene.kineticText || {}) as Record<string, unknown>;
          const uiSim = (scene.uiSimulation || { type: 'none' }) as Record<string, unknown>;
          const cam = (scene.cameraRig || {}) as Record<string, unknown>;
          const cur = (scene.cursorPath || {}) as Record<string, unknown>;
          const zt = (scene.zoomTarget || {}) as Record<string, unknown>;
          const edTheme = (scene.editorialTheme || {}) as Record<string, unknown>;
          const rawMg = (scene.motionGraphic || {}) as Record<string, unknown>;
          const sfxList = Array.isArray(scene.sfxTriggers) ? scene.sfxTriggers : [];

          const headlineRaw = sanitizeTrailerCopy(String(kt.headline || ''), 8) || (isLast ? cleanDomain : `${productName} live`);
          const cleanDisplayHeadline = buildCleanDisplayText(headlineRaw, cleanDomain, speechOpts);
          const narrationRaw = sanitizeTrailerCopy(String(scene.narrationLine || headlineRaw), 26);
          const cleanNarration = buildCleanDisplayText(narrationRaw, cleanDomain, speechOpts);
          const spokenText = buildSpokenTtsScript(cleanNarration, cleanDomain, speechOpts);

          const rawTag = String(scene.visualTag || '').toUpperCase().trim();
          const visualTag: HybridVisualTag = isFirst
            ? 'OMNI LIVE VIDEO'
            : isLast
              ? 'EDITORIAL MOTION'
              : rawTag === 'OMNI LIVE VIDEO' || rawTag === 'REAL PHONE UI' || rawTag === 'EDITORIAL MOTION'
                ? (rawTag as HybridVisualTag)
                : idx % 3 === 0
                  ? 'OMNI LIVE VIDEO'
                  : idx % 3 === 1
                    ? 'EDITORIAL MOTION'
                    : 'REAL PHONE UI';

          const wordCount = cleanNarration.split(/\s+/).filter(Boolean).length;
          const wordEstimate = wordCount / 2.6 + 0.35;
          const finalDurationSec = isLast
            ? Number(Math.max(3.2, Math.min(4.8, Math.max(closingSec, wordEstimate + 0.9))).toFixed(2))
            : Number(Math.max(1.5, Math.min(2.6, Math.max(plannedBodySec, wordEstimate))).toFixed(2));
          const finalDurationBeats = Math.max(3, Math.round((finalDurationSec * bpm) / 60));

          const featureTag =
            typeof scene.featureTag === 'string' && scene.featureTag.trim()
              ? scene.featureTag.trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_')
              : workspace.connectedFeaturesList[idx % Math.max(1, workspace.connectedFeaturesList.length)]?.tag;

          // Guarantee EVERY beat uses clean Higgsfield editorial poster typography, flowcharts, or notifications
          // (strictly banning meaningless percentage KPI bars and fixed clipped comparison boxes!)
          const mgKindRaw = String(rawMg.kind || '');
          const mgKind: MotionGraphicKind =
            mgKindRaw === 'system_flowchart' || mgKindRaw === 'notification_card'
              ? (mgKindRaw as MotionGraphicKind)
              : 'kinetic_highlight';

          const rawBadgeCandidate = String(rawMg.highlightBadge || '').trim();
          const isForbiddenDebugBadge = /^(OMNI LIVE VIDEO|EDITORIAL MOTION|REAL PHONE UI|LIVE BEAT|STUDIO MOTION)$/i.test(
            rawBadgeCandidate
          );
          const cleanBadge = isForbiddenDebugBadge
            ? ''
            : rawBadgeCandidate
              ? rawBadgeCandidate.slice(0, 32)
              : isLast
                ? contentMode === 'organic_value_story'
                  ? `COMMENT "${commentKeyword}"`
                  : cleanDomain
                : '';

          const motionGraphic: MotionGraphicSpec = {
            kind: mgKind,
            title: buildCleanDisplayText(String(rawMg.title || cleanDisplayHeadline), cleanDomain, speechOpts),
            subtitle: buildCleanDisplayText(
              String(
                rawMg.subtitle ||
                  (isLast
                    ? contentMode === 'organic_value_story'
                      ? `Free 1-Page Checklist · ${cleanDomain}`
                      : `1-Month Free Trial · ${cleanDomain}`
                    : '')
              ),
              cleanDomain,
              speechOpts
            ),
            nodes: Array.isArray(rawMg.nodes) && rawMg.nodes.length >= 2
              ? rawMg.nodes.slice(0, 4).map((n) => buildCleanDisplayText(String(n), cleanDomain, speechOpts))
              : workspace.connectedFeaturesList.slice(0, 4).map((f) => f.title),
            highlightBadge: cleanBadge,
            highlightText: buildCleanDisplayText(String(rawMg.highlightText || cleanDisplayHeadline), cleanDomain, speechOpts),
            senderName: buildCleanDisplayText(String(rawMg.senderName || uiSim.senderName || productName), cleanDomain, speechOpts),
            messagePreview: buildCleanDisplayText(
              String(rawMg.messagePreview || uiSim.messagePreview || cleanNarration.slice(0, 74)),
              cleanDomain,
              speechOpts
            ),
            statusBadge: String(rawMg.statusBadge || uiSim.badgeAfter || 'DELIVERED').slice(0, 18),
          };

          let uiType = allowedUiTypes.includes(String(uiSim.type))
            ? (String(uiSim.type) as DirectorScene['uiSimulation']['type'])
            : visualTag === 'REAL PHONE UI'
              ? 'floating_3d_screenshot'
              : 'none';
          if (uiType === 'floating_3d_screenshot' && screenshotCount === 0) {
            uiType = 'whatsapp_alert_pop';
          }

          // Cost-optimized single multi-shot Omni clip at slot 0, sliced across 3 narrative shot windows
          const clipDurSec = durationPreset.omniClipDurationSec;
          const sceneRatio = idx / Math.max(1, rawScenes.length - 1);
          const shotWindowIdx = sceneRatio < 0.3 ? 0 : sceneRatio < 0.68 ? 1 : 2;
          const winBounds: Array<[number, number]> =
            clipDurSec >= 12
              ? [
                  [0.0, 4.0],
                  [4.0, 8.0],
                  [8.0, 12.0],
                ]
              : [
                  [0.0, 3.5],
                  [3.5, 7.0],
                  [7.0, 10.0],
                ];
          const [wStart, wEnd] = winBounds[shotWindowIdx];
          const maxShift = Math.max(0, wEnd - wStart - finalDurationSec);
          const clipSlotIndex = visualTag === 'OMNI LIVE VIDEO' ? 0 : undefined;
          const sliceOffset = Number((wStart + ((idx * 0.35) % Math.max(0.25, maxShift + 0.01))).toFixed(2));
          const actionRole: 'tension' | 'struggle' | 'workflow' | 'resolution' =
            sceneRatio < 0.28 ? 'tension' : sceneRatio < 0.58 ? 'struggle' : sceneRatio < 0.8 ? 'workflow' : 'resolution';
          const casting = resolveVisualCasting(workspace);
          const safeAction = buildLiteralSafeSceneAction(
            `${cleanDisplayHeadline} ${cleanNarration}`,
            actionRole,
            workspace
          );

          const item: DirectorScene = {
            id: `scene-${idx + 1}`,
            sceneType: isFirst
              ? 'cold_open_tension'
              : isLast
                ? 'earned_cta'
                : allowedSceneTypes.includes(String(scene.sceneType))
                  ? (String(scene.sceneType) as DirectorScene['sceneType'])
                  : 'kinetic_statement',
            visualTag,
            visualWorld: isLast
              ? 'airy_light_brand_close'
              : visualTag === 'OMNI LIVE VIDEO'
                ? 'full_bleed_broll'
                : visualTag === 'REAL PHONE UI'
                  ? 'light_mode_ui'
                  : allowedWorlds.includes(String(scene.visualWorld))
                    ? (String(scene.visualWorld) as DirectorScene['visualWorld'])
                    : 'editorial_color_typography',
            featureTag,
            isSoftBrandMention: contentMode === 'organic_value_story' && idx >= softBrandStartIdx,
            motionGraphic,
            clipSlotIndex,
            clipStartSec: clipSlotIndex !== undefined ? sliceOffset : undefined,
            clipEndSec: clipSlotIndex !== undefined ? Number(Math.min(wEnd, sliceOffset + finalDurationSec).toFixed(2)) : undefined,
            editorialTheme: {
              canvasHex: normalizeHex(String(edTheme.canvasHex || ''), workspace.secondaryHex || '#0B3061'),
              accentStat: sanitizeTrailerCopy(String(edTheme.accentStat || ''), 4) || undefined,
              iconType: allowedIcons.includes(String(edTheme.iconType))
                ? (String(edTheme.iconType) as NonNullable<DirectorScene['editorialTheme']>['iconType'])
                : isLast
                  ? 'check'
                  : 'spark',
              cursorTag: sanitizeTrailerCopy(String(edTheme.cursorTag || ''), 3) || undefined,
            },
            brollQuery: safeAction,
            brollPrompt: `Authentic 35mm documentary scene: ${safeAction}. CASTING & SETTING: ${casting}`,
            metaphorPrompt: `Editorial 35mm photography of ${safeAction}. CASTING & SETTING: ${casting} Crisp cinematic depth, rich natural contrast, zero on-screen text.`,
            startBeat: beatCursor,
            durationBeats: finalDurationBeats,
            startTimeSec: Number(secCursor.toFixed(3)),
            durationSec: finalDurationSec,
            jCutLeadMs: isFirst ? 0 : 120,
            transitionIn: 'hard_beat_cut',
            shaderPreset: allowedShaders.includes(String(scene.shaderPreset))
              ? (String(scene.shaderPreset) as DirectorScene['shaderPreset'])
              : (allowedShaders[idx % allowedShaders.length] as DirectorScene['shaderPreset']),
            cameraRig: {
              startZoom: Math.max(0.92, Math.min(1.18, Number(cam.startZoom) || 1.0)),
              endZoom: Math.max(0.96, Math.min(1.24, Number(cam.endZoom) || 1.07)),
              startPanX: Math.max(-24, Math.min(24, Number(cam.startPanX) || 0)),
              endPanX: Math.max(-24, Math.min(24, Number(cam.endPanX) || (idx % 2 === 0 ? 4 : -4))),
              startPanY: Math.max(-18, Math.min(18, Number(cam.startPanY) || 3)),
              endPanY: Math.max(-18, Math.min(18, Number(cam.endPanY) || -2)),
              rotateX: Math.max(-10, Math.min(10, Number(cam.rotateX) || 2)),
              rotateY: Math.max(-12, Math.min(12, Number(cam.rotateY) || (idx % 2 === 0 ? -3 : 3))),
              focusBlur: 0,
            },
            zoomTarget: {
              enabled: Boolean(zt.enabled) || uiType === 'floating_3d_screenshot',
              x: Math.max(0.2, Math.min(0.8, Number(zt.x) || 0.5)),
              y: Math.max(0.22, Math.min(0.78, Number(zt.y) || 0.5)),
              zoom: Math.max(1.12, Math.min(1.42, Number(zt.zoom) || 1.24)),
              calloutLabel: sanitizeTrailerCopy(String(zt.calloutLabel || ''), 4),
            },
            uiSimulation: {
              type: uiType,
              surfaceTheme: String(uiSim.surfaceTheme) === 'light' ? 'light' : 'dark',
              screenshotIndex: Math.max(0, Math.min(Math.max(0, screenshotCount - 1), Number(uiSim.screenshotIndex) || 0)),
              title: buildCleanDisplayText(String(uiSim.title || productName), cleanDomain, speechOpts),
              subtitle: buildCleanDisplayText(String(uiSim.subtitle || cleanDisplayHeadline), cleanDomain, speechOpts),
              metricPrefix: motionGraphic.metricPrefix,
              metricStart: motionGraphic.metricStart,
              metricEnd: motionGraphic.metricValue,
              metricSuffix: motionGraphic.metricSuffix,
              badgeBefore: sanitizeTrailerCopy(String(uiSim.badgeBefore || 'PENDING'), 3),
              badgeAfter: motionGraphic.statusBadge || 'VERIFIED',
              senderName: motionGraphic.senderName || productName,
              messagePreview: motionGraphic.messagePreview || cleanDisplayHeadline,
              buttonLabel: sanitizeTrailerCopy(String(uiSim.buttonLabel || 'Open'), 3),
            },
            cursorPath: {
              enabled: Boolean(cur.enabled),
              startX: 0.25,
              startY: 0.72,
              controlX: 0.45,
              controlY: 0.48,
              endX: 0.55,
              endY: 0.55,
              clickBeatOffset: 1.2,
            },
            kineticText: {
              headline: cleanDisplayHeadline,
              sublabel: isLast
                ? contentMode === 'organic_value_story'
                  ? `Comment "${commentKeyword}" · ${cleanDomain}`
                  : cleanDomain
                : buildCleanDisplayText(sanitizeTrailerCopy(String(kt.sublabel || ''), 7), cleanDomain, speechOpts),
              style: isFirst ? 'scale_down_fade' : isLast ? 'center_pop' : 'line_slide_mask',
            },
            displayText: cleanDisplayHeadline,
            narrationLine: cleanNarration,
            spokenText,
            sfxTriggers:
              sfxList.length > 0
                ? sfxList.slice(0, 3).map((t: Record<string, unknown>) => ({
                    type: ALLOWED_SOUND_CUES.includes(String(t.type) as SfxTriggerType)
                      ? (String(t.type) as SfxTriggerType)
                      : ('whoosh' as SfxTriggerType),
                    beatOffset: Math.max(0, Math.min(finalDurationBeats - 0.2, Number(t.beatOffset) || 0.05)),
                  }))
                : [
                    {
                      type: isFirst ? 'bass_drop' : isLast ? 'chime' : idx % 3 === 0 ? 'notification_ping' : 'whoosh',
                      beatOffset: 0.05,
                    },
                  ],
          };

          beatCursor += finalDurationBeats;
          secCursor += finalDurationSec;
          return item;
        }
      );

      const directedScenes = applyVisualDirectionToScenes(
        normalizedScenes,
        visualDirection,
        workspaceToBrandProfile(workspace),
        bpm
      );

      res.json({ scenes: directedScenes, modelUsed });
    } catch (err: unknown) {
      const msg = formatGeminiApiError(err, 'Failed to generate AI video timeline.');
      const code = isTransientUpstreamError(err) ? 503 : isQuotaOrRateLimitError(err) ? 429 : 500;
      res.status(code).json({ error: msg });
    }
  });

  // 3. Stage 2: Chunked Anti-Cutoff Voiceover Delivery (Up to 64 scenes / 120s, +0.35s beat pad, +1.2s closing CTA tail pad)
  app.post('/api/voice-sync', async (req: Request, res: Response) => {
    try {
      const rawScenes = Array.isArray(req.body?.scenes) ? req.body.scenes.slice(0, 64) : [];
      const voiceName = ['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr'].includes(req.body?.voiceName)
        ? String(req.body.voiceName)
        : 'Kore';
      const voiceEngine = req.body?.voiceEngine === 'elevenlabs' ? 'elevenlabs' : 'gemini_tts';
      const elevenLabsVoiceId = String(req.body?.elevenLabsVoiceId || 'JBFqnCBsd6RMkjVDRZzb');
      const styleInstruction =
        sanitizeTrailerCopy(
          String(
            req.body?.styleInstruction ||
              'Expressive, grounded human commercial narrator, natural conversational pacing, clean breath pauses'
          ),
          28
        ) || 'Expressive grounded human commercial narrator';
      const targetDurationSec = Number(req.body?.targetDurationSec) || 30;
      const minSceneSec = 1.45;

      if (!rawScenes.length) {
        res.status(400).json({ error: 'No scene narration lines provided.' });
        return;
      }

      const workspace = resolveActiveWorkspaceFromRequest(req.body);
      const cleanDomain = cleanPublicDomain(
        String(req.body?.publicDomain || workspace.domain || 'example.com'),
        workspace.domain || 'example.com'
      );
      const speechOpts = {
        productName: String(req.body?.productName || workspace.productName || ''),
        spokenPronunciation: String(
          req.body?.spokenPronunciation ?? workspace.spokenPronunciation ?? ''
        ),
      };

      const preparedScenes = rawScenes
        .map((item: Record<string, unknown>, idx: number) => {
          const id = String(item?.id || `scene-${idx + 1}`);
          const visualRaw = sanitizeTrailerCopy(
            String(item?.displayText || item?.narrationLine || ''),
            28
          );
          let displayLine = buildCleanDisplayText(visualRaw, cleanDomain, speechOpts);
          if (displayLine && !/[.!?]$/.test(displayLine)) {
            displayLine = `${displayLine}.`;
          }
          const spokenRaw = String(item?.spokenText || item?.narrationLine || displayLine).trim();
          let spokenLine = buildSpokenTtsScript(spokenRaw, cleanDomain, speechOpts);
          if (spokenLine && !/[.!?]$/.test(spokenLine)) {
            spokenLine = `${spokenLine}.`;
          }
          const plannedDurationSec = Math.max(
            minSceneSec,
            Number(item?.durationSec) || (idx === rawScenes.length - 1 ? 3.2 : 2.0)
          );
          return { id, narrationLine: displayLine, spokenLine, plannedDurationSec };
        })
        .filter((s: { spokenLine: string }) => Boolean(s.spokenLine));

      const unifiedTranscript = preparedScenes
        .map((s: { spokenLine: string }) => s.spokenLine)
        .join('  ');

      const elevenKey = process.env.ELEVENLABS_API_KEY?.trim();
      if (voiceEngine === 'elevenlabs' && elevenKey) {
        try {
          const elResult = await synthesizeWithElevenLabs({
            apiKey: elevenKey,
            voiceId: elevenLabsVoiceId,
            transcript: unifiedTranscript,
          });
          const sceneTimings = alignSceneWordTimestamps(
            preparedScenes,
            elResult.wordsJson,
            {
              totalDurationMs: elResult.totalDurationMs,
              firstSpeechMs: elResult.firstSpeechMs,
              lastSpeechMs: elResult.lastSpeechMs,
            },
            targetDurationSec,
            minSceneSec
          );
          const elBuffer = Buffer.from(elResult.audioBase64, 'base64');
          const unifiedAudioUrl = saveMediaAsset(elBuffer, 'audio/mpeg', 'mp3');
          res.json({
            quotaFallback: false,
            engineUsed: 'elevenlabs',
            unifiedAudioUrl,
            unifiedDurationSec: Number((elResult.totalDurationMs / 1000).toFixed(3)),
            sceneTimings,
          });
          return;
        } catch {
          // Fall through cleanly to Gemini TTS
        }
      }

      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({
          error: 'GEMINI_API_KEY is not configured. Please check Settings > Secrets.',
        });
        return;
      }

      const synthesizeTtsChunk = async (chunkTranscript: string): Promise<Buffer> => {
        let ttsInteraction: Awaited<ReturnType<typeof audioAi.interactions.create>> | null = null;
        let lastTtsErr: unknown;
        for (const delayMs of [0, 1050, 2300, 4200]) {
          if (delayMs > 0) await sleepMs(delayMs);
          try {
            ttsInteraction = await audioAi.interactions.create({
              model: 'gemini-3.8-flash-lite-tts',
              input: [
                {
                  type: 'text',
                  text: chunkTranscript,
                  annotations: [
                    {
                      type: 'speech_metadata',
                      style: styleInstruction,
                    },
                  ],
                },
              ],
              response_format: { type: 'audio' },
              generation_config: {
                speech_config: [{ language: 'en-US', voice: voiceName }],
              },
            });
            break;
          } catch (attemptErr: unknown) {
            lastTtsErr = attemptErr;
            if (!isTransientUpstreamError(attemptErr) && !isQuotaOrRateLimitError(attemptErr)) {
              break;
            }
          }
        }
        if (!ttsInteraction?.output_audio?.data) {
          throw lastTtsErr instanceof Error ? lastTtsErr : new Error('TTS request returned empty audio.');
        }
        return Buffer.from(ttsInteraction.output_audio.data, 'base64');
      };

      try {
        // Chunk long 60s–120s timelines (~12 scenes per TTS chunk) so Gemini TTS NEVER truncates the ending!
        const CHUNK_SIZE = 12;
        const wavChunks: Buffer[] = [];
        const allSceneTimings: ReturnType<typeof alignSceneWordTimestamps> = [];
        let timelineOffsetSec = 0;

        for (let start = 0; start < preparedScenes.length; start += CHUNK_SIZE) {
          const slice = preparedScenes.slice(start, start + CHUNK_SIZE);
          const isFinalChunk = start + CHUNK_SIZE >= preparedScenes.length;
          const chunkText = slice.map((s: { spokenLine: string }) => s.spokenLine).join('  ');
          const chunkWav = await synthesizeTtsChunk(chunkText);
          wavChunks.push(chunkWav);
          const chunkStats = analyzeWavEnvelope(chunkWav);

          let transcribedOutput = '';
          if (preparedScenes.length <= 24) {
            try {
              const txInteraction = await audioAi.interactions.create({
                model: 'gemini-3.5-transcribe',
                input: [
                  {
                    type: 'audio',
                    data: chunkWav.toString('base64'),
                    mime_type: 'audio/wav',
                  },
                  {
                    type: 'text',
                    text: 'Transcribe this audio accurately and output a JSON array of word objects [{"word": string, "startMs": number, "endMs": number}] with millisecond start and end timestamps for every spoken word.',
                  },
                ],
              });
              transcribedOutput = txInteraction.output_text || '';
            } catch {
              transcribedOutput = '';
            }
          }

          const localTimings = alignSceneWordTimestamps(
            slice,
            transcribedOutput,
            chunkStats,
            slice.reduce((a: number, b: { plannedDurationSec: number }) => a + b.plannedDurationSec, 0),
            minSceneSec
          );

          const offsetMs = Math.round(timelineOffsetSec * 1000);
          localTimings.forEach((entry, localIdx) => {
            const isAbsoluteLast = isFinalChunk && localIdx === localTimings.length - 1;
            const paddedDur = isAbsoluteLast
              ? Number(Math.max(entry.durationSec, 2.8).toFixed(3))
              : entry.durationSec;
            allSceneTimings.push({
              ...entry,
              startTimeSec: Number((entry.startTimeSec + timelineOffsetSec).toFixed(3)),
              durationSec: paddedDur,
              wordTimings: entry.wordTimings.map((w) => ({
                word: w.word,
                startMs: w.startMs + offsetMs,
                endMs: w.endMs + offsetMs,
              })),
            });
          });

          const lastLocal = localTimings[localTimings.length - 1];
          const chunkRealSec = Math.max(
            chunkStats.totalDurationMs / 1000 + (isFinalChunk ? 1.2 : 0.14),
            lastLocal ? lastLocal.startTimeSec + lastLocal.durationSec : chunkStats.totalDurationMs / 1000
          );
          timelineOffsetSec += chunkRealSec;
        }

        const combinedWav = concatenatePcmWavBuffers(wavChunks, 140);
        const totalStats = analyzeWavEnvelope(combinedWav);
        const unifiedAudioUrl = saveMediaAsset(combinedWav, 'audio/wav', 'wav');
        res.json({
          quotaFallback: false,
          engineUsed: 'gemini_tts',
          unifiedAudioUrl,
          unifiedDurationSec: Number((totalStats.totalDurationMs / 1000).toFixed(3)),
          sceneTimings: allSceneTimings,
        });
      } catch (ttsErr: unknown) {
        if (isQuotaOrRateLimitError(ttsErr) || isTransientUpstreamError(ttsErr)) {
          res.json({
            quotaFallback: true,
            notice: isQuotaOrRateLimitError(ttsErr)
              ? 'Voiceover rate limit reached (429) · Auto-timed scenes safely; Export will retry VO automatically.'
              : 'Voiceover service busy (503) · Auto-timed scenes safely; Export will retry VO automatically.',
            sceneTimings: [],
          });
          return;
        }
        throw ttsErr;
      }
    } catch (err: unknown) {
      const msg = formatGeminiApiError(err, 'Unified voiceover synthesis failed.');
      res.status(500).json({ error: msg });
    }
  });

  // 4. Studio Music Generation via REAL /v1beta/interactions (`lyria-3.5` -> `lyria-3-pro-preview` -> `lyria-3-clip-preview`) matched to exact 30s–120s runtime
  app.post('/api/generate-music', async (req: Request, res: Response) => {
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
        let resp = await createV1BetaInteraction(
          {
            model: modelId,
            input: prompt,
          },
          timeoutMs
        );
        if (!resp.ok && resp.status === 400 && /response_format/i.test(resp.errorMessage)) {
          resp = await createV1BetaInteraction(
            {
              model: modelId,
              input: prompt,
              response_format: { type: 'audio' },
            },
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
        const audioUrl = saveMediaAsset(buf, mimeType, ext);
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

  // 5. Async Non-Blocking Gemini Omni 1.2 Flash B-Roll Video (IMMEDIATELY returns HTTP 202 { jobId } in <200ms!)
  app.post('/api/generate-broll', async (req: Request, res: Response) => {
    try {
      pruneExpiredOmniJobs();
      const preferredSource = req.body?.source === 'pexels' ? 'pexels' : 'omni';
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

      const pexelsKey = process.env.PEXELS_API_KEY?.trim();

      if (preferredSource === 'pexels' && pexelsKey) {
        const stock = await fetchPexelsStockBrollMp4(query, aspectRatio, pexelsKey);
        const videoUrl = saveMediaAsset(stock.buffer, stock.mimeType, 'mp4');
        res.json({
          videoUrl,
          mimeType: stock.mimeType,
          source: 'pexels',
          modelUsed: 'pexels-stock',
          durationSec: parseInt(durationChoice, 10) || 6,
        });
        return;
      }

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

  // 6. Full-Bleed Editorial Photography via /v1beta/interactions (`gemini-nano-banana-3` -> `gemini-nano-banana-2.1` -> `gemini-3.1-flash-lite-image`)
  app.post('/api/generate-editorial-prop', async (req: Request, res: Response) => {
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
      const imageUrl = saveMediaAsset(finalBuf, mimeType, ext);
      res.json({
        imageUrl,
        mimeType,
        modelUsed,
        isFullBleedPhoto: true,
      });
    } catch (err: unknown) {
      const msg = formatGeminiApiError(err, 'Editorial photography generation failed.');
      res.status(500).json({ error: msg, model: 'gemini-nano-banana-3' });
    }
  });

  // 7. Stage 4B: 4x4 Contact-Sheet VLM Visual Self-Critique
  app.post('/api/vlm-critique', async (req: Request, res: Response) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({ error: 'GEMINI_API_KEY is not configured.' });
        return;
      }

      const contactSheetDataUrl = String(req.body?.contactSheetDataUrl || '');
      const scenes = Array.isArray(req.body?.scenes) ? req.body.scenes : [];
      const aspectRatio = String(req.body?.aspectRatio || '9:16');
      const productName = sanitizeTrailerCopy(String(req.body?.productName || 'Product'), 6);

      const base64Match = contactSheetDataUrl.match(/^data:image\/(jpeg|png|webp);base64,(.+)$/i);
      if (!base64Match || !scenes.length) {
        res.status(400).json({ error: 'Valid 4x4 contact sheet image and scenes are required.' });
        return;
      }

      const mimeType = `image/${base64Match[1].toLowerCase()}`;
      const imageBase64 = base64Match[2];

      const compactSceneDigest = scenes.map((s: Record<string, unknown>, idx: number) => ({
        sceneIndex: idx,
        sceneType: s.sceneType,
        visualWorld: s.visualWorld,
        shaderPreset: s.shaderPreset,
        transitionIn: s.transitionIn,
        headline: (s.kineticText as Record<string, unknown>)?.headline,
        narrationLine: s.narrationLine,
        uiType: (s.uiSimulation as Record<string, unknown>)?.type,
        uiTitle: (s.uiSimulation as Record<string, unknown>)?.title,
      }));

      const taskInstruction = `TASK: Execute Stage 4B (4x4 Contact-Sheet VLM Self-Critique) for "${productName}" (${aspectRatio}).
Inspect the attached 4x4 contact sheet of 16 rendered keyframes alongside the scene digest.
Identify up to 3 high-impact visual polish improvements (tightening a long headline to 3-6 punchier words, refining camera endZoom/rotateY framing, or sharpening a UI title/calloutLabel to match the spoken narrationLine 1:1).
If the frames already look crisp and cohesive, return 0 or 1 subtle polish patch.`;

      const { text, modelUsed } = await generateStructuredFlashLite({
        taskInstruction,
        contents: [
          {
            inlineData: {
              mimeType,
              data: imageBase64,
            },
          },
          {
            text: `Scene Digest JSON:\n${JSON.stringify(compactSceneDigest)}`,
          },
        ],
        responseSchema: SPARSE_PATCH_SCHEMA,
      });

      const parsed = JSON.parse(text || '{"summary":"Visual hierarchy verified.","patches":[]}');
      res.json({
        summary: sanitizeTrailerCopy(String(parsed.summary || '4x4 VLM polish verified.'), 22),
        patches: Array.isArray(parsed.patches) ? parsed.patches.slice(0, 4) : [],
        modelUsed,
      });
    } catch (err: unknown) {
      const msg = formatGeminiApiError(err, 'VLM visual critique failed.');
      res.status(isTransientUpstreamError(err) ? 503 : 500).json({ error: msg });
    }
  });

  // 8. Conversational Director Bar: 1-Line Natural Language Targeted Scene Patching
  app.post('/api/patch-director', async (req: Request, res: Response) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({ error: 'GEMINI_API_KEY is not configured.' });
        return;
      }

      const prompt = String(req.body?.prompt || '').trim();
      const scenes = Array.isArray(req.body?.scenes) ? req.body.scenes : [];
      const screenshotCount = Math.max(0, Number(req.body?.screenshotCount || 0));
      const aspectRatio = String(req.body?.aspectRatio || '9:16');

      if (!prompt || !scenes.length) {
        res.status(400).json({ error: 'Edit prompt and current scenes are required.' });
        return;
      }

      const compactScenes = scenes.map((s: Record<string, unknown>, idx: number) => ({
        sceneIndex: idx,
        sceneType: s.sceneType,
        visualWorld: s.visualWorld,
        durationSec: s.durationSec,
        shaderPreset: s.shaderPreset,
        transitionIn: s.transitionIn,
        headline: (s.kineticText as Record<string, unknown>)?.headline,
        sublabel: (s.kineticText as Record<string, unknown>)?.sublabel,
        narrationLine: s.narrationLine,
        cameraRig: s.cameraRig,
        zoomTarget: s.zoomTarget,
        uiSimulation: {
          type: (s.uiSimulation as Record<string, unknown>)?.type,
          screenshotIndex: (s.uiSimulation as Record<string, unknown>)?.screenshotIndex,
          title: (s.uiSimulation as Record<string, unknown>)?.title,
          subtitle: (s.uiSimulation as Record<string, unknown>)?.subtitle,
        },
      }));

      const taskInstruction = `TASK: Apply a targeted Conversational Director edit to the existing ${aspectRatio} trailer timeline (uploaded screenshots available: ${screenshotCount}).
User Note: "${prompt.slice(0, 400)}"
Note that users refer to scenes 1-based ("Scene 1" = sceneIndex 0, "screenshot 2" = screenshotIndex 1).
Emit ONLY the minimal sparse patches required to fulfill the user's request cleanly.`;

      const { text, modelUsed } = await generateStructuredFlashLite({
        taskInstruction,
        contents: `Current Scenes JSON:\n${JSON.stringify(compactScenes)}`,
        responseSchema: SPARSE_PATCH_SCHEMA,
      });

      const parsed = JSON.parse(text || '{"summary":"Applied director note.","patches":[]}');
      res.json({
        summary: sanitizeTrailerCopy(String(parsed.summary || 'Applied director edit.'), 22),
        patches: Array.isArray(parsed.patches) ? parsed.patches : [],
        modelUsed,
      });
    } catch (err: unknown) {
      const msg = formatGeminiApiError(err, 'Failed to apply director edit.');
      res.status(isTransientUpstreamError(err) ? 503 : 500).json({ error: msg });
    }
  });

  // 9. Server-Side FFmpeg 1080p Export Fallback (`/api/render-server`, `/start`, `/chunk`, `/finalize`, `/cancel`)
  app.post('/api/render-server/start', async (req: Request, res: Response) => {
    try {
      if (!HAS_REAL_FFMPEG) {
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

  app.post('/api/render-server/chunk', async (req: Request, res: Response) => {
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

  app.post('/api/render-server/finalize', finalizeHandler);
  app.post('/api/render-server', finalizeHandler);

  app.post('/api/render-server/cancel', (req: Request, res: Response) => {
    const sessionId = String(req.body?.sessionId || req.body?.jobId || '');
    if (UUID_V4_RE.test(sessionId)) {
      cleanupRenderSession(sessionId);
    }
    res.json({ ok: true });
  });

  const distPath = path.resolve(__dirname, 'dist');
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distPath)) {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`PulseCut Studio Hybrid Cinema server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
