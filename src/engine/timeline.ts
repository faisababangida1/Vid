import type {
  DirectorScene,
  TrailerProject,
  TransitionType,
  WordTimestamp,
} from '../types/trailer';

export function beatsToSeconds(beats: number, bpm: number): number {
  return (beats * 60) / Math.max(30, bpm);
}

export function secondsToBeats(seconds: number, bpm: number): number {
  return (Math.max(0.25, seconds) * Math.max(30, bpm)) / 60;
}

export function beatsToFrames(beats: number, bpm: number, fps: number): number {
  return Math.max(1, Math.round(beatsToSeconds(beats, bpm) * fps));
}

export function framesToBeats(frame: number, bpm: number, fps: number): number {
  if (fps <= 0) return 0;
  return (frame / fps) * (Math.max(30, bpm) / 60);
}

/**
 * Generates deterministic word-by-word millisecond timestamps at natural speaking speed
 * (default 2.4 words/sec) when live TTS is pending or falls back on 429 quota limits.
 */
export function estimateReadingWordTimings(
  narrationLine: string,
  sceneStartSec: number,
  wordsPerSec = 2.4,
  explicitDurationSec?: number
): { durationSec: number; wordTimings: WordTimestamp[] } {
  const cleanWords = (narrationLine || '')
    .replace(/[\u2014\u2013_]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (cleanWords.length === 0) {
    const fallbackDur = explicitDurationSec ?? 2.4;
    return { durationSec: fallbackDur, wordTimings: [] };
  }

  // Weight slightly longer words and punctuation pauses for lifelike cadence
  const weights = cleanWords.map((w) => {
    const base = Math.max(0.65, Math.min(1.65, w.length / 5.2));
    const punctBonus = /[.!?]$/.test(w) ? 0.38 : /[,;:]$/.test(w) ? 0.2 : 0;
    return base + punctBonus;
  });
  const weightSum = weights.reduce((a, b) => a + b, 0) || 1;

  const naturalSpeechSec = cleanWords.length / Math.max(1.4, wordsPerSec);
  const leadInSec = 0.08;
  const tailPauseSec = 0.24;
  const totalDur = Math.max(
    1.8,
    explicitDurationSec ?? Number((naturalSpeechSec + leadInSec + tailPauseSec).toFixed(3))
  );
  const activeSpanSec = Math.max(0.6, totalDur - leadInSec - tailPauseSec);

  let cursorMs = Math.round((sceneStartSec + leadInSec) * 1000);
  const wordTimings: WordTimestamp[] = cleanWords.map((word, idx) => {
    const spanMs = Math.max(
      90,
      Math.round(((weights[idx] || 1) / weightSum) * activeSpanSec * 1000)
    );
    const entry: WordTimestamp = {
      word,
      startMs: cursorMs,
      endMs: cursorMs + spanMs - 18,
    };
    cursorMs += spanMs;
    return entry;
  });

  return { durationSec: totalDur, wordTimings };
}

/**
 * Enforces HyperFrames editing discipline (~90-95% hard beat cuts, max 2-3 hero
 * match_scale/whip_pan transitions, zero deprecated diagonal/dither wipes) and
 * locks monotonic startBeat, durationBeats, startTimeSec, durationSec, and wordTimings.
 */
export function recalculateSceneStartBeats(
  scenes: DirectorScene[],
  bpm = 124
): DirectorScene[] {
  let beatCursor = 0;
  let secCursor = 0;
  let nonHardCutCount = 0;
  const maxHeroTransitions = Math.min(3, Math.max(2, Math.floor(scenes.length * 0.28)));

  return scenes.map((scene, index) => {
    const rawTransition = String(scene.transitionIn || 'hard_beat_cut');
    let transitionIn: TransitionType = 'hard_beat_cut';
    if (index > 0 && (rawTransition === 'match_scale' || rawTransition === 'whip_pan')) {
      if (nonHardCutCount < maxHeroTransitions) {
        transitionIn = rawTransition;
        nonHardCutCount += 1;
      } else {
        transitionIn = 'hard_beat_cut';
      }
    }

    // Prefer locked inverted-timing durationSec if present; otherwise derive from durationBeats or word cadence
    let durationSec =
      typeof scene.durationSec === 'number' && Number.isFinite(scene.durationSec) && scene.durationSec >= 1.4
        ? Number(scene.durationSec.toFixed(3))
        : beatsToSeconds(Math.max(3, Math.round(scene.durationBeats || 6)), bpm);

    const durationBeats = Math.max(
      2,
      Number(secondsToBeats(durationSec, bpm).toFixed(2))
    );
    // Keep exact durationSec in sync
    durationSec = Number(durationSec.toFixed(3));

    const startTimeSec = Number(secCursor.toFixed(3));
    let wordTimings = Array.isArray(scene.wordTimings) ? scene.wordTimings : [];

    // Rebase or synthesize word timings if missing or outside scene window
    const sceneStartMs = Math.round(startTimeSec * 1000);
    const sceneEndMs = Math.round((startTimeSec + durationSec) * 1000);
    const needsEstimatedTimings =
      wordTimings.length === 0 ||
      wordTimings[0].startMs < sceneStartMs - 450 ||
      wordTimings[wordTimings.length - 1].endMs > sceneEndMs + 650;

    if (needsEstimatedTimings) {
      wordTimings = estimateReadingWordTimings(
        scene.narrationLine || scene.kineticText.headline,
        startTimeSec,
        2.4,
        durationSec
      ).wordTimings;
    }

    const updated: DirectorScene = {
      ...scene,
      id: scene.id || `scene-${index + 1}`,
      transitionIn,
      startBeat: Number(beatCursor.toFixed(2)),
      durationBeats,
      startTimeSec,
      durationSec,
      jCutLeadMs: index === 0 ? 0 : scene.jCutLeadMs ?? 180,
      wordTimings,
    };

    beatCursor += durationBeats;
    secCursor += durationSec;
    return updated;
  });
}

interface CachedNormalizedTimeline {
  signature: string;
  normalized: DirectorScene[];
  totalSec: number;
}

const timelineMemo = new WeakMap<DirectorScene[], Map<number, CachedNormalizedTimeline>>();

function buildScenesSignature(scenes: DirectorScene[]): string {
  let sig = String(scenes.length);
  for (let i = 0; i < scenes.length; i++) {
    const s = scenes[i];
    sig += `|${s.id}:${s.durationBeats}:${s.durationSec ?? ''}:${s.transitionIn}:${s.wordTimings?.length ?? 0}`;
  }
  return sig;
}

function getCachedNormalizedTimeline(
  scenes: DirectorScene[],
  bpm = 124
): CachedNormalizedTimeline {
  const safeBpm = Math.max(30, bpm);
  let bpmMap = timelineMemo.get(scenes);
  if (!bpmMap) {
    bpmMap = new Map();
    timelineMemo.set(scenes, bpmMap);
  }
  const sig = buildScenesSignature(scenes);
  const existing = bpmMap.get(safeBpm);
  if (existing && existing.signature === sig) {
    return existing;
  }

  const normalized = recalculateSceneStartBeats(scenes, safeBpm);
  const sum = normalized.reduce(
    (acc, s) => acc + (s.durationSec ?? beatsToSeconds(s.durationBeats, safeBpm)),
    0
  );
  const entry: CachedNormalizedTimeline = {
    signature: sig,
    normalized,
    totalSec: Math.max(1, Number(sum.toFixed(3))),
  };
  bpmMap.set(safeBpm, entry);
  return entry;
}

export function getTotalDurationSec(scenes: DirectorScene[], bpm = 124): number {
  return getCachedNormalizedTimeline(scenes, bpm).totalSec;
}

export function getTotalFrames(scenes: DirectorScene[], bpm: number, fps: number): number {
  const totalSec = getTotalDurationSec(scenes, bpm);
  return Math.max(1, Math.round(totalSec * Math.max(1, fps)));
}

export function getTotalBeats(scenes: DirectorScene[], bpm = 124): number {
  const totalSec = getTotalDurationSec(scenes, bpm);
  return Number(secondsToBeats(totalSec, bpm).toFixed(1));
}

export interface ResolvedFrameScene {
  activeScene: DirectorScene;
  previousScene: DirectorScene | null;
  nextScene: DirectorScene | null;
  sceneIndex: number;
  sceneStartFrame: number;
  sceneEndFrame: number;
  sceneDurationFrames: number;
  localFrame: number;
  localBeat: number;
  localTimeSec: number;
  globalTimeSec: number;
  progress: number;
  activeWordIndex: number;
  isInJCutWindow: boolean;
}

export function findActiveWordIndex(
  wordTimings: WordTimestamp[] | undefined,
  globalTimeMs: number
): number {
  if (!wordTimings || wordTimings.length === 0) return -1;
  if (globalTimeMs < wordTimings[0].startMs) return 0;
  // Binary search on monotonic word timings
  let lo = 0;
  let hi = wordTimings.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (wordTimings[mid].startMs <= globalTimeMs) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo;
}

export function resolveSceneAtFrame(
  frameIndex: number,
  scenes: DirectorScene[],
  bpm: number,
  fps: number
): ResolvedFrameScene {
  const safeFps = Math.max(1, fps);
  const { normalized } = getCachedNormalizedTimeline(scenes, bpm);
  const clampedFrame = Math.max(0, frameIndex);
  const globalTimeSec = clampedFrame / safeFps;
  const globalTimeMs = globalTimeSec * 1000;

  for (let i = 0; i < normalized.length; i++) {
    const scene = normalized[i];
    const startSec = scene.startTimeSec ?? beatsToSeconds(scene.startBeat, bpm);
    const durSec = scene.durationSec ?? beatsToSeconds(scene.durationBeats, bpm);
    const startFrame = i === 0 ? 0 : Math.round(startSec * safeFps);
    const endFrame = Math.max(startFrame + 1, Math.round((startSec + durSec) * safeFps));
    const isLast = i === normalized.length - 1;

    if (clampedFrame < endFrame || isLast) {
      const durationFrames = Math.max(1, endFrame - startFrame);
      const localFrame = Math.max(0, Math.min(durationFrames - 1, clampedFrame - startFrame));
      const localTimeSec = localFrame / safeFps;
      const nextScene = !isLast ? normalized[i + 1] : null;
      const jLeadSec = ((nextScene?.jCutLeadMs ?? 180) / 1000);
      const remainingSec = Math.max(0, durSec - localTimeSec);

      return {
        activeScene: scene,
        previousScene: i > 0 ? normalized[i - 1] : null,
        nextScene,
        sceneIndex: i,
        sceneStartFrame: startFrame,
        sceneEndFrame: endFrame,
        sceneDurationFrames: durationFrames,
        localFrame,
        localBeat: framesToBeats(localFrame, bpm, safeFps),
        localTimeSec,
        globalTimeSec,
        progress: durationFrames > 1 ? localFrame / (durationFrames - 1) : 1,
        activeWordIndex: findActiveWordIndex(scene.wordTimings, globalTimeMs),
        isInJCutWindow: Boolean(nextScene && remainingSec <= jLeadSec),
      };
    }
  }

  const fallback = normalized[0];
  return {
    activeScene: fallback,
    previousScene: null,
    nextScene: normalized[1] || null,
    sceneIndex: 0,
    sceneStartFrame: 0,
    sceneEndFrame: 60,
    sceneDurationFrames: 60,
    localFrame: 0,
    localBeat: 0,
    localTimeSec: 0,
    globalTimeSec: 0,
    progress: 0,
    activeWordIndex: 0,
    isInJCutWindow: false,
  };
}

/**
 * Enforces strict viral copywriting rules:
 * - Strips all em dashes, en dashes, and underscores
 * - Optionally caps maximum word count (e.g., 7 words for kinetic headlines)
 */
export function sanitizeKineticCopy(input: string, maxWords?: number): string {
  let cleaned = (input || '')
    .replace(/[\u2014\u2013]/g, ' ')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (maxWords && maxWords > 0) {
    const words = cleaned.split(' ').filter(Boolean);
    if (words.length > maxWords) {
      cleaned = words.slice(0, maxWords).join(' ');
    }
  }
  return cleaned;
}

export function formatTimecode(frame: number, fps: number): string {
  const safeFrame = Math.max(0, Math.floor(frame));
  const totalSeconds = Math.floor(safeFrame / fps);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const subFrames = safeFrame % fps;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(subFrames).padStart(2, '0')}`;
}

export function validateAndApplyScenesJson(
  rawJson: string,
  currentProject: TrailerProject
): { scenes?: DirectorScene[]; error?: string } {
  try {
    const parsed = JSON.parse(rawJson);
    const candidateScenes: unknown[] = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.scenes)
        ? parsed.scenes
        : [];

    if (!candidateScenes.length) {
      return { error: 'JSON must be a non-empty array of scenes or an object with a "scenes" array.' };
    }

    const sanitized: DirectorScene[] = candidateScenes.map((item, idx) => {
      const raw = (item || {}) as Partial<DirectorScene>;
      const fallback = currentProject.scenes[idx] || currentProject.scenes[0];
      const rawTransition = String(raw.transitionIn || fallback.transitionIn);
      const safeTransition: TransitionType =
        rawTransition === 'match_scale' || rawTransition === 'whip_pan'
          ? rawTransition
          : 'hard_beat_cut';

      return {
        id: String(raw.id || `scene-${idx + 1}`),
        sceneType: (raw.sceneType || fallback.sceneType) as DirectorScene['sceneType'],
        visualWorld: raw.visualWorld || fallback.visualWorld,
        editorialTheme: raw.editorialTheme
          ? { ...fallback.editorialTheme, ...raw.editorialTheme }
          : fallback.editorialTheme,
        brollQuery: raw.brollQuery ?? fallback.brollQuery,
        brollPrompt: raw.brollPrompt ?? fallback.brollPrompt,
        brollAssetId: raw.brollAssetId ?? fallback.brollAssetId,
        metaphorPrompt: raw.metaphorPrompt ?? fallback.metaphorPrompt,
        metaphorAssetId: raw.metaphorAssetId ?? fallback.metaphorAssetId,
        startBeat: Number(raw.startBeat ?? 0),
        durationBeats: Math.max(2, Math.min(24, Number(raw.durationBeats ?? fallback.durationBeats))),
        durationSec:
          typeof raw.durationSec === 'number' && raw.durationSec >= 1.4
            ? raw.durationSec
            : undefined,
        jCutLeadMs: typeof raw.jCutLeadMs === 'number' ? raw.jCutLeadMs : 180,
        wordTimings: Array.isArray(raw.wordTimings) ? raw.wordTimings : undefined,
        zoomTarget: raw.zoomTarget ? { ...raw.zoomTarget } : fallback.zoomTarget,
        transitionIn: safeTransition,
        shaderPreset: (raw.shaderPreset || fallback.shaderPreset) as DirectorScene['shaderPreset'],
        cameraRig: {
          ...fallback.cameraRig,
          ...(raw.cameraRig || {}),
        },
        uiSimulation: {
          ...fallback.uiSimulation,
          ...(raw.uiSimulation || {}),
        },
        cursorPath: {
          ...fallback.cursorPath,
          ...(raw.cursorPath || {}),
        },
        kineticText: {
          headline: sanitizeKineticCopy(
            raw.kineticText?.headline ?? fallback.kineticText.headline,
            7
          ),
          sublabel: sanitizeKineticCopy(
            raw.kineticText?.sublabel ?? fallback.kineticText.sublabel ?? '',
            7
          ),
          style: (raw.kineticText?.style || fallback.kineticText.style) as DirectorScene['kineticText']['style'],
          fontScale: raw.kineticText?.fontScale,
          anchorY: raw.kineticText?.anchorY,
        },
        narrationLine: sanitizeKineticCopy(raw.narrationLine ?? fallback.narrationLine, 32),
        sfxTriggers: Array.isArray(raw.sfxTriggers) ? raw.sfxTriggers : fallback.sfxTriggers,
      };
    });

    return { scenes: recalculateSceneStartBeats(sanitized, currentProject.format.bpm) };
  } catch (err: unknown) {
    return {
      error: err instanceof Error ? err.message : 'Invalid JSON syntax.',
    };
  }
}
