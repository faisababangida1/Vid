import type {
  AspectRatioPreset,
  ContentMode,
  DirectorScene,
  SceneRenderMode,
  TargetDurationSec,
  VisualDirectionMode,
} from '../types/trailer';

export interface InferredDirectorPlan {
  intentType: 'chat' | 'create_film' | 'surgical_edit' | 'clarify';
  targetDurationSec: TargetDurationSec;
  aspectRatio: AspectRatioPreset;
  contentMode: ContentMode;
  visualDirection: VisualDirectionMode;
  pacingLabel: string;
  dominantRenderMode: SceneRenderMode;
  clarifyingQuestions: string[];
  rationale: string;
}

/**
 * Classifies an individual beat into the optimal render pipeline:
 * - `code_motion`: pure 3D UI cards, kinetic typography, counters, flowcharts
 * - `generative_footage`: real people, classrooms, offices, physical environments (Gemini Omni)
 * - `hybrid_layered`: live video/image plate behind 3D UI cards & word-locked kinetic captions
 */
export function inferBeatRenderMode(
  scene: Pick<
    DirectorScene,
    'sceneType' | 'visualWorld' | 'brollPrompt' | 'uiSimulation' | 'motionGraphic' | 'narrationLine'
  >
): SceneRenderMode {
  const hasRealFootageCue =
    scene.visualWorld === 'full_bleed_broll' ||
    Boolean(scene.brollPrompt && scene.brollPrompt.trim().length > 10) ||
    /\b(teacher|parent|student|pupil|founder|office|classroom|desk|person|people|walking|hands|morning|street|kitchen|clinic|shop)\b/i.test(
      scene.narrationLine || ''
    );

  const hasUiOrMotionOverlay =
    scene.uiSimulation?.type !== 'none' ||
    Boolean(scene.motionGraphic) ||
    scene.sceneType === 'ui_3d_showcase' ||
    scene.sceneType === 'interactive_demo' ||
    scene.sceneType === 'before_after_split';

  if (hasRealFootageCue && hasUiOrMotionOverlay) {
    return 'hybrid_layered';
  }
  if (hasRealFootageCue && !hasUiOrMotionOverlay) {
    return 'generative_footage';
  }
  return 'code_motion';
}

/**
 * Annotates every scene in a timeline with its deterministic `renderMode`
 * while respecting any explicit per-scene override.
 */
export function annotateTimelineRenderModes(scenes: DirectorScene[]): DirectorScene[] {
  return scenes.map((scene) => ({
    ...scene,
    renderMode: scene.renderMode || inferBeatRenderMode(scene),
  }));
}

/**
 * Infers duration, aspect ratio, pacing, content mode, visual direction, and dominant render mode
 * straight from a casual voice or text prompt. Asks at most 1–2 short clarifying questions ONLY
 * when the prompt is genuinely too vague to direct responsibly.
 */
