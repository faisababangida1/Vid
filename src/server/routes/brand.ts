import fs from 'node:fs';
import path from 'node:path';
import { Router, type Request, type Response } from 'express';
import { INITIAL_BRAND } from '../../presets/nguruPreset';
import type { BrandProfile } from '../../types/trailer';
import { normalizeHex, sanitizeTrailerCopy } from '../clients';
import {
  BRAND_ASSETS_DIR,
  BRAND_ASSET_FILE_RE,
  BRAND_ASSET_MIME_MAP,
  normalizeSavedBrandKit,
  readPersistedBrandKit,
  saveBrandAssetFromDataUrl,
  writePersistedBrandKit,
} from '../dataStore';
import {
  assertPublicHttpUrl,
  createIpRateLimiter,
  fetchSafeBytesWithRedirects,
  fetchSafeHtmlWithRedirects,
} from '../security';

const SAFE_RASTER_MIME_RE = /^image\/(png|jpeg|jpg|webp|gif|x-icon|vnd\.microsoft\.icon)\b/i;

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

export function createBrandRouter(): Router {
  const router = Router();
  const scrapeRateLimit = createIpRateLimiter({
    windowMs: 60_000,
    maxRequests: 20,
    label: 'brand extraction',
  });

  router.post('/api/brand-kit/assets', (req: Request, res: Response) => {
    try {
      const dataUrl = String(req.body?.dataUrl || '').trim();
      const rawKind = String(req.body?.kind || 'shot');
      const kind: 'logo' | 'logo-clean' | 'shot' =
        rawKind === 'logo' || rawKind === 'logo-clean' ? rawKind : 'shot';
      const assetUrl = saveBrandAssetFromDataUrl(dataUrl, kind);
      if (!assetUrl) {
        res
          .status(400)
          .json({ error: 'Invalid or oversized image upload (max 8 MB PNG/JPG/WebP).' });
        return;
      }
      res.json({ ok: true, assetUrl });
    } catch (err: unknown) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Could not store brand asset.',
      });
    }
  });

  router.get('/api/brand-kit/assets/:assetId', (req: Request, res: Response) => {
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

  router.get('/api/brand-kit', (_req: Request, res: Response) => {
    try {
      const brandKit = readPersistedBrandKit();
      res.json({ ok: true, brandKit });
    } catch {
      res.json({ ok: true, brandKit: normalizeSavedBrandKit(INITIAL_BRAND) });
    }
  });

  router.put('/api/brand-kit', (req: Request, res: Response) => {
    try {
      const incoming = (req.body?.brandKit || req.body || {}) as Partial<BrandProfile>;
      const workspaceId =
        typeof req.body?.workspaceId === 'string' ? req.body.workspaceId : undefined;
      const saved = writePersistedBrandKit(incoming, workspaceId);
      res.json({ ok: true, brandKit: saved, savedAt: new Date().toISOString() });
    } catch (err: unknown) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Could not persist Brand Kit.',
      });
    }
  });

  router.post('/api/extract-brand', scrapeRateLimit, async (req: Request, res: Response) => {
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

  return router;
}
