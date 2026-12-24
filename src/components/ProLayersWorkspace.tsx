import React from 'react';
import { ArrowLeft, Film, SlidersHorizontal, Wrench } from 'lucide-react';
import type { LiveStudioAudioController } from '../engine/audioEngine';
import type { ThreeMotionStageEngine } from '../engine/threeMotionStage';
import type {
  CompanyWorkspace,
  ContentMode,
  DirectorScene,
  NarrativeScope,
  ServerCapabilities,
  SfxTriggerType,
  StrategistBlueprint,
  TargetDurationSec,
  TrailerProject,
  ViralHookFramework,
  VisualDirectionMode,
} from '../types/trailer';
import { BeatTimeline } from './BeatTimeline';
import { DirectStepPanel } from './DirectStepPanel';
import { MotionStage } from './MotionStage';
import { ProInspectorDrawer } from './ProInspectorDrawer';
import { StoryboardCardsPanel } from './StoryboardCardsPanel';
import { WorkspaceErrorBoundary } from './WorkspaceErrorBoundary';

interface ProLayersWorkspaceProps {
  project: TrailerProject;
  activeWorkspace: CompanyWorkspace;
  activeScene: DirectorScene;
  studioStep: 'direct' | 'storyboard' | 'preview';
  workspaceEpoch: number;
  currentFrame: number;
  selectedSceneIndex: number;
  isPlaying: boolean;
  isLooping: boolean;
  isMuted: boolean;
  isExportSuspended: boolean;
  isTimelineOpen: boolean;
  isProInspectorOpen: boolean;
  capabilities: ServerCapabilities;
  isProducing: boolean;
  pipelineStatusText: string | null;
  pipelineError: string | null;
  hasProducedVideo: boolean;
  regeneratingSceneIndex: number | null;
  isGeneratingMusic: boolean;
  isApplyingPatch: boolean;
  lastPatchSummary: string | null;
  imageCache: Map<string, HTMLImageElement>;
  imageCacheVersion: number;
  videoCache: Map<string, HTMLVideoElement>;
  videoCacheVersion: number;
  audioController: LiveStudioAudioController;
  stageEngineRef: React.MutableRefObject<ThreeMotionStageEngine | null>;
  onReturnToDirect: () => void;
  onReturnToStoryboard: () => void;
  onOpenStudioPlayer: (sceneIndex?: number) => void;
  onToggleTimeline: () => void;
  onToggleProInspector: () => void;
  onCloseProInspector: () => void;
  onOpenBrandDrawer: () => void;
  onOpenApiModal: () => void;
  onOpenExportModal: () => void;
  onChangeContentMode: (mode: ContentMode) => void;
  onChangeDuration: (sec: TargetDurationSec) => void;
  onChangeNarrativeScope: (scope: NarrativeScope) => void;
  onChangeHookFramework: (fw: ViralHookFramework) => void;
  onChangeOrganicKeyword: (kw: string) => void;
  onSelectVisualDirection: (mode: VisualDirectionMode) => void;
  onUpdateProject: (updater: (prev: TrailerProject) => TrailerProject) => void;
  onAutoProduce: (blueprint?: StrategistBlueprint) => Promise<void>;
  onRegenerateScene: (sceneIndex: number) => Promise<void>;
  onGenerateStudioMusic: () => Promise<void>;
  onApplyDirectorPrompt: (prompt: string) => Promise<void>;
  onAuditionSfx: (type: SfxTriggerType) => void;
  onFrameChange: (frame: number) => void;
  onSelectScene: (idx: number) => void;
  onTogglePlay: () => void;
  onStopPlay: () => void;
  onToggleLoop: () => void;
  onToggleMute: () => void;
  onResetWorkspace: () => void;
}

