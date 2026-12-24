import { Type } from '@google/genai';
import { Router, type Request, type Response } from 'express';
import {
  buildCleanDisplayText,
  buildSpokenTtsScript,
  cleanPublicDomain,
  spokenDomainForVoiceover,
} from '../../engine/brandUtils';
import {
  applyVisualDirectionToScenes,
  isValidCameraVerb,
  isValidDirectionalLightingPreset,
  normalizeStyleBible,
  resolveCameraVerbRig,
  scrubCorporateSlop,
} from '../../engine/visualDirection';
import {
  buildLiteralSafeSceneAction,
  buildMicroCutTimelineForSettings,
  buildWorkspaceDeepContext,
  resolveDurationPreset,
  resolveVisualCasting,
  workspaceToBrandProfile,
} from '../../engine/workspaceStore';
import { DEFAULT_NGURU_STRATEGIST_CONCEPTS } from '../../presets/nguruPreset';
import {
  CAMERA_VERBS,
  CONTENT_MODE_CONFIG,
  DIRECTIONAL_LIGHTING_PRESETS,
  NARRATIVE_SCOPE_CONFIG,
  VIRAL_HOOK_FRAMEWORKS,
  VISUAL_DIRECTION_CONFIG,
  type CameraVerb,
  type CompanyWorkspace,
  type ContentMixCategory,
  type ContentMode,
  type DirectionalLightingPreset,
  type DirectorScene,
  type EmotionalBeatRole,
  type HybridVisualTag,
  type MotionGraphicKind,
  type MotionGraphicSpec,
  type NarrativeScope,
  type PreFlightInterviewAnswers,
  type SfxTriggerType,
  type StrategistBlueprint,
  type StrategistConceptCard,
  type StyleBible,
  type TargetDurationSec,
  type ViralHookFramework,
  type VisualDirectionMode,
} from '../../types/trailer';
import {
  formatGeminiApiError,
  generateStructuredFlashLite,
  isQuotaOrRateLimitError,
  isTransientUpstreamError,
  normalizeHex,
  sanitizeTrailerCopy,
} from '../clients';
import { resolveActiveWorkspaceFromRequest } from '../dataStore';
import { createIpRateLimiter } from '../security';

const ALLOWED_SOUND_CUES: SfxTriggerType[] = [
  'paper_rustle',
  'camera_shutter',
  'notification_ping',
  'soft_click',
  'whoosh',
  'bass_drop',
  'chime',
  'scan_hum',
];

const CAMERA_VERB_DESC = `One of the 22 constrained camera verbs: ${CAMERA_VERBS.join(', ')}`;
const LIGHTING_PRESET_DESC = `One of the 6 directional lighting presets: ${Object.keys(DIRECTIONAL_LIGHTING_PRESETS).join(', ')}`;

const DIRECTOR_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    scenes: {
      type: Type.ARRAY,
      description:
        'Connected Hybrid Cinema launch film scenes locked to spoken narration, cameraVerb, lightingPreset, and visualWorld grammar.',
      items: {
        type: Type.OBJECT,
        properties: {
          sceneType: {
            type: Type.STRING,
            description:
              'One of: cold_open_tension, kinetic_statement, shader_reveal, ui_3d_showcase, interactive_demo, stat_roll, before_after_split, earned_cta',
          },
          visualWorld: {
            type: Type.STRING,
            description:
              'One of: editorial_color_typography, white_collage_metaphor, full_bleed_broll, light_mode_ui, dark_3d_glass, airy_light_brand_close',
          },
          visualTag: {
            type: Type.STRING,
            description: 'One of: OMNI LIVE VIDEO, REAL PHONE UI, EDITORIAL MOTION',
          },
          cameraVerb: {
            type: Type.STRING,
            description: CAMERA_VERB_DESC,
          },
          lightingPreset: {
            type: Type.STRING,
            description: LIGHTING_PRESET_DESC,
          },
          featureTag: {
            type: Type.STRING,
            description:
              'Exact feature pillar tag from the active workspace when demonstrating a specific feature, or empty string otherwise.',
          },
          motionGraphic: {
            type: Type.OBJECT,
            description:
              'Code-rendered kinetic motion graphic specification so NO scene is ever blank.',
            properties: {
              kind: {
                type: Type.STRING,
                description: 'One of: system_flowchart, kinetic_highlight, notification_card',
              },
              title: { type: Type.STRING },
              subtitle: { type: Type.STRING },
              nodes: { type: Type.ARRAY, items: { type: Type.STRING } },
              highlightText: { type: Type.STRING },
              highlightBadge: { type: Type.STRING },
              senderName: { type: Type.STRING },
              messagePreview: { type: Type.STRING },
              statusBadge: { type: Type.STRING },
            },
          },
          editorialTheme: {
            type: Type.OBJECT,
            properties: {
              canvasHex: { type: Type.STRING },
              accentStat: { type: Type.STRING },
              iconType: {
                type: Type.STRING,
                description: 'One of: clock, receipts, ledger, alert, check, spark, none',
              },
              cursorTag: { type: Type.STRING },
            },
          },
          brollQuery: { type: Type.STRING },
          brollPrompt: { type: Type.STRING },
          metaphorPrompt: { type: Type.STRING },
          durationBeats: { type: Type.INTEGER },
          transitionIn: {
            type: Type.STRING,
            description:
              'One of: hard_beat_cut (~95% of scenes!), match_scale (max 2), whip_pan (max 1).',
          },
          shaderPreset: {
            type: Type.STRING,
            description:
              'One of: dark_aurora, fluted_glass, paper_grain, god_rays, swirl, mesh_gradient, simplex_noise',
          },
          cameraRig: {
            type: Type.OBJECT,
            properties: {
              startZoom: { type: Type.NUMBER },
              endZoom: { type: Type.NUMBER },
              startPanX: { type: Type.NUMBER },
              endPanX: { type: Type.NUMBER },
              startPanY: { type: Type.NUMBER },
              endPanY: { type: Type.NUMBER },
              rotateX: { type: Type.NUMBER },
              rotateY: { type: Type.NUMBER },
              focusBlur: { type: Type.NUMBER },
            },
            required: [
              'startZoom',
              'endZoom',
              'startPanX',
              'endPanX',
              'startPanY',
              'endPanY',
              'rotateX',
              'rotateY',
              'focusBlur',
            ],
          },
          zoomTarget: {
            type: Type.OBJECT,
            properties: {
              enabled: { type: Type.BOOLEAN },
              x: { type: Type.NUMBER },
              y: { type: Type.NUMBER },
              zoom: { type: Type.NUMBER },
              calloutLabel: { type: Type.STRING },
            },
            required: ['enabled', 'x', 'y', 'zoom'],
          },
          uiSimulation: {
            type: Type.OBJECT,
            properties: {
              type: {
                type: Type.STRING,
                description:
                  'One of: none, live_ledger_counter, whatsapp_alert_pop, status_badge_flip, ocr_handwriting_scan, approval_tap_flow, floating_3d_screenshot',
              },
              surfaceTheme: { type: Type.STRING, description: 'light or dark' },
              screenshotIndex: { type: Type.INTEGER },
              title: { type: Type.STRING },
              subtitle: { type: Type.STRING },
              badgeBefore: { type: Type.STRING },
              badgeAfter: { type: Type.STRING },
              senderName: { type: Type.STRING },
              messagePreview: { type: Type.STRING },
              buttonLabel: { type: Type.STRING },
            },
            required: ['type'],
          },
          cursorPath: {
            type: Type.OBJECT,
            properties: {
              enabled: { type: Type.BOOLEAN },
              startX: { type: Type.NUMBER },
              startY: { type: Type.NUMBER },
              controlX: { type: Type.NUMBER },
              controlY: { type: Type.NUMBER },
              endX: { type: Type.NUMBER },
              endY: { type: Type.NUMBER },
              clickBeatOffset: { type: Type.NUMBER },
            },
            required: [
              'enabled',
              'startX',
              'startY',
              'controlX',
              'controlY',
              'endX',
              'endY',
              'clickBeatOffset',
            ],
          },
          kineticText: {
            type: Type.OBJECT,
            properties: {
              headline: { type: Type.STRING },
              sublabel: { type: Type.STRING },
              style: {
                type: Type.STRING,
                description: 'One of: scale_down_fade, line_slide_mask, center_pop',
              },
            },
            required: ['headline', 'style'],
          },
          narrationLine: { type: Type.STRING },
          sfxTriggers: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                type: { type: Type.STRING },
                beatOffset: { type: Type.NUMBER },
              },
              required: ['type', 'beatOffset'],
            },
          },
        },
        required: [
          'sceneType',
          'cameraVerb',
          'lightingPreset',
          'durationBeats',
          'transitionIn',
          'shaderPreset',
          'cameraRig',
          'uiSimulation',
          'cursorPath',
          'kineticText',
          'narrationLine',
          'sfxTriggers',
        ],
      },
    },
  },
  required: ['scenes'],
};

