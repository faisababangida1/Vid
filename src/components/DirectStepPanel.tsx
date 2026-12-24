import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Check,
  ClipboardList,
  Film,
  Loader2,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  CONTENT_MODE_CONFIG,
  DIRECTIONAL_LIGHTING_PRESETS,
  DURATION_PRESETS,
  LENS_FOV_PRESETS,
  NARRATIVE_SCOPE_CONFIG,
  VIRAL_HOOK_FRAMEWORKS,
  VISUAL_DIRECTION_CONFIG,
  VOICE_VIBE_CONFIG,
  type AspectRatioPreset,
  type BrandProfile,
  type CompanyWorkspace,
  type ContentMode,
  type DirectionalLightingPreset,
  type LensFovPreset,
  type NarrativeScope,
  type PreFlightInterviewAnswers,
  type ShutterAnglePreset,
  type StrategistBlueprint,
  type StrategistChatMessage,
  type StrategistConceptCard,
  type StyleBible,
  type TargetDurationSec,
  type TrailerProject,
  type ViralHookFramework,
  type VisualDirectionMode,
  type VoiceVibePreset,
} from '../types/trailer';
import { DEFAULT_NGURU_STRATEGIST_CONCEPTS } from '../presets/nguruPreset';
import {
  buildCleanDisplayText,
  buildSpokenTtsScript,
  cleanPublicDomain,
} from '../engine/brandUtils';
import { appendStyleBibleRule, normalizeStyleBible } from '../engine/visualDirection';
import { estimateMediaCost } from '../engine/workspaceStore';
import { safeFetchJson } from '../utils/safeFetchJson';

interface DirectStepPanelProps {
  project: TrailerProject;
  workspace: CompanyWorkspace;
  isProducing: boolean;
  pipelineStatusText: string | null;
  pipelineError: string | null;
  workspaceEpoch: number;
  onChangeContentMode: (mode: ContentMode) => void;
  onChangeDuration: (durationSec: TargetDurationSec) => void;
  onChangeNarrativeScope: (scope: NarrativeScope) => void;
  onChangeHookFramework: (framework: ViralHookFramework) => void;
  onChangeOrganicKeyword: (keyword: string) => void;
  onSelectVisualDirection: (mode: VisualDirectionMode) => void;
  onUpdateProject: (updater: (prev: TrailerProject) => TrailerProject) => void;
  onOpenStoryboard: () => void;
  onProduceFilm: (approvedBlueprint?: StrategistBlueprint) => Promise<void>;
  onOpenBrandDrawer: () => void;
}

function adaptDefaultConceptsForWorkspace(
  brand: BrandProfile,
  ws: CompanyWorkspace,
  contentMode: ContentMode
): StrategistConceptCard[] {
  const name = (ws.productName || brand.productName || 'Your Brand').trim();
  const domain = cleanPublicDomain(ws.domain || brand.publicDomain || brand.url, 'example.com');
  const isNguru = /nguru/i.test(name) || /nguru/i.test(domain);
  const speechOpts = {
    productName: name,
    spokenPronunciation: ws.spokenPronunciation || brand.spokenPronunciation,
  };

  if (isNguru) {
    return DEFAULT_NGURU_STRATEGIST_CONCEPTS;
  }

  const pains =
    ws.corePainPoints.length > 0
      ? ws.corePainPoints
      : ['Manual handoffs create daily bottlenecks'];
  const features =
    ws.connectedFeaturesList.length > 0
      ? ws.connectedFeaturesList
      : [
          {
            id: 'f1',
            tag: 'core_workflow',
            title: 'Connected Workflow',
            summary: 'Eliminates manual chasing.',
          },
        ];
  const commentKw = ws.defaultCTAs.commentKeyword || 'SYSTEM';

  return DEFAULT_NGURU_STRATEGIST_CONCEPTS.map((card, idx) => {
    const pain = pains[idx % pains.length];
    const feat = features[idx % features.length];
    const title =
      contentMode === 'organic_value_story'
        ? `${idx + 1}. Playbook: Fix ${feat.title}`
        : `${feat.title} with ${name}`;
    return {
      ...card,
      id: `${ws.id}-concept-${idx + 1}`,
      audienceDoor: ws.audienceProfile.slice(0, 42),
      title,
      hookLine: pain,
      creativePrompt: buildCleanDisplayText(
        `${title}: ${pain}. Showcase ${feat.title} (${feat.summary}) for ${ws.audienceProfile}.`,
        domain,
        speechOpts
      ),
      blueprint: {
        ...card.blueprint,
        title,
        hookLine: pain,
        emotionalAngle: feat.summary,
        scenes: card.blueprint.scenes.map((sc, sIdx) => {
          const isLast = sIdx === card.blueprint.scenes.length - 1;
          const rawHeadline = isLast
            ? contentMode === 'organic_value_story'
              ? `Comment "${commentKw}" below`
              : `${name} · ${domain}`
            : sIdx === 0
              ? pain.slice(0, 44)
              : feat.title;
          const rawNarration = isLast
            ? contentMode === 'organic_value_story'
              ? ws.defaultCTAs.organicCommentCta
              : ws.defaultCTAs.directProductCta
            : `${feat.title}: ${feat.summary}`;
          return {
            ...sc,
            featureTag: feat.tag,
            headline: buildCleanDisplayText(rawHeadline, domain, speechOpts),
            displayText: buildCleanDisplayText(rawHeadline, domain, speechOpts),
            narrationLine: buildCleanDisplayText(rawNarration, domain, speechOpts),
            spokenText: buildSpokenTtsScript(rawNarration, domain, speechOpts),
          };
        }),
      },
    };
  });
}

