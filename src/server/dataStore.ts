import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanPublicDomain, sanitizeBrandClosingCopy } from '../engine/brandUtils';
import { normalizeStyleBible } from '../engine/visualDirection';
import {
  brandProfileToWorkspacePatch,
  resolveVisualCasting,
  workspaceToBrandProfile,
} from '../engine/workspaceStore';
import { INITIAL_BRAND, NGURU_WORKSPACE_PRESET } from '../presets/nguruPreset';
import type { BrandProfile, CompanyWorkspace, UploadedScreenshot } from '../types/trailer';
import { normalizeHex } from './clients';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const SOURCE_DATA_DIR = path.resolve(__dirname, '..', '..', 'data');
export const VERCEL_TMP_ROOT = '/tmp/pulsecut';
export const BRAND_DATA_DIR = process.env.VERCEL
  ? path.join(VERCEL_TMP_ROOT, 'data')
  : SOURCE_DATA_DIR;
export const BRAND_ASSETS_DIR = path.resolve(BRAND_DATA_DIR, 'brand-assets');
export const BRAND_KIT_FILE = path.resolve(BRAND_DATA_DIR, 'brand-kit.json');
export const BRAND_KIT_EXAMPLE_FILE = path.resolve(SOURCE_DATA_DIR, 'brand-kit.example.json');
export const WORKSPACES_FILE = path.resolve(BRAND_DATA_DIR, 'workspaces.json');
export const WORKSPACES_EXAMPLE_FILE = path.resolve(SOURCE_DATA_DIR, 'workspaces.example.json');

export const BRAND_ASSET_FILE_RE = /^[a-z0-9_-]{4,64}\.(png|jpg|jpeg|webp|gif)$/i;

export const BRAND_ASSET_MIME_MAP: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
};

/**
 * Auto-bootstraps local gitignored `data/workspaces.json` and `data/brand-kit.json`
 * from committed sanitized `*.example.json` templates on first startup.
 */
export function bootstrapLocalDataFromExamples(): void {
  try {
    fs.mkdirSync(BRAND_DATA_DIR, { recursive: true });
    if (!fs.existsSync(WORKSPACES_FILE) && fs.existsSync(WORKSPACES_EXAMPLE_FILE)) {
      fs.copyFileSync(WORKSPACES_EXAMPLE_FILE, WORKSPACES_FILE);
    }
    if (!fs.existsSync(BRAND_KIT_FILE) && fs.existsSync(BRAND_KIT_EXAMPLE_FILE)) {
      fs.copyFileSync(BRAND_KIT_EXAMPLE_FILE, BRAND_KIT_FILE);
    }
  } catch {
    // Non-fatal on read-only container layers
  }
}

