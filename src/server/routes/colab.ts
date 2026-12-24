import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import {
  COLAB_MCP_ENDPOINT,
  COLAB_OAUTH_CALLBACK_PATH,
  COLAB_SESSION_COOKIE_NAME,
  COLAB_STATE_COOKIE_NAME,
  buildColabAuthorizeUrl,
  consumeColabOAuthState,
  createColabOAuthState,
  deleteColabSessionToken,
  exchangeColabOAuthCode,
  getColabOAuthConfig,
  getColabRenderJob,
  getColabSessionToken,
  isAllowedColabMutationOrigin,
  normalizeGpuRuntime,
  renderColabOAuthCallbackHtml,
  saveColabSessionToken,
  startColabRenderJob,
  type ColabRenderJobEvent,
} from '../adapters/colabMcpAdapter';
import { readVaultHierarchy, vaultSelectionToCompanyWorkspace } from '../adapters/vaultStoreAdapter';
import { createIpRateLimiter } from '../security';

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SESSION_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/',
  maxAge: 7 * 24 * 60 * 60 * 1000,
};

const STATE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: COLAB_OAUTH_CALLBACK_PATH,
  maxAge: 10 * 60 * 1000,
};

export function createColabRouter(): Router {
  const router = Router();
  const colabLimiter = createIpRateLimiter({
    maxRequests: 30,
    windowMs: 60_000,
    label: 'colab-mcp',
  });

  // Boolean-only connection status (NEVER returns client secrets or access tokens)
  router.get('/api/auth/colab/status', (req: Request, res: Response) => {
    const cfg = getColabOAuthConfig();
    const sessionId = typeof req.cookies?.[COLAB_SESSION_COOKIE_NAME] === 'string'
      ? req.cookies[COLAB_SESSION_COOKIE_NAME]
      : undefined;
    const hasToken = Boolean(getColabSessionToken(sessionId));

    res.json({
      ok: true,
      configured: cfg.configured,
      dormant: cfg.dormant,
      connected: hasToken,
      hasQuotaProject: Boolean(cfg.quotaProject),
      callbackPath: COLAB_OAUTH_CALLBACK_PATH,
      callbackUrl: cfg.redirectUri,
      endpoint: COLAB_MCP_ENDPOINT,
      supportedGpus: ['T4', 'L4', 'A100'],
    });
  });

  // Step 1 of popup OAuth2 flow: mint CSRF state + browser-bound nonce cookie and return Google authorize URL
  router.get('/api/auth/colab', colabLimiter, (_req: Request, res: Response) => {
    const cfg = getColabOAuthConfig();
    if (!cfg.configured) {
      res.status(400).json({
        ok: false,
        configured: false,
        dormant: cfg.dormant,
        callbackUrl: cfg.redirectUri,
        error: cfg.dormant
          ? 'Google Colab MCP is dormant until launch. Set OAUTH_REDIRECT_URI (and Google OAuth client credentials) post-publish to connect a GPU.'
          : 'GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not set yet. Copy the callback URL from Settings and configure Google Cloud OAuth credentials.',
      });
      return;
    }

    const { state, nonce } = createColabOAuthState();
    res.cookie(COLAB_STATE_COOKIE_NAME, nonce, STATE_COOKIE_OPTIONS);
    res.json({
      ok: true,
      url: buildColabAuthorizeUrl(state),
    });
  });

  // Step 2: Register BOTH /api/auth/colab/callback and /api/auth/colab/callback/
  const handleCallback = async (req: Request, res: Response) => {
    const state = typeof req.query.state === 'string' ? req.query.state : undefined;
    const code = typeof req.query.code === 'string' ? req.query.code : undefined;
    const oauthErr = typeof req.query.error === 'string' ? req.query.error : undefined;
    const cookieNonce =
      typeof req.cookies?.[COLAB_STATE_COOKIE_NAME] === 'string'
        ? req.cookies[COLAB_STATE_COOKIE_NAME]
        : undefined;

    res.clearCookie(COLAB_STATE_COOKIE_NAME, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      path: COLAB_OAUTH_CALLBACK_PATH,
    });

    if (oauthErr) {
      res.status(400).type('html').send(renderColabOAuthCallbackHtml(false, oauthErr));
      return;
    }

    if (!code || !consumeColabOAuthState(state, cookieNonce)) {
      res
        .status(400)
        .type('html')
        .send(renderColabOAuthCallbackHtml(false, 'Invalid or expired OAuth state token.'));
      return;
    }

    try {
      const tokens = await exchangeColabOAuthCode(code);
      const sessionId = crypto.randomBytes(32).toString('hex');
      saveColabSessionToken(sessionId, tokens.accessToken, tokens.refreshToken);
      res.cookie(COLAB_SESSION_COOKIE_NAME, sessionId, SESSION_COOKIE_OPTIONS);
      res.status(200).type('html').send(renderColabOAuthCallbackHtml(true));
    } catch (err: unknown) {
      res
        .status(500)
        .type('html')
        .send(
          renderColabOAuthCallbackHtml(
            false,
            err instanceof Error ? err.message : 'Token exchange failed.'
          )
        );
    }
  };

  router.get('/api/auth/colab/callback', handleCallback);
  router.get('/api/auth/colab/callback/', handleCallback);

  // Disconnect session (validates Origin header on cookie-authenticated mutation)
  router.post('/api/auth/colab/disconnect', colabLimiter, (req: Request, res: Response) => {
    if (!isAllowedColabMutationOrigin(req.headers.origin, req.headers.host)) {
      res.status(403).json({ error: 'Forbidden origin for session disconnect.' });
      return;
    }
    const sessionId =
      typeof req.cookies?.[COLAB_SESSION_COOKIE_NAME] === 'string'
        ? req.cookies[COLAB_SESSION_COOKIE_NAME]
        : undefined;
    deleteColabSessionToken(sessionId);
    res.clearCookie(COLAB_SESSION_COOKIE_NAME, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      path: '/',
    });
    res.json({ ok: true, connected: false });
  });

  // Heavy GPU / Headless Blender Cycles job dispatch -> Colab MCP (or clean local WebGPU fallback)
  router.post('/api/colab/render', colabLimiter, (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      gpuRuntime?: string;
      productId?: string;
      samples?: number;
      width?: number;
      height?: number;
      fps?: number;
      sceneCount?: number;
    };

    const sessionId =
      typeof req.cookies?.[COLAB_SESSION_COOKIE_NAME] === 'string'
        ? req.cookies[COLAB_SESSION_COOKIE_NAME]
        : undefined;
    const accessToken = getColabSessionToken(sessionId);

    // If a cookie-authenticated session is present, verify Origin to defend against cross-site CSRF
    if (accessToken && req.headers.origin && !isAllowedColabMutationOrigin(req.headers.origin, req.headers.host)) {
      res.status(403).json({ error: 'Forbidden origin for Colab GPU render dispatch.' });
      return;
    }

    const vault = readVaultHierarchy();
    const active = vaultSelectionToCompanyWorkspace(vault, body.productId);
    const gpuRuntime = normalizeGpuRuntime(body.gpuRuntime);

    const job = startColabRenderJob({
      accessToken,
      gpuRuntime,
      productName: active.product.name,
      primaryHex: active.subBrand.primaryHex,
      samples: Number(body.samples) || 128,
      width: Number(body.width) || 1080,
      height: Number(body.height) || 1920,
      fps: Number(body.fps) || 30,
      sceneCount: Number(body.sceneCount) || 6,
    });

    res.status(202).json({
      ok: true,
      jobId: job.id,
      gpuRuntime: job.gpuRuntime,
      executionMode: job.executionMode,
      streamUrl: `/api/colab/jobs/${job.id}/stream`,
    });
  });

  // SSE stream for live Colab MCP / Blender Cycles GPU logs
  router.get('/api/colab/jobs/:jobId/stream', (req: Request, res: Response) => {
    const jobId = String(req.params.jobId || '').trim();
    if (!UUID_V4_RE.test(jobId)) {
      res.status(400).json({ error: 'Invalid job ID.' });
      return;
    }

    const job = getColabRenderJob(jobId);
    if (!job) {
      res.status(404).json({ error: 'Colab render job not found.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const writeEvent = (ev: ColabRenderJobEvent) => {
      res.write(`data: ${JSON.stringify(ev)}\n\n`);
    };

    for (const existing of job.logs) {
      writeEvent(existing);
    }

    if (job.status === 'completed' || job.status === 'failed') {
      res.end();
      return;
    }

    const onEvent = (ev: ColabRenderJobEvent) => {
      writeEvent(ev);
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
      job.emitter.off('event', onEvent);
    };

    job.emitter.on('event', onEvent);
    req.on('close', cleanup);
  });

  return router;
}
