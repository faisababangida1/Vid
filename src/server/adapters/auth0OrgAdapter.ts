import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export interface Auth0OrgConfig {
  configured: boolean;
  domain: string;
  audience: string;
  requiredOrgId: string;
}

export function getAuth0OrgConfig(): Auth0OrgConfig {
  const domain = (process.env.AUTH0_DOMAIN || '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const audience = (process.env.AUTH0_AUDIENCE || '').trim();
  const requiredOrgId = (process.env.AUTH0_ORG_ID || '').trim();
  return {
    configured: Boolean(domain && audience),
    domain,
    audience,
    requiredOrgId,
  };
}

interface JwkKey {
  kid?: string;
  kty: string;
  n?: string;
  e?: string;
  alg?: string;
}

let cachedJwks: { keys: JwkKey[]; fetchedAt: number } | null = null;

async function fetchAuth0Jwks(domain: string): Promise<JwkKey[]> {
  if (cachedJwks && Date.now() - cachedJwks.fetchedAt < 10 * 60_000) {
    return cachedJwks.keys;
  }
  const resp = await fetch(`https://${domain}/.well-known/jwks.json`);
  if (!resp.ok) throw new Error('Unable to fetch Auth0 JWKS');
  const data = (await resp.json()) as { keys?: JwkKey[] };
  const keys = Array.isArray(data.keys) ? data.keys : [];
  cachedJwks = { keys, fetchedAt: Date.now() };
  return keys;
}

function decodeBase64UrlJson<T>(segment: string): T {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  return JSON.parse(Buffer.from(padded, 'base64').toString('utf8')) as T;
}

/**
 * Optional Auth0 Organizations Express middleware.
 * - When `AUTH0_DOMAIN` & `AUTH0_AUDIENCE` are unset (local dev), passes through cleanly with
 *   a local org context so the app works out-of-the-box.
 * - When configured, verifies RS256 Bearer JWT signature against Auth0 JWKS, expiration,
 *   issuer, audience, and optional `org_id` claim.
 */
export function createOptionalAuth0OrgMiddleware() {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const cfg = getAuth0OrgConfig();
    if (!cfg.configured) {
      next();
      return;
    }

    const authHeader = String(req.headers.authorization || '');
    if (!authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required for this organization.' });
      return;
    }

    const token = authHeader.slice(7).trim();
    const parts = token.split('.');
    if (parts.length !== 3) {
      res.status(401).json({ error: 'Malformed bearer token.' });
      return;
    }

    try {
      const header = decodeBase64UrlJson<{ kid?: string; alg?: string }>(parts[0]);
      const payload = decodeBase64UrlJson<{
        iss?: string;
        aud?: string | string[];
        exp?: number;
        org_id?: string;
        sub?: string;
      }>(parts[1]);

      if (header.alg !== 'RS256') {
        res.status(401).json({ error: 'Unsupported token algorithm.' });
        return;
      }

      const nowSec = Math.floor(Date.now() / 1000);
      if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
        res.status(401).json({ error: 'Session token expired.' });
        return;
      }

      const expectedIss = `https://${cfg.domain}/`;
      if (payload.iss !== expectedIss) {
        res.status(401).json({ error: 'Invalid token issuer.' });
        return;
      }

      const audList = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
      if (!audList.includes(cfg.audience)) {
        res.status(401).json({ error: 'Invalid token audience.' });
        return;
      }

      if (cfg.requiredOrgId && payload.org_id !== cfg.requiredOrgId) {
        res.status(403).json({ error: 'Token does not belong to the authorized organization.' });
        return;
      }

      const keys = await fetchAuth0Jwks(cfg.domain);
      const jwk = keys.find((k) => !header.kid || k.kid === header.kid);
      if (!jwk || !jwk.n || !jwk.e) {
        res.status(401).json({ error: 'Signing key not found.' });
        return;
      }

      const publicKey = crypto.createPublicKey({ key: jwk as unknown as crypto.JsonWebKey, format: 'jwk' });
      const sigBuf = Buffer.from(parts[2].replace(/-/g, '+').replace(/_/g, '/'), 'base64');
      const verified = crypto.verify(
        'RSA-SHA256',
        Buffer.from(`${parts[0]}.${parts[1]}`),
        publicKey,
        sigBuf
      );

      if (!verified) {
        res.status(401).json({ error: 'Invalid token signature.' });
        return;
      }

      next();
    } catch {
      res.status(401).json({ error: 'Unauthorized request.' });
    }
  };
}
