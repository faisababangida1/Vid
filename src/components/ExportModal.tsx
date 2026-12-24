import React, { useMemo, useState } from 'react';
import {
  X,
  Download,
  Film,
  FileJson,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Server,
  Cpu,
  Copy,
  Check,
  Share2,
  RotateCcw,
} from 'lucide-react';
import type { TrailerProject } from '../types/trailer';
import {
  EXPORT_QUALITY_PRESETS,
  resolveExportDimensions,
  type ExportProgressUpdate,
  type ExportQualityPreset,
  type ExportRenderEngine,
  type ExportedVideoResult,
} from '../engine/videoExporter';
import { getTotalDurationSec, getTotalFrames } from '../engine/timeline';
import { buildReadyToPostSocialKit } from '../engine/socialKit';

interface ExportModalProps {
  isOpen: boolean;
  project: TrailerProject;
  qualityPreset: ExportQualityPreset;
  renderEngine: ExportRenderEngine;
  hasFfmpeg: boolean;
  isMobileDevice: boolean;
  hasHardwareEncoder: boolean | null;
  onChangeQualityPreset: (preset: ExportQualityPreset) => void;
  onChangeRenderEngine: (engine: ExportRenderEngine) => void;
  isExporting: boolean;
  progress: ExportProgressUpdate | null;
  result: ExportedVideoResult | null;
  error: string | null;
  onStartExport: () => void;
  onCancelExport: () => void;
  onClose: () => void;
  onDownloadProjectJson: () => void;
  onResetWorkspace?: () => void;
}

const PRESET_ORDER: ExportQualityPreset[] = [
  'fast_540p',
  'hd_720p',
  'full_1080p',
  'master_60fps',
];

type ExportModalTab = 'mp4' | 'social';

