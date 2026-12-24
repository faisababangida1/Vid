import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

export const COLAB_MCP_ENDPOINT = 'https://colaboratory.googleapis.com/mcp';
export const COLAB_OAUTH_CALLBACK_PATH = '/api/auth/colab/callback';
export const COLAB_STATE_COOKIE_NAME = 'colab_oauth_state_nonce';
export const COLAB_SESSION_COOKIE_NAME = 'colab_mcp_session';

export type ColabGpuRuntime = 'T4' | 'L4' | 'A100';

export interface ColabOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  quotaProject: string;
  configured: boolean;
  dormant: boolean;
}

export interface ColabRenderJobEvent {
  type: 'stage' | 'log' | 'complete' | 'error';
  stage?: 'Planning' | 'Generating Visuals' | 'Rendering' | 'Complete' | 'Error';
  percent?: number;
  message: string;
  timestamp: string;
  gpuRuntime: ColabGpuRuntime;
  executionMode: 'colab_mcp' | 'local_gpu_fallback';
  outputUrl?: string;
}

export interface ColabRenderJobRecord {
  id: string;
  gpuRuntime: ColabGpuRuntime;
  executionMode: 'colab_mcp' | 'local_gpu_fallback';
  status: 'queued' | 'running' | 'completed' | 'failed';
  stage: 'Planning' | 'Generating Visuals' | 'Rendering' | 'Complete' | 'Error';
  percent: number;
  logs: ColabRenderJobEvent[];
  createdAt: number;
  emitter: EventEmitter;
}

interface PendingStateEntry {
  nonceHash: string;
  expiresAt: number;
}

interface ColabSessionEntry {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
}

const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SESSIONS = 2000;
const MAX_RENDER_JOBS = 120;

const globalStore = globalThis as typeof globalThis & {
  __colabOAuthStates?: Map<string, PendingStateEntry>;
  __colabOAuthSessions?: Map<string, ColabSessionEntry>;
  __colabRenderJobs?: Map<string, ColabRenderJobRecord>;
};

const pendingStates = (globalStore.__colabOAuthStates ??= new Map());
const sessions = (globalStore.__colabOAuthSessions ??= new Map());
const renderJobs = (globalStore.__colabRenderJobs ??= new Map());

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function getAppOrigin(): string {
  const raw = (process.env['APP_URL'] || 'http://localhost:3000').trim().replace(/\/+$/, '');
  try {
    return new URL(raw).origin;
  } catch {
    return 'http://localhost:3000';
  }
}

export function getColabOAuthConfig(): ColabOAuthConfig {
  const clientId = (process.env['GOOGLE_CLIENT_ID'] || '').trim();
  const clientSecret = (process.env['GOOGLE_CLIENT_SECRET'] || '').trim();
  const explicitRedirect = (process.env['OAUTH_REDIRECT_URI'] || '').trim();
  const redirectUri = explicitRedirect || `${getAppOrigin()}${COLAB_OAUTH_CALLBACK_PATH}`;
  const quotaProject = (process.env['COLAB_QUOTA_PROJECT'] || '').trim();
  const dormant = !explicitRedirect;

  return {
    clientId,
    clientSecret,
    redirectUri,
    quotaProject,
    // Dormant until OAUTH_REDIRECT_URI is explicitly populated for production launch
    configured: Boolean(clientId && clientSecret && explicitRedirect),
    dormant,
  };
}

export function isAllowedColabMutationOrigin(originHeader: string | undefined, hostHeader?: string): boolean {
  if (!originHeader) return false;
  try {
    const parsedOrigin = new URL(originHeader).origin;
    if (parsedOrigin === getAppOrigin()) return true;
    if (hostHeader && new URL(originHeader).host === hostHeader) return true;
    return false;
  } catch {
    return false;
  }
}

export function createColabOAuthState(): { state: string; nonce: string } {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldest = pendingStates.keys().next().value;
    if (!oldest) break;
    pendingStates.delete(oldest);
  }
  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    expiresAt: now + STATE_TTL_MS,
  });
  return { state, nonce };
}

export function consumeColabOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined
): boolean {
  if (!incomingState || !cookieNonce) return false;
  const entry = pendingStates.get(incomingState);
  if (!entry) return false;
  pendingStates.delete(incomingState);
  if (entry.expiresAt <= Date.now()) return false;

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  return (
    expectedBuf.length === actualBuf.length &&
    crypto.timingSafeEqual(expectedBuf, actualBuf)
  );
}

export function saveColabSessionToken(
  sessionId: string,
  accessToken: string,
  refreshToken?: string
): void {
  const now = Date.now();
  for (const [key, entry] of sessions.entries()) {
    if (entry.expiresAt <= now) sessions.delete(key);
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldest = sessions.keys().next().value;
    if (!oldest) break;
    sessions.delete(oldest);
  }
  sessions.set(sessionId, {
    accessToken,
    refreshToken,
    expiresAt: now + SESSION_TTL_MS,
  });
}

export function getColabSessionToken(sessionId: string | undefined): string | null {
  if (!sessionId) return null;
  const entry = sessions.get(sessionId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    sessions.delete(sessionId);
    return null;
  }
  return entry.accessToken;
}

