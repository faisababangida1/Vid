import React, { useEffect, useRef, useState } from 'react';
import {
  Play,
  Pause,
  SkipBack,
  ChevronLeft,
  ChevronRight,
  Repeat,
  Volume2,
  VolumeX,
  Film,
  ShieldCheck,
  Orbit,
  Aperture,
} from 'lucide-react';
import {
  VISUAL_DIRECTION_CONFIG,
  type ShutterAnglePreset,
  type TrailerProject,
} from '../types/trailer';
import {
  formatTimecode,
  getTotalDurationSec,
  getTotalFrames,
  resolveSceneAtFrame,
} from '../engine/timeline';
import { resolveLivePreviewDimensions } from '../engine/exportPresets';
import type { ThreeMotionStageEngine } from '../engine/threeMotionStage';
import type { LiveStudioAudioController } from '../engine/audioEngine';
import { ConversationalDirectorBar } from './ConversationalDirectorBar';

interface MotionStageProps {
  project: TrailerProject;
  currentFrame: number;
  isPlaying: boolean;
  isLooping: boolean;
  isMuted: boolean;
  isExportSuspended?: boolean;
  mobileSafeMode?: boolean;
  imageCache: Map<string, HTMLImageElement>;
  imageCacheVersion: number;
  videoCache: Map<string, HTMLVideoElement>;
  videoCacheVersion: number;
  audioController: LiveStudioAudioController;
  stageEngineRef: React.MutableRefObject<ThreeMotionStageEngine | null>;
  onFrameChange: (frame: number) => void;
  onTogglePlay: () => void;
  onStopPlay: () => void;
  onToggleLoop: () => void;
  onToggleMute: () => void;
  onApplyDirectorPrompt: (prompt: string) => Promise<void>;
  isApplyingPatch: boolean;
  lastPatchSummary: string | null;
  hideInlineDirectorBar?: boolean;
}

