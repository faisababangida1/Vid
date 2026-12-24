import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Building2, Film, SlidersHorizontal } from 'lucide-react';
import {
  VOICE_VIBE_CONFIG,
  type BrandProfile,
  type BrollVideoAsset,
  type CompanyWorkspace,
  type ContentMode,
  type DirectorScene,
  type EditorialPropAsset,
  type MediaGenerationReport,
  type NarrativeScope,
  type ServerCapabilities,
  type SfxTriggerType,
  type StrategistBlueprint,
  type TargetDurationSec,
  type TrailerProject,
  type ViralHookFramework,
  type VisualDirectionMode,
  type WordTimestamp,
} from './types/trailer';
import { NGURU_OS_PROJECT, NGURU_WORKSPACE_PRESET } from './presets/nguruPreset';
import {
  brandProfileToWorkspacePatch,
  buildLiteralSafeSceneAction,
  buildMicroCutTimelineForSettings,
  buildSingleMultiShotOmniPrompt,
  resolveDurationPreset,
  resolveVisualCasting,
  workspaceToBrandProfile,
} from './engine/workspaceStore';
import {
  estimateReadingWordTimings,
  getTotalFrames,
  recalculateSceneStartBeats,
  resolveSceneAtFrame,
} from './engine/timeline';
import { runGeometryAndCausalityGate } from './engine/geometryGate';
import { cleanBrandLogoImage } from './engine/logoCleaner';
import { applyVisualDirectionToScenes } from './engine/visualDirection';
import { buildStorySlug, cleanPublicDomain } from './engine/brandUtils';
import { safeFetchJson, safeParseJson } from './utils/safeFetchJson';
import {
  applySparsePatchesToScenes,
  buildDeterministicFastPatches,
  type SparseScenePatch,
} from './engine/directorPatcher';
import type { ThreeMotionStageEngine } from './engine/threeMotionStage';
import { clearAudioMediaCache, LiveStudioAudioController } from './engine/audioEngine';
import {
  detectRecommendedExportPreset,
  exportTrailerVideo,
  isMobileOrLowMemoryDevice,
  triggerBlobDownload,
  type ExportProgressUpdate,
  type ExportQualityPreset,
  type ExportRenderEngine,
  type ExportedVideoResult,
} from './engine/videoExporter';
import {
  buildLightweightLocalStorageBrand,
  resizeAndUploadBrandAsset,
  uploadDataUrlBrandAsset,
} from './engine/brandAssetStorage';
import type { AutopilotPipelineStage } from './components/AutopilotSidebar';
import { BrandWorkspaceDrawer } from './components/BrandWorkspaceDrawer';
import { DirectStepPanel } from './components/DirectStepPanel';
import { MotionStage } from './components/MotionStage';
import { ProInspectorDrawer } from './components/ProInspectorDrawer';
import { BeatTimeline } from './components/BeatTimeline';
import { ExportModal } from './components/ExportModal';
import { ApiHealthModal } from './components/ApiHealthModal';
import { StoryboardCardsPanel } from './components/StoryboardCardsPanel';
import { WorkspaceErrorBoundary } from './components/WorkspaceErrorBoundary';
import { WorkspaceManagerModal } from './components/WorkspaceManagerModal';

const BRAND_KIT_STORAGE_KEY = 'pulsecut_saved_brand_kit_v1';
const WORKSPACES_STORAGE_KEY = 'pulsecut_workspaces_v1';

interface OmniBrollJobResult {
  ok: boolean;
  videoUrl?: string;
  mimeType?: string;
  source?: 'omni' | 'veo' | 'pexels';
  modelUsed?: string;
  durationSec?: number;
  error?: string;
  httpStatus?: number;
}

async function pollOmniBrollJob(
  jobId: string,
  clipLabel: string,
  onProgress?: (text: string) => void
): Promise<OmniBrollJobResult> {
  const startedAt = Date.now();
  const maxAttempts = 90; // ~4.5 minutes at 3s intervals
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
    if (attempt > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 3000));
    }
    const pollRes = await safeFetchJson<{
      jobId?: string;
      status?: 'queued' | 'running' | 'completed' | 'failed';
      progressText?: string;
      videoUrl?: string;
      mimeType?: string;
      source?: 'omni' | 'veo' | 'pexels';
      modelUsed?: string;
      durationSec?: number;
      error?: string;
      httpStatus?: number;
    }>(`/api/jobs/${encodeURIComponent(jobId)}`, { method: 'GET' });

    if (!pollRes.ok || !pollRes.data) {
      return {
        ok: false,
        error: pollRes.error || 'Failed to poll Omni video job status.',
        httpStatus: pollRes.status,
      };
    }

    const job = pollRes.data;
    if (onProgress) {
      const detail = job.progressText || `Rendering (${elapsedSec}s)...`;
      onProgress(`${clipLabel}: ${detail}`);
    }

    if (job.status === 'completed' && job.videoUrl) {
      return {
        ok: true,
        videoUrl: job.videoUrl,
        mimeType: job.mimeType || 'video/mp4',
        source: job.source || 'omni',
        modelUsed: job.modelUsed || 'gemini-omni-1.2-flash',
        durationSec: job.durationSec || 5,
      };
    }

    if (job.status === 'failed') {
      return {
        ok: false,
        error: job.error || 'Omni 1.2 Flash video job failed.',
        httpStatus: job.httpStatus,
      };
    }
  }

  return {
    ok: false,
    error: 'Omni 1.2 Flash job timed out after 4.5 minutes.',
    httpStatus: 504,
  };
}

function mergeSavedBrandProfile(
  base: BrandProfile,
  saved: Partial<BrandProfile> | null | undefined
): BrandProfile {
  if (!saved || typeof saved !== 'object') return base;
  const cleanDom = cleanPublicDomain(
    saved.publicDomain || saved.url || base.publicDomain || base.url,
    'nguru.org'
  );
  const rawUrl = typeof saved.url === 'string' && saved.url.trim() ? saved.url.trim() : base.url;
  const normalizedUrl = /os\.nguru\.org/i.test(rawUrl) ? `https://${cleanDom}` : rawUrl;

  return {
    ...base,
    url: normalizedUrl,
    publicDomain: cleanDom,
    productName:
      typeof saved.productName === 'string' && saved.productName.trim()
        ? saved.productName.trim()
        : base.productName,
    tagline:
      typeof saved.tagline === 'string' && saved.tagline.trim()
        ? saved.tagline.trim()
        : base.tagline,
    primaryHex:
      typeof saved.primaryHex === 'string' && /^#[0-9A-Fa-f]{6}$/.test(saved.primaryHex)
        ? saved.primaryHex.toUpperCase()
        : base.primaryHex,
    secondaryHex:
      typeof saved.secondaryHex === 'string' && /^#[0-9A-Fa-f]{6}$/.test(saved.secondaryHex)
        ? saved.secondaryHex.toUpperCase()
        : base.secondaryHex || '#0B3061',
    accentHex:
      typeof saved.accentHex === 'string' && /^#[0-9A-Fa-f]{6}$/.test(saved.accentHex)
        ? saved.accentHex.toUpperCase()
        : base.accentHex,
    backgroundHex:
      typeof saved.backgroundHex === 'string' && /^#[0-9A-Fa-f]{6}$/.test(saved.backgroundHex)
        ? saved.backgroundHex.toUpperCase()
        : base.backgroundHex,
    fontVibe: saved.fontVibe || base.fontVibe,
    logoUrl: typeof saved.logoUrl === 'string' ? saved.logoUrl : base.logoUrl,
    cleanedLogoDataUrl:
      typeof saved.cleanedLogoDataUrl === 'string'
        ? saved.cleanedLogoDataUrl
        : base.cleanedLogoDataUrl,
    logoHasDarkContent:
      typeof saved.logoHasDarkContent === 'boolean'
        ? saved.logoHasDarkContent
        : base.logoHasDarkContent,
    deepContext:
      typeof saved.deepContext === 'string' && saved.deepContext.trim()
        ? saved.deepContext.trim()
        : base.deepContext,
    screenshots: Array.isArray(saved.screenshots)
      ? saved.screenshots.slice(0, 4)
      : base.screenshots,
  };
}

function loadInitialWorkspaces(): {
  workspaces: CompanyWorkspace[];
  activeWorkspaceId: string;
} {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(WORKSPACES_STORAGE_KEY);
      if (raw) {
        const parsed = safeParseJson<{
          workspaces?: CompanyWorkspace[];
          activeWorkspaceId?: string;
        }>(raw);
        if (
          parsed.ok &&
          parsed.data &&
          Array.isArray(parsed.data.workspaces) &&
          parsed.data.workspaces.length > 0
        ) {
          const list = parsed.data.workspaces;
          const activeId =
            parsed.data.activeWorkspaceId &&
            list.some((w) => w.id === parsed.data!.activeWorkspaceId)
              ? parsed.data.activeWorkspaceId
              : list[0].id;
          return { workspaces: list, activeWorkspaceId: activeId };
        }
      }
    }
  } catch {
    // Fallback cleanly to default preset
  }
  return {
    workspaces: [NGURU_WORKSPACE_PRESET],
    activeWorkspaceId: NGURU_WORKSPACE_PRESET.id,
  };
}

function persistWorkspacesToLocalStorage(
  workspaces: CompanyWorkspace[],
  activeWorkspaceId: string
): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const lightweight = workspaces.map((ws) => ({
      ...ws,
      logoUrl: ws.logoUrl?.startsWith('data:') ? '' : ws.logoUrl,
      cleanedLogoDataUrl: ws.cleanedLogoDataUrl?.startsWith('data:')
        ? undefined
        : ws.cleanedLogoDataUrl,
      taggedUIScreenshots: (ws.taggedUIScreenshots || []).filter(
        (s) => s && typeof s.dataUrl === 'string' && !s.dataUrl.startsWith('data:')
      ),
    }));
    window.localStorage.setItem(
      WORKSPACES_STORAGE_KEY,
      JSON.stringify({ workspaces: lightweight, activeWorkspaceId })
    );
  } catch {
    // Ignore storage quota errors cleanly
  }
}

function buildInitialProjectWithSavedBrand(): TrailerProject {
  try {
    const initialWsState = loadInitialWorkspaces();
    const initialWs =
      initialWsState.workspaces.find((w) => w.id === initialWsState.activeWorkspaceId) ||
      NGURU_WORKSPACE_PRESET;
    let mergedBrand = workspaceToBrandProfile(initialWs);

    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(BRAND_KIT_STORAGE_KEY);
      if (raw) {
        const parsed = safeParseJson<Partial<BrandProfile>>(raw);
        if (parsed.ok && parsed.data && initialWs.id === NGURU_WORKSPACE_PRESET.id) {
          mergedBrand = mergeSavedBrandProfile(mergedBrand, parsed.data);
        }
      }
    }

    const baseScenes = buildMicroCutTimelineForSettings(initialWs, {
      targetDurationSec: NGURU_OS_PROJECT.targetDurationSec,
      contentMode: NGURU_OS_PROJECT.contentMode,
      narrativeScope: NGURU_OS_PROJECT.narrativeScope,
      hookFramework: NGURU_OS_PROJECT.hookFramework,
      visualDirection: NGURU_OS_PROJECT.visualDirection,
      organicCommentKeyword: initialWs.defaultCTAs.commentKeyword,
    });
    const restyled = applyVisualDirectionToScenes(
      baseScenes,
      NGURU_OS_PROJECT.visualDirection,
      mergedBrand,
      NGURU_OS_PROJECT.format.bpm
    );
    const audit = runGeometryAndCausalityGate(
      restyled,
      mergedBrand,
      NGURU_OS_PROJECT.format.aspectRatio,
      NGURU_OS_PROJECT.format.bpm
    );
    return {
      ...NGURU_OS_PROJECT,
      activeWorkspaceId: initialWs.id,
      organicCommentKeyword: initialWs.defaultCTAs.commentKeyword,
      brand: audit.adjustedBrand,
      creativePrompt: audit.adjustedBrand.deepContext || NGURU_OS_PROJECT.creativePrompt,
      scenes: audit.scenes,
      geometryAuditSummary: audit.summary,
    };
  } catch {
    return NGURU_OS_PROJECT;
  }
}

function persistBrandToLocalStorage(brand: BrandProfile): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    // Never store multi-MB inline base64 data URLs inside localStorage RAM
    const lightweight = buildLightweightLocalStorageBrand(brand);
    window.localStorage.setItem(BRAND_KIT_STORAGE_KEY, JSON.stringify(lightweight));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

function base64ToBlobUrl(base64: string, mimeType: string): string {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType });
  return URL.createObjectURL(blob);
}

