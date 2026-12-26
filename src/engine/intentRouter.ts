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
  exactDurationSec: number;
  wantsNarration: boolean;
  recommendedEngine: 'e2b_code_motion' | 'gemini_omni_flash' | 'hybrid';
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
    /\b(teacher|parent|student|pupil|founder|office|classroom|desk|person|people|walking|hands|morning|street|kitchen|clinic|shop|sunset|ocean|forest|city|car|product\s+shot)\b/i.test(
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

function snapToPresetDuration(exactSec: number): TargetDurationSec {
  if (exactSec <= 35) return 30;
  if (exactSec <= 52) return 45;
  if (exactSec <= 75) return 60;
  if (exactSec <= 105) return 90;
  return 120;
}

/**
 * Infers exact duration (1s–120s), narration intent, engine route, aspect ratio, pacing,
 * content mode, and visual direction straight from a casual voice or text prompt.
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
    /\b(create|make|build|generate|render|export|produce|direct|film|shoot|animate|edit|cut|remix|re-?cut|trim|swap|tighten|zoom|faster|slower|shorter|longer|brighter|darker|softer|punchier|change\s+(the\s+)?hook|change\s+lighting|fluted\s*glass|orbit|dolly|keep\s+the\s+rest|scene\s*\d+|beat\s*\d+|screenshot\s*\d+|title\s+card|motion\s+graphic|\d+\s*(s|sec|secs|second|seconds)\s*(test|video|clip|reel|short|intro|outro))\b/i.test(
      lower
    );

  const isCapabilityQuestion =
    /\b(what\s+can\s+you\s+do|how\s+does\s+this\s+work|how\s+do\s+you\s+work|who\s+are\s+you|what\s+are\s+your\s+(features|capabilities)|can\s+you\s+help|explain|tell\s+me\s+about|what\s+formats|what\s+models|are\s+you\s+connected|is\s+it\s+working|hello\s+there|hi\s+there|hey\s+there)\b/i.test(
      lower
    ) ||
    (clean.endsWith('?') && !/\b(create|make|build|generate|render|export|produce|edit|cut)\b/i.test(lower));

  const isVoiceChangeRequest =
    /\b(change|switch|use|set|swap|pick|try|give\s+me)\s+(your\s+|the\s+|my\s+|a\s+)?(different\s+|another\s+|new\s+|director\s+)?voice\b/i.test(
      lower
    ) ||
    /\b(voice\s+to|switch\s+to|use)\s+(telnyx\.ultra\.)?(clara|aura|gemini\s*(tts\s*)?(warm|crisp)|warm\s+voice|crisp\s+voice)\b/i.test(
      lower
    ) ||
    /\b(clara|aura|gemini\s+warm|gemini\s+crisp)\s+voice\b/i.test(lower);

  const isSurgicalEdit =
    !isVoiceChangeRequest &&
    /\b(scene\s*\d+|beat\s*\d+|screenshot\s*\d+|make\s+(it|the|scene)|faster|slower|shorter|longer|zoom\s*(in|closer)|fluted\s*glass|change\s+(the\s+)?hook|swap|tighten|brighter|darker|softer|punchier|change\s+lighting|orbit|dolly|keep\s+the\s+rest)\b/i.test(
      lower
    );

  // Return pure conversational chat intent on greetings, acks, voice switches, or questions without explicit video action
  if (
    isVoiceChangeRequest ||
    isGreetingOrAck ||
    (isCapabilityQuestion && !isSurgicalEdit) ||
    (!hasExplicitVideoAction && !isSurgicalEdit && !/\b(reel|tiktok|short|trailer|promo|commercial|launch\s+video|explainer|ad\b|video|clip)\b/i.test(lower))
  ) {
    return {
      intentType: 'chat',
      targetDurationSec: defaults.durationSec,
      exactDurationSec: defaults.durationSec,
      wantsNarration: false,
      recommendedEngine: 'e2b_code_motion',
      aspectRatio: defaults.aspectRatio,
      contentMode: defaults.contentMode,
      visualDirection: defaults.visualDirection,
      pacingLabel: 'conversational',
      dominantRenderMode: 'code_motion',
      clarifyingQuestions: [],
      rationale: 'Conversational message or capability question — replying directly without triggering a render.',
    };
  }

  // Parse EXACT duration in seconds (1s–120s) — never force a 2s test into 30s!
  let exactDurationSec: number = defaults.durationSec;
  const secMatch = /\b(\d+(?:\.\d+)?)\s*(?:s|sec|secs|second|seconds)\b/i.exec(lower);
  const minMatch = /\b(\d+(?:\.\d+)?)\s*(?:m|min|mins|minute|minutes)\b/i.exec(lower);
  if (secMatch) {
    exactDurationSec = Math.max(1, Math.min(120, Math.round(Number(secMatch[1]) * 10) / 10));
  } else if (minMatch) {
    exactDurationSec = Math.max(1, Math.min(120, Math.round(Number(minMatch[1]) * 60)));
  } else if (/\bquick\s*test|tiny\s*test|short\s*test\b/i.test(lower)) {
    exactDurationSec = 3;
  } else if (/\b(ninety)\b/i.test(lower)) {
    exactDurationSec = 90;
  } else if (/\b(sixty|full\s*explainer)\b/i.test(lower)) {
    exactDurationSec = 60;
  } else if (/\b(forty[\s-]*five)\b/i.test(lower)) {
    exactDurationSec = 45;
  } else if (/\b(thirty|quick\s*hook|reel|tiktok|short)\b/i.test(lower)) {
    exactDurationSec = 30;
  }
  const targetDurationSec = snapToPresetDuration(exactDurationSec);

  // Detect whether narrator TTS is requested (skip TTS when user asks for silent / no voice or on quick visual tests)
  const explicitlySilent =
    /\b(no\s+voice|no\s+narration|no\s+tts|no\s+voiceover|without\s+voice|without\s+narration|silent|muted|text\s+only|graphics\s+only|title\s+card\s+only)\b/i.test(
      lower
    );
  const explicitlyVoiced =
    /\b(voice\s*over|voiceover|narrat(e|or|ion)|speak|spoken|talking|tts|with\s+voice|read\s+aloud|commentary)\b/i.test(
      lower
    );
  const wantsNarration = explicitlySilent
    ? false
    : explicitlyVoiced
      ? true
      : exactDurationSec >= 6 && !/\b(test|title\s+card|logo\s+sting|logo\s+reveal|b-?roll)\b/i.test(lower);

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

  // True Engine Routing: code motion + E2B FFmpeg vs Gemini Omni Flash vs hybrid
  const wantsRealFootage =
    /\b(real\s+people|realistic|photoreal|photo-?real|live[\s-]*action|footage|classroom|human|founder|actor|person|woman|man|child|street|city|sunset|ocean|forest|nature|car|coffee|kitchen|clinic|shop|drone|b-?roll|cinematic\s+(shot|clip|scene|video)|omni|veo|wan|kling|ltx|video\s+clips?)\b/i.test(
      lower
    );
  const wantsUiMotion =
    /\b(ui|ux|dashboard|app\s+screen|3d\s+card|motion\s+graphics?|graphics?|counter|chart|graph|flowchart|diagram|screenshot|kinetic\s+type|title\s+card|typography|text\s+animation|logo\s+(reveal|sting|intro|animation)|slides?|lower\s+third|caption\s+card|minimal\s+card|code\s+motion)\b/i.test(
      lower
    );

  const dominantRenderMode: SceneRenderMode =
    wantsRealFootage && wantsUiMotion
      ? 'hybrid_layered'
      : wantsRealFootage
        ? 'generative_footage'
        : 'code_motion';

  const recommendedEngine: InferredDirectorPlan['recommendedEngine'] =
    dominantRenderMode === 'generative_footage'
      ? 'gemini_omni_flash'
      : dominantRenderMode === 'hybrid_layered'
        ? 'hybrid'
        : 'e2b_code_motion';

  const pacingLabel =
    exactDurationSec <= 5
      ? `${exactDurationSec}s single-beat cut`
      : exactDurationSec <= 30
        ? '1.6s–2.2s rapid micro-cuts'
        : exactDurationSec <= 60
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
      exactDurationSec,
      wantsNarration,
      recommendedEngine,
      aspectRatio,
      contentMode,
      visualDirection,
      pacingLabel,
      dominantRenderMode,
      clarifyingQuestions: [
        'Should this be a quick 5s clip, a 30s vertical Reel, or a 60s explainer?',
        'Do you want clean motion graphics (E2B FFmpeg), realistic footage (Gemini Omni Flash), or both?',
      ],
      rationale: 'Prompt is under-specified; asking 2 concise creative questions before directing.',
    };
  }

  return {
    intentType: isSurgicalEdit ? 'surgical_edit' : 'create_film',
    targetDurationSec,
    exactDurationSec,
    wantsNarration,
    recommendedEngine,
    aspectRatio,
    contentMode,
    visualDirection,
    pacingLabel,
    dominantRenderMode,
    clarifyingQuestions: [],
    rationale: isSurgicalEdit
      ? 'Applying a surgical timeline patch while keeping untouched scenes intact.'
      : `Auto-routed to ${exactDurationSec}s ${aspectRatio} via ${
          recommendedEngine === 'gemini_omni_flash'
            ? 'Gemini Omni Flash'
            : recommendedEngine === 'hybrid'
              ? 'Hybrid (Omni Flash + Code Motion)'
              : 'Code Motion + E2B FFmpeg'
        }${wantsNarration ? ' with narration' : ' (no narration)'}.`,
  };
}
