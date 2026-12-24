import React, { useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Loader2,
  Play,
  X,
} from 'lucide-react';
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

interface FloatingMiniPreviewProps {
  job: ActiveBackgroundJobState | null;
  elevated?: boolean;
  onWatch: () => void;
  onDownloadMp4: () => void;
  onDismiss: () => void;
}

const STAGES: BackgroundJobStage[] = ['Planning', 'Generating Visuals', 'Rendering'];

export const FloatingMiniPreview: React.FC<FloatingMiniPreviewProps> = ({
  job,
  elevated = false,
  onWatch,
  onDownloadMp4,
  onDismiss,
}) => {
  const [collapsed, setCollapsed] = useState(false);

  if (!job) return null;

  const activeStageIndex = job.completed
    ? STAGES.length
    : Math.max(0, STAGES.indexOf(job.stage));

  return (
    <aside
      aria-label="Live background render preview"
      data-testid="floating-mini-preview"
      className={`fixed ${elevated ? 'bottom-16' : 'bottom-4'} right-4 z-40 w-[286px] sm:w-[316px] rounded-2xl bg-[#182023]/95 backdrop-blur-md border border-[#BFC9C1]/15 shadow-2xl overflow-hidden text-[#BFC9C1] transition-all`}
    >
      {/* Top Bar */}
      <div className="px-3.5 py-2.5 border-b border-[#BFC9C1]/10 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {job.completed ? (
            <CheckCircle2 className="w-3.5 h-3.5 text-[#FF9E6D] shrink-0" />
          ) : (
            <Loader2 className="w-3.5 h-3.5 text-[#F4835B] animate-spin shrink-0" />
          )}
          <span
            data-testid="pip-stage-label"
            className="text-xs font-semibold text-[#E6EDE8] truncate"
          >
            {job.completed ? 'Ready to Watch' : job.stage}
          </span>
          <span className="font-mono text-[11px] text-[#6E7E7B] shrink-0">
            {job.percent}%
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            data-testid="pip-collapse-btn"
            aria-label={collapsed ? 'Expand mini preview' : 'Collapse mini preview'}
            onClick={() => setCollapsed((v) => !v)}
            className="w-7 h-7 rounded-md hover:bg-[#1E282C] inline-flex items-center justify-center text-[#6E7E7B] hover:text-[#E6EDE8] cursor-pointer"
          >
            {collapsed ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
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
            width: `${Math.max(4, Math.min(100, job.percent))}%`,
            background: 'linear-gradient(90deg, #F4835B 0%, #FF9E6D 70%, #FFF1DC 100%)',
          }}
        />
      </div>

      {!collapsed && (
        <div className="p-3.5 space-y-3">
          {/* Live Keyframe Miniature Stage Preview */}
          <button
            type="button"
            onClick={onWatch}
            className="w-full relative h-[112px] rounded-xl overflow-hidden border border-[#BFC9C1]/12 bg-[#111618] text-left group cursor-pointer"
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
                <span>Download MP4</span>
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between text-[11px] text-[#6E7E7B]">
              <span>Running in background — keep chatting</span>
              <button
                type="button"
                onClick={onWatch}
                className="text-[#FF9E6D] hover:underline font-medium cursor-pointer"
              >
                Open Stage
              </button>
            </div>
          )}
        </div>
      )}
    </aside>
  );
};
