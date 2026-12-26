import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Film,
  Loader2,
  Play,
  X,
} from 'lucide-react';
import type { ExportProgressUpdate, ExportedVideoResult } from '../engine/videoExporter';
import type {
  BackgroundJobStage,
  StudioWorkspaceMode,
} from '../server/routes/backgroundJobs';

export interface ActiveBackgroundJobState {
  jobId: string;
  mode: StudioWorkspaceMode;
  stage: BackgroundJobStage;
  percent: number;
  message: string;
  sceneHeadline?: string;
  sceneIndex?: number;
  productName: string;
  accentHex: string;
  aspectRatio: string;
  durationSec: number;
  completed: boolean;
  error?: string;
}

export interface BackgroundExportMiniState {
  isExporting: boolean;
  progress: ExportProgressUpdate | null;
  result: ExportedVideoResult | null;
  error: string | null;
  productName: string;
  engineLabel: string;
}

interface FloatingMiniPreviewProps {
  job: ActiveBackgroundJobState | null;
  backgroundExport?: BackgroundExportMiniState | null;
  elevated?: boolean;
  onWatch: () => void;
  onDownloadMp4: () => void;
  onSaveFinishedExport?: () => void;
  onDismiss: () => void;
}

const STAGES: BackgroundJobStage[] = ['Planning', 'Generating Visuals', 'Rendering'];

function detectMobileViewport(): boolean {
  return typeof window !== 'undefined' && window.innerWidth < 640;
}

