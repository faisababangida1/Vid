import React, { useState } from 'react';
import { Cloud, Loader2, MessageSquare, MonitorPlay, Sparkles } from 'lucide-react';
import type { SparseScenePatch } from '../engine/directorPatcher';
import type { InferredDirectorPlan } from '../engine/intentRouter';
import type { LiveStudioAudioController } from '../engine/audioEngine';
import type { ThreeMotionStageEngine } from '../engine/threeMotionStage';
import type {
  CompanyEntity,
  ProductEntity,
  SubBrandEntity,
  TrailerProject,
} from '../types/trailer';
import { safeFetchJson } from '../utils/safeFetchJson';
import { CreativeDirectorChat } from './CreativeDirectorChat';
import { MotionStage } from './MotionStage';
import { WorkspaceErrorBoundary } from './WorkspaceErrorBoundary';

interface SimpleDirectorWorkspaceProps {
  project: TrailerProject;
  activeCompany: CompanyEntity;
  activeSubBrand: SubBrandEntity;
  activeProduct: ProductEntity;
  activeMemoryCount: number;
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
  isProducing: boolean;
  pipelineStatusText: string | null;
  pipelineError: string | null;
  isApplyingPatch: boolean;
  lastPatchSummary: string | null;
  externalDraftPrompt: string;
  onClearExternalDraft: () => void;
  onFrameChange: (frame: number) => void;
  onTogglePlay: () => void;
  onStopPlay: () => void;
  onToggleLoop: () => void;
  onToggleMute: () => void;
  onApplyDirectorPrompt: (prompt: string) => Promise<void>;
  onApplyDirectorPatches: (patches: SparseScenePatch[], summary: string) => void;
  onTriggerCompileWithPlan: (prompt: string, plan: InferredDirectorPlan) => void;
  onRecordTasteLesson: (polarity: 'M+' | 'M-', lesson: string) => Promise<boolean>;
  onOpenExport: () => void;
  onRecoverWorkspace: () => void;
}

