import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  AssistantRuntimeProvider,
  ComposerPrimitive,
  MessagePrimitive,
  ThreadPrimitive,
  useExternalStoreRuntime,
  type AppendMessage,
  type ThreadMessageLike,
} from '@assistant-ui/react';
import type { UIMessage } from 'ai';
import {
  Loader2,
  Mic,
  MicOff,
  Send,
  ThumbsDown,
  ThumbsUp,
  Volume2,
  Wand2,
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

export interface DirectorChatTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: Date;
  inferredPlan?: InferredDirectorPlan;
  suggestedMemory?: { polarity: 'M+' | 'M-'; lesson: string };
  memorySaved?: 'M+' | 'M-';
  patchesAppliedCount?: number;
}

interface CreativeDirectorChatProps {
  activeCompany: CompanyEntity;
  activeSubBrand: SubBrandEntity;
  activeProduct: ProductEntity;
  activeMemoryCount: number;
  scenes: DirectorScene[];
  durationSec: TargetDurationSec;
  aspectRatio: AspectRatioPreset;
  contentMode: ContentMode;
  visualDirection: VisualDirectionMode;
  isProducing: boolean;
  externalDraftPrompt?: string;
  onClearExternalDraft?: () => void;
  onApplyDirectorPatches: (patches: SparseScenePatch[], summary: string) => void;
  onTriggerCompileWithPlan: (prompt: string, plan: InferredDirectorPlan) => void;
  onRecordTasteLesson: (polarity: 'M+' | 'M-', lesson: string) => Promise<boolean>;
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

export const CreativeDirectorChat: React.FC<CreativeDirectorChatProps> = ({
  activeCompany,
  activeSubBrand,
  activeProduct,
  activeMemoryCount,
  scenes,
  durationSec,
  aspectRatio,
  contentMode,
  visualDirection,
  isProducing,
  externalDraftPrompt,
  onClearExternalDraft,
  onApplyDirectorPatches,
  onTriggerCompileWithPlan,
  onRecordTasteLesson,
}) => {
  const [turns, setTurns] = useState<DirectorChatTurn[]>(() => [
    {
      id: 'welcome-turn',
      role: 'assistant',
      text: `Ready for ${activeProduct.name} (${activeProduct.domain}). Tell me or tap the mic to describe the video you want—or tell me what to tweak in the preview.`,
      createdAt: new Date(),
    },
  ]);
  const [isRunning, setIsRunning] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState<string | null>(null);
  const [speakReplies, setSpeakReplies] = useState(false);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const lastProductIdRef = useRef<string>(activeProduct.id);

  // Reset welcome context message cleanly whenever user switches to a different isolated Product
  React.useEffect(() => {
    if (lastProductIdRef.current !== activeProduct.id) {
      lastProductIdRef.current = activeProduct.id;
      setTurns([
        {
          id: `switch-${activeProduct.id}-${Date.now()}`,
          role: 'assistant',
          text: `Switched vault context to ${activeCompany.name} / ${activeSubBrand.name} / ${activeProduct.name} (${activeProduct.domain}). All brand colors, StyleBible optics, and ${activeMemoryCount} product taste rules are loaded with zero cross-brand bleed.`,
          createdAt: new Date(),
        },
      ]);
    }
  }, [activeProduct.id, activeCompany.name, activeSubBrand.name, activeProduct.name, activeProduct.domain, activeMemoryCount]);

  const speakDirectorReply = useCallback(
    async (text: string) => {
      if (!speakReplies || typeof window === 'undefined') return;
      const res = await safeFetchJson<{
        ok?: boolean;
        audioUrl?: string;
        fallbackToWebSpeech?: boolean;
      }>('/api/voice/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      if (res.ok && res.data?.audioUrl) {
        const audio = new Audio(res.data.audioUrl);
        void audio.play().catch(() => {});
        return;
      }
      if ('speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
          window.speechSynthesis.speak(new SpeechSynthesisUtterance(text));
        } catch {
          // Ignore browser speech synthesis restriction
        }
      }
    },
    [speakReplies]
  );

