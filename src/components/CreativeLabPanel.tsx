import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Film,
  Image as ImageIcon,
  Lightbulb,
  Loader2,
  MessageSquare,
  RefreshCw,
  Send,
  Smartphone,
  Sparkles,
  Volume2,
} from 'lucide-react';
import {
  CONTENT_MODE_CONFIG,
  DURATION_PRESETS,
  NARRATIVE_SCOPE_CONFIG,
  VIRAL_HOOK_FRAMEWORKS,
  type BrandProfile,
  type CompanyWorkspace,
  type ContentMixCategory,
  type ContentMode,
  type HybridVisualTag,
  type NarrativeScope,
  type SfxTriggerType,
  type StrategistBlueprint,
  type StrategistChatMessage,
  type StrategistConceptCard,
  type TargetDurationSec,
  type ViralHookFramework,
  type VisualDirectionMode,
} from '../types/trailer';
import { DEFAULT_NGURU_STRATEGIST_CONCEPTS } from '../presets/nguruPreset';
import {
  buildCleanDisplayText,
  buildSpokenTtsScript,
  cleanPublicDomain,
} from '../engine/brandUtils';
import { safeFetchJson } from '../utils/safeFetchJson';

interface CreativeLabPanelProps {
  brand: BrandProfile;
  workspace: CompanyWorkspace;
  visualDirection: VisualDirectionMode;
  targetDurationSec: TargetDurationSec;
  contentMode: ContentMode;
  narrativeScope: NarrativeScope;
  hookFramework: ViralHookFramework;
  organicCommentKeyword: string;
  isProducing: boolean;
  workspaceEpoch?: number;
  onChangeContentMode: (mode: ContentMode) => void;
  onChangeDuration: (durationSec: TargetDurationSec) => void;
  onChangeNarrativeScope: (scope: NarrativeScope) => void;
  onChangeHookFramework: (framework: ViralHookFramework) => void;
  onChangeOrganicKeyword: (keyword: string) => void;
  onAdoptConcept: (params: {
    visualDirection: VisualDirectionMode;
    creativePrompt: string;
  }) => void;
  onProduceBlueprint: (blueprint: StrategistBlueprint) => Promise<void>;
}

const MIX_BADGE_STYLES: Record<ContentMixCategory, string> = {
  empathy_60: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
  awe_25: 'bg-sky-500/15 text-sky-300 border-sky-500/35',
  contrarian_15: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
};

const VISUAL_TAG_STYLES: Record<
  HybridVisualTag,
  { badgeClass: string; shortLabel: string }
> = {
  'OMNI LIVE VIDEO': {
    badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
    shortLabel: 'OMNI VIDEO',
  },
  'REAL PHONE UI': {
    badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-500/35',
    shortLabel: 'UI SCREEN',
  },
  'EDITORIAL MOTION': {
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
    shortLabel: 'MOTION GFX',
  },
};

const SOUND_CUE_OPTIONS: Array<{ value: SfxTriggerType; label: string }> = [
  { value: 'paper_rustle', label: 'Paper rustle' },
  { value: 'camera_shutter', label: 'Camera shutter' },
  { value: 'notification_ping', label: 'Alert ping' },
  { value: 'soft_click', label: 'UI click' },
  { value: 'whoosh', label: 'Soft whoosh' },
  { value: 'bass_drop', label: 'Bass drop' },
  { value: 'chime', label: 'Success chime' },
];

const VISUAL_TAG_CYCLE: HybridVisualTag[] = [
  'OMNI LIVE VIDEO',
  'REAL PHONE UI',
  'EDITORIAL MOTION',
];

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

  const pains = ws.corePainPoints.length > 0 ? ws.corePainPoints : ['Manual handoffs create daily bottlenecks'];
  const features = ws.connectedFeaturesList.length > 0
    ? ws.connectedFeaturesList
    : [{ id: 'f1', tag: 'core_workflow', title: 'Connected Workflow', summary: 'Eliminates manual chasing.' }];
  const commentKw = ws.defaultCTAs.commentKeyword || 'GUIDE';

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
      audienceDoor: ws.audienceProfile.slice(0, 38),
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
              ? `${ws.defaultCTAs.organicCommentCta} Explore ${name} at ${domain}.`
              : `${ws.defaultCTAs.directProductCta}`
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