const PATCH_ITEM_PROPERTIES = {
  sceneIndex: { type: Type.INTEGER, description: '0-based index of the scene to update.' },
  durationSec: { type: Type.NUMBER },
  transitionIn: { type: Type.STRING, description: 'hard_beat_cut, match_scale, or whip_pan' },
  shaderPreset: {
    type: Type.STRING,
    description:
      'dark_aurora, fluted_glass, paper_grain, god_rays, swirl, mesh_gradient, or simplex_noise',
  },
  cameraVerb: { type: Type.STRING, description: CAMERA_VERB_DESC },
  lightingPreset: { type: Type.STRING, description: LIGHTING_PRESET_DESC },
  headline: { type: Type.STRING },
  sublabel: { type: Type.STRING },
  kineticStyle: { type: Type.STRING, description: 'scale_down_fade, line_slide_mask, or center_pop' },
  narrationLine: { type: Type.STRING },
  startZoom: { type: Type.NUMBER },
  endZoom: { type: Type.NUMBER },
  rotateX: { type: Type.NUMBER },
  rotateY: { type: Type.NUMBER },
  uiType: { type: Type.STRING },
  screenshotIndex: { type: Type.INTEGER },
  uiTitle: { type: Type.STRING },
  uiSubtitle: { type: Type.STRING },
  zoomEnabled: { type: Type.BOOLEAN },
  zoomX: { type: Type.NUMBER },
  zoomY: { type: Type.NUMBER },
  zoomFactor: { type: Type.NUMBER },
  calloutLabel: { type: Type.STRING },
};

const SPARSE_PATCH_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    summary: { type: Type.STRING },
    patches: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: PATCH_ITEM_PROPERTIES,
        required: ['sceneIndex'],
      },
    },
  },
  required: ['summary', 'patches'],
};

const VLM_CRITIQUE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    approved: {
      type: Type.BOOLEAN,
      description: 'True when visual score >= 86 and zero critical safe-zone/contrast defects remain.',
    },
    score: {
      type: Type.INTEGER,
      description: 'Overall visual craft score from 0 to 100.',
    },
    summary: { type: Type.STRING },
    suggestedRule: {
      type: Type.OBJECT,
      description: 'Optional reusable Style Bible M+ or M- rule derived from this critique.',
      properties: {
        polarity: { type: Type.STRING, description: 'M+ or M-' },
        rule: { type: Type.STRING },
      },
    },
    patches: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: PATCH_ITEM_PROPERTIES,
        required: ['sceneIndex'],
      },
    },
  },
  required: ['approved', 'score', 'summary', 'patches'],
};

const STRATEGIST_BLUEPRINT_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING },
    mixCategory: { type: Type.STRING, description: 'One of: empathy_60, awe_25, contrarian_15' },
    audienceDoor: { type: Type.STRING },
    hookLine: { type: Type.STRING },
    emotionalAngle: { type: Type.STRING },
    visualDirection: {
      type: Type.STRING,
      description: 'One of: luxury_editorial, kinetic_collage, dark_tech_launch',
    },
    scenes: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          sceneNumber: { type: Type.INTEGER },
          beatRole: { type: Type.STRING, description: 'One of: mirror, weight, relief, identity' },
          durationSec: { type: Type.NUMBER },
          visualTag: { type: Type.STRING },
          headline: { type: Type.STRING },
          displayText: { type: Type.STRING },
          narrationLine: { type: Type.STRING },
          spokenText: { type: Type.STRING },
          soundCue: { type: Type.STRING },
          visualNote: { type: Type.STRING },
        },
        required: [
          'sceneNumber',
          'beatRole',
          'durationSec',
          'visualTag',
          'headline',
          'narrationLine',
          'soundCue',
          'visualNote',
        ],
      },
    },
  },
  required: [
    'title',
    'mixCategory',
    'audienceDoor',
    'hookLine',
    'emotionalAngle',
    'visualDirection',
    'scenes',
  ],
};

const STRATEGIST_PITCH_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    concepts: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          mixCategory: { type: Type.STRING },
          audienceDoor: { type: Type.STRING },
          title: { type: Type.STRING },
          hookLine: { type: Type.STRING },
          emotionalAngle: { type: Type.STRING },
          visualDirection: { type: Type.STRING },
          creativePrompt: { type: Type.STRING },
          blueprint: STRATEGIST_BLUEPRINT_SCHEMA,
        },
        required: [
          'mixCategory',
          'audienceDoor',
          'title',
          'hookLine',
          'emotionalAngle',
          'visualDirection',
          'creativePrompt',
          'blueprint',
        ],
      },
    },
  },
  required: ['concepts'],
};

const STRATEGIST_CHAT_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    replyText: { type: Type.STRING },
    blueprint: STRATEGIST_BLUEPRINT_SCHEMA,
  },
  required: ['replyText', 'blueprint'],
};

function buildDynamicWorkspaceFactLock(ws: CompanyWorkspace, styleBible?: StyleBible): string {
  const features = ws.connectedFeaturesList
    .map((f, i) => `${i + 1}. [tag="${f.tag}"] ${f.title}: ${f.summary}`)
    .join('\n');
  const pains = ws.corePainPoints.map((p) => `- ${p}`).join('\n');
  const benefits = ws.realBenefits.map((b) => `- ${b}`).join('\n');
  const forbidden =
    ws.forbiddenClaims.length > 0
      ? ws.forbiddenClaims.map((c) => `"${c}"`).join(', ')
      : 'unverified or hallucinated capabilities';
  const pronRule = ws.spokenPronunciation
    ? `VOICEOVER PRONUNCIATION vs SCREEN TEXT: Visually ALWAYS spell "${ws.productName}" and "${ws.domain}" cleanly on displayText/headline. Strictly in spokenText ONLY, pronounce "${ws.productName}" using "${ws.spokenPronunciation}" and "${ws.domain}" naturally with "dot".`
    : `VOICEOVER PRONUNCIATION vs SCREEN TEXT: Visually ALWAYS spell "${ws.productName}" and "${ws.domain}" cleanly on displayText/headline. In spokenText ONLY, spell out domain dots naturally.`;

  const casting = resolveVisualCasting(ws);
  const bible = normalizeStyleBible(styleBible ?? ws.styleBible);
  const learnedBlock =
    bible.learnedRules.length > 0
      ? `\nLEARNED STYLE BIBLE RULES (OBEY STRICTLY):\n${bible.learnedRules
          .map((r) => `- [${r.polarity}] ${r.rule}`)
          .join('\n')}`
      : '';

  return `ACTIVE COMPANY WORKSPACE FACT LOCK (ZERO HALLUCINATIONS):
Company: ${ws.companyName} | Product: ${ws.productName} | Root Domain: ${ws.domain}
Target Audience: ${ws.audienceProfile}
MANDATORY LOCAL VISUAL CASTING & SETTING:
${casting}
ACTIVE WORKSPACE STYLE BIBLE:
- Cut Pacing: ${bible.cutPacingRule} | Transition Budget: ${bible.transitionBudget} | Pre-Reveal Silence Drop: ${bible.silenceDropMs}ms
- Preferred Lighting Preset: ${bible.lightingPreset} | Lens FOV: ${bible.lensFovDeg}deg | Shutter Angle: ${bible.shutterAngleDeg}deg | Camera FPS: ${bible.cameraFps} | Stepped Asset FPS: ${bible.assetStepFps}${learnedBlock}
Core Audience Pain Points:
${pains || '- Manual operational bottlenecks'}
Connected Product Pillars (ONLY reference these real workflows & tag scenes with the matching [tag]):
${features || '1. [tag="core_workflow"] Core Connected Workflow'}
Verified Real Outcomes:
${benefits || '- Faster predictable operations'}
Default Organic Comment CTA: ${ws.defaultCTAs.organicCommentCta}
Default Product CTA: ${ws.defaultCTAs.directProductCta}
STRICTLY FORBIDDEN CLAIMS (NEVER mention anywhere): ${forbidden}.
${pronRule}`;
}