export const SimpleDirectorWorkspace: React.FC<SimpleDirectorWorkspaceProps> = ({
  project,
  activeCompany,
  activeSubBrand,
  activeProduct,
  activeMemoryCount,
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
  isProducing,
  pipelineStatusText,
  pipelineError,
  isApplyingPatch,
  lastPatchSummary,
  externalDraftPrompt,
  onClearExternalDraft,
  onFrameChange,
  onTogglePlay,
  onStopPlay,
  onToggleLoop,
  onToggleMute,
  onApplyDirectorPrompt,
  onApplyDirectorPatches,
  onTriggerCompileWithPlan,
  onRecordTasteLesson,
  onOpenExport,
  onRecoverWorkspace,
}) => {
  // Mobile phone pane switcher (only used below lg breakpoint; desktop always displays both side by side)
  const [mobilePane, setMobilePane] = useState<'chat' | 'preview'>('chat');
  const [cloudRendering, setCloudRendering] = useState(false);
  const [cloudStatus, setCloudStatus] = useState<string | null>(null);

  const handleCloudRender = async () => {
    setCloudRendering(true);
    setCloudStatus(null);
    const res = await safeFetchJson<{
      ok?: boolean;
      mode?: string;
      status?: string;
      message?: string;
      outputUrl?: string;
    }>('/api/cloud-render', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectId: project.id,
        width:
          project.format.aspectRatio === '16:9'
            ? 1920
            : 1080,
        height:
          project.format.aspectRatio === '16:9'
            ? 1080
            : project.format.aspectRatio === '1:1'
              ? 1080
              : 1920,
        fps: project.format.fps,
        scenes: project.scenes.map((s) => ({
          id: s.id,
          durationSec: s.durationSec,
          renderMode: s.renderMode || 'hybrid_layered',
          headline: s.displayText || s.kineticText.headline,
        })),
      }),
    });
    setCloudRendering(false);
    if (res.ok && res.data) {
      setCloudStatus(
        res.data.outputUrl
          ? `Cloud MP4 ready (${res.data.mode})`
          : res.data.message || 'Cloud sandbox ready — using mobile-safe local H.264 export.'
      );
    } else {
      setCloudStatus(res.error || 'Cloud offload unavailable — use Export MP4.');
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Phone-Friendly Two-Pane Switcher (visible only on mobile / tablet < lg) */}
      <div className="lg:hidden px-3 py-2 bg-[#0A0E17] border-b border-[#1A2232] flex items-center gap-2 shrink-0">
        <button
          type="button"
          data-testid="mobile-tab-chat"
          onClick={() => setMobilePane('chat')}
          className={`flex-1 h-9 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
            mobilePane === 'chat'
              ? 'bg-blue-600 text-white'
              : 'bg-[#141B29] text-slate-300 border border-[#253147]'
          }`}
        >
          <MessageSquare className="w-3.5 h-3.5" />
          Director Chat
        </button>
        <button
          type="button"
          data-testid="mobile-tab-preview"
          onClick={() => setMobilePane('preview')}
          className={`flex-1 h-9 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
            mobilePane === 'preview'
              ? 'bg-blue-600 text-white'
              : 'bg-[#141B29] text-slate-300 border border-[#253147]'
          }`}
        >
          <MonitorPlay className="w-3.5 h-3.5" />
          Live Preview
        </button>
      </div>

      {/* Production Progress Banner (only when actively compiling or errored) */}
      {(isProducing || pipelineError) && (
        <div
          className={`px-4 py-2 text-xs border-b flex items-center justify-between gap-3 shrink-0 ${
            pipelineError
              ? 'bg-rose-950/50 border-rose-500/30 text-rose-200'
              : 'bg-blue-950/40 border-blue-500/30 text-blue-100'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {isProducing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-400 shrink-0" />
            ) : (
              <Sparkles className="w-3.5 h-3.5 text-rose-400 shrink-0" />
            )}
            <span className="truncate">
              {pipelineError || pipelineStatusText || 'Producing film scenes...'}
            </span>
          </div>
          <span className="font-mono text-[11px] opacity-75 shrink-0">
            {project.targetDurationSec}s · {project.format.aspectRatio}
          </span>
        </div>
      )}

      {/* Default Two-Pane Workspace: Conversational Voice+Chat Director (Left) + Live Preview (Right) */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[minmax(360px,450px)_1fr] overflow-hidden">
        {/* Left Pane: Voice + Chat Creative Director */}
        <section
          aria-label="Conversational Creative Director"
          className={`min-h-0 flex flex-col border-r border-[#1A2232] bg-[#0B1019] overflow-hidden ${
            mobilePane === 'chat' ? 'flex' : 'hidden lg:flex'
          }`}
        >
          <WorkspaceErrorBoundary
            sectionName="Creative Director Chat"
            onRecover={onRecoverWorkspace}
          >
            <CreativeDirectorChat
              activeCompany={activeCompany}
              activeSubBrand={activeSubBrand}
              activeProduct={activeProduct}
              activeMemoryCount={activeMemoryCount}
              scenes={project.scenes}
              durationSec={project.targetDurationSec}
              aspectRatio={project.format.aspectRatio}
              contentMode={project.contentMode}
              visualDirection={project.visualDirection}
              isProducing={isProducing}
              externalDraftPrompt={externalDraftPrompt}
              onClearExternalDraft={onClearExternalDraft}
              onApplyDirectorPatches={onApplyDirectorPatches}
              onTriggerCompileWithPlan={onTriggerCompileWithPlan}
              onRecordTasteLesson={onRecordTasteLesson}
            />
          </WorkspaceErrorBoundary>
        </section>

        {/* Right Pane: Live Preview Stage + Cloud Offload / Export Bar */}
        <section
          aria-label="Live Video Preview"
          className={`min-h-0 flex flex-col bg-[#07090E] overflow-hidden ${
            mobilePane === 'preview' ? 'flex' : 'hidden lg:flex'
          }`}
        >
          <div className="px-4 py-2 bg-[#0C1018] border-b border-[#1A2232] flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 text-xs text-slate-300 min-w-0">
              <span className="font-semibold text-slate-100 truncate">{project.brand.productName}</span>
              <span className="text-slate-500">·</span>
              <span className="font-mono text-[11px] text-slate-400">
                {project.format.aspectRatio} · {project.targetDurationSec}s · {project.scenes.length} beats
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                data-testid="cloud-render-btn"
                disabled={cloudRendering}
                onClick={() => void handleCloudRender()}
                className="h-8 px-3 rounded-lg bg-[#141B29] hover:bg-[#1D283B] border border-[#253147] text-[11px] font-medium text-slate-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {cloudRendering ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" />
                ) : (
                  <Cloud className="w-3.5 h-3.5 text-sky-400" />
                )}
                <span>Cloud Offload</span>
              </button>
            </div>
          </div>

          {cloudStatus && (
            <div
              data-testid="cloud-render-status"
              className="px-4 py-1.5 bg-[#0F172A] border-b border-[#1E293B] text-[11px] text-sky-200 flex items-center justify-between gap-2 shrink-0"
            >
              <span className="truncate">{cloudStatus}</span>
              <button
                type="button"
                onClick={() => setCloudStatus(null)}
                className="text-slate-400 hover:text-white text-[11px] cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <WorkspaceErrorBoundary
              sectionName="Studio Preview Canvas"
              onRecover={onRecoverWorkspace}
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
                hideInlineDirectorBar={true}
              />
            </WorkspaceErrorBoundary>
          </div>
        </section>
      </div>
    </div>
  );
};