function buildProactiveGreeting(
  ws: CompanyWorkspace,
  contentMode: ContentMode,
  targetDurationSec: TargetDurationSec
): StrategistChatMessage {
  const modeLabel = CONTENT_MODE_CONFIG[contentMode].label;
  return {
    id: `greeting-${ws.id}-${contentMode}`,
    role: 'strategist',
    text: `Co-directing ${ws.productName} (${ws.domain}) in ${modeLabel} (${targetDurationSec}s). Choose a Viral Hook below, pick a story card, or chat to build a 1.5s–2.5s micro-cut Scene Plan before spending video credits.`,
  };
}

export const CreativeLabPanel: React.FC<CreativeLabPanelProps> = ({
  brand,
  workspace,
  visualDirection,
  targetDurationSec,
  contentMode,
  narrativeScope,
  hookFramework,
  organicCommentKeyword,
  isProducing,
  workspaceEpoch = 0,
  onChangeContentMode,
  onChangeDuration,
  onChangeNarrativeScope,
  onChangeHookFramework,
  onChangeOrganicKeyword,
  onAdoptConcept,
  onProduceBlueprint,
}) => {
  const seededConcepts = useMemo(
    () => adaptDefaultConceptsForWorkspace(brand, workspace, contentMode),
    [brand, workspace, contentMode]
  );

  const [isOpen, setIsOpen] = useState(true);
  const [pitchedConcepts, setPitchedConcepts] = useState<StrategistConceptCard[] | null>(null);
  const [isPitching, setIsPitching] = useState(false);
  const [pitchError, setPitchError] = useState<string | null>(null);

  const concepts = pitchedConcepts && pitchedConcepts.length > 0 ? pitchedConcepts : seededConcepts;

  const [selectedConceptId, setSelectedConceptId] = useState<string | null>(null);
  const [activeBlueprint, setActiveBlueprint] = useState<StrategistBlueprint | null>(null);
  const [showSceneLines, setShowSceneLines] = useState<boolean>(true);

  const [chatMessages, setChatMessages] = useState<StrategistChatMessage[]>(() => [
    buildProactiveGreeting(workspace, contentMode, targetDurationSec),
  ]);
  const [chatInput, setChatInput] = useState('');
  const [isChatting, setIsChatting] = useState(false);

  const prevWorkspaceEpochRef = useRef<number>(workspaceEpoch);
  const prevWorkspaceIdRef = useRef<string>(workspace.id);
  const wsRef = useRef<CompanyWorkspace>(workspace);
  wsRef.current = workspace;

  // Reset Co-Director state cleanly when workspaceEpoch increments OR active brand workspace switches
  useEffect(() => {
    if (
      workspaceEpoch === prevWorkspaceEpochRef.current &&
      workspace.id === prevWorkspaceIdRef.current
    ) {
      return;
    }
    prevWorkspaceEpochRef.current = workspaceEpoch;
    prevWorkspaceIdRef.current = workspace.id;
    setPitchedConcepts(null);
    setSelectedConceptId(null);
    setActiveBlueprint(null);
    setChatMessages([buildProactiveGreeting(wsRef.current, contentMode, targetDurationSec)]);
    setChatInput('');
    setPitchError(null);
  }, [workspaceEpoch, workspace.id, contentMode, targetDurationSec]);

  // Keep the untouched initial greeting bubble aligned with the live Content Mode & Duration
  useEffect(() => {
    setChatMessages((prev) => {
      if (prev.length === 1 && prev[0].role === 'strategist' && prev[0].id.startsWith('greeting-')) {
        return [buildProactiveGreeting(wsRef.current, contentMode, targetDurationSec)];
      }
      return prev;
    });
  }, [contentMode, targetDurationSec]);

  const handlePitchFreshIdeas = async () => {
    setIsPitching(true);
    setPitchError(null);
    const previousTitles = concepts.map((c) => c.title);

    const res = await safeFetchJson<{
      concepts?: StrategistConceptCard[];
      error?: string;
    }>('/api/strategist-pitch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workspace,
        contentMode,
        narrativeScope,
        hookFramework,
        targetDurationSec,
        organicCommentKeyword,
        brand: {
          productName: brand.productName,
          url: brand.url,
          publicDomain: cleanPublicDomain(brand.publicDomain || brand.url, workspace.domain),
          tagline: brand.tagline,
          deepContext: brand.deepContext,
        },
        previousTitles,
      }),
    });

    if (res.ok && res.data?.concepts && res.data.concepts.length >= 3) {
      setPitchedConcepts(res.data.concepts);
      setSelectedConceptId(null);
    } else {
      setPitchError(res.error || 'Could not pitch fresh concepts right now.');
    }
    setIsPitching(false);
  };

  const handleSelectConcept = (card: StrategistConceptCard) => {
    setSelectedConceptId(card.id);
    setActiveBlueprint(card.blueprint);
    setShowSceneLines(true);
    onAdoptConcept({
      visualDirection: card.visualDirection,
      creativePrompt: card.creativePrompt,
    });
    setChatMessages((prev) => [
      ...prev.slice(-2),
      {
        id: `msg-${Date.now()}`,
        role: 'strategist',
        text: `Loaded "${card.title}" (${card.blueprint.scenes.length} beats, ${CONTENT_MODE_CONFIG[contentMode].label}). Refine via chat or tap Approve & Produce Hybrid Video.`,
        blueprint: card.blueprint,
      },
    ]);
  };

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = chatInput.trim();
    if (!trimmed || isChatting) return;

    const userMsg: StrategistChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      text: trimmed,
    };
    const nextHistory = [...chatMessages, userMsg];
    setChatMessages(nextHistory);
    setChatInput('');
    setIsChatting(true);
    setPitchError(null);

    const res = await safeFetchJson<{
      replyText?: string;
      reply?: string;
      blueprint?: StrategistBlueprint;
      creativePrompt?: string;
      error?: string;
    }>('/api/strategist-chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userMessage: trimmed,
        workspace,
        contentMode,
        narrativeScope,
        hookFramework,
        organicCommentKeyword,
        brand: {
          productName: brand.productName,
          url: brand.url,
          publicDomain: cleanPublicDomain(brand.publicDomain || brand.url, workspace.domain),
          tagline: brand.tagline,
          deepContext: brand.deepContext,
        },
        currentBlueprint: activeBlueprint,
        visualDirection: activeBlueprint?.visualDirection || visualDirection,
        targetDurationSec,
        history: nextHistory.slice(-6).map((m) => ({
          role: m.role,
          text: m.text,
        })),
      }),
    });

    if (res.ok && res.data?.blueprint) {
      const updatedBp = res.data.blueprint;
      setActiveBlueprint(updatedBp);
      setShowSceneLines(true);
      onAdoptConcept({
        visualDirection: updatedBp.visualDirection,
        creativePrompt:
          res.data.creativePrompt ||
          `${updatedBp.title}: ${updatedBp.hookLine}. ${updatedBp.emotionalAngle}`,
      });
      setChatMessages((prev) => [
        ...prev,
        {
          id: `strat-${Date.now()}`,
          role: 'strategist',
          text:
            res.data?.replyText ||
            res.data?.reply ||
            'Updated the hybrid micro-cut Scene Plan. Review any beat below and tap Approve & Produce Hybrid Video.',
          blueprint: updatedBp,
        },
      ]);
    } else {
      setChatMessages((prev) => [
        ...prev,
        {
          id: `strat-err-${Date.now()}`,
          role: 'strategist',
          text:
            res.error ||
            'Co-Director could not refine the scene plan right now. You can edit any beat directly below.',
        },
      ]);
    }
    setIsChatting(false);
  };

  const totalPlanDuration = activeBlueprint
    ? activeBlueprint.scenes.reduce((acc, s) => acc + (s.durationSec || 2.1), 0)
    : 0;

  return (
    <section
      aria-label="AI Creative Co-Director"
      className="rounded-xl bg-[#090C12] border border-[#222D42] overflow-hidden"
    >
      {/* Top Bar */}
      <div className="px-3 py-2.5 bg-[#101622] border-b border-[#1E2738] flex items-center justify-between gap-2">
        <button
          type="button"
          aria-expanded={isOpen}
          onClick={() => setIsOpen((v) => !v)}
          className="flex items-center gap-1.5 text-left min-w-0 cursor-pointer"
        >
          <Lightbulb className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span className="text-xs font-semibold text-slate-100 whitespace-nowrap">
            AI Creative Co-Director
          </span>
          {isOpen ? (
            <ChevronUp className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          )}
        </button>

        <button
          type="button"
          disabled={isPitching || isProducing}
          onClick={() => void handlePitchFreshIdeas()}
          className="px-2.5 py-1 rounded-md bg-[#182235] hover:bg-[#202D46] disabled:opacity-50 border border-[#2C3B59] text-[11px] font-medium text-slate-200 flex items-center gap-1 transition-colors cursor-pointer shrink-0"
        >
          {isPitching ? (
            <Loader2 className="w-3 h-3 animate-spin text-blue-400" />
          ) : (
            <RefreshCw className="w-3 h-3 text-blue-400" />
          )}
          <span>Pitch Ideas</span>
        </button>
      </div>

      {isOpen && (
        <div className="p-3 space-y-3">
          {/* 1. Content Mode Toggle: Organic Story vs Product Showcase */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Content Strategy Mode
              </span>
              <span className="text-[10px] text-emerald-300 truncate max-w-[190px]">
                {contentMode === 'organic_value_story' ? '85% Value · 15% Soft Mention' : 'Direct Explainer'}
              </span>
            </div>
            <div
              role="group"
              aria-label="Co-Director Content Mode"
              data-testid="codirector-content-mode-toggle"
              className="grid grid-cols-2 gap-1.5 bg-[#06090F] p-1 rounded-lg border border-[#1E2738]"
            >
              {(['organic_value_story', 'product_showcase'] as ContentMode[]).map((mode) => {
                const active = contentMode === mode;
                const cfg = CONTENT_MODE_CONFIG[mode];
                return (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onChangeContentMode(mode)}
                    className={`px-2 py-1.5 rounded-md text-left transition-colors cursor-pointer ${
                      active
                        ? mode === 'organic_value_story'
                          ? 'bg-emerald-600 text-white'
                          : 'bg-blue-600 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <div className="text-[11px] font-semibold leading-tight">{cfg.shortLabel}</div>
                    <div className="text-[9px] opacity-80 truncate">{cfg.description}</div>
                  </button>
                );
              })}
            </div>

            {contentMode === 'organic_value_story' && (
              <div className="flex items-center gap-2 pt-0.5">
                <label
                  htmlFor="codirector-comment-keyword"
                  className="text-[10px] text-slate-400 whitespace-nowrap"
                >
                  Comment CTA Keyword:
                </label>
                <input
                  id="codirector-comment-keyword"
                  type="text"
                  value={organicCommentKeyword}
                  onChange={(e) => onChangeOrganicKeyword(e.target.value)}
                  placeholder="SCHOOL"
                  className="flex-1 px-2 py-1 rounded bg-[#0D121C] border border-emerald-500/35 text-[11px] font-mono text-emerald-300 focus:outline-none focus:border-emerald-400"
                />
              </div>
            )}
          </div>

          {/* 2. Runtime (30s–120s) + Narrative Scope */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Runtime &amp; Scope
              </span>
              <div
                role="group"
                aria-label="Narrative scope"
                className="flex items-center gap-1"
              >
                {(['full_connected_system', 'single_pain_deep_dive'] as NarrativeScope[]).map(
                  (scope) => {
                    const active = narrativeScope === scope;
                    return (
                      <button
                        key={scope}
                        type="button"
                        aria-pressed={active}
                        onClick={() => onChangeNarrativeScope(scope)}
                        className={`px-2 py-0.5 rounded text-[10px] font-medium border transition-colors cursor-pointer ${
                          active
                            ? 'bg-sky-500/20 border-sky-400/60 text-sky-200'
                            : 'bg-[#0D121B] border-[#1F293B] text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {NARRATIVE_SCOPE_CONFIG[scope].shortLabel}
                      </button>
                    );
                  }
                )}
              </div>
            </div>

            <div
              role="group"
              aria-label="Co-Director duration selector"
              className="grid grid-cols-5 gap-1 bg-[#06090F] p-1 rounded-lg border border-[#1E2738]"
            >
              {DURATION_PRESETS.map((preset) => {
                const active = targetDurationSec === preset.value;
                return (
                  <button
                    key={preset.value}
                    type="button"
                    aria-pressed={active}
                    title={preset.label}
                    onClick={() => onChangeDuration(preset.value)}
                    className={`py-1 rounded text-[11px] font-mono tabular-nums font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      active ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {preset.value}s
                  </button>
                );
              })}
            </div>
          </div>

          {/* 3. 6 Selectable Viral Hook Frameworks */}
          <div className="space-y-1">
            <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Viral Hook Framework
            </span>
            <div
              role="group"
              aria-label="Viral Hook Frameworks"
              data-testid="viral-hook-frameworks"
              className="grid grid-cols-2 gap-1"
            >
              {(Object.keys(VIRAL_HOOK_FRAMEWORKS) as ViralHookFramework[]).map((fwId) => {
                const fw = VIRAL_HOOK_FRAMEWORKS[fwId];
                const active = hookFramework === fwId;
                return (
                  <button
                    key={fwId}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onChangeHookFramework(fwId)}
                    className={`px-2 py-1.5 rounded-md border text-left transition-colors cursor-pointer ${
                      active
                        ? 'bg-amber-500/15 border-amber-400/60 text-amber-100'
                        : 'bg-[#0D121B] border-[#1D2636] text-slate-300 hover:border-slate-500'
                    }`}
                  >
                    <div className="text-[10px] font-semibold leading-tight truncate">
                      {fw.shortLabel}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Proactive Co-Director Greeting & Chat Thread */}
          {chatMessages.length > 0 && (
            <div
              data-testid="codirector-chat-thread"
              className="max-h-24 overflow-y-auto space-y-1.5 pr-0.5"
            >
              {chatMessages.slice(-4).map((msg) => (
                <div
                  key={msg.id}
                  className={`text-[11px] leading-snug rounded-lg px-2.5 py-2 ${
                    msg.role === 'user'
                      ? 'bg-blue-600/20 border border-blue-500/30 text-blue-100 ml-4'
                      : 'bg-[#121927] border border-[#1F2B40] text-slate-200 mr-1'
                  }`}
                >
                  {msg.text}
                </div>
              ))}
            </div>
          )}

          {/* 4 Clickable Story Angles */}
          <div
            role="group"
            aria-label="Co-Director story angles"
            className="space-y-1.5 max-h-[188px] overflow-y-auto pr-0.5"
          >
            {concepts.map((card) => {
              const isSelected = selectedConceptId === card.id;
              const badgeStyle =
                MIX_BADGE_STYLES[card.mixCategory] || MIX_BADGE_STYLES.empathy_60;
              return (
                <button
                  key={card.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => handleSelectConcept(card)}
                  className={`w-full p-2.5 rounded-lg border text-left transition-colors cursor-pointer space-y-1 ${
                    isSelected
                      ? 'bg-blue-600/15 border-blue-500 text-white'
                      : 'bg-[#0D121B] border-[#1D2636] hover:border-slate-500 text-slate-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span
                      className={`px-1.5 py-0.5 rounded border text-[9px] font-semibold tracking-tight whitespace-nowrap shrink-0 ${badgeStyle}`}
                    >
                      {card.mixBadge}
                    </span>
                    <span className="text-[10px] text-slate-400 truncate">
                      {card.audienceDoor}
                    </span>
                  </div>
                  <div className="text-xs font-semibold leading-snug text-slate-100">
                    {card.title}
                  </div>
                  <div className="text-[11px] text-slate-400 leading-snug line-clamp-2">
                    {card.hookLine}
                  </div>
                </button>
              );
            })}
          </div>

          {pitchError && (
            <p className="text-[11px] text-amber-300 leading-snug">{pitchError}</p>
          )}

          {/* Interactive Co-Director Multi-Turn Chat Input */}
          <form onSubmit={(e) => void handleSendChat(e)} className="space-y-2">
            <label htmlFor="creative-lab-chat-input" className="sr-only">
              Chat with AI Creative Co-Director
            </label>
            <div className="flex items-center gap-1.5">
              <div className="relative flex-1 min-w-0">
                <MessageSquare className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="creative-lab-chat-input"
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder={
                    activeBlueprint
                      ? 'Refine hook, rhythm, or beats with Co-Director...'
                      : `Pitch a ${targetDurationSec}s ${workspace.productName} angle...`
                  }
                  className="w-full pl-8 pr-2.5 py-1.5 bg-[#0D121B] border border-[#232E42] rounded-lg text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                />
              </div>
              <button
                type="submit"
                disabled={isChatting || !chatInput.trim()}
                aria-label="Send message to AI Creative Co-Director"
                className="px-2.5 py-1.5 rounded-lg bg-[#172133] hover:bg-[#1F2D46] disabled:opacity-45 border border-[#2B3B58] text-xs font-medium text-slate-200 flex items-center gap-1 cursor-pointer shrink-0"
              >
                {isChatting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-400" />
                ) : (
                  <Send className="w-3.5 h-3.5 text-blue-400" />
                )}
              </button>
            </div>
          </form>

          {/* Editable Pre-Production Hybrid Scene Plan */}
          {activeBlueprint && (
            <div
              data-testid="codirector-scene-plan"
              className="p-2.5 rounded-lg bg-[#0D131F] border border-blue-500/35 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-100 truncate">
                  Scene Plan · {activeBlueprint.scenes.length} beats (~{totalPlanDuration.toFixed(0)}s)
                </span>
                <button
                  type="button"
                  aria-expanded={showSceneLines}
                  onClick={() => setShowSceneLines((s) => !s)}
                  className="text-[11px] text-blue-400 hover:text-blue-300 font-medium cursor-pointer shrink-0"
                >
                  {showSceneLines ? 'Collapse Plan' : 'Edit Scene Plan'}
                </button>
              </div>

              {showSceneLines && (
                <div className="space-y-2 max-h-56 overflow-y-auto pr-0.5">
                  {activeBlueprint.scenes.map((sc, idx) => {
                    const tag: HybridVisualTag =
                      sc.visualTag ||
                      (idx === 0
                        ? 'OMNI LIVE VIDEO'
                        : idx === activeBlueprint.scenes.length - 1
                          ? 'EDITORIAL MOTION'
                          : 'REAL PHONE UI');
                    const tagStyle = VISUAL_TAG_STYLES[tag] || VISUAL_TAG_STYLES['EDITORIAL MOTION'];
                    const cleanDomain = cleanPublicDomain(
                      brand.publicDomain || brand.url,
                      workspace.domain
                    );
                    const speechOpts = {
                      productName: workspace.productName,
                      spokenPronunciation: workspace.spokenPronunciation,
                    };
                    return (
                      <div
                        key={`bp-sc-${sc.sceneNumber}-${idx}`}
                        className="p-2 rounded-lg bg-[#090C12] border border-[#1E2738] space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-1.5 flex-wrap">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] font-mono text-slate-400">
                              B{idx + 1} · {(sc.durationSec || 2.1).toFixed(1)}s
                            </span>
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => {
                                if (idx === 0) return;
                                const nextTag =
                                  VISUAL_TAG_CYCLE[
                                    (VISUAL_TAG_CYCLE.indexOf(tag) + 1) % VISUAL_TAG_CYCLE.length
                                  ];
                                setActiveBlueprint((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        scenes: prev.scenes.map((item, i) =>
                                          i === idx ? { ...item, visualTag: nextTag } : item
                                        ),
                                      }
                                    : prev
                                );
                              }}
                              className={`px-1.5 py-0.5 rounded border text-[9px] font-semibold flex items-center gap-1 cursor-pointer disabled:cursor-default ${tagStyle.badgeClass}`}
                            >
                              {tag === 'OMNI LIVE VIDEO' ? (
                                <Film className="w-2.5 h-2.5" />
                              ) : tag === 'REAL PHONE UI' ? (
                                <Smartphone className="w-2.5 h-2.5" />
                              ) : (
                                <ImageIcon className="w-2.5 h-2.5" />
                              )}
                              <span>{tagStyle.shortLabel}</span>
                            </button>
                          </div>

                          <div className="flex items-center gap-1">
                            <Volume2 className="w-2.5 h-2.5 text-slate-500" />
                            <select
                              aria-label={`Beat ${idx + 1} foley cue`}
                              value={sc.soundCue || 'whoosh'}
                              onChange={(e) => {
                                const nextCue = e.target.value as SfxTriggerType;
                                setActiveBlueprint((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        scenes: prev.scenes.map((item, i) =>
                                          i === idx ? { ...item, soundCue: nextCue } : item
                                        ),
                                      }
                                    : prev
                                );
                              }}
                              className="bg-[#0F1521] border border-[#232E42] rounded px-1 py-0.5 text-[9px] text-slate-300 focus:outline-none"
                            >
                              {SOUND_CUE_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        <div className="space-y-1">
                          <input
                            type="text"
                            aria-label={`Beat ${idx + 1} on-screen text`}
                            value={sc.displayText || sc.headline}
                            onChange={(e) => {
                              const nextDisplay = e.target.value;
                              setActiveBlueprint((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      scenes: prev.scenes.map((item, i) =>
                                        i === idx
                                          ? {
                                              ...item,
                                              headline: nextDisplay,
                                              displayText: nextDisplay,
                                            }
                                          : item
                                      ),
                                    }
                                  : prev
                              );
                            }}
                            placeholder="On-screen caption text..."
                            className="w-full px-2 py-1 bg-[#0E131D] border border-[#232E42] rounded text-[11px] font-medium text-slate-100 focus:outline-none focus:border-blue-500"
                          />
                          <input
                            type="text"
                            aria-label={`Beat ${idx + 1} spoken voiceover`}
                            value={sc.spokenText || sc.narrationLine}
                            onChange={(e) => {
                              const nextSpoken = e.target.value;
                              setActiveBlueprint((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      scenes: prev.scenes.map((item, i) =>
                                        i === idx
                                          ? {
                                              ...item,
                                              narrationLine: buildCleanDisplayText(
                                                nextSpoken,
                                                cleanDomain,
                                                speechOpts
                                              ),
                                              spokenText: nextSpoken,
                                            }
                                          : item
                                      ),
                                    }
                                  : prev
                              );
                            }}
                            placeholder="Spoken voiceover script..."
                            className="w-full px-2 py-1 bg-[#0B0F17] border border-[#1C2536] rounded text-[10px] text-slate-300 focus:outline-none focus:border-blue-500"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <button
                type="button"
                disabled={isProducing}
                onClick={() => void onProduceBlueprint(activeBlueprint)}
                className="w-full py-2.5 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-55 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer shadow-md"
              >
                {isProducing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                <span>Approve &amp; Produce Hybrid Video</span>
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