export const ProLayersWorkspace: React.FC<ProLayersWorkspaceProps> = ({
  project,
  activeWorkspace,
  activeScene,
  studioStep,
  workspaceEpoch,
  currentFrame,
  selectedSceneIndex,
  isPlaying,
  isLooping,
  isMuted,
  isExportSuspended,
  isTimelineOpen,
  isProInspectorOpen,
  capabilities,
  isProducing,
  pipelineStatusText,
  pipelineError,
  hasProducedVideo,
  regeneratingSceneIndex,
  isGeneratingMusic,
  isApplyingPatch,
  lastPatchSummary,
  imageCache,
  imageCacheVersion,
  videoCache,
  videoCacheVersion,
  audioController,
  stageEngineRef,
  onReturnToDirect,
  onReturnToStoryboard,
  onOpenStudioPlayer,
  onToggleTimeline,
  onToggleProInspector,
  onCloseProInspector,
  onOpenBrandDrawer,
  onOpenApiModal,
  onOpenExportModal,
  onChangeContentMode,
  onChangeDuration,
  onChangeNarrativeScope,
  onChangeHookFramework,
  onChangeOrganicKeyword,
  onSelectVisualDirection,
  onUpdateProject,
  onAutoProduce,
  onRegenerateScene,
  onGenerateStudioMusic,
  onApplyDirectorPrompt,
  onAuditionSfx,
  onFrameChange,
  onSelectScene,
  onTogglePlay,
  onStopPlay,
  onToggleLoop,
  onToggleMute,
  onResetWorkspace,
}) => {
  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden" data-testid="pro-layers-workspace">
      {/* Pro Mode Sub-Navigation */}
      <div className="px-3 sm:px-5 py-2 bg-[#182023] border-b border-[#BFC9C1]/10 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <nav aria-label="Pro studio tabs" className="flex items-center gap-1.5 text-xs font-medium">
          <button
            type="button"
            data-testid="step-tab-preview"
            aria-current={studioStep === 'preview' ? 'step' : undefined}
            onClick={() => onOpenStudioPlayer()}
            className={`px-3 h-8 rounded-lg transition-colors cursor-pointer ${
              studioStep === 'preview'
                ? 'bg-[#F4835B]/15 text-[#FFF1DC] border border-[#F4835B]/55'
                : 'text-[#BFC9C1] hover:text-[#E6EDE8] hover:bg-[#1E282C]'
            }`}
          >
            Timeline &amp; Layers
          </button>
          <button
            type="button"
            data-testid="step-tab-storyboard"
            aria-current={studioStep === 'storyboard' ? 'step' : undefined}
            onClick={onReturnToStoryboard}
            className={`px-3 h-8 rounded-lg transition-colors cursor-pointer ${
              studioStep === 'storyboard'
                ? 'bg-[#F4835B]/15 text-[#FFF1DC] border border-[#F4835B]/55'
                : 'text-[#BFC9C1] hover:text-[#E6EDE8] hover:bg-[#1E282C]'
            }`}
          >
            Storyboard
          </button>
          <button
            type="button"
            data-testid="step-tab-direct"
            aria-current={studioStep === 'direct' ? 'step' : undefined}
            onClick={onReturnToDirect}
            className={`px-3 h-8 rounded-lg transition-colors cursor-pointer ${
              studioStep === 'direct'
                ? 'bg-[#F4835B]/15 text-[#FFF1DC] border border-[#F4835B]/55'
                : 'text-[#BFC9C1] hover:text-[#E6EDE8] hover:bg-[#1E282C]'
            }`}
          >
            Direct Brief
          </button>
        </nav>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="open-brand-drawer-btn"
            onClick={onOpenBrandDrawer}
            className="h-8 px-2.5 rounded-lg bg-[#111618] hover:bg-[#1E282C] border border-[#BFC9C1]/12 text-[11px] font-medium text-[#E6EDE8] cursor-pointer"
          >
            Brand Assets
          </button>
          <button
            type="button"
            onClick={onOpenApiModal}
            className="h-8 px-2.5 rounded-lg bg-[#111618] hover:bg-[#1E282C] border border-[#BFC9C1]/12 text-[11px] font-medium text-[#BFC9C1] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Wrench className="w-3 h-3 text-[#6E7E7B]" />
            <span>Model Check</span>
          </button>
        </div>
      </div>

      {studioStep === 'direct' && (
        <WorkspaceErrorBoundary sectionName="Step 1 Direct" onRecover={onResetWorkspace}>
          <DirectStepPanel
            project={project}
            workspace={activeWorkspace}
            isProducing={isProducing}
            pipelineStatusText={pipelineStatusText}
            pipelineError={pipelineError}
            workspaceEpoch={workspaceEpoch}
            onChangeContentMode={onChangeContentMode}
            onChangeDuration={onChangeDuration}
            onChangeNarrativeScope={onChangeNarrativeScope}
            onChangeHookFramework={onChangeHookFramework}
            onChangeOrganicKeyword={onChangeOrganicKeyword}
            onSelectVisualDirection={onSelectVisualDirection}
            onUpdateProject={onUpdateProject}
            onOpenStoryboard={onReturnToStoryboard}
            onProduceFilm={onAutoProduce}
            onOpenBrandDrawer={onOpenBrandDrawer}
          />
        </WorkspaceErrorBoundary>
      )}

      {studioStep === 'storyboard' && (
        <WorkspaceErrorBoundary sectionName="Step 2 Storyboard" onRecover={onResetWorkspace}>
          <StoryboardCardsPanel
            project={project}
            isProducing={isProducing}
            pipelineStatusText={pipelineStatusText}
            pipelineError={pipelineError}
            regeneratingSceneIndex={regeneratingSceneIndex}
            hasProducedVideo={hasProducedVideo}
            onBackToDirect={onReturnToDirect}
            onProduceFilm={() => onAutoProduce()}
            onOpenPlayer={onOpenStudioPlayer}
            onUpdateScene={(sceneIndex, updater) => {
              onUpdateProject((prev) => ({
                ...prev,
                scenes: prev.scenes.map((s, idx) => (idx === sceneIndex ? updater(s) : s)),
              }));
            }}
            onRegenerateScene={onRegenerateScene}
          />
        </WorkspaceErrorBoundary>
      )}

      {studioStep === 'preview' && (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="px-4 sm:px-6 py-2 bg-[#111618] border-b border-[#BFC9C1]/10 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onReturnToStoryboard}
                className="h-8 px-3 rounded-lg bg-[#182023] hover:bg-[#1E282C] border border-[#BFC9C1]/12 text-xs font-medium text-[#E6EDE8] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Storyboard
              </button>
              <button
                type="button"
                onClick={onToggleTimeline}
                className="hidden sm:inline-flex h-8 px-3 rounded-lg bg-[#182023] hover:bg-[#1E282C] border border-[#BFC9C1]/12 text-xs font-medium text-[#BFC9C1] items-center cursor-pointer"
              >
                {isTimelineOpen ? 'Hide Timeline' : 'Show Timeline'}
              </button>
              <button
                type="button"
                data-testid="pro-fine-tune-btn"
                onClick={onToggleProInspector}
                className="h-8 px-3 rounded-lg bg-[#182023] hover:bg-[#1E282C] border border-[#BFC9C1]/12 text-xs font-medium text-[#E6EDE8] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#FF9E6D]" />
                Layer Inspector
              </button>
            </div>

            <button
              type="button"
              data-testid="step3-export-mp4-btn"
              onClick={onOpenExportModal}
              className="h-8 px-3.5 rounded-lg btn-ember text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Film className="w-3.5 h-3.5" />
              Download MP4
            </button>
          </div>

          <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden">
            <WorkspaceErrorBoundary
              sectionName="Studio Preview Canvas"
              onRecover={onReturnToStoryboard}
            >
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
              />
            </WorkspaceErrorBoundary>

            <ProInspectorDrawer
              isOpen={isProInspectorOpen}
              onClose={onCloseProInspector}
              project={project}
              scene={activeScene}
              sceneIndex={Math.min(selectedSceneIndex, project.scenes.length - 1)}
              capabilities={capabilities}
              isGeneratingMusic={isGeneratingMusic}
              onGenerateStudioMusic={onGenerateStudioMusic}
              onUpdateScene={(updater) => {
                const targetIdx = Math.min(selectedSceneIndex, project.scenes.length - 1);
                onUpdateProject((prev) => ({
                  ...prev,
                  scenes: prev.scenes.map((s, idx) => (idx === targetIdx ? updater(s) : s)),
                }));
              }}
              onUpdateProject={onUpdateProject}
              onDuplicateScene={() => {
                const targetIdx = Math.min(selectedSceneIndex, project.scenes.length - 1);
                onUpdateProject((prev) => {
                  if (prev.scenes.length >= 64) return prev;
                  const copy: DirectorScene = {
                    ...prev.scenes[targetIdx],
                    id: `scene-${Date.now()}`,
                    wordTimings: undefined,
                  };
                  const nextScenes = [
                    ...prev.scenes.slice(0, targetIdx + 1),
                    copy,
                    ...prev.scenes.slice(targetIdx + 1),
                  ];
                  return { ...prev, scenes: nextScenes };
                });
              }}
              onDeleteScene={() => {
                const targetIdx = Math.min(selectedSceneIndex, project.scenes.length - 1);
                onUpdateProject((prev) => {
                  if (prev.scenes.length <= 3) return prev;
                  const nextScenes = prev.scenes.filter((_, idx) => idx !== targetIdx);
                  return { ...prev, scenes: nextScenes };
                });
                onSelectScene(Math.max(0, targetIdx - 1));
              }}
              onAuditionSfx={onAuditionSfx}
            />
          </div>

          {isTimelineOpen && (
            <WorkspaceErrorBoundary sectionName="Film Timeline" onRecover={onReturnToStoryboard}>
              <BeatTimeline
                project={project}
                currentFrame={currentFrame}
                selectedSceneIndex={Math.min(selectedSceneIndex, project.scenes.length - 1)}
                onSeekFrame={(frame) => {
                  if (isPlaying) onStopPlay();
                  onFrameChange(frame);
                }}
                onSelectScene={onSelectScene}
              />
            </WorkspaceErrorBoundary>
          )}
        </div>
      )}
    </div>
  );
};
