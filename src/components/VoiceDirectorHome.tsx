import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  Send,
  ThumbsDown,
  ThumbsUp,
  Volume2,
  VolumeX,
} from 'lucide-react';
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
import { safeFetchJson } from '../utils/safeFetchJson';
import { VoiceAvatarOrb, type VoiceAvatarState } from './VoiceAvatarOrb';

export interface VoiceDirectorTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  inferredSummary?: string;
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
  onerror: (() => void) | null;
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
  onApplyDirectorPatches: (patches: SparseScenePatch[], summary: string) => void;
  onStartBackgroundJob: (prompt: string, plan?: InferredDirectorPlan) => void;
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
  onApplyDirectorPatches,
  onStartBackgroundJob,
  onRecordTasteLesson,
}) => {
  const [turns, setTurns] = useState<VoiceDirectorTurn[]>([]);
  const [draft, setDraft] = useState('');
  const [avatarState, setAvatarState] = useState<VoiceAvatarState>('idle');
  const [speakReplies, setSpeakReplies] = useState(false);
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const lastProductIdRef = useRef(activeProduct.id);

  // Reset cleanly on isolated Brand Vault product switch
  useEffect(() => {
    if (lastProductIdRef.current !== activeProduct.id) {
      lastProductIdRef.current = activeProduct.id;
      setTurns([
        {
          id: `vault-switch-${Date.now()}`,
          role: 'assistant',
          text: `Switched context to ${activeCompany.name} · ${activeProduct.name} (${activeProduct.domain}). ${activeMemoryCount} isolated product taste rules loaded.`,
        },
      ]);
    }
  }, [activeCompany.name, activeMemoryCount, activeProduct.domain, activeProduct.id, activeProduct.name]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [turns]);

  const speakDirectorReply = useCallback(
    async (text: string) => {
      if (!speakReplies || !text.trim()) {
        setAvatarState('idle');
        return;
      }
      setAvatarState('speaking');
      try {
        const res = await safeFetchJson<{ ok?: boolean; audioUrl?: string }>('/api/voice/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: text.slice(0, 320) }),
        });
        if (res.ok && res.data?.audioUrl) {
          const audio = new Audio(res.data.audioUrl);
          audio.onended = () => setAvatarState('idle');
          audio.onerror = () => setAvatarState('idle');
          await audio.play();
          return;
        }
      } catch {
        // Fallback to Web Speech API
      }

      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
          const utter = new SpeechSynthesisUtterance(text.slice(0, 320));
          utter.rate = 1.03;
          utter.onend = () => setAvatarState('idle');
          utter.onerror = () => setAvatarState('idle');
          window.speechSynthesis.speak(utter);
          return;
        } catch {
          // Ignore
        }
      }
      setAvatarState('idle');
    },
    [speakReplies]
  );

  const sendDirection = useCallback(
    async (rawText: string) => {
      const prompt = rawText.trim();
      if (!prompt) return;

      setDraft('');
      setVoiceNote(null);
      setTurns((prev) => [
        ...prev,
        { id: `u-${Date.now()}`, role: 'user', text: prompt },
      ]);
      setAvatarState('thinking');

      const res = await safeFetchJson<{
        ok?: boolean;
        action?: 'clarify' | 'patch_scenes' | 'compile_film';
        reply?: string;
        patches?: SparseScenePatch[];
        inferredPlan?: InferredDirectorPlan;
        suggestedMemory?: { polarity: 'M+' | 'M-'; lesson: string };
        error?: string;
      }>('/api/director-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: prompt,
          productId: activeProduct.id,
          scenes,
          durationSec,
          aspectRatio,
          contentMode,
          visualDirection,
        }),
      });

      const replyText =
        res.data?.reply ||
        res.error ||
        `Got it — directing your ${activeProduct.name} video in the background now.`;
      const plan = res.data?.inferredPlan;

      const inferredSummary = plan
        ? `${plan.targetDurationSec}s · ${plan.aspectRatio} · ${plan.dominantRenderMode.replace('_', ' ')}`
        : undefined;

      setTurns((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: replyText,
          inferredSummary,
          suggestedMemory: res.data?.suggestedMemory,
        },
      ]);

      // Apply surgical patches immediately OR launch non-blocking background SSE job
      if (res.data?.action === 'patch_scenes' && Array.isArray(res.data.patches) && res.data.patches.length > 0) {
        onApplyDirectorPatches(res.data.patches, replyText);
        onStartBackgroundJob(prompt, plan);
      } else if (res.data?.action !== 'clarify') {
        onStartBackgroundJob(prompt, plan);
      }

      if (speakReplies) {
        void speakDirectorReply(replyText);
      } else {
        setAvatarState('speaking');
        window.setTimeout(() => setAvatarState('idle'), 900);
      }
    },
    [
      activeProduct.id,
      activeProduct.name,
      aspectRatio,
      contentMode,
      durationSec,
      onApplyDirectorPatches,
      onStartBackgroundJob,
      scenes,
      speakDirectorReply,
      speakReplies,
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

  const handleToggleMic = () => {
    if (avatarState === 'listening') {
      recognitionRef.current?.stop();
      setAvatarState('idle');
      return;
    }

    const w = window as unknown as {
      SpeechRecognition?: new () => BrowserSpeechRecognition;
      webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
    };
    const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SpeechRec) {
      setVoiceNote('Browser voice capture unavailable here — type your direction below.');
      return;
    }

    try {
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
      rec.onerror = () => {
        setAvatarState('idle');
        setVoiceNote('Mic capture cancelled — tap Talk again or type below.');
      };
      rec.onend = () => {
        setAvatarState((cur) => (cur === 'listening' ? 'idle' : cur));
      };
      recognitionRef.current = rec;
      setVoiceNote(null);
      setAvatarState('listening');
      rec.start();
    } catch {
      setAvatarState('idle');
      setVoiceNote('Could not access microphone.');
    }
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
      className="flex-1 min-h-0 relative blueprint-grid flex flex-col items-center justify-between overflow-hidden px-4 py-5 sm:py-8"
    >
      {/* Subtle Top Context Line (Zero-Pill Architectural Metadata) */}
      <div className="w-full max-w-2xl flex items-center justify-between text-xs text-[#6E7E7B] shrink-0">
        <div className="flex items-center gap-2 min-w-0 truncate">
          <span className="text-[#E6EDE8] font-medium truncate">{activeProduct.name}</span>
          <span aria-hidden="true">·</span>
          <span className="truncate">{activeSubBrand.name}</span>
          <span aria-hidden="true" className="hidden sm:inline">·</span>
          <span className="hidden sm:inline font-mono tabular-nums">
            {activeMemoryCount === 1 ? '1 taste rule' : `${activeMemoryCount} taste rules`}
          </span>
        </div>

        <button
          type="button"
          onClick={() => setSpeakReplies((v) => !v)}
          className="h-7 px-2.5 rounded-md hover:bg-[#182023] text-[#BFC9C1] inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
        >
          {speakReplies ? (
            <Volume2 className="w-3.5 h-3.5 text-[#FF9E6D]" />
          ) : (
            <VolumeX className="w-3.5 h-3.5 text-[#6E7E7B]" />
          )}
          <span>{speakReplies ? 'Voice On' : 'Voice Off'}</span>
        </button>
      </div>

      {/* Center Stage: Geometric Living AI Voice Avatar + Compact Live Transcript */}
      <div className="flex-1 min-h-0 w-full max-w-2xl flex flex-col items-center justify-center gap-5 overflow-hidden py-4">
        <div className="shrink-0">
          <VoiceAvatarOrb
            state={avatarState}
            size={turns.length > 0 ? 'md' : 'lg'}
            onClick={handleToggleMic}
          />
        </div>

        {turns.length === 0 ? (
          <div className="text-center max-w-md space-y-2">
            <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-[#E6EDE8]">
              Direct your next film
            </h1>
            <p className="text-sm text-[#6E7E7B] leading-relaxed">
              Speak naturally or type a brief for {activeProduct.name}. Renders run in the
              background so you never have to wait to keep directing.
            </p>
          </div>
        ) : (
          <div
            data-testid="voice-director-transcript"
            className="w-full max-h-[240px] sm:max-h-[280px] overflow-y-auto space-y-2.5 px-1"
          >
            {turns.map((turn) => (
              <div
                key={turn.id}
                className={`flex ${turn.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[86%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                    turn.role === 'user'
                      ? 'bg-[#1E282C] border border-[#BFC9C1]/15 text-[#E6EDE8]'
                      : 'bg-[#182023] border border-[#BFC9C1]/10 text-[#BFC9C1]'
                  }`}
                >
                  <p>{turn.text}</p>
                  {turn.role === 'assistant' && (turn.inferredSummary || turn.suggestedMemory) && (
                    <div className="mt-2 pt-2 border-t border-[#BFC9C1]/10 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6E7E7B]">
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
                          Saved to {activeProduct.name} ({turn.memorySaved})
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
      <div className="w-full max-w-2xl space-y-3 shrink-0">
        {/* Prominent Push-to-Talk Voice Button */}
        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            data-testid="push-to-talk-btn"
            onClick={handleToggleMic}
            className={`h-12 px-7 rounded-full text-sm font-semibold inline-flex items-center gap-2.5 cursor-pointer transition-all ${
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

          {voiceNote && (
            <p className="text-xs text-[#FF9E6D]">{voiceNote}</p>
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
            placeholder={`Describe a video or edit for ${activeProduct.name}...`}
            aria-label={`Describe a video or edit for ${activeProduct.name}`}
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
            `30s vertical launch reel for ${activeProduct.name}`,
            'Make Scene 2 faster and zoom tighter',
            'Photoreal 3D studio hero reveal on L4 GPU',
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
