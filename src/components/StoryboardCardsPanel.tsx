import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Edit3,
  Film,
  Image as ImageIcon,
  Layers,
  Loader2,
  Play,
  RefreshCw,
  Smartphone,
  Sparkles,
  Volume2,
} from 'lucide-react';
import {
  CONTENT_MODE_CONFIG,
  NARRATIVE_SCOPE_CONFIG,
  VISUAL_DIRECTION_CONFIG,
  type DirectorScene,
  type HybridVisualTag,
  type TrailerProject,
} from '../types/trailer';
import {
  buildCleanDisplayText,
  buildSpokenTtsScript,
  cleanPublicDomain,
} from '../engine/brandUtils';
import {
  estimateMediaCost,
  matchScreenshotByFeatureTag,
} from '../engine/workspaceStore';
import { getTotalDurationSec } from '../engine/timeline';

interface StoryboardCardsPanelProps {
  project: TrailerProject;
  isProducing: boolean;
  pipelineStatusText: string | null;
  pipelineError: string | null;
  regeneratingSceneIndex: number | null;
  hasProducedVideo: boolean;
  onBackToDirect: () => void;
  onProduceFilm: () => Promise<void>;
  onOpenPlayer: (sceneIndex?: number) => void;
  onUpdateScene: (sceneIndex: number, updater: (scene: DirectorScene) => DirectorScene) => void;
  onRegenerateScene: (sceneIndex: number) => Promise<void>;
}

function getSceneVisualTag(scene: DirectorScene): HybridVisualTag {
  if (scene.visualTag) return scene.visualTag;
  if (scene.visualWorld === 'full_bleed_broll') return 'OMNI LIVE VIDEO';
  if (scene.visualWorld === 'light_mode_ui' || scene.visualWorld === 'dark_3d_glass') {
    return 'REAL PHONE UI';
  }
  return 'EDITORIAL MOTION';
}

const BADGE_META: Record<
  HybridVisualTag,
  { label: string; badgeClass: string; icon: 'video' | 'phone' | 'editorial' }
> = {
  'OMNI LIVE VIDEO': {
    label: 'Live Clip',
    badgeClass: 'bg-[#081512]/90 text-emerald-300 border-emerald-500/45',
    icon: 'video',
  },
  'REAL PHONE UI': {
    label: 'UI Screen',
    badgeClass: 'bg-[#08131E]/90 text-sky-300 border-sky-500/45',
    icon: 'phone',
  },
  'EDITORIAL MOTION': {
    label: 'Editorial',
    badgeClass: 'bg-[#171208]/90 text-amber-300 border-amber-500/45',
    icon: 'editorial',
  },
};

const TAG_CYCLE: HybridVisualTag[] = ['OMNI LIVE VIDEO', 'REAL PHONE UI', 'EDITORIAL MOTION'];

