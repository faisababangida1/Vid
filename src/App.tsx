import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, X } from 'lucide-react';
import { ApiHealthModal } from './components/ApiHealthModal';
import { BrandOnboardingModal } from './components/BrandOnboardingModal';
import { BrandVaultModal } from './components/BrandVaultModal';
import { BrandWorkspaceDrawer } from './components/BrandWorkspaceDrawer';
import { ExportModal } from './components/ExportModal';
import {
  FloatingMiniPreview,
  type ActiveBackgroundJobState,
} from './components/FloatingMiniPreview';
import {
  LiveDiagnosticsModal,
  type HealthDotStatus,
} from './components/LiveDiagnosticsModal';
import { ModeWorkspaceView } from './components/ModeWorkspaceView';
import { MotionStage } from './components/MotionStage';
import { ProLayersWorkspace } from './components/ProLayersWorkspace';
import { SettingsConnectionsDrawer } from './components/SettingsConnectionsDrawer';
import { StudioHeader } from './components/StudioHeader';
import { TrendRadarDrawer } from './components/TrendRadarDrawer';
import { VoiceDirectorHome } from './components/VoiceDirectorHome';
import { WorkspaceErrorBoundary } from './components/WorkspaceErrorBoundary';
import { WorkspaceManagerModal } from './components/WorkspaceManagerModal';
import type { InferredDirectorPlan } from './engine/intentRouter';
import { triggerBlobDownload } from './engine/exportPresets';
import { useBrandVault } from './hooks/useBrandVault';
import { useStudioState } from './hooks/useStudioState';
import type { ColabGpuRuntime } from './server/adapters/colabMcpAdapter';
import type {
  BackgroundJobEvent,
  StudioWorkspaceMode,
} from './server/routes/backgroundJobs';
import type { CompanyWorkspace } from './types/trailer';
import { safeFetchJson } from './utils/safeFetchJson';

