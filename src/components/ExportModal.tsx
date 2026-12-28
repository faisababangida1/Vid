import React, { useEffect } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Cpu,
  Download,
  FileJson,
  Film,
  Loader2,
  Minimize2,
  RefreshCw,
  Server,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  EXPORT_QUALITY_PRESETS,
  resolveExportDimensions,
  type ExportProgressUpdate,
  type ExportQualityPreset,
  type ExportRenderEngine,
  type ExportedVideoResult,
} from '../engine/exportPresets';
import type { TrailerProject } from '../types/trailer';
import { getTotalDurationSec } from '../engine/timeline';

interface ExportModalProps {
  isOpen: boolean;
  project: TrailerProject;
  qualityPreset: ExportQualityPreset;
  renderEngine: ExportRenderEngine;
  hasFfmpegServer: boolean;
  hasE2bCloudFfmpeg?: boolean;
  hasHardwareEncoder: boolean | null;
  isExporting: boolean;
  progress: ExportProgressUpdate | null;
  result: ExportedVideoResult | null;
  error: string | null;
  onSelectQualityPreset: (preset: ExportQualityPreset) => void;
  onSelectRenderEngine: (engine: ExportRenderEngine) => void;
  onStartExport: () => void;
  onCancelExport: () => void;
  onDownloadAgain: () => void;
  onDownloadProjectJson: () => void;
  onClose: () => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  isOpen,
  project,
  qualityPreset,
  renderEngine,
  hasFfmpegServer,
  hasE2bCloudFfmpeg = false,
  hasHardwareEncoder,
  isExporting,
  progress,
  result,
  error,
  onSelectQualityPreset,
  onSelectRenderEngine,
  onStartExport,
  onCancelExport,
  onDownloadAgain,
  onDownloadProjectJson,
  onClose,
}) => {
  // Always allow Escape to close/minimize without locking the user out of chat
  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const durationSec = getTotalDurationSec(project.scenes, project.format.bpm);
  const pct = Math.round(progress?.percent ?? 0);
  const selectedPresetMeta =
    EXPORT_QUALITY_PRESETS[qualityPreset] || EXPORT_QUALITY_PRESETS.full_1080p;
  const { width: outWidth, height: outHeight } = resolveExportDimensions(
    project.format.aspectRatio,
    qualityPreset
  );
  const brollCount = Object.keys(project.brollVideos || {}).length;
  const propCount = Object.keys(project.editorialProps || {}).length;
  const effectiveEngine: ExportRenderEngine = hasFfmpegServer ? renderEngine : 'browser_webcodecs';

  const handleStartInBackground = () => {
    onStartExport();
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
      data-testid="export-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-3 sm:p-4"
    >
      <div className="w-full max-w-lg max-h-[92vh] rounded-2xl bg-[#182023] border border-[#BFC9C1]/14 shadow-2xl overflow-hidden flex flex-col text-[#BFC9C1]">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#BFC9C1]/10 bg-[#111618] shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#182023] border border-[#F4835B]/35 flex items-center justify-center shrink-0">
              <Film className="w-4 h-4 text-[#FF9E6D]" />
            </div>
            <div className="min-w-0">
              <h2
                id="export-modal-title"
                className="font-display text-sm font-semibold text-[#E6EDE8] truncate"
              >
                Export Video (H.264 MP4)
              </h2>
              <p className="text-[11px] font-mono tabular-nums text-[#6E7E7B] truncate">
                {outWidth}×{outHeight} · {selectedPresetMeta.fps}fps · {durationSec.toFixed(1)}s ·{' '}
                {project.brand.productName}
              </p>
            </div>
          </div>

          <button
            type="button"
            data-testid="export-close-btn"
            onClick={onClose}
            aria-label={isExporting ? 'Minimize export to floating mini-window' : 'Close export modal'}
            title={isExporting ? 'Minimize to Floating Mini-Window' : 'Close'}
            className="w-8 h-8 rounded-lg text-[#6E7E7B] hover:text-[#E6EDE8] hover:bg-[#1E282C] inline-flex items-center justify-center cursor-pointer transition-colors shrink-0"
          >
            {isExporting ? <Minimize2 className="w-4 h-4 text-[#FF9E6D]" /> : <X className="w-4 h-4" />}
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto">
          {/* Render Pipeline Selector */}
          {!isExporting && !result && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] font-semibold uppercase tracking-wider text-[#BFC9C1]">
                  Background Render Pipeline
                </label>
                <span className="text-[10px] font-mono text-[#6E7E7B]">
                  {hasE2bCloudFfmpeg
                    ? 'Cloud FFmpeg (E2B) Online'
                    : hasFfmpegServer
                      ? 'Server FFmpeg Default'
                      : 'Browser WebCodecs Ready'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  data-testid="export-engine-server"
                  disabled={!hasFfmpegServer}
                  onClick={() => onSelectRenderEngine('server_ffmpeg')}
                  className={`p-3 rounded-xl border text-left transition-all ${
                    !hasFfmpegServer
                      ? 'bg-[#111618]/50 border-[#BFC9C1]/8 opacity-50 cursor-not-allowed'
                      : effectiveEngine === 'server_ffmpeg'
                        ? 'bg-[#111618] border-[#F4835B]/70 shadow-[0_0_0_1px_rgba(244,131,91,0.3)] cursor-pointer'
                        : 'bg-[#111618] border-[#BFC9C1]/12 hover:border-[#BFC9C1]/25 cursor-pointer'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-[#E6EDE8]">
                      <Server className="w-3.5 h-3.5 text-[#FF9E6D]" />
                      {hasE2bCloudFfmpeg ? 'Cloud FFmpeg (E2B)' : 'Server / E2B FFmpeg'}
                    </span>
                    <span className={`text-[9px] font-mono font-semibold ${hasFfmpegServer ? 'text-emerald-400' : 'text-[#6E7E7B]'}`}>
                      {hasE2bCloudFfmpeg ? 'ONLINE' : hasFfmpegServer ? 'DEFAULT' : 'OFFLINE'}
                    </span>
                  </div>
                  <p className="text-[10px] text-[#6E7E7B] mt-1 leading-snug">
                    {hasE2bCloudFfmpeg
                      ? '720p H.264 MP4 rendered in E2B cloud sandbox (<45s, 0% phone RAM).'
                      : 'Background H.264 + AAC MP4 optimized for concise 15–35s Reels. Keeps chat free.'}
                  </p>
                </button>

                <button
                  type="button"
                  data-testid="export-engine-browser"
                  onClick={() => onSelectRenderEngine('browser_webcodecs')}
                  className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                    effectiveEngine === 'browser_webcodecs'
                      ? 'bg-[#111618] border-[#F4835B]/70 shadow-[0_0_0_1px_rgba(244,131,91,0.3)]'
                      : 'bg-[#111618] border-[#BFC9C1]/12 hover:border-[#BFC9C1]/25'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-[#E6EDE8]">
                      <Cpu className="w-3.5 h-3.5 text-[#BFC9C1]" />
                      Browser WebCodecs
                    </span>
                    <span className="text-[9px] font-mono text-[#6E7E7B]">
                      {hasHardwareEncoder === false ? 'COMPAT' : 'LOCAL'}
                    </span>
                  </div>
                  <p className="text-[10px] text-[#6E7E7B] mt-1 leading-snug">
                    On-device MP4 (H.264 + 48kHz AAC) fallback when running locally without server FFmpeg.
                  </p>
                </button>
              </div>
            </div>
          )}

          {/* Resolution / FPS Quality Preset Selector */}
          {!isExporting && !result && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-semibold uppercase tracking-wider text-[#BFC9C1]">
                  Resolution &amp; Frame Rate
                </label>
                <span className="text-[10px] font-mono text-[#6E7E7B]">
                  {project.format.aspectRatio} · H.264 faststart
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {(['fast_540p', 'hd_720p', 'full_1080p', 'master_60fps'] as const).map(
                  (presetId) => {
                    const meta = EXPORT_QUALITY_PRESETS[presetId];
                    const selected = qualityPreset === presetId;
                    return (
                      <button
                        key={presetId}
                        type="button"
                        data-testid={`export-preset-${presetId}`}
                        onClick={() => onSelectQualityPreset(presetId)}
                        className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                          selected
                            ? 'bg-[#111618] border-[#F4835B]/70'
                            : 'bg-[#111618] border-[#BFC9C1]/12 hover:border-[#BFC9C1]/25'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-xs font-semibold text-[#E6EDE8]">{meta.label}</span>
                          <span className="text-[10px] font-mono text-[#FF9E6D]">{meta.fps}fps</span>
                        </div>
                        <div className="text-[10px] text-[#6E7E7B] mt-0.5 leading-snug">
                          {meta.shortEdgePx}p · {meta.shortDesc}
                        </div>
                      </button>
                    );
                  }
                )}
              </div>
            </div>
          )}

          {/* Compact Pipeline Checklist */}
          <div className="grid grid-cols-2 gap-2 p-3 rounded-xl bg-[#111618] border border-[#BFC9C1]/10 text-[11px]">
            <div className="flex items-center gap-2 text-[#BFC9C1]">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span className="truncate">
                {project.unifiedVoiceoverUrl || project.unifiedVoiceoverWavBase64
                  ? 'Synced Voiceover Ready'
                  : 'Auto-Voiceover on Export'}
              </span>
            </div>
            <div className="flex items-center gap-2 text-[#BFC9C1]">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span className="truncate">
                {project.lyriaMusicUrl || project.lyriaMusicBase64
                  ? 'Lyria 3.5 Underscore'
                  : 'Procedural Studio Score'}
              </span>
            </div>
            <div className="flex items-center gap-2 text-[#BFC9C1]">
              <ShieldCheck className="w-3.5 h-3.5 text-[#FF9E6D] shrink-0" />
              <span className="truncate font-mono tabular-nums">
                {brollCount} B-Roll · {propCount} Stills
              </span>
            </div>
            <div className="flex items-center gap-2 text-[#BFC9C1]">
              <ShieldCheck className="w-3.5 h-3.5 text-[#FF9E6D] shrink-0" />
              <span className="truncate font-mono tabular-nums">
                {project.scenes.length} Scenes · {durationSec.toFixed(0)}s
              </span>
            </div>
          </div>

          {/* Active Export Progress (Non-Blocking) */}
          {isExporting && (
            <div className="space-y-3 p-4 rounded-xl bg-[#111618] border border-[#F4835B]/35">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="flex items-center gap-2 text-[#E6EDE8] font-medium min-w-0">
                  <Loader2 className="w-4 h-4 animate-spin text-[#FF9E6D] shrink-0" />
                  <span className="truncate">{progress?.containerLabel || 'Encoding H.264 MP4…'}</span>
                </span>
                <span className="font-mono tabular-nums text-[#FF9E6D] font-semibold shrink-0">
                  {pct}%
                </span>
              </div>

              <div className="w-full h-2 rounded-full bg-[#182023] overflow-hidden">
                <div
                  className="h-full transition-all duration-200"
                  style={{
                    width: `${Math.max(4, pct)}%`,
                    background: 'linear-gradient(90deg, #F4835B 0%, #FF9E6D 70%, #FFF1DC 100%)',
                  }}
                />
              </div>

              <div className="flex items-center justify-between gap-2 text-[11px] text-[#6E7E7B]">
                <span className="font-mono tabular-nums">
                  {progress && progress.totalFrames > 0
                    ? `Frame ${progress.currentFrame} / ${progress.totalFrames}`
                    : 'Running non-blocking export…'}
                </span>
                <button
                  type="button"
                  data-testid="export-minimize-btn"
                  onClick={onClose}
                  className="text-[#FF9E6D] hover:underline font-medium inline-flex items-center gap-1 cursor-pointer"
                >
                  <Minimize2 className="w-3 h-3" />
                  <span>Minimize to Mini-Window</span>
                </button>
              </div>
            </div>
          )}

          {/* Export Error */}
          {error && !isExporting && (
            <div className="p-3.5 rounded-xl bg-[#2A1916] border border-[#F4835B]/45 flex items-start gap-2.5 text-xs text-[#FFF1DC]">
              <AlertCircle className="w-4 h-4 text-[#F4835B] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-semibold">Export Interrupted</div>
                <p className="text-[#BFC9C1] leading-relaxed">{error}</p>
              </div>
            </div>
          )}

          {/* Export Complete */}
          {result && !isExporting && (
            <div
              data-testid="export-result-card"
              className="p-4 rounded-xl bg-[#111618] border border-emerald-500/35 space-y-3"
            >
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-[#E6EDE8]">
                    MP4 Export Complete ({result.containerLabel})
                  </div>
                  <div className="text-[11px] text-[#6E7E7B] font-mono tabular-nums mt-0.5 truncate">
                    {result.filename} · {result.fileSizeMb.toFixed(2)} MB · {result.width}×{result.height} · {result.fps}fps
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={onDownloadAgain}
                  className="flex-1 h-9 px-3.5 rounded-lg btn-ember text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download MP4</span>
                </button>
                <button
                  type="button"
                  onClick={onStartExport}
                  className="h-9 px-3 rounded-lg bg-[#182023] hover:bg-[#1E282C] border border-[#BFC9C1]/15 text-xs font-medium text-[#BFC9C1] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Re-Export</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 border-t border-[#BFC9C1]/10 bg-[#111618] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={onDownloadProjectJson}
            className="h-9 px-3 rounded-lg bg-[#182023] hover:bg-[#1E282C] border border-[#BFC9C1]/12 text-xs font-medium text-[#BFC9C1] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <FileJson className="w-3.5 h-3.5 text-[#6E7E7B]" />
            <span>Timeline JSON</span>
          </button>

          <div className="flex items-center gap-2">
            {isExporting ? (
              <>
                <button
                  type="button"
                  onClick={onCancelExport}
                  className="h-9 px-3 rounded-lg bg-[#182023] hover:bg-[#1E282C] border border-[#BFC9C1]/15 text-xs font-medium text-[#BFC9C1] cursor-pointer"
                >
                  Cancel Export
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="h-9 px-4 rounded-lg btn-ember text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Minimize2 className="w-3.5 h-3.5" />
                  <span>Keep Chatting</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onClose}
                  className="h-9 px-3 rounded-lg text-xs font-medium text-[#6E7E7B] hover:text-[#E6EDE8] cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="button"
                  data-testid="export-background-start-btn"
                  onClick={handleStartInBackground}
                  className="h-9 px-4 rounded-lg btn-ember text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export in Background</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
