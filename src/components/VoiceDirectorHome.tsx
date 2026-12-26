import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  Mic,
  MicOff,
  Send,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { AudienceDiagnosis } from '../engine/audienceDiagnosis';
import type { SparseScenePatch } from '../engine/directorPatcher';
import type { InferredDirectorPlan } from '../engine/intentRouter';
import type {
  AspectRatioPreset,
  CompanyEntity,
  ContentMode,
  DirectorScene,
  ProductEntity,
  SubBrandEntity,
  TargetDurationSec,
  VisualDirectionMode,
} from '../types/trailer';
import {
  DIRECTOR_VOICE_PRESETS,
  getDirectorVoicePreset,
  loadSavedDirectorVoice,
  normalizeDirectorVoiceId,
  saveDirectorVoice,
  type DirectorVoiceId,
} from '../utils/directorVoices';
import {
  describeMicPermissionError,
  installMobileAudioUnlockListener,
  speakDirectorWithFallback,
  stopDirectorSpeech,
  unlockMobileAudio,
} from '../utils/mobileVoiceAudio';
import { safeFetchJson } from '../utils/safeFetchJson';
import { VoiceAvatarOrb, type VoiceAvatarState } from './VoiceAvatarOrb';

export interface VoiceDirectorTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  inferredSummary?: string;
  audienceDiagnosis?: AudienceDiagnosis;
  suggestedMemory?: { polarity: 'M+' | 'M-'; lesson: string };
  memorySaved?: 'M+' | 'M-';
}

interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start: () => void;
  stop: () => void;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((ev: { error?: string; message?: string }) => void) | null;
  onend: (() => void) | null;
}

interface VoiceDirectorHomeProps {
  activeCompany: CompanyEntity;
  activeSubBrand: SubBrandEntity;
  activeProduct: ProductEntity;
  activeMemoryCount: number;
  scenes: DirectorScene[];
  durationSec: TargetDurationSec;
  aspectRatio: AspectRatioPreset;
  contentMode: ContentMode;
  visualDirection: VisualDirectionMode;
  externalDraftPrompt?: string;
  onClearExternalDraft?: () => void;
  onApplyCompiledTimeline?: (
    prompt: string,
    scenes: DirectorScene[],
    plan?: InferredDirectorPlan
  ) => void;
  onApplyDirectorPatches: (patches: SparseScenePatch[], summary: string) => void;
  onStartBackgroundJob: (
    prompt: string,
    plan?: InferredDirectorPlan,
    overrideHeadlines?: string[]
  ) => void;
  onRecordTasteLesson: (polarity: 'M+' | 'M-', lesson: string) => Promise<boolean>;
}

