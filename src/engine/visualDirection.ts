import type {
  BrandProfile,
  DirectorScene,
  EditorialVectorIconType,
  HybridVisualTag,
  SceneVisualWorld,
  UiComparisonRows,
  VisualDirectionMode,
} from '../types/trailer';
import {
  buildCleanDisplayText,
  buildSpokenTtsScript,
  cleanPublicDomain,
} from './brandUtils';
import { beatsToSeconds, recalculateSceneStartBeats } from './timeline';

/**
 * Hard-banned robotic AI SaaS filler phrases, developer jargon, and foreign clichés
 * that break viewer trust. Any occurrence is automatically rewritten into authentic human copy.
 */
export const BANNED_CORPORATE_SLOP_PATTERNS: Array<{
  pattern: RegExp;
  replacement: string;
}> = [
  {
    pattern: /reconciling\s+webhook\s+stream\.*/gi,
    replacement: 'Syncing term fee ledger',
  },
  {
    pattern: /instant\s+bank\s+webhook/gi,
    replacement: 'Auto fee ledger match',
  },
  {
    pattern: /\bbank\s+webhook(s)?\b/gi,
    replacement: 'verified fee ledger',
  },
  {
    pattern: /\bwebhook(s)?\b/gi,
    replacement: 'live ledger sync',
  },
  {
    pattern: /\breport\s+card(s)?\b/gi,
    replacement: 'exam clearance pass',
  },
  {
    pattern: /\btyping\s+results\b/gi,
    replacement: 'typing exam questions',
  },
  {
    pattern: /\bgradebook(s)?\b/gi,
    replacement: 'fee ledger',
  },
  {
    pattern: /\bdistributed\s+class\s+score\s+entry\b/gi,
    replacement: 'Snap to Exam Paper',
  },
  {
    pattern: /\bclass\s+score\s+entry\b/gi,
    replacement: 'exam paper digitization',
  },
  {
    pattern: /\bgrading\b/gi,
    replacement: 'exam clearance',
  },
  {
    pattern: /classic\s+brass\s+desk\s+bell/gi,
    replacement: 'school morning notebook',
  },
  {
    pattern: /brass\s+desk\s+bell/gi,
    replacement: 'classroom register',
  },
  {
    pattern: /3\s*hr\s+bursary\s+desk\s+queue/gi,
    replacement: 'Paper fee slips lost in school bags',
  },
  {
    pattern: /slow\s+your\s+operations\s+down\s+significantly/gi,
    replacement: 'cost you hours every morning',
  },
  {
    pattern: /artificial\s+intelligence\s+that\s+never\s+sleeps/gi,
    replacement: 'quiet daily automation',
  },
  {
    pattern: /secure,?\s*fully\s+compliant,?\s*and\s+extremely\s+reliable/gi,
    replacement: 'clear and dependable every term',
  },
  {
    pattern: /zero\s+latency\s+performance/gi,
    replacement: 'instant response',
  },
  {
    pattern: /unified\s+ecosystem\s+everywhere/gi,
    replacement: 'one connected school workspace',
  },
  {
    pattern: /\bstreamline(s|d|ing)?\b/gi,
    replacement: 'simplify',
  },
  {
    pattern: /\brevolutioniz(e|es|ed|ing)\b/gi,
    replacement: 'transform',
  },
  {
    pattern: /\belevat(e|es|ed|ing)\s+your\s+(workflow|business|operations)\b/gi,
    replacement: 'fix your daily routine',
  },
  {
    pattern: /\bnext[\s-]generation\s+synergy\b/gi,
    replacement: 'real clarity',
  },
  {
    pattern: /\bcutting[\s-]edge\s+paradigm\b/gi,
    replacement: 'practical tool',
  },
];

export function containsBannedCorporateSlop(text: string): boolean {
  if (!text) return false;
  return BANNED_CORPORATE_SLOP_PATTERNS.some(({ pattern }) => {
    pattern.lastIndex = 0;
    return pattern.test(text);
  });
}

export function scrubCorporateSlop(text: string): string {
  if (!text) return '';
  let result = text;
  for (const { pattern, replacement } of BANNED_CORPORATE_SLOP_PATTERNS) {
    pattern.lastIndex = 0;
    result = result.replace(pattern, replacement);
  }
  return result.replace(/\s+/g, ' ').trim();
}

