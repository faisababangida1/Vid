export type DirectorVoiceId =
  | 'Telnyx.Ultra.Clara'
  | 'Telnyx.Ultra.aura'
  | 'gemini_warm'
  | 'gemini_crisp';

export interface DirectorVoicePreset {
  id: DirectorVoiceId;
  label: string;
  shortLabel: string;
  provider: 'telnyx' | 'gemini_tts';
  telnyxVoice?: string;
  geminiVoice: 'Kore' | 'Puck' | 'Zephyr';
  geminiStyle: string;
  description: string;
}

export const DIRECTOR_VOICE_STORAGE_KEY = 'pulsecut_director_voice_v1';
export const DEFAULT_DIRECTOR_VOICE_ID: DirectorVoiceId = 'Telnyx.Ultra.Clara';

export const DIRECTOR_VOICE_PRESETS: readonly DirectorVoicePreset[] = [
  {
    id: 'Telnyx.Ultra.Clara',
    label: 'Telnyx · Clara',
    shortLabel: 'Clara',
    provider: 'telnyx',
    telnyxVoice: 'Telnyx.Ultra.Clara',
    geminiVoice: 'Kore',
    geminiStyle: 'Warm, calm, conversational personal Creative Director voice, natural human pacing',
    description: 'Telnyx Ultra neural voice (warm, clear)',
  },
  {
    id: 'Telnyx.Ultra.aura',
    label: 'Telnyx · Aura',
    shortLabel: 'Aura',
    provider: 'telnyx',
    telnyxVoice: 'Telnyx.Ultra.aura',
    geminiVoice: 'Zephyr',
    geminiStyle: 'Smooth, expressive, modern Creative Director voice, poised conversational pacing',
    description: 'Telnyx Ultra neural voice (smooth, expressive)',
  },
  {
    id: 'gemini_warm',
    label: 'Gemini TTS · Warm',
    shortLabel: 'Gemini Warm',
    provider: 'gemini_tts',
    telnyxVoice: 'Telnyx.Ultra.Clara',
    geminiVoice: 'Kore',
    geminiStyle: 'Warm, grounded, collaborative Creative Director voice with natural human rhythm',
    description: 'Gemini 3.8 Flash-Lite neural TTS (warm)',
  },
  {
    id: 'gemini_crisp',
    label: 'Gemini TTS · Crisp',
    shortLabel: 'Gemini Crisp',
    provider: 'gemini_tts',
    telnyxVoice: 'Telnyx.Ultra.aura',
    geminiVoice: 'Puck',
    geminiStyle: 'Crisp, bright, articulate Creative Director voice with sharp studio clarity',
    description: 'Gemini 3.8 Flash-Lite neural TTS (crisp)',
  },
] as const;

export function normalizeDirectorVoiceId(raw: unknown): DirectorVoiceId {
  const value = String(raw || '').trim();
  const exact = DIRECTOR_VOICE_PRESETS.find((v) => v.id === value);
  if (exact) return exact.id;
  const lower = value.toLowerCase();
  if (lower === 'clara' || lower.includes('clara')) return 'Telnyx.Ultra.Clara';
  if (lower === 'aura' || lower.includes('aura')) return 'Telnyx.Ultra.aura';
  if (lower.includes('crisp') || lower === 'puck') return 'gemini_crisp';
  if (lower.includes('warm') || lower === 'kore' || lower === 'gemini') return 'gemini_warm';
  return DEFAULT_DIRECTOR_VOICE_ID;
}

export function getDirectorVoicePreset(raw: unknown): DirectorVoicePreset {
  const id = normalizeDirectorVoiceId(raw);
  return (
    DIRECTOR_VOICE_PRESETS.find((v) => v.id === id) || DIRECTOR_VOICE_PRESETS[0]
  );
}

/**
 * Detects natural-language requests to change the Director's voice in chat
 * (e.g. "change your voice to Aura", "switch to Gemini Crisp", "use a different voice").
 */
export function resolveRequestedVoiceFromMessage(
  message: string,
  currentVoiceId: DirectorVoiceId = DEFAULT_DIRECTOR_VOICE_ID
): DirectorVoiceId | null {
  const lower = message.trim().toLowerCase();
  const isVoiceRequest =
    /\b(change|switch|use|set|swap|pick|try|give\s+me)\s+(your\s+|the\s+|my\s+|a\s+)?(different\s+|another\s+|new\s+|director\s+)?voice\b/.test(
      lower
    ) ||
    /\b(voice\s+to|switch\s+to|use)\s+(telnyx\.ultra\.)?(clara|aura|gemini\s*(tts\s*)?(warm|crisp)|warm\s+voice|crisp\s+voice)\b/.test(
      lower
    ) ||
    /\b(clara|aura|gemini\s+warm|gemini\s+crisp)\s+voice\b/.test(lower) ||
    /\bsound\s+(warmer|crisper|more\s+crisp|more\s+warm|different)\b/.test(lower);

  if (!isVoiceRequest) return null;

  if (/\bclara\b/.test(lower)) return 'Telnyx.Ultra.Clara';
  if (/\baura\b/.test(lower)) return 'Telnyx.Ultra.aura';
  if (/\b(crisp|crisper|puck)\b/.test(lower)) return 'gemini_crisp';
  if (/\b(warm|warmer|kore)\b/.test(lower)) return 'gemini_warm';
  if (/\bgemini\b/.test(lower)) {
    return currentVoiceId === 'gemini_warm' ? 'gemini_crisp' : 'gemini_warm';
  }
  if (/\btelnyx\b/.test(lower)) {
    return currentVoiceId === 'Telnyx.Ultra.Clara'
      ? 'Telnyx.Ultra.aura'
      : 'Telnyx.Ultra.Clara';
  }

  // Generic "change your voice" -> rotate to the next preset
  const idx = DIRECTOR_VOICE_PRESETS.findIndex((v) => v.id === currentVoiceId);
  const next = DIRECTOR_VOICE_PRESETS[(idx + 1 + DIRECTOR_VOICE_PRESETS.length) % DIRECTOR_VOICE_PRESETS.length];
  return next.id;
}

export function loadSavedDirectorVoice(): DirectorVoiceId {
  if (typeof window === 'undefined') return DEFAULT_DIRECTOR_VOICE_ID;
  try {
    const raw = window.localStorage.getItem(DIRECTOR_VOICE_STORAGE_KEY);
    return raw ? normalizeDirectorVoiceId(raw) : DEFAULT_DIRECTOR_VOICE_ID;
  } catch {
    return DEFAULT_DIRECTOR_VOICE_ID;
  }
}

export function saveDirectorVoice(voiceId: DirectorVoiceId): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DIRECTOR_VOICE_STORAGE_KEY, voiceId);
  } catch {
    // Ignore private-mode storage restrictions
  }
}
