import type { DirectorScene, SfxTriggerType, TrailerProject } from '../types/trailer';
import { masterStereoPcmToLufs } from './audioMastering';
import { clamp } from './physics';
import {
  beatsToSeconds,
  getTotalDurationSec,
  recalculateSceneStartBeats,
} from './timeline';
import { computeMusicalDropTimestampSec } from './visualDirection';

function createNoiseBuffer(ctx: BaseAudioContext, durationSec: number, seedStart = 1337): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let seed = seedStart;
  for (let i = 0; i < length; i++) {
    seed = (seed * 16807) % 2147483647;
    data[i] = ((seed - 1) / 2147483646) * 2 - 1;
  }
  return buffer;
}

function createSoftSaturationCurve(): Float32Array<ArrayBuffer> {
  const n = 512;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    curve[i] = Math.tanh(x * 1.85);
  }
  return curve;
}

/**
 * Layered Cinema-Grade Procedural Foley Synthesis:
 * - `whoosh`: Dual-band stereo air sweep (designed to lead fast camera transitions by -95ms)
 * - `soft_click`: Tactile mechanical switch + glass transient anchored strictly at 0ms landing
 * - `chime`: Warm filtered harmonic fifth/ninth glass bell anchored at 0ms
 * - `bass_drop`: Sub-impact + warm upper-bass body
 * - `scan_hum`: Silky dual-detuned optical resonant shimmer
 */