export const DirectStepPanel: React.FC<DirectStepPanelProps> = ({
  project,
  workspace,
  isProducing,
  pipelineStatusText,
  pipelineError,
  workspaceEpoch,
  onChangeContentMode,
  onChangeDuration,
  onChangeNarrativeScope,
  onChangeHookFramework,
  onChangeOrganicKeyword,
  onSelectVisualDirection,
  onUpdateProject,
  onOpenStoryboard,
  onProduceFilm,
  onOpenBrandDrawer,
}) => {
  const seededConcepts = useMemo(
    () => adaptDefaultConceptsForWorkspace(project.brand, workspace, project.contentMode),
    [project.brand, workspace, project.contentMode]
  );

  const [pitchedConcepts, setPitchedConcepts] = useState<StrategistConceptCard[] | null>(null);
  const [isPitching, setIsPitching] = useState(false);
  const [pitchError, setPitchError] = useState<string | null>(null);
  const [selectedConceptId, setSelectedConceptId] = useState<string | null>(null);
  const [activeBlueprint, setActiveBlueprint] = useState<StrategistBlueprint | null>(null);

  const [chatMessages, setChatMessages] = useState<StrategistChatMessage[]>(() => [
    {
      id: `welcome-${workspace.id}`,
      role: 'strategist',
      text: `Ready to direct ${workspace.productName} (${workspace.domain}). Pick your mode and runtime on the left, select a story angle, or send a note below to shape the script.`,
    },
  ]);
  const [chatInput, setChatInput] = useState('');
  const [isChatting, setIsChatting] = useState(false);

  // 4-Question Pre-Flight Interview state (locks a beat table before full generation)
  const [showPreFlight, setShowPreFlight] = useState(false);
  const [preFlightAnswers, setPreFlightAnswers] = useState<PreFlightInterviewAnswers>(() => ({
    hookAngle: workspace.corePainPoints[0] || 'Expose the silent daily workflow bottleneck',
    targetMood: project.visualDirection,
    focalProductMoment:
      workspace.connectedFeaturesList[0]?.title || `${workspace.productName} live workflow`,
    narratorPace: 'crisp_modern',
  }));
  const [preFlightLocked, setPreFlightLocked] = useState(false);

  // Workspace Style Bible state (optics, 6 lighting presets, pacing, and M+/M- learned memory)
  const [showStyleBible, setShowStyleBible] = useState(false);
  const [styleBible, setStyleBible] = useState<StyleBible>(() =>
    normalizeStyleBible(project.styleBible || workspace.styleBible)
  );
  const [newRulePolarity, setNewRulePolarity] = useState<'M+' | 'M-'>('M+');
  const [newRuleText, setNewRuleText] = useState('');
  const [styleBibleSavedNotice, setStyleBibleSavedNotice] = useState<string | null>(null);

  const prevEpochRef = useRef(workspaceEpoch);
  const prevWsIdRef = useRef(workspace.id);

  useEffect(() => {
    if (workspaceEpoch === prevEpochRef.current && workspace.id === prevWsIdRef.current) {
      return;
    }
    prevEpochRef.current = workspaceEpoch;
    prevWsIdRef.current = workspace.id;
    setPitchedConcepts(null);
    setSelectedConceptId(null);
    setActiveBlueprint(null);
    setPreFlightLocked(false);
    setPitchError(null);
    setStyleBible(normalizeStyleBible(workspace.styleBible));
    setPreFlightAnswers({
      hookAngle: workspace.corePainPoints[0] || 'Expose the silent daily workflow bottleneck',
      targetMood: project.visualDirection,
      focalProductMoment:
        workspace.connectedFeaturesList[0]?.title || `${workspace.productName} live workflow`,
      narratorPace: 'crisp_modern',
    });
    setChatMessages([
      {
        id: `welcome-${workspace.id}-${workspaceEpoch}`,
        role: 'strategist',
        text: `Switched to ${workspace.productName} (${workspace.domain}). Choose your mode, runtime, and story angle or type a creative note below.`,
      },
    ]);
  }, [
    workspaceEpoch,
    workspace.id,
    workspace.productName,
    workspace.domain,
    workspace.styleBible,
    workspace.corePainPoints,
    workspace.connectedFeaturesList,
    project.visualDirection,
  ]);

  const persistStyleBible = (nextBible: StyleBible, toastMsg?: string) => {
    setStyleBible(nextBible);
    onUpdateProject((prev) => ({
      ...prev,
      styleBible: nextBible,
      format: {
        ...prev.format,
        fps: nextBible.cameraFps,
        shutterAngleDeg: nextBible.shutterAngleDeg,
      },
    }));
    void safeFetchJson(`/api/workspaces/${encodeURIComponent(workspace.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...workspace, styleBible: nextBible }),
    }).catch(() => {});
    if (toastMsg) {
      setStyleBibleSavedNotice(toastMsg);
      setTimeout(() => setStyleBibleSavedNotice(null), 2200);
    }
  };

  const handleAddStyleRule = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newRuleText.trim();
    if (!trimmed) return;
    const next = appendStyleBibleRule(styleBible, newRulePolarity, trimmed);
    setNewRuleText('');
    persistStyleBible(next, `Saved ${newRulePolarity} rule to workspace Style Bible.`);
  };

  const handleRemoveStyleRule = (ruleId: string) => {
    const next: StyleBible = {
      ...styleBible,
      learnedRules: styleBible.learnedRules.filter((r) => r.id !== ruleId),
    };
    persistStyleBible(next);
  };

  const handleLockPreFlightBeatTable = () => {
    const domain = cleanPublicDomain(workspace.domain || project.brand.url, 'example.com');
    const speechOpts = {
      productName: workspace.productName,
      spokenPronunciation: workspace.spokenPronunciation,
    };
    const matchedFeat =
      workspace.connectedFeaturesList.find(
        (f) => f.title.toLowerCase() === preFlightAnswers.focalProductMoment.toLowerCase()
      ) || workspace.connectedFeaturesList[0];
    const paceVoice: VoiceVibePreset =
      preFlightAnswers.narratorPace === 'measured_warm'
        ? 'warm_storyteller'
        : preFlightAnswers.narratorPace === 'rapid_kinetic'
          ? 'crisp_tech_launch'
          : 'confident_founder';
    const beatDur =
      preFlightAnswers.narratorPace === 'rapid_kinetic'
        ? 1.8
        : preFlightAnswers.narratorPace === 'measured_warm'
          ? 2.5
          : 2.1;

    const lockedBlueprint: StrategistBlueprint = {
      title: `${preFlightAnswers.focalProductMoment} — Locked Pre-Flight`,
      mixCategory: 'empathy_60',
      audienceDoor: workspace.audienceProfile.slice(0, 48),
      hookLine: preFlightAnswers.hookAngle,
      emotionalAngle: matchedFeat?.summary || workspace.tagline,
      visualDirection: preFlightAnswers.targetMood,
      contentMode: project.contentMode,
      narrativeScope: project.narrativeScope,
      hookFramework: project.hookFramework,
      targetDurationSec: project.targetDurationSec,
      scenes: [
        {
          sceneNumber: 1,
          beatRole: 'mirror',
          durationSec: beatDur,
          visualTag: 'OMNI LIVE VIDEO',
          featureTag: matchedFeat?.tag,
          headline: buildCleanDisplayText(preFlightAnswers.hookAngle.slice(0, 48), domain, speechOpts),
          displayText: buildCleanDisplayText(preFlightAnswers.hookAngle.slice(0, 48), domain, speechOpts),
          narrationLine: buildCleanDisplayText(preFlightAnswers.hookAngle, domain, speechOpts),
          spokenText: buildSpokenTtsScript(preFlightAnswers.hookAngle, domain, speechOpts),
          visualNote: 'Opening human documentary shot inside 0–3s hook window.',
          soundCue: 'paper_rustle',
        },
        {
          sceneNumber: 2,
          beatRole: 'weight',
          durationSec: beatDur,
          visualTag: 'EDITORIAL MOTION',
          featureTag: matchedFeat?.tag,
          headline: 'The silent friction adds up',
          displayText: 'The silent friction adds up',
          narrationLine: buildCleanDisplayText(
            workspace.corePainPoints[1] || preFlightAnswers.hookAngle,
            domain,
            speechOpts
          ),
          spokenText: buildSpokenTtsScript(
            workspace.corePainPoints[1] || preFlightAnswers.hookAngle,
            domain,
            speechOpts
          ),
          visualNote: 'High-contrast editorial cutaway with 180ms pre-reveal silence drop.',
          soundCue: 'soft_click',
        },
        {
          sceneNumber: 3,
          beatRole: 'relief',
          durationSec: beatDur + 0.4,
          visualTag: 'REAL PHONE UI',
          featureTag: matchedFeat?.tag,
          headline: buildCleanDisplayText(preFlightAnswers.focalProductMoment, domain, speechOpts),
          displayText: buildCleanDisplayText(preFlightAnswers.focalProductMoment, domain, speechOpts),
          narrationLine: buildCleanDisplayText(
            `${preFlightAnswers.focalProductMoment}: ${matchedFeat?.summary || workspace.tagline}`,
            domain,
            speechOpts
          ),
          spokenText: buildSpokenTtsScript(
            `${preFlightAnswers.focalProductMoment}: ${matchedFeat?.summary || workspace.tagline}`,
            domain,
            speechOpts
          ),
          visualNote: 'Macro 3D smartphone reveal with dolly push and crisp verified status badge.',
          soundCue: 'bass_drop',
        },
        {
          sceneNumber: 4,
          beatRole: 'identity',
          durationSec: 2.8,
          visualTag: 'EDITORIAL MOTION',
          headline:
            project.contentMode === 'organic_value_story'
              ? `Comment "${project.organicCommentKeyword || workspace.defaultCTAs.commentKeyword || 'SYSTEM'}"`
              : `${workspace.productName} · ${domain}`,
          displayText:
            project.contentMode === 'organic_value_story'
              ? `Comment "${project.organicCommentKeyword || workspace.defaultCTAs.commentKeyword || 'SYSTEM'}"`
              : `${workspace.productName} · ${domain}`,
          narrationLine: buildCleanDisplayText(
            project.contentMode === 'organic_value_story'
              ? workspace.defaultCTAs.organicCommentCta
              : workspace.defaultCTAs.directProductCta,
            domain,
            speechOpts
          ),
          spokenText: buildSpokenTtsScript(
            project.contentMode === 'organic_value_story'
              ? workspace.defaultCTAs.organicCommentCta
              : workspace.defaultCTAs.directProductCta,
            domain,
            speechOpts
          ),
          visualNote: 'Clean airy brand close with tripod lockoff and zero cluttered badges.',
          soundCue: 'chime',
        },
      ],
    };

    setActiveBlueprint(lockedBlueprint);
    setPreFlightLocked(true);
    onSelectVisualDirection(preFlightAnswers.targetMood);
    onUpdateProject((prev) => ({
      ...prev,
      voiceVibe: paceVoice,
      voiceName: VOICE_VIBE_CONFIG[paceVoice].voiceName,
      creativePrompt: `PRE-FLIGHT LOCKED: Hook="${preFlightAnswers.hookAngle}". Focal moment="${preFlightAnswers.focalProductMoment}". Pace=${preFlightAnswers.narratorPace}.`,
      styleBible,
    }));
    setChatMessages((prev) => [
      ...prev.slice(-8),
      {
        id: `preflight-${Date.now()}`,
        role: 'strategist',
        text: `Locked 4-beat Pre-Flight table (${VISUAL_DIRECTION_CONFIG[preFlightAnswers.targetMood].label} · ${preFlightAnswers.focalProductMoment}). Tap Produce Film to compile with your Style Bible.`,
      },
    ]);
  };

  const concepts = pitchedConcepts && pitchedConcepts.length > 0 ? pitchedConcepts : seededConcepts;
  const costEstimate = useMemo(
    () =>
      estimateMediaCost({
        targetDurationSec: project.targetDurationSec,
        useOmniVideo: project.veoBrollClipCount > 0,
        useStudioMusic: project.useStudioMusic,
      }),
    [project.targetDurationSec, project.veoBrollClipCount, project.useStudioMusic]
  );

  const handlePitchFreshAngles = async () => {
    setIsPitching(true);
    setPitchError(null);
    try {
      const res = await safeFetchJson<{
        concepts?: StrategistConceptCard[];
        error?: string;
      }>('/api/strategist-pitch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspace,
          contentMode: project.contentMode,
          narrativeScope: project.narrativeScope,
          hookFramework: project.hookFramework,
          organicCommentKeyword: project.organicCommentKeyword,
          targetDurationSec: project.targetDurationSec,
          previousTitles: concepts.map((c) => c.title),
        }),
      });
      if (!res.ok || !res.data?.concepts?.length) {
        throw new Error(res.error || res.data?.error || 'Could not pitch fresh angles.');
      }
      setPitchedConcepts(res.data.concepts);
      setSelectedConceptId(null);
    } catch (err: unknown) {
      setPitchError(err instanceof Error ? err.message : 'Failed to pitch angles.');
    } finally {
      setIsPitching(false);
    }
  };

  const handleSelectConcept = (card: StrategistConceptCard) => {
    setSelectedConceptId(card.id);
    setActiveBlueprint(card.blueprint);
    onUpdateProject((prev) => ({
      ...prev,
      creativePrompt: card.creativePrompt || `${card.title}: ${card.hookLine}`,
    }));
    setChatMessages((prev) => [
      ...prev.slice(-8),
      {
        id: `pick-${Date.now()}`,
        role: 'strategist',
        text: `Selected "${card.title}" (${project.targetDurationSec}s · ${CONTENT_MODE_CONFIG[project.contentMode].shortLabel}). Chat below to tweak the hook or review the full storyboard.`,
      },
    ]);
  };

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    const note = chatInput.trim();
    if (!note || isChatting) return;
    setChatInput('');
    setIsChatting(true);

    const userMsg: StrategistChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      text: note,
    };
    setChatMessages((prev) => [...prev.slice(-10), userMsg]);

    try {
      const res = await safeFetchJson<{
        replyText?: string;
        blueprint?: StrategistBlueprint;
        error?: string;
      }>('/api/strategist-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspace,
          userMessage: note,
          currentBlueprint: activeBlueprint,
          history: chatMessages.slice(-4),
          visualDirection: project.visualDirection,
          contentMode: project.contentMode,
          narrativeScope: project.narrativeScope,
          hookFramework: project.hookFramework,
          organicCommentKeyword: project.organicCommentKeyword,
          targetDurationSec: project.targetDurationSec,
        }),
      });
      if (!res.ok || !res.data) {
        throw new Error(res.error || 'Co-Director could not process that note.');
      }
      if (res.data.blueprint) {
        setActiveBlueprint(res.data.blueprint);
        onUpdateProject((prev) => ({
          ...prev,
          creativePrompt: `${res.data!.blueprint!.title}: ${res.data!.blueprint!.hookLine}. ${note}`,
        }));
      }
      setChatMessages((prev) => [
        ...prev.slice(-10),
        {
          id: `reply-${Date.now()}`,
          role: 'strategist',
          text:
            res.data?.replyText ||
            'Updated the creative angle. Tap Review Storyboard to inspect the full beat sheet.',
        },
      ]);
    } catch (err: unknown) {
      setChatMessages((prev) => [
        ...prev.slice(-10),
        {
          id: `err-${Date.now()}`,
          role: 'strategist',
          text: err instanceof Error ? err.message : 'Unable to reach Co-Director right now.',
        },
      ]);
    } finally {
      setIsChatting(false);
    }
  };

  return (
    <section
      aria-label="Step 1 Direct Your Film"
      data-testid="direct-step-panel"
      className="flex-1 min-h-0 overflow-y-auto bg-[#07090E]"
    >
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-5 sm:py-6 space-y-5">
        {/* Clean Page Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-lg sm:text-xl font-semibold text-slate-100 tracking-tight">
              Direct your next short film
            </h1>
            <p className="text-xs text-slate-400 mt-0.5">
              Active brand:{' '}
              <button
                type="button"
                onClick={onOpenBrandDrawer}
                className="text-emerald-400 hover:text-emerald-300 font-medium underline underline-offset-2 cursor-pointer"
              >
                {workspace.productName} ({workspace.domain})
              </button>{' '}
              · Local casting locked · Zero GPU memory allocated on startup
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="go-to-storyboard-btn"
              onClick={onOpenStoryboard}
              className="h-10 px-4 rounded-lg bg-[#151D2B] hover:bg-[#1D283B] border border-[#28354D] text-xs font-semibold text-slate-100 inline-flex items-center gap-1.5 cursor-pointer"
            >
              Review Storyboard ({project.scenes.length} beats)
              <ArrowRight className="w-3.5 h-3.5 text-sky-400" />
            </button>
            <button
              type="button"
              data-testid="direct-produce-btn"
              disabled={isProducing}
              onClick={() => void onProduceFilm(activeBlueprint || undefined)}
              className="h-10 px-4 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              {isProducing ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Producing...
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5" />
                  Produce Film
                </>
              )}
            </button>
          </div>
        </div>

        {(pipelineStatusText || pipelineError) && (
          <div
            className={`px-3.5 py-2.5 rounded-xl border text-xs flex items-center gap-2 ${
              pipelineError
                ? 'bg-red-950/35 border-red-500/40 text-red-200'
                : 'bg-blue-950/35 border-blue-500/35 text-blue-100'
            }`}
          >
            {isProducing && <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-400 shrink-0" />}
            <span>{pipelineError || pipelineStatusText}</span>
          </div>
        )}

        {/* Main 2-Column Studio Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* LEFT COLUMN: Single Unified Controls Surface (Zero Duplicate Runtime or Prompt Walls!) */}
          <div className="lg:col-span-5 rounded-2xl bg-[#0D111A] border border-[#1E2738] p-4 sm:p-5 space-y-5">
            {/* 1. Compact Content Mode Toggle */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Story Mode
                </label>
                <span className="text-[11px] text-slate-400">
                  {project.contentMode === 'organic_value_story'
                    ? '85% Value · 15% Soft Mention'
                    : 'Direct Pain → System → Trial'}
                </span>
              </div>
              <div
                role="group"
                aria-label="Story Mode"
                data-testid="direct-mode-toggle"
                className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#080B12] border border-[#1E2738]"
              >
                <button
                  type="button"
                  data-testid="mode-organic-btn"
                  aria-pressed={project.contentMode === 'organic_value_story'}
                  onClick={() => onChangeContentMode('organic_value_story')}
                  className={`h-10 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    project.contentMode === 'organic_value_story'
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Organic Story
                </button>
                <button
                  type="button"
                  data-testid="mode-product-btn"
                  aria-pressed={project.contentMode === 'product_showcase'}
                  onClick={() => onChangeContentMode('product_showcase')}
                  className={`h-10 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    project.contentMode === 'product_showcase'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Product Ad
                </button>
              </div>

              {project.contentMode === 'organic_value_story' && (
                <div className="flex items-center gap-2 pt-1">
                  <label
                    htmlFor="organic-keyword-input"
                    className="text-[11px] text-slate-400 shrink-0"
                  >
                    Comment Keyword:
                  </label>
                  <input
                    id="organic-keyword-input"
                    type="text"
                    value={project.organicCommentKeyword}
                    onChange={(e) => onChangeOrganicKeyword(e.target.value)}
                    placeholder="SYSTEM"
                    className="flex-1 h-9 px-2.5 rounded-lg bg-[#080B12] border border-[#243047] text-xs font-mono uppercase text-emerald-300 focus:outline-none focus:border-emerald-500"
                  />
                </div>
              )}
            </div>

            {/* 2. ONE Single Runtime Selector (30s–120s locked for BOTH Organic & Product Ad!) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Target Runtime
                </label>
                <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                  {project.scenes.length} unique beats · {project.targetDurationSec}s
                </span>
              </div>
              <div
                role="group"
                aria-label="Target Runtime"
                data-testid="runtime-selector"
                className="grid grid-cols-5 gap-1.5"
              >
                {DURATION_PRESETS.map((preset) => {
                  const active = project.targetDurationSec === preset.value;
                  const shortTag =
                    preset.value === 30
                      ? 'Hook'
                      : preset.value === 45
                        ? 'Story'
                        : preset.value === 60
                          ? 'Full'
                          : preset.value === 90
                            ? 'Deep'
                            : 'Long';
                  return (
                    <button
                      key={preset.value}
                      type="button"
                      data-testid={`runtime-btn-${preset.value}`}
                      aria-pressed={active}
                      onClick={() => onChangeDuration(preset.value)}
                      className={`py-2 px-1 rounded-lg border flex flex-col items-center justify-center leading-tight transition-colors cursor-pointer ${
                        active
                          ? 'bg-blue-600/20 border-blue-500 text-white'
                          : 'bg-[#080B12] border-[#1E2738] text-slate-400 hover:text-slate-200 hover:border-[#2E3C56]'
                      }`}
                    >
                      <span className="text-xs font-bold font-mono tabular-nums">{preset.value}s</span>
                      <span className="text-[10px] opacity-75 mt-0.5">{shortTag}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 3. Narrative Scope */}
            <div className="space-y-2">
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Narrative Scope
              </label>
              <div className="grid grid-cols-2 gap-2">
                {(['full_connected_system', 'single_pain_deep_dive'] as NarrativeScope[]).map(
                  (scopeKey) => {
                    const cfg = NARRATIVE_SCOPE_CONFIG[scopeKey];
                    const active = project.narrativeScope === scopeKey;
                    return (
                      <button
                        key={scopeKey}
                        type="button"
                        aria-pressed={active}
                        onClick={() => onChangeNarrativeScope(scopeKey)}
                        className={`p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                          active
                            ? 'bg-blue-600/15 border-blue-500 text-slate-100'
                            : 'bg-[#080B12] border-[#1E2738] text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        <div className="text-xs font-semibold">{cfg.label}</div>
                        <div className="text-[11px] text-slate-400 mt-0.5 line-clamp-1">
                          {scopeKey === 'full_connected_system'
                            ? 'All connected workflows'
                            : 'Deep-dive on 1 core pain'}
                        </div>
                      </button>
                    );
                  }
                )}
              </div>
            </div>

            {/* 4. Hook Style */}
            <div className="space-y-2">
              <label
                htmlFor="hook-style-select"
                className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400"
              >
                Opening Hook Style
              </label>
              <select
                id="hook-style-select"
                data-testid="hook-style-select"
                value={project.hookFramework}
                onChange={(e) => onChangeHookFramework(e.target.value as ViralHookFramework)}
                className="w-full h-10 px-3 rounded-lg bg-[#080B12] border border-[#243047] text-xs font-medium text-slate-100 focus:outline-none focus:border-blue-500 cursor-pointer"
              >
                {(Object.keys(VIRAL_HOOK_FRAMEWORKS) as ViralHookFramework[]).map((key) => (
                  <option key={key} value={key}>
                    {VIRAL_HOOK_FRAMEWORKS[key].label} — {VIRAL_HOOK_FRAMEWORKS[key].exampleFormula}
                  </option>
                ))}
              </select>
            </div>

            {/* 5. Look, Voice, Format & Cost-Optimized Omni Toggle */}
            <div className="grid grid-cols-2 gap-2.5 pt-3 border-t border-[#1A2232]">
              <div>
                <label
                  htmlFor="visual-style-select"
                  className="block text-[11px] text-slate-400 mb-1"
                >
                  Visual Direction
                </label>
                <select
                  id="visual-style-select"
                  value={project.visualDirection}
                  onChange={(e) =>
                    onSelectVisualDirection(e.target.value as VisualDirectionMode)
                  }
                  className="w-full h-9 px-2.5 rounded-lg bg-[#080B12] border border-[#243047] text-xs text-slate-100 focus:outline-none cursor-pointer"
                >
                  {(Object.keys(VISUAL_DIRECTION_CONFIG) as VisualDirectionMode[]).map((k) => (
                    <option key={k} value={k}>
                      {VISUAL_DIRECTION_CONFIG[k].label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="voice-vibe-select"
                  className="block text-[11px] text-slate-400 mb-1"
                >
                  Narrator Voice
                </label>
                <select
                  id="voice-vibe-select"
                  value={project.voiceVibe}
                  onChange={(e) =>
                    onUpdateProject((prev) => ({
                      ...prev,
                      voiceVibe: e.target.value as VoiceVibePreset,
                      voiceName: VOICE_VIBE_CONFIG[e.target.value as VoiceVibePreset].voiceName,
                    }))
                  }
                  className="w-full h-9 px-2.5 rounded-lg bg-[#080B12] border border-[#243047] text-xs text-slate-100 focus:outline-none cursor-pointer"
                >
                  {(Object.keys(VOICE_VIBE_CONFIG) as VoiceVibePreset[]).map((k) => (
                    <option key={k} value={k}>
                      {VOICE_VIBE_CONFIG[k].label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="aspect-ratio-select"
                  className="block text-[11px] text-slate-400 mb-1"
                >
                  Aspect Ratio
                </label>
                <select
                  id="aspect-ratio-select"
                  value={project.format.aspectRatio}
                  onChange={(e) => {
                    const nextAspect = e.target.value as AspectRatioPreset;
                    const dims =
                      nextAspect === '16:9'
                        ? { width: 1920, height: 1080 }
                        : nextAspect === '1:1'
                          ? { width: 1080, height: 1080 }
                          : { width: 1080, height: 1920 };
                    onUpdateProject((prev) => ({
                      ...prev,
                      format: { ...prev.format, aspectRatio: nextAspect, ...dims },
                    }));
                  }}
                  className="w-full h-9 px-2.5 rounded-lg bg-[#080B12] border border-[#243047] text-xs text-slate-100 focus:outline-none cursor-pointer"
                >
                  <option value="9:16">9:16 Reels / TikTok</option>
                  <option value="16:9">16:9 Landscape</option>
                  <option value="1:1">1:1 Square</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="omni-engine-select"
                  className="block text-[11px] text-slate-400 mb-1"
                >
                  Omni Video Engine
                </label>
                <select
                  id="omni-engine-select"
                  value={project.veoBrollClipCount > 0 ? '1' : '0'}
                  onChange={(e) => {
                    const val: 0 | 1 = Number(e.target.value) > 0 ? 1 : 0;
                    onUpdateProject((prev) => ({
                      ...prev,
                      veoBrollClipCount: val,
                    }));
                  }}
                  className="w-full h-9 px-2.5 rounded-lg bg-[#080B12] border border-[#243047] text-xs text-slate-100 focus:outline-none cursor-pointer"
                >
                  <option value="1">1 Multi-Shot Clip (~70% less cost)</option>
                  <option value="0">Stills Only (Lowest cost)</option>
                </select>
              </div>
            </div>

            {/* Live Upfront Spend Summary */}
            <div className="px-3 py-2.5 rounded-xl bg-[#09121B] border border-emerald-500/25 flex items-center gap-2 text-xs">
              <Film className="w-4 h-4 text-emerald-400 shrink-0" />
              <span className="text-slate-200 leading-snug">{costEstimate.summaryLabel}</span>
            </div>

            {/* Workspace Style Bible & M+/M- Learned Memory */}
            <div
              data-testid="style-bible-panel"
              className="rounded-xl bg-[#080B12] border border-[#1E2738] overflow-hidden"
            >
              <button
                type="button"
                data-testid="style-bible-toggle"
                aria-expanded={showStyleBible}
                onClick={() => setShowStyleBible((prev) => !prev)}
                className="w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-[#0E1422] transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <BookOpen className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  <span className="text-xs font-semibold text-slate-200">Workspace Style Bible</span>
                  <span className="text-[10px] font-mono text-slate-400 truncate">
                    {styleBible.lensFovDeg}° · {DIRECTIONAL_LIGHTING_PRESETS[styleBible.lightingPreset].shortLabel} · {styleBible.learnedRules.length} rules
                  </span>
                </div>
                <span className="text-[10px] font-mono text-sky-400 shrink-0">
                  {showStyleBible ? 'Hide' : 'Configure'}
                </span>
              </button>

              {showStyleBible && (
                <div className="px-3 pb-3 pt-2 border-t border-[#1A2232] space-y-3 text-xs">
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label htmlFor="sb-lighting" className="block text-[10px] text-slate-400 mb-1">
                        Lighting Source (6 Presets)
                      </label>
                      <select
                        id="sb-lighting"
                        data-testid="style-bible-lighting-select"
                        value={styleBible.lightingPreset}
                        onChange={(e) =>
                          persistStyleBible({
                            ...styleBible,
                            lightingPreset: e.target.value as DirectionalLightingPreset,
                          })
                        }
                        className="w-full h-8 px-2 rounded-lg bg-[#0D111A] border border-[#243047] text-[11px] text-slate-100 cursor-pointer"
                      >
                        {(Object.keys(DIRECTIONAL_LIGHTING_PRESETS) as DirectionalLightingPreset[]).map(
                          (key) => (
                            <option key={key} value={key}>
                              {DIRECTIONAL_LIGHTING_PRESETS[key].label}
                            </option>
                          )
                        )}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="sb-fov" className="block text-[10px] text-slate-400 mb-1">
                        Lens Optics FOV
                      </label>
                      <select
                        id="sb-fov"
                        data-testid="style-bible-fov-select"
                        value={String(styleBible.lensFovDeg)}
                        onChange={(e) =>
                          persistStyleBible({
                            ...styleBible,
                            lensFovDeg: Number(e.target.value) as LensFovPreset,
                          })
                        }
                        className="w-full h-8 px-2 rounded-lg bg-[#0D111A] border border-[#243047] text-[11px] text-slate-100 cursor-pointer"
                      >
                        {([84, 47, 29] as LensFovPreset[]).map((deg) => (
                          <option key={deg} value={deg}>
                            {LENS_FOV_PRESETS[deg].label} ({LENS_FOV_PRESETS[deg].mmEquivalent})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="sb-shutter" className="block text-[10px] text-slate-400 mb-1">
                        Shutter Blur / Silence Drop
                      </label>
                      <div className="flex gap-1.5">
                        <select
                          id="sb-shutter"
                          value={String(styleBible.shutterAngleDeg)}
                          onChange={(e) =>
                            persistStyleBible({
                              ...styleBible,
                              shutterAngleDeg: Number(e.target.value) as ShutterAnglePreset,
                            })
                          }
                          className="flex-1 h-8 px-1.5 rounded-lg bg-[#0D111A] border border-[#243047] text-[11px] font-mono text-slate-100 cursor-pointer"
                        >
                          <option value="180">180°</option>
                          <option value="240">240°</option>
                          <option value="0">Off</option>
                        </select>
                        <input
                          type="number"
                          min={0}
                          max={600}
                          step={20}
                          aria-label="Silence drop milliseconds before reveal"
                          value={styleBible.silenceDropMs}
                          onChange={(e) =>
                            persistStyleBible({
                              ...styleBible,
                              silenceDropMs: Math.max(0, Math.min(600, Number(e.target.value) || 0)),
                            })
                          }
                          className="w-16 h-8 px-1.5 rounded-lg bg-[#0D111A] border border-[#243047] text-[11px] font-mono text-slate-100"
                          title="Silence drop (ms) before key reveals"
                        />
                      </div>
                    </div>
                    <div>
                      <label htmlFor="sb-fps" className="block text-[10px] text-slate-400 mb-1">
                        Camera / Stepped Asset FPS
                      </label>
                      <select
                        id="sb-fps"
                        value={`${styleBible.cameraFps}/${styleBible.assetStepFps}`}
                        onChange={(e) => {
                          const [cam, step] = e.target.value.split('/').map(Number);
                          persistStyleBible({
                            ...styleBible,
                            cameraFps: cam === 30 ? 30 : 60,
                            assetStepFps: step === 12 ? 12 : step === 30 ? 30 : 24,
                          });
                        }}
                        className="w-full h-8 px-2 rounded-lg bg-[#0D111A] border border-[#243047] text-[11px] font-mono text-slate-100 cursor-pointer"
                      >
                        <option value="60/24">60fps cam / 24fps asset</option>
                        <option value="60/12">60fps cam / 12fps stepped</option>
                        <option value="30/24">30fps cam / 24fps asset</option>
                        <option value="30/30">30fps cam / 30fps sync</option>
                      </select>
                    </div>
                  </div>

                  {/* M+ / M- Learned Memory Rules */}
                  <div className="space-y-1.5 pt-2 border-t border-[#1A2232]">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        Learned Memory (M+ Keep / M- Avoid)
                      </span>
                      {styleBibleSavedNotice && (
                        <span className="text-[10px] text-emerald-400">{styleBibleSavedNotice}</span>
                      )}
                    </div>
                    <form onSubmit={handleAddStyleRule} className="flex gap-1.5">
                      <select
                        aria-label="Rule polarity"
                        data-testid="style-rule-polarity"
                        value={newRulePolarity}
                        onChange={(e) => setNewRulePolarity(e.target.value as 'M+' | 'M-')}
                        className="h-8 px-2 rounded-lg bg-[#0D111A] border border-[#243047] text-[11px] font-mono font-bold text-slate-100 cursor-pointer"
                      >
                        <option value="M+">M+</option>
                        <option value="M-">M-</option>
                      </select>
                      <input
                        type="text"
                        data-testid="style-rule-input"
                        value={newRuleText}
                        onChange={(e) => setNewRuleText(e.target.value)}
                        placeholder="Save a director or critic fix into workspace memory..."
                        className="flex-1 h-8 px-2.5 rounded-lg bg-[#0D111A] border border-[#243047] text-[11px] text-slate-100 placeholder:text-slate-500"
                      />
                      <button
                        type="submit"
                        data-testid="style-rule-add-btn"
                        className="h-8 px-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                        Save
                      </button>
                    </form>
                    <div className="space-y-1 max-h-28 overflow-y-auto">
                      {styleBible.learnedRules.map((item) => (
                        <div
                          key={item.id}
                          className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-[#0D111A] border border-[#1B2436] text-[11px]"
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className={`px-1 py-0.5 rounded font-mono text-[9px] font-bold shrink-0 ${
                                item.polarity === 'M+'
                                  ? 'bg-emerald-500/20 text-emerald-300'
                                  : 'bg-rose-500/20 text-rose-300'
                              }`}
                            >
                              {item.polarity}
                            </span>
                            <span className="text-slate-300 truncate">{item.rule}</span>
                          </div>
                          <button
                            type="button"
                            aria-label="Remove rule"
                            onClick={() => handleRemoveStyleRule(item.id)}
                            className="text-slate-500 hover:text-rose-300 p-0.5 cursor-pointer shrink-0"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* RIGHT COLUMN: AI Creative Co-Director & Clickable Story Angles */}
          <div className="lg:col-span-7 rounded-2xl bg-[#0D111A] border border-[#1E2738] p-4 sm:p-5 flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-sky-400" />
                <h2 className="text-sm font-semibold text-slate-100">
                  AI Creative Co-Director
                </h2>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="preflight-interview-toggle"
                  aria-pressed={showPreFlight}
                  onClick={() => setShowPreFlight((prev) => !prev)}
                  className={`h-9 px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                    showPreFlight || preFlightLocked
                      ? 'bg-emerald-600/20 border-emerald-500/50 text-emerald-200'
                      : 'bg-[#151D2B] hover:bg-[#1E293D] border-[#28354D] text-slate-200'
                  }`}
                >
                  <ClipboardList className="w-3.5 h-3.5 text-emerald-400" />
                  {preFlightLocked ? 'Beat Table Locked' : 'Pre-Flight Interview'}
                </button>
                <button
                  type="button"
                  disabled={isPitching}
                  onClick={() => void handlePitchFreshAngles()}
                  className="h-9 px-3 rounded-lg bg-[#151D2B] hover:bg-[#1E293D] disabled:opacity-50 border border-[#28354D] text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {isPitching ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5 text-emerald-400" />
                  )}
                  Pitch 4 Fresh Angles
                </button>
              </div>
            </div>

            {/* 4-Question Pre-Flight Interview (Locks Beat Table Before Full Generation) */}
            {showPreFlight && (
              <div
                data-testid="preflight-interview-panel"
                className="rounded-xl bg-[#080B12] border border-emerald-500/35 p-3.5 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-emerald-200">
                      4-Question Pre-Flight Interview
                    </div>
                    <p className="text-[11px] text-slate-400">
                      Lock your hook, mood, focal moment, and narrator pace into a verified beat table before compiling.
                    </p>
                  </div>
                  {preFlightLocked && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-mono text-emerald-300">
                      <Check className="w-3 h-3" />
                      Locked
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <div>
                    <label htmlFor="pf-hook" className="block text-[10px] text-slate-400 mb-1">
                      1. Opening Hook Angle
                    </label>
                    <input
                      id="pf-hook"
                      data-testid="preflight-hook-input"
                      type="text"
                      value={preFlightAnswers.hookAngle}
                      onChange={(e) => {
                        setPreFlightLocked(false);
                        setPreFlightAnswers((p) => ({ ...p, hookAngle: e.target.value }));
                      }}
                      className="w-full h-9 px-2.5 rounded-lg bg-[#0D111A] border border-[#243047] text-xs text-slate-100"
                    />
                  </div>
                  <div>
                    <label htmlFor="pf-mood" className="block text-[10px] text-slate-400 mb-1">
                      2. Target Mood / Style Preset
                    </label>
                    <select
                      id="pf-mood"
                      data-testid="preflight-mood-select"
                      value={preFlightAnswers.targetMood}
                      onChange={(e) => {
                        setPreFlightLocked(false);
                        setPreFlightAnswers((p) => ({
                          ...p,
                          targetMood: e.target.value as VisualDirectionMode,
                        }));
                      }}
                      className="w-full h-9 px-2.5 rounded-lg bg-[#0D111A] border border-[#243047] text-xs text-slate-100 cursor-pointer"
                    >
                      {(Object.keys(VISUAL_DIRECTION_CONFIG) as VisualDirectionMode[]).map((k) => (
                        <option key={k} value={k}>
                          {VISUAL_DIRECTION_CONFIG[k].label} ({VISUAL_DIRECTION_CONFIG[k].inspiration})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="pf-focal" className="block text-[10px] text-slate-400 mb-1">
                      3. Focal Product Moment
                    </label>
                    <select
                      id="pf-focal"
                      data-testid="preflight-focal-select"
                      value={preFlightAnswers.focalProductMoment}
                      onChange={(e) => {
                        setPreFlightLocked(false);
                        setPreFlightAnswers((p) => ({ ...p, focalProductMoment: e.target.value }));
                      }}
                      className="w-full h-9 px-2.5 rounded-lg bg-[#0D111A] border border-[#243047] text-xs text-slate-100 cursor-pointer"
                    >
                      {workspace.connectedFeaturesList.map((feat) => (
                        <option key={feat.id} value={feat.title}>
                          {feat.title}
                        </option>
                      ))}
                      {workspace.connectedFeaturesList.length === 0 && (
                        <option value={`${workspace.productName} live workflow`}>
                          {workspace.productName} live workflow
                        </option>
                      )}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="pf-pace" className="block text-[10px] text-slate-400 mb-1">
                      4. Narrator Pace
                    </label>
                    <select
                      id="pf-pace"
                      data-testid="preflight-pace-select"
                      value={preFlightAnswers.narratorPace}
                      onChange={(e) => {
                        setPreFlightLocked(false);
                        setPreFlightAnswers((p) => ({
                          ...p,
                          narratorPace: e.target.value as PreFlightInterviewAnswers['narratorPace'],
                        }));
                      }}
                      className="w-full h-9 px-2.5 rounded-lg bg-[#0D111A] border border-[#243047] text-xs text-slate-100 cursor-pointer"
                    >
                      <option value="measured_warm">Measured & Warm (2.5s beats)</option>
                      <option value="crisp_modern">Crisp Modern (2.1s beats)</option>
                      <option value="rapid_kinetic">Rapid Kinetic (1.8s beats)</option>
                    </select>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] text-slate-400">
                    {activeBlueprint && preFlightLocked
                      ? `${activeBlueprint.scenes.length} beats locked · ready for full production`
                      : 'Locking generates a deterministic 4-act beat table before rendering.'}
                  </span>
                  <button
                    type="button"
                    data-testid="preflight-lock-btn"
                    onClick={handleLockPreFlightBeatTable}
                    className="h-8 px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer shrink-0"
                  >
                    {preFlightLocked ? 'Re-Lock Beat Table' : 'Lock Beat Table'}
                  </button>
                </div>

                {preFlightLocked && activeBlueprint && (
                  <div
                    data-testid="preflight-locked-table"
                    className="rounded-lg bg-[#0D111A] border border-[#1E2738] divide-y divide-[#1A2232] text-[11px]"
                  >
                    {activeBlueprint.scenes.map((sc) => (
                      <div key={sc.sceneNumber} className="px-2.5 py-1.5 flex items-center justify-between gap-2">
                        <span className="font-mono text-emerald-400 uppercase shrink-0">
                          B{sc.sceneNumber} · {sc.beatRole}
                        </span>
                        <span className="text-slate-200 truncate flex-1">{sc.headline}</span>
                        <span className="font-mono text-slate-400 shrink-0">{sc.durationSec}s</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {pitchError && (
              <div className="px-3 py-2 rounded-lg bg-red-950/40 border border-red-500/35 text-xs text-red-200">
                {pitchError}
              </div>
            )}

            {/* 4 Clickable Story Angles */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {concepts.slice(0, 4).map((card) => {
                const isSelected = selectedConceptId === card.id;
                return (
                  <button
                    key={card.id}
                    type="button"
                    onClick={() => handleSelectConcept(card)}
                    className={`p-3 rounded-xl border text-left transition-colors cursor-pointer space-y-1 ${
                      isSelected
                        ? 'bg-blue-600/15 border-blue-500'
                        : 'bg-[#080B12] border-[#1E2738] hover:border-[#31415E]'
                    }`}
                  >
                    <div className="text-[11px] font-medium text-emerald-400 truncate">
                      {card.audienceDoor}
                    </div>
                    <div className="text-xs font-semibold text-slate-100 line-clamp-1">
                      {card.title}
                    </div>
                    <p className="text-[11px] text-slate-400 line-clamp-2 leading-relaxed">
                      {card.hookLine}
                    </p>
                  </button>
                );
              })}
            </div>

            {/* Co-Director Chat Thread */}
            <div className="rounded-xl bg-[#080B12] border border-[#1B2436] p-3 space-y-2.5 max-h-56 overflow-y-auto">
              {chatMessages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[88%] px-3 py-2 rounded-xl text-xs leading-relaxed ${
                      msg.role === 'user'
                        ? 'bg-blue-600 text-white'
                        : 'bg-[#121927] border border-[#22304A] text-slate-200'
                    }`}
                  >
                    {msg.text}
                  </div>
                </div>
              ))}
              {isChatting && (
                <div className="flex items-center gap-2 text-xs text-slate-400 px-1">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" />
                  Refining story angle...
                </div>
              )}
            </div>

            {/* Co-Director Note Input */}
            <form onSubmit={handleSendChat} className="flex gap-2">
              <input
                type="text"
                data-testid="codirector-chat-input"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Tell the Co-Director how to sharpen the hook, pacing, or story..."
                className="flex-1 h-11 px-3.5 rounded-xl bg-[#080B12] border border-[#243047] text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
              />
              <button
                type="submit"
                disabled={isChatting || !chatInput.trim()}
                aria-label="Send direction note"
                className="h-11 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-45 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
                Send
              </button>
            </form>
          </div>
        </div>
      </div>
    </section>
  );
};