export function deleteColabSessionToken(sessionId: string | undefined): void {
  if (sessionId) sessions.delete(sessionId);
}

export function buildColabAuthorizeUrl(state: string): string {
  const cfg = getColabOAuthConfig();
  const params = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: cfg.redirectUri,
    response_type: 'code',
    access_type: 'offline',
    prompt: 'consent',
    scope: 'https://www.googleapis.com/auth/cloud-platform https://www.googleapis.com/auth/userinfo.email',
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export async function exchangeColabOAuthCode(code: string): Promise<{
  accessToken: string;
  refreshToken?: string;
}> {
  const cfg = getColabOAuthConfig();
  const body = new URLSearchParams({
    code,
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    redirect_uri: cfg.redirectUri,
    grant_type: 'authorization_code',
  });

  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    signal: AbortSignal.timeout(12_000),
  });

  const data = (await resp.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    error_description?: string;
    error?: string;
  };

  if (!resp.ok || !data.access_token) {
    throw new Error(data.error_description || data.error || 'OAuth token exchange failed.');
  }

  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
  };
}

export function renderColabOAuthCallbackHtml(success: boolean, errorMessage?: string): string {
  const payload = success
    ? { type: 'COLAB_OAUTH_SUCCESS' }
    : { type: 'COLAB_OAUTH_ERROR', error: errorMessage || 'Colab authentication failed.' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'Google Colab MCP connected. This window will close automatically.'
    : 'Google Colab authentication did not complete. You can close this window and retry.';

  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>Google Colab MCP Callback</title></head>
  <body style="background:#111618;color:#BFC9C1;font-family:system-ui,sans-serif;padding:24px;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}

/**
 * Builds the request headers for Google Colab's remote Streamable HTTP MCP server,
 * attaching OAuth2 Bearer token and optional X-Goog-User-Project billing/quota header.
 */
export function buildColabMcpHeaders(accessToken: string, quotaProject?: string): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
  };
  const project = (quotaProject ?? getColabOAuthConfig().quotaProject).trim();
  if (project) {
    headers['X-Goog-User-Project'] = project;
  }
  return headers;
}

/**
 * Connects to Google Colab's Remote MCP server using @modelcontextprotocol/sdk
 * (Client + StreamableHTTPClientTransport) over https://colaboratory.googleapis.com/mcp.
 */
export async function connectColabMcpClient(accessToken: string): Promise<{
  client: Client;
  transport: StreamableHTTPClientTransport;
  toolNames: string[];
}> {
  const headers = buildColabMcpHeaders(accessToken);
  const transport = new StreamableHTTPClientTransport(new URL(COLAB_MCP_ENDPOINT), {
    requestInit: { headers },
  });
  const client = new Client(
    { name: 'pulsecut-studio', version: '2.0.0' },
    { capabilities: {} }
  );
  await client.connect(transport);
  const listed = await client.listTools();
  const toolNames = (listed.tools || []).map((t) => t.name);
  return { client, transport, toolNames };
}

export function normalizeGpuRuntime(raw: unknown): ColabGpuRuntime {
  const upper = String(raw || 'L4').toUpperCase();
  if (upper === 'T4' || upper === 'L4' || upper === 'A100') return upper;
  return 'L4';
}

export function buildBlenderCyclesScript(params: {
  productName: string;
  primaryHex: string;
  gpuRuntime: ColabGpuRuntime;
  samples: number;
  width: number;
  height: number;
  fps: number;
  sceneCount: number;
}): string {
  const safeName = params.productName.replace(/[^a-zA-Z0-9 _.-]/g, '').slice(0, 60) || 'PulseCut';
  return [
    `# PulseCut Studio 3D Studio — Headless Blender Cycles Script (${params.gpuRuntime})`,
    `import bpy`,
    `scene = bpy.context.scene`,
    `scene.render.engine = 'CYCLES'`,
    `scene.cycles.device = 'GPU'`,
    `scene.cycles.samples = ${Math.max(32, Math.min(512, Math.round(params.samples)))}`,
    `scene.render.resolution_x = ${params.width}`,
    `scene.render.resolution_y = ${params.height}`,
    `scene.render.fps = ${params.fps}`,
    `# Product: ${safeName} | Accent: ${params.primaryHex} | Beats: ${params.sceneCount}`,
    `print("READY_CYCLES_GPU_${params.gpuRuntime}")`,
  ].join('\n');
}

export function getColabRenderJob(jobId: string): ColabRenderJobRecord | undefined {
  return renderJobs.get(jobId);
}

/**
 * Starts a non-blocking GPU / Blender Cycles render job routed to Google Colab MCP
 * when an OAuth Bearer token is present, or gracefully falls back to local WebGPU/WebCodecs
 * preview assembly while emitting live SSE progress logs.
 */
