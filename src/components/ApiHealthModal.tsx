import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Loader2,
  RefreshCw,
  X,
  XCircle,
} from 'lucide-react';
import type { ApiHealthReport } from '../types/trailer';
import { safeFetchJson } from '../utils/safeFetchJson';

interface ApiHealthModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const ApiHealthModal: React.FC<ApiHealthModalProps> = ({ isOpen, onClose }) => {
  const [isLoading, setIsLoading] = useState(false);
  const [report, setReport] = useState<ApiHealthReport | null>(null);
  const [requestError, setRequestError] = useState<string | null>(null);

  const runProbe = useCallback(async () => {
    setIsLoading(true);
    setRequestError(null);
    try {
      const res = await safeFetchJson<ApiHealthReport>('/api/test-live-models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      if (!res.ok || !res.data) {
        setRequestError(res.error || 'Could not reach /api/test-live-models.');
        setReport(null);
      } else {
        setReport(res.data);
      }
    } catch (err: unknown) {
      setRequestError(err instanceof Error ? err.message : 'Model health probe failed.');
      setReport(null);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      void runProbe();
    }
  }, [isOpen, runProbe]);

  if (!isOpen) return null;

  const readyCount = report?.models.filter((m) => m.ready || m.fallbackReady).length ?? 0;
  const totalCount = report?.models.length ?? 3;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="api-health-modal-title"
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg rounded-2xl bg-[#0F131B] border border-[#242D3F] shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#1E2533] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-blue-600/15 border border-blue-500/35 flex items-center justify-center shrink-0">
              <Activity className="w-4 h-4 text-blue-400" />
            </div>
            <div className="min-w-0">
              <h2
                id="api-health-modal-title"
                className="text-sm font-semibold text-white truncate"
              >
                Live Google Model Readiness
              </h2>
              <p className="text-[11px] text-slate-400 truncate">
                Probes /v1beta/interactions directly on server
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close API readiness modal"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#19202F] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-3.5 overflow-y-auto">
          {isLoading && (
            <div className="py-8 flex flex-col items-center justify-center gap-3 text-center">
              <Loader2 className="w-6 h-6 animate-spin text-blue-400" />
              <div className="space-y-1">
                <p className="text-xs font-medium text-slate-200">
                  Testing Omni 1.2 Flash, Lyria 3.5 & Nano Banana 3...
                </p>
                <p className="text-[11px] text-slate-400">
                  Checking real HTTP responses from Google /v1beta/interactions
                </p>
              </div>
            </div>
          )}

          {!isLoading && requestError && (
            <div className="p-3.5 rounded-xl bg-red-950/35 border border-red-500/35 flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="text-xs font-semibold text-red-200">Probe Request Failed</p>
                <p className="text-[11px] text-red-300 leading-relaxed">{requestError}</p>
              </div>
            </div>
          )}

          {!isLoading && report && (
            <>
              <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#090C12] border border-[#1E2636] text-[11px]">
                <span className="text-slate-300 font-medium">
                  {report.hasApiKey
                    ? `${readyCount}/${totalCount} media pipelines reachable`
                    : 'Server AI credentials are not configured'}
                </span>
                <span className="text-slate-500 font-mono tabular-nums">
                  {new Date(report.checkedAt).toLocaleTimeString()}
                </span>
              </div>

              <div className="space-y-2.5" data-testid="api-health-model-list">
                {report.models.map((item) => {
                  const effectivelyLive = item.ready || Boolean(item.fallbackReady);
                  return (
                    <div
                      key={item.id}
                      data-testid={`api-model-card-${item.id}`}
                      className={`p-3.5 rounded-xl border space-y-2 ${
                        effectivelyLive
                          ? 'bg-emerald-950/15 border-emerald-500/30'
                          : 'bg-red-950/20 border-red-500/30'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          {effectivelyLive ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                          ) : (
                            <XCircle className="w-4 h-4 text-red-400 shrink-0" />
                          )}
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-100 truncate">
                              {item.label}
                            </p>
                            <p className="text-[10px] font-mono text-slate-400 truncate">
                              {item.id}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="px-1.5 py-0.5 rounded bg-[#090C12] border border-[#232C3D] text-[10px] font-mono tabular-nums text-slate-300">
                            HTTP {item.httpStatus || 'ERR'}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-[#090C12] border border-[#232C3D] text-[10px] font-mono tabular-nums text-slate-400">
                            {item.latencyMs}ms
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                              effectivelyLive
                                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/35'
                                : 'bg-red-500/20 text-red-300 border border-red-500/35'
                            }`}
                          >
                            {item.ready ? 'LIVE' : item.fallbackReady ? 'FALLBACK LIVE' : 'BLOCKED'}
                          </span>
                        </div>
                      </div>

                      <p
                        className={`text-[11px] leading-snug break-words ${
                          effectivelyLive ? 'text-slate-300' : 'text-red-200'
                        }`}
                      >
                        {item.message}
                      </p>

                      {item.fallbackModel && (
                        <p className="text-[10px] font-mono text-slate-400">
                          Fallback: {item.fallbackModel} ·{' '}
                          <span
                            className={
                              item.fallbackReady ? 'text-emerald-400' : 'text-amber-400'
                            }
                          >
                            {item.fallbackReady ? 'READY' : 'UNAVAILABLE'}
                          </span>
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-[#1E2533] bg-[#0B0F17] flex items-center justify-between gap-2">
          <button
            type="button"
            disabled={isLoading}
            onClick={() => void runProbe()}
            className="px-3 py-1.5 rounded-lg bg-[#171E2C] hover:bg-[#1F293C] disabled:opacity-50 border border-[#283347] text-xs font-medium text-slate-200 flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>Re-Test Models</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