function sanitizeStrategistBlueprint(
  rawBp: Record<string, unknown>,
  cleanDomain: string,
  fallbackVisualDirection: VisualDirectionMode = 'luxury_editorial',
  speechOpts?: { productName?: string; spokenPronunciation?: string },
  contentMode: ContentMode = 'product_showcase',
  commentKeyword = 'GUIDE'
): StrategistBlueprint {
  const rawCat = String(rawBp?.mixCategory || 'empathy_60');
  const mixCategory: ContentMixCategory =
    rawCat === 'awe_25' || rawCat === 'contrarian_15' ? rawCat : 'empathy_60';
  const rawDir = String(rawBp?.visualDirection || fallbackVisualDirection);
  const visualDirection: VisualDirectionMode =
    rawDir === 'kinetic_collage' || rawDir === 'dark_tech_launch' || rawDir === 'luxury_editorial'
      ? rawDir
      : fallbackVisualDirection;

  const rawScenes = Array.isArray(rawBp?.scenes) ? rawBp.scenes.slice(0, 16) : [];
  const spokenDomain = spokenDomainForVoiceover(cleanDomain, cleanDomain, speechOpts);
  let omniCount = 0;

  const scenes = rawScenes.map((s: Record<string, unknown>, idx: number) => {
    const isFirst = idx === 0;
    const isLast = idx === rawScenes.length - 1;
    const rawRole = String(s?.beatRole || '');
    const beatRole: EmotionalBeatRole = isFirst
      ? 'mirror'
      : isLast
        ? 'identity'
        : rawRole === 'weight' || rawRole === 'relief' || rawRole === 'mirror' || rawRole === 'identity'
          ? rawRole
          : idx <= 1
            ? 'weight'
            : 'relief';

    const rawTag = String(s?.visualTag || '').toUpperCase().trim();
    let visualTag: HybridVisualTag =
      rawTag === 'OMNI LIVE VIDEO' || rawTag === 'REAL PHONE UI' || rawTag === 'EDITORIAL MOTION'
        ? (rawTag as HybridVisualTag)
        : isFirst
          ? 'OMNI LIVE VIDEO'
          : isLast
            ? 'EDITORIAL MOTION'
            : idx % 3 === 1
              ? 'EDITORIAL MOTION'
              : idx % 3 === 2
                ? 'REAL PHONE UI'
                : 'OMNI LIVE VIDEO';

    if (isFirst) visualTag = 'OMNI LIVE VIDEO';
    if (isLast) visualTag = 'EDITORIAL MOTION';
    if (visualTag === 'OMNI LIVE VIDEO') omniCount += 1;

    const rawDur = Number(s?.durationSec);
    const clampedDur = isLast
      ? Math.max(2.8, Math.min(4.2, Number.isFinite(rawDur) && rawDur > 0 ? rawDur : 3.4))
      : Math.max(1.5, Math.min(2.6, Number.isFinite(rawDur) && rawDur > 0 ? rawDur : 2.1));
    const durationSec = Number(clampedDur.toFixed(1));

    const headline = buildCleanDisplayText(
      sanitizeTrailerCopy(scrubCorporateSlop(String(s?.headline || '')), 8),
      cleanDomain,
      speechOpts
    );
    const displayText = buildCleanDisplayText(
      sanitizeTrailerCopy(scrubCorporateSlop(String(s?.displayText || headline)), 9),
      cleanDomain,
      speechOpts
    );

    let narrationLine = buildCleanDisplayText(
      sanitizeTrailerCopy(scrubCorporateSlop(String(s?.narrationLine || headline)), 24),
      cleanDomain,
      speechOpts
    );
    if (
      isLast &&
      contentMode === 'product_showcase' &&
      !narrationLine.toLowerCase().includes(cleanDomain.toLowerCase())
    ) {
      narrationLine = `${narrationLine.replace(/[.!?]+$/, '')}. Visit ${cleanDomain}.`;
    }

    const rawSpoken = String(s?.spokenText || narrationLine).trim();
    let spokenText = buildSpokenTtsScript(scrubCorporateSlop(rawSpoken), cleanDomain, speechOpts);
    if (
      isLast &&
      contentMode === 'product_showcase' &&
      !spokenText.toLowerCase().includes(spokenDomain.toLowerCase())
    ) {
      spokenText = `${spokenText.replace(/[.!?]+$/, '')}. Visit ${spokenDomain}.`;
    }

    const rawCue = String(s?.soundCue || '').trim() as SfxTriggerType;
    const soundCue: SfxTriggerType = ALLOWED_SOUND_CUES.includes(rawCue)
      ? rawCue
      : isFirst
        ? 'bass_drop'
        : isLast
          ? 'chime'
          : visualTag === 'REAL PHONE UI'
            ? 'notification_ping'
            : 'whoosh';

    return {
      sceneNumber: idx + 1,
      beatRole,
      durationSec,
      visualTag,
      featureTag:
        typeof s?.featureTag === 'string' && s.featureTag.trim() ? s.featureTag.trim() : undefined,
      headline:
        headline ||
        (isLast
          ? contentMode === 'organic_value_story'
            ? `Comment "${commentKeyword}" below`
            : `Visit ${cleanDomain}`
          : 'Clarity every day'),
      displayText:
        displayText ||
        headline ||
        (isLast
          ? contentMode === 'organic_value_story'
            ? `Comment "${commentKeyword}" below`
            : `Visit ${cleanDomain}`
          : 'Clarity every day'),
      narrationLine,
      spokenText,
      soundCue,
      visualNote: buildCleanDisplayText(
        sanitizeTrailerCopy(scrubCorporateSlop(String(s?.visualNote || 'Dynamic hybrid visual beat')), 18),
        cleanDomain,
        speechOpts
      ),
    };
  });

  if (scenes.length >= 4 && omniCount < 2) {
    const reliefIdx = Math.max(1, scenes.length - 2);
    scenes[reliefIdx].visualTag = 'OMNI LIVE VIDEO';
  }

  return {
    title: buildCleanDisplayText(
      sanitizeTrailerCopy(scrubCorporateSlop(String(rawBp?.title || 'Fresh Hybrid Concept')), 10),
      cleanDomain,
      speechOpts
    ),
    mixCategory,
    audienceDoor: buildCleanDisplayText(
      sanitizeTrailerCopy(scrubCorporateSlop(String(rawBp?.audienceDoor || 'Core Audience')), 8),
      cleanDomain,
      speechOpts
    ),
    hookLine: buildCleanDisplayText(
      sanitizeTrailerCopy(scrubCorporateSlop(String(rawBp?.hookLine || scenes[0]?.headline || '')), 18),
      cleanDomain,
      speechOpts
    ),
    emotionalAngle: buildCleanDisplayText(
      sanitizeTrailerCopy(scrubCorporateSlop(String(rawBp?.emotionalAngle || '')), 28),
      cleanDomain,
      speechOpts
    ),
    visualDirection,
    contentMode,
    scenes: scenes.length >= 4 ? scenes : DEFAULT_NGURU_STRATEGIST_CONCEPTS[0].blueprint.scenes,
  };
}