/**
 * Extracts a stark hero number/metric from a headline or narration line for editorial beats.
 */
export function extractEditorialHeroStat(scene: DirectorScene, idx: number): string {
  if (scene.editorialTheme?.accentStat) {
    return scrubCorporateSlop(scene.editorialTheme.accentStat);
  }
  const combined = `${scene.kineticText.headline} ${scene.narrationLine}`;
  const currencyOrNumberMatch = combined.match(
    /(?:[₦$€£]\s*\d[\d,.]*\s*[kKmMbB]?|\d[\d,.]*\+?\s*(?:hours?|hrs?|mins?|minutes?|days?|students?|pupils?|slips?|sheets?|tabs?|teams?|%))/i
  );
  if (currencyOrNumberMatch?.[0]) {
    return currencyOrNumberMatch[0].trim();
  }
  const wordNumberMatch = combined.match(
    /\b(four\s+hundred|three\s+hours|six\s+spreadsheets|forty\s+minutes|two\s+am|eleven\s+pm)\b/i
  );
  if (wordNumberMatch?.[0]) {
    const lower = wordNumberMatch[0].toLowerCase();
    if (lower.includes('four hundred')) return '400+';
    if (lower.includes('three hours')) return '3 hours';
    if (lower.includes('six spreadsheets')) return '6 sheets';
    if (lower.includes('forty minutes')) return '40 mins';
    if (lower.includes('two am')) return '2:00 AM';
    if (lower.includes('eleven pm')) return '11:00 PM';
  }
  return idx === 0 ? 'Term 2' : 'One tap';
}

export function inferEditorialIcon(scene: DirectorScene, idx: number): EditorialVectorIconType {
  if (scene.editorialTheme?.iconType && scene.editorialTheme.iconType !== 'none') {
    return scene.editorialTheme.iconType;
  }
  const text = `${scene.kineticText.headline} ${scene.narrationLine}`.toLowerCase();
  if (/receipt|slip|paper|invoice|bill|circular/.test(text)) return 'receipts';
  if (/hour|minute|morning|late|night|wait|slow|time|clock|am\b|pm\b/.test(text)) return 'clock';
  if (/naira|₦|\$|ledger|balance|tuition|pay|fee|money|salary/.test(text)) return 'ledger';
  if (/clear|approv|verif|pass|done|delivered/.test(text)) return 'check';
  return idx === 0 ? 'receipts' : 'check';
}

/**
 * Derives domain-authentic OCR / structured transformation lines from the product brief
 * whenever the scene omits `uiSimulation.ocrLines`, ensuring zero hardcoded physics equations!
 */
export function buildDomainAuthenticOcrLines(brand: BrandProfile, existing?: string[]): string[] {
  const valid = (existing || [])
    .map((l) => scrubCorporateSlop(String(l || '')).trim())
    .filter((l) => l.length >= 6 && !/terminal\s+velocity|redox\s+half\s+equation|ohm\s+law/i.test(l));
  if (valid.length >= 3) {
    return valid.slice(0, 4);
  }

  const ctx = `${brand.productName} ${brand.tagline} ${brand.deepContext}`.toLowerCase();
  if (/school|exam|student|tuition|nguru|class|teacher|campus|pupil/.test(ctx)) {
    return [
      '1. JSS 2 Maths: Solve 3x + 14 = 35 for x',
      '2. Basic Science: State two functions of plant roots',
      '3. English Paper: Identify the main clause cleanly',
      '4. Civic Studies: List three duties of a citizen',
    ];
  }
  if (/deploy|git|code|api|dev|cloud|yaml|docker|ci\b/.test(ctx)) {
    return [
      '1. Edge route /api/checkout verified in 14ms',
      '2. Preview branch schema diff passed 42 checks',
      '3. Zero secret exposure across production env',
      '4. Rollback snapshot pinned to release v2.4',
    ];
  }
  if (/pay|invoice|finance|bank|treasury|accounting|payroll/.test(ctx)) {
    return [
      '1. Vendor Invoice #4092 matched to PO #118',
      '2. Withholding tax line auto-calculated live',
      '3. Multi-currency payout batch balanced to 0.00',
      '4. Audit trail signed and archived instantly',
    ];
  }

  const name = brand.productName || 'Workspace';
  return [
    `1. ${name} intake: raw notes parsed to clean fields`,
    '2. Owner, priority, and due date tagged automatically',
    '3. Duplicate records merged with full history',
    '4. Ready to publish across every team channel',
  ];
}