export const ExportModal: React.FC<ExportModalProps> = ({
  isOpen,
  project,
  qualityPreset,
  renderEngine,
  hasFfmpeg,
  isMobileDevice,
  hasHardwareEncoder,
  onChangeQualityPreset,
  onChangeRenderEngine,
  isExporting,
  progress,
  result,
  error,
  onStartExport,
  onCancelExport,
  onClose,
  onDownloadProjectJson,
  onResetWorkspace,
}) => {
  const [activeTab, setActiveTab] = useState<ExportModalTab>('mp4');
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const socialKit = useMemo(() => buildReadyToPostSocialKit(project), [project]);

  if (!isOpen) return null;

  const copyTextToClipboard = async (key: string, text: string) => {
    let copied = false;
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        copied = true;
      } catch {
        copied = false;
      }
    }

    if (!copied) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        copied = true;
      } catch {
        copied = false;
      }
    }

    if (copied) {
      setCopiedField(key);
      setTimeout(() => {
        setCopiedField((cur) => (cur === key ? null : cur));
      }, 2000);
    }
  };

  const effectiveEngine: ExportRenderEngine = hasFfmpeg ? renderEngine : 'browser_webcodecs';
  const targetDims = resolveExportDimensions(project.format.aspectRatio, qualityPreset);
  const totalFrames = getTotalFrames(project.scenes, project.format.bpm, targetDims.fps);
  const durationSec = getTotalDurationSec(project.scenes, project.format.bpm).toFixed(1);
  const hasUnifiedVo = Boolean(
    project.unifiedVoiceoverUrl || project.unifiedVoiceoverWavBase64
  );
  const hasLyria = Boolean(
    (project.lyriaMusicUrl || project.lyriaMusicBase64) && project.useStudioMusic
  );

  const socialCards: Array<{
    key: string;
    label: string;
    badge: string;
    value: string;
  }> = [
    {
      key: 'cover',
      label: 'Video Cover Headline',
      badge: '3–6 Bold Thumbnail Words',
      value: socialKit.videoCoverHeadline,
    },
    {
      key: 'tiktok',
      label: 'TikTok Caption',
      badge: 'Search-Optimized + Hashtags',
      value: socialKit.tiktokCaption,
    },
    {
      key: 'reels',
      label: 'Instagram Reels Caption',
      badge: 'Story Hook + Clean Domain CTA',
      value: socialKit.instagramReelsCaption,
    },
    {
      key: 'comment',
      label: 'Pinned First Comment',
      badge: 'Comment Spark Question',
      value: socialKit.pinnedFirstComment,
    },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
    >
      <div className="w-full max-w-lg max-h-[90vh] rounded-xl bg-[#12161F] border border-[#252E40] shadow-2xl flex flex-col overflow-hidden">
        <div className="px-5 pt-4 pb-0 border-b border-[#1E2533] shrink-0">
          <div className="flex items-center justify-between pb-3">
            <div className="flex items-center gap-2">
              <Film className="w-4 h-4 text-blue-400" />
              <h2 id="export-modal-title" className="text-base font-semibold text-slate-100">
                Export & Publish Kit
              </h2>
            </div>
            <button
              type="button"
              aria-label="Close export modal"
              disabled={isExporting}
              onClick={onClose}
              className="p-1 rounded-lg text-slate-400 hover:text-white disabled:opacity-40 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* 2-Tab Bar: Export MP4 + Ready to Post Social Kit */}
          <div role="tablist" aria-label="Export and social kit tabs" className="flex items-center gap-5 text-xs">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'mp4'}
              onClick={() => setActiveTab('mp4')}
              className={`pb-2.5 border-b-2 font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                activeTab === 'mp4'
                  ? 'border-blue-500 text-white'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              <Film className="w-3.5 h-3.5" />
              <span>Export MP4</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'social'}
              onClick={() => setActiveTab('social')}
              className={`pb-2.5 border-b-2 font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                activeTab === 'social'
                  ? 'border-blue-500 text-white'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              <Share2 className="w-3.5 h-3.5 text-emerald-400" />
              <span>Ready to Post</span>
              <span className="px-1.5 py-0.2 rounded bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-mono text-emerald-300">
                4
              </span>
            </button>
          </div>
        </div>

        {activeTab === 'mp4' ? (
          <div className="p-5 space-y-4 overflow-y-auto">
            {/* Speed & Resolution Preset Selector (Mobile Memory Guard caps 1080p to 30fps on phones) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-300 font-medium">Render Quality & Frame Rate</span>
                <span className="font-mono text-[11px] text-slate-400">
                  {isMobileDevice
                    ? 'Mobile Memory Guard Active'
                    : hasHardwareEncoder
                      ? 'Single-Context GPU Ready'
                      : 'Single-Context Safe Mode'}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {PRESET_ORDER.map((presetId) => {
                  const spec = EXPORT_QUALITY_PRESETS[presetId];
                  const lockedOnMobile = Boolean(spec.desktopOnly && isMobileDevice);
                  const active = qualityPreset === presetId;
                  return (
                    <button
                      key={presetId}
                      type="button"
                      disabled={isExporting || lockedOnMobile}
                      onClick={() => onChangeQualityPreset(presetId)}
                      className={`px-2.5 py-2 rounded-lg border text-left transition-colors cursor-pointer disabled:opacity-40 ${
                        active
                          ? 'bg-blue-600/20 border-blue-500 text-white'
                          : 'bg-[#0B0D12] border-[#1E2533] text-slate-300 hover:border-[#2F3B52]'
                      }`}
                    >
                      <div className="text-xs font-semibold truncate">{spec.label}</div>
                      <div className="text-[10px] font-mono text-slate-400 truncate mt-0.5">
                        {lockedOnMobile ? 'Desktop only' : spec.shortDesc}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Crash-Proof Render Engine Selector (only shows Server FFmpeg when real libx264 binary exists) */}
            {hasFfmpeg ? (
              <div className="space-y-1.5">
                <span className="block text-xs text-slate-300 font-medium">
                  1080p Encoding Pipeline
                </span>
                <div
                  role="group"
                  aria-label="MP4 encoding pipeline"
                  className="grid grid-cols-2 gap-2"
                >
                  <button
                    type="button"
                    disabled={isExporting}
                    aria-pressed={effectiveEngine === 'browser_webcodecs'}
                    onClick={() => onChangeRenderEngine('browser_webcodecs')}
                    className={`px-3 py-2 rounded-lg border text-left transition-colors cursor-pointer disabled:opacity-50 ${
                      effectiveEngine === 'browser_webcodecs'
                        ? 'bg-blue-600/20 border-blue-500 text-white'
                        : 'bg-[#0B0D12] border-[#1E2533] text-slate-300 hover:border-[#2F3B52]'
                    }`}
                  >
                    <div className="text-xs font-semibold flex items-center gap-1.5">
                      <Cpu className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                      <span className="truncate">Browser WebCodecs</span>
                    </div>
                    <div className="text-[10px] text-slate-400 mt-0.5 truncate">
                      Single-context · Queue ≤ 2
                    </div>
                  </button>

                  <button
                    type="button"
                    disabled={isExporting}
                    aria-pressed={effectiveEngine === 'server_ffmpeg'}
                    onClick={() => onChangeRenderEngine('server_ffmpeg')}
                    className={`px-3 py-2 rounded-lg border text-left transition-colors cursor-pointer disabled:opacity-50 ${
                      effectiveEngine === 'server_ffmpeg'
                        ? 'bg-blue-600/20 border-blue-500 text-white'
                        : 'bg-[#0B0D12] border-[#1E2533] text-slate-300 hover:border-[#2F3B52]'
                    }`}
                  >
                    <div className="text-xs font-semibold flex items-center gap-1.5">
                      <Server className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span className="truncate">Server FFmpeg MP4</span>
                    </div>
                    <div className="text-[10px] text-slate-400 mt-0.5 truncate">
                      Zero mobile RAM · libx264
                    </div>
                  </button>
                </div>
              </div>
            ) : (
              <div className="px-3.5 py-2.5 rounded-lg bg-[#0B0D12] border border-[#1E2533] flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <Cpu className="w-4 h-4 text-blue-400 shrink-0" />
                  <span className="text-slate-200 font-medium truncate">
                    Browser WebCodecs MP4 (Single-Context Safe Mode)
                  </span>
                </div>
                <span className="font-mono text-[10px] text-emerald-400 shrink-0">
                  30fps · Queue ≤ 2
                </span>
              </div>
            )}

            {/* Render Spec Summary */}
            <div className="grid grid-cols-2 gap-3 bg-[#0B0D12] border border-[#1E2533] rounded-lg p-3.5 text-xs">
              <div>
                <span className="text-slate-400 block">Output Resolution</span>
                <span className="font-mono text-slate-100 font-semibold mt-0.5 block tabular-nums">
                  {targetDims.width}×{targetDims.height} ({project.format.aspectRatio})
                </span>
              </div>
              <div>
                <span className="text-slate-400 block">Frame Rate & Runtime</span>
                <span className="font-mono text-slate-100 font-semibold mt-0.5 block tabular-nums">
                  {targetDims.fps}fps · {durationSec}s ({totalFrames} frames)
                </span>
              </div>
              <div>
                <span className="text-slate-400 block">Container & Codec Ladder</span>
                <span className="font-mono text-emerald-300 mt-0.5 block">
                  MP4 FastStart · H.264 L4.2→4.0 + 48kHz AAC
                </span>
              </div>
              <div>
                <span className="text-slate-400 block">Broadcast Audio & Shutter</span>
                <span className="text-slate-100 mt-0.5 block truncate">
                  -16 LUFS · {hasLyria ? project.lyriaMusicModel || 'Lyria 3.5' : '4-Stem'}
                  {hasUnifiedVo || project.voiceVolume > 0 ? ' + VO' : ''} ·{' '}
                  {project.format.shutterAngleDeg ?? project.styleBible?.shutterAngleDeg ?? 180}° shutter
                </span>
              </div>
            </div>

            {/* Live Encoding Progress */}
            {isExporting && progress && (
              <div className="space-y-2 bg-[#0B0D12] border border-blue-500/40 rounded-lg p-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-200 font-medium flex items-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-400" />
                    {progress.phase === 'mixing_audio' &&
                      'Ensuring voiceover & mastering stereo audio to -16 LUFS...'}
                    {progress.phase === 'encoding_frames' &&
                      `Rendering Frame ${progress.currentFrame} / ${progress.totalFrames}`}
                    {progress.phase === 'finalizing' && 'Muxing fastStart H.264 + AAC MP4...'}
                  </span>
                  <span className="font-mono text-blue-400 tabular-nums">{progress.percent}%</span>
                </div>
                <div className="h-2 w-full bg-[#181E2A] rounded-full overflow-hidden">
                  <div
                    style={{ width: `${progress.percent}%` }}
                    className="h-full bg-blue-500 transition-all duration-150"
                  />
                </div>
                <p className="text-[11px] font-mono text-slate-400">
                  Pipeline: {progress.containerLabel}
                </p>
              </div>
            )}

            {/* Completed Export Ready Card */}
            {!isExporting && result && (
              <div className="bg-emerald-950/30 border border-emerald-500/40 rounded-lg p-4 space-y-3">
                <div className="flex items-start gap-2.5">
                  <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                  <div className="text-xs">
                    <div className="font-semibold text-emerald-200">
                      Render Complete · {result.containerLabel}
                    </div>
                    <div className="text-slate-300 font-mono mt-0.5 tabular-nums">
                      {result.filename} · {result.fileSizeMb} MB · {result.durationSec.toFixed(1)}s
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <a
                    href={result.downloadUrl}
                    download={result.filename}
                    rel="noopener"
                    className="py-2.5 px-3 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    Download MP4
                  </a>
                  {onResetWorkspace ? (
                    <button
                      type="button"
                      onClick={onResetWorkspace}
                      className="py-2.5 px-3 bg-blue-600/20 hover:bg-blue-600/30 border border-blue-500/50 text-blue-100 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5 text-blue-300" />
                      New Video / Reset Workspace
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setActiveTab('social')}
                      className="py-2.5 px-3 bg-[#172235] hover:bg-[#1F2E47] border border-[#2C3E5E] text-slate-100 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <Share2 className="w-3.5 h-3.5 text-emerald-400" />
                      Copy Social Captions
                    </button>
                  )}
                </div>
                {onResetWorkspace && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('social')}
                    className="w-full py-2 px-3 bg-[#172235] hover:bg-[#1F2E47] border border-[#2C3E5E] text-slate-100 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Share2 className="w-3.5 h-3.5 text-emerald-400" />
                    Copy Ready-to-Post Social Captions
                  </button>
                )}
              </div>
            )}

            {/* Error Banner */}
            {!isExporting && error && (
              <div className="bg-red-950/30 border border-red-500/40 rounded-lg p-3.5 text-xs text-red-300 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}
          </div>
        ) : (
          /* Ready-to-Post Social Kit Tab */
          <div className="p-5 space-y-3 overflow-y-auto">
            {socialCards.map((card) => {
              const isCopied = copiedField === card.key;
              return (
                <div
                  key={card.key}
                  className="p-3.5 rounded-lg bg-[#0B0D12] border border-[#1E2533] space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-xs font-semibold text-slate-100">
                        {card.label}
                      </span>
                      <span className="ml-2 text-[10px] text-slate-400">
                        {card.badge}
                      </span>
                    </div>
                    <button
                      type="button"
                      aria-label={`Copy ${card.label}`}
                      onClick={() => void copyTextToClipboard(card.key, card.value)}
                      className={`px-2.5 py-1 rounded-md border text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer shrink-0 ${
                        isCopied
                          ? 'bg-emerald-600/20 border-emerald-500/60 text-emerald-200'
                          : 'bg-[#161D2B] hover:bg-[#1E283B] border-[#28344B] text-slate-200'
                      }`}
                    >
                      {isCopied ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-400" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3 text-blue-400" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>
                  <p className="text-xs text-slate-300 whitespace-pre-line leading-relaxed select-text">
                    {card.value}
                  </p>
                </div>
              );
            })}
          </div>
        )}

        {/* Footer Actions */}
        <div className="px-5 py-3.5 border-t border-[#1E2533] bg-[#0E121A] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isExporting}
              onClick={onDownloadProjectJson}
              className="px-2.5 py-2 bg-[#161C28] hover:bg-[#1E2636] disabled:opacity-40 border border-[#252E40] rounded-lg text-xs text-slate-200 flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <FileJson className="w-3.5 h-3.5 text-slate-400" />
              Director JSON
            </button>
            {onResetWorkspace && (
              <button
                type="button"
                disabled={isExporting}
                onClick={onResetWorkspace}
                title="Clear timeline & render cache for a fresh video while keeping Saved Brand Kit"
                className="px-2.5 py-2 bg-[#161C28] hover:bg-[#1E2636] disabled:opacity-40 border border-[#252E40] rounded-lg text-xs text-slate-200 flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5 text-blue-400" />
                New Video
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {isExporting ? (
              <button
                type="button"
                onClick={onCancelExport}
                className="px-4 py-2 bg-red-600/20 hover:bg-red-600/30 border border-red-500/50 text-red-200 text-xs font-medium rounded-lg cursor-pointer whitespace-nowrap"
              >
                Cancel Render
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setActiveTab('mp4');
                  onStartExport();
                }}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Film className="w-3.5 h-3.5" />
                {result ? 'Render Again' : 'Render & Download MP4'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
