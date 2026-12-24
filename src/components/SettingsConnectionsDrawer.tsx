import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, Cpu, ExternalLink, Link2, Unlink, X } from 'lucide-react';
import type { ColabGpuRuntime } from '../server/adapters/colabMcpAdapter';
import { safeFetchJson } from '../utils/safeFetchJson';

interface HealthStatusPayload {
  ok?: boolean;
  configured?: {
    gemini?: boolean;
    runware?: boolean;
    s3Storage?: boolean;
    mongodb?: boolean;
    voyage?: boolean;
    nimble?: boolean;
    e2b?: boolean;
    telnyx?: boolean;
    auth0?: boolean;
    colabMcp?: boolean;
    colabQuotaProject?: boolean;
    ffmpeg?: boolean;
    corsRestricted?: boolean;
  };
}

interface ColabStatusPayload {
  ok?: boolean;
  configured?: boolean;
  connected?: boolean;
  hasQuotaProject?: boolean;
  callbackPath?: string;
  callbackUrl?: string;
  endpoint?: string;
  supportedGpus?: ColabGpuRuntime[];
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
          'Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Settings > Secrets first.'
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

  const providerRows: Array<{ label: string; role: string; active: boolean }> = [
    { label: 'Gemini API', role: 'Directing, TTS & Transcribe', active: Boolean(health?.gemini) },
    { label: 'Google Colab MCP', role: '3D Studio GPU / Blender Cycles', active: Boolean(colabStatus?.connected || health?.colabMcp) },
    { label: 'Runware', role: 'Cinema AI (Wan 3.0, LTX-2.5, Kling 4.0)', active: Boolean(health?.runware) },
    { label: 'E2B Sandboxes', role: 'Fast CPU (yt-dlp / FFmpeg)', active: Boolean(health?.e2b) },
    { label: 'Nimble', role: 'Live Trend Radar', active: Boolean(health?.nimble) },
    { label: 'MongoDB Atlas + Voyage', role: 'Vault DB & Vector Taste Memory', active: Boolean(health?.mongodb && health?.voyage) },
    { label: 'S3 Object Storage', role: 'Brand Asset Hosting', active: Boolean(health?.s3Storage) },
    { label: 'Telnyx Voice AI', role: 'Mic STT & Director Speech', active: Boolean(health?.telnyx) },
    { label: 'Auth0 Organizations', role: 'Optional Multi-Tenant Auth', active: Boolean(health?.auth0) },
  ];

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
              Boolean readiness only · secrets remain strictly server-side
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
          {/* Google Colab Remote MCP Section */}
          <section className="space-y-3.5">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-[#E6EDE8]">
                  Google Colab Remote MCP
                </h3>
                <p className="text-xs text-[#6E7E7B]">
                  Headless Blender Cycles &amp; heavy GPU render offload
                </p>
              </div>
              <span
                data-testid="colab-connection-state"
                className={`text-xs font-medium ${
                  colabStatus?.connected ? 'text-[#FF9E6D]' : 'text-[#6E7E7B]'
                }`}
              >
                {colabStatus?.connected ? 'Connected' : 'Local Fallback'}
              </span>
            </div>

            {/* Exact OAuth Callback URL with One-Tap Copy */}
            <div className="p-3.5 rounded-xl bg-[#111618] border border-[#BFC9C1]/10 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-[#6E7E7B]">
                  OAuth Redirect URI (Google Cloud Console)
                </span>
                <button
                  type="button"
                  data-testid="copy-colab-callback-btn"
                  onClick={() => void handleCopyCallbackUrl()}
                  className="h-7 px-2.5 rounded-md bg-[#182023] hover:bg-[#1E282C] border border-[#BFC9C1]/15 text-[11px] font-medium text-[#E6EDE8] inline-flex items-center gap-1.5 cursor-pointer"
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
              <p className="text-[11px] text-[#6E7E7B]">
                MCP Endpoint: <span className="font-mono text-[#BFC9C1]/80">https://colaboratory.googleapis.com/mcp</span>
              </p>
            </div>

            {/* GPU Runtime Selection (T4 / L4 / A100) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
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
                      className={`h-9 rounded-lg border text-xs font-mono font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                        active
                          ? 'bg-[#F4835B]/15 border-[#F4835B]/60 text-[#FFF1DC]'
                          : 'bg-[#111618] border-[#BFC9C1]/10 text-[#6E7E7B] hover:text-[#E6EDE8]'
                      }`}
                    >
                      <Cpu className="w-3.5 h-3.5" />
                      {gpu}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* OAuth Connect / Disconnect Action */}
            <div className="flex items-center gap-2">
              {colabStatus?.connected ? (
                <button
                  type="button"
                  onClick={() => void handleDisconnectColab()}
                  className="flex-1 h-10 rounded-lg bg-[#111618] hover:bg-[#1E282C] border border-[#BFC9C1]/15 text-xs font-semibold text-[#E6EDE8] inline-flex items-center justify-center gap-2 cursor-pointer"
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
                  className="flex-1 h-10 rounded-lg btn-ember text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>{connecting ? 'Waiting for Google Sign-In...' : 'Connect Google Colab MCP'}</span>
                  <ExternalLink className="w-3 h-3 opacity-75" />
                </button>
              )}
            </div>

            {authNotice && (
              <p
                data-testid="colab-auth-notice"
                className="text-xs text-[#FF9E6D] bg-[#111618] border border-[#F4835B]/25 rounded-lg px-3 py-2"
              >
                {authNotice}
              </p>
            )}
          </section>

          <hr className="border-[#BFC9C1]/10" />

          {/* Clean Provider Status Table (Boolean Flags Only) */}
          <section className="space-y-3">
            <h3 className="text-sm font-semibold text-[#E6EDE8]">Provider Readiness</h3>
            <div className="divide-y divide-[#BFC9C1]/8 border-y border-[#BFC9C1]/10">
              {providerRows.map((row) => (
                <div
                  key={row.label}
                  className="py-2.5 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-[#E6EDE8] truncate">{row.label}</div>
                    <div className="text-[11px] text-[#6E7E7B] truncate">{row.role}</div>
                  </div>
                  <span
                    className={`font-mono text-[11px] shrink-0 ${
                      row.active ? 'text-[#FF9E6D]' : 'text-[#6E7E7B]'
                    }`}
                  >
                    {row.active ? 'Configured' : 'Local Fallback'}
                  </span>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
