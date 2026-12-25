import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Check,
  Copy,
  Cpu,
  ExternalLink,
  Link2,
  Loader2,
  Unlink,
  X,
} from 'lucide-react';
import type { ColabGpuRuntime } from '../server/adapters/colabMcpAdapter';
import type { ConnectionProbeResult } from '../server/adapters/connectionTester';
import { safeFetchJson } from '../utils/safeFetchJson';

interface HealthStatusPayload {
  ok?: boolean;
  configured?: {
    gemini?: boolean;
    e2b?: boolean;
    nimble?: boolean;
    telnyx?: boolean;
    voyage?: boolean;
    yandexS3?: boolean;
    yandexPostgres?: boolean;
    ffmpeg?: boolean;
    colabMcp?: boolean;
    colabDormant?: boolean;
    colabQuotaProject?: boolean;
    auth0?: boolean;
  };
}

interface ColabStatusPayload {
  ok?: boolean;
  configured?: boolean;
  dormant?: boolean;
  connected?: boolean;
  hasQuotaProject?: boolean;
  callbackPath?: string;
  callbackUrl?: string;
  endpoint?: string;
  supportedGpus?: ColabGpuRuntime[];
}

interface ConnectionTestResponse {
  ok?: boolean;
  checkedAt?: string;
  results?: ConnectionProbeResult[];
  error?: string;
}

interface SettingsConnectionsDrawerProps {
  open: boolean;
  onClose: () => void;
  selectedGpu: ColabGpuRuntime;
  onSelectGpu: (gpu: ColabGpuRuntime) => void;
  onColabStatusChanged?: (connected: boolean) => void;
}