  const sendDirection = useCallback(
    async (rawText: string) => {
      const clean = rawText.trim();
      if (!clean || isRunning) return;

      const userTurn: DirectorChatTurn = {
        id: `u-${Date.now()}`,
        role: 'user',
        text: clean,
        createdAt: new Date(),
      };
      setTurns((prev) => [...prev, userTurn]);
      setIsRunning(true);

      try {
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
            message: clean,
            productId: activeProduct.id,
            scenes,
            defaults: {
              durationSec,
              aspectRatio,
              contentMode,
              visualDirection,
            },
          }),
        });

        const data = res.data;
        const replyText =
          data?.reply ||
          res.error ||
          `Updated creative plan for ${activeProduct.name}.`;

        let appliedCount = 0;
        if (data?.action === 'patch_scenes' && Array.isArray(data.patches) && data.patches.length > 0) {
          onApplyDirectorPatches(data.patches, replyText);
          appliedCount = data.patches.length;
        } else if (data?.action === 'compile_film' && data.inferredPlan) {
          onTriggerCompileWithPlan(clean, data.inferredPlan);
        }

        const assistantTurn: DirectorChatTurn = {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: replyText,
          createdAt: new Date(),
          inferredPlan: data?.inferredPlan,
          suggestedMemory: data?.suggestedMemory,
          patchesAppliedCount: appliedCount,
        };
        setTurns((prev) => [...prev, assistantTurn]);
        void speakDirectorReply(replyText);
      } finally {
        setIsRunning(false);
      }
    },
    [
      isRunning,
      activeProduct.id,
      activeProduct.name,
      scenes,
      durationSec,
      aspectRatio,
      contentMode,
      visualDirection,
      onApplyDirectorPatches,
      onTriggerCompileWithPlan,
      speakDirectorReply,
    ]
  );

  // Trigger external hook prompt injected from Trend Radar cleanly
  React.useEffect(() => {
    if (externalDraftPrompt && externalDraftPrompt.trim()) {
      const promptToSend = externalDraftPrompt.trim();
      onClearExternalDraft?.();
      void sendDirection(promptToSend);
    }
  }, [externalDraftPrompt, onClearExternalDraft, sendDirection]);

  // Push-to-talk Mic: Browser Web Speech API primary in local dev + Telnyx Voice AI ready
  const handleToggleMic = useCallback(() => {
    if (typeof window === 'undefined') return;
    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      setVoiceStatus(null);
      return;
    }

    const w = window as unknown as {
      SpeechRecognition?: new () => BrowserSpeechRecognition;
      webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
    };
    const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SpeechRec) {
      setVoiceStatus('Voice input unavailable in this browser — type your note below.');
      return;
    }

    try {
      const rec = new SpeechRec();
      rec.continuous = false;
      rec.interimResults = false;
      rec.lang = 'en-US';
      rec.onresult = (event) => {
        const transcript = event.results?.[0]?.[0]?.transcript?.trim();
        setIsListening(false);
        setVoiceStatus(null);
        if (transcript) {
          void sendDirection(transcript);
        }
      };
      rec.onerror = () => {
        setIsListening(false);
        setVoiceStatus('Mic permission denied or unavailable.');
      };
      rec.onend = () => {
        setIsListening(false);
      };
      recognitionRef.current = rec;
      setIsListening(true);
      setVoiceStatus('Listening... speak naturally to your Creative Director');
      rec.start();
    } catch {
      setIsListening(false);
      setVoiceStatus('Could not start microphone capture.');
    }
  }, [isListening, sendDirection]);

  const handleSaveTurnMemory = useCallback(
    async (turnId: string, polarity: 'M+' | 'M-', lesson: string) => {
      const ok = await onRecordTasteLesson(polarity, lesson);
      if (ok) {
        setTurns((prev) =>
          prev.map((t) => (t.id === turnId ? { ...t, memorySaved: polarity } : t))
        );
      }
    },
    [onRecordTasteLesson]
  );

  // Convert turns into Vercel AI SDK UIMessage shape -> @assistant-ui/react ThreadMessageLike
  const aiMessages: UIMessage[] = useMemo(
    () =>
      turns.map((t) => ({
        id: t.id,
        role: t.role,
        parts: [{ type: 'text', text: t.text }],
      })),
    [turns]
  );

  const turnLookup = useMemo(() => new Map(turns.map((t) => [t.id, t])), [turns]);

  const convertMessage = useCallback(
    (msg: UIMessage): ThreadMessageLike => ({
      id: msg.id,
      role: msg.role === 'user' ? 'user' : 'assistant',
      content: msg.parts
        .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
        .map((p) => ({ type: 'text' as const, text: p.text })),
    }),
    []
  );

  const onNew = useCallback(
    async (message: AppendMessage) => {
      const textPart = message.content.find((c) => c.type === 'text');
      if (textPart && 'text' in textPart && textPart.text.trim()) {
        await sendDirection(textPart.text);
      }
    },
    [sendDirection]
  );

  const runtime = useExternalStoreRuntime({
    isRunning,
    messages: aiMessages,
    convertMessage,
    onNew,
  });

  const quickStarters = [
    `30s vertical Reel for ${activeProduct.name} with real footage + UI proof`,
    `Make Scene 1 faster and punchier`,
    `Zoom closer on Scene 4 and switch to fluted glass`,
  ];

  const UserMessageRow = useCallback(
    () => (
      <MessagePrimitive.Root className="flex justify-end mb-3">
        <div className="max-w-[85%] rounded-xl px-3.5 py-2.5 bg-blue-600 text-white text-sm leading-relaxed">
          <MessagePrimitive.Content />
        </div>
      </MessagePrimitive.Root>
    ),
    []
  );

  const AssistantMessageRow = useCallback(
    () => (
      <MessagePrimitive.Root className="flex justify-start mb-3.5">
        <div className="max-w-[92%] rounded-xl px-3.5 py-2.5 bg-[#121826] border border-[#1E2738] text-slate-100 text-sm leading-relaxed whitespace-pre-line">
          <MessagePrimitive.Content />
        </div>
      </MessagePrimitive.Root>
    ),
    []
  );

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <section
        aria-label="Creative Director Chat"
        data-testid="director-chat-pane"
        className="flex flex-col h-full min-h-[520px] bg-[#0C1018] border border-[#1B2231] rounded-xl overflow-hidden"
      >
        {/* Minimalist Pane Header */}
        <div className="px-4 py-3 border-b border-[#181F2D] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-sm font-semibold text-slate-100 truncate">
              Creative Director
            </h1>
            <p className="text-xs text-slate-400 truncate mt-0.5">
              {activeCompany.name} · {activeProduct.name} · {activeMemoryCount} taste rules loaded
            </p>
          </div>
          <button
            type="button"
            aria-label={speakReplies ? 'Mute Director voice replies' : 'Speak Director replies'}
            onClick={() => setSpeakReplies((v) => !v)}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              speakReplies
                ? 'bg-blue-600/20 text-blue-300 border border-blue-500/40'
                : 'text-slate-400 hover:text-slate-200 hover:bg-[#141B29]'
            }`}
          >
            <Volume2 className="w-3.5 h-3.5" />
            {speakReplies ? 'Voice On' : 'Voice Off'}
          </button>
        </div>

        {/* Conversation Thread (@assistant-ui/react ThreadPrimitive) */}
        <ThreadPrimitive.Root className="flex-1 flex flex-col min-h-0">
          <ThreadPrimitive.Viewport className="flex-1 overflow-y-auto px-4 py-4">
            <ThreadPrimitive.Messages
              components={{
                UserMessage: UserMessageRow,
                AssistantMessage: AssistantMessageRow,
              }}
            />

            {(isRunning || isProducing) && (
              <div className="flex items-center gap-2 text-xs text-slate-400 py-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-400" />
                <span>
                  {isProducing
                    ? 'Rendering beats, voiceover sync & visual QA...'
                    : 'Directing your cut...'}
                </span>
              </div>
            )}
          </ThreadPrimitive.Viewport>

          {/* Latest Auto-Routing Summary & One-Click M+/M- Memory Bar */}
          <div className="px-4 pb-2">
            <AssistantTurnMeta
              turns={turns}
              turnLookup={turnLookup}
              onSaveMemory={handleSaveTurnMemory}
            />
          </div>

          {/* Compact Quick-Start Prompts */}
          <div className="px-4 pb-2 flex items-center gap-1.5 overflow-x-auto">
            {quickStarters.map((starter, idx) => (
              <button
                key={idx}
                type="button"
                disabled={isRunning}
                onClick={() => void sendDirection(starter)}
                className="px-2.5 py-1 rounded-lg bg-[#121825] hover:bg-[#182133] border border-[#1E2738] text-[11px] text-slate-300 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {starter}
              </button>
            ))}
          </div>

          {voiceStatus && (
            <div className="px-4 pb-1.5 text-[11px] text-sky-300">{voiceStatus}</div>
          )}

          {/* Prominent Push-to-Talk Mic + ComposerPrimitive */}
          <ComposerPrimitive.Root className="p-3 border-t border-[#181F2D] bg-[#0E131D] flex items-center gap-2">
            <button
              type="button"
              data-testid="director-mic-btn"
              aria-label={isListening ? 'Stop voice input' : 'Push to talk voice input'}
              onClick={handleToggleMic}
              className={`min-h-[44px] min-w-[44px] px-3 rounded-xl flex items-center justify-center gap-1.5 text-xs font-medium transition-colors cursor-pointer shrink-0 ${
                isListening
                  ? 'bg-rose-600 hover:bg-rose-500 text-white'
                  : 'bg-[#161E2E] hover:bg-[#1E2A40] text-slate-200 border border-[#253149]'
              }`}
            >
              {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              <span className="hidden sm:inline">{isListening ? 'Stop' : 'Talk'}</span>
            </button>

            <ComposerPrimitive.Input
              data-testid="director-chat-input"
              placeholder={`Ask your Director to create or edit a video for ${activeProduct.name}...`}
              className="flex-1 min-w-0 min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#0A0E16] border border-[#222B3E] text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500 resize-none"
              rows={1}
            />

            <ComposerPrimitive.Send
              data-testid="director-chat-send"
              className="min-h-[44px] px-4 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
            >
              <Send className="w-3.5 h-3.5" />
              Send
            </ComposerPrimitive.Send>
          </ComposerPrimitive.Root>
        </ThreadPrimitive.Root>
      </section>
    </AssistantRuntimeProvider>
  );
};

/**
 * Displays inferred auto-routing summary + one-click M+ / M- taste memory buttons
 * below the latest assistant revision turn without static pill clutter.
 */
const AssistantTurnMeta: React.FC<{
  turns: DirectorChatTurn[];
  turnLookup: Map<string, DirectorChatTurn>;
  onSaveMemory: (turnId: string, polarity: 'M+' | 'M-', lesson: string) => Promise<void>;
}> = ({ turns, onSaveMemory }) => {
  const latest = turns[turns.length - 1];
  if (!latest || latest.role !== 'assistant' || (!latest.inferredPlan && !latest.suggestedMemory)) {
    return null;
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-slate-400">
      {latest.inferredPlan && (
        <span className="font-mono tabular-nums flex items-center gap-1.5">
          <Wand2 className="w-3 h-3 text-blue-400" />
          {latest.inferredPlan.targetDurationSec}s · {latest.inferredPlan.aspectRatio} ·{' '}
          {latest.inferredPlan.dominantRenderMode.replace('_', ' ')}
        </span>
      )}
      {latest.suggestedMemory && (
        <div className="flex items-center gap-1.5">
          {latest.memorySaved ? (
            <span className="text-emerald-400 font-mono">
              Saved to {latest.memorySaved} memory
            </span>
          ) : (
            <>
              <button
                type="button"
                data-testid="save-memory-positive"
                onClick={() =>
                  void onSaveMemory(latest.id, 'M+', latest.suggestedMemory!.lesson)
                }
                className="px-2 py-1 rounded bg-[#141C2B] hover:bg-emerald-600/20 text-emerald-300 flex items-center gap-1 cursor-pointer"
              >
                <ThumbsUp className="w-3 h-3" />
                Save M+
              </button>
              <button
                type="button"
                data-testid="save-memory-negative"
                onClick={() =>
                  void onSaveMemory(latest.id, 'M-', `Avoid: ${latest.suggestedMemory!.lesson}`)
                }
                className="px-2 py-1 rounded bg-[#141C2B] hover:bg-amber-600/20 text-amber-300 flex items-center gap-1 cursor-pointer"
              >
                <ThumbsDown className="w-3 h-3" />
                Avoid M-
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
};
