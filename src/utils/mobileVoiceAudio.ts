import { safeFetchJson } from './safeFetchJson';

let sharedAudioCtx: AudioContext | null = null;
let audioUnlockedFlag = false;
let unlockListenerInstalled = false;
let activeAudioEl: HTMLAudioElement | null = null;

export type MicPermissionState = 'granted' | 'prompt' | 'denied' | 'unsupported' | 'unknown';

export interface BrowserVoiceDiagnostics {
  secureContext: boolean;
  micApiSupported: boolean;
  speechRecognitionSupported: boolean;
  speechSynthesisSupported: boolean;
  audioUnlocked: boolean;
  micPermission: MicPermissionState;
}

/**
 * Pure error mapper translating MediaDevices DOMExceptions and Web Speech API error codes
 * into clear, plain-English instructions so mobile & desktop users never hit silent mic failures.
 */
export function describeMicPermissionError(errOrCode: unknown): string {
  const code =
    typeof errOrCode === 'string'
      ? errOrCode
      : errOrCode && typeof errOrCode === 'object'
        ? String(
            (errOrCode as { error?: string; name?: string; message?: string }).error ||
              (errOrCode as { name?: string }).name ||
              (errOrCode as { message?: string }).message ||
              ''
          )
        : '';

  const lower = code.toLowerCase();

  if (
    lower.includes('notallowed') ||
    lower.includes('not-allowed') ||
    lower.includes('permissiondenied') ||
    lower.includes('service-not-allowed')
  ) {
    return 'Microphone access is blocked. Tap the lock icon in your browser address bar, allow Microphone, and tap Push to Talk again.';
  }

  if (
    lower.includes('notfound') ||
    lower.includes('devicesnotfound') ||
    lower.includes('audio-capture')
  ) {
    return 'No working microphone was detected on this device. Connect a mic or type your direction below.';
  }

  if (lower.includes('notreadable') || lower.includes('trackstart')) {
    return 'Your microphone is busy in another app or tab. Close other voice apps and try again.';
  }

  if (lower.includes('securityerror') || lower.includes('insecure')) {
    return 'Microphone capture requires a secure HTTPS connection. Open PulseCut over HTTPS or type below.';
  }

  if (lower.includes('no-speech')) {
    return 'No speech was heard. Tap Push to Talk and speak clearly close to your mic.';
  }

  if (lower.includes('network')) {
    return 'Voice recognition lost network connectivity. Check your connection or type your direction below.';
  }

  if (lower.includes('aborted')) {
    return 'Voice capture stopped. Tap Push to Talk whenever you are ready.';
  }

  return 'Could not start microphone capture on this browser. Check mic permissions or type your direction below.';
}

export function isMobileAudioUnlocked(): boolean {
  if (audioUnlockedFlag) return true;
  if (sharedAudioCtx && sharedAudioCtx.state === 'running') {
    audioUnlockedFlag = true;
    return true;
  }
  return false;
}

/**
 * Unlocks Web Audio & mobile HTML5 audio playback cleanly on the first user tap/click.
 * Safe to call repeatedly — never creates duplicate AudioContexts.
 */
export async function unlockMobileAudio(): Promise<boolean> {
  if (typeof window === 'undefined') return false;

  try {
    const AudioCtxCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

    if (AudioCtxCtor) {
      if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
        sharedAudioCtx = new AudioCtxCtor();
      }
      if (sharedAudioCtx.state === 'suspended') {
        await sharedAudioCtx.resume();
      }
      // Play an inaudible 1-sample silent buffer to satisfy iOS Safari / Android Chrome gesture gate
      try {
        const buffer = sharedAudioCtx.createBuffer(1, 1, 22050);
        const source = sharedAudioCtx.createBufferSource();
        source.buffer = buffer;
        source.connect(sharedAudioCtx.destination);
        source.start(0);
      } catch {
        // Non-fatal if AudioContext is already unlocked
      }
      if (sharedAudioCtx.state === 'running') {
        audioUnlockedFlag = true;
      }
    } else {
      audioUnlockedFlag = true;
    }

    // Warm up speechSynthesis voices list gently on mobile browsers
    if ('speechSynthesis' in window && typeof window.speechSynthesis.getVoices === 'function') {
      try {
        window.speechSynthesis.getVoices();
      } catch {
        // Ignore
      }
    }
  } catch {
    return audioUnlockedFlag;
  }

  return audioUnlockedFlag;
}

