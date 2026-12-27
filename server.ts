import 'dotenv/config';
import cookieParser from 'cookie-parser';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  bootstrapLocalDataFromExamples,
  readPersistedBrandKit,
} from './src/server/dataStore';
import {
  getFfmpegState,
  probeRealFfmpegBinary,
  setFfmpegState,
} from './src/server/mediaStore';
import { getAuth0OrgConfig } from './src/server/adapters/auth0OrgAdapter';
import { getColabOAuthConfig } from './src/server/adapters/colabMcpAdapter';
import { runActiveConnectionTests } from './src/server/adapters/connectionTester';
import { isE2bConfigured } from './src/server/adapters/e2bAdapter';
import { isNimbleConfigured } from './src/server/adapters/nimbleAdapter';
import { getS3StorageConfig } from './src/server/adapters/storageAdapter';
import { isTelnyxConfigured } from './src/server/adapters/telnyxVoiceAdapter';
import {
  hydrateVaultFromYandexPostgres,
  isVoyageConfigured,
  isYandexPostgresConfigured,
  readVaultHierarchy,
} from './src/server/adapters/vaultStoreAdapter';
import { createBackgroundJobsRouter } from './src/server/routes/backgroundJobs';
import { createBrandRouter } from './src/server/routes/brand';
import { createColabRouter } from './src/server/routes/colab';
import { createDirectRouter } from './src/server/routes/direct';
import { createDirectorChatRouter } from './src/server/routes/directorChat';
import { createMediaRouter } from './src/server/routes/media';
import { createTrendsRouter } from './src/server/routes/trends';
import { createTtsRouter } from './src/server/routes/tts';
import { createVaultRouter } from './src/server/routes/vault';
import { createVoiceRouter } from './src/server/routes/voice';
import { createWorkspaceRouter } from './src/server/routes/workspace';
import { createCorsMiddleware, createIpRateLimiter } from './src/server/security';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const LARGE_JSON_ROUTES = new Set([
  '/api/render-server/start',
  '/api/render-server/chunk',
  '/api/brand-kit/assets',
  '/api/brand-kit',
  '/api/vault/assets',
  '/api/voice/stt',
  '/api/vlm-critique',
]);

let initPromise: Promise<void> | null = null;

function ensureServerInitialized(): Promise<void> {
  if (!initPromise) {
    initPromise = (async () => {
      try {
        const ffmpegProbe = await probeRealFfmpegBinary();
        setFfmpegState(ffmpegProbe);
      } catch {
        // Non-fatal in serverless containers without ffmpeg binary
      }
      bootstrapLocalDataFromExamples();
      readPersistedBrandKit();
      readVaultHierarchy();
      // Best-effort non-blocking hydration from Yandex PostgreSQL when configured
      void hydrateVaultFromYandexPostgres();
    })();
  }
  return initPromise;
}

export const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

// Dev-friendly CORS (or explicit ALLOWED_ORIGINS in prod) & HttpOnly SameSite=None cookies
app.use(createCorsMiddleware());
app.use(cookieParser());

// Ensure one-time bootstrap completes before API routes execute (safe on Vercel serverless + local dev)
app.use('/api', (_req, _res, next) => {
  void ensureServerInitialized().then(() => next(), () => next());
});

// Scoped JSON payload limits: 36mb only on binary/image upload routes, 2mb default elsewhere
const largeJsonParser = express.json({ limit: '36mb' });
const defaultJsonParser = express.json({ limit: '2mb' });
app.use((req, res, next) => {
  if (
    LARGE_JSON_ROUTES.has(req.path) ||
    req.path.startsWith('/api/workspaces') ||
    req.path.startsWith('/api/vault')
  ) {
    largeJsonParser(req, res, next);
    return;
  }
  defaultJsonParser(req, res, next);
});

// Boolean-only health endpoint — NEVER returns key prefixes, lengths, or raw process.env values
app.get('/api/health', (_req: Request, res: Response) => {
  const colabCfg = getColabOAuthConfig();
  res.json({
    ok: true,
    runtime: process.env.VERCEL ? 'vercel_serverless' : 'node_server',
    configured: {
      gemini: Boolean(process.env.GEMINI_API_KEY?.trim()),
      e2b: isE2bConfigured(),
      nimble: isNimbleConfigured(),
      telnyx: isTelnyxConfigured(),
      voyage: isVoyageConfigured(),
      yandexS3: getS3StorageConfig().configured,
      yandexPostgres: isYandexPostgresConfigured(),
      ffmpeg: getFfmpegState().available,
      colabMcp: colabCfg.configured,
      colabDormant: colabCfg.dormant,
      colabQuotaProject: Boolean(colabCfg.quotaProject),
      auth0: getAuth0OrgConfig().configured,
    },
  });
});

// Rate-limited live provider connection test endpoint for Settings drawer & Health Diagnostics
const connTestLimiter = createIpRateLimiter({
  windowMs: 60_000,
  maxRequests: 15,
  label: 'connection test',
});
app.post('/api/connections/test', connTestLimiter, async (_req: Request, res: Response) => {
  try {
    const report = await runActiveConnectionTests();
    res.json({ ok: true, ...report });
  } catch {
    res.status(500).json({ ok: false, error: 'Connection test could not complete.' });
  }
});

// Mount modular API routers
app.use(createColabRouter());
app.use(createBackgroundJobsRouter());
app.use(createVaultRouter());
app.use(createWorkspaceRouter());
app.use(createBrandRouter());
app.use(createDirectorChatRouter());
app.use(createDirectRouter());
app.use(createTrendsRouter());
app.use(createVoiceRouter());
app.use(createTtsRouter());
app.use(createMediaRouter());

// Global JSON error handler so unhandled route failures never return raw HTML or crash serverless invocations
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const message =
    err instanceof Error ? err.message : String(err || 'Internal server error.');
  if (!res.headersSent) {
    res.status(500).json({ ok: false, error: message });
  }
});

function resolveDistDir(): string {
  const candidates = [
    path.resolve(__dirname, 'dist'),
    path.resolve(__dirname, '..', 'dist'),
    path.resolve(process.cwd(), 'dist'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'index.html'))) {
      return dir;
    }
  }
  return candidates[0];
}

async function startLocalServer() {
  await ensureServerInitialized();

  const isProd = process.env.NODE_ENV === 'production';

  if (!process.env.VERCEL && !isProd) {
    // Dev only: dynamically load Vite middleware (explicit hmr: false avoids iframe WS errors)
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: false,
        watch: null,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = resolveDistDir();
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath, { index: 'index.html', maxAge: '1h' }));
      app.get('*', (req: Request, res: Response) => {
        if (req.path.startsWith('/api/')) {
          res.status(404).json({ ok: false, error: `API route not found: ${req.path}` });
          return;
        }
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  if (!process.env.VERCEL) {
    const port = Number(process.env.PORT) || (isProd ? 8080 : 3000);
    const server = app.listen(port, '0.0.0.0', () => {
      console.log(`PulseCut Studio Hybrid Cinema server listening on http://0.0.0.0:${port}`);
    });
    const shutdown = () => {
      server.close(() => process.exit(0));
    };
    process.once('SIGTERM', shutdown);
    process.once('SIGINT', shutdown);
  }
}

const isDirectEntry =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (!process.env.VERCEL && process.env.PULSECUT_NO_LISTEN !== '1' && isDirectEntry) {
  void startLocalServer();
}

export default app;