export const FloatingMiniPreview: React.FC<FloatingMiniPreviewProps> = ({
  job,
  backgroundExport = null,
  elevated = false,
  onWatch,
  onDownloadMp4,
  onSaveFinishedExport,
  onDismiss,
}) => {
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() => detectMobileViewport());
  const [collapsed, setCollapsed] = useState<boolean>(() => detectMobileViewport());
  const prevActivityKeyRef = useRef<string>('');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => {
      const mobile = detectMobileViewport();
      setIsMobileViewport(mobile);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const hasExportActivity = Boolean(
    backgroundExport &&
      (backgroundExport.isExporting || backgroundExport.result || backgroundExport.error)
  );

  // Whenever a new mobile export or background job begins, dock collapsed as a slim pill
  const activityKey = `${job?.jobId || ''}|${backgroundExport?.isExporting ? 'exp' : ''}`;
  useEffect(() => {
    if (!activityKey || activityKey === '|') {
      prevActivityKeyRef.current = '';
      return;
    }
    if (activityKey !== prevActivityKeyRef.current) {
      prevActivityKeyRef.current = activityKey;
      if (detectMobileViewport()) {
        setCollapsed(true);
      }
    }
  }, [activityKey]);

  if (!job && !hasExportActivity) return null;

  const isExportPrimary = Boolean(
    backgroundExport &&
      (backgroundExport.isExporting || (!job && (backgroundExport.result || backgroundExport.error)))
  );

  const displayPercent = isExportPrimary
    ? backgroundExport?.result
      ? 100
      : Math.max(4, Math.min(99, Math.round(backgroundExport?.progress?.percent ?? 8)))
    : job?.percent ?? 100;

  const activeStageIndex = job?.completed
    ? STAGES.length
    : Math.max(0, STAGES.indexOf(job?.stage || 'Planning'));

  const headerTitle = isExportPrimary
    ? backgroundExport?.error
      ? 'Export Issue'
      : backgroundExport?.result
        ? 'MP4 Ready'
        : 'Exporting MP4'
    : job?.completed
      ? 'Ready to Watch'
      : job?.stage || 'Producing';

  const statusIcon = isExportPrimary ? (
    backgroundExport?.error ? (
      <AlertCircle className="w-3.5 h-3.5 text-[#F4835B] shrink-0" />
    ) : backgroundExport?.result ? (
      <CheckCircle2 className="w-3.5 h-3.5 text-[#FF9E6D] shrink-0" />
    ) : (
      <Loader2 className="w-3.5 h-3.5 text-[#F4835B] animate-spin shrink-0" />
    )
  ) : job?.completed ? (
    <CheckCircle2 className="w-3.5 h-3.5 text-[#FF9E6D] shrink-0" />
  ) : (
    <Loader2 className="w-3.5 h-3.5 text-[#F4835B] animate-spin shrink-0" />
  );

  // Slim single-line progress pill when collapsed (default on mobile so chat & Voice Avatar stay clear)
  if (collapsed) {
    return (
      <aside
        aria-label="Collapsed background export progress"
        data-testid="floating-mini-preview"
        className={`fixed ${
          isMobileViewport
            ? 'top-[94px] right-3 z-40'
            : `${elevated ? 'bottom-16' : 'bottom-4'} right-4 z-40`
        } max-w-[calc(100vw-24px)]`}
      >
        <div
          data-testid="mobile-export-pill"
          className="relative h-9 pl-3 pr-1.5 rounded-full bg-[#182023]/95 backdrop-blur-md border border-[#F4835B]/35 shadow-xl flex flex-nowrap items-center gap-2 text-[#BFC9C1] overflow-hidden whitespace-nowrap"
        >
          <button
            type="button"
            data-testid="pip-expand-pill-btn"
            onClick={() => setCollapsed(false)}
            aria-label={`Expand ${headerTitle} (${displayPercent}%) to watch or download`}
            className="flex flex-nowrap items-center gap-2 min-w-0 cursor-pointer text-left whitespace-nowrap"
          >
            {statusIcon}
            <span
              data-testid="pip-stage-label"
              className="text-xs font-semibold text-[#E6EDE8] truncate max-w-[140px] whitespace-nowrap"
            >
              {headerTitle}
            </span>
            <span className="font-mono tabular-nums text-[11px] text-[#FF9E6D] shrink-0 whitespace-nowrap">
              {displayPercent}%
            </span>
            <ChevronDown className="w-3.5 h-3.5 text-[#6E7E7B] shrink-0" />
          </button>

          <button
            type="button"
            data-testid="pip-dismiss-btn"
            aria-label="Close mini preview"
            onClick={onDismiss}
            className="w-6 h-6 rounded-full hover:bg-[#1E282C] inline-flex items-center justify-center text-[#6E7E7B] hover:text-[#E6EDE8] cursor-pointer shrink-0"
          >
            <X className="w-3 h-3" />
          </button>

          {/* Subtle bottom progress hairline */}
          <div className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#111618]">
            <div
              className="h-full transition-all duration-300"
              style={{
                width: `${Math.max(4, Math.min(100, displayPercent))}%`,
                background: 'linear-gradient(90deg, #F4835B 0%, #FF9E6D 70%, #FFF1DC 100%)',
              }}
            />
          </div>
        </div>
      </aside>
    );
  }

  return (
    <aside
      aria-label="Live background render and export preview"
      data-testid="floating-mini-preview"
      className={`fixed ${
        isMobileViewport
          ? 'top-[106px] right-3 left-3 sm:left-auto z-40'
          : `${elevated ? 'bottom-16' : 'bottom-4'} right-4 z-40 w-[322px]`
      } sm:w-[322px] rounded-2xl bg-[#182023]/95 backdrop-blur-md border border-[#BFC9C1]/15 shadow-2xl overflow-hidden text-[#BFC9C1] transition-all`}
    >
      {/* Top Bar */}
      <div className="px-3.5 py-2.5 border-b border-[#BFC9C1]/10 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {statusIcon}
          <span
            data-testid="pip-stage-label"
            className="text-xs font-semibold text-[#E6EDE8] truncate"
          >
            {headerTitle}
          </span>
          <span className="font-mono tabular-nums text-[11px] text-[#6E7E7B] shrink-0">
            {displayPercent}%
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            data-testid="pip-collapse-btn"
            aria-label="Collapse mini preview to slim pill"
            onClick={() => setCollapsed(true)}
            className="w-7 h-7 rounded-md hover:bg-[#1E282C] inline-flex items-center justify-center text-[#6E7E7B] hover:text-[#E6EDE8] cursor-pointer"
          >
            <ChevronUp className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            data-testid="pip-dismiss-btn"
            aria-label="Close mini preview"
            onClick={onDismiss}
            className="w-7 h-7 rounded-md hover:bg-[#1E282C] inline-flex items-center justify-center text-[#6E7E7B] hover:text-[#E6EDE8] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Thin Molten-Ember Progress Bar */}
      <div className="h-0.5 w-full bg-[#111618]">
        <div
          className="h-full transition-all duration-300"
          style={{
            width: `${Math.max(4, Math.min(100, displayPercent))}%`,
            background: 'linear-gradient(90deg, #F4835B 0%, #FF9E6D 70%, #FFF1DC 100%)',
          }}
        />
      </div>

      {!collapsed && (
        <div className="p-3.5 space-y-3">
          {/* Background Export Banner (when exporting or finished in background) */}
          {hasExportActivity && backgroundExport && (
            <div
              data-testid="pip-background-export-panel"
              className="rounded-xl bg-[#111618] border border-[#F4835B]/25 p-2.5 space-y-2"
            >
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="inline-flex items-center gap-1.5 font-medium text-[#E6EDE8] truncate">
                  <Film className="w-3.5 h-3.5 text-[#FF9E6D] shrink-0" />
                  <span className="truncate">{backgroundExport.engineLabel}</span>
                </span>
                <span className="font-mono tabular-nums text-[#6E7E7B] shrink-0">
                  {backgroundExport.result
                    ? `${backgroundExport.result.fileSizeMb.toFixed(1)} MB`
                    : `${displayPercent}%`}
                </span>
              </div>

              <p className="text-[11px] text-[#BFC9C1]/85 leading-snug line-clamp-2">
                {backgroundExport.error
                  ? backgroundExport.error
                  : backgroundExport.result
                    ? `${backgroundExport.result.filename} exported cleanly.`
                    : backgroundExport.progress?.containerLabel ||
                      'Encoding MP4 in background — keep directing in chat.'}
              </p>

              {backgroundExport.result && onSaveFinishedExport && (
                <button
                  type="button"
                  data-testid="pip-save-mp4-btn"
                  onClick={onSaveFinishedExport}
                  className="w-full h-8 rounded-lg btn-ember text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>
                    Save MP4 ({backgroundExport.result.width}×{backgroundExport.result.height})
                  </span>
                </button>
              )}
            </div>
          )}

          {/* Live Keyframe Miniature Stage Preview */}
          {job && (
            <>
              <button
                type="button"
                onClick={onWatch}
                className="w-full relative h-[104px] rounded-xl overflow-hidden border border-[#BFC9C1]/12 bg-[#111618] text-left group cursor-pointer"
              >
                <div
                  className="absolute inset-0 opacity-60 transition-opacity group-hover:opacity-80"
                  style={{
                    background: `radial-gradient(circle at 70% 25%, rgba(244,131,91,0.34), transparent 55%), radial-gradient(circle at 22% 80%, ${job.accentHex}44, transparent 58%), #0E1315`,
                  }}
                />
                <div className="relative z-10 h-full p-3 flex flex-col justify-between">
                  <div className="flex items-center justify-between text-[10px] font-mono text-[#6E7E7B]">
                    <span>{job.productName}</span>
                    <span>
                      {job.aspectRatio} · {job.durationSec}s
                    </span>
                  </div>
                  <div>
                    <p className="font-display text-sm font-semibold text-[#FFF1DC] leading-snug line-clamp-2">
                      {job.sceneHeadline || `${job.productName} Preview`}
                    </p>
                    <p className="text-[11px] text-[#BFC9C1]/75 mt-1 line-clamp-1">
                      {job.message}
                    </p>
                  </div>
                </div>
              </button>

              {/* 3-Step Pipeline Progress Strip */}
              <div className="grid grid-cols-3 gap-1.5 text-[10px]">
                {STAGES.map((label, idx) => {
                  const done = idx < activeStageIndex;
                  const current = !job.completed && idx === activeStageIndex;
                  return (
                    <div
                      key={label}
                      className={`px-2 py-1 rounded-md text-center truncate border ${
                        done
                          ? 'border-[#F4835B]/35 text-[#FF9E6D] bg-[#F4835B]/10'
                          : current
                            ? 'border-[#BFC9C1]/25 text-[#E6EDE8] bg-[#111618]'
                            : 'border-[#BFC9C1]/8 text-[#6E7E7B] bg-[#111618]/50'
                      }`}
                    >
                      {label === 'Generating Visuals' ? 'Visuals' : label}
                    </div>
                  );
                })}
              </div>

              {/* One-Tap Watch & Download MP4 Actions */}
              {job.completed ? (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    data-testid="pip-watch-btn"
                    onClick={onWatch}
                    className="h-9 rounded-lg btn-ember text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>Watch</span>
                  </button>
                  <button
                    type="button"
                    data-testid="pip-download-btn"
                    onClick={onDownloadMp4}
                    className="h-9 rounded-lg bg-[#111618] hover:bg-[#1E282C] border border-[#F4835B]/45 text-xs font-semibold text-[#FFF1DC] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5 text-[#FF9E6D]" />
                    <span>Export MP4</span>
                  </button>
                </div>
              ) : (
                <div className="flex items-center justify-between text-[11px] text-[#6E7E7B]">
                  <span>Producer running — keep chatting</span>
                  <button
                    type="button"
                    onClick={onWatch}
                    className="text-[#FF9E6D] hover:underline font-medium cursor-pointer"
                  >
                    Open Stage
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </aside>
  );
};
