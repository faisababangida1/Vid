import React, { useEffect, useRef, useState } from 'react';
import {
  Box,
  Clapperboard,
  Cpu,
  Layers,
  Loader2,
  Play,
  Settings,
  Sliders,
} from 'lucide-react';
import type { LiveStudioAudioController } from '../engine/audioEngine';
import type { ThreeMotionStageEngine } from '../engine/threeMotionStage';
import type {
  ColabGpuRuntime,
  ColabRenderJobEvent,
} from '../server/adapters/colabMcpAdapter';
import type { StudioWorkspaceMode } from '../server/routes/backgroundJobs';
import type {
  ContentMode,
  ProductEntity,
  ShaderPreset,
  TargetDurationSec,
  TrailerProject,
  VisualDirectionMode,
} from '../types/trailer';
import { safeFetchJson } from '../utils/safeFetchJson';
import { MotionStage } from './MotionStage';
import { WorkspaceErrorBoundary } from './WorkspaceErrorBoundary';

interface ModeWorkspaceViewProps {
  mode: Exclude<StudioWorkspaceMode, 'auto'>;
  project: TrailerProject;
  activeProduct: ProductEntity;
  selectedGpu: ColabGpuRuntime;
  colabConnected: boolean;
  currentFrame: number;
  isPlaying: boolean;
  isLooping: boolean;
  isMuted: boolean;
  isExportSuspended: boolean;
  imageCache: Map<string, HTMLImageElement>;
  imageCacheVersion: number;
  videoCache: Map<string, HTMLVideoElement>;
  videoCacheVersion: number;
  audioController: LiveStudioAudioController;
  stageEngineRef: React.MutableRefObject<ThreeMotionStageEngine | null>;
  onSelectGpu: (gpu: ColabGpuRuntime) => void;
  onOpenSettings: () => void;
  onUpdateProject: (updater: (prev: TrailerProject) => TrailerProject) => void;
  onSelectVisualDirection: (dir: VisualDirectionMode) => void;
  onChangeContentMode: (mode: ContentMode) => void;
  onChangeDuration: (sec: TargetDurationSec) => void;
  onStartBackgroundJob: (prompt: string, explicitMode: StudioWorkspaceMode) => void;
  onFrameChange: (frame: number) => void;
  onTogglePlay: () => void;
  onStopPlay: () => void;
  onToggleLoop: () => void;
  onToggleMute: () => void;
  onApplyDirectorPrompt: (prompt: string) => Promise<void>;
  isApplyingPatch: boolean;
  lastPatchSummary: string | null;
  onRecoverWorkspace: () => void;
}

const MODE_META: Record<
  Exclude<StudioWorkspaceMode, 'auto'>,
  { title: string; subtitle: string; ctaLabel: string }
> = {
  motion_lab: {
    title: 'Motion Lab',
    subtitle: 'Code-generated 3D UI cards, kinetic typography, and tactile surface shaders.',
    ctaLabel: 'Render Motion Sequence',
  },
  cinema_ai: {
    title: 'Cinema AI',
    subtitle: 'Generative live-action people, environments, and B-roll via Gemini Omni 1.2 Flash & Nano Banana 3.',
    ctaLabel: 'Generate Cinema Clips',
  },
  hybrid_mix: {
    title: 'Hybrid Mix',
    subtitle: 'Layered real video/image plates combined with 3D UI proof and word-locked captions.',
    ctaLabel: 'Compile Hybrid Mix',
  },
  studio_3d: {
    title: '3D Studio',
    subtitle: 'Photoreal headless Blender Cycles & heavy GPU renders offloaded via Google Colab MCP.',
    ctaLabel: 'Launch Colab GPU Render',
  },
};