/**
 * Installs a lightweight passive one-time listener that unlocks mobile audio on the user's very first tap.
 */
export function installMobileAudioUnlockListener(): () => void {
  if (typeof window === 'undefined' || unlockListenerInstalled) {
    return () => {};
  }
  unlockListenerInstalled = true;

  const handleFirstGesture = () => {
    void unlockMobileAudio().then((unlocked) => {
      if (unlocked) {
        window.removeEventListener('pointerdown', handleFirstGesture);
        window.removeEventListener('touchstart', handleFirstGesture);
        window.removeEventListener('keydown', handleFirstGesture);
        unlockListenerInstalled = false;
      }
    });
  };

  window.addEventListener('pointerdown', handleFirstGesture, { passive: true });
  window.addEventListener('touchstart', handleFirstGesture, { passive: true });
  window.addEventListener('keydown', handleFirstGesture, { passive: true });

  return () => {
    window.removeEventListener('pointerdown', handleFirstGesture);
    window.removeEventListener('touchstart', handleFirstGesture);
    window.removeEventListener('keydown', handleFirstGesture);
    unlockListenerInstalled = false;
  };
}

export async function probeBrowserVoiceDiagnostics(): Promise<BrowserVoiceDiagnostics> {
  if (typeof window === 'undefined') {
    return {
      secureContext: false,
      micApiSupported: false,
      speechRecognitionSupported: false,
      speechSynthesisSupported: false,
      audioUnlocked: false,
      micPermission: 'unsupported',
    };
  }

  const w = window as unknown as {
    SpeechRecognition?: unknown;
    webkitSpeechRecognition?: unknown;
  };

  const micApiSupported = Boolean(navigator.mediaDevices?.getUserMedia);
  let micPermission: MicPermissionState = micApiSupported ? 'unknown' : 'unsupported';

  if (micApiSupported && navigator.permissions?.query) {
    try {
      const status = await navigator.permissions.query({
        name: 'microphone' as PermissionName,
      });
      if (status.state === 'granted' || status.state === 'prompt' || status.state === 'denied') {
        micPermission = status.state;
      }
    } catch {
      // Safari / Firefox may reject permissions.query({ name: 'microphone' })
      micPermission = 'unknown';
    }
  }

  return {
    secureContext: Boolean(window.isSecureContext),
    micApiSupported,
    speechRecognitionSupported: Boolean(w.SpeechRecognition || w.webkitSpeechRecognition),
    speechSynthesisSupported: 'speechSynthesis' in window,
    audioUnlocked: isMobileAudioUnlocked(),
    micPermission,
  };
}

export async function testMicAndAudioNow(): Promise<{
  ok: boolean;
  audioUnlocked: boolean;
  micReady: boolean;
  detail: string;
}> {
  const audioUnlocked = await unlockMobileAudio();

  if (typeof window === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return {
      ok: false,
      audioUnlocked,
      micReady: false,
      detail: 'Microphone API is unavailable in this browser. Type your direction below instead.',
    };
  }

  if (!window.isSecureContext) {
    return {
      ok: false,
      audioUnlocked,
      micReady: false,
      detail: describeMicPermissionError('SecurityError'),
    };
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    for (const track of stream.getTracks()) {
      track.stop();
    }
    return {
      ok: true,
      audioUnlocked: true,
      micReady: true,
      detail: 'Microphone permission granted and mobile audio playback unlocked.',
    };
  } catch (err) {
    return {
      ok: false,
      audioUnlocked,
      micReady: false,
      detail: describeMicPermissionError(err),
    };
  }
}