export function buildDomainAuthenticComparisonRows(
  brand: BrandProfile,
  existing?: UiComparisonRows
): UiComparisonRows {
  if (
    existing &&
    Array.isArray(existing.before) &&
    existing.before.length >= 2 &&
    Array.isArray(existing.after) &&
    existing.after.length >= 2
  ) {
    return {
      before: existing.before.slice(0, 3).map((s) => scrubCorporateSlop(s)),
      after: existing.after.slice(0, 3).map((s) => scrubCorporateSlop(s)),
    };
  }

  const ctx = `${brand.productName} ${brand.tagline} ${brand.deepContext}`.toLowerCase();
  if (/school|exam|student|tuition|nguru|bursary|pupil/.test(ctx)) {
    return {
      before: [
        'Folded paper fee slips in bags',
        'Awkward WhatsApp fee chasing',
        'Manual exam hall clearance lists',
      ],
      after: [
        'Auto Naira WhatsApp reminders',
        'One tap ledger exam clearance',
        'Calm parents and paid staff',
      ],
    };
  }
  if (/deploy|git|code|api|dev|cloud/.test(ctx)) {
    return {
      before: ['40 min brittle CI wait', 'Scattered Slack approvals', 'Manual rollback panic'],
      after: ['Instant preview URL', 'Automated policy check', 'One click safe release'],
    };
  }
  return {
    before: ['Scattered manual sheets', 'Hours lost chasing status', 'Late customer updates'],
    after: ['Live synced workspace', 'One tap team approval', 'Instant verified delivery'],
  };
}

export function buildDefaultBrollQuery(scene: DirectorScene, brand: BrandProfile, idx: number): string {
  if (scene.brollQuery && scene.brollQuery.trim().length >= 3) {
    return scrubCorporateSlop(scene.brollQuery.trim());
  }
  const ctx = `${brand.productName} ${brand.deepContext} ${scene.narrationLine} ${scene.kineticText.headline}`.toLowerCase();
  if (/school|student|exam|campus|teacher|nguru|pupil|parent/.test(ctx)) {
    if (/exam|typing|night|handwritten|snap|question/.test(ctx)) {
      return idx <= 1
        ? 'Nigerian school teacher writing exam questions at wooden desk night lamp'
        : 'smiling African teacher holding smartphone scanning notebook page bright classroom';
    }
    if (/parent|whatsapp|care|absent|morning|gate/.test(ctx)) {
      return idx <= 1
        ? 'African mother holding school uniform child waving at bright Nigerian school gate'
        : 'relieved Nigerian parent smiling reading WhatsApp message on smartphone';
    }
    return idx <= 1
      ? 'Nigerian primary school pupil stuffing crumpled paper circular into school backpack'
      : 'confident African female school proprietor smiling checking smartphone sunlit office';
  }
  if (/code|dev|engineer|deploy|terminal/.test(ctx)) {
    return idx <= 1
      ? 'software developer late night laptop screen focus'
      : 'modern engineering team collaborating bright office';
  }
  return idx <= 1
    ? 'busy founder office desk paperwork stress'
    : 'confident founder modern bright workspace smartphone';
}

export function buildDefaultBrollPrompt(
  scene: DirectorScene,
  brand: BrandProfile,
  mode: VisualDirectionMode,
  idx: number
): string {
  if (scene.brollPrompt && scene.brollPrompt.trim().length >= 16) {
    return scrubCorporateSlop(scene.brollPrompt.trim());
  }
  const query = buildDefaultBrollQuery(scene, brand, idx);
  if (mode === 'luxury_editorial') {
    return `Authentic 35mm documentary commercial footage of ${query}, warm natural daylight, subtle handheld camera motion, shallow depth of field, realistic textures and genuine human expression, zero text overlays, zero logos.`;
  }
  return `Crisp modern commercial video footage of ${query}, bright natural daylight, smooth handheld push-in, relatable human energy, authentic setting, zero text overlays, zero watermarks.`;
}