export function triggerProceduralSfxOnContext(
  ctx: BaseAudioContext,
  destination: AudioNode,
  type: SfxTriggerType,
  whenSec: number,
  gainScale = 0.82
): void {
  const start = Math.max(ctx.currentTime, whenSec);

  if (type === 'whoosh') {
    const dur = 0.32;
    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = createNoiseBuffer(ctx, dur, 4219);

    // Layer 1: Warm low-mid air rush body
    const bodyFilter = ctx.createBiquadFilter();
    bodyFilter.type = 'bandpass';
    bodyFilter.Q.setValueAtTime(1.6, start);
    bodyFilter.frequency.setValueAtTime(160, start);
    bodyFilter.frequency.exponentialRampToValueAtTime(980, start + dur * 0.42);
    bodyFilter.frequency.exponentialRampToValueAtTime(210, start + dur);

    // Layer 2: Silky high-frequency air sheen
    const sheenFilter = ctx.createBiquadFilter();
    sheenFilter.type = 'bandpass';
    sheenFilter.Q.setValueAtTime(2.4, start);
    sheenFilter.frequency.setValueAtTime(950, start);
    sheenFilter.frequency.exponentialRampToValueAtTime(4200, start + dur * 0.45);
    sheenFilter.frequency.exponentialRampToValueAtTime(1100, start + dur);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0008, start);
    env.gain.linearRampToValueAtTime(0.28 * gainScale, start + dur * 0.36);
    env.gain.exponentialRampToValueAtTime(0.0008, start + dur);

    const sheenGain = ctx.createGain();
    sheenGain.gain.setValueAtTime(0.42, start);

    noiseSrc.connect(bodyFilter);
    noiseSrc.connect(sheenFilter);
    bodyFilter.connect(env);
    sheenFilter.connect(sheenGain);
    sheenGain.connect(env);
    env.connect(destination);

    noiseSrc.start(start);
    noiseSrc.stop(start + dur);
  } else if (type === 'soft_click') {
    // Layer 1: Crisp mechanical transient snap
    const snapOsc = ctx.createOscillator();
    snapOsc.type = 'sine';
    snapOsc.frequency.setValueAtTime(2450, start);
    snapOsc.frequency.exponentialRampToValueAtTime(310, start + 0.022);

    const snapGain = ctx.createGain();
    snapGain.gain.setValueAtTime(0.32 * gainScale, start);
    snapGain.gain.exponentialRampToValueAtTime(0.0008, start + 0.026);

    snapOsc.connect(snapGain);
    snapGain.connect(destination);
    snapOsc.start(start);
    snapOsc.stop(start + 0.028);

    // Layer 2: Micro tactile noise body (6ms)
    const clickNoise = ctx.createBufferSource();
    clickNoise.buffer = createNoiseBuffer(ctx, 0.015, 8813);
    const hp = ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.setValueAtTime(3400, start);
    hp.Q.setValueAtTime(1.8, start);
    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.18 * gainScale, start);
    nGain.gain.exponentialRampToValueAtTime(0.0008, start + 0.012);

    clickNoise.connect(hp);
    hp.connect(nGain);
    nGain.connect(destination);
    clickNoise.start(start);
    clickNoise.stop(start + 0.014);
  } else if (type === 'chime') {
    // Warm modern glass chord (C5, G5, D6) passed through warm lowpass filter
    const notes = [523.25, 783.99, 1174.66];
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(3200, start);
    lp.frequency.exponentialRampToValueAtTime(1100, start + 0.65);
    lp.connect(destination);

    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      osc.type = idx === 0 ? 'triangle' : 'sine';
      const onset = start + idx * 0.018;
      osc.frequency.setValueAtTime(freq, onset);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0008, onset);
      gain.gain.linearRampToValueAtTime((0.18 / (idx + 1)) * gainScale, onset + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0006, onset + 0.68);

      osc.connect(gain);
      gain.connect(lp);
      osc.start(onset);
      osc.stop(onset + 0.72);
    });
  } else if (type === 'bass_drop') {
    // Sub impact + phone-speaker 130Hz harmonic punch
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(118, start);
    sub.frequency.exponentialRampToValueAtTime(34, start + 0.68);

    const upper = ctx.createOscillator();
    upper.type = 'triangle';
    upper.frequency.setValueAtTime(168, start);
    upper.frequency.exponentialRampToValueAtTime(68, start + 0.42);

    const upperLp = ctx.createBiquadFilter();
    upperLp.type = 'lowpass';
    upperLp.frequency.setValueAtTime(240, start);

    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.001, start);
    subGain.gain.linearRampToValueAtTime(0.48 * gainScale, start + 0.018);
    subGain.gain.exponentialRampToValueAtTime(0.0008, start + 0.74);

    const upperGain = ctx.createGain();
    upperGain.gain.setValueAtTime(0.22 * gainScale, start);
    upperGain.gain.exponentialRampToValueAtTime(0.0008, start + 0.45);

    sub.connect(subGain);
    subGain.connect(destination);

    upper.connect(upperLp);
    upperLp.connect(upperGain);
    upperGain.connect(destination);

    sub.start(start);
    sub.stop(start + 0.76);
    upper.start(start);
    upper.stop(start + 0.48);
  } else if (type === 'scan_hum') {
    const dur = 0.72;
    [-4, 4].forEach((detuneCents) => {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.detune.setValueAtTime(detuneCents, start);
      osc.frequency.setValueAtTime(220, start);
      osc.frequency.exponentialRampToValueAtTime(440, start + dur);

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.setValueAtTime(4.5, start);
      bp.frequency.setValueAtTime(520, start);
      bp.frequency.exponentialRampToValueAtTime(1750, start + dur);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0008, start);
      g.gain.linearRampToValueAtTime(0.1 * gainScale, start + 0.08);
      g.gain.exponentialRampToValueAtTime(0.0008, start + dur);

      osc.connect(bp);
      bp.connect(g);
      g.connect(destination);
      osc.start(start);
      osc.stop(start + dur + 0.02);
    });
  } else if (type === 'paper_rustle') {
    // Crisp organic paper circular fold/rustle burst (2-stage high-band filtered noise)
    const dur = 0.24;
    const src = ctx.createBufferSource();
    src.buffer = createNoiseBuffer(ctx, dur, 7319);

    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(1600, start);

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.setValueAtTime(1.4, start);
    bp.frequency.setValueAtTime(2800, start);
    bp.frequency.exponentialRampToValueAtTime(5200, start + 0.08);
    bp.frequency.exponentialRampToValueAtTime(2400, start + dur);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.001, start);
    env.gain.linearRampToValueAtTime(0.24 * gainScale, start + 0.035);
    env.gain.exponentialRampToValueAtTime(0.06 * gainScale, start + 0.11);
    env.gain.linearRampToValueAtTime(0.2 * gainScale, start + 0.15);
    env.gain.exponentialRampToValueAtTime(0.0008, start + dur);

    src.connect(hp);
    hp.connect(bp);
    bp.connect(env);
    env.connect(destination);
    src.start(start);
    src.stop(start + dur + 0.01);
  } else if (type === 'camera_shutter') {
    // Crisp 2-click smartphone camera shutter snap (mirror-up + latch close 45ms apart)
    [0, 0.048].forEach((offset, idx) => {
      const t = start + offset;
      const noise = ctx.createBufferSource();
      noise.buffer = createNoiseBuffer(ctx, 0.03, 9101 + idx * 17);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.setValueAtTime(2.6, t);
      bp.frequency.setValueAtTime(idx === 0 ? 4100 : 3200, t);

      const g = ctx.createGain();
      g.gain.setValueAtTime((idx === 0 ? 0.34 : 0.24) * gainScale, t);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.026);

      noise.connect(bp);
      bp.connect(g);
      g.connect(destination);
      noise.start(t);
      noise.stop(t + 0.03);
    });
  } else if (type === 'notification_ping') {
    // Clean modern WhatsApp/iOS dual-tone warm notification ping (G5 -> C6)
    const tones = [
      { freq: 783.99, delay: 0, dur: 0.16, amp: 0.22 },
      { freq: 1046.5, delay: 0.065, dur: 0.32, amp: 0.24 },
    ];
    tones.forEach((tone) => {
      const t = start + tone.delay;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(tone.freq, t);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0008, t);
      g.gain.linearRampToValueAtTime(tone.amp * gainScale, t + 0.009);
      g.gain.exponentialRampToValueAtTime(0.0008, t + tone.dur);

      osc.connect(g);
      g.connect(destination);
      osc.start(t);
      osc.stop(t + tone.dur + 0.01);
    });
  }
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

