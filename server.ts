import 'dotenv/config';
import cookieParser from 'cookie-parser';
import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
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
import { isE2bConfigured } from './src/server/adapters/e2bAdapter';
import { isMongoConfigured, isVoyageConfigured, readVaultHierarchy } from './src/server/adapters/mongoVaultAdapter';
import { isNimbleConfigured } from './src/server/adapters/nimbleAdapter';
import { isRunwareConfigured } from './src/server/adapters/runwareAdapter';
import { getS3StorageConfig } from './src/server/adapters/storageAdapter';
import { isTelnyxConfigured } from './src/server/adapters/telnyxVoiceAdapter';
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
import { createCorsMiddleware, parseAllowedOrigins } from './src/server/security';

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

async function startServer() {
  const ffmpegProbe = await probeRealFfmpegBinary();
  setFfmpegState(ffmpegProbe);

  // Auto-bootstrap local data/workspaces.json, data/brand-kit.json & data/vault.json from *.example.json
  bootstrapLocalDataFromExamples();
  readPersistedBrandKit();
  readVaultHierarchy();

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Strict CORS allowlist & cookie parsing for HttpOnly SameSite=None Colab OAuth sessions
  app.use(createCorsMiddleware());
  app.use(cookieParser());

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
      configured: {
        gemini: Boolean(process.env.GEMINI_API_KEY?.trim()),
        runware: isRunwareConfigured(),
        s3Storage: getS3StorageConfig().configured,
        mongodb: isMongoConfigured(),
        voyage: isVoyageConfigured(),
        nimble: isNimbleConfigured(),
        e2b: isE2bConfigured(),
        telnyx: isTelnyxConfigured(),
        auth0: getAuth0OrgConfig().configured,
        colabMcp: colabCfg.configured,
        colabQuotaProject: Boolean(colabCfg.quotaProject),
        ffmpeg: getFfmpegState().available,
        corsRestricted: parseAllowedOrigins(process.env.ALLOWED_ORIGINS).size > 0,
      },
    });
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

  // Serve Vite dev middleware or production static build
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
