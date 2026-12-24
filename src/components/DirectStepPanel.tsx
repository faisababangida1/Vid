import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Film,
  Loader2,
  MessageSquare,
  RefreshCw,
  Send,
  Sparkles,
} from 'lucide-react';
import {
  CONTENT_MODE_CONFIG,
  DURATION_PRESETS,
  NARRATIVE_SCOPE_CONFIG,
  VIRAL_HOOK_FRAMEWORKS,
  VISUAL_DIRECTION_CONFIG,
  VOICE_VIBE_CONFIG,
  type AspectRatioPreset,
  type BrandProfile,
  type CompanyWorkspace,
  type ContentMode,
  type NarrativeScope,
  type StrategistBlueprint,
  type StrategistChatMessage,
  type StrategistConceptCard,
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
    setPitchError(null);
    setChatMessages([
      {
        id: `welcome-${workspace.id}-${workspaceEpoch}`,
        role: 'strategist',
        text: `Switched to ${workspace.productName} (${workspace.domain}). Choose your mode, runtime, and story angle or type a creative note below.`,
      },
    ]);
  }, [workspaceEpoch, workspace.id, workspace.productName, workspace.domain]);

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
          </div>

          {/* RIGHT COLUMN: AI Creative Co-Director & Clickable Story Angles */}
          <div className="lg:col-span-7 rounded-2xl bg-[#0D111A] border border-[#1E2738] p-4 sm:p-5 flex flex-col gap-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-sky-400" />
                <h2 className="text-sm font-semibold text-slate-100">
                  AI Creative Co-Director
                </h2>
              </div>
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