export const SettingsConnectionsDrawer: React.FC<SettingsConnectionsDrawerProps> = ({
  open,
  onClose,
  selectedGpu,
  onSelectGpu,
  onColabStatusChanged,
}) => {
  const [health, setHealth] = useState<HealthStatusPayload['configured'] | null>(null);
  const [colabStatus, setColabStatus] = useState<ColabStatusPayload | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [copiedCallback, setCopiedCallback] = useState(false);
  const [testingConnections, setTestingConnections] = useState(false);
  const [testError, setTestError] = useState<string | null>(null);
  const [probeResults, setProbeResults] = useState<Record<string, ConnectionProbeResult>>({});
  const [lastTestedAt, setLastTestedAt] = useState<string | null>(null);
  const popupRef = useRef<Window | null>(null);

  const exactCallbackUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/auth/colab/callback`
      : colabStatus?.callbackUrl || '/api/auth/colab/callback';

  const refreshStatuses = useCallback(async () => {
    const [healthRes, colabRes] = await Promise.all([
      safeFetchJson<HealthStatusPayload>('/api/health', { method: 'GET' }),
      safeFetchJson<ColabStatusPayload>('/api/auth/colab/status', {
        method: 'GET',
        credentials: 'include',
      }),
    ]);
    if (healthRes.ok && healthRes.data?.configured) {
      setHealth(healthRes.data.configured);
    }
    if (colabRes.ok && colabRes.data) {
      setColabStatus(colabRes.data);
      onColabStatusChanged?.(Boolean(colabRes.data.connected));
    }
  }, [onColabStatusChanged]);

  useEffect(() => {
    if (!open) return;
    void refreshStatuses();
  }, [open, refreshStatuses]);

  // Listen strictly for exact same-origin OAuth popup completion messages
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (popupRef.current && event.source && event.source !== popupRef.current) return;
      const data = event.data as { type?: string; error?: string } | null;
      if (!data?.type) return;
      if (data.type === 'COLAB_OAUTH_SUCCESS') {
        setConnecting(false);
        setAuthNotice('Google Colab Remote MCP connected.');
        void refreshStatuses();
      } else if (data.type === 'COLAB_OAUTH_ERROR') {
        setConnecting(false);
        setAuthNotice(data.error || 'Google Colab sign-in did not complete.');
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [refreshStatuses]);

  const handleTestConnections = async () => {
    setTestingConnections(true);
    setTestError(null);
    const res = await safeFetchJson<ConnectionTestResponse>('/api/connections/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    setTestingConnections(false);
    if (!res.ok || !Array.isArray(res.data?.results)) {
      setTestError(res.data?.error || res.error || 'Connection test request failed.');
      return;
    }
    const map: Record<string, ConnectionProbeResult> = {};
    for (const item of res.data.results) {
      map[item.id] = item;
    }
    setProbeResults(map);
    setLastTestedAt(res.data.checkedAt || new Date().toISOString());
    void refreshStatuses();
  };

  const handleCopyCallbackUrl = async () => {
    let ok = false;
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(exactCallbackUrl);
        ok = true;
      } catch {
        ok = false;
      }
    }
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = exactCallbackUrl;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        ok = true;
      } catch {
        ok = false;
      }
    }
    if (ok) {
      setCopiedCallback(true);
      setTimeout(() => setCopiedCallback(false), 2000);
    }
  };

  const handleConnectColab = async () => {
    setConnecting(true);
    setAuthNotice(null);
    const res = await safeFetchJson<{ ok?: boolean; url?: string; error?: string }>(
      '/api/auth/colab',
      { method: 'GET', credentials: 'include' }
    );
    if (!res.ok || !res.data?.url) {
      setConnecting(false);
      setAuthNotice(
        res.data?.error ||
          res.error ||
          'Google Colab MCP stays dormant until OAUTH_REDIRECT_URI is configured at launch.'
      );
      return;
    }

    const popup = window.open(res.data.url, 'colab_mcp_oauth', 'width=560,height=680');
    if (!popup) {
      setConnecting(false);
      setAuthNotice('Popup was blocked by the browser. Allow popups to connect Google Colab.');
      return;
    }
    popupRef.current = popup;

    const timer = window.setInterval(() => {
      if (popup.closed) {
        window.clearInterval(timer);
        popupRef.current = null;
        setConnecting(false);
        void refreshStatuses();
      }
    }, 500);
  };

  const handleDisconnectColab = async () => {
    setAuthNotice(null);
    const res = await safeFetchJson<{ ok?: boolean }>('/api/auth/colab/disconnect', {
      method: 'POST',
      credentials: 'include',
    });
    if (res.ok) {
      setAuthNotice('Disconnected Google Colab MCP session.');
      void refreshStatuses();
    }
  };

  if (!open) return null;

  const activeEngineRows: Array<{
    id: ConnectionProbeResult['id'];
    label: string;
    role: string;
    configured: boolean;
  }> = [
    {
      id: 'gemini',
      label: 'Gemini API',
      role: 'Directing, Omni Video, Nano Banana & TTS',
      configured: Boolean(health?.gemini),
    },
    {
      id: 'yandex_postgres',
      label: 'Yandex PostgreSQL',
      role: 'Multi-Brand Vault & Taste Memory DB',
      configured: Boolean(health?.yandexPostgres),
    },
    {
      id: 'yandex_s3',
      label: 'Yandex S3 Storage',
      role: 'ru-central1 Brand Asset Hosting',
      configured: Boolean(health?.yandexS3),
    },
    {
      id: 'voyage',
      label: 'Voyage AI',
      role: 'voyage-3.5-lite Semantic Taste Vectors',
      configured: Boolean(health?.voyage),
    },
    {
      id: 'e2b',
      label: 'E2B Cloud Sandboxes',
      role: 'CPU Sandbox (yt-dlp, FFmpeg, Assembly)',
      configured: Boolean(health?.e2b),
    },
    {
      id: 'nimble',
      label: 'Nimble Trend Radar',
      role: 'Live Viral Hook Intelligence',
      configured: Boolean(health?.nimble),
    },
    {
      id: 'telnyx',
      label: 'Telnyx Voice AI',
      role: 'Voice Director STT & Speech',
      configured: Boolean(health?.telnyx),
    },
  ];

  const colabIsDormant = Boolean(colabStatus?.dormant ?? health?.colabDormant ?? !colabStatus?.configured);

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/65 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Studio Settings and Cloud Connections"
      data-testid="settings-drawer"
    >
      <div className="w-full max-w-md h-full bg-[#182023] border-l border-[#BFC9C1]/12 flex flex-col overflow-hidden text-[#BFC9C1]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#BFC9C1]/10 flex items-center justify-between shrink-0">
          <div>
            <h2 className="font-display text-base font-semibold text-[#E6EDE8]">
              Settings &amp; Connections
            </h2>
            <p className="text-xs text-[#6E7E7B] mt-0.5">
              Live status probes only · secrets remain strictly server-side
            </p>
          </div>
          <button
            type="button"
            aria-label="Close Settings"
            onClick={onClose}
            className="w-9 h-9 rounded-lg hover:bg-[#1E282C] inline-flex items-center justify-center text-[#6E7E7B] hover:text-[#E6EDE8] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {/* GROUP 1: Active Studio Engine */}
          <section data-testid="active-studio-engine-section" className="space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[#E6EDE8]">Active Studio Engine</h3>
                <p className="text-xs text-[#6E7E7B]">
                  Core cloud providers with automatic local fallbacks
                </p>
              </div>
              <button
                type="button"
                data-testid="test-connections-btn"
                disabled={testingConnections}
                onClick={() => void handleTestConnections()}
                className="h-8 px-3 rounded-lg btn-ember text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 shrink-0"
              >
                {testingConnections ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Testing…</span>
                  </>
                ) : (
                  <>
                    <Activity className="w-3.5 h-3.5" />
                    <span>Test Connections</span>
                  </>
                )}
              </button>
            </div>

            {testError && (
              <p className="text-xs text-[#F87171] bg-[#111618] border border-[#F87171]/30 rounded-lg px-3 py-2">
                {testError}
              </p>
            )}

            <div className="divide-y divide-[#BFC9C1]/8 border-y border-[#BFC9C1]/10">
              {activeEngineRows.map((row) => {
                const probe = probeResults[row.id];
                const isMissingGeminiKey = row.id === 'gemini' && !row.configured && !probe;
                const statusLabel = probe
                  ? probe.status === 'ok'
                    ? `Connected · ${probe.latencyMs}ms`
                    : probe.status === 'error'
                      ? 'Failed'
                      : 'Local Fallback'
                  : isMissingGeminiKey
                    ? 'Missing Key'
                    : row.configured
                      ? 'Configured'
                      : 'Local Fallback';

                const statusClass = probe
                  ? probe.status === 'ok'
                    ? 'text-[#34D399]'
                    : probe.status === 'error'
                      ? 'text-[#F87171]'
                      : 'text-[#6E7E7B]'
                  : isMissingGeminiKey
                    ? 'text-[#F87171]'
                    : row.configured
                      ? 'text-[#FF9E6D]'
                      : 'text-[#6E7E7B]';

                return (
                  <div
                    key={row.id}
                    data-testid={`connection-row-${row.id}`}
                    className="py-2.5 space-y-1 text-xs"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="font-medium text-[#E6EDE8] truncate">{row.label}</div>
                        <div className="text-[11px] text-[#6E7E7B] truncate">{row.role}</div>
                      </div>
                      <span
                        data-testid={`connection-status-${row.id}`}
                        className={`font-mono text-[11px] shrink-0 ${statusClass}`}
                      >
                        {statusLabel}
                      </span>
                    </div>
                    {probe ? (
                      <p
                        data-testid={`connection-detail-${row.id}`}
                        className={`text-[11px] leading-snug break-words ${
                          probe.status === 'error'
                            ? 'text-[#F87171]/95'
                            : probe.status === 'ok'
                              ? 'text-[#34D399]/80'
                              : 'text-[#6E7E7B]'
                        }`}
                      >
                        {probe.detail}
                      </p>
                    ) : isMissingGeminiKey ? (
                      <p
                        data-testid={`connection-detail-${row.id}`}
                        className="text-[11px] leading-snug text-[#F87171]/90"
                      >
                        Missing GEMINI_API_KEY in server environment variables.
                      </p>
                    ) : null}
                  </div>
                );
              })}
            </div>

            {lastTestedAt && (
              <p className="text-[11px] font-mono text-[#6E7E7B]">
                Last live check: {new Date(lastTestedAt).toLocaleTimeString()}
              </p>
            )}
          </section>

          <hr className="border-[#BFC9C1]/10" />

          {/* GROUP 2: Ready for Launch (Dormant) */}
          <section data-testid="dormant-launch-section" className="space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-[#E6EDE8]">Ready for Launch (Dormant)</h3>
              <p className="text-xs text-[#6E7E7B]">
                Silent in dev mode · activate automatically once launch env vars are set
              </p>
            </div>

            {/* Google Colab Remote MCP */}
            <div className="p-3.5 rounded-xl bg-[#111618] border border-[#BFC9C1]/10 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[#E6EDE8]">
                    Google Colab Remote MCP
                  </div>
                  <div className="text-[11px] text-[#6E7E7B]">
                    3D Studio GPU / Blender Cycles · uses E2B / WebGPU until launch
                  </div>
                </div>
                <span
                  data-testid="colab-connection-state"
                  className={`font-mono text-[11px] shrink-0 ${
                    colabStatus?.connected
                      ? 'text-[#34D399]'
                      : colabIsDormant
                        ? 'text-[#6E7E7B]'
                        : 'text-[#FF9E6D]'
                  }`}
                >
                  {colabStatus?.connected
                    ? 'Connected'
                    : colabIsDormant
                      ? 'Dormant'
                      : 'Ready'}
                </span>
              </div>

              {/* OAuth Callback URL Copy */}
              <div className="p-2.5 rounded-lg bg-[#182023] border border-[#BFC9C1]/8 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-[#6E7E7B]">
                    OAuth Redirect URI (Post-Publish)
                  </span>
                  <button
                    type="button"
                    data-testid="copy-colab-callback-btn"
                    onClick={() => void handleCopyCallbackUrl()}
                    className="h-6 px-2 rounded bg-[#111618] hover:bg-[#1E282C] border border-[#BFC9C1]/12 text-[11px] font-medium text-[#E6EDE8] inline-flex items-center gap-1 cursor-pointer"
                  >
                    {copiedCallback ? (
                      <>
                        <Check className="w-3 h-3 text-[#FF9E6D]" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3 text-[#6E7E7B]" />
                        <span>Copy URL</span>
                      </>
                    )}
                  </button>
                </div>
                <code
                  data-testid="colab-callback-url"
                  className="block text-[11px] font-mono text-[#BFC9C1] break-all select-all"
                >
                  {exactCallbackUrl}
                </code>
              </div>

              {/* GPU Runtime Selection */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[#6E7E7B]">Preferred GPU Runtime</span>
                  <span className="font-mono text-[#BFC9C1]">{selectedGpu}</span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(['T4', 'L4', 'A100'] as ColabGpuRuntime[]).map((gpu) => {
                    const active = selectedGpu === gpu;
                    return (
                      <button
                        key={gpu}
                        type="button"
                        data-testid={`settings-gpu-${gpu}`}
                        onClick={() => onSelectGpu(gpu)}
                        className={`h-8 rounded-lg border text-xs font-mono font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                          active
                            ? 'bg-[#F4835B]/15 border-[#F4835B]/60 text-[#FFF1DC]'
                            : 'bg-[#182023] border-[#BFC9C1]/10 text-[#6E7E7B] hover:text-[#E6EDE8]'
                        }`}
                      >
                        <Cpu className="w-3 h-3" />
                        {gpu}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* OAuth Connect / Disconnect */}
              <div className="flex items-center gap-2">
                {colabStatus?.connected ? (
                  <button
                    type="button"
                    onClick={() => void handleDisconnectColab()}
                    className="flex-1 h-9 rounded-lg bg-[#182023] hover:bg-[#1E282C] border border-[#BFC9C1]/15 text-xs font-semibold text-[#E6EDE8] inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Unlink className="w-3.5 h-3.5 text-[#F4835B]" />
                    Disconnect Colab MCP
                  </button>
                ) : (
                  <button
                    type="button"
                    data-testid="connect-colab-btn"
                    disabled={connecting}
                    onClick={() => void handleConnectColab()}
                    className={`flex-1 h-9 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 ${
                      colabIsDormant
                        ? 'bg-[#182023] hover:bg-[#1E282C] border border-[#BFC9C1]/15 text-[#BFC9C1]'
                        : 'btn-ember'
                    }`}
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    <span>
                      {connecting
                        ? 'Waiting for Google Sign-In…'
                        : colabIsDormant
                          ? 'Dormant (Set OAUTH_REDIRECT_URI at Launch)'
                          : 'Connect Google Colab MCP'}
                    </span>
                    {!colabIsDormant && <ExternalLink className="w-3 h-3 opacity-75" />}
                  </button>
                )}
              </div>

              {authNotice && (
                <p
                  data-testid="colab-auth-notice"
                  className="text-xs text-[#FF9E6D] bg-[#182023] border border-[#F4835B]/25 rounded-lg px-3 py-2"
                >
                  {authNotice}
                </p>
              )}
            </div>

            {/* Auth0 Multi-Tenant Organizations */}
            <div className="p-3.5 rounded-xl bg-[#111618] border border-[#BFC9C1]/10 flex items-center justify-between gap-3 text-xs">
              <div className="min-w-0">
                <div className="font-semibold text-[#E6EDE8]">Auth0 Organizations</div>
                <div className="text-[11px] text-[#6E7E7B]">
                  Multi-tenant production sign-in · bypassed in dev until AUTH0_DOMAIN &amp; AUTH0_AUDIENCE are set
                </div>
              </div>
              <span
                data-testid="auth0-connection-state"
                className={`font-mono text-[11px] shrink-0 ${
                  health?.auth0 ? 'text-[#34D399]' : 'text-[#6E7E7B]'
                }`}
              >
                {health?.auth0 ? 'Active' : 'Dormant'}
              </span>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