export const StoryboardCardsPanel: React.FC<StoryboardCardsPanelProps> = ({
  project,
  isProducing,
  pipelineStatusText,
  pipelineError,
  regeneratingSceneIndex,
  hasProducedVideo,
  onBackToDirect,
  onProduceFilm,
  onOpenPlayer,
  onUpdateScene,
  onRegenerateScene,
}) => {
  const [editingIndex, setEditingIndex] = useState<number | null>(null);

  const totalSec = getTotalDurationSec(project.scenes, project.format.bpm);
  const cleanRoot = cleanPublicDomain(project.brand.publicDomain || project.brand.url, 'example.com');
  const speechOpts = {
    productName: project.brand.productName,
    spokenPronunciation: project.brand.spokenPronunciation,
  };
  const directionLabel =
    VISUAL_DIRECTION_CONFIG[project.visualDirection]?.label || 'Luxury Editorial';
  const modeLabel = CONTENT_MODE_CONFIG[project.contentMode]?.shortLabel || 'Product Ad';
  const scopeLabel = NARRATIVE_SCOPE_CONFIG[project.narrativeScope]?.shortLabel || 'Full System';
  const brandLogoSrc = project.brand.cleanedLogoDataUrl || project.brand.logoUrl || '';

  const costEstimate = useMemo(
    () =>
      estimateMediaCost({
        targetDurationSec: project.targetDurationSec,
        useOmniVideo: project.veoBrollClipCount > 0,
        useStudioMusic: project.useStudioMusic,
      }),
    [project.targetDurationSec, project.veoBrollClipCount, project.useStudioMusic]
  );

  return (
    <section
      aria-label="Step 2 Storyboard"
      data-testid="storyboard-step-panel"
      className="flex-1 min-w-0 bg-[#07090E] flex flex-col overflow-hidden"
    >
      {/* Top Action Bar with Transparent Upfront Media Cost Badge & Produce / Preview CTAs */}
      <div className="px-4 sm:px-6 py-3.5 border-b border-[#181E2A] bg-[#0C1018] flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onBackToDirect}
              className="h-8 px-2.5 rounded-lg bg-[#141B28] hover:bg-[#1C2536] border border-[#243047] text-xs text-slate-300 inline-flex items-center gap-1 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Direct
            </button>
            <h2 className="text-sm sm:text-base font-semibold text-slate-100 truncate">
              {hasProducedVideo ? 'Produced Storyboard' : 'Review Storyboard'}
            </h2>
            <span className="text-xs text-slate-400 font-mono tabular-nums">
              {project.scenes.length} beats · {totalSec.toFixed(1)}s · {modeLabel} · {scopeLabel}
            </span>
          </div>

          {/* Transparent Live Upfront Media Cost Badge (always visible BEFORE tapping Produce!) */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span
              data-testid="upfront-cost-badge"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/12 border border-emerald-500/35 text-emerald-300 font-medium tabular-nums"
            >
              <Film className="w-3.5 h-3.5 shrink-0" />
              {costEstimate.summaryLabel}
            </span>
            <span className="text-[11px] text-slate-400 hidden sm:inline">
              {project.brand.productName} · {directionLabel}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            data-testid="storyboard-produce-btn"
            disabled={isProducing}
            onClick={() => void onProduceFilm()}
            className="h-10 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            {isProducing ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Producing...
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5" />
                {hasProducedVideo ? 'Re-Produce Film' : 'Produce Film'}
              </>
            )}
          </button>

          <button
            type="button"
            data-testid="storyboard-preview-btn"
            disabled={isProducing}
            onClick={() => onOpenPlayer(0)}
            className="h-10 px-4 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" />
            Preview &amp; Export
          </button>
        </div>
      </div>

      {/* Studio Status Bar (Live Progress, Real Omni/Nano Banana/Lyria counts, and Exact HTTP Errors — NEVER on Canvas!) */}
      {(pipelineStatusText || pipelineError || project.mediaGenerationReport) && (
        <div
          data-testid="studio-media-status-bar"
          className="px-4 sm:px-6 py-2.5 border-b border-[#181E2A] bg-[#0A0E16] flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs"
        >
          {pipelineStatusText && isProducing && (
            <span className="inline-flex items-center gap-1.5 text-blue-300 font-medium">
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              {pipelineStatusText}
            </span>
          )}
          {pipelineError && (
            <span className="text-red-300 font-medium">{pipelineError}</span>
          )}
          {project.mediaGenerationReport && (
            <>
              {project.mediaGenerationReport.omniRequested > 0 && (
                <span
                  className={
                    project.mediaGenerationReport.omniGenerated > 0
                      ? 'text-emerald-300 font-medium'
                      : 'text-amber-300 font-medium'
                  }
                >
                  Omni Multi-Shot: {project.mediaGenerationReport.omniGenerated}/
                  {project.mediaGenerationReport.omniRequested}
                </span>
              )}
              {(project.mediaGenerationReport.omniPhotoFallbacks ?? 0) > 0 && (
                <span className="text-amber-200">
                  Animated Nano Banana Fallbacks: {project.mediaGenerationReport.omniPhotoFallbacks}
                </span>
              )}
              {project.mediaGenerationReport.editorialImagesRequested > 0 && (
                <span className="text-slate-300">
                  Nano Banana Stills: {project.mediaGenerationReport.editorialImagesGenerated}/
                  {project.mediaGenerationReport.editorialImagesRequested}
                </span>
              )}
              {project.mediaGenerationReport.lyriaModelUsed && (
                <span className="text-sky-300">
                  Music: {project.mediaGenerationReport.lyriaModelUsed}
                </span>
              )}
              {(project.unifiedVoiceoverUrl || project.unifiedVoiceoverWavBase64) && (
                <span className="text-emerald-300">Word-Synced Voiceover Ready</span>
              )}
              {project.mediaGenerationReport.omniErrors.length > 0 && (
                <span className="text-red-300 truncate max-w-xl">
                  Omni Notice: {project.mediaGenerationReport.omniErrors[0]}
                </span>
              )}
            </>
          )}
        </div>
      )}

      {/* Lightweight Visual Beat Cards Grid (Zero <canvas>, Zero <video>, Zero AudioContext) */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="max-w-7xl mx-auto grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {project.scenes.map((scene, idx) => {
            const tag = getSceneVisualTag(scene);
            const badge = BADGE_META[tag];
            const isCta = scene.sceneType === 'earned_cta' || idx === project.scenes.length - 1;
            const isEditing = editingIndex === idx;
            const isRegenerating = regeneratingSceneIndex === idx;
            const durSec = Number(scene.durationSec ?? 2.1);

            const propKey = scene.metaphorAssetId || `prop-${scene.id}`;
            const propAsset = project.editorialProps?.[propKey];
            const brollKey =
              scene.brollAssetId ||
              (typeof scene.clipSlotIndex === 'number'
                ? `omni-slot-${scene.clipSlotIndex}`
                : `broll-${scene.id}`);
            const hasLiveOmni = Boolean(project.brollVideos?.[brollKey]?.url);

            const matchedShot =
              tag === 'REAL PHONE UI'
                ? matchScreenshotByFeatureTag(
                    project.brand.screenshots,
                    scene.featureTag,
                    `${scene.displayText || ''} ${scene.narrationLine || ''}`
                  )
                : null;
            const shotAsset = matchedShot?.screenshot || null;

            const displayHeadline = buildCleanDisplayText(
              scene.displayText || scene.kineticText.headline,
              cleanRoot,
              speechOpts
            );
            const primarySfx = scene.sfxTriggers?.[0]?.type?.replace(/_/g, ' ') || 'clean cut';
            const mgKind =
              scene.motionGraphic?.kind === 'system_flowchart'
                ? 'System Flowchart'
                : scene.motionGraphic?.kind === 'notification_card'
                  ? 'Phone Alert'
                  : 'Editorial Poster';

            return (
              <article
                key={scene.id}
                data-testid={`storyboard-card-${idx + 1}`}
                className="rounded-xl bg-[#0F1420] border border-[#1E2738] hover:border-[#2C3A52] transition-colors flex flex-col overflow-hidden"
              >
                {/* Visual Preview Thumbnail */}
                <div
                  className={`relative h-32 w-full overflow-hidden flex items-center justify-center border-b border-[#1B2333] ${
                    isCta
                      ? 'bg-[#FAF8F5]'
                      : tag === 'OMNI LIVE VIDEO'
                        ? 'bg-gradient-to-br from-[#0B1628] via-[#0E2438] to-[#0A1320]'
                        : tag === 'REAL PHONE UI'
                          ? 'bg-gradient-to-br from-[#0B1F2A] via-[#0E2D3A] to-[#081520]'
                          : 'bg-gradient-to-br from-[#12213D] via-[#172844] to-[#0B1424]'
                  }`}
                >
                  {isCta ? (
                    <div className="flex flex-col items-center justify-center gap-1.5 px-3 text-center">
                      {brandLogoSrc ? (
                        <img
                          src={brandLogoSrc}
                          alt={project.brand.productName}
                          loading="lazy"
                          decoding="async"
                          className="w-9 h-9 object-contain rounded-lg bg-white p-1 border border-slate-200 shadow-sm"
                        />
                      ) : (
                        <div className="w-9 h-9 rounded-lg bg-[#0B3061] text-emerald-400 font-bold text-sm flex items-center justify-center">
                          {(project.brand.productName || 'B').slice(0, 1).toUpperCase()}
                        </div>
                      )}
                      <span className="px-2.5 py-0.5 rounded-md bg-[#0A1128] text-white font-mono text-[10px] font-semibold">
                        {project.contentMode === 'organic_value_story'
                          ? `Comment "${project.organicCommentKeyword || 'SYSTEM'}" · ${cleanRoot}`
                          : `Free Trial · ${cleanRoot}`}
                      </span>
                    </div>
                  ) : propAsset?.dataUrl ? (
                    <img
                      src={propAsset.dataUrl}
                      alt={displayHeadline}
                      loading="lazy"
                      decoding="async"
                      className="w-full h-full object-cover opacity-90"
                    />
                  ) : shotAsset?.dataUrl ? (
                    <div className="h-26 w-16 rounded-lg border-2 border-slate-700 bg-white overflow-hidden shadow-lg">
                      <img
                        src={shotAsset.dataUrl}
                        alt={shotAsset.name}
                        loading="lazy"
                        decoding="async"
                        className="w-full h-full object-cover"
                      />
                    </div>
                  ) : tag === 'OMNI LIVE VIDEO' ? (
                    <div className="px-4 text-center space-y-1.5">
                      <div className="text-[11px] font-medium text-emerald-300 font-mono tabular-nums">
                        {hasLiveOmni
                          ? `Multi-Shot Clip Ready · ${(scene.clipStartSec ?? 0).toFixed(1)}s–${(scene.clipEndSec ?? durSec).toFixed(1)}s`
                          : `Multi-Shot Window · ${(scene.clipStartSec ?? 0).toFixed(1)}s–${(scene.clipEndSec ?? durSec).toFixed(1)}s`}
                      </div>
                      <p className="text-[11px] text-slate-300/90 line-clamp-2 max-w-[260px]">
                        {scene.brollQuery || displayHeadline}
                      </p>
                    </div>
                  ) : (
                    <div className="px-4 text-center space-y-1.5">
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-sky-300 flex items-center justify-center gap-1">
                        <Layers className="w-3 h-3" />
                        {mgKind}
                      </div>
                      <p className="text-xs font-semibold text-white line-clamp-2 max-w-[260px]">
                        {scene.motionGraphic?.nodes?.join(' → ') || displayHeadline}
                      </p>
                    </div>
                  )}

                  {/* Top-left scene index & duration */}
                  <div className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-mono font-semibold text-slate-100 tabular-nums">
                    {String(idx + 1).padStart(2, '0')} · {durSec.toFixed(1)}s
                  </div>

                  {/* Top-right Layer indicator */}
                  <div
                    className={`absolute top-2 right-2 px-2 py-0.5 rounded border text-[10px] font-medium inline-flex items-center gap-1 backdrop-blur-xs ${badge.badgeClass}`}
                  >
                    {badge.icon === 'video' && <Film className="w-2.5 h-2.5" />}
                    {badge.icon === 'phone' && <Smartphone className="w-2.5 h-2.5" />}
                    {badge.icon === 'editorial' && <ImageIcon className="w-2.5 h-2.5" />}
                    {badge.label}
                  </div>
                </div>

                {/* Card Copy & Controls */}
                <div className="p-3.5 flex-1 flex flex-col justify-between gap-3">
                  <div className="space-y-1.5">
                    <div className="text-xs font-semibold text-slate-100 leading-snug">
                      {displayHeadline}
                    </div>
                    <p className="text-[11px] text-slate-400 leading-relaxed line-clamp-2">
                      {scene.narrationLine}
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-slate-500 pt-0.5">
                      <Volume2 className="w-3 h-3 shrink-0" />
                      <span className="capitalize">{primarySfx}</span>
                      {scene.featureTag && (
                        <>
                          <span>·</span>
                          <span className="font-mono text-sky-400/90 truncate">
                            #{scene.featureTag}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Inline Quick Edit Drawer */}
                  {isEditing && (
                    <div className="p-2.5 rounded-lg bg-[#090C13] border border-[#222E44] space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            const nextTag =
                              TAG_CYCLE[(TAG_CYCLE.indexOf(tag) + 1) % TAG_CYCLE.length];
                            onUpdateScene(idx, (s) => ({
                              ...s,
                              visualTag: nextTag,
                              clipSlotIndex: nextTag === 'OMNI LIVE VIDEO' ? 0 : undefined,
                              visualWorld:
                                nextTag === 'OMNI LIVE VIDEO'
                                  ? 'full_bleed_broll'
                                  : nextTag === 'REAL PHONE UI'
                                    ? 'light_mode_ui'
                                    : project.visualDirection === 'kinetic_collage'
                                      ? 'white_collage_metaphor'
                                      : 'editorial_color_typography',
                            }));
                          }}
                          className="h-8 text-[11px] px-2.5 rounded bg-[#141B29] border border-[#29364E] text-slate-200 hover:border-blue-500 cursor-pointer"
                        >
                          Layer: {badge.label}
                        </button>
                        <label className="flex items-center gap-1 text-[11px] text-slate-400">
                          <span>Sec</span>
                          <input
                            type="number"
                            min={1.5}
                            max={6.5}
                            step={0.1}
                            value={Number(durSec.toFixed(1))}
                            onChange={(e) => {
                              const v = Math.max(
                                1.5,
                                Math.min(6.5, Number(e.target.value) || 2.1)
                              );
                              onUpdateScene(idx, (s) => ({ ...s, durationSec: v }));
                            }}
                            className="w-16 h-8 px-2 rounded bg-[#0E131E] border border-[#263147] text-slate-100 font-mono text-[11px]"
                          />
                        </label>
                      </div>

                      <div className="space-y-1">
                        <label className="block text-[10px] text-slate-400">
                          On-Screen Text (clean {cleanRoot})
                        </label>
                        <input
                          type="text"
                          value={scene.displayText || scene.kineticText.headline}
                          onChange={(e) => {
                            const cleaned = buildCleanDisplayText(
                              e.target.value,
                              cleanRoot,
                              speechOpts
                            );
                            onUpdateScene(idx, (s) => ({
                              ...s,
                              displayText: cleaned,
                              kineticText: { ...s.kineticText, headline: cleaned },
                              motionGraphic: s.motionGraphic
                                ? { ...s.motionGraphic, highlightText: cleaned }
                                : s.motionGraphic,
                            }));
                          }}
                          className="w-full h-9 px-2.5 rounded bg-[#0E131E] border border-[#263147] text-xs text-slate-100 focus:outline-none focus:border-blue-500"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="block text-[10px] text-slate-400">
                          Voiceover Script
                        </label>
                        <textarea
                          rows={2}
                          value={scene.narrationLine}
                          onChange={(e) => {
                            const raw = e.target.value;
                            onUpdateScene(idx, (s) => ({
                              ...s,
                              narrationLine: buildCleanDisplayText(raw, cleanRoot, speechOpts),
                              spokenText: buildSpokenTtsScript(raw, cleanRoot, speechOpts),
                            }));
                          }}
                          className="w-full p-2 rounded bg-[#0E131E] border border-[#263147] text-xs text-slate-200 focus:outline-none focus:border-blue-500 resize-none"
                        />
                      </div>
                    </div>
                  )}

                  {/* Footer Card Controls */}
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#182030]">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEditingIndex(isEditing ? null : idx)}
                        className={`h-8 px-2.5 rounded-lg border text-[11px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer ${
                          isEditing
                            ? 'bg-blue-600/20 border-blue-500/60 text-blue-200'
                            : 'bg-[#141A26] hover:bg-[#1B2434] border-[#253046] text-slate-300'
                        }`}
                      >
                        {isEditing ? (
                          <>
                            <Check className="w-3 h-3" />
                            Done
                          </>
                        ) : (
                          <>
                            <Edit3 className="w-3 h-3" />
                            Edit
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        disabled={isProducing || regeneratingSceneIndex !== null}
                        onClick={() => void onRegenerateScene(idx)}
                        className="h-8 px-2.5 rounded-lg bg-[#141A26] hover:bg-[#1B2434] disabled:opacity-40 border border-[#253046] text-[11px] font-medium text-slate-300 inline-flex items-center gap-1 transition-colors cursor-pointer"
                      >
                        {isRegenerating ? (
                          <Loader2 className="w-3 h-3 animate-spin text-blue-400" />
                        ) : (
                          <RefreshCw className="w-3 h-3 text-emerald-400" />
                        )}
                        Regen
                      </button>
                    </div>

                    <button
                      type="button"
                      disabled={isProducing}
                      onClick={() => onOpenPlayer(idx)}
                      className="h-8 px-2.5 rounded-lg bg-blue-600/15 hover:bg-blue-600/25 border border-blue-500/35 text-[11px] font-medium text-blue-300 inline-flex items-center gap-1 transition-colors cursor-pointer"
                    >
                      <Play className="w-3 h-3" />
                      Preview
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
};