export function buildDefaultMetaphorPrompt(
  scene: DirectorScene,
  brand: BrandProfile,
  sceneIndex = 0
): string {
  if (scene.metaphorPrompt && scene.metaphorPrompt.trim().length >= 14) {
    return scrubCorporateSlop(scene.metaphorPrompt.trim());
  }
  const text = `${scene.kineticText.headline} ${scene.narrationLine} ${brand.deepContext}`.toLowerCase();
  const isSchool = /school|exam|student|tuition|nguru|class|teacher|pupil|parent/.test(text);

  if (isSchool) {
    const schoolEditorialPool = [
      'Close-up 35mm editorial photograph of a folded paper school fee circular tucked inside a blue primary school canvas backpack beside wooden pencils on a classroom desk, warm morning sunlight, shallow depth of field, no text',
      'Warm 35mm editorial photograph of a Nigerian female school proprietor sitting calmly at a tidy wooden desk with a steaming cup of tea and her smartphone resting beside a clean register, bright architectural window light, no text',
      'Documentary 35mm editorial photograph of neat handwritten exam questions in blue biro inside an open exercise book beside a sleek black smartphone ready to snap a photo, crisp daylight on a classroom desk, no text',
      'Authentic 35mm editorial photograph of happy Nigerian nursery and primary school pupils in neat uniforms walking through a bright sunlit school corridor with clean noticeboards, warm documentary color grade, no text',
      'Intimate 35mm editorial photograph of a smiling Nigerian parent holding a smartphone in a sunlit home kitchen next to a packed school lunchbox, warm natural light, calm expression, no text',
    ];
    if (/exam|handwritten|snap|question|teacher/.test(text)) {
      return schoolEditorialPool[(2 + sceneIndex) % schoolEditorialPool.length];
    }
    if (/parent|care|absent|morning|lunch/.test(text)) {
      return schoolEditorialPool[(4 + sceneIndex) % schoolEditorialPool.length];
    }
    if (/slip|paper|bag|circular|fee/.test(text)) {
      return schoolEditorialPool[(0 + sceneIndex) % schoolEditorialPool.length];
    }
    return schoolEditorialPool[Math.abs(sceneIndex) % schoolEditorialPool.length];
  }

  const generalPool = [
    'Editorial 35mm photograph of a sunlit modern workspace desk with a neat linen notebook and black smartphone, calm architectural light, no text',
    'Documentary close-up 35mm photograph of a founder resting hands comfortably beside a warm coffee cup and clean tablet in morning window light, no text',
    'Editorial 35mm photograph of a crisp organized wooden table with a warm brass lamp and minimalist black phone face up, shallow depth of field, no text',
  ];
  return generalPool[Math.abs(sceneIndex) % generalPool.length];
}

const LUXURY_ACT1_CANVASES = ['#1E1B4B', '#0B132B', '#1C1917'];
const KINETIC_CURSOR_TAGS = ['Delivered', 'Cleared', 'Verified'];

/**
 * Enforces the 2026 3-Layer Hybrid Short-Form Rhythm across all Visual Direction modes:
 * 1. Scene 1 (0-3.5s Hook) & Scene 4 / penultimate beat (Visual Relief) use `full_bleed_broll` (`OMNI LIVE VIDEO`).
 * 2. Middle scenes use unique full-bleed Nano Banana 3 photography (`EDITORIAL MOTION`) or product proof
 *    (`REAL PHONE UI`: real uploaded screenshot in frameless bezel OR full-bleed photo + crisp frosted notification card).
 * 3. Final scene (2.5s-3.5s) renders a clean institutional close (`airy_light_brand_close`) with logo + `nguru.org`.
 * 4. Separates `displayText` (clean screen typography, always `"Nguru OS"` & `"nguru.org"`) from `spokenText` (`"Ngoo-roo"`).
 */