export const VoiceDirectorHome: React.FC<VoiceDirectorHomeProps> = ({
  activeCompany,
  activeSubBrand,
  activeProduct,
  activeMemoryCount,
  scenes,
  durationSec,
  aspectRatio,
  contentMode,
  visualDirection,
  externalDraftPrompt,
  onClearExternalDraft,
  onApplyCompiledTimeline,
  onApplyDirectorPatches,
  onStartBackgroundJob,
  onRecordTasteLesson,
}) => {
  const [turns, setTurns] = useState<VoiceDirectorTurn[]>([]);
  const [draft, setDraft] = useState('');
  const [avatarState, setAvatarState] = useState<VoiceAvatarState>('idle');
  const [speakReplies, setSpeakReplies] = useState(true);
  const [selectedVoice, setSelectedVoice] = useState<DirectorVoiceId>(() =>
    loadSavedDirectorVoice()
  );
  const [voiceMenuOpen, setVoiceMenuOpen] = useState(false);
  const [ttsError, setTtsError] = useState<string | null>(null);
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [lastVoiceProvider, setLastVoiceProvider] = useState<string | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const voiceMenuRef = useRef<HTMLDivElement | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const lastProductIdRef = useRef(activeProduct.id);

  // Unlock mobile audio automatically on the user's very first tap/interaction
  useEffect(() => {
    const cleanup = installMobileAudioUnlockListener();
    return () => {
      cleanup();
      stopDirectorSpeech();
    };
  }, []);

  // Close 4-voice selector popover when clicking outside
  useEffect(() => {
    if (!voiceMenuOpen) return;
    const handleOutside = (ev: MouseEvent) => {
      if (voiceMenuRef.current && !voiceMenuRef.current.contains(ev.target as Node)) {
        setVoiceMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [voiceMenuOpen]);

  // Reset cleanly on isolated Brand Vault product switch
  useEffect(() => {
    if (lastProductIdRef.current !== activeProduct.id) {
      lastProductIdRef.current = activeProduct.id;
      const label = activeProduct.name.trim() || 'your studio';
      const domainNote = activeProduct.domain.trim() ? ` (${activeProduct.domain.trim()})` : '';
      setTurns([
        {
          id: `vault-switch-${Date.now()}`,
          role: 'assistant',
          text: `Switched context to ${activeCompany.name.trim() || 'Workspace'} · ${label}${domainNote}. ${activeMemoryCount} isolated taste rule${activeMemoryCount === 1 ? '' : 's'} loaded.`,
        },
      ]);
    }
  }, [activeCompany.name, activeMemoryCount, activeProduct.domain, activeProduct.id, activeProduct.name]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [turns]);

  const handleSelectVoicePreset = useCallback((nextVoice: DirectorVoiceId) => {
    setSelectedVoice(nextVoice);
    saveDirectorVoice(nextVoice);
    setTtsError(null);
    setLastVoiceProvider(null);
    setVoiceMenuOpen(false);
  }, []);

  const speakDirectorReply = useCallback(
    async (text: string, voiceOverride?: DirectorVoiceId) => {
      if (!speakReplies || !text.trim()) {
        setAvatarState('idle');
        return;
      }
      setTtsError(null);
      const voiceToUse = voiceOverride || selectedVoice;
      await speakDirectorWithFallback(text, {
        voice: voiceToUse,
        onStart: (provider) => {
          setAvatarState('speaking');
          setTtsError(null);
          setLastVoiceProvider(
            provider === 'telnyx'
              ? 'Telnyx'
              : provider === 'gemini_tts'
                ? 'Gemini TTS'
                : 'Web Speech'
          );
        },
        onEnd: () => setAvatarState('idle'),
        onBlocked: (note) => setVoiceNote(note),
        onError: (errDetail) => {
          setTtsError(errDetail);
          setAvatarState('idle');
        },
      });
    },
    [selectedVoice, speakReplies]
  );

  const sendDirection = useCallback(
    async (rawText: string) => {
      const prompt = rawText.trim();
      if (!prompt) return;

      void unlockMobileAudio();
      setDraft('');
      setVoiceNote(null);
      setVoiceError(null);
      const historyPayload = turns.slice(-12).map((t) => ({
        role: t.role,
        text: t.text,
      }));

      setTurns((prev) => [
        ...prev,
        { id: `u-${Date.now()}`, role: 'user', text: prompt },
      ]);
      setAvatarState('thinking');

      const res = await safeFetchJson<{
        ok?: boolean;
        action?: 'chat' | 'clarify' | 'patch_scenes' | 'compile_film';
        reply?: string;
        switchedVoice?: DirectorVoiceId;
        patches?: SparseScenePatch[];
        compiledScenes?: DirectorScene[];
        inferredPlan?: InferredDirectorPlan;
        audienceDiagnosis?: AudienceDiagnosis;
        suggestedMemory?: { polarity: 'M+' | 'M-'; lesson: string };
        error?: string;
      }>('/api/director-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: prompt,
          productId: activeProduct.id,
          activeVoice: selectedVoice,
          history: historyPayload,
          scenes,
          durationSec,
          aspectRatio,
          contentMode,
          visualDirection,
        }),
      });

      const action = res.data?.action || (res.ok ? 'chat' : undefined);
      const isVideoAction = action === 'compile_film' || action === 'patch_scenes';

      let effectiveVoice = selectedVoice;
      if (res.data?.switchedVoice) {
        effectiveVoice = normalizeDirectorVoiceId(res.data.switchedVoice);
        setSelectedVoice(effectiveVoice);
        saveDirectorVoice(effectiveVoice);
        setTtsError(null);
      }

      const replyText =
        res.data?.reply ||
        res.data?.error ||
        res.error ||
        'Could not reach the Creative Director right now. Check Live Diagnostics.';
      const plan = res.data?.inferredPlan;
      const compiledScenes = Array.isArray(res.data?.compiledScenes)
        ? res.data.compiledScenes
        : [];
      const engineLabel =
        plan?.recommendedEngine === 'gemini_omni_flash'
          ? 'Gemini Omni Flash'
          : plan?.recommendedEngine === 'hybrid'
            ? 'Hybrid (Code + Omni)'
            : 'Code Motion + E2B FFmpeg';

      const inferredSummary =
        isVideoAction && plan
          ? `${plan.exactDurationSec ?? plan.targetDurationSec}s · ${plan.aspectRatio} · ${engineLabel}${plan.wantsNarration ? ' · Voice' : ' · Silent'}`
          : undefined;

      setTurns((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: replyText,
          inferredSummary,
          audienceDiagnosis: isVideoAction ? res.data?.audienceDiagnosis : undefined,
          suggestedMemory: isVideoAction ? res.data?.suggestedMemory : undefined,
        },
      ]);

      // Producer ONLY runs asynchronously when user explicitly requested creating/editing/rendering a video
      if (
        action === 'patch_scenes' &&
        Array.isArray(res.data?.patches) &&
        res.data.patches.length > 0
      ) {
        onApplyDirectorPatches(res.data.patches, replyText);
        onStartBackgroundJob(prompt, plan);
      } else if (action === 'compile_film') {
        if (compiledScenes.length > 0) {
          onApplyCompiledTimeline?.(prompt, compiledScenes, plan);
        }
        const compiledHeadlines = compiledScenes
          .map((s) => s.displayText || s.kineticText?.headline || '')
          .filter(Boolean);
        onStartBackgroundJob(
          prompt,
          plan,
          compiledHeadlines.length > 0 ? compiledHeadlines : undefined
        );
      }

      if (speakReplies && res.ok && res.data?.reply) {
        void speakDirectorReply(replyText, effectiveVoice);
      } else {
        setAvatarState('idle');
      }
    },
    [
      activeProduct.id,
      aspectRatio,
      contentMode,
      durationSec,
      onApplyCompiledTimeline,
      onApplyDirectorPatches,
      onStartBackgroundJob,
      scenes,
      selectedVoice,
      speakDirectorReply,
      speakReplies,
      turns,
      visualDirection,
    ]
  );

  // Accept incoming hook prompts from Trend Radar
  useEffect(() => {
    if (externalDraftPrompt && externalDraftPrompt.trim()) {
      const next = externalDraftPrompt.trim();
      onClearExternalDraft?.();
      void sendDirection(next);
    }
  }, [externalDraftPrompt, onClearExternalDraft, sendDirection]);

  const handleToggleMic = async () => {
    await unlockMobileAudio();

    if (avatarState === 'listening') {
      recognitionRef.current?.stop();
      setAvatarState('idle');
      return;
    }

    setVoiceError(null);
    setVoiceNote(null);

    if (typeof window !== 'undefined' && !window.isSecureContext) {
      setVoiceError(describeMicPermissionError('SecurityError'));
      return;
    }

    const w = window as unknown as {
      SpeechRecognition?: new () => BrowserSpeechRecognition;
      webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
    };
    const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SpeechRec) {
      setVoiceError(
        'Browser speech capture is not supported here. Check browser mic permissions in Health Diagnostics or type your brief below.'
      );
      return;
    }

    // Explicitly verify microphone permission before starting SpeechRecognition on mobile
    if (navigator.mediaDevices?.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        for (const track of stream.getTracks()) track.stop();
      } catch (err) {
        setAvatarState('idle');
        setVoiceError(describeMicPermissionError(err));
        return;
      }
    }

    try {
      stopDirectorSpeech();
      const rec = new SpeechRec();
      rec.continuous = false;
      rec.interimResults = false;
      rec.lang = 'en-US';
      rec.onresult = (ev) => {
        const transcript = ev.results?.[0]?.[0]?.transcript?.trim();
        if (transcript) {
          void sendDirection(transcript);
        }
      };
      rec.onerror = (ev) => {
        setAvatarState('idle');
        setVoiceError(describeMicPermissionError(ev?.error || ev?.message || 'aborted'));
      };
      rec.onend = () => {
        setAvatarState((cur) => (cur === 'listening' ? 'idle' : cur));
      };
      recognitionRef.current = rec;
      setAvatarState('listening');
      rec.start();
    } catch (err) {
      setAvatarState('idle');
      setVoiceError(describeMicPermissionError(err));
    }
  };

  const handleToggleVoiceReplies = () => {
    void unlockMobileAudio();
    setSpeakReplies((prev) => {
      if (prev) {
        stopDirectorSpeech();
        setAvatarState('idle');
      }
      return !prev;
    });
  };

  const handleSaveMemory = async (turnId: string, polarity: 'M+' | 'M-', lesson: string) => {
    const ok = await onRecordTasteLesson(polarity, lesson);
    if (ok) {
      setTurns((prev) =>
        prev.map((t) => (t.id === turnId ? { ...t, memorySaved: polarity } : t))
      );
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendDirection(draft);
  };

  return (
    <div
      data-testid="voice-director-home"
      className="flex-1 min-h-0 relative blueprint-grid flex flex-col items-center justify-between overflow-hidden px-4 py-4 sm:py-6"
    >
      {/* Subtle Top Context Line */}
      <div className="w-full max-w-2xl flex items-center justify-between text-xs text-[#6E7E7B] shrink-0">
        <div className="flex items-center gap-2 min-w-0 truncate">
          <span className="text-[#E6EDE8] font-medium truncate">
            {activeProduct.name.trim() || 'Blank Slate'}
          </span>
          <span aria-hidden="true">·</span>
          <span className="truncate">
            {activeSubBrand.name.trim() || 'Your Studio'}
          </span>
          <span aria-hidden="true" className="hidden sm:inline">·</span>
          <span className="hidden sm:inline font-mono tabular-nums">
            {activeMemoryCount === 1 ? '1 taste rule' : `${activeMemoryCount} taste rules`}
          </span>
        </div>

        <div ref={voiceMenuRef} className="relative shrink-0">
          <div className="inline-flex items-center rounded-md bg-[#182023]/80 border border-[#BFC9C1]/12">
            <button
              type="button"
              data-testid="voice-replies-toggle"
              onClick={handleToggleVoiceReplies}
              title={
                ttsError
                  ? `Voice TTS Error: ${ttsError}`
                  : speakReplies
                    ? `Active voice: ${getDirectorVoicePreset(selectedVoice).label} (click to mute)`
                    : 'Voice muted (click to enable)'
              }
              className="h-7 px-2 rounded-l-md hover:bg-[#1E282C] text-[#BFC9C1] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              {ttsError && speakReplies ? (
                <AlertCircle className="w-3.5 h-3.5 text-[#F4835B]" />
              ) : speakReplies ? (
                <Volume2 className="w-3.5 h-3.5 text-[#FF9E6D]" />
              ) : (
                <VolumeX className="w-3.5 h-3.5 text-[#6E7E7B]" />
              )}
              <span>
                {speakReplies
                  ? `Voice · ${getDirectorVoicePreset(selectedVoice).shortLabel}${lastVoiceProvider && lastVoiceProvider !== (getDirectorVoicePreset(selectedVoice).provider === 'telnyx' ? 'Telnyx' : 'Gemini TTS') ? ` (${lastVoiceProvider})` : ''}`
                  : 'Voice Off'}
              </span>
            </button>
            <button
              type="button"
              data-testid="voice-selector-trigger"
              onClick={() => setVoiceMenuOpen((v) => !v)}
              aria-label="Choose Director voice"
              aria-expanded={voiceMenuOpen}
              title={ttsError ? `Voice TTS Error: ${ttsError}` : 'Select neural voice'}
              className="h-7 px-1.5 rounded-r-md border-l border-[#BFC9C1]/12 hover:bg-[#1E282C] text-[#BFC9C1] inline-flex items-center justify-center cursor-pointer transition-colors"
            >
              <ChevronDown className="w-3 h-3" />
            </button>
          </div>

          {voiceMenuOpen && (
            <div
              role="menu"
              data-testid="voice-selector-menu"
              className="absolute right-0 mt-1.5 w-64 rounded-xl bg-[#182023] border border-[#BFC9C1]/15 shadow-2xl p-1.5 z-40 space-y-1"
            >
              <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#6E7E7B] flex items-center justify-between">
                <span>Director Neural Voice</span>
                <span className="font-mono text-[10px] text-[#BFC9C1]/70">4 presets</span>
              </div>
              {DIRECTOR_VOICE_PRESETS.map((preset) => {
                const isActive = selectedVoice === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={isActive}
                    data-testid={`voice-option-${preset.id}`}
                    onClick={() => handleSelectVoicePreset(preset.id)}
                    className={`w-full text-left px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-[#111618] border border-[#F4835B]/45 text-[#E6EDE8]'
                        : 'hover:bg-[#1E282C] text-[#BFC9C1] border border-transparent'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium truncate">{preset.label}</div>
                      <div className="text-[10px] text-[#6E7E7B] truncate">{preset.description}</div>
                    </div>
                    {isActive && <Check className="w-3.5 h-3.5 text-[#FF9E6D] shrink-0" />}
                  </button>
                );
              })}
              {ttsError && (
                <div
                  data-testid="voice-tts-error-tooltip"
                  className="mt-1 px-2.5 py-1.5 rounded-lg bg-[#2A1916] border border-[#F4835B]/40 text-[11px] leading-snug text-[#FFF1DC] break-words"
                >
                  {ttsError}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Center Stage: Geometric Living AI Voice Avatar + Compact Live Transcript & Diagnosis */}
      <div
        className={`flex-1 min-h-0 w-full max-w-2xl flex flex-col items-center justify-center overflow-hidden ${
          turns.length > 0 ? 'gap-2.5 py-1.5' : 'gap-4 py-3'
        }`}
      >
        <div className="shrink-0">
          <VoiceAvatarOrb
            state={avatarState}
            size={turns.length > 0 ? 'md' : 'lg'}
            onClick={() => void handleToggleMic()}
          />
        </div>

        {turns.length === 0 ? (
          <div className="text-center max-w-md space-y-2">
            <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-[#E6EDE8]">
              Direct your next film
            </h1>
            <p className="text-sm text-[#6E7E7B] leading-relaxed">
              {activeProduct.name.trim()
                ? `Speak naturally or type any brief for ${activeProduct.name.trim()}. Exact durations (from 2s tests to 120s stories) route to Code Motion, Gemini Omni Flash, or Hybrid automatically.`
                : 'Start blank — describe any video (from a 2s title test to a realistic clip) and save your brand info anytime in the Vault.'}
            </p>
          </div>
        ) : (
          <div
            data-testid="voice-director-transcript"
            className="w-full flex-1 min-h-0 overflow-y-auto space-y-3 px-1"
          >
            {turns.map((turn) => (
              <div
                key={turn.id}
                className={`flex ${turn.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[92%] sm:max-w-[88%] rounded-2xl px-4 py-3 text-sm leading-relaxed space-y-2.5 ${
                    turn.role === 'user'
                      ? 'bg-[#1E282C] border border-[#BFC9C1]/15 text-[#E6EDE8]'
                      : 'bg-[#182023] border border-[#BFC9C1]/10 text-[#BFC9C1]'
                  }`}
                >
                  <p>{turn.text}</p>

                  {/* Concise 5-Persona Audience Diagnosis Card */}
                  {turn.role === 'assistant' && turn.audienceDiagnosis && (
                    <div
                      data-testid="audience-diagnosis-card"
                      className="rounded-xl bg-[#111618] border border-[#BFC9C1]/12 p-3 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#BFC9C1]/10">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-[#BFC9C1]">
                          5-Persona Audience Diagnosis
                        </span>
                        <div className="flex items-center gap-3 font-mono tabular-nums text-[11px]">
                          <span className="text-[#FF9E6D] font-semibold">
                            Hook {turn.audienceDiagnosis.hookScorePct}%
                          </span>
                          <span className="text-[#6E7E7B]">
                            Drop-off {turn.audienceDiagnosis.dropOffSec.toFixed(1)}s
                          </span>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        {turn.audienceDiagnosis.personas.map((p) => (
                          <div
                            key={p.id}
                            className="flex items-start gap-1.5 text-[11px] leading-snug text-[#BFC9C1]/90"
                          >
                            {p.verdict === 'holds' ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                            ) : (
                              <AlertCircle className="w-3.5 h-3.5 text-[#F4835B] shrink-0 mt-0.5" />
                            )}
                            <span className="min-w-0">
                              <strong className="text-[#E6EDE8] font-medium">{p.persona}:</strong>{' '}
                              <span className="text-[#BFC9C1]/80">{p.reaction}</span>
                            </span>
                          </div>
                        ))}
                      </div>

                      <div className="pt-2 border-t border-[#BFC9C1]/10 space-y-1.5">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-[#6E7E7B]">
                          Top 2 Fixes
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {turn.audienceDiagnosis.topFixes.map((fix) => (
                            <button
                              key={fix.id}
                              type="button"
                              data-testid={`diagnosis-fix-${fix.id}`}
                              onClick={() => void sendDirection(fix.actionPrompt)}
                              className="px-2.5 py-1 rounded-lg bg-[#182023] hover:bg-[#1E282C] border border-[#F4835B]/35 text-[11px] font-medium text-[#FFF1DC] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                            >
                              <Sparkles className="w-3 h-3 text-[#FF9E6D] shrink-0" />
                              <span>{fix.label}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}

                  {turn.role === 'assistant' && (turn.inferredSummary || turn.suggestedMemory) && (
                    <div className="pt-2 border-t border-[#BFC9C1]/10 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6E7E7B]">
                      {turn.inferredSummary && (
                        <span className="font-mono">{turn.inferredSummary}</span>
                      )}
                      {turn.suggestedMemory && !turn.memorySaved && (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            data-testid="director-save-mplus"
                            onClick={() =>
                              void handleSaveMemory(
                                turn.id,
                                'M+',
                                turn.suggestedMemory!.lesson
                              )
                            }
                            className="h-6 px-2 rounded bg-[#111618] hover:bg-[#1E282C] border border-[#BFC9C1]/12 text-[#FF9E6D] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <ThumbsUp className="w-3 h-3" />
                            <span>Save M+</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void handleSaveMemory(
                                turn.id,
                                'M-',
                                `Avoid: ${turn.suggestedMemory!.lesson}`
                              )
                            }
                            className="h-6 px-2 rounded bg-[#111618] hover:bg-[#1E282C] border border-[#BFC9C1]/12 text-[#BFC9C1] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <ThumbsDown className="w-3 h-3" />
                            <span>Avoid M−</span>
                          </button>
                        </div>
                      )}
                      {turn.memorySaved && (
                        <span className="font-mono text-[#FF9E6D]">
                          Saved to {activeProduct.name.trim() || 'Your Studio'} ({turn.memorySaved})
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))}
            <div ref={scrollEndRef} />
          </div>
        )}
      </div>

      {/* Bottom Interaction Dock: Single Prominent Push-to-Talk Mic + Clean Text Input */}
      <div className="w-full max-w-2xl space-y-2.5 shrink-0">
        {/* Prominent Push-to-Talk Voice Button + Clear Permission Feedback */}
        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            data-testid="push-to-talk-btn"
            onClick={() => void handleToggleMic()}
            className={`h-11 px-7 rounded-full text-sm font-semibold inline-flex items-center gap-2.5 cursor-pointer transition-all ${
              avatarState === 'listening'
                ? 'btn-ember ring-4 ring-[#F4835B]/25'
                : 'btn-ember'
            }`}
          >
            {avatarState === 'listening' ? (
              <>
                <MicOff className="w-4 h-4" />
                <span>Listening… Tap to stop</span>
              </>
            ) : (
              <>
                <Mic className="w-4 h-4" />
                <span>Push to Talk</span>
              </>
            )}
          </button>

          {voiceError && (
            <div
              role="alert"
              data-testid="voice-mic-error"
              className="w-full max-w-lg px-3.5 py-2 rounded-xl bg-[#2A1916] border border-[#F4835B]/45 text-xs text-[#FFF1DC] flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 text-[#F4835B] shrink-0 mt-0.5" />
              <span>{voiceError}</span>
            </div>
          )}

          {!voiceError && voiceNote && (
            <p className="text-xs text-[#FF9E6D] text-center">{voiceNote}</p>
          )}
        </div>

        {/* Clean Single-Row Text Input */}
        <form
          onSubmit={handleFormSubmit}
          className="flex items-center gap-2 p-1.5 rounded-2xl bg-[#182023] border border-[#BFC9C1]/14 focus-within:border-[#F4835B]/60 transition-colors"
        >
          <input
            type="text"
            data-testid="director-chat-input"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={
              activeProduct.name.trim()
                ? `Describe a video or edit for ${activeProduct.name.trim()}...`
                : 'Describe any video (e.g., 2s title card test saying Hello)...'
            }
            aria-label={
              activeProduct.name.trim()
                ? `Describe a video or edit for ${activeProduct.name.trim()}`
                : 'Describe a video or edit'
            }
            className="flex-1 h-10 px-3 bg-transparent text-sm text-[#E6EDE8] placeholder:text-[#6E7E7B] focus:outline-none"
          />
          <button
            type="submit"
            data-testid="director-chat-send"
            disabled={!draft.trim()}
            aria-label="Send direction"
            className="h-10 px-4 rounded-xl bg-[#111618] hover:bg-[#1E282C] border border-[#BFC9C1]/14 text-xs font-semibold text-[#E6EDE8] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            <Send className="w-3.5 h-3.5 text-[#FF9E6D]" />
            <span>Direct</span>
          </button>
        </form>

        {/* Quiet 1-Line Quick Prompt Starters */}
        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-xs text-[#6E7E7B]">
          {[
            '2s title card test saying Hello',
            '6s realistic sunset over ocean clip',
            'Make Scene 2 faster and zoom tighter',
          ].map((example) => (
            <button
              key={example}
              type="button"
              onClick={() => void sendDirection(example)}
              className="hover:text-[#E6EDE8] transition-colors cursor-pointer underline-offset-4 hover:underline"
            >
              “{example}”
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