export function stopDirectorSpeech(): void {
  if (activeAudioEl) {
    try {
      activeAudioEl.pause();
      activeAudioEl.src = '';
    } catch {
      // Ignore
    }
    activeAudioEl = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore
    }
  }
}

/**
 * Speaks a concise Director reply via:
 *   1. Telnyx TTS (/api/voice/tts)
 *   2. Gemini 3.8 Flash-Lite TTS (/api/voice/tts automatic server fallback)
 *   3. Browser Web Speech API (window.speechSynthesis fallback)
 */
export async function speakDirectorWithFallback(
  text: string,
  callbacks?: {
    onStart?: (provider: 'telnyx' | 'gemini_tts' | 'web_speech') => void;
    onEnd?: () => void;
    onBlocked?: (note: string) => void;
  }
): Promise<{ ok: boolean; provider: 'telnyx' | 'gemini_tts' | 'web_speech' | 'none' }> {
  const cleanText = text.replace(/\s+/g, ' ').trim().slice(0, 340);
  if (!cleanText) {
    callbacks?.onEnd?.();
    return { ok: false, provider: 'none' };
  }

  stopDirectorSpeech();
  await unlockMobileAudio();

  try {
    const res = await safeFetchJson<{
      ok?: boolean;
      provider?: 'telnyx' | 'gemini_tts' | 'web_speech_fallback';
      audioUrl?: string;
    }>('/api/voice/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: cleanText }),
    });

    if (res.ok && res.data?.audioUrl) {
      const provider = res.data.provider === 'gemini_tts' ? 'gemini_tts' : 'telnyx';
      const audio = new Audio(res.data.audioUrl);
      audio.preload = 'auto';
      activeAudioEl = audio;

      return await new Promise((resolve) => {
        let settled = false;
        const finish = (ok: boolean, resolvedProvider: 'telnyx' | 'gemini_tts' | 'web_speech' | 'none') => {
          if (settled) return;
          settled = true;
          if (activeAudioEl === audio) activeAudioEl = null;
          callbacks?.onEnd?.();
          resolve({ ok, provider: resolvedProvider });
        };

        audio.onended = () => finish(true, provider);
        audio.onerror = () => {
          if (activeAudioEl === audio) activeAudioEl = null;
          const wsOk = speakViaBrowserWebSpeech(cleanText, callbacks);
          if (!wsOk) finish(false, 'none');
          else {
            settled = true;
            resolve({ ok: true, provider: 'web_speech' });
          }
        };

        callbacks?.onStart?.(provider);
        void audio.play().catch(() => {
          if (activeAudioEl === audio) activeAudioEl = null;
          const wsOk = speakViaBrowserWebSpeech(cleanText, callbacks);
          if (!wsOk) {
            callbacks?.onBlocked?.('Tap Voice On once to allow audio playback on this device.');
            finish(false, 'none');
          } else {
            settled = true;
            resolve({ ok: true, provider: 'web_speech' });
          }
        });
      });
    }
  } catch {
    // Fall through cleanly to Web Speech API
  }

  const spoke = speakViaBrowserWebSpeech(cleanText, callbacks);
  if (spoke) {
    return { ok: true, provider: 'web_speech' };
  }
  callbacks?.onEnd?.();
  return { ok: false, provider: 'none' };
}

function speakViaBrowserWebSpeech(
  text: string,
  callbacks?: {
    onStart?: (provider: 'telnyx' | 'gemini_tts' | 'web_speech') => void;
    onEnd?: () => void;
  }
): boolean {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return false;
  }
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 1.03;
    utter.pitch = 1.0;
    utter.onstart = () => callbacks?.onStart?.('web_speech');
    utter.onend = () => callbacks?.onEnd?.();
    utter.onerror = () => callbacks?.onEnd?.();
    callbacks?.onStart?.('web_speech');
    window.speechSynthesis.speak(utter);
    return true;
  } catch {
    return false;
  }
}