export function saveBrandAssetFromDataUrl(
  dataUrl: string,
  prefix: 'logo' | 'logo-clean' | 'shot'
): string | null {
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

export function isSafeBrandAssetUrl(val: string): boolean {
  if (!val) return false;
  if (/^\/api\/brand-kit\/assets\/[a-z0-9_-]{4,64}\.(png|jpg|jpeg|webp|gif)$/i.test(val)) {
    return true;
  }
  if (/^https?:\/\//i.test(val) && val.length <= 2048) {
    return true;
  }
  return false;
}

export function normalizeSavedBrandKit(raw: Partial<BrandProfile> | null | undefined): BrandProfile {
  const src = raw || {};
  const publicDomain = cleanPublicDomain(
    String(src.publicDomain || src.url || INITIAL_BRAND.publicDomain),
    'nguru.org'
  );
  const rawUrl = String(src.url || `https://${publicDomain}`).trim();
  const cleanUrl = /os\.nguru\.org/i.test(rawUrl)
    ? 'https://nguru.org'
    : rawUrl || `https://${publicDomain}`;

  let safeLogo = '';
  if (typeof src.logoUrl === 'string' && src.logoUrl.trim()) {
    const trimmed = src.logoUrl.trim();
    if (isSafeBrandAssetUrl(trimmed)) {
      safeLogo = trimmed;
    } else if (
      /^data:image\/(png|jpe?g|webp|gif);base64,/i.test(trimmed) &&
      trimmed.length <= 4_500_000
    ) {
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
    companyName:
      typeof src.companyName === 'string' ? src.companyName.trim().slice(0, 80) : undefined,
    productName:
      String(src.productName || INITIAL_BRAND.productName).trim().slice(0, 60) || 'Brand Studio',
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

export interface PersistedWorkspacesPayload {
  activeWorkspaceId: string;
  workspaces: CompanyWorkspace[];
}

export function normalizeWorkspaceRecord(
  raw: Partial<CompanyWorkspace> | null | undefined,
  fallback: CompanyWorkspace = NGURU_WORKSPACE_PRESET
): CompanyWorkspace {
  const src = raw || {};
  const domain = cleanPublicDomain(
    String(src.domain || src.url || fallback.domain),
    fallback.domain || 'example.com'
  );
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
    safeId === NGURU_WORKSPACE_PRESET.id || domain.toLowerCase().includes('nguru.org');
  const rawPron = String(src.spokenPronunciation ?? fallback.spokenPronunciation ?? '')
    .trim()
    .slice(0, 60);
  const upgradedPron =
    isNguruWs && (!rawPron || /^ngoo[\s-]?roo$/i.test(rawPron)) ? 'En-goo-roo' : rawPron;
  const audienceProfile =
    String(src.audienceProfile || fallback.audienceProfile).trim().slice(0, 220) ||
    'Modern teams and business owners';
  const rawCasting = String(src.visualCastingAndSetting || '').trim();
  const visualCastingAndSetting =
    rawCasting.slice(0, 600) ||
    (isNguruWs
      ? NGURU_WORKSPACE_PRESET.visualCastingAndSetting
      : resolveVisualCasting({ audienceProfile }));

  const rawOrganicCta = String(
    src.defaultCTAs?.organicCommentCta || fallback.defaultCTAs.organicCommentCta
  )
    .trim()
    .slice(0, 260);
  const rawDirectCta = String(
    src.defaultCTAs?.directProductCta || fallback.defaultCTAs.directProductCta
  )
    .trim()
    .slice(0, 260);
  const rawKeyword = String(
    src.defaultCTAs?.commentKeyword || fallback.defaultCTAs.commentKeyword || 'SYSTEM'
  )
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
    isNguruWs &&
    (!rawDirectCta || /^Automate your school operations at nguru\.org$/i.test(rawDirectCta))
      ? NGURU_WORKSPACE_PRESET.defaultCTAs.directProductCta
      : rawDirectCta || `Explore ${domain}`;

  return {
    id: safeId,
    companyName:
      String(src.companyName || fallback.companyName).trim().slice(0, 80) || brandNorm.productName,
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
    styleBible: normalizeStyleBible(src.styleBible ?? fallback.styleBible),
    updatedAt: typeof src.updatedAt === 'string' ? src.updatedAt : new Date().toISOString(),
  };
}

export function writePersistedWorkspaces(
  payload: PersistedWorkspacesPayload
): PersistedWorkspacesPayload {
  if (!WORKSPACES_FILE.startsWith(BRAND_DATA_DIR + path.sep)) {
    throw new Error('Workspaces file path escaped confinement directory.');
  }
  const normalizedList = (payload.workspaces || []).map((w, idx) =>
    normalizeWorkspaceRecord(w, idx === 0 ? NGURU_WORKSPACE_PRESET : (w as CompanyWorkspace))
  );
  const safeList =
    normalizedList.length > 0 ? normalizedList : [normalizeWorkspaceRecord(NGURU_WORKSPACE_PRESET)];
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

export function readPersistedWorkspaces(): PersistedWorkspacesPayload {
  bootstrapLocalDataFromExamples();
  if (WORKSPACES_FILE.startsWith(BRAND_DATA_DIR + path.sep) && fs.existsSync(WORKSPACES_FILE)) {
    try {
      const parsed = JSON.parse(
        fs.readFileSync(WORKSPACES_FILE, 'utf8')
      ) as Partial<PersistedWorkspacesPayload>;
      if (Array.isArray(parsed.workspaces) && parsed.workspaces.length > 0) {
        const list = parsed.workspaces.map((w) =>
          normalizeWorkspaceRecord(w, NGURU_WORKSPACE_PRESET)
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

export function resolveActiveWorkspaceFromRequest(
  reqBody: Record<string, unknown> | undefined
): CompanyWorkspace {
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
    return normalizeWorkspaceRecord(
      { ...matched, ...brandProfileToWorkspacePatch(reqBrand as BrandProfile) },
      matched
    );
  }
  return matched;
}

export function readPersistedBrandKit(): BrandProfile {
  bootstrapLocalDataFromExamples();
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

export function writePersistedBrandKit(
  brandInput: Partial<BrandProfile>,
  workspaceId?: string
): BrandProfile {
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
