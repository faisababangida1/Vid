import dns from 'node:dns/promises';
import net from 'node:net';
import type { NextFunction, Request, Response } from 'express';

/**
 * Returns true if an IPv4 or IPv6 literal belongs to loopback, link-local,
 * cloud metadata (169.254.169.254), RFC1918 private, CGNAT, multicast, or ULA ranges.
 */
export function isPrivateOrReservedIp(ip: string): boolean {
  const cleaned = ip.trim().replace(/^\[|\]$/g, '');
  if (net.isIPv4(cleaned)) {
    const parts = cleaned.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // Link-local & AWS/GCP metadata 169.254.169.254
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // RFC6598 CGNAT
    if (a >= 224) return true; // Multicast & reserved
    return false;
  }
  if (net.isIPv6(cleaned)) {
    const lower = cleaned.toLowerCase();
    if (
      lower === '::1' ||
      lower === '::' ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('fe8') ||
      lower.startsWith('fe9') ||
      lower.startsWith('fea') ||
      lower.startsWith('feb') ||
      lower.startsWith('ff')
    ) {
      return true;
    }
    if (lower.startsWith('::ffff:')) {
      return isPrivateOrReservedIp(lower.slice(7));
    }
  }
  return false;
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
]);

/**
 * Validates that a user-supplied URL uses strictly http(s) and resolves only to
 * public routable IP addresses (blocking localhost, private IPv4/IPv6, link-local
 * metadata endpoints, and non-http(s) schemes like file://, ftp://, gopher://).
 */
export async function assertPublicHttpUrl(rawUrl: string): Promise<URL> {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    throw new Error('Please provide a website URL.');
  }

  // Explicitly reject non-http(s) URL schemes BEFORE assuming https://
  const schemeMatch = trimmed.match(/^([a-z][a-z0-9+.-]*):/i);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    if (scheme !== 'http' && scheme !== 'https') {
      throw new Error('Only public http and https URLs are supported.');
    }
  }

  let parsed: URL;
  try {
    const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    parsed = new URL(withProtocol);
  } catch {
    throw new Error('Invalid website URL format.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only public http and https URLs are supported.');
  }

  if (parsed.username || parsed.password) {
    throw new Error('URLs with embedded credentials are not allowed.');
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !host ||
    BLOCKED_HOSTNAMES.has(host) ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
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

export function isAllowedStockVideoHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return (
    h === 'vimeo.com' ||
    h.endsWith('.vimeo.com') ||
    h.endsWith('.vimeocdn.com') ||
    h.endsWith('.akamaized.net')
  );
}

export async function fetchSafeBytesWithRedirects(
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
          'User-Agent': 'Mozilla/5.0 (compatible; PulseCutStudio/3.0; +https://pulsecut.studio)',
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

      const merged = Buffer.concat(chunks.map((c) => Buffer.from(c))).subarray(0, options.maxBytes);
      return { buffer: merged, contentType, finalUrl: currentUrl };
    }
    throw new Error('Too many redirects while fetching external resource.');
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchSafeHtmlWithRedirects(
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

/**
 * Parses comma-separated ALLOWED_ORIGINS into a normalized Set of exact origins.
 */
export function parseAllowedOrigins(rawEnv = process.env.ALLOWED_ORIGINS || ''): Set<string> {
  const origins = new Set<string>();
  for (const token of rawEnv.split(',')) {
    const trimmed = token.trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        origins.add(parsed.origin);
      }
    } catch {
      // Ignore malformed origin token
    }
  }
  return origins;
}

/**
 * Strict CORS allowlist middleware:
 * - Same-origin & non-browser requests (no Origin header) pass through.
 * - If ALLOWED_ORIGINS is configured, ONLY explicitly listed origins are permitted.
 * - If ALLOWED_ORIGINS is empty (local/preview dev), same-host, APP_URL, and localhost origins are permitted.
 */
export function createCorsMiddleware() {
  const configuredAllowlist = parseAllowedOrigins(process.env.ALLOWED_ORIGINS);
  const appUrlOrigin = (() => {
    const raw = process.env.APP_URL?.trim();
    if (!raw) return '';
    try {
      return new URL(raw).origin;
    } catch {
      return '';
    }
  })();

  return (req: Request, res: Response, next: NextFunction): void => {
    const origin = req.headers.origin;
    if (!origin) {
      next();
      return;
    }

    const hostHeader = req.headers.host || '';
    const forwardedHostRaw = req.headers['x-forwarded-host'];
    const forwardedHost = Array.isArray(forwardedHostRaw)
      ? forwardedHostRaw[0]
      : (forwardedHostRaw || '').split(',')[0].trim();
    const originalHostRaw = req.headers['x-original-host'];
    const originalHost = Array.isArray(originalHostRaw)
      ? originalHostRaw[0]
      : (originalHostRaw || '').split(',')[0].trim();
    const isBrowserSameOrigin = req.headers['sec-fetch-site'] === 'same-origin';

    const isSameHost =
      (Boolean(hostHeader) && (origin === `http://${hostHeader}` || origin === `https://${hostHeader}`)) ||
      (Boolean(forwardedHost) &&
        (origin === `http://${forwardedHost}` || origin === `https://${forwardedHost}`)) ||
      (Boolean(originalHost) &&
        (origin === `http://${originalHost}` || origin === `https://${originalHost}`));
    const isLocalDevOrigin = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
    const isCloudPreviewOrigin = /^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.run\.app$/i.test(origin);

    const isAllowed =
      configuredAllowlist.size > 0
        ? configuredAllowlist.has(origin) || isSameHost
        : isSameHost ||
          isBrowserSameOrigin ||
          isLocalDevOrigin ||
          isCloudPreviewOrigin ||
          (Boolean(appUrlOrigin) && origin === appUrlOrigin);

    if (!isAllowed) {
      if (req.path.startsWith('/api/')) {
        res.status(403).json({ error: 'Origin not permitted by CORS policy.' });
        return;
      }
      next();
      return;
    }

    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  };
}

interface RateBucket {
  count: number;
  resetAt: number;
}

/**
 * Per-IP fixed-window rate limiter protecting expensive AI, TTS, media, and URL scrape endpoints.
 */
export function createIpRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  label: string;
}) {
  const buckets = new Map<string, RateBucket>();
  const { windowMs, maxRequests, label } = options;

  setInterval(() => {
    const now = Date.now();
    for (const [ip, bucket] of buckets.entries()) {
      if (bucket.resetAt <= now) {
        buckets.delete(ip);
      }
    }
  }, Math.max(30_000, windowMs)).unref();

  return (req: Request, res: Response, next: NextFunction): void => {
    const forwarded = req.headers['x-forwarded-for'];
    const ip =
      typeof forwarded === 'string' && forwarded.trim()
        ? forwarded.split(',')[0].trim()
        : req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const existing = buckets.get(ip);

    if (!existing || existing.resetAt <= now) {
      buckets.set(ip, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }

    existing.count += 1;
    if (existing.count > maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: `Too many ${label} requests. Please wait ${retryAfterSec}s before retrying.`,
      });
      return;
    }

    next();
  };
}