export const ModeWorkspaceView: React.FC<ModeWorkspaceViewProps> = ({
  mode,
  project,
  activeProduct,
  selectedGpu,
  colabConnected,
  currentFrame,
  isPlaying,
  isLooping,
  isMuted,
  isExportSuspended,
  imageCache,
  imageCacheVersion,
  videoCache,
  videoCacheVersion,
  audioController,
  stageEngineRef,
  onSelectGpu,
  onOpenSettings,
  onUpdateProject,
  onSelectVisualDirection,
  onChangeContentMode,
  onChangeDuration,
  onStartBackgroundJob,
  onFrameChange,
  onTogglePlay,
  onStopPlay,
  onToggleLoop,
  onToggleMute,
  onApplyDirectorPrompt,
  isApplyingPatch,
  lastPatchSummary,
  onRecoverWorkspace,
}) => {
  const meta = MODE_META[mode];

  // Mode-tailored controls
  const [selectedShader, setSelectedShader] = useState<ShaderPreset>('fluted_glass');
  const [cinemaLook, setCinemaLook] = useState<'documentary_35mm' | 'editorial_macro' | 'handheld_verite'>('documentary_35mm');
  const [cinemaPrompt, setCinemaPrompt] = useState(
    `Cinematic 35mm footage for ${activeProduct.name}: authentic founder & team workflow in warm natural light.`
  );
  const [cyclesSamples, setCyclesSamples] = useState<64 | 128 | 256>(128);
  const [colabLogs, setColabLogs] = useState<ColabRenderJobEvent[]>([]);
  const [colabRunning, setColabRunning] = useState(false);
  const colabEsRef = useRef<EventSource | null>(null);

  useEffect(() => {
    return () => {
      colabEsRef.current?.close();
    };
  }, []);

  const handleApplyShader = (shader: ShaderPreset) => {
    setSelectedShader(shader);
    onUpdateProject((prev) => ({
      ...prev,
      scenes: prev.scenes.map((s) => ({ ...s, shaderPreset: shader })),
    }));
  };

  const handleTriggerModeAction = async () => {
    if (mode === 'studio_3d') {
      colabEsRef.current?.close();
      setColabLogs([]);
      setColabRunning(true);

      onStartBackgroundJob(
        `3D Studio Blender Cycles render on ${selectedGpu} (${cyclesSamples} samples) for ${activeProduct.name}`,
        'studio_3d'
      );

      const res = await safeFetchJson<{
        ok?: boolean;
        jobId?: string;
        streamUrl?: string;
      }>('/api/colab/render', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gpuRuntime: selectedGpu,
          productId: activeProduct.id,
          samples: cyclesSamples,
          width: project.format.aspectRatio === '16:9' ? 1920 : 1080,
          height: project.format.aspectRatio === '16:9' ? 1080 : 1920,
          fps: project.format.fps,
          sceneCount: project.scenes.length,
        }),
      });

      if (res.ok && res.data?.streamUrl) {
        const es = new EventSource(res.data.streamUrl);
        colabEsRef.current = es;
        es.onmessage = (ev) => {
          try {
            const parsed = JSON.parse(ev.data) as ColabRenderJobEvent;
            setColabLogs((prev) => [...prev.slice(-24), parsed]);
            if (parsed.type === 'complete' || parsed.type === 'error') {
              setColabRunning(false);
              es.close();
            }
          } catch {
            // Ignore malformed SSE line
          }
        };
        es.onerror = () => {
          setColabRunning(false);
          es.close();
        };
      } else {
        setColabRunning(false);
      }
      return;
    }

    if (mode === 'cinema_ai') {
      onStartBackgroundJob(
        `Cinema AI (Gemini Omni · ${cinemaLook.replace('_', ' ')}) footage for ${activeProduct.name}: ${cinemaPrompt}`,
        'cinema_ai'
      );
      return;
    }

    if (mode === 'motion_lab') {
      onStartBackgroundJob(
        `Motion Lab (${selectedShader} shader, ${project.visualDirection}) for ${activeProduct.name}`,
        'motion_lab'
      );
      return;
    }

    onStartBackgroundJob(
      `Hybrid Mix (${project.targetDurationSec}s ${project.contentMode}) for ${activeProduct.name}`,
      'hybrid_mix'
    );
  };

  return (
    <div
      data-testid={`workspace-mode-${mode}`}
      className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[380px_1fr] overflow-hidden bg-[#111618]"
    >
      {/* Left Tailored Controls Column */}
      <aside className="min-h-0 overflow-y-auto border-b lg:border-b-0 lg:border-r border-[#BFC9C1]/10 bg-[#182023] p-5 space-y-6">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-[#FF9E6D]">
            {mode === 'motion_lab' && <Sliders className="w-4 h-4" />}
            {mode === 'cinema_ai' && <Clapperboard className="w-4 h-4" />}
            {mode === 'hybrid_mix' && <Layers className="w-4 h-4" />}
            {mode === 'studio_3d' && <Box className="w-4 h-4" />}
            <h1 className="font-display text-lg font-semibold text-[#E6EDE8]">{meta.title}</h1>
          </div>
          <p className="text-xs text-[#6E7E7B] leading-relaxed">{meta.subtitle}</p>
        </div>

        {/* 1. Motion Lab Controls */}
        {mode === 'motion_lab' && (
          <div className="space-y-5">
            <div className="space-y-2">
              <span className="text-xs font-medium text-[#BFC9C1]">Surface Shader</span>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    ['fluted_glass', 'Fluted Glass'],
                    ['paper_grain', 'Paper Grain'],
                    ['dark_aurora', 'Obsidian Aurora'],
                    ['mesh_gradient', 'Liquid Metal'],
                  ] as Array<[ShaderPreset, string]>
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => handleApplyShader(id)}
                    className={`h-9 px-3 rounded-lg border text-xs font-medium text-left cursor-pointer transition-colors ${
                      selectedShader === id
                        ? 'bg-[#F4835B]/15 border-[#F4835B]/60 text-[#FFF1DC]'
                        : 'bg-[#111618] border-[#BFC9C1]/10 text-[#BFC9C1] hover:text-[#E6EDE8]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <span className="text-xs font-medium text-[#BFC9C1]">Editorial Direction</span>
              <div className="grid grid-cols-1 gap-2">
                {(
                  [
                    ['luxury_editorial', 'Luxury Editorial · Warm optics & crisp typography'],
                    ['kinetic_collage', 'Kinetic Collage · High-contrast cut rhythm'],
                    ['dark_tech_launch', 'Dark Tech · Obsidian glass & telemetry cards'],
                  ] as Array<[VisualDirectionMode, string]>
                ).map(([dir, label]) => (
                  <button
                    key={dir}
                    type="button"
                    onClick={() => onSelectVisualDirection(dir)}
                    className={`px-3 py-2.5 rounded-lg border text-xs text-left cursor-pointer transition-colors ${
                      project.visualDirection === dir
                        ? 'bg-[#F4835B]/15 border-[#F4835B]/60 text-[#FFF1DC]'
                        : 'bg-[#111618] border-[#BFC9C1]/10 text-[#BFC9C1] hover:text-[#E6EDE8]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* 2. Cinema AI Controls */}
        {mode === 'cinema_ai' && (
          <div className="space-y-5">
            <div className="space-y-2">
              <span className="text-xs font-medium text-[#BFC9C1]">Gemini Omni Camera Look</span>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    ['documentary_35mm', '35mm Doc'],
                    ['editorial_macro', 'Macro'],
                    ['handheld_verite', 'Handheld'],
                  ] as const
                ).map(([lookId, label]) => (
                  <button
                    key={lookId}
                    type="button"
                    onClick={() => setCinemaLook(lookId)}
                    className={`h-9 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                      cinemaLook === lookId
                        ? 'bg-[#F4835B]/15 border-[#F4835B]/60 text-[#FFF1DC]'
                        : 'bg-[#111618] border-[#BFC9C1]/10 text-[#BFC9C1]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <label htmlFor="cinema-prompt-input" className="text-xs font-medium text-[#BFC9C1]">
                Scene &amp; Casting Direction
              </label>
              <textarea
                id="cinema-prompt-input"
                rows={4}
                value={cinemaPrompt}
                onChange={(e) => setCinemaPrompt(e.target.value)}
                className="w-full p-3 rounded-xl bg-[#111618] border border-[#BFC9C1]/12 text-xs text-[#E6EDE8] placeholder:text-[#6E7E7B] focus:outline-none focus:border-[#F4835B]/60 resize-none"
              />
            </div>
          </div>
        )}

        {/* 3. Hybrid Mix Controls */}
        {mode === 'hybrid_mix' && (
          <div className="space-y-5">
            <div className="space-y-2">
              <span className="text-xs font-medium text-[#BFC9C1]">Story Format</span>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    ['organic_value_story', 'Organic Story'],
                    ['product_showcase', 'Product Ad'],
                  ] as Array<[ContentMode, string]>
                ).map(([cm, label]) => (
                  <button
                    key={cm}
                    type="button"
                    onClick={() => onChangeContentMode(cm)}
                    className={`h-9 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                      project.contentMode === cm
                        ? 'bg-[#F4835B]/15 border-[#F4835B]/60 text-[#FFF1DC]'
                        : 'bg-[#111618] border-[#BFC9C1]/10 text-[#BFC9C1]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <span className="text-xs font-medium text-[#BFC9C1]">Target Runtime</span>
              <div className="grid grid-cols-5 gap-1.5">
                {([30, 45, 60, 90, 120] as TargetDurationSec[]).map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => onChangeDuration(sec)}
                    className={`h-9 rounded-lg border text-xs font-mono cursor-pointer transition-colors ${
                      project.targetDurationSec === sec
                        ? 'bg-[#F4835B]/15 border-[#F4835B]/60 text-[#FFF1DC]'
                        : 'bg-[#111618] border-[#BFC9C1]/10 text-[#BFC9C1]'
                    }`}
                  >
                    {sec}s
                  </button>
                ))}
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-[#111618] border border-[#BFC9C1]/10 text-xs text-[#6E7E7B] space-y-1">
              <div className="text-[#E6EDE8] font-medium">3-Layer Hybrid Rhythm</div>
              <p>
                Automatically blends live video plates, 3D UI cards, and word-locked captions for{' '}
                {activeProduct.name}.
              </p>
            </div>
          </div>
        )}

        {/* 4. 3D Studio (Google Colab Remote MCP GPU Controls) */}
        {mode === 'studio_3d' && (
          <div className="space-y-5">
            <div className="p-3.5 rounded-xl bg-[#111618] border border-[#BFC9C1]/10 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-medium text-[#E6EDE8]">Google Colab MCP</div>
                <div className="text-[11px] text-[#6E7E7B]">
                  {colabConnected
                    ? 'OAuth connected · remote GPU ready'
                    : 'Dormant until launch · routing via E2B / WebGPU'}
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenSettings}
                className="h-8 px-2.5 rounded-lg bg-[#182023] hover:bg-[#1E282C] border border-[#BFC9C1]/15 text-[11px] font-medium text-[#E6EDE8] inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Settings className="w-3 h-3 text-[#FF9E6D]" />
                <span>{colabConnected ? 'Manage' : 'Connect'}</span>
              </button>
            </div>

            <div className="space-y-2">
              <span className="text-xs font-medium text-[#BFC9C1]">GPU Runtime (Colab MCP)</span>
              <div className="grid grid-cols-3 gap-2">
                {(['T4', 'L4', 'A100'] as ColabGpuRuntime[]).map((gpu) => (
                  <button
                    key={gpu}
                    type="button"
                    data-testid={`studio3d-gpu-${gpu}`}
                    onClick={() => onSelectGpu(gpu)}
                    className={`h-9 rounded-lg border text-xs font-mono inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                      selectedGpu === gpu
                        ? 'bg-[#F4835B]/15 border-[#F4835B]/60 text-[#FFF1DC]'
                        : 'bg-[#111618] border-[#BFC9C1]/10 text-[#BFC9C1]'
                    }`}
                  >
                    <Cpu className="w-3.5 h-3.5" />
                    {gpu}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <span className="text-xs font-medium text-[#BFC9C1]">Blender Cycles Samples</span>
              <div className="grid grid-cols-3 gap-2">
                {([64, 128, 256] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setCyclesSamples(s)}
                    className={`h-9 rounded-lg border text-xs font-mono cursor-pointer transition-colors ${
                      cyclesSamples === s
                        ? 'bg-[#F4835B]/15 border-[#F4835B]/60 text-[#FFF1DC]'
                        : 'bg-[#111618] border-[#BFC9C1]/10 text-[#BFC9C1]'
                    }`}
                  >
                    {s} spp
                  </button>
                ))}
              </div>
            </div>

            {/* Live SSE Colab MCP GPU Log Stream */}
            {colabLogs.length > 0 && (
              <div
                data-testid="colab-sse-log-box"
                className="p-3 rounded-xl bg-[#0D1113] border border-[#BFC9C1]/10 space-y-1.5 max-h-40 overflow-y-auto font-mono text-[11px]"
              >
                {colabLogs.map((entry, idx) => (
                  <div key={`${entry.timestamp}-${idx}`} className="text-[#BFC9C1]">
                    <span className="text-[#FF9E6D] mr-1.5">[{entry.percent ?? 0}%]</span>
                    <span>{entry.message}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Primary Molten-Ember Background Render Trigger */}
        <button
          type="button"
          data-testid={`mode-action-btn-${mode}`}
          disabled={colabRunning}
          onClick={() => void handleTriggerModeAction()}
          className="w-full h-11 rounded-xl btn-ember text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
        >
          {colabRunning ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Streaming {selectedGpu} Render…</span>
            </>
          ) : (
            <>
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>{meta.ctaLabel}</span>
            </>
          )}
        </button>
      </aside>

      {/* Right Live Stage Viewport */}
      <section className="min-h-0 flex flex-col bg-[#0D1113] overflow-hidden">
        <WorkspaceErrorBoundary sectionName={`${meta.title} Preview`} onRecover={onRecoverWorkspace}>
          <MotionStage
            project={project}
            currentFrame={currentFrame}
            isPlaying={isPlaying}
            isLooping={isLooping}
            isMuted={isMuted}
            isExportSuspended={isExportSuspended}
            mobileSafeMode={true}
            imageCache={imageCache}
            imageCacheVersion={imageCacheVersion}
            videoCache={videoCache}
            videoCacheVersion={videoCacheVersion}
            audioController={audioController}
            stageEngineRef={stageEngineRef}
            onFrameChange={onFrameChange}
            onTogglePlay={onTogglePlay}
            onStopPlay={onStopPlay}
            onToggleLoop={onToggleLoop}
            onToggleMute={onToggleMute}
            onApplyDirectorPrompt={onApplyDirectorPrompt}
            isApplyingPatch={isApplyingPatch}
            lastPatchSummary={lastPatchSummary}
            hideInlineDirectorBar={true}
          />
        </WorkspaceErrorBoundary>
      </section>
    </div>
  );
};
