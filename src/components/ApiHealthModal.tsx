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
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg rounded-2xl bg-[#182023] border border-[#BFC9C1]/14 shadow-2xl overflow-hidden flex flex-col max-h-[90vh] text-[#BFC9C1]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#BFC9C1]/10 bg-[#111618] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#182023] border border-[#F4835B]/35 flex items-center justify-center shrink-0">
              <Activity className="w-4 h-4 text-[#FF9E6D]" />
            </div>
            <div className="min-w-0">
              <h2
                id="api-health-modal-title"
                className="font-display text-sm font-semibold text-[#E6EDE8] truncate"
              >
                Live Google Model Readiness
              </h2>
              <p className="text-[11px] text-[#6E7E7B] truncate">
                Probes /v1beta/interactions directly on server
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close API readiness modal"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#6E7E7B] hover:text-[#E6EDE8] hover:bg-[#1E282C] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-3.5 overflow-y-auto">
          {isLoading && (
            <div className="py-8 flex flex-col items-center justify-center gap-3 text-center">
              <Loader2 className="w-6 h-6 animate-spin text-[#FF9E6D]" />
              <div className="space-y-1">
                <p className="text-xs font-medium text-[#E6EDE8]">
                  Testing Omni 1.2 Flash, Lyria 3.5 &amp; Nano Banana 3...
                </p>
                <p className="text-[11px] text-[#6E7E7B]">
                  Checking real HTTP responses from Google /v1beta/interactions
                </p>
              </div>
            </div>
          )}

          {!isLoading && requestError && (
            <div className="p-3.5 rounded-xl bg-[#2A1916] border border-[#F4835B]/45 flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-[#F4835B] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="text-xs font-semibold text-[#FFF1DC]">Probe Request Failed</p>
                <p className="text-[11px] text-[#BFC9C1] leading-relaxed">{requestError}</p>
              </div>
            </div>
          )}

          {!isLoading && report && (
            <>
              <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#111618] border border-[#BFC9C1]/10 text-[11px]">
                <span className="text-[#E6EDE8] font-medium">
                  {report.hasApiKey
                    ? `${readyCount}/${totalCount} media pipelines reachable`
                    : 'Server AI credentials are not configured'}
                </span>
                <span className="text-[#6E7E7B] font-mono tabular-nums">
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
                      className={`p-3.5 rounded-xl border space-y-2 bg-[#111618] ${
                        effectivelyLive
                          ? 'border-emerald-500/30'
                          : 'border-[#F4835B]/40'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          {effectivelyLive ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                          ) : (
                            <XCircle className="w-4 h-4 text-[#F4835B] shrink-0" />
                          )}
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-[#E6EDE8] truncate">
                              {item.label}
                            </p>
                            <p className="text-[10px] font-mono text-[#6E7E7B] truncate">
                              {item.id}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="px-1.5 py-0.5 rounded bg-[#182023] border border-[#BFC9C1]/12 text-[10px] font-mono tabular-nums text-[#BFC9C1]">
                            HTTP {item.httpStatus || 'ERR'}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-[#182023] border border-[#BFC9C1]/12 text-[10px] font-mono tabular-nums text-[#6E7E7B]">
                            {item.latencyMs}ms
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                              effectivelyLive
                                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/35'
                                : 'bg-[#F4835B]/15 text-[#FF9E6D] border border-[#F4835B]/35'
                            }`}
                          >
                            {item.ready ? 'LIVE' : item.fallbackReady ? 'FALLBACK LIVE' : 'BLOCKED'}
                          </span>
                        </div>
                      </div>

                      <p
                        className={`text-[11px] leading-snug break-words ${
                          effectivelyLive ? 'text-[#BFC9C1]' : 'text-[#FFF1DC]'
                        }`}
                      >
                        {item.message}
                      </p>

                      {item.fallbackModel && (
                        <p className="text-[10px] font-mono text-[#6E7E7B]">
                          Fallback: {item.fallbackModel} ·{' '}
                          <span
                            className={
                              item.fallbackReady ? 'text-emerald-400' : 'text-[#FF9E6D]'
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
        <div className="px-5 py-3.5 border-t border-[#BFC9C1]/10 bg-[#111618] flex items-center justify-between gap-2">
          <button
            type="button"
            disabled={isLoading}
            onClick={() => void runProbe()}
            className="px-3 py-1.5 rounded-lg bg-[#182023] hover:bg-[#1E282C] disabled:opacity-50 border border-[#BFC9C1]/15 text-xs font-medium text-[#E6EDE8] flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#FF9E6D] ${isLoading ? 'animate-spin' : ''}`} />
            <span>Re-Test Models</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg btn-ember text-xs font-semibold cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