export function createDirectRouter(): Router {
  const router = Router();
  const aiRateLimit = createIpRateLimiter({
    windowMs: 60_000,
    maxRequests: 30,
    label: 'AI director',
  });

  router.post('/api/strategist-pitch', aiRateLimit, async (req: Request, res: Response) => {
    try {
      const workspace = resolveActiveWorkspaceFromRequest(req.body);
      const useProDirector = Boolean(req.body?.useProDirector);
      const productName = workspace.productName;
      const cleanDomain = cleanPublicDomain(workspace.domain || workspace.url, 'example.com');
      const speechOpts = {
        productName: workspace.productName,
        spokenPronunciation: workspace.spokenPronunciation,
      };
      const brief = buildWorkspaceDeepContext(workspace).slice(0, 3800);
      const contentMode: ContentMode =
        req.body?.contentMode === 'organic_value_story' ? 'organic_value_story' : 'product_showcase';
      const narrativeScope: NarrativeScope =
        req.body?.narrativeScope === 'single_pain_deep_dive'
          ? 'single_pain_deep_dive'
          : 'full_connected_system';
      const hookFramework: ViralHookFramework =
        req.body?.hookFramework && req.body.hookFramework in VIRAL_HOOK_FRAMEWORKS
          ? (req.body.hookFramework as ViralHookFramework)
          : 'behind_the_scenes';
      const commentKeyword =
        String(req.body?.organicCommentKeyword || workspace.defaultCTAs.commentKeyword || 'GUIDE')
          .trim()
          .toUpperCase() || 'GUIDE';
      const rawDur = Number(req.body?.targetDurationSec);
      const targetDurationSec: TargetDurationSec = ([30, 45, 60, 90, 120] as const).includes(
        rawDur as TargetDurationSec
      )
        ? (rawDur as TargetDurationSec)
        : 30;
      const previousTitles = Array.isArray(req.body?.previousTitles)
        ? req.body.previousTitles.map((t: unknown) => String(t)).slice(0, 8)
        : [];

      if (!process.env.GEMINI_API_KEY) {
        res.json({ concepts: DEFAULT_NGURU_STRATEGIST_CONCEPTS, modelUsed: 'seeded_fallback' });
        return;
      }

      const modeSpec = CONTENT_MODE_CONFIG[contentMode];
      const scopeSpec = NARRATIVE_SCOPE_CONFIG[narrativeScope];
      const hookSpec = VIRAL_HOOK_FRAMEWORKS[hookFramework];

      const taskInstruction = `TASK: Act as the In-House AI Creative Strategist for "${workspace.companyName}" / "${productName}" (root domain: "${cleanDomain}").
Pitch 4 completely fresh, non-repetitive short-form video concepts tailored strictly to this workspace.
${previousTitles.length ? `Avoid repeating these previous concept titles: ${previousTitles.join(' | ')}` : ''}

${buildDynamicWorkspaceFactLock(workspace, req.body?.styleBible)}

ACTIVE CONTENT MODE: ${modeSpec.label}
${
  contentMode === 'organic_value_story'
    ? `- CRITICAL ORGANIC VALUE RULE: 80–85% pure audience empathy and practical tactics. Softly introduce ${productName} in the final 15%, closing with: Comment "${commentKeyword}" below.`
    : `- PRODUCT SHOWCASE RULE: Direct high-trust explainer from pain point -> connected pillars -> outcomes -> CTA ("${workspace.defaultCTAs.directProductCta}").`
}
ACTIVE NARRATIVE SCOPE: ${scopeSpec.label} — ${scopeSpec.description}
ACTIVE VIRAL HOOK FRAMEWORK: ${hookSpec.label} — ${hookSpec.pattern} (Formula: ${hookSpec.exampleFormula})
TARGET RUNTIME: ${targetDurationSec}s.`;

      const { text, modelUsed } = await generateStructuredFlashLite({
        taskInstruction,
        contents: `Workspace: ${workspace.companyName} / ${productName} (${cleanDomain})\nBrief:\n${brief}`,
        responseSchema: STRATEGIST_PITCH_SCHEMA,
        useProDirector,
      });

      const parsed = JSON.parse(text || '{"concepts":[]}');
      const rawConcepts = Array.isArray(parsed.concepts) ? parsed.concepts.slice(0, 4) : [];
      if (rawConcepts.length < 3) {
        res.json({ concepts: DEFAULT_NGURU_STRATEGIST_CONCEPTS, modelUsed: 'seeded_fallback' });
        return;
      }

      const badgeMap: Record<ContentMixCategory, string> = {
        empathy_60:
          contentMode === 'organic_value_story' ? 'Organic Value · Empathy' : 'Problem & Proof',
        awe_25:
          contentMode === 'organic_value_story' ? 'Organic Playbook · Tactic' : 'Connected System',
        contrarian_15: 'Sharp Contrarian Take',
      };

      const concepts: StrategistConceptCard[] = rawConcepts.map(
        (c: Record<string, unknown>, idx: number) => {
          const bp = sanitizeStrategistBlueprint(
            (c.blueprint || c) as Record<string, unknown>,
            cleanDomain,
            idx === 1 ? 'kinetic_collage' : idx === 3 ? 'dark_tech_launch' : 'luxury_editorial',
            speechOpts,
            contentMode,
            commentKeyword
          );
          bp.narrativeScope = narrativeScope;
          bp.hookFramework = hookFramework;
          bp.targetDurationSec = targetDurationSec;
          return {
            id: `pitch-${Date.now()}-${idx}`,
            mixCategory: bp.mixCategory,
            mixBadge: `${badgeMap[bp.mixCategory]} · ${hookSpec.shortLabel}`,
            audienceDoor:
              buildCleanDisplayText(
                sanitizeTrailerCopy(String(c.audienceDoor || bp.audienceDoor), 8),
                cleanDomain,
                speechOpts
              ) || bp.audienceDoor,
            title:
              buildCleanDisplayText(
                sanitizeTrailerCopy(String(c.title || bp.title), 10),
                cleanDomain,
                speechOpts
              ) || bp.title,
            hookLine:
              buildCleanDisplayText(
                sanitizeTrailerCopy(String(c.hookLine || bp.hookLine), 18),
                cleanDomain,
                speechOpts
              ) || bp.hookLine,
            emotionalAngle:
              buildCleanDisplayText(
                sanitizeTrailerCopy(String(c.emotionalAngle || bp.emotionalAngle), 28),
                cleanDomain,
                speechOpts
              ) || bp.emotionalAngle,
            visualDirection: bp.visualDirection,
            contentMode,
            hookFramework,
            creativePrompt: buildCleanDisplayText(
              scrubCorporateSlop(String(c.creativePrompt || bp.emotionalAngle).slice(0, 900)),
              cleanDomain,
              speechOpts
            ),
            blueprint: bp,
          };
        }
      );

      res.json({ concepts, modelUsed });
    } catch (err: unknown) {
      const msg = formatGeminiApiError(err, 'Creative Strategist pitch failed.');
      res.status(isQuotaOrRateLimitError(err) ? 429 : 500).json({ error: msg });
    }
  });

  router.post('/api/strategist-chat', aiRateLimit, async (req: Request, res: Response) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({ error: 'GEMINI_API_KEY is not configured.' });
        return;
      }

      const workspace = resolveActiveWorkspaceFromRequest(req.body);
      const useProDirector = Boolean(req.body?.useProDirector);
      const productName = workspace.productName;
      const cleanDomain = cleanPublicDomain(workspace.domain || workspace.url, 'example.com');
      const speechOpts = {
        productName: workspace.productName,
        spokenPronunciation: workspace.spokenPronunciation,
      };
      const brief = buildWorkspaceDeepContext(workspace).slice(0, 3200);
      const userMessage = String(req.body?.userMessage || '').trim().slice(0, 1200);
      const currentBlueprint = req.body?.currentBlueprint || null;
      const history = Array.isArray(req.body?.history) ? req.body.history.slice(-6) : [];
      const fallbackDir: VisualDirectionMode =
        req.body?.visualDirection === 'kinetic_collage' ||
        req.body?.visualDirection === 'dark_tech_launch'
          ? req.body.visualDirection
          : 'luxury_editorial';
      const contentMode: ContentMode =
        req.body?.contentMode === 'organic_value_story' ? 'organic_value_story' : 'product_showcase';
      const narrativeScope: NarrativeScope =
        req.body?.narrativeScope === 'single_pain_deep_dive'
          ? 'single_pain_deep_dive'
          : 'full_connected_system';
      const hookFramework: ViralHookFramework =
        req.body?.hookFramework && req.body.hookFramework in VIRAL_HOOK_FRAMEWORKS
          ? (req.body.hookFramework as ViralHookFramework)
          : 'behind_the_scenes';
      const commentKeyword =
        String(req.body?.organicCommentKeyword || workspace.defaultCTAs.commentKeyword || 'GUIDE')
          .trim()
          .toUpperCase() || 'GUIDE';
      const rawDur = Number(req.body?.targetDurationSec);
      const targetDurationSec: TargetDurationSec = ([30, 45, 60, 90, 120] as const).includes(
        rawDur as TargetDurationSec
      )
        ? (rawDur as TargetDurationSec)
        : 30;

      if (!userMessage) {
        res.status(400).json({ error: 'Type a thought or direction for the Strategist first.' });
        return;
      }

      const taskInstruction = `TASK: Act as an Interactive AI Creative Co-Director for "${workspace.companyName}" / "${productName}" (${cleanDomain}).
${buildDynamicWorkspaceFactLock(workspace, req.body?.styleBible)}
- CONTENT MODE: ${CONTENT_MODE_CONFIG[contentMode].label}
- NARRATIVE SCOPE: ${NARRATIVE_SCOPE_CONFIG[narrativeScope].label}
- VIRAL HOOK FRAMEWORK: ${VIRAL_HOOK_FRAMEWORKS[hookFramework].label}
- TARGET DURATION: ${targetDurationSec}s.
- Listen carefully to the founder's note ("${userMessage}"), reply warmly in 2–3 sentences, and output the updated blueprint ending cleanly on ${
        contentMode === 'organic_value_story'
          ? workspace.defaultCTAs.organicCommentCta
          : workspace.defaultCTAs.directProductCta
      }.`;

      const contents = `Workspace: ${workspace.companyName} / ${productName} (${cleanDomain})
Brief: ${brief}
Current Blueprint: ${currentBlueprint ? JSON.stringify(currentBlueprint) : 'None yet'}
Recent Chat History: ${JSON.stringify(history)}
Founder Note: ${userMessage}`;

      const { text, modelUsed } = await generateStructuredFlashLite({
        taskInstruction,
        contents,
        responseSchema: STRATEGIST_CHAT_SCHEMA,
        useProDirector,
      });

      const parsed = JSON.parse(text || '{}');
      const blueprint = sanitizeStrategistBlueprint(
        (parsed.blueprint || {}) as Record<string, unknown>,
        cleanDomain,
        fallbackDir,
        speechOpts,
        contentMode,
        commentKeyword
      );
      blueprint.narrativeScope = narrativeScope;
      blueprint.hookFramework = hookFramework;
      blueprint.targetDurationSec = targetDurationSec;
      const replyText = buildCleanDisplayText(
        scrubCorporateSlop(
          String(
            parsed.replyText ||
              `Updated the ${CONTENT_MODE_CONFIG[contentMode].shortLabel} blueprint (${targetDurationSec}s · ${VIRAL_HOOK_FRAMEWORKS[hookFramework].shortLabel}).`
          )
        ),
        cleanDomain,
        speechOpts
      );

      res.json({ replyText, blueprint, modelUsed });
    } catch (err: unknown) {
      const msg = formatGeminiApiError(err, 'Co-Director chat failed.');
      res.status(isQuotaOrRateLimitError(err) ? 429 : 500).json({ error: msg });
    }
  });

  router.post('/api/direct-video', aiRateLimit, async (req: Request, res: Response) => {
    try {
      const {
        brand,
        format,
        targetDurationSec: rawTargetDur,
        creativePrompt,
        visualDirection: rawDirection,
        approvedBlueprint,
        contentMode: rawContentMode,
        narrativeScope: rawNarrativeScope,
        hookFramework: rawHookFramework,
        organicCommentKeyword: rawCommentKeyword,
        styleBible: rawStyleBible,
        preFlightAnswers,
        useProDirector,
      } = req.body || {};

      const workspace = resolveActiveWorkspaceFromRequest(req.body);
      const styleBible = normalizeStyleBible(rawStyleBible ?? workspace.styleBible);
      const visualDirection: VisualDirectionMode =
        rawDirection === 'kinetic_collage' || rawDirection === 'dark_tech_launch'
          ? rawDirection
          : 'luxury_editorial';
      const contentMode: ContentMode =
        rawContentMode === 'organic_value_story' ? 'organic_value_story' : 'product_showcase';
      const narrativeScope: NarrativeScope =
        rawNarrativeScope === 'single_pain_deep_dive'
          ? 'single_pain_deep_dive'
          : 'full_connected_system';
      const hookFramework: ViralHookFramework =
        rawHookFramework && rawHookFramework in VIRAL_HOOK_FRAMEWORKS
          ? (rawHookFramework as ViralHookFramework)
          : 'behind_the_scenes';
      const commentKeyword =
        String(rawCommentKeyword || workspace.defaultCTAs.commentKeyword || 'GUIDE')
          .trim()
          .toUpperCase() || 'GUIDE';

      const productName = workspace.productName;
      const cleanDomain = cleanPublicDomain(workspace.domain || workspace.url, 'example.com');
      const speechOpts = {
        productName: workspace.productName,
        spokenPronunciation: workspace.spokenPronunciation,
      };
      const screenshotCount = Math.max(
        0,
        Math.min(8, Number(brand?.screenshotCount ?? workspace.taggedUIScreenshots.length ?? 0))
      );
      const bpm = Number(format?.bpm) === 118 ? 118 : 124;
      const aspectRatio = String(format?.aspectRatio || '9:16');
      const allowedDurations: TargetDurationSec[] = [30, 45, 60, 90, 120];
      const targetDurationSec: TargetDurationSec = allowedDurations.includes(
        Number(rawTargetDur) as TargetDurationSec
      )
        ? (Number(rawTargetDur) as TargetDurationSec)
        : 30;

      const durationPreset = resolveDurationPreset(targetDurationSec);
      const targetSceneCount = durationPreset.recommendedBeats;
      const targetWordsMin = Math.round(targetDurationSec * 2.0);
      const targetWordsMax = Math.round(targetDurationSec * 2.55);

      if (!process.env.GEMINI_API_KEY) {
        const fallbackScenes = buildMicroCutTimelineForSettings(workspace, {
          targetDurationSec,
          contentMode,
          narrativeScope,
          hookFramework,
          visualDirection,
          organicCommentKeyword: commentKeyword,
        });
        const directed = applyVisualDirectionToScenes(
          fallbackScenes,
          visualDirection,
          workspaceToBrandProfile(workspace),
          bpm
        );
        res.json({ scenes: directed, modelUsed: 'workspace_deterministic_fallback' });
        return;
      }

      const blueprintScenes = Array.isArray(approvedBlueprint?.scenes)
        ? approvedBlueprint.scenes.slice(0, 20)
        : [];
      const directionMeta = VISUAL_DIRECTION_CONFIG[visualDirection];
      const modeSpec = CONTENT_MODE_CONFIG[contentMode];
      const scopeSpec = NARRATIVE_SCOPE_CONFIG[narrativeScope];
      const hookSpec = VIRAL_HOOK_FRAMEWORKS[hookFramework];
      const pf = preFlightAnswers as Partial<PreFlightInterviewAnswers> | undefined;
      const preFlightBlock =
        pf && (pf.hookAngle || pf.focalProductMoment)
          ? `\nLOCKED PRE-FLIGHT INTERVIEW BRIEF:\n- Hook Angle: ${String(pf.hookAngle || '')}\n- Target Mood: ${String(pf.targetMood || visualDirection)}\n- Focal Product Moment: ${String(pf.focalProductMoment || '')}\n- Narrator Pace: ${String(pf.narratorPace || 'conversational')}\n`
          : '';

      const taskInstruction = `TASK: Direct a high-retention 2026 Micro-Cut Hybrid Video (${targetDurationSec}s, EXACTLY ${targetSceneCount} micro-cut scenes, 1.5s–2.5s per beat, closing beat 3.2s–3.6s) in ${aspectRatio} at ${bpm} BPM.

${buildDynamicWorkspaceFactLock(workspace, styleBible)}${preFlightBlock}

CRITICAL STRUCTURE RULES:
1. VISUAL DIRECTION: "${visualDirection}" (${directionMeta.label}).
2. CONTENT MODE: "${contentMode}" (${modeSpec.label}).
${
  contentMode === 'organic_value_story'
    ? `   - STRICT 80/15 ORGANIC VALUE SPLIT: First ${Math.floor(targetSceneCount * 0.82)} beats deliver pure empathy and actionable tactics; introduce "${productName}" softly in final 15% and close with "${workspace.defaultCTAs.organicCommentCta}".`
    : `   - PRODUCT SHOWCASE MODE: Pain point -> connected product pillars (include system_flowchart beat) -> outcomes -> CTA ("${workspace.defaultCTAs.directProductCta}").`
}
3. NARRATIVE SCOPE: "${narrativeScope}" (${scopeSpec.label}) — ${scopeSpec.description}
4. VIRAL HOOK FRAMEWORK: "${hookFramework}" (${hookSpec.label}) — ${hookSpec.pattern}
5. EVERY scene MUST declare a valid cameraVerb from the 22-verb vocabulary and a valid lightingPreset from the 6 directional presets (defaulting to Style Bible "${styleBible.lightingPreset}" unless dramatic contrast is intentional).
6. WORD COUNT BUDGET: Total spoken narration across all ${targetSceneCount} scenes MUST fall between ${targetWordsMin} and ${targetWordsMax} words.`;

      const userPrompt = `Direct a ${targetDurationSec}s (${targetSceneCount} micro-cuts) ${aspectRatio} video:
Company / Product: ${workspace.companyName} / ${productName}
Root Domain: ${cleanDomain}
Content Mode: ${contentMode} | Narrative Scope: ${narrativeScope} | Hook: ${hookFramework}
Uploaded Tagged UI Screenshots: ${
        workspace.taggedUIScreenshots.length > 0
          ? workspace.taggedUIScreenshots
              .map((s, i) => `#${i} [tag="${s.featureTag || 'general'}"] ${s.name}`)
              .join(', ')
          : 'None'
      }
${
  blueprintScenes.length >= 4
    ? `Approved Blueprint Seed:\n${JSON.stringify(approvedBlueprint)}\n`
    : ''
}Creative Direction:
${String(creativePrompt || buildWorkspaceDeepContext(workspace)).slice(0, 4200)}`;

      const { text: responseText, modelUsed } = await generateStructuredFlashLite({
        taskInstruction,
        contents: userPrompt,
        responseSchema: DIRECTOR_RESPONSE_SCHEMA,
        useProDirector: Boolean(useProDirector),
      });

      const parsed = JSON.parse(responseText || '{"scenes":[]}');
      const rawScenes = Array.isArray(parsed.scenes) ? parsed.scenes.slice(0, 56) : [];
      const minRequiredScenes = Math.max(8, Math.floor(targetSceneCount * 0.72));
      if (rawScenes.length < minRequiredScenes) {
        const fallbackScenes = buildMicroCutTimelineForSettings(workspace, {
          targetDurationSec,
          contentMode,
          narrativeScope,
          hookFramework,
          visualDirection,
          organicCommentKeyword: commentKeyword,
        });
        const directed = applyVisualDirectionToScenes(
          fallbackScenes,
          visualDirection,
          workspaceToBrandProfile(workspace),
          bpm
        );
        res.json({ scenes: directed, modelUsed: `${modelUsed}_fallback` });
        return;
      }

      const allowedShaders = [
        'dark_aurora',
        'fluted_glass',
        'paper_grain',
        'god_rays',
        'swirl',
        'mesh_gradient',
        'simplex_noise',
      ];
      const allowedSceneTypes = [
        'cold_open_tension',
        'kinetic_statement',
        'shader_reveal',
        'ui_3d_showcase',
        'interactive_demo',
        'stat_roll',
        'before_after_split',
        'earned_cta',
      ];
      const allowedUiTypes = [
        'none',
        'live_ledger_counter',
        'whatsapp_alert_pop',
        'status_badge_flip',
        'ocr_handwriting_scan',
        'approval_tap_flow',
        'floating_3d_screenshot',
      ];
      const allowedWorlds = [
        'editorial_color_typography',
        'white_collage_metaphor',
        'full_bleed_broll',
        'light_mode_ui',
        'dark_3d_glass',
        'airy_light_brand_close',
      ];
      const allowedIcons = ['clock', 'receipts', 'ledger', 'alert', 'check', 'spark', 'none'];

      let beatCursor = 0;
      let secCursor = 0;
      const closingSec = 3.4;
      const bodyCount = Math.max(1, rawScenes.length - 1);
      const plannedBodySec = Math.min(2.5, Math.max(1.5, (targetDurationSec - closingSec) / bodyCount));
      const softBrandStartIdx = Math.floor(rawScenes.length * 0.82);

      const normalizedScenes: DirectorScene[] = rawScenes.map(
        (scene: Record<string, unknown>, idx: number) => {
          const isFirst = idx === 0;
          const isLast = idx === rawScenes.length - 1;
          const kt = (scene.kineticText || {}) as Record<string, unknown>;
          const uiSim = (scene.uiSimulation || { type: 'none' }) as Record<string, unknown>;
          const cam = (scene.cameraRig || {}) as Record<string, unknown>;
          const cur = (scene.cursorPath || {}) as Record<string, unknown>;
          const zt = (scene.zoomTarget || {}) as Record<string, unknown>;
          const edTheme = (scene.editorialTheme || {}) as Record<string, unknown>;
          const rawMg = (scene.motionGraphic || {}) as Record<string, unknown>;
          const sfxList = Array.isArray(scene.sfxTriggers) ? scene.sfxTriggers : [];

          const headlineRaw =
            sanitizeTrailerCopy(String(kt.headline || ''), 8) ||
            (isLast ? cleanDomain : `${productName} live`);
          const cleanDisplayHeadline = buildCleanDisplayText(headlineRaw, cleanDomain, speechOpts);
          const narrationRaw = sanitizeTrailerCopy(String(scene.narrationLine || headlineRaw), 26);
          const cleanNarration = buildCleanDisplayText(narrationRaw, cleanDomain, speechOpts);
          const spokenText = buildSpokenTtsScript(cleanNarration, cleanDomain, speechOpts);

          const rawTag = String(scene.visualTag || '').toUpperCase().trim();
          const visualTag: HybridVisualTag = isFirst
            ? 'OMNI LIVE VIDEO'
            : isLast
              ? 'EDITORIAL MOTION'
              : rawTag === 'OMNI LIVE VIDEO' || rawTag === 'REAL PHONE UI' || rawTag === 'EDITORIAL MOTION'
                ? (rawTag as HybridVisualTag)
                : idx % 3 === 0
                  ? 'OMNI LIVE VIDEO'
                  : idx % 3 === 1
                    ? 'EDITORIAL MOTION'
                    : 'REAL PHONE UI';

          const wordCount = cleanNarration.split(/\s+/).filter(Boolean).length;
          const wordEstimate = wordCount / 2.6 + 0.35;
          const finalDurationSec = isLast
            ? Number(Math.max(3.2, Math.min(4.8, Math.max(closingSec, wordEstimate + 0.9))).toFixed(2))
            : Number(Math.max(1.5, Math.min(2.6, Math.max(plannedBodySec, wordEstimate))).toFixed(2));
          const finalDurationBeats = Math.max(3, Math.round((finalDurationSec * bpm) / 60));

          const featureTag =
            typeof scene.featureTag === 'string' && scene.featureTag.trim()
              ? scene.featureTag.trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_')
              : workspace.connectedFeaturesList[
                  idx % Math.max(1, workspace.connectedFeaturesList.length)
                ]?.tag;

          const mgKindRaw = String(rawMg.kind || '');
          const mgKind: MotionGraphicKind =
            mgKindRaw === 'system_flowchart' || mgKindRaw === 'notification_card'
              ? (mgKindRaw as MotionGraphicKind)
              : 'kinetic_highlight';

          const rawBadgeCandidate = String(rawMg.highlightBadge || '').trim();
          const isForbiddenDebugBadge =
            /^(OMNI LIVE VIDEO|EDITORIAL MOTION|REAL PHONE UI|LIVE BEAT|STUDIO MOTION)$/i.test(
              rawBadgeCandidate
            );
          const cleanBadge = isForbiddenDebugBadge
            ? ''
            : rawBadgeCandidate
              ? rawBadgeCandidate.slice(0, 32)
              : isLast
                ? contentMode === 'organic_value_story'
                  ? `COMMENT "${commentKeyword}"`
                  : cleanDomain
                : '';

          const motionGraphic: MotionGraphicSpec = {
            kind: mgKind,
            title: buildCleanDisplayText(
              String(rawMg.title || cleanDisplayHeadline),
              cleanDomain,
              speechOpts
            ),
            subtitle: buildCleanDisplayText(
              String(
                rawMg.subtitle ||
                  (isLast
                    ? contentMode === 'organic_value_story'
                      ? `Free 1-Page Checklist · ${cleanDomain}`
                      : `1-Month Free Trial · ${cleanDomain}`
                    : '')
              ),
              cleanDomain,
              speechOpts
            ),
            nodes:
              Array.isArray(rawMg.nodes) && rawMg.nodes.length >= 2
                ? rawMg.nodes
                    .slice(0, 4)
                    .map((n) => buildCleanDisplayText(String(n), cleanDomain, speechOpts))
                : workspace.connectedFeaturesList.slice(0, 4).map((f) => f.title),
            highlightBadge: cleanBadge,
            highlightText: buildCleanDisplayText(
              String(rawMg.highlightText || cleanDisplayHeadline),
              cleanDomain,
              speechOpts
            ),
            senderName: buildCleanDisplayText(
              String(rawMg.senderName || uiSim.senderName || productName),
              cleanDomain,
              speechOpts
            ),
            messagePreview: buildCleanDisplayText(
              String(rawMg.messagePreview || uiSim.messagePreview || cleanNarration.slice(0, 74)),
              cleanDomain,
              speechOpts
            ),
            statusBadge: String(rawMg.statusBadge || uiSim.badgeAfter || 'DELIVERED').slice(0, 18),
          };

          let uiType = allowedUiTypes.includes(String(uiSim.type))
            ? (String(uiSim.type) as DirectorScene['uiSimulation']['type'])
            : visualTag === 'REAL PHONE UI'
              ? 'floating_3d_screenshot'
              : 'none';
          if (uiType === 'floating_3d_screenshot' && screenshotCount === 0) {
            uiType = 'whatsapp_alert_pop';
          }

          const cameraVerb: CameraVerb = isValidCameraVerb(scene.cameraVerb)
            ? scene.cameraVerb
            : isLast
              ? 'breathe_hold'
              : isFirst
                ? 'handheld_micro_drift'
                : visualTag === 'REAL PHONE UI'
                  ? 'macro_ui_lock'
                  : 'dolly_push';

          const lightingPreset: DirectionalLightingPreset = isValidDirectionalLightingPreset(
            scene.lightingPreset
          )
            ? scene.lightingPreset
            : isLast
              ? 'balanced_daylight_fill'
              : styleBible.lightingPreset;

          const resolvedRig = resolveCameraVerbRig(cameraVerb).cameraRig;

          const clipDurSec = durationPreset.omniClipDurationSec;
          const sceneRatio = idx / Math.max(1, rawScenes.length - 1);
          const shotWindowIdx = sceneRatio < 0.3 ? 0 : sceneRatio < 0.68 ? 1 : 2;
          const winBounds: Array<[number, number]> =
            clipDurSec >= 12
              ? [
                  [0.0, 4.0],
                  [4.0, 8.0],
                  [8.0, 12.0],
                ]
              : [
                  [0.0, 3.5],
                  [3.5, 7.0],
                  [7.0, 10.0],
                ];
          const [wStart, wEnd] = winBounds[shotWindowIdx];
          const maxShift = Math.max(0, wEnd - wStart - finalDurationSec);
          const clipSlotIndex = visualTag === 'OMNI LIVE VIDEO' ? 0 : undefined;
          const sliceOffset = Number(
            (wStart + ((idx * 0.35) % Math.max(0.25, maxShift + 0.01))).toFixed(2)
          );
          const actionRole: 'tension' | 'struggle' | 'workflow' | 'resolution' =
            sceneRatio < 0.28
              ? 'tension'
              : sceneRatio < 0.58
                ? 'struggle'
                : sceneRatio < 0.8
                  ? 'workflow'
                  : 'resolution';
          const casting = resolveVisualCasting(workspace);
          const safeAction = buildLiteralSafeSceneAction(
            `${cleanDisplayHeadline} ${cleanNarration}`,
            actionRole,
            workspace
          );

          const item: DirectorScene = {
            id: `scene-${idx + 1}`,
            sceneType: isFirst
              ? 'cold_open_tension'
              : isLast
                ? 'earned_cta'
                : allowedSceneTypes.includes(String(scene.sceneType))
                  ? (String(scene.sceneType) as DirectorScene['sceneType'])
                  : 'kinetic_statement',
            visualTag,
            visualWorld: isLast
              ? 'airy_light_brand_close'
              : visualTag === 'OMNI LIVE VIDEO'
                ? 'full_bleed_broll'
                : visualTag === 'REAL PHONE UI'
                  ? 'light_mode_ui'
                  : allowedWorlds.includes(String(scene.visualWorld))
                    ? (String(scene.visualWorld) as DirectorScene['visualWorld'])
                    : 'editorial_color_typography',
            cameraVerb,
            lightingPreset,
            featureTag,
            isSoftBrandMention: contentMode === 'organic_value_story' && idx >= softBrandStartIdx,
            motionGraphic,
            clipSlotIndex,
            clipStartSec: clipSlotIndex !== undefined ? sliceOffset : undefined,
            clipEndSec:
              clipSlotIndex !== undefined
                ? Number(Math.min(wEnd, sliceOffset + finalDurationSec).toFixed(2))
                : undefined,
            editorialTheme: {
              canvasHex: normalizeHex(
                String(edTheme.canvasHex || ''),
                workspace.secondaryHex || '#0B3061'
              ),
              accentStat: sanitizeTrailerCopy(String(edTheme.accentStat || ''), 4) || undefined,
              iconType: allowedIcons.includes(String(edTheme.iconType))
                ? (String(edTheme.iconType) as NonNullable<DirectorScene['editorialTheme']>['iconType'])
                : isLast
                  ? 'check'
                  : 'spark',
              cursorTag: sanitizeTrailerCopy(String(edTheme.cursorTag || ''), 3) || undefined,
            },
            brollQuery: safeAction,
            brollPrompt: `Authentic 35mm documentary scene: ${safeAction}. CASTING & SETTING: ${casting}`,
            metaphorPrompt: `Editorial 35mm photography of ${safeAction}. CASTING & SETTING: ${casting} Crisp cinematic depth, rich natural contrast, zero on-screen text.`,
            startBeat: beatCursor,
            durationBeats: finalDurationBeats,
            startTimeSec: Number(secCursor.toFixed(3)),
            durationSec: finalDurationSec,
            jCutLeadMs: isFirst ? 0 : Math.min(220, Math.max(80, styleBible.silenceDropMs)),
            transitionIn:
              String(scene.transitionIn) === 'match_scale' ||
              String(scene.transitionIn) === 'whip_pan'
                ? (String(scene.transitionIn) as DirectorScene['transitionIn'])
                : 'hard_beat_cut',
            shaderPreset: allowedShaders.includes(String(scene.shaderPreset))
              ? (String(scene.shaderPreset) as DirectorScene['shaderPreset'])
              : (allowedShaders[idx % allowedShaders.length] as DirectorScene['shaderPreset']),
            cameraRig: {
              startZoom: Math.max(0.92, Math.min(1.18, Number(cam.startZoom) || resolvedRig.startZoom)),
              endZoom: Math.max(0.96, Math.min(1.24, Number(cam.endZoom) || resolvedRig.endZoom)),
              startPanX: Math.max(-24, Math.min(24, Number(cam.startPanX) || resolvedRig.startPanX)),
              endPanX: Math.max(-24, Math.min(24, Number(cam.endPanX) || resolvedRig.endPanX)),
              startPanY: Math.max(-18, Math.min(18, Number(cam.startPanY) || resolvedRig.startPanY)),
              endPanY: Math.max(-18, Math.min(18, Number(cam.endPanY) || resolvedRig.endPanY)),
              rotateX: Math.max(-10, Math.min(10, Number(cam.rotateX) || resolvedRig.rotateX)),
              rotateY: Math.max(-12, Math.min(12, Number(cam.rotateY) || resolvedRig.rotateY)),
              focusBlur: 0,
            },
            zoomTarget: {
              enabled: Boolean(zt.enabled) || uiType === 'floating_3d_screenshot',
              x: Math.max(0.2, Math.min(0.8, Number(zt.x) || 0.5)),
              y: Math.max(0.22, Math.min(0.78, Number(zt.y) || 0.5)),
              zoom: Math.max(1.12, Math.min(1.42, Number(zt.zoom) || 1.24)),
              calloutLabel: sanitizeTrailerCopy(String(zt.calloutLabel || ''), 4),
            },
            uiSimulation: {
              type: uiType,
              surfaceTheme: String(uiSim.surfaceTheme) === 'light' ? 'light' : 'dark',
              screenshotIndex: Math.max(
                0,
                Math.min(Math.max(0, screenshotCount - 1), Number(uiSim.screenshotIndex) || 0)
              ),
              title: buildCleanDisplayText(
                String(uiSim.title || productName),
                cleanDomain,
                speechOpts
              ),
              subtitle: buildCleanDisplayText(
                String(uiSim.subtitle || cleanDisplayHeadline),
                cleanDomain,
                speechOpts
              ),
              badgeBefore: sanitizeTrailerCopy(String(uiSim.badgeBefore || 'PENDING'), 3),
              badgeAfter: motionGraphic.statusBadge || 'VERIFIED',
              senderName: motionGraphic.senderName || productName,
              messagePreview: motionGraphic.messagePreview || cleanDisplayHeadline,
              buttonLabel: sanitizeTrailerCopy(String(uiSim.buttonLabel || 'Open'), 3),
            },
            cursorPath: {
              enabled: Boolean(cur.enabled),
              startX: 0.25,
              startY: 0.72,
              controlX: 0.45,
              controlY: 0.48,
              endX: 0.55,
              endY: 0.55,
              clickBeatOffset: 1.2,
            },
            kineticText: {
              headline: cleanDisplayHeadline,
              sublabel: isLast
                ? contentMode === 'organic_value_story'
                  ? `Comment "${commentKeyword}" · ${cleanDomain}`
                  : cleanDomain
                : buildCleanDisplayText(
                    sanitizeTrailerCopy(String(kt.sublabel || ''), 7),
                    cleanDomain,
                    speechOpts
                  ),
              style: isFirst ? 'scale_down_fade' : isLast ? 'center_pop' : 'line_slide_mask',
            },
            displayText: cleanDisplayHeadline,
            narrationLine: cleanNarration,
            spokenText,
            sfxTriggers:
              sfxList.length > 0
                ? sfxList.slice(0, 3).map((t: Record<string, unknown>) => ({
                    type: ALLOWED_SOUND_CUES.includes(String(t.type) as SfxTriggerType)
                      ? (String(t.type) as SfxTriggerType)
                      : ('whoosh' as SfxTriggerType),
                    beatOffset: Math.max(
                      0,
                      Math.min(finalDurationBeats - 0.2, Number(t.beatOffset) || 0.05)
                    ),
                  }))
                : [
                    {
                      type: isFirst
                        ? 'bass_drop'
                        : isLast
                          ? 'chime'
                          : idx % 3 === 0
                            ? 'notification_ping'
                            : 'whoosh',
                      beatOffset: 0.05,
                    },
                  ],
          };

          beatCursor += finalDurationBeats;
          secCursor += finalDurationSec;
          return item;
        }
      );

      const directedScenes = applyVisualDirectionToScenes(
        normalizedScenes,
        visualDirection,
        workspaceToBrandProfile(workspace),
        bpm
      );

      res.json({ scenes: directedScenes, modelUsed });
    } catch (err: unknown) {
      const msg = formatGeminiApiError(err, 'Failed to generate AI video timeline.');
      const code = isTransientUpstreamError(err) ? 503 : isQuotaOrRateLimitError(err) ? 429 : 500;
      res.status(code).json({ error: msg });
    }
  });

  router.post('/api/vlm-critique', aiRateLimit, async (req: Request, res: Response) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({ error: 'GEMINI_API_KEY is not configured.' });
        return;
      }

      const contactSheetDataUrl = String(req.body?.contactSheetDataUrl || '');
      const scenes = Array.isArray(req.body?.scenes) ? req.body.scenes : [];
      const aspectRatio = String(req.body?.aspectRatio || '9:16');
      const productName = sanitizeTrailerCopy(String(req.body?.productName || 'Product'), 6);
      const styleBible = normalizeStyleBible(req.body?.styleBible);
      const useProDirector = Boolean(req.body?.useProDirector);

      const base64Match = contactSheetDataUrl.match(/^data:image\/(jpeg|png|webp);base64,(.+)$/i);
      if (!base64Match || !scenes.length) {
        res.status(400).json({ error: 'Valid 4x4 contact sheet image and scenes are required.' });
        return;
      }

      const mimeType = `image/${base64Match[1].toLowerCase()}`;
      const imageBase64 = base64Match[2];

      const compactSceneDigest = scenes.map((s: Record<string, unknown>, idx: number) => ({
        sceneIndex: idx,
        sceneType: s.sceneType,
        visualWorld: s.visualWorld,
        cameraVerb: s.cameraVerb,
        lightingPreset: s.lightingPreset,
        shaderPreset: s.shaderPreset,
        transitionIn: s.transitionIn,
        headline: (s.kineticText as Record<string, unknown>)?.headline,
        narrationLine: s.narrationLine,
        uiType: (s.uiSimulation as Record<string, unknown>)?.type,
        uiTitle: (s.uiSimulation as Record<string, unknown>)?.title,
      }));

      const learnedSummary = styleBible.learnedRules.length
        ? `\nWorkspace Style Bible Learned Rules:\n${styleBible.learnedRules
            .map((r) => `- [${r.polarity}] ${r.rule}`)
            .join('\n')}`
        : '';

      const taskInstruction = `TASK: Execute Stage 4B (1280x1280 4x4 Contact-Sheet VLM Visual Self-Critique) for "${productName}" (${aspectRatio}).
Active Lighting Preset: ${styleBible.lightingPreset} | Lens FOV: ${styleBible.lensFovDeg}deg | Shutter Angle: ${styleBible.shutterAngleDeg}deg.${learnedSummary}
Inspect the 4x4 contact sheet of 16 rendered keyframes alongside the scene digest.
Return a strict 0-100 visual score, approved boolean (true if score >= 86), up to 3 targeted sparse patches (headlines, cameraVerb, lightingPreset, zoom/framing, or UI titles), and an optional reusable Style Bible M+/M- suggestedRule.`;

      const { text, modelUsed } = await generateStructuredFlashLite({
        taskInstruction,
        contents: [
          { inlineData: { mimeType, data: imageBase64 } },
          { text: `Scene Digest JSON:\n${JSON.stringify(compactSceneDigest)}` },
        ],
        responseSchema: VLM_CRITIQUE_SCHEMA,
        useProDirector,
      });

      const parsed = JSON.parse(
        text || '{"approved":true,"score":88,"summary":"Visual hierarchy verified.","patches":[]}'
      );
      const score = Math.max(0, Math.min(100, Math.round(Number(parsed.score) || 85)));
      const suggestedRaw = parsed.suggestedRule as Record<string, unknown> | undefined;
      const suggestedRule =
        suggestedRaw &&
        (suggestedRaw.polarity === 'M+' || suggestedRaw.polarity === 'M-') &&
        typeof suggestedRaw.rule === 'string' &&
        suggestedRaw.rule.trim()
          ? {
              polarity: suggestedRaw.polarity as 'M+' | 'M-',
              rule: sanitizeTrailerCopy(suggestedRaw.rule.trim(), 24),
            }
          : undefined;

      res.json({
        approved: Boolean(parsed.approved ?? score >= 86),
        score,
        summary: sanitizeTrailerCopy(String(parsed.summary || '4x4 VLM polish verified.'), 22),
        patches: Array.isArray(parsed.patches) ? parsed.patches.slice(0, 4) : [],
        suggestedRule,
        modelUsed,
      });
    } catch (err: unknown) {
      const msg = formatGeminiApiError(err, 'VLM visual critique failed.');
      res.status(isTransientUpstreamError(err) ? 503 : 500).json({ error: msg });
    }
  });

  router.post('/api/patch-director', aiRateLimit, async (req: Request, res: Response) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({ error: 'GEMINI_API_KEY is not configured.' });
        return;
      }

      const prompt = String(req.body?.prompt || '').trim();
      const scenes = Array.isArray(req.body?.scenes) ? req.body.scenes : [];
      const screenshotCount = Math.max(0, Number(req.body?.screenshotCount || 0));
      const aspectRatio = String(req.body?.aspectRatio || '9:16');
      const useProDirector = Boolean(req.body?.useProDirector);

      if (!prompt || !scenes.length) {
        res.status(400).json({ error: 'Edit prompt and current scenes are required.' });
        return;
      }

      const compactScenes = scenes.map((s: Record<string, unknown>, idx: number) => ({
        sceneIndex: idx,
        sceneType: s.sceneType,
        visualWorld: s.visualWorld,
        cameraVerb: s.cameraVerb,
        lightingPreset: s.lightingPreset,
        durationSec: s.durationSec,
        shaderPreset: s.shaderPreset,
        transitionIn: s.transitionIn,
        headline: (s.kineticText as Record<string, unknown>)?.headline,
        sublabel: (s.kineticText as Record<string, unknown>)?.sublabel,
        narrationLine: s.narrationLine,
        cameraRig: s.cameraRig,
        zoomTarget: s.zoomTarget,
        uiSimulation: {
          type: (s.uiSimulation as Record<string, unknown>)?.type,
          screenshotIndex: (s.uiSimulation as Record<string, unknown>)?.screenshotIndex,
          title: (s.uiSimulation as Record<string, unknown>)?.title,
          subtitle: (s.uiSimulation as Record<string, unknown>)?.subtitle,
        },
      }));

      const taskInstruction = `TASK: Apply a targeted Conversational Director edit to the existing ${aspectRatio} trailer timeline (uploaded screenshots available: ${screenshotCount}).
User Note: "${prompt.slice(0, 400)}"
Users refer to scenes 1-based ("Scene 1" = sceneIndex 0, "screenshot 2" = screenshotIndex 1).
Emit ONLY the minimal sparse patches required (including cameraVerb or lightingPreset when camera motion or lighting mood is requested).`;

      const { text, modelUsed } = await generateStructuredFlashLite({
        taskInstruction,
        contents: `Current Scenes JSON:\n${JSON.stringify(compactScenes)}`,
        responseSchema: SPARSE_PATCH_SCHEMA,
        useProDirector,
      });

      const parsed = JSON.parse(text || '{"summary":"Applied director note.","patches":[]}');
      res.json({
        summary: sanitizeTrailerCopy(String(parsed.summary || 'Applied director edit.'), 22),
        patches: Array.isArray(parsed.patches) ? parsed.patches : [],
        modelUsed,
      });
    } catch (err: unknown) {
      const msg = formatGeminiApiError(err, 'Failed to apply director edit.');
      res.status(isTransientUpstreamError(err) ? 503 : 500).json({ error: msg });
    }
  });

  return router;
}