export default function App() {
  // Default UX: uncluttered Voice-First Creative Director ("Auto Director")
  // Switchable into 4 dedicated studio modes; Timeline & Layers stay opt-in behind "Layers".
  const [studioMode, setStudioMode] = useState<StudioWorkspaceMode>('auto');
  const [layersOpen, setLayersOpen] = useState<boolean>(false);
  const [selectedGpu, setSelectedGpu] = useState<ColabGpuRuntime>('L4');
  const [colabConnected, setColabConnected] = useState<boolean>(false);

  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);
  const [isDiagnosticsOpen, setIsDiagnosticsOpen] = useState<boolean>(false);
  const [healthStatus, setHealthStatus] = useState<HealthDotStatus>('healthy');
  const [isVaultModalOpen, setIsVaultModalOpen] = useState<boolean>(false);
  const [isOnboardingOpen, setIsOnboardingOpen] = useState<boolean>(false);
  const onboardingAutoCheckedRef = useRef<boolean>(false);
  const [isTrendDrawerOpen, setIsTrendDrawerOpen] = useState<boolean>(false);
  const [isTheaterOpen, setIsTheaterOpen] = useState<boolean>(false);
  const [externalDraftPrompt, setExternalDraftPrompt] = useState<string>('');
  const [dismissedExportKey, setDismissedExportKey] = useState<string | null>(null);

  const [activeBgJob, setActiveBgJob] = useState<ActiveBackgroundJobState | null>(null);
  const bgEsRef = useRef<EventSource | null>(null);

  const syncWorkspaceRef = useRef<((ws: CompanyWorkspace) => void) | null>(null);
  const handleVaultWorkspaceSwitch = useCallback((ws: CompanyWorkspace) => {
    syncWorkspaceRef.current?.(ws);
  }, []);

  const brandVault = useBrandVault(handleVaultWorkspaceSwitch);
  const studio = useStudioState({
    isPreviewVisible: studioMode !== 'auto' || layersOpen || isTheaterOpen,
  });
  syncWorkspaceRef.current = studio.syncActiveWorkspaceFromVault;

  // Hydrate boolean-only Colab MCP status & live health dot on mount
  useEffect(() => {
    let active = true;
    void safeFetchJson<{ ok?: boolean; connected?: boolean }>('/api/auth/colab/status', {
      method: 'GET',
      credentials: 'include',
    }).then((res) => {
      if (active && res.ok && typeof res.data?.connected === 'boolean') {
        setColabConnected(res.data.connected);
      }
    });
    void safeFetchJson<{
      ok?: boolean;
      configured?: { gemini?: boolean };
    }>('/api/health', { method: 'GET' }).then((res) => {
      if (!active) return;
      if (!res.ok || !res.data?.ok) {
        setHealthStatus('offline');
      } else if (res.data.configured?.gemini) {
        setHealthStatus('healthy');
      } else {
        setHealthStatus('degraded');
      }
    });
    return () => {
      active = false;
      bgEsRef.current?.close();
    };
  }, []);

  // Open persistent Brand Vault onboarding once on first visit (never if already saved/dismissed or ?autostart=1)
  useEffect(() => {
    if (!brandVault.onboardingReady || onboardingAutoCheckedRef.current) return;
    onboardingAutoCheckedRef.current = true;
    const skipForAutostart =
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).has('autostart');
    if (
      !skipForAutostart &&
      !brandVault.onboardingMeta.completed &&
      !brandVault.onboardingMeta.dismissed
    ) {
      setIsOnboardingOpen(true);
    }
  }, [brandVault.onboardingReady, brandVault.onboardingMeta]);

  const handleSelectMode = useCallback((nextMode: StudioWorkspaceMode) => {
    setLayersOpen(false);
    setStudioMode(nextMode);
  }, []);

  const handleToggleLayers = useCallback(() => {
    setLayersOpen((prev) => {
      const next = !prev;
      if (next) {
        studio.setStudioStep('preview');
      }
      return next;
    });
  }, [studio]);

  const handleOpenExport = useCallback(() => {
    studio.setIsPlaying(false);
    setIsTheaterOpen(false);
    studio.setIsExportModalOpen(true);
  }, [studio]);

  const activeExportKey = studio.isExporting
    ? null
    : studio.exportResult?.filename || studio.exportError || null;

  const handleDismissBgJob = useCallback(() => {
    bgEsRef.current?.close();
    bgEsRef.current = null;
    setActiveBgJob(null);
    if (activeExportKey) {
      setDismissedExportKey(activeExportKey);
    }
  }, [activeExportKey]);

  const handleDownloadFinishedExport = useCallback(() => {
    if (!studio.exportResult) return;
    triggerBlobDownload(
      studio.exportResult.blob,
      studio.exportResult.filename,
      studio.exportResult.downloadUrl
    );
  }, [studio.exportResult]);

  // Launch non-blocking background SSE job so Voice Director chat never freezes
  const startBackgroundJob = useCallback(
    async (
      prompt: string,
      explicitModeOrPlan?: StudioWorkspaceMode | InferredDirectorPlan,
      overrideHeadlines?: string[]
    ) => {
      bgEsRef.current?.close();
      bgEsRef.current = null;

      let targetMode: StudioWorkspaceMode = studioMode;
      let targetDuration: number = studio.project.targetDurationSec;
      let targetAspect = studio.project.format.aspectRatio;
      let targetContentMode = studio.project.contentMode;
      let targetVisualDir = studio.project.visualDirection;

      if (typeof explicitModeOrPlan === 'string') {
        targetMode = explicitModeOrPlan;
      } else if (explicitModeOrPlan && typeof explicitModeOrPlan === 'object') {
        targetDuration = explicitModeOrPlan.exactDurationSec ?? explicitModeOrPlan.targetDurationSec;
        targetAspect = explicitModeOrPlan.aspectRatio;
        targetContentMode = explicitModeOrPlan.contentMode;
        targetVisualDir = explicitModeOrPlan.visualDirection;
      }

      const headlines =
        Array.isArray(overrideHeadlines) && overrideHeadlines.length > 0
          ? overrideHeadlines.slice(0, 6)
          : studio.project.scenes
              .slice(0, 6)
              .map((s) => s.displayText || s.kineticText.headline)
              .filter(Boolean);

      const safeProductLabel = brandVault.activeProduct.name.trim() || 'PulseCut Video';
      const provisionalId = `pending-${Date.now()}`;
      setActiveBgJob({
        jobId: provisionalId,
        mode: targetMode,
        stage: 'Planning',
        percent: 8,
        message: 'Queuing background render pipeline...',
        sceneHeadline: headlines[0] || `${safeProductLabel} Opening Beat`,
        productName: safeProductLabel,
        accentHex: studio.project.brand.primaryHex || '#F4835B',
        aspectRatio: targetAspect,
        durationSec: targetDuration,
        completed: false,
      });

      const res = await safeFetchJson<{
        ok?: boolean;
        jobId?: string;
        streamUrl?: string;
        error?: string;
      }>('/api/jobs/background', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt,
          mode: targetMode,
          productId: brandVault.activeProduct.id,
          durationSec: targetDuration,
          aspectRatio: targetAspect,
          contentMode: targetContentMode,
          visualDirection: targetVisualDir,
          gpuRuntime: selectedGpu,
          sceneHeadlines: headlines,
        }),
      });

      if (!res.ok || !res.data?.streamUrl || !res.data.jobId) {
        setActiveBgJob((prev) =>
          prev
            ? {
                ...prev,
                stage: 'Error',
                message: res.error || 'Could not launch background job.',
                completed: true,
                error: res.error || 'Background job failed to start.',
              }
            : null
        );
        return;
      }

      const jobId = res.data.jobId;
      const es = new EventSource(res.data.streamUrl);
      bgEsRef.current = es;

      es.onmessage = (ev) => {
        try {
          const parsed = JSON.parse(ev.data) as BackgroundJobEvent;
          setActiveBgJob((prev) => ({
            jobId,
            mode: parsed.mode || prev?.mode || targetMode,
            stage: parsed.stage,
            percent: parsed.percent,
            message: parsed.message,
            sceneHeadline: parsed.sceneHeadline || prev?.sceneHeadline,
            sceneIndex: parsed.sceneIndex ?? prev?.sceneIndex,
            productName: brandVault.activeProduct.name.trim() || 'PulseCut Video',
            accentHex: studio.project.brand.primaryHex || '#F4835B',
            aspectRatio: targetAspect,
            durationSec: targetDuration,
            completed: parsed.type === 'complete' || parsed.stage === 'Complete',
            error: parsed.type === 'error' ? parsed.message : undefined,
          }));
          if (parsed.type === 'complete' || parsed.type === 'error') {
            es.close();
            if (bgEsRef.current === es) bgEsRef.current = null;
          }
        } catch {
          // Ignore malformed SSE packet
        }
      };

      es.onerror = () => {
        es.close();
        if (bgEsRef.current === es) bgEsRef.current = null;
        setActiveBgJob((prev) =>
          prev && !prev.completed
            ? { ...prev, stage: 'Complete', percent: 100, completed: true }
            : prev
        );
      };
    },
    [brandVault.activeProduct.id, brandVault.activeProduct.name, selectedGpu, studio, studioMode]
  );

  return (
    <div className="min-h-screen lg:h-screen flex flex-col bg-[#111618] text-[#BFC9C1] overflow-x-hidden">
      <StudioHeader
        activeCompany={brandVault.activeCompany}
        activeSubBrand={brandVault.activeSubBrand}
        activeProduct={brandVault.activeProduct}
        activeMode={studioMode}
        layersOpen={layersOpen}
        healthStatus={healthStatus}
        onSelectMode={handleSelectMode}
        onToggleLayers={handleToggleLayers}
        onOpenVault={() => setIsVaultModalOpen(true)}
        onOpenTrends={() => setIsTrendDrawerOpen(true)}
        onOpenSettings={() => setIsSettingsOpen(true)}
        onOpenDiagnostics={() => setIsDiagnosticsOpen(true)}
      />

      <main className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {layersOpen ? (
          <ProLayersWorkspace
            project={studio.project}
            activeWorkspace={studio.activeWorkspace}
            activeScene={studio.activeScene}
            studioStep={studio.studioStep}
            workspaceEpoch={studio.workspaceEpoch}
            currentFrame={studio.currentFrame}
            selectedSceneIndex={studio.selectedSceneIndex}
            isPlaying={studio.isPlaying}
            isLooping={studio.isLooping}
            isMuted={studio.isMuted}
            isExportSuspended={studio.isExportSuspended}
            isTimelineOpen={studio.isTimelineOpen}
            isProInspectorOpen={studio.isProInspectorOpen}
            capabilities={studio.capabilities}
            isProducing={studio.isProducing}
            pipelineStatusText={studio.pipelineStatusText}
            pipelineError={studio.pipelineError}
            hasProducedVideo={studio.hasProducedVideo}
            regeneratingSceneIndex={studio.regeneratingSceneIndex}
            isGeneratingMusic={studio.isGeneratingMusic}
            isApplyingPatch={studio.isApplyingPatch}
            lastPatchSummary={studio.lastPatchSummary}
            imageCache={studio.imageCacheRef.current}
            imageCacheVersion={studio.imageCacheVersion}
            videoCache={studio.videoCacheRef.current}
            videoCacheVersion={studio.videoCacheVersion}
            audioController={studio.audioController}
            stageEngineRef={studio.stageEngineRef}
            onReturnToDirect={studio.handleReturnToDirect}
            onReturnToStoryboard={studio.handleReturnToStoryboard}
            onOpenStudioPlayer={studio.handleOpenStudioPlayer}
            onToggleTimeline={() => studio.setIsTimelineOpen((v) => !v)}
            onToggleProInspector={() => studio.setIsProInspectorOpen((v) => !v)}
            onCloseProInspector={() => studio.setIsProInspectorOpen(false)}
            onOpenBrandDrawer={() => studio.setIsBrandDrawerOpen(true)}
            onOpenApiModal={() => studio.setIsApiModalOpen(true)}
            onOpenExportModal={handleOpenExport}
            onChangeContentMode={studio.handleChangeContentMode}
            onChangeDuration={studio.handleChangeDuration}
            onChangeNarrativeScope={studio.handleChangeNarrativeScope}
            onChangeHookFramework={studio.handleChangeHookFramework}
            onChangeOrganicKeyword={studio.handleChangeOrganicKeyword}
            onSelectVisualDirection={studio.handleSelectVisualDirection}
            onUpdateProject={studio.handleUpdateProject}
            onAutoProduce={studio.handleAutoProduce}
            onRegenerateScene={studio.handleRegenerateScene}
            onGenerateStudioMusic={studio.handleGenerateStudioMusic}
            onApplyDirectorPrompt={studio.handleApplyDirectorPrompt}
            onAuditionSfx={studio.handleAuditionSfx}
            onFrameChange={studio.setCurrentFrame}
            onSelectScene={studio.setSelectedSceneIndex}
            onTogglePlay={() => studio.setIsPlaying((p) => !p)}
            onStopPlay={() => studio.setIsPlaying(false)}
            onToggleLoop={() => studio.setIsLooping((l) => !l)}
            onToggleMute={() => studio.setIsMuted((m) => !m)}
            onResetWorkspace={studio.handleResetWorkspace}
          />
        ) : studioMode === 'auto' ? (
          <VoiceDirectorHome
            activeCompany={brandVault.activeCompany}
            activeSubBrand={brandVault.activeSubBrand}
            activeProduct={brandVault.activeProduct}
            activeMemoryCount={brandVault.activeMemory.length}
            scenes={studio.project.scenes}
            durationSec={studio.project.targetDurationSec}
            aspectRatio={studio.project.format.aspectRatio}
            contentMode={studio.project.contentMode}
            visualDirection={studio.project.visualDirection}
            externalDraftPrompt={externalDraftPrompt}
            onClearExternalDraft={() => setExternalDraftPrompt('')}
            onApplyCompiledTimeline={studio.handleApplyCompiledTimeline}
            onApplyDirectorPatches={studio.applySparseDirectorPatches}
            onStartBackgroundJob={(prompt, plan, overrideHeadlines) =>
              void startBackgroundJob(prompt, plan, overrideHeadlines)
            }
            onRecordTasteLesson={(polarity, lesson) =>
              brandVault.recordTasteLesson(polarity, lesson, 'director_feedback')
            }
          />
        ) : (
          <ModeWorkspaceView
            mode={studioMode}
            project={studio.project}
            activeProduct={brandVault.activeProduct}
            selectedGpu={selectedGpu}
            colabConnected={colabConnected}
            currentFrame={studio.currentFrame}
            isPlaying={studio.isPlaying}
            isLooping={studio.isLooping}
            isMuted={studio.isMuted}
            isExportSuspended={studio.isExportSuspended}
            imageCache={studio.imageCacheRef.current}
            imageCacheVersion={studio.imageCacheVersion}
            videoCache={studio.videoCacheRef.current}
            videoCacheVersion={studio.videoCacheVersion}
            audioController={studio.audioController}
            stageEngineRef={studio.stageEngineRef}
            onSelectGpu={setSelectedGpu}
            onOpenSettings={() => setIsSettingsOpen(true)}
            onUpdateProject={studio.handleUpdateProject}
            onSelectVisualDirection={studio.handleSelectVisualDirection}
            onChangeContentMode={studio.handleChangeContentMode}
            onChangeDuration={studio.handleChangeDuration}
            onStartBackgroundJob={(prompt, explicitMode) =>
              void startBackgroundJob(prompt, explicitMode)
            }
            onFrameChange={studio.setCurrentFrame}
            onTogglePlay={() => studio.setIsPlaying((p) => !p)}
            onStopPlay={() => studio.setIsPlaying(false)}
            onToggleLoop={() => studio.setIsLooping((l) => !l)}
            onToggleMute={() => studio.setIsMuted((m) => !m)}
            onApplyDirectorPrompt={studio.handleApplyDirectorPrompt}
            isApplyingPatch={studio.isApplyingPatch}
            lastPatchSummary={studio.lastPatchSummary}
            onRecoverWorkspace={studio.handleResetWorkspace}
          />
        )}
      </main>

      {/* Non-Blocking Floating Picture-in-Picture Background Render & MP4 Export Window */}
      <FloatingMiniPreview
        job={activeBgJob}
        backgroundExport={
          studio.isExporting || (Boolean(activeExportKey) && activeExportKey !== dismissedExportKey)
            ? {
                isExporting: studio.isExporting,
                progress: studio.exportProgress,
                result: studio.exportResult,
                error: studio.exportError,
                productName: studio.project.brand.productName,
                engineLabel:
                  studio.exportRenderEngine === 'server_ffmpeg' && studio.capabilities.hasFfmpeg
                    ? studio.capabilities.hasE2bCloudFfmpeg
                      ? 'Cloud FFmpeg (E2B)'
                      : 'Server FFmpeg'
                    : 'Browser WebCodecs',
              }
            : null
        }
        elevated={studioMode !== 'auto' || layersOpen}
        onWatch={() => setIsTheaterOpen(true)}
        onDownloadMp4={handleOpenExport}
        onSaveFinishedExport={handleDownloadFinishedExport}
        onDismiss={handleDismissBgJob}
      />

      {/* Expanded Watch Theater Modal (Opened from Floating Mini-Window "Watch") */}
      {isTheaterOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-label="Expanded Video Preview Theater"
          data-testid="watch-theater-modal"
        >
          <div className="w-full max-w-4xl h-[86vh] rounded-2xl bg-[#111618] border border-[#BFC9C1]/15 shadow-2xl flex flex-col overflow-hidden">
            <div className="px-4 sm:px-5 py-3 bg-[#182023] border-b border-[#BFC9C1]/10 flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h2 className="font-display text-sm sm:text-base font-semibold text-[#E6EDE8] truncate">
                  {brandVault.activeProduct.name.trim() || 'Your Studio'} · Preview Theater
                </h2>
                <p className="text-[11px] text-[#6E7E7B] truncate">
                  {studio.project.format.aspectRatio} ·{' '}
                  {studio.project.scenes.length > 0
                    ? `${Number(
                        studio.project.scenes
                          .reduce((acc, s) => acc + (s.durationSec || 0), 0)
                          .toFixed(1)
                      )}s`
                    : `${studio.project.targetDurationSec}s`}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  data-testid="theater-download-mp4-btn"
                  onClick={handleOpenExport}
                  className="h-9 px-3.5 rounded-lg btn-ember text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download MP4</span>
                </button>
                <button
                  type="button"
                  aria-label="Close Preview Theater"
                  onClick={() => {
                    studio.setIsPlaying(false);
                    setIsTheaterOpen(false);
                  }}
                  className="w-9 h-9 rounded-lg hover:bg-[#1E282C] text-[#6E7E7B] hover:text-[#E6EDE8] inline-flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              <WorkspaceErrorBoundary
                sectionName="Watch Theater Preview"
                onRecover={() => setIsTheaterOpen(false)}
              >
                <MotionStage
                  project={studio.project}
                  currentFrame={studio.currentFrame}
                  isPlaying={studio.isPlaying}
                  isLooping={studio.isLooping}
                  isMuted={studio.isMuted}
                  isExportSuspended={studio.isExportSuspended}
                  mobileSafeMode={true}
                  imageCache={studio.imageCacheRef.current}
                  imageCacheVersion={studio.imageCacheVersion}
                  videoCache={studio.videoCacheRef.current}
                  videoCacheVersion={studio.videoCacheVersion}
                  audioController={studio.audioController}
                  stageEngineRef={studio.stageEngineRef}
                  onFrameChange={studio.setCurrentFrame}
                  onTogglePlay={() => studio.setIsPlaying((p) => !p)}
                  onStopPlay={() => studio.setIsPlaying(false)}
                  onToggleLoop={() => studio.setIsLooping((l) => !l)}
                  onToggleMute={() => studio.setIsMuted((m) => !m)}
                  onApplyDirectorPrompt={studio.handleApplyDirectorPrompt}
                  isApplyingPatch={studio.isApplyingPatch}
                  lastPatchSummary={studio.lastPatchSummary}
                  hideInlineDirectorBar={true}
                />
              </WorkspaceErrorBoundary>
            </div>
          </div>
        </div>
      )}

      {/* Settings & Google Colab Remote MCP Connections Drawer */}
      <SettingsConnectionsDrawer
        open={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        selectedGpu={selectedGpu}
        onSelectGpu={setSelectedGpu}
        onColabStatusChanged={setColabConnected}
      />

      {/* Isolated Multi-Brand Vault (Company -> Sub-Brand -> Product + M+/M- Memory) */}
      <BrandVaultModal
        open={isVaultModalOpen}
        vault={brandVault.vault}
        activeCompany={brandVault.activeCompany}
        activeSubBrand={brandVault.activeSubBrand}
        activeProduct={brandVault.activeProduct}
        activeMemory={brandVault.activeMemory}
        storageInfo={brandVault.storageInfo}
        onClose={() => setIsVaultModalOpen(false)}
        onSelectProduct={brandVault.selectProduct}
        onSaveVault={(next) => brandVault.persistVault(next, true)}
        onRecordMemory={(polarity, lesson) =>
          brandVault.recordTasteLesson(polarity, lesson, 'director_feedback')
        }
        onOpenOnboarding={() => {
          setIsVaultModalOpen(false);
          setIsOnboardingOpen(true);
        }}
      />

      {/* Persistent Brand Vault Onboarding (Yandex PostgreSQL/S3 + Browser IndexedDB) */}
      <BrandOnboardingModal
        open={isOnboardingOpen}
        activeCompany={brandVault.activeCompany}
        activeSubBrand={brandVault.activeSubBrand}
        activeProduct={brandVault.activeProduct}
        storageInfo={brandVault.storageInfo}
        onSaveOnboarding={brandVault.saveOnboarding}
        onDismiss={() => {
          setIsOnboardingOpen(false);
          void brandVault.dismissOnboarding();
        }}
      />

      {/* External Eyes & Viral Trend Radar Drawer (Nimble + E2B + StyleBible) */}
      <TrendRadarDrawer
        open={isTrendDrawerOpen}
        activeProduct={brandVault.activeProduct}
        onClose={() => setIsTrendDrawerOpen(false)}
        onVaultUpdated={brandVault.applyServerVault}
        onApplyHookToChat={(hookPrompt) => {
          setExternalDraftPrompt(hookPrompt);
          setLayersOpen(false);
          setStudioMode('auto');
          setIsTrendDrawerOpen(false);
        }}
      />

      {/* Legacy Brand Asset Upload & Screenshot Tagging Drawer */}
      <BrandWorkspaceDrawer
        isOpen={studio.isBrandDrawerOpen}
        workspaces={studio.workspaces}
        activeWorkspace={studio.activeWorkspace}
        brand={studio.project.brand}
        isBrandSaved={studio.brandKitStatus === 'saved'}
        isExtractingBrand={studio.isExtractingBrand}
        onClose={() => studio.setIsBrandDrawerOpen(false)}
        onSelectWorkspace={studio.handleSelectWorkspace}
        onOpenFullWorkspaceManager={() => studio.setIsWorkspaceModalOpen(true)}
        onUpdateBrand={(patch) =>
          studio.handleUpdateProject((prev) => ({
            ...prev,
            brand: { ...prev.brand, ...patch },
          }))
        }
        onSaveBrandKit={studio.handleSaveBrandKitNow}
        onExtractBrand={studio.handleExtractBrand}
        onUploadLogo={studio.handleUploadLogoFile}
        onUploadScreenshots={studio.handleUploadScreenshots}
        onRemoveScreenshot={studio.handleRemoveScreenshot}
        onUpdateScreenshotTag={studio.handleUpdateScreenshotTag}
      />

      <ApiHealthModal
        isOpen={studio.isApiModalOpen}
        onClose={() => studio.setIsApiModalOpen(false)}
      />

      <ExportModal
        isOpen={studio.isExportModalOpen}
        project={studio.project}
        qualityPreset={studio.exportQualityPreset}
        renderEngine={studio.exportRenderEngine}
        hasFfmpegServer={studio.capabilities.hasFfmpeg}
        hasE2bCloudFfmpeg={Boolean(studio.capabilities.hasE2bCloudFfmpeg)}
        hasHardwareEncoder={studio.hasHardwareEncoder}
        onSelectQualityPreset={studio.setExportQualityPreset}
        onSelectRenderEngine={studio.setExportRenderEngine}
        isExporting={studio.isExporting}
        progress={studio.exportProgress}
        result={studio.exportResult}
        error={studio.exportError}
        onStartExport={() => {
          setDismissedExportKey(null);
          void studio.handleStartExport();
        }}
        onCancelExport={() => studio.exportAbortRef.current?.abort()}
        onDownloadAgain={handleDownloadFinishedExport}
        onClose={() => studio.setIsExportModalOpen(false)}
        onDownloadProjectJson={studio.handleDownloadProjectJson}
      />

      <LiveDiagnosticsModal
        open={isDiagnosticsOpen}
        onClose={() => setIsDiagnosticsOpen(false)}
        onStatusChange={setHealthStatus}
      />

      <WorkspaceManagerModal
        isOpen={studio.isWorkspaceModalOpen}
        workspaces={studio.workspaces}
        activeWorkspaceId={studio.activeWorkspace.id}
        onClose={() => studio.setIsWorkspaceModalOpen(false)}
        onSelectWorkspace={studio.handleSelectWorkspace}
        onCreateWorkspace={studio.handleCreateWorkspace}
        onUpdateWorkspace={studio.handleUpdateWorkspace}
        onDuplicateWorkspace={studio.handleDuplicateWorkspace}
        onDeleteWorkspace={studio.handleDeleteWorkspace}
      />
    </div>
  );
}