export const MotionStage: React.FC<MotionStageProps> = ({
  project,
  currentFrame,
  isPlaying,
  isLooping,
  isMuted,
  isExportSuspended = false,
  mobileSafeMode = true,
  imageCache,
  imageCacheVersion,
  videoCache,
  videoCacheVersion,
  audioController,
  stageEngineRef,
  onFrameChange,
  onTogglePlay,
  onStopPlay,
  onToggleLoop,
  onToggleMute,
  onApplyDirectorPrompt,
  isApplyingPatch,
  lastPatchSummary,
  hideInlineDirectorBar = false,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const projectRef = useRef(project);
  projectRef.current = project;

  const loopRef = useRef(isLooping);
  loopRef.current = isLooping;

  const mutedRef = useRef(isMuted);
  mutedRef.current = isMuted;

  const currentFrameRef = useRef(currentFrame);
  currentFrameRef.current = currentFrame;

  const [recoveryEpoch, setRecoveryEpoch] = useState(0);
  const [isFreeOrbit, setIsFreeOrbit] = useState(false);
  const [shutterAngle, setShutterAngle] = useState<ShutterAnglePreset>(
    project.format.shutterAngleDeg ?? project.styleBible?.shutterAngleDeg ?? 180
  );
  const preferWebGlFallbackRef = useRef(false);

  const handleToggleFreeOrbit = () => {
    if (isExportSuspended) return;
    const next = !isFreeOrbit;
    if (next && isPlaying) {
      onStopPlay();
    }
    setIsFreeOrbit(next);
    stageEngineRef.current?.setFreeOrbitEnabled(next);
  };

  const handleCycleShutterAngle = () => {
    const order: ShutterAnglePreset[] = [180, 240, 0];
    const next = order[(order.indexOf(shutterAngle) + 1) % order.length];
    setShutterAngle(next);
    stageEngineRef.current?.setShutterAngle(next);
  };

  // Exit Free Orbit automatically whenever export starts or playback resumes
  useEffect(() => {
    if ((isPlaying || isExportSuspended) && isFreeOrbit) {
      setIsFreeOrbit(false);
      stageEngineRef.current?.setFreeOrbitEnabled(false);
    }
  }, [isPlaying, isExportSuspended, isFreeOrbit, stageEngineRef]);

  // Mount Three.js WebGPU / TSL Motion Stage once per canvas lifecycle.
  // Single-Context Export Guard: completely disposes & releases GPU textures while `isExportSuspended` is true,
  // then cleanly remounts & restores the current frame once export finishes!
  useEffect(() => {
    if (isExportSuspended) {
      if (stageEngineRef.current) {
        stageEngineRef.current.dispose(true);
        stageEngineRef.current = null;
      }
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;
    let active = true;
    let mountedEngine: ThreeMotionStageEngine | null = null;

    void import('../engine/threeMotionStage')
      .then(({ ThreeMotionStageEngine, resolveLivePreviewDimensions }) => {
        if (!active) return;
        const engine = new ThreeMotionStageEngine(canvas, {
          // Mobile Safe Mode: always use single-pass WebGL2 capped at 540px short edge (DPR = 1), zero RoomEnvironment/MSAA/MRT bloom!
          preferWebGL2: mobileSafeMode || preferWebGlFallbackRef.current,
          isMobileMemoryGuard: mobileSafeMode,
          maxShortEdgePx: 540,
          onUnexpectedDeviceLost: () => {
            if (!active || preferWebGlFallbackRef.current) return;
            preferWebGlFallbackRef.current = true;
            setRecoveryEpoch((epoch) => epoch + 1);
          },
        });
        mountedEngine = engine;
        stageEngineRef.current = engine;

        const previewDims = resolveLivePreviewDimensions(
          projectRef.current.format.aspectRatio,
          540
        );
        return engine.ensureInitialized(previewDims.width, previewDims.height).then(() => {
          if (!active) return;
          return engine.renderFrameAt(
            currentFrameRef.current,
            projectRef.current,
            imageCache,
            videoCache
          );
        });
      })
      .catch(() => {});

    return () => {
      active = false;
      if (mountedEngine) {
        if (stageEngineRef.current === mountedEngine) {
          stageEngineRef.current = null;
        }
        mountedEngine.dispose(true);
      }
    };
  }, [imageCache, videoCache, recoveryEpoch, isExportSuspended, mobileSafeMode, stageEngineRef]);

  // On-demand deterministic GPU draw whenever paused or scrubbed
  useEffect(() => {
    if (isPlaying || isExportSuspended) return;
    const engine = stageEngineRef.current;
    if (!engine) return;
    void engine.renderFrameAt(currentFrame, project, imageCache, videoCache).catch(() => {});
  }, [
    currentFrame,
    project,
    imageCache,
    imageCacheVersion,
    videoCache,
    videoCacheVersion,
    isPlaying,
    isExportSuspended,
    recoveryEpoch,
    stageEngineRef,
  ]);

  // Drift-compensated playback loop with software-WebGL afterDraw pacing guard
  useEffect(() => {
    if (!isPlaying || isExportSuspended) {
      audioController.stopPlayback();
      return;
    }

    let rafId = 0;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;
    let drawing = false;

    const startFrame = currentFrameRef.current;
    const fps = projectRef.current.format.fps;
    const startSec = startFrame / fps;
    let wallStartMs = performance.now();
    let audioAnchorSec: number | null = null;
    let lastReactSyncMs = 0;

    const scheduleNextFrame = (cb: FrameRequestCallback) => {
      const engine = stageEngineRef.current;
      if (engine?.isSoftwareGl) {
        timerId = setTimeout(() => {
          if (!cancelled) rafId = requestAnimationFrame(cb);
        }, 80);
      } else {
        rafId = requestAnimationFrame(cb);
      }
    };

    const begin = async () => {
      if (!mutedRef.current) {
        try {
          audioAnchorSec = await audioController.startPlayback(projectRef.current, startSec);
        } catch {
          audioAnchorSec = null;
        }
      }
      wallStartMs = performance.now();

      const tick = async (nowMs: number) => {
        if (cancelled) return;
        if (drawing) {
          scheduleNextFrame(tick);
          return;
        }
        drawing = true;

        try {
          const proj = projectRef.current;
          const totalFrames = getTotalFrames(proj.scenes, proj.format.bpm, proj.format.fps);

          let elapsedSec = (nowMs - wallStartMs) / 1000;
          const ctxTime = audioController.getCurrentContextTime();
          if (audioAnchorSec !== null && ctxTime !== null && !mutedRef.current) {
            elapsedSec = Math.max(0, ctxTime - audioAnchorSec);
          }

          let nextFrame = startFrame + Math.floor(elapsedSec * proj.format.fps);

          if (nextFrame >= totalFrames) {
            if (loopRef.current) {
              nextFrame = nextFrame % totalFrames;
              wallStartMs = performance.now();
              if (!mutedRef.current) {
                audioController
                  .startPlayback(proj, 0)
                  .then((anc) => {
                    audioAnchorSec = anc;
                  })
                  .catch(() => {});
              }
            } else {
              const finalFrame = Math.max(0, totalFrames - 1);
              const engine = stageEngineRef.current;
              if (engine) {
                await engine.renderFrameAt(finalFrame, proj, imageCache, videoCache);
              }
              onFrameChange(finalFrame);
              onStopPlay();
              return;
            }
          }

          const engine = stageEngineRef.current;
          if (engine) {
            await engine.renderFrameAt(nextFrame, proj, imageCache, videoCache);
          }

          if (nowMs - lastReactSyncMs > 84) {
            lastReactSyncMs = nowMs;
            onFrameChange(nextFrame);
          }
        } finally {
          drawing = false;
        }

        if (!cancelled) {
          scheduleNextFrame(tick);
        }
      };

      scheduleNextFrame(tick);
    };

    void begin();

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      if (timerId !== null) clearTimeout(timerId);
      audioController.stopPlayback();
    };
  }, [
    isPlaying,
    isExportSuspended,
    audioController,
    imageCache,
    videoCache,
    onFrameChange,
    onStopPlay,
    stageEngineRef,
  ]);

  // Spacebar play/pause keyboard shortcut when not typing in inputs
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isExportSuspended) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'Space') {
        e.preventDefault();
        onTogglePlay();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onTogglePlay, isExportSuspended]);

  const previewDims = resolveLivePreviewDimensions(project.format.aspectRatio, 540);
  const totalFrames = getTotalFrames(project.scenes, project.format.bpm, project.format.fps);
  const totalDurationSec = getTotalDurationSec(project.scenes, project.format.bpm);
  const resolved = resolveSceneAtFrame(
    currentFrame,
    project.scenes,
    project.format.bpm,
    project.format.fps
  );

  const stageAspectClass =
    project.format.aspectRatio === '9:16'
      ? 'aspect-[9/16] h-full max-h-[470px]'
      : project.format.aspectRatio === '16:9'
        ? 'aspect-[16/9] w-full max-w-[740px]'
        : 'aspect-square h-full max-h-[450px]';

  const directionLabel =
    VISUAL_DIRECTION_CONFIG[project.visualDirection]?.label || 'Luxury Editorial';

  return (
    <section
      aria-label="Three.js WebGPU motion film stage"
      data-state={isExportSuspended ? 'export-suspended' : isPlaying ? 'playing' : 'paused'}
      data-visual-direction={project.visualDirection}
      data-preview-suspended={isExportSuspended ? 'true' : 'false'}
      className="flex-1 min-w-0 bg-[#0D1113] flex flex-col justify-between overflow-hidden"
    >
      {/* Top quiet unboxed metadata bar */}
      <div className="px-4 sm:px-5 py-2 border-b border-[#BFC9C1]/10 flex items-center justify-between gap-3 text-xs text-[#6E7E7B]">
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1 truncate">
          <span className="hidden sm:inline text-[#E6EDE8] font-medium truncate">
            {project.brand.productName}
          </span>
          <span aria-hidden="true" className="hidden sm:inline">
            ·
          </span>
          <span className="text-[#BFC9C1] shrink-0">{directionLabel}</span>
          <span aria-hidden="true">·</span>
          <span className="shrink-0">
            Scene {String(resolved.sceneIndex + 1).padStart(2, '0')}/{project.scenes.length}
          </span>
          {project.mediaGenerationReport &&
            project.mediaGenerationReport.omniRequested > 0 && (
              <>
                <span aria-hidden="true" className="hidden md:inline">
                  ·
                </span>
                <span className="text-emerald-400 hidden md:inline shrink-0">
                  Omni Video {project.mediaGenerationReport.omniGenerated}/
                  {project.mediaGenerationReport.omniRequested}
                </span>
              </>
            )}
          {(project.lyriaMusicUrl || project.lyriaMusicBase64) && (
            <>
              <span aria-hidden="true" className="hidden md:inline">
                ·
              </span>
              <span className="text-sky-400 hidden md:inline shrink-0">
                {project.mediaGenerationReport?.lyriaModelUsed || 'Lyria 3.5'}
              </span>
            </>
          )}
          {(project.unifiedVoiceoverUrl || project.unifiedVoiceoverWavBase64) && (
            <>
              <span aria-hidden="true" className="hidden md:inline">
                ·
              </span>
              <span className="text-emerald-400 hidden md:inline shrink-0">Word-Synced VO</span>
            </>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {mobileSafeMode && (
            <span
              data-testid="mobile-safe-mode-badge"
              className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#182023] border border-[#BFC9C1]/15 text-[10px] font-medium text-[#BFC9C1]"
            >
              <ShieldCheck className="w-3 h-3 text-[#FF9E6D]" />
              Mobile Safe Mode
            </span>
          )}
          <div className="font-mono tabular-nums text-[11px] sm:text-xs text-[#6E7E7B] shrink-0">
            {previewDims.width}×{previewDims.height} preview · {totalDurationSec.toFixed(1)}s
          </div>
        </div>
      </div>

      {/* Centered Hybrid Cinema Canvas Viewport (Capped at 540px short edge, unmounted during Export) */}
      <div className="flex-1 min-h-[250px] p-3.5 flex items-center justify-center overflow-hidden">
        <div
          className={`relative ${stageAspectClass} rounded-xl overflow-hidden border border-[#232B3B] shadow-2xl bg-[#05070B] flex items-center justify-center`}
        >
          {isExportSuspended ? (
            <div className="p-6 text-center space-y-2">
              <Film className="w-6 h-6 text-blue-400 mx-auto" />
              <div className="text-xs font-semibold text-slate-200">
                Single-Context Render Active
              </div>
              <p className="text-[11px] text-slate-400 max-w-[220px]">
                Live preview canvas freed so 100% of device memory powers your MP4 export.
              </p>
            </div>
          ) : (
            <>
              <canvas
                key={recoveryEpoch}
                ref={canvasRef}
                data-testid="motion-stage-canvas"
                width={previewDims.width}
                height={previewDims.height}
                className={`w-full h-full object-contain block ${isFreeOrbit ? 'cursor-grab active:cursor-grabbing' : ''}`}
              />
              {isFreeOrbit && (
                <div
                  data-testid="free-orbit-banner"
                  className="absolute top-2.5 left-1/2 -translate-x-1/2 max-w-[92%] px-2.5 py-1 rounded-md bg-[#0A0F1A]/90 border border-sky-400/45 text-[10px] font-mono text-sky-200 text-center leading-snug pointer-events-none shadow-lg"
                >
                  Free Orbit · Drag to inspect 3D stage
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Studio NLE Transport Controls */}
      <div className="px-4 sm:px-5 py-2 border-t border-[#BFC9C1]/10 bg-[#182023] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={isExportSuspended}
            aria-label="Jump to frame zero"
            onClick={() => {
              if (isPlaying) onStopPlay();
              onFrameChange(0);
            }}
            className="p-1.5 rounded-lg text-[#BFC9C1] hover:text-[#E6EDE8] hover:bg-[#1E282C] disabled:opacity-40 transition-colors cursor-pointer"
          >
            <SkipBack className="w-4 h-4" />
          </button>
          <button
            type="button"
            disabled={isExportSuspended}
            aria-label="Step back one frame"
            onClick={() => {
              if (isPlaying) onStopPlay();
              onFrameChange(Math.max(0, currentFrame - 1));
            }}
            className="p-1.5 rounded-lg text-[#BFC9C1] hover:text-[#E6EDE8] hover:bg-[#1E282C] disabled:opacity-40 transition-colors cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            disabled={isExportSuspended}
            aria-label={isPlaying ? 'Pause trailer preview' : 'Play trailer preview'}
            onClick={onTogglePlay}
            className="px-3.5 py-1.5 rounded-lg btn-ember disabled:opacity-40 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {isPlaying ? 'Pause' : 'Play'}
          </button>
          <button
            type="button"
            disabled={isExportSuspended}
            aria-label="Step forward one frame"
            onClick={() => {
              if (isPlaying) onStopPlay();
              onFrameChange(Math.min(totalFrames - 1, currentFrame + 1));
            }}
            className="p-1.5 rounded-lg text-[#BFC9C1] hover:text-[#E6EDE8] hover:bg-[#1E282C] disabled:opacity-40 transition-colors cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        {/* Tabular Timecode & Frame Counter */}
        <div className="font-mono text-xs tabular-nums text-[#BFC9C1] flex items-center gap-2">
          <span className="text-[#E6EDE8] font-semibold">
            {formatTimecode(currentFrame, project.format.fps)}
          </span>
          <span className="text-[#6E7E7B]">·</span>
          <span>
            {resolved.globalTimeSec.toFixed(1)}s / {totalDurationSec.toFixed(1)}s
          </span>
          <span className="text-[#6E7E7B] hidden sm:inline">·</span>
          <span className="hidden sm:inline text-[#6E7E7B]">
            Frame {currentFrame + 1}/{totalFrames}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="free-orbit-toggle"
            disabled={isExportSuspended}
            aria-label={isFreeOrbit ? 'Exit Free Orbit 3D inspection' : 'Enter Free Orbit 3D inspection'}
            aria-pressed={isFreeOrbit}
            onClick={handleToggleFreeOrbit}
            title="Pause and orbit the 3D scene camera to inspect depth layers and lighting"
            className={`px-2 py-1.5 rounded-lg text-[11px] font-medium inline-flex items-center gap-1.5 border transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap ${
              isFreeOrbit
                ? 'bg-[#F4835B]/15 border-[#F4835B]/60 text-[#FFF1DC]'
                : 'bg-[#111618] border-[#BFC9C1]/12 text-[#BFC9C1] hover:text-[#E6EDE8]'
            }`}
          >
            <Orbit className="w-3.5 h-3.5" />
            <span>Free Orbit</span>
          </button>
          <button
            type="button"
            data-testid="shutter-angle-toggle"
            disabled={isExportSuspended}
            aria-label="Cycle directional shutter velocity blur angle"
            onClick={handleCycleShutterAngle}
            title="Configure shutter angle velocity blur (180° natural cinema / 240° lush / Off)"
            className={`px-2 py-1.5 rounded-lg text-[11px] font-mono inline-flex items-center gap-1 border transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap ${
              shutterAngle > 0
                ? 'bg-[#111618] border-[#BFC9C1]/25 text-[#E6EDE8]'
                : 'bg-[#111618] border-[#BFC9C1]/10 text-[#6E7E7B] hover:text-[#BFC9C1]'
            }`}
          >
            <Aperture className="w-3.5 h-3.5 text-[#FF9E6D]" />
            <span>{shutterAngle === 0 ? 'Blur Off' : `${shutterAngle}°`}</span>
          </button>
          <button
            type="button"
            aria-label="Toggle playback loop"
            aria-pressed={isLooping}
            onClick={onToggleLoop}
            className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
              isLooping
                ? 'bg-[#F4835B]/15 text-[#FF9E6D]'
                : 'text-[#6E7E7B] hover:text-[#E6EDE8] hover:bg-[#1E282C]'
            }`}
          >
            <Repeat className="w-4 h-4" />
          </button>
          <button
            type="button"
            aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
            aria-pressed={isMuted}
            onClick={onToggleMute}
            className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
              isMuted
                ? 'bg-[#F4835B]/15 text-[#FF9E6D]'
                : 'text-[#BFC9C1] hover:text-[#E6EDE8] hover:bg-[#1E282C]'
            }`}
          >
            {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* 1-Line Conversational Director Bar Directly Beneath the Player (Pro mode only) */}
      {!hideInlineDirectorBar && (
        <ConversationalDirectorBar
          onApplyDirectorPrompt={onApplyDirectorPrompt}
          isApplyingPatch={isApplyingPatch}
          lastPatchSummary={lastPatchSummary}
          hasScreenshots={project.brand.screenshots.length > 0}
        />
      )}
    </section>
  );
};