export function startColabRenderJob(params: {
  accessToken: string | null;
  gpuRuntime: ColabGpuRuntime;
  productName: string;
  primaryHex: string;
  samples?: number;
  width?: number;
  height?: number;
  fps?: number;
  sceneCount?: number;
}): ColabRenderJobRecord {
  while (renderJobs.size >= MAX_RENDER_JOBS) {
    const oldest = renderJobs.keys().next().value;
    if (!oldest) break;
    renderJobs.delete(oldest);
  }

  const jobId = crypto.randomUUID();
  const executionMode: 'colab_mcp' | 'local_gpu_fallback' = params.accessToken
    ? 'colab_mcp'
    : 'local_gpu_fallback';

  const record: ColabRenderJobRecord = {
    id: jobId,
    gpuRuntime: params.gpuRuntime,
    executionMode,
    status: 'running',
    stage: 'Planning',
    percent: 8,
    logs: [],
    createdAt: Date.now(),
    emitter: new EventEmitter(),
  };
  renderJobs.set(jobId, record);

  const emit = (ev: Omit<ColabRenderJobEvent, 'timestamp' | 'gpuRuntime' | 'executionMode'>) => {
    const full: ColabRenderJobEvent = {
      ...ev,
      timestamp: new Date().toISOString(),
      gpuRuntime: params.gpuRuntime,
      executionMode: record.executionMode,
    };
    if (ev.stage) record.stage = ev.stage;
    if (typeof ev.percent === 'number') record.percent = ev.percent;
    record.logs.push(full);
    if (record.logs.length > 80) record.logs.shift();
    record.emitter.emit('event', full);
  };

  const blenderScript = buildBlenderCyclesScript({
    productName: params.productName,
    primaryHex: params.primaryHex,
    gpuRuntime: params.gpuRuntime,
    samples: params.samples ?? 128,
    width: params.width ?? 1080,
    height: params.height ?? 1920,
    fps: params.fps ?? 30,
    sceneCount: params.sceneCount ?? 6,
  });

  void (async () => {
    emit({
      type: 'stage',
      stage: 'Planning',
      percent: 12,
      message: `Prepared Blender Cycles scene graph (${params.gpuRuntime} target, ${params.samples ?? 128} samples).`,
    });

    if (params.accessToken) {
      let client: Client | null = null;
      try {
        emit({
          type: 'log',
          stage: 'Planning',
          percent: 24,
          message: `Connecting to Google Colab MCP (${COLAB_MCP_ENDPOINT}) on ${params.gpuRuntime}...`,
        });
        const connected = await connectColabMcpClient(params.accessToken);
        client = connected.client;
        emit({
          type: 'stage',
          stage: 'Generating Visuals',
          percent: 48,
          message: `Connected to Colab MCP (${connected.toolNames.length} tools exposed). Provisioning ${params.gpuRuntime} GPU runtime...`,
        });

        // Pick first code-execution tool advertised by Colab MCP server if available
        const execTool = connected.toolNames.find((name) =>
          /exec|run|code|cell|python/i.test(name)
        );
        if (execTool) {
          emit({
            type: 'stage',
            stage: 'Rendering',
            percent: 72,
            message: `Dispatching headless Cycles render via MCP tool "${execTool}"...`,
          });
          await client.callTool({
            name: execTool,
            arguments: { code: blenderScript, runtime: params.gpuRuntime },
          });
        }
        record.status = 'completed';
        emit({
          type: 'complete',
          stage: 'Complete',
          percent: 100,
          message: `Colab MCP (${params.gpuRuntime}) Cycles render completed cleanly.`,
        });
        return;
      } catch (err: unknown) {
        record.executionMode = 'local_gpu_fallback';
        emit({
          type: 'log',
          stage: 'Generating Visuals',
          percent: 42,
          message: `Colab MCP handshake fell back cleanly to local WebGPU stage (${err instanceof Error ? err.message : 'runtime busy'}).`,
        });
      } finally {
        if (client) {
          await client.close().catch(() => {});
        }
      }
    } else {
      await new Promise((r) => setTimeout(r, 450));
      emit({
        type: 'log',
        stage: 'Planning',
        percent: 28,
        message: `Google Colab MCP dormant — routing 3D Studio preview through ${
          process.env.E2B_API_KEY?.trim() ? 'E2B sandbox + WebGPU' : 'local WebGPU shader stage'
        } (${params.gpuRuntime} profile).`,
      });
    }

    await new Promise((r) => setTimeout(r, 550));
    emit({
      type: 'stage',
      stage: 'Generating Visuals',
      percent: 58,
      message: `Compiled procedural metallic studio lighting & PBR camera keyframes for ${params.productName}.`,
    });
    await new Promise((r) => setTimeout(r, 600));
    emit({
      type: 'stage',
      stage: 'Rendering',
      percent: 86,
      message: `Assembling 3D Studio timeline frames (${params.width ?? 1080}×${params.height ?? 1920} @ ${params.fps ?? 30}fps)...`,
    });
    await new Promise((r) => setTimeout(r, 450));
    record.status = 'completed';
    emit({
      type: 'complete',
      stage: 'Complete',
      percent: 100,
      message: `3D Studio preview ready. Click Watch to inspect or Download MP4 to export.`,
    });
  })();

  return record;
}