const mediaArrayBufferCache = new Map<string, ArrayBuffer>();

/**
 * Purges cached audio ArrayBuffers when resetting workspace or producing a new video
 * so stale audio from Video #1 can never leak into Video #2.
 */
export function clearAudioMediaCache(): void {
  mediaArrayBufferCache.clear();
}

async function fetchMediaArrayBuffer(url: string): Promise<ArrayBuffer | null> {
  if (!url) return null;
  const cached = mediaArrayBufferCache.get(url);
  if (cached) {
    return cached.slice(0);
  }
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const ab = await res.arrayBuffer();
    if (ab.byteLength < 48) return null;
    if (mediaArrayBufferCache.size > 16) {
      const oldestKey = mediaArrayBufferCache.keys().next().value;
      if (oldestKey) mediaArrayBufferCache.delete(oldestKey);
    }
    mediaArrayBufferCache.set(url, ab);
    return ab.slice(0);
  } catch {
    return null;
  }
}

export interface DecodedVoiceAssets {
  unifiedBuffer: AudioBuffer | null;
  perSceneBuffers: Map<string, AudioBuffer>;
  lyriaMusicBuffer: AudioBuffer | null;
}

export async function decodeVoiceoverAssets(
  ctx: BaseAudioContext,
  project: TrailerProject
): Promise<DecodedVoiceAssets> {
  let unifiedBuffer: AudioBuffer | null = null;
  if (project.unifiedVoiceoverUrl) {
    const ab = await fetchMediaArrayBuffer(project.unifiedVoiceoverUrl);
    if (ab) {
      try {
        unifiedBuffer = await ctx.decodeAudioData(ab);
      } catch {
        unifiedBuffer = null;
      }
    }
  }
  if (!unifiedBuffer && project.unifiedVoiceoverWavBase64) {
    try {
      const ab = base64ToArrayBuffer(project.unifiedVoiceoverWavBase64);
      unifiedBuffer = await ctx.decodeAudioData(ab.slice(0));
    } catch {
      unifiedBuffer = null;
    }
  }

  let lyriaMusicBuffer: AudioBuffer | null = null;
  if (project.useStudioMusic !== false) {
    if (project.lyriaMusicUrl) {
      const ab = await fetchMediaArrayBuffer(project.lyriaMusicUrl);
      if (ab) {
        try {
          lyriaMusicBuffer = await ctx.decodeAudioData(ab);
        } catch {
          lyriaMusicBuffer = null;
        }
      }
    }
    if (!lyriaMusicBuffer && project.lyriaMusicBase64) {
      try {
        const ab = base64ToArrayBuffer(project.lyriaMusicBase64);
        lyriaMusicBuffer = await ctx.decodeAudioData(ab.slice(0));
      } catch {
        lyriaMusicBuffer = null;
      }
    }
  }

  const perSceneBuffers = new Map<string, AudioBuffer>();
  for (const [sceneId, clip] of Object.entries(project.voiceoverClips || {})) {
    if (!clip?.wavBase64) continue;
    try {
      const ab = base64ToArrayBuffer(clip.wavBase64);
      const decoded = await ctx.decodeAudioData(ab.slice(0));
      perSceneBuffers.set(sceneId, decoded);
    } catch {
      // Skip malformed individual clip
    }
  }

  return { unifiedBuffer, perSceneBuffers, lyriaMusicBuffer };
}

function findSceneIndexAtTime(scenes: DirectorScene[], timeSec: number, bpm: number): number {
  for (let i = 0; i < scenes.length; i++) {
    const s = scenes[i];
    const start = s.startTimeSec ?? beatsToSeconds(s.startBeat, bpm);
    const dur = s.durationSec ?? beatsToSeconds(s.durationBeats, bpm);
    if (timeSec < start + dur || i === scenes.length - 1) {
      return i;
    }
  }
  return 0;
}