export function applyVisualDirectionToScenes(
  rawScenes: DirectorScene[],
  mode: VisualDirectionMode,
  brand: BrandProfile,
  bpm = 124
): DirectorScene[] {
  const timed = recalculateSceneStartBeats(rawScenes, bpm);
  const total = timed.length;
  const publicDomain = cleanPublicDomain(brand.publicDomain || brand.url, 'example.com');
  const speechOpts = {
    productName: brand.productName,
    spokenPronunciation: brand.spokenPronunciation,
  };
  const secondOmniIdx = Math.max(1, total - 2);

  return timed.map((scene, idx) => {
    const isFirst = idx === 0;
    const isLast = idx === total - 1;
    const cleanHeadline = buildCleanDisplayText(
      scrubCorporateSlop(scene.kineticText.headline),
      publicDomain,
      speechOpts
    );
    const cleanDisplayText = buildCleanDisplayText(
      scrubCorporateSlop(scene.displayText || cleanHeadline),
      publicDomain,
      speechOpts
    );
    const cleanNarration = buildCleanDisplayText(
      scrubCorporateSlop(scene.narrationLine),
      publicDomain,
      speechOpts
    );
    const spokenText = buildSpokenTtsScript(
      scrubCorporateSlop(scene.spokenText || cleanNarration),
      publicDomain,
      speechOpts
    );
    const ocrLines = buildDomainAuthenticOcrLines(brand, scene.uiSimulation.ocrLines);
    const comparisonRows = buildDomainAuthenticComparisonRows(
      brand,
      scene.uiSimulation.comparisonRows
    );

    let visualTag: HybridVisualTag;
    let visualWorld: SceneVisualWorld;
    let surfaceTheme: 'dark' | 'light' = mode === 'dark_tech_launch' ? 'dark' : 'light';
    let canvasHex = mode === 'dark_tech_launch' ? brand.backgroundHex || '#070D18' : '#0B111E';

    if (isFirst) {
      // HARD 2026 RULE: Scene 1 (0-3s) ALWAYS opens with real human motion (OMNI LIVE VIDEO)!
      visualTag = 'OMNI LIVE VIDEO';
      visualWorld = 'full_bleed_broll';
      canvasHex = '#0B111E';
      surfaceTheme = 'light';
    } else if (isLast) {
      visualTag = 'EDITORIAL MOTION';
      visualWorld = 'airy_light_brand_close';
      canvasHex = mode === 'kinetic_collage' ? '#FFFFFF' : '#FAF8F5';
      surfaceTheme = 'light';
    } else if (
      idx === secondOmniIdx ||
      scene.visualTag === 'OMNI LIVE VIDEO' ||
      scene.visualWorld === 'full_bleed_broll'
    ) {
      visualTag = 'OMNI LIVE VIDEO';
      visualWorld = 'full_bleed_broll';
      canvasHex = '#0B111E';
      surfaceTheme = 'light';
    } else if (
      scene.visualTag === 'EDITORIAL MOTION' ||
      scene.visualWorld === 'white_collage_metaphor' ||
      scene.visualWorld === 'editorial_color_typography'
    ) {
      visualTag = 'EDITORIAL MOTION';
      visualWorld =
        mode === 'kinetic_collage' ? 'white_collage_metaphor' : 'editorial_color_typography';
      canvasHex =
        mode === 'kinetic_collage'
          ? '#FFFFFF'
          : LUXURY_ACT1_CANVASES[idx % LUXURY_ACT1_CANVASES.length];
      surfaceTheme = 'light';
    } else if (
      scene.visualTag === 'REAL PHONE UI' ||
      scene.uiSimulation.type === 'floating_3d_screenshot' ||
      scene.uiSimulation.type === 'whatsapp_alert_pop' ||
      scene.uiSimulation.type === 'ocr_handwriting_scan' ||
      scene.uiSimulation.type === 'approval_tap_flow' ||
      scene.uiSimulation.type === 'live_ledger_counter' ||
      scene.uiSimulation.type === 'status_badge_flip' ||
      idx % 2 === 1
    ) {
      visualTag = 'REAL PHONE UI';
      visualWorld = mode === 'dark_tech_launch' ? 'dark_3d_glass' : 'light_mode_ui';
      canvasHex = mode === 'dark_tech_launch' ? brand.backgroundHex || '#070D18' : '#F1F5F9';
      surfaceTheme = mode === 'dark_tech_launch' ? 'dark' : 'light';
    } else {
      visualTag = 'EDITORIAL MOTION';
      visualWorld =
        mode === 'kinetic_collage' ? 'white_collage_metaphor' : 'editorial_color_typography';
      canvasHex =
        mode === 'kinetic_collage'
          ? '#FFFFFF'
          : LUXURY_ACT1_CANVASES[idx % LUXURY_ACT1_CANVASES.length];
      surfaceTheme = 'light';
    }

    // Ensure REAL PHONE UI beats always have a lively vertical phone UI simulation
    const nextUiType =
      visualTag === 'REAL PHONE UI' && scene.uiSimulation.type === 'none'
        ? brand.screenshots.length > 0
          ? 'floating_3d_screenshot'
          : idx <= 2
            ? 'whatsapp_alert_pop'
            : 'approval_tap_flow'
        : scene.uiSimulation.type;

    const accentStat = extractEditorialHeroStat(scene, idx);
    const iconType = inferEditorialIcon(scene, idx);
    const cursorTag =
      scene.editorialTheme?.cursorTag ||
      KINETIC_CURSOR_TAGS[idx % KINETIC_CURSOR_TAGS.length];

    const sanitizedMg = scene.motionGraphic
      ? {
          ...scene.motionGraphic,
          kind:
            scene.motionGraphic.kind === 'system_flowchart' ||
            scene.motionGraphic.kind === 'notification_card'
              ? scene.motionGraphic.kind
              : ('kinetic_highlight' as const),
          highlightBadge: /^(OMNI\s+LIVE\s+VIDEO|EDITORIAL\s+MOTION|REAL\s+PHONE\s+UI|LIVE\s+BEAT|STUDIO\s+MOTION)$/i.test(
            String(scene.motionGraphic.highlightBadge || '').trim()
          )
            ? ''
            : scene.motionGraphic.highlightBadge,
        }
      : undefined;

    return {
      ...scene,
      visualTag,
      visualWorld,
      clipSlotIndex: visualTag === 'OMNI LIVE VIDEO' ? 0 : undefined,
      motionGraphic: sanitizedMg,
      editorialTheme: {
        canvasHex:
          scene.editorialTheme?.canvasHex && scene.visualWorld === visualWorld
            ? scene.editorialTheme.canvasHex
            : canvasHex,
        accentStat,
        iconType,
        cursorTag: undefined,
      },
      cursorPath: {
        ...scene.cursorPath,
        enabled: false,
      },
      brollQuery: buildDefaultBrollQuery(scene, brand, idx),
      brollPrompt: buildDefaultBrollPrompt(scene, brand, mode, idx),
      metaphorPrompt: buildDefaultMetaphorPrompt(scene, brand, idx),
      kineticText: {
        ...scene.kineticText,
        headline: cleanHeadline,
        sublabel: isLast
          ? scene.kineticText.sublabel || publicDomain
          : buildCleanDisplayText(scrubCorporateSlop(scene.kineticText.sublabel || ''), publicDomain, speechOpts),
      },
      displayText: cleanDisplayText,
      narrationLine: cleanNarration,
      spokenText,
      uiSimulation: {
        ...scene.uiSimulation,
        type: nextUiType,
        surfaceTheme,
        ocrLines,
        comparisonRows,
      },
    };
  });
}

/**
 * Computes the exact timestamp (in seconds) where Cold Open / Act 1 restraint drops
 * into the full-bandwidth Lyria 3.5 studio groove (clamped cleanly into the 2.6s - 9.0s window).
 */
export function computeMusicalDropTimestampSec(
  scenes: DirectorScene[],
  bpm: number
): number {
  if (!scenes.length) return 3.2;
  const normalized = recalculateSceneStartBeats(scenes, bpm);
  const revealIdx = normalized.findIndex(
    (s, idx) =>
      idx >= 1 &&
      s.sceneType !== 'cold_open_tension' &&
      s.visualTag === 'REAL PHONE UI'
  );
  const targetIdx =
    revealIdx !== -1
      ? revealIdx
      : Math.min(normalized.length - 1, normalized.length >= 4 ? 2 : 1);
  const targetScene = normalized[targetIdx];
  const rawSec = targetScene.startTimeSec ?? beatsToSeconds(targetScene.startBeat, bpm);
  return Number(Math.max(2.6, Math.min(9.0, rawSec)).toFixed(3));
}