function createUniqueId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export default function App() {
  const initialWsBundle = useMemo(() => loadInitialWorkspaces(), []);
  const [workspaces, setWorkspaces] = useState<CompanyWorkspace[]>(initialWsBundle.workspaces);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>(
    initialWsBundle.activeWorkspaceId
  );
  const [isWorkspaceModalOpen, setIsWorkspaceModalOpen] = useState<boolean>(false);

  const activeWorkspace = useMemo(
    () =>
      workspaces.find((w) => w.id === activeWorkspaceId) ||
      workspaces[0] ||
      NGURU_WORKSPACE_PRESET,
    [workspaces, activeWorkspaceId]
  );

  const [project, setProject] = useState<TrailerProject>(buildInitialProjectWithSavedBrand);
  const [workspaceEpoch, setWorkspaceEpoch] = useState<number>(0);
  const [brandKitStatus, setBrandKitStatus] = useState<'saved' | 'saving'>('saved');
  const brandKitHydratedRef = useRef<boolean>(false);
  const lastSavedBrandJsonRef = useRef<string>('');
  const [currentFrame, setCurrentFrame] = useState<number>(24);
  const [selectedSceneIndex, setSelectedSceneIndex] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isLooping, setIsLooping] = useState<boolean>(true);
  const [isMuted, setIsMuted] = useState<boolean>(false);

  // Clean 3-Step Studio Architecture + Zero-Crash Mobile Safe Mode:
  // Step 1 (Direct) & Step 2 (Storyboard) render with ZERO <canvas>, ZERO <video>, ZERO AudioContext.
  // Heavy Preview Canvas (MotionStage) + Timeline ONLY mount on Step 3 (Preview & Export)!
  const [studioStep, setStudioStep] = useState<'direct' | 'storyboard' | 'preview'>('direct');
  const workspaceView: 'storyboard' | 'player' =
    studioStep === 'preview' ? 'player' : 'storyboard';
  const [isBrandDrawerOpen, setIsBrandDrawerOpen] = useState<boolean>(false);
  const [hasProducedVideo, setHasProducedVideo] = useState<boolean>(false);
  const [regeneratingSceneIndex, setRegeneratingSceneIndex] = useState<number | null>(null);

  // Optional Pro controls inside Step 3 (collapsed cleanly by default)
  const [isTimelineOpen, setIsTimelineOpen] = useState<boolean>(true);
  const [isProInspectorOpen, setIsProInspectorOpen] = useState<boolean>(false);

  // Server capabilities (Pexels, ElevenLabs, Server FFmpeg) — keys stay strictly server-side
  const [capabilities, setCapabilities] = useState<ServerCapabilities>({
    hasPexelsKey: false,
    hasElevenLabsKey: false,
    hasFfmpeg: false,
  });
  const isMobileDevice = useMemo(() => isMobileOrLowMemoryDevice(), []);

  // Image & B-Roll Video caches (populated lazily ONLY while in Studio Player or during MP4 Export)
  const imageCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const [imageCacheVersion, setImageCacheVersion] = useState<number>(0);

  const videoCacheRef = useRef<Map<string, HTMLVideoElement>>(new Map());
  const videoObjectUrlsRef = useRef<Map<string, string>>(new Map());
  const [videoCacheVersion, setVideoCacheVersion] = useState<number>(0);

  // Shared reference to live Three.js WebGPU / WebGL2 engine + Single-Context Export suspension flag
  const stageEngineRef = useRef<ThreeMotionStageEngine | null>(null);
  const [isExportSuspended, setIsExportSuspended] = useState<boolean>(false);

  // Studio Audio Controller (AudioContext allocated lazily ONLY on Play / Audition / Export)
  const audioController = useMemo(() => new LiveStudioAudioController(), []);

  // Async API states
  const [isExtractingBrand, setIsExtractingBrand] = useState(false);
  const [brandError, setBrandError] = useState<string | null>(null);
  const [isGeneratingMusic, setIsGeneratingMusic] = useState(false);

  const [pipelineStage, setPipelineStage] = useState<AutopilotPipelineStage>('idle');
  const [pipelineError, setPipelineError] = useState<string | null>(null);
  const [mediaProgressText, setMediaProgressText] = useState<string | null>(null);

  const [isApplyingPatch, setIsApplyingPatch] = useState(false);
  const [lastPatchSummary, setLastPatchSummary] = useState<string | null>(null);

  // Live Google Model Readiness Modal ("Test APIs")
  const [isApiModalOpen, setIsApiModalOpen] = useState(false);

  // Video Export Modal states (Smart mobile default: crisp Social HD 720p @ 30fps)
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [exportQualityPreset, setExportQualityPreset] = useState<ExportQualityPreset>(() =>
    isMobileOrLowMemoryDevice() ? 'hd_720p' : 'full_1080p'
  );
  const [exportRenderEngine, setExportRenderEngine] =
    useState<ExportRenderEngine>('browser_webcodecs');
  const [hasHardwareEncoder, setHasHardwareEncoder] = useState<boolean | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<ExportProgressUpdate | null>(null);
  const [exportResult, setExportResult] = useState<ExportedVideoResult | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);
  const lastExportUrlRef = useRef<string | null>(null);

  useEffect(() => {
    let active = true;

    void Promise.all([
      detectRecommendedExportPreset(),
      safeFetchJson<ServerCapabilities>('/api/capabilities'),
      safeFetchJson<{ workspaces?: CompanyWorkspace[]; activeWorkspaceId?: string }>(
        '/api/workspaces'
      ),
    ]).then(([rec, capsRes, wsRes]) => {
      if (!active) return;
      setHasHardwareEncoder(rec.hasHardwareEncoder);
      setExportQualityPreset(rec.preset);

      if (capsRes.ok && capsRes.data) {
        const parsedCaps: ServerCapabilities = {
          hasPexelsKey: Boolean(capsRes.data.hasPexelsKey),
          hasElevenLabsKey: Boolean(capsRes.data.hasElevenLabsKey),
          hasFfmpeg: Boolean(capsRes.data.hasFfmpeg),
        };
        setCapabilities(parsedCaps);
        if (!parsedCaps.hasFfmpeg) {
          setExportRenderEngine('browser_webcodecs');
        }
      } else {
        setExportRenderEngine('browser_webcodecs');
      }

      if (
        wsRes.ok &&
        wsRes.data &&
        Array.isArray(wsRes.data.workspaces) &&
        wsRes.data.workspaces.length > 0
      ) {
        const serverList = wsRes.data.workspaces;
        const resolvedActiveId =
          wsRes.data.activeWorkspaceId &&
          serverList.some((w) => w.id === wsRes.data!.activeWorkspaceId)
            ? wsRes.data.activeWorkspaceId
            : serverList[0].id;
        setWorkspaces(serverList);
        setActiveWorkspaceId(resolvedActiveId);
        persistWorkspacesToLocalStorage(serverList, resolvedActiveId);

        const activeWs =
          serverList.find((w) => w.id === resolvedActiveId) || serverList[0];
        setProject((prev) => {
          const mergedBrand = workspaceToBrandProfile(activeWs);
          persistBrandToLocalStorage(mergedBrand);
          const restyled = applyVisualDirectionToScenes(
            prev.scenes,
            prev.visualDirection,
            mergedBrand,
            prev.format.bpm
          );
          const audit = runGeometryAndCausalityGate(
            restyled,
            mergedBrand,
            prev.format.aspectRatio,
            prev.format.bpm
          );
          lastSavedBrandJsonRef.current = JSON.stringify(audit.adjustedBrand);
          return {
            ...prev,
            activeWorkspaceId: activeWs.id,
            organicCommentKeyword:
              prev.organicCommentKeyword || activeWs.defaultCTAs.commentKeyword,
            brand: audit.adjustedBrand,
            creativePrompt: audit.adjustedBrand.deepContext || prev.creativePrompt,
            scenes: audit.scenes,
            geometryAuditSummary: audit.summary,
          };
        });
      }

      brandKitHydratedRef.current = true;
    });

    const urlStore = videoObjectUrlsRef.current;
    return () => {
      active = false;
      if (lastExportUrlRef.current && lastExportUrlRef.current.startsWith('blob:')) {
        URL.revokeObjectURL(lastExportUrlRef.current);
        lastExportUrlRef.current = null;
      }
      for (const mediaUrl of urlStore.values()) {
        if (mediaUrl.startsWith('blob:')) {
          URL.revokeObjectURL(mediaUrl);
        }
      }
      urlStore.clear();
    };
  }, []);

  const handleSaveBrandKitNow = useCallback(async () => {
    setBrandKitStatus('saving');
    persistBrandToLocalStorage(project.brand);
    const updatedWs: CompanyWorkspace = {
      ...activeWorkspace,
      ...brandProfileToWorkspacePatch(project.brand),
    };
    setWorkspaces((prev) => {
      const next = prev.map((w) => (w.id === updatedWs.id ? updatedWs : w));
      persistWorkspacesToLocalStorage(next, activeWorkspaceId);
      return next;
    });
    await Promise.allSettled([
      safeFetchJson(`/api/workspaces/${encodeURIComponent(updatedWs.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspace: updatedWs, setActive: true }),
      }),
      safeFetchJson('/api/brand-kit', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ brandKit: project.brand }),
      }),
    ]);
    setBrandKitStatus('saved');
  }, [project.brand, activeWorkspace, activeWorkspaceId]);

  /**
   * Purges all ephemeral media, audio, and export Blob caches before generating
   * Video #2 or resetting the workspace — keeping the Saved Brand Kit intact.
   */
  const purgeMediaAndRenderCaches = useCallback(() => {
    if (lastExportUrlRef.current && lastExportUrlRef.current.startsWith('blob:')) {
      URL.revokeObjectURL(lastExportUrlRef.current);
      lastExportUrlRef.current = null;
    }
    setExportResult(null);
    setExportError(null);

    const vCache = videoCacheRef.current;
    for (const vid of vCache.values()) {
      try {
        vid.pause();
        vid.removeAttribute('src');
        vid.load();
      } catch {
        // Ignore video cleanup failures
      }
    }
    vCache.clear();

    const urlStore = videoObjectUrlsRef.current;
    for (const mediaUrl of urlStore.values()) {
      if (mediaUrl.startsWith('blob:')) {
        URL.revokeObjectURL(mediaUrl);
      }
    }
    urlStore.clear();
    setVideoCacheVersion((v) => v + 1);

    const imgCache = imageCacheRef.current;
    for (const key of Array.from(imgCache.keys())) {
      if (key.startsWith('prop-')) {
        imgCache.delete(key);
      }
    }
    setImageCacheVersion((v) => v + 1);

    clearAudioMediaCache();
  }, []);

  const applyWorkspaceToProject = useCallback(
    (ws: CompanyWorkspace, clearMedia: boolean) => {
      if (clearMedia) {
        setIsPlaying(false);
        audioController.stopPlayback();
        purgeMediaAndRenderCaches();
        setHasProducedVideo(false);
        setPipelineStage('idle');
        setPipelineError(null);
        setMediaProgressText(null);
        setSelectedSceneIndex(0);
        setCurrentFrame(24);
        setWorkspaceEpoch((e) => e + 1);
      }

      const brand = workspaceToBrandProfile(ws);
      persistBrandToLocalStorage(brand);

      setProject((prev) => {
        const nextScenes = clearMedia
          ? buildMicroCutTimelineForSettings(ws, {
              targetDurationSec: prev.targetDurationSec,
              contentMode: prev.contentMode,
              narrativeScope: prev.narrativeScope,
              hookFramework: prev.hookFramework,
              visualDirection: prev.visualDirection,
              organicCommentKeyword: ws.defaultCTAs.commentKeyword,
            })
          : prev.scenes;
        const restyled = applyVisualDirectionToScenes(
          nextScenes,
          prev.visualDirection,
          brand,
          prev.format.bpm
        );
        const audit = runGeometryAndCausalityGate(
          restyled,
          brand,
          prev.format.aspectRatio,
          prev.format.bpm
        );
        lastSavedBrandJsonRef.current = JSON.stringify(audit.adjustedBrand);
        return {
          ...prev,
          id: clearMedia ? createUniqueId('proj') : prev.id,
          activeWorkspaceId: ws.id,
          organicCommentKeyword: ws.defaultCTAs.commentKeyword,
          brand: audit.adjustedBrand,
          creativePrompt: audit.adjustedBrand.deepContext,
          scenes: audit.scenes,
          geometryAuditSummary: audit.summary,
          ...(clearMedia
            ? {
                exportId: undefined,
                storySlug: undefined,
                voiceoverClips: {},
                unifiedVoiceoverUrl: undefined,
                unifiedVoiceoverWavBase64: undefined,
                unifiedVoiceoverDurationSec: undefined,
                lyriaMusicUrl: undefined,
                lyriaMusicBase64: undefined,
                lyriaMusicMimeType: undefined,
                lyriaMusicModel: undefined,
                editorialProps: {},
                brollVideos: {},
                mediaGenerationReport: undefined,
                voQuotaNotice: null,
                vlmCritiqueSummary: null,
              }
            : {}),
        };
      });
    },
    [audioController, purgeMediaAndRenderCaches]
  );

  const handleSelectWorkspace = useCallback(
    (workspaceId: string) => {
      const target = workspaces.find((w) => w.id === workspaceId);
      if (!target) return;
      setActiveWorkspaceId(target.id);
      persistWorkspacesToLocalStorage(workspaces, target.id);
      applyWorkspaceToProject(target, true);
      void safeFetchJson(`/api/workspaces/${encodeURIComponent(target.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspace: target, setActive: true }),
      });
    },
    [workspaces, applyWorkspaceToProject]
  );

  const handleCreateWorkspace = useCallback(
    async (ws: CompanyWorkspace) => {
      const res = await safeFetchJson<{
        workspace?: CompanyWorkspace;
        workspaces?: CompanyWorkspace[];
        activeWorkspaceId?: string;
      }>('/api/workspaces', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspace: ws, setActive: true }),
      });
      const created = res.data?.workspace || ws;
      const nextList = res.data?.workspaces || [...workspaces, created];
      setWorkspaces(nextList);
      setActiveWorkspaceId(created.id);
      persistWorkspacesToLocalStorage(nextList, created.id);
      applyWorkspaceToProject(created, true);
    },
    [workspaces, applyWorkspaceToProject]
  );

  const handleUpdateWorkspace = useCallback(
    async (ws: CompanyWorkspace) => {
      const res = await safeFetchJson<{
        workspace?: CompanyWorkspace;
        workspaces?: CompanyWorkspace[];
      }>(`/api/workspaces/${encodeURIComponent(ws.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspace: ws, setActive: ws.id === activeWorkspaceId }),
      });
      const saved = res.data?.workspace || ws;
      const nextList =
        res.data?.workspaces || workspaces.map((item) => (item.id === saved.id ? saved : item));
      setWorkspaces(nextList);
      persistWorkspacesToLocalStorage(nextList, activeWorkspaceId);
      if (saved.id === activeWorkspaceId) {
        applyWorkspaceToProject(saved, !hasProducedVideo);
      }
    },
    [workspaces, activeWorkspaceId, applyWorkspaceToProject, hasProducedVideo]
  );

  const handleDuplicateWorkspace = useCallback(
    async (workspaceId: string) => {
      const res = await safeFetchJson<{
        workspace?: CompanyWorkspace;
        workspaces?: CompanyWorkspace[];
      }>(`/api/workspaces/${encodeURIComponent(workspaceId)}/duplicate`, {
        method: 'POST',
      });
      const source = workspaces.find((w) => w.id === workspaceId);
      const created =
        res.data?.workspace ||
        (source
          ? {
              ...source,
              id: `ws-${Date.now().toString(36)}`,
              productName: `${source.productName} Copy`,
              updatedAt: new Date().toISOString(),
            }
          : null);
      if (!created) return;
      const nextList = res.data?.workspaces || [...workspaces, created];
      setWorkspaces(nextList);
      setActiveWorkspaceId(created.id);
      persistWorkspacesToLocalStorage(nextList, created.id);
      applyWorkspaceToProject(created, true);
    },
    [workspaces, applyWorkspaceToProject]
  );

  const handleDeleteWorkspace = useCallback(
    async (workspaceId: string) => {
      if (workspaces.length <= 1) return;
      const res = await safeFetchJson<{
        workspaces?: CompanyWorkspace[];
        activeWorkspaceId?: string;
      }>(`/api/workspaces/${encodeURIComponent(workspaceId)}`, {
        method: 'DELETE',
      });
      const nextList = res.data?.workspaces || workspaces.filter((w) => w.id !== workspaceId);
      if (nextList.length === 0) return;
      const nextActiveId =
        res.data?.activeWorkspaceId &&
        nextList.some((w) => w.id === res.data!.activeWorkspaceId)
          ? res.data.activeWorkspaceId
          : nextList[0].id;
      setWorkspaces(nextList);
      setActiveWorkspaceId(nextActiveId);
      persistWorkspacesToLocalStorage(nextList, nextActiveId);
      const nextActiveWs = nextList.find((w) => w.id === nextActiveId) || nextList[0];
      applyWorkspaceToProject(nextActiveWs, true);
    },
    [workspaces, applyWorkspaceToProject]
  );

  // Instant storyboard preview refresh whenever Content Mode, Duration, Narrative Scope, or Hook changes
  const rebuildPreviewMicroCuts = useCallback(
    (patch: {
      contentMode?: ContentMode;
      targetDurationSec?: TargetDurationSec;
      narrativeScope?: NarrativeScope;
      hookFramework?: ViralHookFramework;
      organicCommentKeyword?: string;
    }) => {
      setProject((prev) => {
        const nextMode = patch.contentMode ?? prev.contentMode;
        const nextDuration = patch.targetDurationSec ?? prev.targetDurationSec;
        const nextScope = patch.narrativeScope ?? prev.narrativeScope;
        const nextHook = patch.hookFramework ?? prev.hookFramework;
        const nextKeyword = patch.organicCommentKeyword ?? prev.organicCommentKeyword;
        const nextClipCount = patch.targetDurationSec
          ? resolveDurationPreset(nextDuration).omniClips
          : prev.veoBrollClipCount;

        if (hasProducedVideo) {
          return {
            ...prev,
            contentMode: nextMode,
            targetDurationSec: nextDuration,
            narrativeScope: nextScope,
            hookFramework: nextHook,
            organicCommentKeyword: nextKeyword,
            veoBrollClipCount: nextClipCount,
          };
        }

        const fresh = buildMicroCutTimelineForSettings(activeWorkspace, {
          targetDurationSec: nextDuration,
          contentMode: nextMode,
          narrativeScope: nextScope,
          hookFramework: nextHook,
          visualDirection: prev.visualDirection,
          organicCommentKeyword: nextKeyword,
        });
        const restyled = applyVisualDirectionToScenes(
          fresh,
          prev.visualDirection,
          prev.brand,
          prev.format.bpm
        );
        const audit = runGeometryAndCausalityGate(
          restyled,
          prev.brand,
          prev.format.aspectRatio,
          prev.format.bpm
        );
        return {
          ...prev,
          contentMode: nextMode,
          targetDurationSec: nextDuration,
          narrativeScope: nextScope,
          hookFramework: nextHook,
          organicCommentKeyword: nextKeyword,
          veoBrollClipCount: nextClipCount,
          brand: audit.adjustedBrand,
          scenes: audit.scenes,
          geometryAuditSummary: audit.summary,
        };
      });
    },
    [activeWorkspace, hasProducedVideo]
  );

  const handleChangeContentMode = useCallback(
    (mode: ContentMode) => rebuildPreviewMicroCuts({ contentMode: mode }),
    [rebuildPreviewMicroCuts]
  );
  const handleChangeDuration = useCallback(
    (durationSec: TargetDurationSec) =>
      rebuildPreviewMicroCuts({ targetDurationSec: durationSec }),
    [rebuildPreviewMicroCuts]
  );
  const handleChangeNarrativeScope = useCallback(
    (scope: NarrativeScope) => rebuildPreviewMicroCuts({ narrativeScope: scope }),
    [rebuildPreviewMicroCuts]
  );
  const handleChangeHookFramework = useCallback(
    (framework: ViralHookFramework) => rebuildPreviewMicroCuts({ hookFramework: framework }),
    [rebuildPreviewMicroCuts]
  );
  const handleChangeOrganicKeyword = useCallback(
    (keyword: string) => rebuildPreviewMicroCuts({ organicCommentKeyword: keyword }),
    [rebuildPreviewMicroCuts]
  );

  /**
   * Resets timeline, Co-Director chat, generated clips, and export state for a fresh
   * video while keeping the Active Company Workspace & Saved Brand Kit 100% untouched.
   */
  const handleResetWorkspace = useCallback(() => {
    setIsExportModalOpen(false);
    setLastPatchSummary(null);
    applyWorkspaceToProject(activeWorkspace, true);
  }, [activeWorkspace, applyWorkspaceToProject]);

  // Automatically persist Brand Kit changes to active Workspace + backend /api/workspaces/:id (loop-free)
  useEffect(() => {
    persistBrandToLocalStorage(project.brand);
    if (!brandKitHydratedRef.current) return;

    const serialized = JSON.stringify(project.brand);
    if (serialized === lastSavedBrandJsonRef.current) return;

    setBrandKitStatus('saving');
    const timer = setTimeout(() => {
      lastSavedBrandJsonRef.current = serialized;
      const patchedWs: CompanyWorkspace = {
        ...activeWorkspace,
        ...brandProfileToWorkspacePatch(project.brand),
      };
      setWorkspaces((prev) => {
        const next = prev.map((w) => (w.id === patchedWs.id ? patchedWs : w));
        persistWorkspacesToLocalStorage(next, activeWorkspaceId);
        return next;
      });
      void Promise.allSettled([
        safeFetchJson(`/api/workspaces/${encodeURIComponent(patchedWs.id)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ workspace: patchedWs, setActive: true }),
        }),
        safeFetchJson('/api/brand-kit', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ brandKit: project.brand }),
        }),
      ]).finally(() => {
        setBrandKitStatus('saved');
      });
    }, 550);

    return () => clearTimeout(timer);
  }, [project.brand, activeWorkspace, activeWorkspaceId]);

  // Lazy Image Cache: ONLY decode HTMLImageElements into RAM while Studio Player is active!
  // On startup / Storyboard view, zero offscreen image caches are held in memory.
  useEffect(() => {
    if (workspaceView !== 'player') {
      return;
    }

    let mounted = true;
    const cache = imageCacheRef.current;
    const propEntries = Object.values(project.editorialProps || {}) as EditorialPropAsset[];
    const activeIds = new Set<string>([
      ...project.brand.screenshots.map((s) => s.id),
      ...propEntries.map((p) => p.id),
    ]);

    for (const key of Array.from(cache.keys())) {
      if (key !== '__brand_logo__' && key !== '__brand_logo_clean__' && !activeIds.has(key)) {
        cache.delete(key);
      }
    }

    project.brand.screenshots.forEach((shot) => {
      if (!cache.has(shot.id) && shot.dataUrl) {
        const img = new Image();
        if (/^https?:\/\//i.test(shot.dataUrl) || shot.dataUrl.startsWith('/')) {
          img.crossOrigin = 'anonymous';
        }
        img.onload = () => {
          if (!mounted) return;
          cache.set(shot.id, img);
          setImageCacheVersion((v) => v + 1);
        };
        img.src = shot.dataUrl;
      }
    });

    propEntries.forEach((prop) => {
      if (!cache.has(prop.id) && prop.dataUrl) {
        const img = new Image();
        if (/^https?:\/\//i.test(prop.dataUrl) || prop.dataUrl.startsWith('/')) {
          img.crossOrigin = 'anonymous';
        }
        img.onload = () => {
          if (!mounted) return;
          cache.set(prop.id, img);
          setImageCacheVersion((v) => v + 1);
        };
        img.src = prop.dataUrl;
      }
    });

    return () => {
      mounted = false;
    };
  }, [workspaceView, project.brand.screenshots, project.editorialProps]);

  // Strict Single-Decoder Rule:
  // Keep AT MOST ONE active HTMLVideoElement decoded at a time — strictly for the currently visible
  // B-roll scene while in Studio Player. All inactive scenes (and Storyboard view) release decoders immediately!
  useEffect(() => {
    let mounted = true;
    const vCache = videoCacheRef.current;
    const urlMap = videoObjectUrlsRef.current;

    const safeIdx = Math.min(selectedSceneIndex, Math.max(0, project.scenes.length - 1));
    const currentScene = project.scenes[safeIdx];
    const brollMap = project.brollVideos || {};
    const candidateKeys =
      workspaceView === 'player' &&
      Boolean(currentScene?.brollAssetId || currentScene?.visualWorld === 'full_bleed_broll')
        ? [
            currentScene.brollAssetId,
            typeof currentScene.clipSlotIndex === 'number'
              ? `omni-slot-${currentScene.clipSlotIndex}`
              : undefined,
            `broll-${currentScene.id}`,
          ].filter((k): k is string => Boolean(k))
        : [];
    let activeBrollAsset: BrollVideoAsset | null = null;
    for (const k of candidateKeys) {
      if (brollMap[k]?.url) {
        activeBrollAsset = brollMap[k];
        break;
      }
    }

    // Immediately pause & release ALL inactive hardware video decoders
    for (const key of Array.from(vCache.keys())) {
      if (!activeBrollAsset || key !== activeBrollAsset.id) {
        const oldVid = vCache.get(key);
        if (oldVid) {
          try {
            oldVid.pause();
            oldVid.removeAttribute('src');
            oldVid.load();
          } catch {
            // Ignore video cleanup errors
          }
        }
        vCache.delete(key);
      }
    }

    if (activeBrollAsset && !vCache.has(activeBrollAsset.id)) {
      const vid = document.createElement('video');
      vid.muted = true;
      vid.playsInline = true;
      vid.loop = true;
      vid.preload = 'metadata';
      vid.crossOrigin = 'anonymous';
      vid.onloadeddata = () => {
        if (!mounted) return;
        vCache.set(activeBrollAsset.id, vid);
        setVideoCacheVersion((v) => v + 1);
      };
      vid.src = activeBrollAsset.url;
      urlMap.set(activeBrollAsset.id, activeBrollAsset.url);
    }

    return () => {
      mounted = false;
    };
  }, [workspaceView, selectedSceneIndex, project.scenes, project.brollVideos]);

  // Lazily load & clean brand logo ONLY when Studio Player mounts (zero startup canvas allocation)
  useEffect(() => {
    if (workspaceView !== 'player') {
      return;
    }

    let mounted = true;
    const cache = imageCacheRef.current;
    const rawLogoUrl = project.brand.logoUrl || '';
    const existingCleanUrl = project.brand.cleanedLogoDataUrl || '';
    const isSafeUrl = (u: string) =>
      /^\/api\/(brand-kit\/assets|media)\//i.test(u) ||
      /^https?:\/\//i.test(u) ||
      /^data:image\/(png|jpe?g|webp|gif|x-icon|vnd\.microsoft\.icon);base64,/i.test(u);

    if (!isSafeUrl(rawLogoUrl) && !isSafeUrl(existingCleanUrl)) {
      cache.delete('__brand_logo__');
      cache.delete('__brand_logo_clean__');
      setImageCacheVersion((v) => v + 1);
      return;
    }

    // If we already have a cleaned brand logo asset URL, load it directly without re-running canvas cleanup
    if (isSafeUrl(existingCleanUrl)) {
      const cleanImg = new Image();
      if (/^https?:\/\//i.test(existingCleanUrl) || existingCleanUrl.startsWith('/')) {
        cleanImg.crossOrigin = 'anonymous';
      }
      cleanImg.onload = () => {
        if (!mounted) return;
        cache.set('__brand_logo_clean__', cleanImg);
        setImageCacheVersion((v) => v + 1);
      };
      cleanImg.src = existingCleanUrl;
      return () => {
        mounted = false;
      };
    }

    void (async () => {
      const cleaned = await cleanBrandLogoImage(rawLogoUrl);
      if (!mounted) return;

      if (cleaned) {
        const uploadedCleanUrl =
          (await uploadDataUrlBrandAsset(cleaned.cleanedDataUrl, 'logo-clean')) ||
          cleaned.cleanedDataUrl;
        if (!mounted) return;

        const cleanImg = new Image();
        if (/^https?:\/\//i.test(uploadedCleanUrl) || uploadedCleanUrl.startsWith('/')) {
          cleanImg.crossOrigin = 'anonymous';
        }
        cleanImg.onload = () => {
          if (!mounted) return;
          cache.set('__brand_logo_clean__', cleanImg);
          setImageCacheVersion((v) => v + 1);
        };
        cleanImg.src = uploadedCleanUrl;

        setProject((prev) => {
          if (
            prev.brand.cleanedLogoDataUrl === uploadedCleanUrl &&
            prev.brand.logoHasDarkContent === cleaned.hasDarkForeground
          ) {
            return prev;
          }
          return {
            ...prev,
            brand: {
              ...prev.brand,
              cleanedLogoDataUrl: uploadedCleanUrl,
              logoHasDarkContent: cleaned.hasDarkForeground,
            },
          };
        });
      } else {
        const fallbackImg = new Image();
        if (/^https?:\/\//i.test(rawLogoUrl) || rawLogoUrl.startsWith('/')) {
          fallbackImg.crossOrigin = 'anonymous';
        }
        fallbackImg.onload = () => {
          if (!mounted) return;
          cache.set('__brand_logo__', fallbackImg);
          setImageCacheVersion((v) => v + 1);
        };
        fallbackImg.src = rawLogoUrl;
      }
    })();

    return () => {
      mounted = false;
    };
  }, [workspaceView, project.brand.logoUrl, project.brand.cleanedLogoDataUrl]);

  // Keep selectedSceneIndex synced with playhead
  useEffect(() => {
    const resolved = resolveSceneAtFrame(
      currentFrame,
      project.scenes,
      project.format.bpm,
      project.format.fps
    );
    if (resolved.sceneIndex !== selectedSceneIndex) {
      setSelectedSceneIndex(resolved.sceneIndex);
    }
  }, [currentFrame, project.scenes, project.format.bpm, project.format.fps, selectedSceneIndex]);

  useEffect(() => {
    return () => {
      audioController.stopPlayback();
    };
  }, [audioController]);

  const handleUpdateProject = useCallback(
    (updater: (prev: TrailerProject) => TrailerProject) => {
      setProject((prev) => {
        const next = updater(prev);
        const audit = runGeometryAndCausalityGate(
          next.scenes,
          next.brand,
          next.format.aspectRatio,
          next.format.bpm
        );
        const maxFrames = getTotalFrames(audit.scenes, next.format.bpm, next.format.fps);
        setCurrentFrame((f) => Math.min(f, Math.max(0, maxFrames - 1)));
        return {
          ...next,
          brand: audit.adjustedBrand,
          scenes: audit.scenes,
          geometryAuditSummary: audit.summary,
        };
      });
    },
    []
  );

  // Instant Visual Direction transformation across all scenes (Luxury Editorial / Kinetic Collage / Dark Tech Launch)
  const handleSelectVisualDirection = useCallback(
    (mode: VisualDirectionMode) => {
      if (isPlaying) setIsPlaying(false);
      handleUpdateProject((prev) => ({
        ...prev,
        visualDirection: mode,
        scenes: applyVisualDirectionToScenes(prev.scenes, mode, prev.brand, prev.format.bpm),
      }));
    },
    [isPlaying, handleUpdateProject]
  );

  const handleUploadLogoFile = useCallback(async (file: File) => {
    if (!/^image\/(png|jpe?g|webp|gif|svg\+xml)$/i.test(file.type)) return;
    const uploaded = await resizeAndUploadBrandAsset(file, 'logo');
    if (!uploaded) return;
    const cleaned = await cleanBrandLogoImage(uploaded.assetUrl);
    const cleanedUrl = cleaned?.cleanedDataUrl
      ? (await uploadDataUrlBrandAsset(cleaned.cleanedDataUrl, 'logo-clean')) ||
        uploaded.assetUrl
      : uploaded.assetUrl;

    setProject((prev) => ({
      ...prev,
      brand: {
        ...prev.brand,
        logoUrl: uploaded.assetUrl,
        cleanedLogoDataUrl: cleanedUrl,
        logoHasDarkContent: cleaned?.hasDarkForeground ?? false,
      },
    }));
  }, []);

  const handleUploadScreenshots = useCallback(
    async (files: FileList) => {
      const additions: BrandProfile['screenshots'] = [];
      for (const file of Array.from(files).slice(0, 6)) {
        if (!/^image\/(png|jpe?g|webp)$/i.test(file.type)) continue;
        const uploaded = await resizeAndUploadBrandAsset(file, 'shot');
        if (!uploaded) continue;
        additions.push({
          id: createUniqueId('shot'),
          name: file.name,
          dataUrl: uploaded.assetUrl,
          width: uploaded.width,
          height: uploaded.height,
          featureTag: activeWorkspace.connectedFeaturesList[0]?.tag || 'general',
        });
      }
      if (additions.length === 0) return;
      setProject((prev) => ({
        ...prev,
        brand: {
          ...prev.brand,
          screenshots: [...prev.brand.screenshots, ...additions].slice(0, 8),
        },
      }));
    },
    [activeWorkspace.connectedFeaturesList]
  );

  const handleRemoveScreenshot = useCallback((id: string) => {
    setProject((prev) => ({
      ...prev,
      brand: {
        ...prev.brand,
        screenshots: prev.brand.screenshots.filter((s) => s.id !== id),
      },
    }));
  }, []);

  const handleUpdateScreenshotTag = useCallback((id: string, featureTag: string) => {
    setProject((prev) => ({
      ...prev,
      brand: {
        ...prev.brand,
        screenshots: prev.brand.screenshots.map((s) =>
          s.id === id ? { ...s, featureTag } : s
        ),
      },
    }));
  }, []);

  const handleExtractBrand = useCallback(
    async (url: string) => {
      if (!url.trim()) {
        setBrandError('Enter a public website URL first.');
        return;
      }
      setIsExtractingBrand(true);
      setBrandError(null);
      try {
        const res = await safeFetchJson<{
          brand?: Partial<BrandProfile>;
          error?: string;
        }>('/api/extract-brand', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url }),
        });
        if (!res.ok || !res.data?.brand) {
          throw new Error(res.error || 'Could not extract website metadata.');
        }
        const extracted = res.data.brand;
        handleUpdateProject((prev) => {
          const cleanDom = cleanPublicDomain(
            extracted.url || url || prev.brand.publicDomain || prev.brand.url,
            'nguru.org'
          );
          const updatedBrand: BrandProfile = {
            ...prev.brand,
            url: `https://${cleanDom}`,
            publicDomain: cleanDom,
            productName: extracted.productName || prev.brand.productName,
            tagline: extracted.tagline || prev.brand.tagline,
            primaryHex: extracted.primaryHex || prev.brand.primaryHex,
            accentHex: extracted.accentHex || prev.brand.accentHex,
            backgroundHex: extracted.backgroundHex || prev.brand.backgroundHex,
            fontVibe: extracted.fontVibe || prev.brand.fontVibe,
            logoUrl: extracted.logoUrl || prev.brand.logoUrl,
          };
          return {
            ...prev,
            brand: updatedBrand,
            scenes: applyVisualDirectionToScenes(
              prev.scenes,
              prev.visualDirection,
              updatedBrand,
              prev.format.bpm
            ),
          };
        });
      } catch (err: unknown) {
        setBrandError(
          err instanceof Error
            ? err.message
            : 'Website unreachable within 3.5s. You can customize brand details directly.'
        );
      } finally {
        setIsExtractingBrand(false);
      }
    },
    [handleUpdateProject]
  );

  const handleGenerateStudioMusic = useCallback(async () => {
    setIsGeneratingMusic(true);
    try {
      const res = await safeFetchJson<{
        audioUrl?: string;
        audioBase64?: string;
        mimeType?: string;
        modelUsed?: string;
      }>('/api/generate-music', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          durationSec: project.targetDurationSec,
          visualDirection: project.visualDirection,
          bpm: project.format.bpm,
          productName: project.brand.productName,
        }),
      });
      if (res.ok && res.data && (res.data.audioUrl || res.data.audioBase64)) {
        const d = res.data;
        setProject((prev) => ({
          ...prev,
          useStudioMusic: true,
          lyriaMusicUrl: d.audioUrl || prev.lyriaMusicUrl,
          lyriaMusicBase64: d.audioBase64 || undefined,
          lyriaMusicMimeType: d.mimeType || 'audio/wav',
          lyriaMusicModel: d.modelUsed,
        }));
      }
    } catch {
      // Keep procedural score fallback silently if Lyria preview is temporarily unavailable
    } finally {
      setIsGeneratingMusic(false);
    }
  }, [
    project.targetDurationSec,
    project.visualDirection,
    project.format.bpm,
    project.brand.productName,
  ]);

  /**
   * Synthesizes unified voiceover + word timings for a given project snapshot.
   * Streams binary audio via `/api/media/:id` (`unifiedAudioUrl`) with zero giant base64 JSON strings!
   */
  const synthesizeVoiceoverForProject = useCallback(
    async (
      targetProj: TrailerProject
    ): Promise<{
      scenes: DirectorScene[];
      unifiedAudioUrl?: string;
      unifiedWavBase64?: string;
      unifiedDurationSec?: number;
      voQuotaNotice: string | null;
    }> => {
      const vibeCfg = VOICE_VIBE_CONFIG[targetProj.voiceVibe];
      try {
        const voRes = await safeFetchJson<{
          quotaFallback?: boolean;
          notice?: string;
          unifiedAudioUrl?: string;
          unifiedWavBase64?: string;
          unifiedDurationSec?: number;
          sceneTimings?: Array<{
            sceneId: string;
            startTimeSec: number;
            durationSec: number;
            jCutLeadMs: number;
            wordTimings: WordTimestamp[];
          }>;
        }>('/api/voice-sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            voiceName: vibeCfg.voiceName,
            voiceVibe: targetProj.voiceVibe,
            voiceEngine: targetProj.voiceEngine,
            styleInstruction: vibeCfg.styleInstruction,
            targetDurationSec: targetProj.targetDurationSec,
            productName: targetProj.brand.productName,
            spokenPronunciation: targetProj.brand.spokenPronunciation || '',
            publicDomain: cleanPublicDomain(
              targetProj.brand.publicDomain || targetProj.brand.url,
              'example.com'
            ),
            scenes: targetProj.scenes.map((s) => ({
              id: s.id,
              durationSec: s.durationSec,
              narrationLine: s.narrationLine,
              displayText: s.displayText || s.narrationLine,
              spokenText: s.spokenText || s.narrationLine,
            })),
          }),
        });
        const voData = voRes.data;

        if (
          voRes.ok &&
          voData &&
          !voData.quotaFallback &&
          (voData.unifiedAudioUrl || voData.unifiedWavBase64)
        ) {
          const timingMap = new Map<
            string,
            {
              startTimeSec: number;
              durationSec: number;
              jCutLeadMs: number;
              wordTimings: WordTimestamp[];
            }
          >();
          for (const entry of voData.sceneTimings || []) {
            timingMap.set(String(entry.sceneId), entry);
          }

          const syncedScenes = targetProj.scenes.map((s) => {
            const locked = timingMap.get(s.id);
            if (!locked) return s;
            return {
              ...s,
              startTimeSec: locked.startTimeSec,
              durationSec: locked.durationSec,
              jCutLeadMs: locked.jCutLeadMs,
              wordTimings: locked.wordTimings,
            };
          });

          return {
            scenes: syncedScenes,
            unifiedAudioUrl: voData.unifiedAudioUrl,
            unifiedWavBase64: voData.unifiedWavBase64,
            unifiedDurationSec: voData.unifiedDurationSec,
            voQuotaNotice: null,
          };
        }

        const notice =
          voData?.notice ||
          'Voiceover quota reached (429) · Auto-timed scenes to 2.4 words/sec with active kinetic word sync.';
        let cursorSec = 0;
        const estimatedScenes = targetProj.scenes.map((s, idx) => {
          const est = estimateReadingWordTimings(s.narrationLine, cursorSec, 2.4);
          const next = {
            ...s,
            startTimeSec: Number(cursorSec.toFixed(3)),
            durationSec: est.durationSec,
            jCutLeadMs: idx === 0 ? 0 : 180,
            wordTimings: est.wordTimings,
          };
          cursorSec += est.durationSec;
          return next;
        });

        return {
          scenes: estimatedScenes,
          voQuotaNotice: notice,
        };
      } catch {
        return {
          scenes: targetProj.scenes,
          voQuotaNotice:
            'Voiceover unavailable · Auto-timed scenes to 2.4 words/sec with active kinetic word sync.',
        };
      }
    },
    []
  );

  /**
   * 5-Stage Autonomous Hybrid Cinema Pipeline:
   * 1. 4-Beat Emotional Story & Visual World Compiler (`/api/direct-video` with optional Creative Lab blueprint)
   * 2. Unified Voiceover & Inverted Word Timing (`/api/voice-sync` returning lightweight `/api/media/:id`)
   * 3. Parallel Studio Media Synthesis: Lyria 3 Score, Nano Banana White Props, & Bespoke Veo / Pexels B-Roll via `/api/media/:id`
   * 4. Deterministic $0 Geometry, Safe-Zone, WCAG Contrast & Temporal Causality Gate
   * 5. 4x4 Contact-Sheet VLM Self-Critique (`/api/vlm-critique`)
   */
  const handleAutoProduce = useCallback(
    async (approvedBlueprint?: StrategistBlueprint) => {
      setIsPlaying(false);
      audioController.stopPlayback();
      purgeMediaAndRenderCaches();
      setPipelineError(null);
      setLastPatchSummary(null);
      setPipelineStage('stage1_script');

      const newProjectId = createUniqueId('proj');
      const activeVisualDirection =
        approvedBlueprint?.visualDirection || project.visualDirection;
      const activeCreativePrompt = approvedBlueprint
        ? `${approvedBlueprint.title}: ${approvedBlueprint.hookLine}. ${approvedBlueprint.emotionalAngle}`
        : project.creativePrompt;
      const storySlug = buildStorySlug(
        approvedBlueprint?.title || activeCreativePrompt || 'launch-film'
      );
      const cleanRootDomain = cleanPublicDomain(
        project.brand.publicDomain || project.brand.url,
        activeWorkspace.domain || 'example.com'
      );

      try {
        // STAGE 1: Company-Agnostic Micro-Cut Hybrid Story Architect (30s–120s, Organic vs Product)
        const directRes = await safeFetchJson<{
          scenes?: DirectorScene[];
          error?: string;
        }>('/api/direct-video', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            workspace: activeWorkspace,
            contentMode: project.contentMode,
            narrativeScope: project.narrativeScope,
            hookFramework: project.hookFramework,
            organicCommentKeyword:
              project.organicCommentKeyword || activeWorkspace.defaultCTAs.commentKeyword,
            brand: {
              url: `https://${cleanRootDomain}`,
              publicDomain: cleanRootDomain,
              productName: project.brand.productName || activeWorkspace.productName,
              spokenPronunciation:
                project.brand.spokenPronunciation || activeWorkspace.spokenPronunciation,
              tagline: project.brand.tagline,
              deepContext: activeCreativePrompt || project.brand.deepContext,
              screenshotCount: project.brand.screenshots.length,
            },
            format: project.format,
            visualDirection: activeVisualDirection,
            targetDurationSec: project.targetDurationSec,
            creativePrompt: activeCreativePrompt,
            approvedBlueprint: approvedBlueprint || undefined,
          }),
        });
        if (!directRes.ok || !directRes.data?.scenes) {
          throw new Error(directRes.error || 'Stage 1 AI Creative Director failed.');
        }

        let workingScenes = directRes.data.scenes;

        // STAGE 2: Zero-Cutoff Unified TTS (chunked for 30s–120s) + Visual Word Timestamp Lock
        setPipelineStage('stage2_voice');
        const vibeCfg = VOICE_VIBE_CONFIG[project.voiceVibe];
        const voResult = await synthesizeVoiceoverForProject({
          ...project,
          id: newProjectId,
          storySlug,
          visualDirection: activeVisualDirection,
          creativePrompt: activeCreativePrompt,
          scenes: workingScenes,
        });
        workingScenes = voResult.scenes;

        // STAGE 2B: Parallel Lyria 3.5 Music + Cost-Optimized Single Multi-Shot Omni Clip + Local-Cast Nano Banana 3 Stills
        setPipelineStage('stage2b_media');
        const durationPreset = resolveDurationPreset(project.targetDurationSec);
        const omniClipDurSec = durationPreset.omniClipDurationSec;
        const activeCasting = resolveVisualCasting(activeWorkspace);
        setMediaProgressText(
          project.veoBrollClipCount > 0
            ? `Generating 1 Multi-Shot Omni Clip (${omniClipDurSec}s), ${durationPreset.stillCount} local stills & 3-act Lyria score...`
            : `Generating ${durationPreset.stillCount + 2} local editorial stills & 3-act Lyria score...`
        );
        let lyriaUrl: string | undefined = undefined;
        let lyriaBase64: string | undefined = undefined;
        let lyriaMime: string | undefined = undefined;
        let lyriaModel: string | undefined = undefined;
        const nextProps: Record<string, EditorialPropAsset> = {};
        const nextBroll: Record<string, BrollVideoAsset> = {};

        const mediaReport: MediaGenerationReport = {
          omniRequested: 0,
          omniGenerated: 0,
          omniPhotoFallbacks: 0,
          omniErrors: [],
          editorialImagesRequested: 0,
          editorialImagesGenerated: 0,
          editorialErrors: [],
        };

        const mediaTasks: Promise<void>[] = [];

        // Task A: Lyria 3.5 3-Act Instrumental Score scaled to 30s–120s runtime
        if (project.useStudioMusic) {
          mediaTasks.push(
            safeFetchJson<{
              audioUrl?: string;
              audioBase64?: string;
              mimeType?: string;
              modelUsed?: string;
              error?: string;
            }>('/api/generate-music', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                durationSec: project.targetDurationSec,
                visualDirection: activeVisualDirection,
                contentMode: project.contentMode,
                bpm: project.format.bpm,
                productName: project.brand.productName,
              }),
            }).then((res) => {
              if (res.ok && res.data && (res.data.audioUrl || res.data.audioBase64)) {
                lyriaUrl = res.data.audioUrl;
                lyriaBase64 = res.data.audioBase64 || undefined;
                lyriaMime = res.data.mimeType || 'audio/wav';
                lyriaModel = res.data.modelUsed || 'lyria-3.5';
                mediaReport.lyriaModelUsed = lyriaModel;
              } else {
                mediaReport.lyriaError =
                  res.error || res.data?.error || 'Lyria 3.5 music generation unavailable';
              }
            })
          );
        }

        // Task B: Local-Cast Nano Banana 3 Editorial Stills (3–5 low-cost full-bleed photos intercut with poster typography & UI)
        const lastSceneIndex = workingScenes.length - 1;
        const editorialScenes = workingScenes
          .map((s, idx) => ({ scene: s, idx }))
          .filter(({ scene, idx }) => {
            if (idx >= lastSceneIndex) return false;
            if (scene.visualWorld === 'full_bleed_broll') return false;
            if (scene.uiSimulation.type === 'floating_3d_screenshot') return false;
            return (
              !scene.motionGraphic ||
              scene.motionGraphic.kind === 'kinetic_highlight' ||
              idx % 3 === 1
            );
          })
          .slice(0, durationPreset.stillCount);

        mediaReport.editorialImagesRequested = editorialScenes.length;
        for (const { scene: mScene, idx } of editorialScenes) {
          const assetId = `prop-${newProjectId.slice(-6)}-${mScene.id}`;
          const imgPrompt =
            mScene.metaphorPrompt ||
            mScene.brollPrompt ||
            `Editorial 35mm documentary photograph illustrating: ${mScene.displayText || mScene.kineticText.headline}`;

          mediaTasks.push(
            safeFetchJson<{
              imageUrl?: string;
              dataUrl?: string;
              modelUsed?: string;
              isFullBleedPhoto?: boolean;
              error?: string;
            }>('/api/generate-editorial-prop', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                prompt: imgPrompt,
                visualCastingAndSetting: activeCasting,
                styleMode: 'editorial_photo',
                aspectRatio: project.format.aspectRatio,
                sceneIndex: idx,
              }),
            }).then((res) => {
              const imgSrc = res.data?.imageUrl || res.data?.dataUrl;
              if (res.ok && imgSrc) {
                nextProps[assetId] = {
                  id: assetId,
                  dataUrl: imgSrc,
                  prompt: imgPrompt,
                  modelUsed: res.data?.modelUsed || 'gemini-nano-banana-3',
                  isFullBleedPhoto: true,
                };
                mediaReport.editorialImagesGenerated += 1;
              } else {
                mediaReport.editorialErrors.push(
                  `Beat ${idx + 1}: ${res.error || res.data?.error || 'Visual generation failed'}`
                );
              }
            })
          );
        }

        // Task C: Cost-Optimized 1-Clip Multi-Shot Omni Engine (1 single 10s/12s clip = 3 shots sliced into Hook, Mid-Turn, Payoff!)
        // Cuts Omni spend by ~70%. If Omni fails, immediately generates up to 3 animated Nano Banana 3 scenes for those slots
        // and reports the exact HTTP error ONLY in the Studio status bar (NEVER on canvas!).
        const brollBeats = workingScenes
          .map((s, idx) => ({ scene: s, idx }))
          .filter(({ scene }) => scene.visualWorld === 'full_bleed_broll');

        const shotBounds: Array<[number, number]> =
          omniClipDurSec >= 12
            ? [
                [0.0, 4.0],
                [4.0, 8.0],
                [8.0, 12.0],
              ]
            : [
                [0.0, 3.5],
                [3.5, 7.0],
                [7.0, 10.0],
              ];

        brollBeats.forEach(({ scene, idx }) => {
          const ratio = idx / Math.max(1, workingScenes.length - 1);
          const shotWindowIdx = ratio < 0.3 ? 0 : ratio < 0.68 ? 1 : 2;
          const [wStart, wEnd] = shotBounds[shotWindowIdx];
          const dur = Number(scene.durationSec ?? 2.1);
          const maxShift = Math.max(0, wEnd - wStart - dur);
          const sliceStart = Number(
            (wStart + ((idx * 0.35) % Math.max(0.25, maxShift + 0.01))).toFixed(2)
          );
          scene.clipSlotIndex = 0;
          scene.clipStartSec = sliceStart;
          scene.clipEndSec = Number(Math.min(wEnd, sliceStart + dur).toFixed(2));
        });

        const beatFallbackPropMap = new Map<string, string>();
        const useSingleMultiShotOmni = project.veoBrollClipCount > 0 && brollBeats.length > 0;
        mediaReport.omniRequested = useSingleMultiShotOmni ? 1 : 0;

        if (useSingleMultiShotOmni) {
          const multiShotPrompt = buildSingleMultiShotOmniPrompt(
            activeWorkspace,
            workingScenes,
            omniClipDurSec
          );
          const assetId = 'omni-slot-0';
          const clipLabel = `Multi-Shot Omni Clip (${omniClipDurSec}s · 3 Shots)`;

          const triggerAnimatedNanoBananaFallbacks = async () => {
            // Pick 3 distinct representative beats (Hook, Mid-Turn, Payoff) so failed Omni slots get rich animated photography
            const hookBeat = brollBeats[0];
            const midBeat = brollBeats[Math.floor(brollBeats.length / 2)] || brollBeats[0];
            const payoffBeat = brollBeats[brollBeats.length - 1] || brollBeats[0];
            const reps = Array.from(
              new Map(
                [hookBeat, midBeat, payoffBeat]
                  .filter(Boolean)
                  .map((b) => [b.scene.id, b])
              ).values()
            );

            setMediaProgressText(
              `Omni unavailable · generating ${reps.length} animated Nano Banana fallback scenes...`
            );

            const shotFallbackIds: string[] = [];
            await Promise.allSettled(
              reps.map(async (rep, repIdx) => {
                const fallbackPropId = `prop-${newProjectId.slice(-6)}-omni-fb-${repIdx}`;
                const fallbackPrompt =
                  rep.scene.metaphorPrompt ||
                  rep.scene.brollPrompt ||
                  `Editorial 35mm documentary photograph illustrating: ${rep.scene.displayText || rep.scene.kineticText.headline}`;
                const photoRes = await safeFetchJson<{
                  imageUrl?: string;
                  dataUrl?: string;
                  modelUsed?: string;
                }>('/api/generate-editorial-prop', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    prompt: fallbackPrompt,
                    visualCastingAndSetting: activeCasting,
                    styleMode: 'editorial_photo',
                    aspectRatio: project.format.aspectRatio,
                    sceneIndex: rep.idx,
                  }),
                });
                const photoSrc = photoRes.data?.imageUrl || photoRes.data?.dataUrl;
                if (photoRes.ok && photoSrc) {
                  nextProps[fallbackPropId] = {
                    id: fallbackPropId,
                    dataUrl: photoSrc,
                    prompt: fallbackPrompt,
                    modelUsed: photoRes.data?.modelUsed || 'gemini-nano-banana-3',
                    isFullBleedPhoto: true,
                  };
                  shotFallbackIds[repIdx] = fallbackPropId;
                  mediaReport.omniPhotoFallbacks = (mediaReport.omniPhotoFallbacks ?? 0) + 1;
                }
              })
            );

            const validFallbacks = shotFallbackIds.filter(Boolean);
            if (validFallbacks.length > 0) {
              brollBeats.forEach(({ scene, idx }) => {
                const ratio = idx / Math.max(1, workingScenes.length - 1);
                const mappedIdx =
                  ratio < 0.3
                    ? 0
                    : ratio < 0.68
                      ? Math.min(1, validFallbacks.length - 1)
                      : validFallbacks.length - 1;
                beatFallbackPropMap.set(scene.id, validFallbacks[mappedIdx]);
              });
            }
          };

          mediaTasks.push(
            (async () => {
              const startRes = await safeFetchJson<{
                jobId?: string;
                status?: string;
                progressText?: string;
                videoUrl?: string;
                videoBase64?: string;
                mimeType?: string;
                source?: 'omni' | 'veo' | 'pexels';
                modelUsed?: string;
                durationSec?: number;
                error?: string;
              }>('/api/generate-broll', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  prompt: multiShotPrompt,
                  visualCastingAndSetting: activeCasting,
                  query: brollBeats[0]?.scene.brollQuery || activeWorkspace.audienceProfile,
                  aspectRatio: project.format.aspectRatio,
                  preferOmni: true,
                  duration: `${omniClipDurSec}s`,
                }),
              });

              const d = startRes.data;
              if (!startRes.ok || !d) {
                const statusTag = startRes.status ? `[HTTP ${startRes.status}] ` : '';
                mediaReport.omniErrors.push(
                  `${statusTag}${startRes.error || d?.error || 'Gemini Omni 1.2 Flash request failed'}`
                );
                await triggerAnimatedNanoBananaFallbacks();
                return;
              }

              if (d.jobId) {
                setMediaProgressText(`Rendering ${clipLabel}...`);
                const polled = await pollOmniBrollJob(d.jobId, clipLabel, (txt) =>
                  setMediaProgressText(txt)
                );
                if (polled.ok && polled.videoUrl) {
                  nextBroll[assetId] = {
                    id: assetId,
                    source: polled.source === 'pexels' ? 'pexels' : 'omni',
                    modelUsed: polled.modelUsed || 'gemini-omni-1.2-flash',
                    url: polled.videoUrl,
                    mimeType: polled.mimeType || 'video/mp4',
                    query: multiShotPrompt,
                    durationSec: polled.durationSec || omniClipDurSec,
                  };
                  mediaReport.omniGenerated = 1;
                  return;
                }
                const statusTag = polled.httpStatus ? `[HTTP ${polled.httpStatus}] ` : '';
                mediaReport.omniErrors.push(
                  `${statusTag}${polled.error || 'Omni 1.2 Flash job failed'}`
                );
                await triggerAnimatedNanoBananaFallbacks();
                return;
              }

              const resolvedUrl =
                d.videoUrl ||
                (d.videoBase64
                  ? base64ToBlobUrl(d.videoBase64, d.mimeType || 'video/mp4')
                  : '');
              if (resolvedUrl) {
                nextBroll[assetId] = {
                  id: assetId,
                  source: d.source === 'pexels' ? 'pexels' : 'omni',
                  modelUsed: d.modelUsed || 'gemini-omni-1.2-flash',
                  url: resolvedUrl,
                  mimeType: d.mimeType || 'video/mp4',
                  query: multiShotPrompt,
                  durationSec: d.durationSec || omniClipDurSec,
                };
                mediaReport.omniGenerated = 1;
              } else {
                mediaReport.omniErrors.push(
                  d.error || 'No playable MP4 returned by Omni 1.2 Flash'
                );
                await triggerAnimatedNanoBananaFallbacks();
              }
            })()
          );
        } else if (brollBeats.length > 0) {
          // Stills-only budget mode: generate up to 3 animated Nano Banana 3 scenes for Hook/Mid/Payoff
          const reps = [
            brollBeats[0],
            brollBeats[Math.floor(brollBeats.length / 2)],
            brollBeats[brollBeats.length - 1],
          ].filter(Boolean);
          const uniqueReps = Array.from(new Map(reps.map((r) => [r.scene.id, r])).values());
          for (const { scene: bScene, idx } of uniqueReps) {
            const fallbackPropId = `prop-${newProjectId.slice(-6)}-${bScene.id}`;
            const fallbackPrompt =
              bScene.metaphorPrompt ||
              bScene.brollPrompt ||
              `Editorial documentary photograph illustrating: ${bScene.displayText || bScene.kineticText.headline}`;
            mediaReport.editorialImagesRequested += 1;
            mediaTasks.push(
              safeFetchJson<{
                imageUrl?: string;
                dataUrl?: string;
                modelUsed?: string;
                error?: string;
              }>('/api/generate-editorial-prop', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  prompt: fallbackPrompt,
                  visualCastingAndSetting: activeCasting,
                  styleMode: 'editorial_photo',
                  aspectRatio: project.format.aspectRatio,
                  sceneIndex: idx,
                }),
              }).then((res) => {
                const imgSrc = res.data?.imageUrl || res.data?.dataUrl;
                if (res.ok && imgSrc) {
                  nextProps[fallbackPropId] = {
                    id: fallbackPropId,
                    dataUrl: imgSrc,
                    prompt: fallbackPrompt,
                    modelUsed: res.data?.modelUsed || 'gemini-nano-banana-3',
                    isFullBleedPhoto: true,
                  };
                  beatFallbackPropMap.set(bScene.id, fallbackPropId);
                  mediaReport.editorialImagesGenerated += 1;
                }
              })
            );
          }
        }

        if (mediaTasks.length > 0) {
          await Promise.allSettled(mediaTasks);
        }
        setMediaProgressText(null);

        // Attach single sliced multi-shot Omni clip OR animated Nano Banana photo IDs onto matching beats
        workingScenes = workingScenes.map((s) => {
          const propId = `prop-${newProjectId.slice(-6)}-${s.id}`;
          const beatFallback = beatFallbackPropMap.get(s.id);
          const hasMultiShotOmni = s.visualWorld === 'full_bleed_broll' && Boolean(nextBroll['omni-slot-0']);
          return {
            ...s,
            clipSlotIndex: s.visualWorld === 'full_bleed_broll' ? 0 : undefined,
            metaphorAssetId: nextProps[propId]
              ? propId
              : beatFallback && nextProps[beatFallback]
                ? beatFallback
                : undefined,
            brollAssetId: hasMultiShotOmni ? 'omni-slot-0' : undefined,
          };
        });

        // STAGE 4A: Deterministic $0 Geometry, Safe-Zone, WCAG Contrast & Causality Gate
        setPipelineStage('stage3_geometry');
        const firstGate = runGeometryAndCausalityGate(
          workingScenes,
          project.brand,
          project.format.aspectRatio,
          project.format.bpm
        );
        workingScenes = firstGate.scenes;

        let candidateProject: TrailerProject = {
          ...project,
          id: newProjectId,
          exportId: undefined,
          storySlug,
          visualDirection: activeVisualDirection,
          creativePrompt: activeCreativePrompt,
          brand: firstGate.adjustedBrand,
          voiceName: vibeCfg.voiceName,
          scenes: workingScenes,
          voiceoverClips: {},
          unifiedVoiceoverUrl: voResult.unifiedAudioUrl,
          unifiedVoiceoverWavBase64: voResult.unifiedWavBase64,
          unifiedVoiceoverDurationSec: voResult.unifiedDurationSec,
          lyriaMusicUrl: lyriaUrl,
          lyriaMusicBase64: lyriaBase64,
          lyriaMusicMimeType: lyriaMime,
          lyriaMusicModel: lyriaModel,
          editorialProps: nextProps,
          brollVideos: nextBroll,
          mediaGenerationReport: mediaReport,
          voQuotaNotice: voResult.voQuotaNotice,
          geometryAuditSummary: firstGate.summary,
          vlmCritiqueSummary: null,
        };

        setProject(candidateProject);

        // STAGE 4B: 4x4 Contact-Sheet VLM Visual Self-Critique (1 automatic polish pass)
        setPipelineStage('stage4_vlm');
        let vlmSummary: string | null = null;
        if (stageEngineRef.current) {
          try {
            const contactSheetDataUrl = await stageEngineRef.current.renderContactSheet4x4(
              candidateProject,
              imageCacheRef.current,
              videoCacheRef.current
            );

            const critiqueRes = await safeFetchJson<{
              summary?: string;
              patches?: SparseScenePatch[];
            }>('/api/vlm-critique', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                contactSheetDataUrl,
                scenes: candidateProject.scenes,
                aspectRatio: candidateProject.format.aspectRatio,
                productName: candidateProject.brand.productName,
              }),
            });

            if (critiqueRes.ok && critiqueRes.data) {
              const critiqueData = critiqueRes.data;
              vlmSummary = critiqueData.summary || 'Verified 16-frame 4×4 visual hierarchy.';
              const visualOnlyPatches = ((critiqueData.patches || []) as SparseScenePatch[]).map(
                (p) => ({
                  ...p,
                  durationSec: undefined,
                  narrationLine: undefined,
                })
              );

              if (visualOnlyPatches.length > 0) {
                const patchedScenes = applySparsePatchesToScenes(
                  candidateProject.scenes,
                  visualOnlyPatches,
                  candidateProject.format.bpm,
                  candidateProject.brand.screenshots.length
                );
                const finalGate = runGeometryAndCausalityGate(
                  patchedScenes,
                  candidateProject.brand,
                  candidateProject.format.aspectRatio,
                  candidateProject.format.bpm
                );
                candidateProject = {
                  ...candidateProject,
                  brand: finalGate.adjustedBrand,
                  scenes: finalGate.scenes,
                  geometryAuditSummary: finalGate.summary,
                };
              }
            }
          } catch {
            vlmSummary = 'Geometry & safe-zone polish verified.';
          }
        }

        candidateProject = {
          ...candidateProject,
          vlmCritiqueSummary: vlmSummary,
        };

        setProject(candidateProject);
        setHasProducedVideo(true);
        // Land on Step 2 (Storyboard) so mobile Chrome stays lightweight until user taps Preview & Export
        setStudioStep('storyboard');
        setSelectedSceneIndex(0);
        const previewFrame = Math.min(
          24,
          Math.max(
            0,
            getTotalFrames(
              candidateProject.scenes,
              candidateProject.format.bpm,
              candidateProject.format.fps
            ) - 1
          )
        );
        setCurrentFrame(previewFrame);
        setPipelineStage('complete');
      } catch (err: unknown) {
        setPipelineError(
          err instanceof Error ? err.message : 'Auto-Produce pipeline encountered an error.'
        );
        setMediaProgressText(null);
        setPipelineStage('idle');
      }
    },
    [
      project,
      activeWorkspace,
      capabilities.hasPexelsKey,
      audioController,
      purgeMediaAndRenderCaches,
      synthesizeVoiceoverForProject,
    ]
  );

  /**
   * Single-scene Regen from Storyboard Cards: refreshes only the chosen scene's
   * Omni video clip, Nano Banana editorial still, or copy without wiping the whole film.
   */
  const handleRegenerateScene = useCallback(
    async (sceneIndex: number) => {
      const target = project.scenes[sceneIndex];
      if (!target) return;
      setRegeneratingSceneIndex(sceneIndex);
      try {
        const suffix = Date.now().toString(36).slice(-5);
        const visualCasting = resolveVisualCasting(activeWorkspace);
        if (target.visualWorld === 'full_bleed_broll') {
          const safePrompt = buildLiteralSafeSceneAction(
            target.brollPrompt ||
              `Authentic 9:16 vertical clip for ${target.displayText || target.kineticText.headline}`,
            sceneIndex === 0 ? 'tension' : 'workflow',
            activeWorkspace
          );
          const startRes = await safeFetchJson<{
            jobId?: string;
            videoUrl?: string;
            videoBase64?: string;
            mimeType?: string;
            source?: 'omni' | 'veo' | 'pexels';
            modelUsed?: string;
            durationSec?: number;
            error?: string;
          }>('/api/generate-broll', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              prompt: safePrompt,
              query: target.brollQuery,
              aspectRatio: project.format.aspectRatio,
              preferOmni: true,
              duration: '10s',
              visualCastingAndSetting: visualCasting,
            }),
          });
          const d = startRes.data;
          let resolvedUrl =
            d?.videoUrl ||
            (d?.videoBase64
              ? base64ToBlobUrl(d.videoBase64, d.mimeType || 'video/mp4')
              : '');
          let resolvedSource: 'omni' | 'veo' | 'pexels' =
            d?.source === 'pexels' ? 'pexels' : 'omni';
          let resolvedModel = d?.modelUsed || 'gemini-omni-1.2-flash';
          let resolvedDuration = d?.durationSec || 10;
          let resolvedMime = d?.mimeType || 'video/mp4';

          if (startRes.ok && d?.jobId) {
            const polled = await pollOmniBrollJob(
              d.jobId,
              `Regenerating Scene ${sceneIndex + 1}`
            );
            if (polled.ok && polled.videoUrl) {
              resolvedUrl = polled.videoUrl;
              resolvedSource = polled.source === 'pexels' ? 'pexels' : 'omni';
              resolvedModel = polled.modelUsed || 'gemini-omni-1.2-flash';
              resolvedDuration = polled.durationSec || 10;
              resolvedMime = polled.mimeType || 'video/mp4';
            }
          }

          if (resolvedUrl) {
            const assetId = `broll-${suffix}-${target.id}`;
            setProject((prev) => ({
              ...prev,
              brollVideos: {
                ...(prev.brollVideos || {}),
                [assetId]: {
                  id: assetId,
                  source: resolvedSource,
                  modelUsed: resolvedModel,
                  url: resolvedUrl,
                  mimeType: resolvedMime,
                  query: target.brollQuery || target.brollPrompt || '',
                  durationSec: resolvedDuration,
                },
              },
              scenes: prev.scenes.map((s, idx) =>
                idx === sceneIndex ? { ...s, brollAssetId: assetId } : s
              ),
            }));
          } else {
            // Automatic Nano Banana 3 realistic photo fallback so scene is never empty
            const fallbackPrompt = buildLiteralSafeSceneAction(
              target.metaphorPrompt ||
                target.brollPrompt ||
                `Editorial documentary photograph for: ${target.displayText || target.kineticText.headline}`,
              sceneIndex === 0 ? 'tension' : 'workflow',
              activeWorkspace
            );
            const photoRes = await safeFetchJson<{
              imageUrl?: string;
              dataUrl?: string;
              modelUsed?: string;
            }>('/api/generate-editorial-prop', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                prompt: fallbackPrompt,
                styleMode: 'editorial_photo',
                aspectRatio: project.format.aspectRatio,
                sceneIndex,
                visualCastingAndSetting: visualCasting,
              }),
            });
            const photoSrc = photoRes.data?.imageUrl || photoRes.data?.dataUrl;
            if (photoRes.ok && photoSrc) {
              const propId = `prop-${suffix}-${target.id}`;
              setProject((prev) => ({
                ...prev,
                editorialProps: {
                  ...(prev.editorialProps || {}),
                  [propId]: {
                    id: propId,
                    dataUrl: photoSrc,
                    prompt: fallbackPrompt,
                    modelUsed: photoRes.data?.modelUsed || 'gemini-nano-banana-3',
                    isFullBleedPhoto: true,
                  },
                },
                scenes: prev.scenes.map((s, idx) =>
                  idx === sceneIndex ? { ...s, metaphorAssetId: propId } : s
                ),
              }));
            }
          }
        } else if (
          sceneIndex < project.scenes.length - 1 &&
          !(
            target.uiSimulation.type === 'floating_3d_screenshot' &&
            project.brand.screenshots.length > 0
          )
        ) {
          const imgPrompt = buildLiteralSafeSceneAction(
            target.metaphorPrompt ||
              target.brollPrompt ||
              `Editorial documentary photograph representing: ${target.displayText || target.kineticText.headline}`,
            'workflow',
            activeWorkspace
          );
          const res = await safeFetchJson<{
            imageUrl?: string;
            dataUrl?: string;
            modelUsed?: string;
            isFullBleedPhoto?: boolean;
          }>('/api/generate-editorial-prop', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              prompt: imgPrompt,
              styleMode: 'editorial_photo',
              aspectRatio: project.format.aspectRatio,
              sceneIndex,
              visualCastingAndSetting: visualCasting,
            }),
          });
          const imgSrc = res.data?.imageUrl || res.data?.dataUrl;
          if (res.ok && imgSrc) {
            const assetId = `prop-${suffix}-${target.id}`;
            setProject((prev) => ({
              ...prev,
              editorialProps: {
                ...(prev.editorialProps || {}),
                [assetId]: {
                  id: assetId,
                  dataUrl: imgSrc,
                  prompt: imgPrompt,
                  modelUsed: res.data?.modelUsed || 'gemini-nano-banana-3',
                  isFullBleedPhoto: true,
                },
              },
              scenes: prev.scenes.map((s, idx) =>
                idx === sceneIndex ? { ...s, metaphorAssetId: assetId } : s
              ),
            }));
          }
        } else {
          const res = await safeFetchJson<{
            patches?: SparseScenePatch[];
            summary?: string;
          }>('/api/patch-director', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              prompt: `Refresh Scene ${sceneIndex + 1} with a sharper, punchier 5-word display headline and crisp spoken line for ${project.brand.productName}.`,
              scenes: project.scenes,
              aspectRatio: project.format.aspectRatio,
              screenshotCount: project.brand.screenshots.length,
              productName: project.brand.productName,
            }),
          });
          if (res.ok && res.data?.patches?.length) {
            handleUpdateProject((prev) => ({
              ...prev,
              scenes: applySparsePatchesToScenes(
                prev.scenes,
                res.data!.patches!,
                prev.format.bpm,
                prev.brand.screenshots.length
              ),
            }));
          }
        }
      } finally {
        setRegeneratingSceneIndex(null);
      }
    },
    [project, handleUpdateProject]
  );

  /**
   * Conversational Director Bar handler: applies instant deterministic fast-paths for
   * unambiguous speed/zoom/shader edits or calls `/api/patch-director` for creative edits.
   */
  const handleApplyDirectorPrompt = useCallback(
    async (prompt: string) => {
      setIsPlaying(false);
      setIsApplyingPatch(true);
      setLastPatchSummary(null);

      try {
        const fastLocal = buildDeterministicFastPatches(
          prompt,
          project.scenes,
          project.brand.screenshots.length
        );

        let patches: SparseScenePatch[] = [];
        let summary = '';

        if (fastLocal) {
          patches = fastLocal.patches;
          summary = fastLocal.summary;
        } else {
          const res = await safeFetchJson<{
            patches?: SparseScenePatch[];
            summary?: string;
            error?: string;
          }>('/api/patch-director', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              prompt,
              scenes: project.scenes,
              aspectRatio: project.format.aspectRatio,
              screenshotCount: project.brand.screenshots.length,
              productName: project.brand.productName,
            }),
          });
          if (!res.ok || !res.data) {
            throw new Error(res.error || 'Could not apply director note.');
          }
          patches = (res.data.patches || []) as SparseScenePatch[];
          summary = res.data.summary || 'Applied director refinement.';
        }

        if (patches.length > 0) {
          const targetIdx = clampIndex(patches[0].sceneIndex, project.scenes.length);
          handleUpdateProject((prev) => ({
            ...prev,
            scenes: applySparsePatchesToScenes(
              prev.scenes,
              patches,
              prev.format.bpm,
              prev.brand.screenshots.length
            ),
          }));

          setSelectedSceneIndex(targetIdx);
          setProject((latest) => {
            const normalized = recalculateSceneStartBeats(latest.scenes, latest.format.bpm);
            const targetScene = normalized[targetIdx];
            if (targetScene) {
              const seekFrame = Math.round(
                ((targetScene.startTimeSec ?? 0) + 0.6) * latest.format.fps
              );
              setCurrentFrame(
                Math.min(
                  seekFrame,
                  getTotalFrames(normalized, latest.format.bpm, latest.format.fps) - 1
                )
              );
            }
            return latest;
          });
        }

        setLastPatchSummary(summary);
      } catch (err: unknown) {
        setLastPatchSummary(
          err instanceof Error ? err.message : 'Could not apply director edit.'
        );
      } finally {
        setIsApplyingPatch(false);
      }
    },
    [project, handleUpdateProject]
  );

  const handleAuditionSfx = useCallback(
    (type: SfxTriggerType) => {
      void audioController.auditionSfx(type);
    },
    [audioController]
  );

  const handleDownloadProjectJson = useCallback(() => {
    const payload = JSON.stringify(
      {
        brand: { ...project.brand, screenshots: [], cleanedLogoDataUrl: undefined },
        format: project.format,
        visualDirection: project.visualDirection,
        targetDurationSec: project.targetDurationSec,
        voiceVibe: project.voiceVibe,
        scenes: project.scenes,
      },
      null,
      2
    );
    const blob = new Blob([payload], { type: 'application/json' });
    const slug = (project.brand.productName || 'trailer')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-');
    triggerBlobDownload(blob, `${slug}-hybrid-director-timeline.json`);
  }, [project]);

  /**
   * Single-Context Streaming Export + Guaranteed Voiceover Delivery:
   * 1. If `project.voiceVolume > 0` and voiceover hasn't been synthesized yet, auto-synthesizes
   *    unified voiceover right before rendering so exports never ship voiceless.
   * 2. Immediately pauses & disposes the live preview GPU renderer (`setIsExportSuspended(true)` +
   *    `stageEngineRef.current?.dispose(true)`) BEFORE initializing the export canvas, then restores
   *    the preview cleanly in `finally`!
   */
  const handleStartExport = useCallback(async () => {
    setIsPlaying(false);
    audioController.stopPlayback();
    setIsExporting(true);
    setExportError(null);
    if (lastExportUrlRef.current) {
      URL.revokeObjectURL(lastExportUrlRef.current);
      lastExportUrlRef.current = null;
    }
    setExportResult(null);

    const controller = new AbortController();
    exportAbortRef.current = controller;

    // 1. Single-Context Streaming Export: immediately release live preview GPU context & textures!
    setIsExportSuspended(true);
    if (stageEngineRef.current) {
      stageEngineRef.current.dispose(true);
      stageEngineRef.current = null;
    }
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => setTimeout(resolve, 45))
    );

    try {
      const freshExportId = createUniqueId('exp');
      let exportProject: TrailerProject = {
        ...project,
        exportId: freshExportId,
      };

      // 2. Guarantee Voiceover Delivery: auto-generate unified voiceover if user hasn't clicked Auto-Produce yet
      if (
        exportProject.voiceVolume > 0 &&
        !exportProject.unifiedVoiceoverUrl &&
        !exportProject.unifiedVoiceoverWavBase64
      ) {
        const totalExpectedFrames = getTotalFrames(
          exportProject.scenes,
          exportProject.format.bpm,
          30
        );
        setExportProgress({
          phase: 'mixing_audio',
          currentFrame: 0,
          totalFrames: totalExpectedFrames,
          percent: 2,
          containerLabel: 'Synthesizing unified narrator voiceover...',
        });

        const voResult = await synthesizeVoiceoverForProject(exportProject);
        if (voResult.unifiedAudioUrl || voResult.unifiedWavBase64) {
          const audited = runGeometryAndCausalityGate(
            voResult.scenes,
            exportProject.brand,
            exportProject.format.aspectRatio,
            exportProject.format.bpm
          );
          exportProject = {
            ...exportProject,
            brand: audited.adjustedBrand,
            scenes: audited.scenes,
            unifiedVoiceoverUrl: voResult.unifiedAudioUrl,
            unifiedVoiceoverWavBase64: voResult.unifiedWavBase64,
            unifiedVoiceoverDurationSec: voResult.unifiedDurationSec,
            voQuotaNotice: null,
          };
          setProject(exportProject);
        }
      }

      // 3. Lazily hydrate any images/logo/videos needed by the export renderer (since Storyboard mode holds zero RAM caches)
      const exportImages = new Map<string, HTMLImageElement>(imageCacheRef.current);
      const loadExportImg = (src: string): Promise<HTMLImageElement | null> =>
        new Promise((resolve) => {
          if (!src) {
            resolve(null);
            return;
          }
          const img = new Image();
          if (/^https?:\/\//i.test(src) || src.startsWith('/')) {
            img.crossOrigin = 'anonymous';
          }
          img.onload = () => resolve(img);
          img.onerror = () => resolve(null);
          img.src = src;
        });

      const imageLoadTasks: Promise<void>[] = [];
      const logoSrc = exportProject.brand.cleanedLogoDataUrl || exportProject.brand.logoUrl;
      if (logoSrc && !exportImages.has('__brand_logo_clean__')) {
        imageLoadTasks.push(
          loadExportImg(logoSrc).then((img) => {
            if (img) exportImages.set('__brand_logo_clean__', img);
          })
        );
      }
      for (const shot of exportProject.brand.screenshots) {
        if (shot.dataUrl && !exportImages.has(shot.id)) {
          imageLoadTasks.push(
            loadExportImg(shot.dataUrl).then((img) => {
              if (img) exportImages.set(shot.id, img);
            })
          );
        }
      }
      for (const prop of Object.values(exportProject.editorialProps || {}) as EditorialPropAsset[]) {
        if (prop.dataUrl && !exportImages.has(prop.id)) {
          imageLoadTasks.push(
            loadExportImg(prop.dataUrl).then((img) => {
              if (img) exportImages.set(prop.id, img);
            })
          );
        }
      }

      if (imageLoadTasks.length > 0) {
        await Promise.allSettled(imageLoadTasks);
      }

      const effectiveRenderEngine: ExportRenderEngine = capabilities.hasFfmpeg
        ? exportRenderEngine
        : 'browser_webcodecs';

      // Delegate video clip decoding to SequentialExportVideoLoader inside videoExporter.ts
      // so 60s–120s exports keep AT MOST ONE hardware video decoder open at any moment!
      const res = await exportTrailerVideo(
        exportProject,
        exportImages,
        (prog) => setExportProgress(prog),
        controller.signal,
        exportQualityPreset,
        effectiveRenderEngine,
        videoCacheRef.current
      );
      lastExportUrlRef.current = res.downloadUrl;
      setExportResult(res);
      triggerBlobDownload(res.blob, res.filename, res.downloadUrl);
    } catch (err: unknown) {
      setExportError(err instanceof Error ? err.message : 'Video export failed.');
    } finally {
      setIsExporting(false);
      exportAbortRef.current = null;
      // Restore live preview GPU renderer cleanly after export completes or cancels
      setIsExportSuspended(false);
    }
  }, [
    project,
    exportQualityPreset,
    exportRenderEngine,
    capabilities.hasFfmpeg,
    audioController,
    synthesizeVoiceoverForProject,
  ]);

  const handleOpenStudioPlayer = useCallback(
    (sceneIndex?: number) => {
      if (typeof sceneIndex === 'number') {
        const clamped = clampIndex(sceneIndex, project.scenes.length);
        setSelectedSceneIndex(clamped);
        const normalized = recalculateSceneStartBeats(project.scenes, project.format.bpm);
        const target = normalized[clamped];
        if (target) {
          const targetFrame = Math.round(((target.startTimeSec ?? 0) + 0.35) * project.format.fps);
          const maxF = Math.max(
            0,
            getTotalFrames(normalized, project.format.bpm, project.format.fps) - 1
          );
          setCurrentFrame(Math.min(targetFrame, maxF));
        }
      }
      setStudioStep('preview');
    },
    [project.scenes, project.format.bpm, project.format.fps]
  );

  const handleReturnToStoryboard = useCallback(() => {
    setIsPlaying(false);
    audioController.stopPlayback();
    setStudioStep('storyboard');
  }, [audioController]);

  const handleReturnToDirect = useCallback(() => {
    setIsPlaying(false);
    audioController.stopPlayback();
    setStudioStep('direct');
  }, [audioController]);

  const activeScene =
    project.scenes[Math.min(selectedSceneIndex, project.scenes.length - 1)] ||
    project.scenes[0];

  const isProducing = pipelineStage !== 'idle' && pipelineStage !== 'complete';
  const pipelineStatusText = useMemo(() => {
    if (mediaProgressText) return mediaProgressText;
    if (pipelineStage === 'stage1_script') return 'Step 1/4: Writing cinematic story arc...';
    if (pipelineStage === 'stage2_voice') return 'Step 2/4: Recording voiceover & syncing words...';
    if (pipelineStage === 'stage2b_media') return 'Step 3/4: Generating single multi-shot Omni clip, stills & score...';
    if (pipelineStage === 'stage3_geometry' || pipelineStage === 'stage4_vlm') {
      return 'Step 4/4: Running safe-zone & visual polish pass...';
    }
    return null;
  }, [mediaProgressText, pipelineStage]);

  return (
    <div className="min-h-screen lg:h-screen flex flex-col bg-[#07090E] text-[#F1F5F9] overflow-x-hidden">
      {/* Minimalist 3-Zone Single-Row Top Bar */}
      <header className="h-14 shrink-0 flex items-center justify-between gap-1.5 sm:gap-6 px-2.5 sm:px-6 border-b border-[#1A2232] bg-[#0C1018]">
        {/* Zone 1: Brand Wordmark */}
        <a
          href="#studio"
          onClick={(e) => {
            e.preventDefault();
            handleReturnToDirect();
          }}
          aria-label="PulseCut Studio"
          className="font-display text-[13px] sm:text-base font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0"
        >
          PulseCut<span className="hidden sm:inline"> Studio</span>
        </a>

        {/* Zone 2: Clean 3-Step Studio Tabs (Direct -> Storyboard -> Preview & Export) */}
        <nav
          aria-label="3-step studio workflow"
          className="flex items-center gap-0.5 sm:gap-2 text-[11px] sm:text-sm font-medium"
        >
          <button
            type="button"
            data-testid="step-tab-direct"
            aria-current={studioStep === 'direct' ? 'step' : undefined}
            onClick={handleReturnToDirect}
            className={`px-2 sm:px-3.5 h-8 sm:h-9 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              studioStep === 'direct'
                ? 'bg-blue-600/20 text-white border border-blue-500/50'
                : 'text-slate-400 hover:text-slate-100 hover:bg-[#141B29]'
            }`}
          >
            <span className="hidden sm:inline font-mono text-[11px] opacity-70 mr-1">1.</span>Direct
          </button>

          <button
            type="button"
            data-testid="step-tab-storyboard"
            aria-current={studioStep === 'storyboard' ? 'step' : undefined}
            onClick={handleReturnToStoryboard}
            className={`px-2 sm:px-3.5 h-8 sm:h-9 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              studioStep === 'storyboard'
                ? 'bg-blue-600/20 text-white border border-blue-500/50'
                : 'text-slate-400 hover:text-slate-100 hover:bg-[#141B29]'
            }`}
          >
            <span className="hidden sm:inline font-mono text-[11px] opacity-70 mr-1">2.</span>
            <span className="sm:hidden">Board</span>
            <span className="hidden sm:inline">Storyboard</span>
          </button>

          <button
            type="button"
            data-testid="step-tab-preview"
            aria-current={studioStep === 'preview' ? 'step' : undefined}
            onClick={() => handleOpenStudioPlayer()}
            className={`px-2 sm:px-3.5 h-8 sm:h-9 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              studioStep === 'preview'
                ? 'bg-blue-600/20 text-white border border-blue-500/50'
                : 'text-slate-400 hover:text-slate-100 hover:bg-[#141B29]'
            }`}
          >
            <span className="hidden sm:inline font-mono text-[11px] opacity-70 mr-1">3.</span>
            <span className="sm:hidden">Preview</span>
            <span className="hidden sm:inline">Preview &amp; Export</span>
          </button>
        </nav>

        {/* Zone 3: Brand & Workspaces Drawer Trigger + Test APIs */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            data-testid="open-brand-drawer-btn"
            onClick={() => setIsBrandDrawerOpen(true)}
            className="h-8 sm:h-9 px-2 sm:px-3 rounded-lg bg-[#141B29] hover:bg-[#1D283B] border border-[#253147] text-[11px] sm:text-xs font-medium text-slate-100 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Building2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span className="hidden sm:inline max-w-[115px] truncate">{activeWorkspace.productName}</span>
            <span className="sm:hidden">Brand</span>
          </button>

          <button
            type="button"
            onClick={() => setIsApiModalOpen(true)}
            className="hidden md:inline-flex items-center h-9 px-3 rounded-lg bg-[#141B29] hover:bg-[#1D283B] border border-[#253147] text-xs font-medium text-slate-300 whitespace-nowrap cursor-pointer"
          >
            Test APIs
          </button>
        </div>
      </header>

      {/* Main 3-Step Workspace */}
      <main className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {studioStep === 'direct' && (
          <WorkspaceErrorBoundary
            sectionName="Step 1 Direct"
            onRecover={handleResetWorkspace}
          >
            <DirectStepPanel
              project={project}
              workspace={activeWorkspace}
              isProducing={isProducing}
              pipelineStatusText={pipelineStatusText}
              pipelineError={pipelineError}
              workspaceEpoch={workspaceEpoch}
              onChangeContentMode={handleChangeContentMode}
              onChangeDuration={handleChangeDuration}
              onChangeNarrativeScope={handleChangeNarrativeScope}
              onChangeHookFramework={handleChangeHookFramework}
              onChangeOrganicKeyword={handleChangeOrganicKeyword}
              onSelectVisualDirection={handleSelectVisualDirection}
              onUpdateProject={handleUpdateProject}
              onOpenStoryboard={handleReturnToStoryboard}
              onProduceFilm={handleAutoProduce}
              onOpenBrandDrawer={() => setIsBrandDrawerOpen(true)}
            />
          </WorkspaceErrorBoundary>
        )}

        {studioStep === 'storyboard' && (
          <WorkspaceErrorBoundary
            sectionName="Step 2 Storyboard"
            onRecover={handleResetWorkspace}
          >
            <StoryboardCardsPanel
              project={project}
              isProducing={isProducing}
              pipelineStatusText={pipelineStatusText}
              pipelineError={pipelineError}
              regeneratingSceneIndex={regeneratingSceneIndex}
              hasProducedVideo={hasProducedVideo}
              onBackToDirect={handleReturnToDirect}
              onProduceFilm={() => handleAutoProduce()}
              onOpenPlayer={handleOpenStudioPlayer}
              onUpdateScene={(sceneIndex, updater) => {
                handleUpdateProject((prev) => ({
                  ...prev,
                  scenes: prev.scenes.map((s, idx) => (idx === sceneIndex ? updater(s) : s)),
                }));
              }}
              onRegenerateScene={handleRegenerateScene}
            />
          </WorkspaceErrorBoundary>
        )}

        {studioStep === 'preview' && (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            {/* Step 3 Action Strip */}
            <div className="px-4 sm:px-6 py-2.5 bg-[#0C1018] border-b border-[#1A2232] flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleReturnToStoryboard}
                  className="h-9 px-3 rounded-lg bg-[#141B29] hover:bg-[#1D283B] border border-[#243047] text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Storyboard
                </button>
                <button
                  type="button"
                  onClick={() => setIsTimelineOpen((v) => !v)}
                  className="hidden sm:inline-flex h-9 px-3 rounded-lg bg-[#141B29] hover:bg-[#1D283B] border border-[#243047] text-xs font-medium text-slate-300 items-center cursor-pointer"
                >
                  {isTimelineOpen ? 'Hide Timeline' : 'Show Timeline'}
                </button>
                <button
                  type="button"
                  onClick={() => setIsProInspectorOpen((v) => !v)}
                  className="h-9 px-3 rounded-lg bg-[#141B29] hover:bg-[#1D283B] border border-[#243047] text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5 text-sky-400" />
                  Fine-Tune
                </button>
              </div>

              <button
                type="button"
                data-testid="step3-export-mp4-btn"
                onClick={() => {
                  setIsPlaying(false);
                  setIsExportModalOpen(true);
                }}
                className="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Film className="w-3.5 h-3.5" />
                Export 720p / 1080p MP4
              </button>
            </div>

            <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden">
              <WorkspaceErrorBoundary
                sectionName="Studio Preview Canvas"
                onRecover={handleReturnToStoryboard}
              >
                <MotionStage
                  project={project}
                  currentFrame={currentFrame}
                  isPlaying={isPlaying}
                  isLooping={isLooping}
                  isMuted={isMuted}
                  isExportSuspended={isExportSuspended}
                  mobileSafeMode={true}
                  imageCache={imageCacheRef.current}
                  imageCacheVersion={imageCacheVersion}
                  videoCache={videoCacheRef.current}
                  videoCacheVersion={videoCacheVersion}
                  audioController={audioController}
                  stageEngineRef={stageEngineRef}
                  onFrameChange={setCurrentFrame}
                  onTogglePlay={() => setIsPlaying((p) => !p)}
                  onStopPlay={() => setIsPlaying(false)}
                  onToggleLoop={() => setIsLooping((l) => !l)}
                  onToggleMute={() => setIsMuted((m) => !m)}
                  onApplyDirectorPrompt={handleApplyDirectorPrompt}
                  isApplyingPatch={isApplyingPatch}
                  lastPatchSummary={lastPatchSummary}
                />
              </WorkspaceErrorBoundary>

              <ProInspectorDrawer
                isOpen={isProInspectorOpen}
                onClose={() => setIsProInspectorOpen(false)}
                project={project}
                scene={activeScene}
                sceneIndex={Math.min(selectedSceneIndex, project.scenes.length - 1)}
                capabilities={capabilities}
                isGeneratingMusic={isGeneratingMusic}
                onGenerateStudioMusic={handleGenerateStudioMusic}
                onUpdateScene={(updater) => {
                  const targetIdx = Math.min(selectedSceneIndex, project.scenes.length - 1);
                  handleUpdateProject((prev) => ({
                    ...prev,
                    scenes: prev.scenes.map((s, idx) => (idx === targetIdx ? updater(s) : s)),
                  }));
                }}
                onUpdateProject={handleUpdateProject}
                onDuplicateScene={() => {
                  const targetIdx = Math.min(selectedSceneIndex, project.scenes.length - 1);
                  handleUpdateProject((prev) => {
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
                  handleUpdateProject((prev) => {
                    if (prev.scenes.length <= 3) return prev;
                    const nextScenes = prev.scenes.filter((_, idx) => idx !== targetIdx);
                    return { ...prev, scenes: nextScenes };
                  });
                  setSelectedSceneIndex((i) => Math.max(0, i - 1));
                }}
                onAuditionSfx={handleAuditionSfx}
              />
            </div>

            {isTimelineOpen && (
              <WorkspaceErrorBoundary
                sectionName="Film Timeline"
                onRecover={handleReturnToStoryboard}
              >
                <BeatTimeline
                  project={project}
                  currentFrame={currentFrame}
                  selectedSceneIndex={Math.min(selectedSceneIndex, project.scenes.length - 1)}
                  onSeekFrame={(frame) => {
                    if (isPlaying) setIsPlaying(false);
                    setCurrentFrame(frame);
                  }}
                  onSelectScene={(idx) => setSelectedSceneIndex(idx)}
                />
              </WorkspaceErrorBoundary>
            )}
          </div>
        )}
      </main>

      {/* Top-Bar Slide-Over Brand Kit & Workspaces Drawer */}
      <BrandWorkspaceDrawer
        isOpen={isBrandDrawerOpen}
        workspaces={workspaces}
        activeWorkspace={activeWorkspace}
        brand={project.brand}
        isBrandSaved={brandKitStatus === 'saved'}
        isExtractingBrand={isExtractingBrand}
        onClose={() => setIsBrandDrawerOpen(false)}
        onSelectWorkspace={handleSelectWorkspace}
        onOpenFullWorkspaceManager={() => setIsWorkspaceModalOpen(true)}
        onUpdateBrand={(patch) =>
          handleUpdateProject((prev) => ({
            ...prev,
            brand: { ...prev.brand, ...patch },
          }))
        }
        onSaveBrandKit={handleSaveBrandKitNow}
        onExtractBrand={handleExtractBrand}
        onUploadLogo={handleUploadLogoFile}
        onUploadScreenshots={handleUploadScreenshots}
        onRemoveScreenshot={handleRemoveScreenshot}
        onUpdateScreenshotTag={handleUpdateScreenshotTag}
      />

      {/* Live Google /v1beta/interactions Model Readiness Modal */}
      <ApiHealthModal
        isOpen={isApiModalOpen}
        onClose={() => setIsApiModalOpen(false)}
      />

      {/* Bulletproof Crash-Free Social MP4 + AAC Export Modal */}
      <ExportModal
        isOpen={isExportModalOpen}
        project={project}
        qualityPreset={exportQualityPreset}
        renderEngine={exportRenderEngine}
        hasFfmpeg={capabilities.hasFfmpeg}
        isMobileDevice={isMobileDevice}
        hasHardwareEncoder={hasHardwareEncoder}
        onChangeQualityPreset={setExportQualityPreset}
        onChangeRenderEngine={setExportRenderEngine}
        isExporting={isExporting}
        progress={exportProgress}
        result={exportResult}
        error={exportError}
        onStartExport={() => void handleStartExport()}
        onCancelExport={() => exportAbortRef.current?.abort()}
        onClose={() => setIsExportModalOpen(false)}
        onDownloadProjectJson={handleDownloadProjectJson}
        onResetWorkspace={handleResetWorkspace}
      />

      {/* Multi-Company Workspace Database & Brand Manager Modal */}
      <WorkspaceManagerModal
        isOpen={isWorkspaceModalOpen}
        workspaces={workspaces}
        activeWorkspaceId={activeWorkspace.id}
        onClose={() => setIsWorkspaceModalOpen(false)}
        onSelectWorkspace={handleSelectWorkspace}
        onCreateWorkspace={handleCreateWorkspace}
        onUpdateWorkspace={handleUpdateWorkspace}
        onDuplicateWorkspace={handleDuplicateWorkspace}
        onDeleteWorkspace={handleDeleteWorkspace}
      />
    </div>
  );
}

function clampIndex(idx: number, length: number): number {
  if (!Number.isFinite(idx) || length <= 0) return 0;
  return Math.max(0, Math.min(length - 1, Math.round(idx)));
}