/**
 * Schedules the 4-Stem Adaptive Electronic/Cinematic Score (ZERO 8-bit chiptune synths!),
 * Psychoacoustic Foley (-95ms whoosh lead + 0ms click/chime lock), and Unified Gemini 3.8
 * Voiceover Track with smooth sidechain ducking onto live or offline Web Audio contexts.
 */
export function scheduleFullTrailerScore(
  ctx: BaseAudioContext,
  project: TrailerProject,
  voiceAssets: DecodedVoiceAssets,
  playheadOffsetSec = 0,
  anchorTimeSec = 0
): void {
  const { bpm } = project.format;
  const normalizedScenes = recalculateSceneStartBeats(project.scenes, bpm);
  const totalDurationSec = getTotalDurationSec(normalizedScenes, bpm);
  const beatDur = 60 / bpm;
  const totalBeats = Math.ceil(totalDurationSec / beatDur);

  // Live bus limiter/compressor so browser preview maintains crisp -1 dBTP headroom
  const masterCompressor = ctx.createDynamicsCompressor();
  masterCompressor.threshold.setValueAtTime(-11, anchorTimeSec);
  masterCompressor.knee.setValueAtTime(8, anchorTimeSec);
  masterCompressor.ratio.setValueAtTime(4.5, anchorTimeSec);
  masterCompressor.attack.setValueAtTime(0.003, anchorTimeSec);
  masterCompressor.release.setValueAtTime(0.14, anchorTimeSec);

  const masterGain = ctx.createGain();
  masterGain.gain.setValueAtTime(0.9, anchorTimeSec);
  masterCompressor.connect(masterGain);
  masterGain.connect(ctx.destination);

  const musicBus = ctx.createGain();
  const baseMusicVol = clamp(project.musicVolume, 0, 1);
  musicBus.gain.setValueAtTime(baseMusicVol, anchorTimeSec);
  musicBus.connect(masterCompressor);

  const sfxBus = ctx.createGain();
  sfxBus.gain.setValueAtTime(clamp(project.sfxVolume, 0, 1), anchorTimeSec);
  sfxBus.connect(masterCompressor);

  const voiceBus = ctx.createGain();
  voiceBus.gain.setValueAtTime(clamp(project.voiceVolume, 0, 1), anchorTimeSec);
  voiceBus.connect(masterCompressor);

  // Determine the Hero Product Reveal / Musical Drop timestamp (3.0s - 9.8s window)
  const revealDropSec = computeMusicalDropTimestampSec(normalizedScenes, bpm);

  const hasLyriaStudioMusic = Boolean(
    voiceAssets.lyriaMusicBuffer && project.useStudioMusic !== false
  );

  // =========================================================================
  // LYRIA 3 STUDIO MUSIC TRACK + DYNAMIC DROP ARRANGEMENT (240 Hz -> 20,000 Hz)
  // =========================================================================
  if (hasLyriaStudioMusic && voiceAssets.lyriaMusicBuffer) {
    const lyriaBuf = voiceAssets.lyriaMusicBuffer;
    const playLen = Math.max(0.1, totalDurationSec - playheadOffsetSec);
    if (playLen > 0.1 && lyriaBuf.duration > 0.2) {
      const lyriaSrc = ctx.createBufferSource();
      lyriaSrc.buffer = lyriaBuf;
      lyriaSrc.loop = true;

      const dropLowpass = ctx.createBiquadFilter();
      dropLowpass.type = 'lowpass';
      dropLowpass.Q.setValueAtTime(0.85, anchorTimeSec);

      const dropGain = ctx.createGain();

      if (playheadOffsetSec < revealDropSec - 0.04) {
        // Cold Open / Act 1 restraint: muffled 240 Hz warm bed at -11 dB so voice + dry foley cut through
        const dropCtxTime = anchorTimeSec + (revealDropSec - playheadOffsetSec);
        dropLowpass.frequency.setValueAtTime(240, anchorTimeSec);
        dropLowpass.frequency.setValueAtTime(280, Math.max(anchorTimeSec, dropCtxTime - 0.08));
        dropLowpass.frequency.exponentialRampToValueAtTime(20000, dropCtxTime + 0.055);

        dropGain.gain.setValueAtTime(0.28, anchorTimeSec);
        dropGain.gain.setValueAtTime(0.32, Math.max(anchorTimeSec, dropCtxTime - 0.06));
        dropGain.gain.linearRampToValueAtTime(0.95, dropCtxTime + 0.05);
      } else {
        dropLowpass.frequency.setValueAtTime(20000, anchorTimeSec);
        dropGain.gain.setValueAtTime(0.95, anchorTimeSec);
      }

      // Smooth tail fade out in last 0.45s
      const endCtxTime = anchorTimeSec + playLen;
      if (playLen > 0.8) {
        dropGain.gain.setValueAtTime(0.95, Math.max(anchorTimeSec, endCtxTime - 0.45));
        dropGain.gain.exponentialRampToValueAtTime(0.001, endCtxTime);
      }

      lyriaSrc.connect(dropLowpass);
      dropLowpass.connect(dropGain);
      dropGain.connect(musicBus);

      const loopOffset = playheadOffsetSec % lyriaBuf.duration;
      lyriaSrc.start(anchorTimeSec, loopOffset, playLen + 0.05);
    }
  }

  // =========================================================================
  // STEM 1: Warm Filtered Analog Poly-Pad (Fallback when Lyria 3 Studio Music is absent)
  // =========================================================================
  const chordVoicings: number[][] = [
    [130.81, 196.0, 233.08, 293.66], // Cm9
    [103.83, 155.56, 196.0, 261.63], // AbMaj9
    [87.31, 130.81, 155.56, 207.65], // Fm9
    [98.0, 146.83, 174.61, 261.63],  // G7sus4
  ];

  const barDurSec = beatDur * 4;
  const totalBars = hasLyriaStudioMusic ? 0 : Math.ceil(totalDurationSec / barDurSec);
  const saturatorCurve = createSoftSaturationCurve();

  for (let bar = 0; bar < totalBars; bar++) {
    const barStartSec = bar * barDurSec;
    const barEndSec = Math.min(totalDurationSec + 0.4, barStartSec + barDurSec + 0.25);
    if (barEndSec <= playheadOffsetSec) continue;

    const startCtx = anchorTimeSec + Math.max(0, barStartSec - playheadOffsetSec);
    const durPlay = Math.max(0.1, barEndSec - Math.max(barStartSec, playheadOffsetSec));
    const isPreReveal = barStartSec + barDurSec * 0.5 < revealDropSec;

    const padFilter = ctx.createBiquadFilter();
    padFilter.type = 'lowpass';
    padFilter.Q.setValueAtTime(1.2, startCtx);
    // Darker moody analog warmth in Cold Open; opens smoothly into rich silk pad after reveal
    padFilter.frequency.setValueAtTime(isPreReveal ? 440 : 980, startCtx);
    padFilter.frequency.linearRampToValueAtTime(isPreReveal ? 620 : 1280, startCtx + durPlay * 0.7);

    const padGain = ctx.createGain();
    padGain.gain.setValueAtTime(0.001, startCtx);
    padGain.gain.linearRampToValueAtTime(0.085, startCtx + Math.min(0.28, durPlay * 0.25));
    padGain.gain.setValueAtTime(0.085, startCtx + Math.max(0.05, durPlay - 0.24));
    padGain.gain.exponentialRampToValueAtTime(0.0008, startCtx + durPlay);

    padFilter.connect(padGain);
    padGain.connect(musicBus);

    const chord = chordVoicings[bar % chordVoicings.length];
    chord.forEach((freq, nIdx) => {
      [-6, 6].forEach((detune) => {
        const osc = ctx.createOscillator();
        osc.type = nIdx === 0 ? 'triangle' : 'sawtooth';
        osc.frequency.setValueAtTime(freq, startCtx);
        osc.detune.setValueAtTime(detune, startCtx);
        osc.connect(padFilter);
        osc.start(startCtx);
        osc.stop(startCtx + durPlay + 0.02);
      });
    });
  }

  // =========================================================================
  // STEM 4: Hero Reveal Tension Riser (swells across 3.5 beats into Act III Product Reveal)
  // =========================================================================
  const riserDur = Math.min(beatDur * 3.5, Math.max(0.8, revealDropSec - 0.2));
  const riserStartTimeline = Math.max(0, revealDropSec - riserDur);
  if (revealDropSec > playheadOffsetSec && riserDur > 0.4) {
    const startCtx = anchorTimeSec + Math.max(0, riserStartTimeline - playheadOffsetSec);
    const activeDur = Math.max(0.15, revealDropSec - Math.max(riserStartTimeline, playheadOffsetSec));

    const riserNoise = ctx.createBufferSource();
    riserNoise.buffer = createNoiseBuffer(ctx, activeDur + 0.05, 7741);

    const riserBp = ctx.createBiquadFilter();
    riserBp.type = 'bandpass';
    riserBp.Q.setValueAtTime(3.2, startCtx);
    riserBp.frequency.setValueAtTime(260, startCtx);
    riserBp.frequency.exponentialRampToValueAtTime(3400, startCtx + activeDur);

    const riserEnv = ctx.createGain();
    riserEnv.gain.setValueAtTime(0.001, startCtx);
    riserEnv.gain.exponentialRampToValueAtTime(0.24, startCtx + activeDur * 0.96);
    riserEnv.gain.linearRampToValueAtTime(0.0005, startCtx + activeDur);

    riserNoise.connect(riserBp);
    riserBp.connect(riserEnv);
    riserEnv.connect(musicBus);
    riserNoise.start(startCtx);
    riserNoise.stop(startCtx + activeDur + 0.02);
  }

  // =========================================================================
  // STEM 2 (Deep Sub + 100-180Hz Phone-Speaker Harmonics Bass) &
  // STEM 3 (Crisp Modern Minimal Percussion — Muted in Scene 1 Cold Open!)
  // =========================================================================
  const bassRoots = [65.41, 51.91, 43.65, 49.0]; // C2, Ab1, F1, G1
  const shakerBuffer = createNoiseBuffer(ctx, 0.032, 9921);

  // Shared bus DSP nodes (reused across all beats — eliminates hundreds of redundant AudioNodes!)
  const sharedHarmShaper = ctx.createWaveShaper();
  sharedHarmShaper.curve = saturatorCurve;
  const sharedHarmBp = ctx.createBiquadFilter();
  sharedHarmBp.type = 'bandpass';
  sharedHarmBp.frequency.setValueAtTime(148, anchorTimeSec);
  sharedHarmBp.Q.setValueAtTime(1.5, anchorTimeSec);
  sharedHarmShaper.connect(sharedHarmBp);
  sharedHarmBp.connect(musicBus);

  const sharedHatHp = ctx.createBiquadFilter();
  sharedHatHp.type = 'highpass';
  sharedHatHp.frequency.setValueAtTime(7600, anchorTimeSec);
  sharedHatHp.connect(musicBus);

  const activeBeatCount = hasLyriaStudioMusic ? 0 : totalBeats;
  for (let beat = 0; beat < activeBeatCount; beat++) {
    const beatTimelineSec = beat * beatDur;
    if (beatTimelineSec >= totalDurationSec) break;
    if (beatTimelineSec + beatDur < playheadOffsetSec) continue;

    const activeSceneIdx = findSceneIndexAtTime(normalizedScenes, beatTimelineSec, bpm);
    // Story arrangement law: keep drums & bass completely muted during Scene 1 Cold Open tension!
    if (activeSceneIdx === 0) continue;

    const isFullGroove = beatTimelineSec >= revealDropSec - 0.04;
    const startCtx = anchorTimeSec + Math.max(0, beatTimelineSec - playheadOffsetSec);

    // Stem 3A: Soft punchy modern kick (subtle pulse pre-reveal, full deep groove post-reveal)
    if (isFullGroove || beat % 2 === 0) {
      const kickOsc = ctx.createOscillator();
      kickOsc.type = 'sine';
      kickOsc.frequency.setValueAtTime(isFullGroove ? 126 : 96, startCtx);
      kickOsc.frequency.exponentialRampToValueAtTime(41, startCtx + 0.105);

      const kickGain = ctx.createGain();
      kickGain.gain.setValueAtTime(isFullGroove ? 0.34 : 0.16, startCtx);
      kickGain.gain.exponentialRampToValueAtTime(0.0008, startCtx + 0.165);

      kickOsc.connect(kickGain);
      kickGain.connect(musicBus);
      kickOsc.start(startCtx);
      kickOsc.stop(startCtx + 0.18);
    }

    // Stem 2: Deep Sub (43-65Hz) + Saturated 110-175Hz Phone-Speaker Harmonics Bass
    if (isFullGroove) {
      const barIdx = Math.floor(beat / 4) % bassRoots.length;
      const rootFreq = bassRoots[barIdx];

      // Pure sub foundation
      const subOsc = ctx.createOscillator();
      subOsc.type = 'sine';
      subOsc.frequency.setValueAtTime(rootFreq, startCtx);

      const subGain = ctx.createGain();
      subGain.gain.setValueAtTime(0.04, startCtx);
      subGain.gain.linearRampToValueAtTime(0.24, startCtx + 0.075);
      subGain.gain.exponentialRampToValueAtTime(0.04, startCtx + beatDur * 0.94);

      subOsc.connect(subGain);
      subGain.connect(musicBus);
      subOsc.start(startCtx);
      subOsc.stop(startCtx + beatDur * 0.96);

      // 110-180Hz harmonic warmth layer routed through shared saturator + bandpass bus
      const harmOsc = ctx.createOscillator();
      harmOsc.type = 'sawtooth';
      harmOsc.frequency.setValueAtTime(rootFreq * 2, startCtx);

      const harmGain = ctx.createGain();
      harmGain.gain.setValueAtTime(0.02, startCtx);
      harmGain.gain.linearRampToValueAtTime(0.15, startCtx + 0.07);
      harmGain.gain.exponentialRampToValueAtTime(0.015, startCtx + beatDur * 0.92);

      harmOsc.connect(harmGain);
      harmGain.connect(sharedHarmShaper);
      harmOsc.start(startCtx);
      harmOsc.stop(startCtx + beatDur * 0.95);
    }

    // Stem 3B: Crisp minimal 8th/16th filtered micro-shaker ticks through shared highpass bus
    for (let sub = 0; sub < 2; sub++) {
      const subSec = beatTimelineSec + sub * (beatDur * 0.5);
      if (subSec < playheadOffsetSec || subSec >= totalDurationSec) continue;
      const subStart = anchorTimeSec + (subSec - playheadOffsetSec);

      const hat = ctx.createBufferSource();
      hat.buffer = shakerBuffer;

      const hatGain = ctx.createGain();
      const vel = sub === 1 ? (isFullGroove ? 0.085 : 0.04) : isFullGroove ? 0.038 : 0.018;
      hatGain.gain.setValueAtTime(vel, subStart);
      hatGain.gain.exponentialRampToValueAtTime(0.0006, subStart + 0.028);

      hat.connect(hatGain);
      hatGain.connect(sharedHatHp);
      hat.start(subStart);
    }

    if (isFullGroove && beat % 2 === 1) {
      const rim = ctx.createOscillator();
      rim.type = 'triangle';
      rim.frequency.setValueAtTime(420, startCtx);
      rim.frequency.exponentialRampToValueAtTime(175, startCtx + 0.038);

      const rimGain = ctx.createGain();
      rimGain.gain.setValueAtTime(0.11, startCtx);
      rimGain.gain.exponentialRampToValueAtTime(0.0006, startCtx + 0.045);

      rim.connect(rimGain);
      rimGain.connect(musicBus);
      rim.start(startCtx);
      rim.stop(startCtx + 0.05);
    }
  }

  // =========================================================================
  // LAYERED FOLEY TRIGGERS (-95ms Psychoacoustic Whoosh Lead + 0ms Click Lock)
  // =========================================================================
  for (const scene of normalizedScenes) {
    const sceneStartSec = scene.startTimeSec ?? beatsToSeconds(scene.startBeat, bpm);
    for (const trig of scene.sfxTriggers) {
      const leadLagSec = (trig.offsetMs ?? (trig.type === 'whoosh' ? -95 : 0)) / 1000;
      const trigTimelineSec = Math.max(
        0,
        sceneStartSec + beatsToSeconds(trig.beatOffset, bpm) + leadLagSec
      );
      if (trigTimelineSec < playheadOffsetSec) continue;
      const when = anchorTimeSec + (trigTimelineSec - playheadOffsetSec);
      triggerProceduralSfxOnContext(ctx, sfxBus, trig.type, when, 0.95);
    }
  }

  // =========================================================================
  // UNIFIED GEMINI 3.8 VOICEOVER TRACK + SMOOTH SIDECHAIN MUSIC DUCKING
  // =========================================================================
  if (voiceAssets.unifiedBuffer) {
    const vo = voiceAssets.unifiedBuffer;
    if (vo.duration > playheadOffsetSec) {
      const startInCtx = anchorTimeSec;
      const offset = Math.max(0, playheadOffsetSec);
      const playDur = Math.max(0.05, vo.duration - offset);

      const src = ctx.createBufferSource();
      src.buffer = vo;
      src.connect(voiceBus);
      src.start(startInCtx, offset, playDur);

      // Smooth sidechain ducking (-6.5 dB -> 0.47x) under active narration phrases
      const duckVol = baseMusicVol * 0.46;
      musicBus.gain.setValueAtTime(duckVol, startInCtx);
      musicBus.gain.setValueAtTime(duckVol, startInCtx + Math.max(0, playDur - 0.18));
      musicBus.gain.linearRampToValueAtTime(baseMusicVol, startInCtx + playDur + 0.25);
    }
  } else {
    // Legacy per-scene clip playback fallback if individual clips exist
    for (const scene of normalizedScenes) {
      const voBuffer = voiceAssets.perSceneBuffers.get(scene.id);
      if (!voBuffer) continue;
      const sceneStartSec = (scene.startTimeSec ?? beatsToSeconds(scene.startBeat, bpm)) + 0.04;
      const clipEndSec = sceneStartSec + voBuffer.duration;
      if (clipEndSec <= playheadOffsetSec) continue;

      const startInContext = anchorTimeSec + Math.max(0, sceneStartSec - playheadOffsetSec);
      const bufferOffset = Math.max(0, playheadOffsetSec - sceneStartSec);
      const playDuration = Math.max(0.05, voBuffer.duration - bufferOffset);

      const src = ctx.createBufferSource();
      src.buffer = voBuffer;
      src.connect(voiceBus);
      src.start(startInContext, bufferOffset, playDuration);

      const duckLevel = baseMusicVol * 0.46;
      musicBus.gain.setValueAtTime(baseMusicVol, Math.max(anchorTimeSec, startInContext - 0.04));
      musicBus.gain.linearRampToValueAtTime(duckLevel, startInContext + 0.05);
      musicBus.gain.setValueAtTime(duckLevel, startInContext + Math.max(0.05, playDuration - 0.05));
      musicBus.gain.linearRampToValueAtTime(baseMusicVol, startInContext + playDuration + 0.15);
    }
  }
}