export function inferDirectorIntent(
  prompt: string,
  defaults: {
    durationSec: TargetDurationSec;
    aspectRatio: AspectRatioPreset;
    contentMode: ContentMode;
    visualDirection: VisualDirectionMode;
  }
): InferredDirectorPlan {
  const clean = prompt.trim();
  const lower = clean.toLowerCase();

  // Detect casual greetings, acknowledgments, or capability questions (never trigger renders!)
  const isGreetingOrAck =
    /^(hi+|hey+|hello+|yo+|good\s*(morning|afternoon|evening)|howdy|sup|thanks?|thank\s+you|cheers|ok+|okay|cool|nice|great|awesome|got\s+it|test|ping|testing)[\s!.?]*$/i.test(
      clean
    );

  const hasExplicitVideoAction =
    /\b(create|make|build|generate|render|export|produce|direct|film|shoot|animate|edit|cut|remix|re-?cut|trim|swap|tighten|zoom|faster|slower|shorter|longer|brighter|darker|softer|punchier|change\s+(the\s+)?hook|change\s+lighting|fluted\s*glass|orbit|dolly|keep\s+the\s+rest|scene\s*\d+|beat\s*\d+|screenshot\s*\d+)\b/i.test(
      lower
    );

  const isCapabilityQuestion =
    /\b(what\s+can\s+you\s+do|how\s+does\s+this\s+work|how\s+do\s+you\s+work|who\s+are\s+you|what\s+are\s+your\s+(features|capabilities)|can\s+you\s+help|explain|tell\s+me\s+about|what\s+formats|what\s+models|are\s+you\s+connected|is\s+it\s+working|hello\s+there|hi\s+there|hey\s+there)\b/i.test(
      lower
    ) ||
    (clean.endsWith('?') && !/\b(create|make|build|generate|render|export|produce|edit|cut)\b/i.test(lower));

  const isSurgicalEdit =
    /\b(scene\s*\d+|beat\s*\d+|screenshot\s*\d+|make\s+(it|the|scene)|faster|slower|shorter|longer|zoom\s*(in|closer)|fluted\s*glass|change\s+(the\s+)?hook|swap|tighten|brighter|darker|softer|punchier|change\s+lighting|orbit|dolly|keep\s+the\s+rest)\b/i.test(
      lower
    );

  // Return pure conversational chat intent on greetings, acks, or questions without explicit video action
  if (
    isGreetingOrAck ||
    (isCapabilityQuestion && !isSurgicalEdit) ||
    (!hasExplicitVideoAction && !isSurgicalEdit && !/\b(reel|tiktok|short|trailer|promo|commercial|launch\s+video|explainer|ad\b)/i.test(lower))
  ) {
    return {
      intentType: 'chat',
      targetDurationSec: defaults.durationSec,
      aspectRatio: defaults.aspectRatio,
      contentMode: defaults.contentMode,
      visualDirection: defaults.visualDirection,
      pacingLabel: 'conversational',
      dominantRenderMode: 'hybrid_layered',
      clarifyingQuestions: [],
      rationale: 'Conversational message or capability question — replying directly without triggering a render.',
    };
  }

  // Infer duration
  let targetDurationSec: TargetDurationSec = defaults.durationSec;
  if (/\b(120\s*(s|sec|secs|second|seconds)|2\s*min|two\s*min|masterclass)\b/i.test(lower)) targetDurationSec = 120;
  else if (/\b(90\s*(s|sec|secs|second|seconds)|1\.5\s*min|ninety)\b/i.test(lower)) targetDurationSec = 90;
  else if (/\b(60\s*(s|sec|secs|second|seconds)|1\s*min|one\s*min|sixty|full\s*explainer)\b/i.test(lower)) targetDurationSec = 60;
  else if (/\b(45\s*(s|sec|secs|second|seconds)|forty[\s-]*five)\b/i.test(lower)) targetDurationSec = 45;
  else if (/\b(30\s*(s|sec|secs|second|seconds)|thirty|quick\s*hook|reel|tiktok|short)\b/i.test(lower)) targetDurationSec = 30;

  // Infer aspect ratio
  let aspectRatio: AspectRatioPreset = defaults.aspectRatio;
  if (/\b(16:9|landscape|widescreen|youtube\s+(video|ad|hero)|website\s+hero|desktop)\b/i.test(lower)) {
    aspectRatio = '16:9';
  } else if (/\b(1:1|square|linkedin\s+feed|feed\s+post)\b/i.test(lower)) {
    aspectRatio = '1:1';
  } else if (/\b(9:16|vertical|tiktok|reels?|shorts?|story|phone|mobile)\b/i.test(lower)) {
    aspectRatio = '9:16';
  }

  // Infer Organic Story vs Product Ad
  let contentMode: ContentMode = defaults.contentMode;
  if (/\b(organic|storytime|value\s+story|educational|tips?|3\s+reasons|mistakes?|comment\s+keyword)\b/i.test(lower)) {
    contentMode = 'organic_value_story';
  } else if (/\b(ad|commercial|launch\s+video|promo|product\s+showcase|free\s+trial|demo)\b/i.test(lower)) {
    contentMode = 'product_showcase';
  }

  // Infer Visual Direction
  let visualDirection: VisualDirectionMode = defaults.visualDirection;
  if (/\b(dark\s*tech|linear|vercel|obsidian|developer|saas\s+launch)\b/i.test(lower)) {
    visualDirection = 'dark_tech_launch';
  } else if (/\b(kinetic|collage|riffle|bright|white\s+mode|punchy)\b/i.test(lower)) {
    visualDirection = 'kinetic_collage';
  } else if (/\b(luxury|editorial|cinematic|warm|human|documentary)\b/i.test(lower)) {
    visualDirection = 'luxury_editorial';
  }

  // Infer dominant render mode
  const wantsRealFootage =
    /\b(real\s+people|footage|classroom|human|founder|actor|street|b-?roll|cinematic\s+shot|wan|kling|ltx|video\s+clips?)\b/i.test(
      lower
    );
  const wantsUiMotion =
    /\b(ui|dashboard|app\s+screen|3d\s+card|motion\s+graphics|counter|flowchart|screenshot|kinetic\s+type)\b/i.test(
      lower
    );
  const dominantRenderMode: SceneRenderMode =
    wantsRealFootage && wantsUiMotion
      ? 'hybrid_layered'
      : wantsRealFootage
        ? 'generative_footage'
        : wantsUiMotion
          ? 'code_motion'
          : 'hybrid_layered';

  const pacingLabel =
    targetDurationSec <= 30
      ? '1.6s–2.2s rapid micro-cuts'
      : targetDurationSec <= 60
        ? '1.9s–2.5s rhythmic beats'
        : '2.2s–2.8s narrative pacing';

  // Only ask clarifying questions if the user typed a super-vague 1–3 word generic request
  const wordCount = clean.split(/\s+/).filter(Boolean).length;
  const isVague =
    !isSurgicalEdit &&
    wordCount <= 4 &&
    /^(make\s+a?\s*video|create\s+video|new\s+video|help|start|video\s+please|promo)$/i.test(clean);

  if (isVague) {
    return {
      intentType: 'clarify',
      targetDurationSec,
      aspectRatio,
      contentMode,
      visualDirection,
      pacingLabel,
      dominantRenderMode,
      clarifyingQuestions: [
        'Should this be a 30s vertical Reel/TikTok hook or a 60s full breakdown?',
        'Do you want an organic story hook or a direct product launch ad?',
      ],
      rationale: 'Prompt is under-specified; asking 2 concise creative questions before directing.',
    };
  }

  return {
    intentType: isSurgicalEdit ? 'surgical_edit' : 'create_film',
    targetDurationSec,
    aspectRatio,
    contentMode,
    visualDirection,
    pacingLabel,
    dominantRenderMode,
    clarifyingQuestions: [],
    rationale: isSurgicalEdit
      ? 'Applying a surgical timeline patch while keeping untouched scenes intact.'
      : `Auto-routed to ${targetDurationSec}s ${aspectRatio} (${dominantRenderMode}, ${pacingLabel}).`,
  };
}
