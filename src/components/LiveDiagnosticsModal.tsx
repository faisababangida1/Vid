import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Loader2,
  Mic,
  RefreshCw,
  Volume2,
  X,
  XCircle,
} from 'lucide-react';
import type { ConnectionProbeResult } from '../server/adapters/connectionTester';
import { loadSavedDirectorVoice } from '../utils/directorVoices';
import {
  probeBrowserVoiceDiagnostics,
  speakDirectorWithFallback,
  testMicAndAudioNow,
  type BrowserVoiceDiagnostics,
} from '../utils/mobileVoiceAudio';
import { safeFetchJson } from '../utils/safeFetchJson';

export type HealthDotStatus = 'healthy' | 'degraded' | 'offline';

interface HealthPayload {
  ok?: boolean;
  runtime?: string;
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
    auth0?: boolean;
  };
}

interface ConnectionTestPayload {
  ok?: boolean;
  checkedAt?: string;
  results?: ConnectionProbeResult[];
  error?: string;
}

interface LiveDiagnosticsModalProps {
  open: boolean;
  onClose: () => void;
  onStatusChange?: (status: HealthDotStatus) => void;
}

export const LiveDiagnosticsModal: React.FC<LiveDiagnosticsModalProps> = ({
  open,
  onClose,
  onStatusChange,
}) => {
  const [testingApis, setTestingApis] = useState(false);
  const [health, setHealth] = useState<HealthPayload | null>(null);
  const [apiResults, setApiResults] = useState<ConnectionProbeResult[]>([]);
  const [checkedAt, setCheckedAt] = useState<string | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);

  const [browserDiag, setBrowserDiag] = useState<BrowserVoiceDiagnostics | null>(null);
  const [micTestBusy, setMicTestBusy] = useState(false);
  const [micTestResult, setMicTestResult] = useState<{ ok: boolean; detail: string } | null>(null);
  const [voiceTestStatus, setVoiceTestStatus] = useState<string | null>(null);

  const runLiveChecks = useCallback(async () => {
    setTestingApis(true);
    setApiError(null);
    try {
      const [healthRes, connRes, voiceDiag] = await Promise.all([
        safeFetchJson<HealthPayload>('/api/health'),
        safeFetchJson<ConnectionTestPayload>('/api/connections/test', { method: 'POST' }),
        probeBrowserVoiceDiagnostics(),
      ]);

      setBrowserDiag(voiceDiag);

      if (healthRes.ok && healthRes.data) {
        setHealth(healthRes.data);
      }

      if (connRes.ok && connRes.data?.results) {
        setApiResults(connRes.data.results);
        setCheckedAt(connRes.data.checkedAt || new Date().toISOString());

        const geminiCheck = connRes.data.results.find((r) => r.id === 'gemini');
        const anyError = connRes.data.results.some((r) => r.status === 'error');
        const geminiOk = geminiCheck ? geminiCheck.status === 'ok' : Boolean(healthRes.data?.configured?.gemini);
        onStatusChange?.(!geminiOk ? 'offline' : anyError ? 'degraded' : 'healthy');
      } else {
        setApiError(connRes.error || connRes.data?.error || 'Could not complete live API probe.');
        onStatusChange?.(healthRes.ok ? 'degraded' : 'offline');
      }
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'Live diagnostics probe failed.');
      onStatusChange?.('offline');
    } finally {
      setTestingApis(false);
    }
  }, [onStatusChange]);

  useEffect(() => {
    if (open) {
      void runLiveChecks();
    }
  }, [open, runLiveChecks]);

  if (!open) return null;

  const handleTestMicAndAudio = async () => {
    setMicTestBusy(true);
    setMicTestResult(null);
    try {
      const result = await testMicAndAudioNow();
      setMicTestResult({ ok: result.ok, detail: result.detail });
      const refreshed = await probeBrowserVoiceDiagnostics();
      setBrowserDiag(refreshed);
    } finally {
      setMicTestBusy(false);
    }
  };

  const handleTestVoiceReply = async () => {
    setVoiceTestStatus('Testing voice output…');
    const res = await speakDirectorWithFallback('PulseCut Director audio is ready.', {
      voice: loadSavedDirectorVoice(),
      onStart: (provider) => {
        const label =
          provider === 'telnyx'
            ? 'Telnyx Neural TTS'
            : provider === 'gemini_tts'
              ? 'Gemini TTS'
              : 'Web Speech fallback';
        setVoiceTestStatus(`Speaking via ${label}`);
      },
      onEnd: () => {
        setVoiceTestStatus((cur) => (cur ? `${cur} · Done` : 'Audio check complete'));
      },
      onBlocked: (note) => setVoiceTestStatus(note),
      onError: (errDetail) => setVoiceTestStatus(errDetail),
    });
    if (!res.ok) {
      setVoiceTestStatus(res.error || 'Neural TTS playback failed.');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="live-diagnostics-title"
      data-testid="live-diagnostics-modal"
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-xl max-h-[88vh] rounded-2xl bg-[#182023] border border-[#BFC9C1]/14 shadow-2xl flex flex-col overflow-hidden text-[#BFC9C1]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#BFC9C1]/10 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#111618] border border-[#F4835B]/35 flex items-center justify-center shrink-0">
              <Activity className="w-4 h-4 text-[#FF9E6D]" />
            </div>
            <div className="min-w-0">
              <h2
                id="live-diagnostics-title"
                className="font-display text-sm font-semibold text-[#E6EDE8] truncate"
              >
                Live System &amp; Voice Diagnostics
              </h2>
              <p className="text-[11px] text-[#6E7E7B] truncate">
                Functional API checks · Browser Mic &amp; Mobile Audio readiness
              </p>
            </div>
          </div>

          <button
            type="button"
            data-testid="close-diagnostics-btn"
            aria-label="Close Live Diagnostics"
            onClick={onClose}
            className="w-8 h-8 rounded-lg text-[#6E7E7B] hover:text-[#E6EDE8] hover:bg-[#1E282C] inline-flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Section 1: Browser Mic & Audio Readiness */}
          <section className="space-y-3" data-testid="diagnostics-voice-section">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#BFC9C1]">
                Browser Mic &amp; Audio
              </h3>
              <span className="text-[11px] font-mono text-[#6E7E7B]">
                Telnyx → Gemini TTS → Web Speech
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {[
                {
                  label: 'Audio Unlock',
                  ok: Boolean(browserDiag?.audioUnlocked),
                  value: browserDiag?.audioUnlocked ? 'Unlocked' : 'Tap to unlock',
                },
                {
                  label: 'Mic Permission',
                  ok: browserDiag?.micPermission === 'granted',
                  warn: browserDiag?.micPermission === 'prompt' || browserDiag?.micPermission === 'unknown',
                  value:
                    browserDiag?.micPermission === 'granted'
                      ? 'Allowed'
                      : browserDiag?.micPermission === 'denied'
                        ? 'Blocked'
                        : browserDiag?.micPermission === 'prompt'
                          ? 'Prompt ready'
                          : browserDiag?.micApiSupported
                            ? 'Ready'
                            : 'Unavailable',
                },
                {
                  label: 'Voice Playback',
                  ok: Boolean(browserDiag?.speechSynthesisSupported || health?.configured?.telnyx || health?.configured?.gemini),
                  value: health?.configured?.telnyx
                    ? 'Telnyx + Fallback'
                    : health?.configured?.gemini
                      ? 'Gemini + Web'
                      : browserDiag?.speechSynthesisSupported
                        ? 'Web Speech'
                        : 'Unavailable',
                },
              ].map((item) => (
                <div
                  key={item.label}
                  className="p-2.5 rounded-xl bg-[#111618] border border-[#BFC9C1]/10 space-y-1"
                >
                  <div className="text-[10px] text-[#6E7E7B]">{item.label}</div>
                  <div className="flex items-center gap-1.5 text-xs font-medium text-[#E6EDE8]">
                    {item.ok ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    ) : item.warn ? (
                      <AlertCircle className="w-3.5 h-3.5 text-[#FF9E6D] shrink-0" />
                    ) : (
                      <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                    )}
                    <span className="truncate">{item.value}</span>
                  </div>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="diagnostics-test-mic-btn"
                disabled={micTestBusy}
                onClick={() => void handleTestMicAndAudio()}
                className="h-8 px-3 rounded-lg bg-[#111618] hover:bg-[#1E282C] border border-[#F4835B]/40 text-xs font-medium text-[#FFF1DC] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {micTestBusy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#FF9E6D]" />
                ) : (
                  <Mic className="w-3.5 h-3.5 text-[#FF9E6D]" />
                )}
                <span>Test Mic &amp; Unlock Audio</span>
              </button>

              <button
                type="button"
                data-testid="diagnostics-test-voice-btn"
                onClick={() => void handleTestVoiceReply()}
                className="h-8 px-3 rounded-lg bg-[#111618] hover:bg-[#1E282C] border border-[#BFC9C1]/15 text-xs font-medium text-[#BFC9C1] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Volume2 className="w-3.5 h-3.5 text-[#FF9E6D]" />
                <span>Test Voice Reply</span>
              </button>
            </div>

            {micTestResult && (
              <div
                data-testid="diagnostics-mic-result"
                className={`p-2.5 rounded-xl border text-xs flex items-start gap-2 ${
                  micTestResult.ok
                    ? 'bg-emerald-950/20 border-emerald-500/30 text-emerald-200'
                    : 'bg-[#2A1916] border-[#F4835B]/45 text-[#FFF1DC]'
                }`}
              >
                {micTestResult.ok ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-[#F4835B] shrink-0 mt-0.5" />
                )}
                <span>{micTestResult.detail}</span>
              </div>
            )}

            {voiceTestStatus && (
              <p className="text-[11px] font-mono text-[#FF9E6D]">{voiceTestStatus}</p>
            )}
          </section>

          {/* Section 2: Live Functional Backend & Provider Checks */}
          <section className="space-y-3 pt-4 border-t border-[#BFC9C1]/10" data-testid="diagnostics-api-section">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#BFC9C1]">
                Live API &amp; Render Pipeline
              </h3>
              <span className="text-[11px] font-mono tabular-nums text-[#6E7E7B]">
                {health?.configured?.ffmpeg ? 'Server FFmpeg Ready' : 'WebCodecs Fallback'}
                {checkedAt ? ` · ${new Date(checkedAt).toLocaleTimeString()}` : ''}
              </span>
            </div>

            {testingApis && apiResults.length === 0 ? (
              <div className="py-6 flex items-center justify-center gap-2 text-xs text-[#6E7E7B]">
                <Loader2 className="w-4 h-4 animate-spin text-[#FF9E6D]" />
                <span>Running live functional API checks…</span>
              </div>
            ) : apiError ? (
              <div className="p-3 rounded-xl bg-rose-950/25 border border-rose-500/35 text-xs text-rose-200 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <span>{apiError}</span>
              </div>
            ) : (
              <div className="space-y-2">
                {apiResults.map((item) => {
                  const isOk = item.status === 'ok';
                  const isFallback = item.status === 'fallback';
                  return (
                    <div
                      key={item.id}
                      data-testid={`diag-provider-${item.id}`}
                      className="p-3 rounded-xl bg-[#111618] border border-[#BFC9C1]/10 flex items-start justify-between gap-3"
                    >
                      <div className="flex items-start gap-2 min-w-0">
                        {isOk ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                        ) : isFallback ? (
                          <AlertCircle className="w-4 h-4 text-[#FF9E6D] shrink-0 mt-0.5" />
                        ) : (
                          <XCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                        )}
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[#E6EDE8] truncate">
                            {item.label}
                          </div>
                          <p className="text-[11px] text-[#6E7E7B] leading-snug mt-0.5 break-words">
                            {item.detail}
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-1 shrink-0 font-mono tabular-nums text-[10px]">
                        <span
                          className={
                            isOk
                              ? 'text-emerald-400 font-semibold'
                              : isFallback
                                ? 'text-[#FF9E6D] font-semibold'
                                : 'text-rose-400 font-semibold'
                          }
                        >
                          {isOk ? 'LIVE' : isFallback ? 'FALLBACK' : 'ERROR'}
                        </span>
                        {item.latencyMs > 0 && (
                          <span className="text-[#6E7E7B]">{item.latencyMs}ms</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-[#BFC9C1]/10 bg-[#111618] flex items-center justify-between gap-2">
          <button
            type="button"
            data-testid="diagnostics-retest-btn"
            disabled={testingApis}
            onClick={() => void runLiveChecks()}
            className="h-9 px-3.5 rounded-lg bg-[#182023] hover:bg-[#1E282C] border border-[#BFC9C1]/15 text-xs font-medium text-[#E6EDE8] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#FF9E6D] ${testingApis ? 'animate-spin' : ''}`} />
            <span>Run Live Check</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded-lg btn-ember text-xs font-semibold cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