export class LiveStudioAudioController {
  private ctx: AudioContext | null = null;
  private isPlaying = false;

  private ensureContext(): AudioContext {
    if (!this.ctx || this.ctx.state === 'closed') {
      this.ctx = new AudioContext();
    }
    return this.ctx;
  }

  public async startPlayback(project: TrailerProject, fromSecond: number): Promise<number> {
    this.stopPlayback();
    const ctx = new AudioContext();
    this.ctx = ctx;
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    const voiceAssets = await decodeVoiceoverAssets(ctx, project);
    const anchor = ctx.currentTime + 0.03;
    scheduleFullTrailerScore(ctx, project, voiceAssets, fromSecond, anchor);
    this.isPlaying = true;
    return anchor;
  }

  public getCurrentContextTime(): number | null {
    if (!this.ctx || !this.isPlaying) return null;
    return this.ctx.currentTime;
  }

  public stopPlayback(): void {
    this.isPlaying = false;
    if (this.ctx) {
      const old = this.ctx;
      this.ctx = null;
      old.close().catch(() => {});
    }
  }

  public async auditionSfx(type: SfxTriggerType): Promise<void> {
    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    triggerProceduralSfxOnContext(ctx, ctx.destination, type, ctx.currentTime + 0.01, 0.9);
  }
}

/**
 * Renders the complete stereo 48kHz OfflineAudioContext mixdown and masters it
 * through the ITU-R BS.1770-4 K-weighted loudness normalizer + lookahead brickwall
 * limiter targeting `-16.0 LUFS` integrated and `-1.0 dBTP` true peak.
 */
export async function renderOfflineAudioMixdown(
  project: TrailerProject,
  durationSec: number
): Promise<AudioBuffer> {
  const sampleRate = 48000;
  const totalSamples = Math.max(sampleRate, Math.ceil(durationSec * sampleRate));
  const offlineCtx = new OfflineAudioContext(2, totalSamples, sampleRate);
  const voiceAssets = await decodeVoiceoverAssets(offlineCtx, project);
  scheduleFullTrailerScore(offlineCtx, project, voiceAssets, 0, 0);

  const rendered = await offlineCtx.startRendering();
  const left = rendered.getChannelData(0);
  const right = rendered.getChannelData(1);
  masterStereoPcmToLufs(left, right, sampleRate, -16.0, -1.0);
  return rendered;
}

/**
 * Encodes stereo PCM channel arrays into a 16-bit PCM RIFF WAV base64 string for
 * Server-Side FFmpeg 1080p MP4 muxing (pure logic, unit-testable in Node and browser).
 */
export function encodeStereoPcmToWavBase64(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number
): string {
  const numChannels = 2;
  const numFrames = Math.min(left.length, right.length);
  const bytesPerSample = 2;
  const dataBytes = numFrames * numChannels * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * bytesPerSample, true);
  view.setUint16(32, numChannels * bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    const l = Math.max(-1, Math.min(1, left[i]));
    const r = Math.max(-1, Math.min(1, right[i]));
    view.setInt16(offset, l < 0 ? l * 0x8000 : l * 0x7fff, true);
    view.setInt16(offset + 2, r < 0 ? r * 0x8000 : r * 0x7fff, true);
    offset += 4;
  }

  const bytes = new Uint8Array(buffer);
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    return Buffer.from(bytes).toString('base64');
  }
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function encodeAudioBufferToWavBase64(audioBuffer: AudioBuffer): string {
  const left = audioBuffer.getChannelData(0);
  const right =
    audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : audioBuffer.getChannelData(0);
  return encodeStereoPcmToWavBase64(left, right, audioBuffer.sampleRate);
}
