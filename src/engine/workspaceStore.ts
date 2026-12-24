import {
  DURATION_PRESETS,
  type BrandProfile,
  type CompanyWorkspace,
  type ContentMode,
  type DirectorScene,
  type MediaCostEstimate,
  type MotionGraphicSpec,
  type NarrativeScope,
  type TargetDurationSec,
  type UploadedScreenshot,
  type ViralHookFramework,
  type VisualDirectionMode,
} from '../types/trailer';
import { buildCleanDisplayText, buildSpokenTtsScript, cleanPublicDomain } from './brandUtils';

export const DEFAULT_VISUAL_CASTING =
  'Authentic modern business operators and customers in realistic sunlit offices and everyday workspaces matching the target local market, natural candid documentary framing, warm daylight, 35mm cinema lens, zero generic stock poses, zero on-screen text.';

export function resolveVisualCasting(ws: Partial<CompanyWorkspace> | undefined): string {
  const explicit = String(ws?.visualCastingAndSetting || '').trim();
  if (explicit) return explicit;
  const audience = String(ws?.audienceProfile || '').trim();
  if (audience) {
    return `Authentic documentary live-action featuring ${audience} in realistic everyday local workspaces with warm natural daylight, 35mm lens, zero generic stock actors, zero on-screen text.`;
  }
  return DEFAULT_VISUAL_CASTING;
}

export function buildWorkspaceDeepContext(ws: CompanyWorkspace): string {
  const featuresText = ws.connectedFeaturesList
    .map((f, idx) => `(${idx + 1}) ${f.title}: ${f.summary}`)
    .join('; ');
  const painsText = ws.corePainPoints.join('; ');
  const benefitsText = ws.realBenefits.join('; ');
  const forbiddenText =
    ws.forbiddenClaims.length > 0
      ? ` NEVER claim or mention: ${ws.forbiddenClaims.join(', ')}.`
      : '';
  const casting = resolveVisualCasting(ws);
  return `${ws.productName} by ${ws.companyName} (${cleanPublicDomain(ws.domain || ws.url)}) for ${ws.audienceProfile}. Visual casting & setting: ${casting}. Core pains: ${painsText}. Connected workflows: ${featuresText}. Real outcomes: ${benefitsText}.${forbiddenText}`.trim();
}

export function workspaceToBrandProfile(ws: CompanyWorkspace): BrandProfile {
  const domain = cleanPublicDomain(ws.domain || ws.url, 'example.com');
  return {
    url: ws.url || `https://${domain}`,
    publicDomain: domain,
    companyName: ws.companyName,
    productName: ws.productName,
    spokenPronunciation: ws.spokenPronunciation,
    tagline: ws.tagline,
    primaryHex: ws.primaryHex || '#10B981',
    secondaryHex: ws.secondaryHex || '#0B3061',
    accentHex: ws.accentHex || '#38BDF8',
    backgroundHex: ws.backgroundHex || '#0A1128',
    fontVibe: ws.fontVibe || 'geometric_sans',
    logoUrl: ws.logoUrl || '',
    cleanedLogoDataUrl: ws.cleanedLogoDataUrl,
    logoHasDarkContent: ws.logoHasDarkContent,
    visualCastingAndSetting: resolveVisualCasting(ws),
    deepContext: buildWorkspaceDeepContext(ws),
    screenshots: Array.isArray(ws.taggedUIScreenshots) ? ws.taggedUIScreenshots : [],
  };
}

export function brandProfileToWorkspacePatch(brand: BrandProfile): Partial<CompanyWorkspace> {
  const domain = cleanPublicDomain(brand.publicDomain || brand.url, 'example.com');
  return {
    productName: brand.productName,
    ...(brand.companyName ? { companyName: brand.companyName } : {}),
    ...(brand.spokenPronunciation !== undefined
      ? { spokenPronunciation: brand.spokenPronunciation }
      : {}),
    ...(brand.visualCastingAndSetting !== undefined
      ? { visualCastingAndSetting: brand.visualCastingAndSetting }
      : {}),
    domain,
    url: brand.url || `https://${domain}`,
    tagline: brand.tagline,
    primaryHex: brand.primaryHex,
    secondaryHex: brand.secondaryHex || '#0B3061',
    accentHex: brand.accentHex,
    backgroundHex: brand.backgroundHex,
    fontVibe: brand.fontVibe,
    logoUrl: brand.logoUrl,
    cleanedLogoDataUrl: brand.cleanedLogoDataUrl,
    logoHasDarkContent: brand.logoHasDarkContent,
    taggedUIScreenshots: brand.screenshots,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Strictly matches an uploaded UI screenshot to the exact feature currently being narrated.
 * Returns null if NO uploaded screenshot matches the active featureTag or narration keywords,
 * preventing unrelated screenshots from ever appearing over the wrong feature.
 */
export function matchScreenshotByFeatureTag(
  screenshots: UploadedScreenshot[],
  featureTag?: string,
  sceneText?: string
): { screenshot: UploadedScreenshot; index: number } | null {
  if (!Array.isArray(screenshots) || screenshots.length === 0) return null;

  const normTag = String(featureTag || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_');

  if (normTag) {
    const exactIdx = screenshots.findIndex((s) => {
      const sTag = String(s.featureTag || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_');
      return sTag && (sTag === normTag || sTag.includes(normTag) || normTag.includes(sTag));
    });
    if (exactIdx >= 0) {
      return { screenshot: screenshots[exactIdx], index: exactIdx };
    }
  }

  const combinedScene = `${featureTag || ''} ${sceneText || ''}`
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ');
  const sceneWords = new Set(combinedScene.split(/\s+/).filter((w) => w.length >= 4));

  let bestIdx = -1;
  let bestScore = 0;
  for (let i = 0; i < screenshots.length; i++) {
    const s = screenshots[i];
    const candidateTokens = `${s.featureTag || ''} ${s.name || ''}`
      .toLowerCase()
      .replace(/[^a-z0-9\s]+/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 4 && !['screenshot', 'image', 'screen', 'photo', 'capture'].includes(w));
    if (candidateTokens.length === 0) continue;
    let score = 0;
    for (const tok of candidateTokens) {
      if (sceneWords.has(tok)) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  if (bestIdx >= 0 && bestScore > 0) {
    return { screenshot: screenshots[bestIdx], index: bestIdx };
  }

  if (!normTag) {
    const generalIdx = screenshots.findIndex(
      (s) => !s.featureTag || s.featureTag === 'general' || s.featureTag === 'overview'
    );
    if (generalIdx >= 0) {
      return { screenshot: screenshots[generalIdx], index: generalIdx };
    }
  }

  return null;
}

export function exportWorkspaceJson(ws: CompanyWorkspace): string {
  return JSON.stringify(
    {
      schemaVersion: 2,
      exportedAt: new Date().toISOString(),
      workspace: ws,
    },
    null,
    2
  );
}

export function parseImportedWorkspaceJson(rawJson: string): CompanyWorkspace {
  const parsed = JSON.parse(rawJson) as { workspace?: Partial<CompanyWorkspace> } & Partial<CompanyWorkspace>;
  const src = parsed.workspace && typeof parsed.workspace === 'object' ? parsed.workspace : parsed;
  const companyName = String(src.companyName || '').trim();
  const productName = String(src.productName || '').trim();
  if (!productName && !companyName) {
    throw new Error('Workspace JSON must contain at least a companyName or productName.');
  }
  const domain = cleanPublicDomain(src.domain || src.url, 'example.com');
  const id =
    String(src.id || '')
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '') || `ws-${Date.now()}`;
  const audienceProfile = String(src.audienceProfile || 'Modern operators and business owners');

  return {
    id,
    companyName: companyName || productName,
    productName: productName || companyName,
    spokenPronunciation: String(src.spokenPronunciation || '').trim(),
    domain,
    url: String(src.url || `https://${domain}`),
    tagline: String(src.tagline || '').trim() || 'Modern connected operations.',
    primaryHex: String(src.primaryHex || '#10B981'),
    secondaryHex: String(src.secondaryHex || '#0B3061'),
    accentHex: String(src.accentHex || '#38BDF8'),
    backgroundHex: String(src.backgroundHex || '#0A1128'),
    fontVibe:
      src.fontVibe === 'editorial_serif' || src.fontVibe === 'technical_mono'
        ? src.fontVibe
        : 'geometric_sans',
    audienceProfile,
    visualCastingAndSetting:
      String(src.visualCastingAndSetting || '').trim() ||
      resolveVisualCasting({ audienceProfile }),
    corePainPoints: Array.isArray(src.corePainPoints)
      ? src.corePainPoints.map((x) => String(x).trim()).filter(Boolean)
      : [],
    connectedFeaturesList: Array.isArray(src.connectedFeaturesList)
      ? src.connectedFeaturesList
          .map((f, idx) => ({
            id: String(f?.id || `feat-${idx + 1}`),
            tag: String(f?.tag || `feature_${idx + 1}`),
            title: String(f?.title || `Pillar ${idx + 1}`),
            summary: String(f?.summary || ''),
          }))
          .filter((f) => f.title)
      : [],
    realBenefits: Array.isArray(src.realBenefits)
      ? src.realBenefits.map((x) => String(x).trim()).filter(Boolean)
      : [],
    forbiddenClaims: Array.isArray(src.forbiddenClaims)
      ? src.forbiddenClaims.map((x) => String(x).trim()).filter(Boolean)
      : [],
    logoUrl: String(src.logoUrl || ''),
    cleanedLogoDataUrl: typeof src.cleanedLogoDataUrl === 'string' ? src.cleanedLogoDataUrl : undefined,
    logoHasDarkContent: Boolean(src.logoHasDarkContent),
    taggedUIScreenshots: Array.isArray(src.taggedUIScreenshots)
      ? src.taggedUIScreenshots.filter((s) => s && typeof s.dataUrl === 'string')
      : [],
    defaultCTAs: {
      organicCommentCta:
        String(src.defaultCTAs?.organicCommentCta || '').trim() ||
        'Comment "SYSTEM" below for our 1-page checklist.',
      commentKeyword: String(src.defaultCTAs?.commentKeyword || 'SYSTEM').trim() || 'SYSTEM',
      directProductCta:
        String(src.defaultCTAs?.directProductCta || '').trim() || `Explore ${domain}`,
    },
    updatedAt: new Date().toISOString(),
  };
}

export function resolveDurationPreset(durationSec: TargetDurationSec) {
  return DURATION_PRESETS.find((d) => d.value === durationSec) || DURATION_PRESETS[0];
}

/**
 * Transparent upfront media spend estimate shown in Step 2 (Storyboard) before producing.
 * Uses cost-optimized 1-clip multi-shot Omni video (~70% cheaper than 3-4 separate clips).
 */
export function estimateMediaCost(opts: {
  targetDurationSec: TargetDurationSec;
  useOmniVideo: boolean;
  useStudioMusic: boolean;
}): MediaCostEstimate {
  const preset = resolveDurationPreset(opts.targetDurationSec);
  const omniClipCount = opts.useOmniVideo ? preset.omniClips : 0;
  const omniClipDurationSec = opts.useOmniVideo ? preset.omniClipDurationSec : 0;
  const stillCount = opts.useOmniVideo ? preset.stillCount : Math.min(6, preset.stillCount + 2);
  const includeMusic = Boolean(opts.useStudioMusic);

  const omniCost = omniClipCount > 0 ? (omniClipDurationSec >= 12 ? 0.66 : 0.55) : 0;
  const stillsCost = Number((stillCount * 0.04).toFixed(2));
  const audioCost = includeMusic ? 0.08 : 0.03;
  const estimatedUsd = Number((omniCost + stillsCost + audioCost).toFixed(2));

  const parts: string[] = [];
  if (omniClipCount > 0) {
    parts.push(`1 Multi-Shot Omni Clip (${omniClipDurationSec}s)`);
  }
  parts.push(`${stillCount} Stills`);
  if (includeMusic) {
    parts.push('Music');
  }

  return {
    totalUsd: estimatedUsd,
    omniClipCount: (omniClipCount > 0 ? 1 : 0) as 0 | 1,
    omniDurationSec: (omniClipCount > 0 ? omniClipDurationSec : 0) as 0 | 10 | 12,
    stillCount,
    hasMusic: includeMusic,
    summaryLabel: `Est. Media Cost: ~$${estimatedUsd.toFixed(2)} · ${parts.join(' + ')}`,
  };
}

/**
 * Translates abstract business terms into literal, mistake-proof camera actions
 * so Omni and Nano Banana never render literal errors (e.g., radio consoles for "broadcasts").
 */
export function buildLiteralSafeSceneAction(
  topic: string,
  role: 'tension' | 'struggle' | 'workflow' | 'resolution',
  ws: CompanyWorkspace
): string {
  const lower = `${topic} ${ws.audienceProfile}`.toLowerCase();

  if (/\bbroadcast|circular|notice|parent|whatsapp|sms|message\b/.test(lower)) {
    if (role === 'tension' || role === 'struggle') {
      return 'a stressed administrator sorting crumpled paper circulars and sticky notes on a cluttered wooden desk while a parent checks an empty phone screen, zero radio or studio equipment';
    }
    return 'a relieved administrator sending a clean parent update on a modern smartphone in a sunlit office while a parent smiles reading the WhatsApp and SMS confirmation on their phone, strictly everyday office and smartphone scene, never a radio station or mixing desk';
  }

  if (/\bfee|payment|bursar|ledger|reconcil|bank|transfer|receipt|debt|cash\b/.test(lower)) {
    if (role === 'tension' || role === 'struggle') {
      return 'a tired bursar squinting at thick open paper ledger books and crumpled bank tellers under warm afternoon light, visibly overwhelmed by manual fee reconciliation';
    }
    return 'a calm, smiling proprietor and bursar reviewing clean verified payment confirmations on a modern laptop and tablet in a sunlit modern office, serene confident posture';
  }

  if (/\bexam|question|assessment|teacher|worksheet|test|lesson|quiz\b/.test(lower)) {
    if (role === 'tension' || role === 'struggle') {
      return 'an exhausted teacher writing exam questions by hand at a desk stacked with textbooks and loose sheets under warm evening lamp light';
    }
    return 'an energized teacher walking calmly through a bright sunlit classroom with neatly seated students in smart uniforms while reviewing a structured teaching checklist on a tablet';
  }

  if (/\bgate|attendance|morning|roll|pupil|student|entry\b/.test(lower)) {
    if (role === 'tension' || role === 'struggle') {
      return 'an anxious morning scene near a sunlit school entrance as staff flip urgently through a dog-eared paper register while pupils wait in line';
    }
    return 'a smooth sunlit morning welcome as uniformed students walk cheerfully into school grounds while a smiling staff member verifies check-in calmly on a tablet';
  }

  if (role === 'tension') {
    return 'a candid close-up of a busy leader pausing over a cluttered desk full of notebooks, paper slips, and ringing phones in warm morning daylight';
  }
  if (role === 'struggle') {
    return 'a realistic mid-shot of team members comparing mismatched paper folders and hand-written checklists under deadline pressure in an everyday office';
  }
  if (role === 'workflow') {
    return 'an authentic over-the-shoulder documentary shot of a smiling operator checking a clean modern smartphone and laptop workspace in warm natural light';
  }
  return 'a warm, confident hero shot of a relieved leader smiling calmly by a sunlit office window holding a smartphone, calm modern workspace in soft focus behind';
}

/**
 * Builds ONE single 10s (or 12s) 3-shot multi-cut Omni 1.2 Flash prompt so we cut Omni spend by ~70%
 * while preserving true cinematic multi-shot live-action B-roll across Hook, Mid-Turn, and Payoff.
 */
export function buildSingleMultiShotOmniPrompt(
  ws: CompanyWorkspace,
  scenes: DirectorScene[],
  durationSec: 10 | 12 = 10
): string {
  const casting = resolveVisualCasting(ws);
  const hookScene = scenes[0];
  const midScene = scenes[Math.floor(scenes.length * 0.42)] || scenes[1] || scenes[0];
  const payoffScene = scenes[Math.max(0, scenes.length - 2)] || scenes[scenes.length - 1];

  const shot1Action = buildLiteralSafeSceneAction(
    `${hookScene?.displayText || ''} ${hookScene?.narrationLine || ''} ${ws.corePainPoints[0] || ''}`,
    'tension',
    ws
  );
  const shot2Action = buildLiteralSafeSceneAction(
    `${midScene?.displayText || ''} ${midScene?.narrationLine || ''} ${ws.corePainPoints[1] || ws.corePainPoints[0] || ''}`,
    'struggle',
    ws
  );
  const shot3Action = buildLiteralSafeSceneAction(
    `${payoffScene?.displayText || ''} ${payoffScene?.narrationLine || ''} ${ws.realBenefits[0] || ''}`,
    'resolution',
    ws
  );

  const t1 = durationSec >= 12 ? '0.0s-4.0s' : '0.0s-3.5s';
  const t2 = durationSec >= 12 ? '4.0s-8.0s' : '3.5s-7.0s';
  const t3 = durationSec >= 12 ? '8.0s-12.0s' : '7.0s-10.0s';

  return [
    `Vertical 9:16 35mm documentary film reel edited as 3 distinct clean-cut camera shots totaling ${durationSec} seconds.`,
    `MANDATORY CASTING & SETTING FOR ALL 3 SHOTS: ${casting}`,
    `SHOT 1 (${t1} — Hook Tension): ${shot1Action}, gentle handheld 35mm push-in, shallow depth of field.`,
    `SHOT 2 (${t2} — Real Everyday Struggle): hard cut to ${shot2Action}, natural observational camera drift, warm candid daylight.`,
    `SHOT 3 (${t3} — Calm Resolution & Relief): hard cut to ${shot3Action}, bright golden natural light, composed steady cinematic close-up.`,
    `STRICT RULES: Authentic local actors and real spaces throughout, zero on-screen text, zero captions, zero watermarks, zero radio studios or mixing consoles, natural skin tones and crisp cinema color grading.`,
  ].join(' ');
}

export interface MicroCutBuildOptions {
  targetDurationSec: TargetDurationSec;
  contentMode: ContentMode;
  narrativeScope: NarrativeScope;
  hookFramework: ViralHookFramework;
  visualDirection: VisualDirectionMode;
  organicCommentKeyword?: string;
}

interface StoryBeatSeed {
  headline: string;
  narration: string;
  visualTag: DirectorScene['visualTag'];
  visualWorld: DirectorScene['visualWorld'];
  sceneType: DirectorScene['sceneType'];
  shotWindow?: 0 | 1 | 2;
  featureTag?: string;
  isSoftBrandMention?: boolean;
  motionGraphicKind?: 'kinetic_highlight' | 'system_flowchart' | 'notification_card';
  badge?: string;
  sublabel?: string;
  actionRole: 'tension' | 'struggle' | 'workflow' | 'resolution';
}

function cleanSnippet(text: string, fallback: string): string {
  const cleaned = String(text || '').replace(/\s+/g, ' ').trim();
  return cleaned || fallback;
}

function buildOrganicStoryArcPool(
  ws: CompanyWorkspace,
  pains: string[],
  features: CompanyWorkspace['connectedFeaturesList'],
  benefits: string[],
  domain: string,
  commentKeyword: string,
  hookSeed: { head: string; line: string }
): StoryBeatSeed[] {
  const p0 = cleanSnippet(pains[0], 'Manual fee tracking creates late-term cash-flow panic');
  const p1 = cleanSnippet(pains[1] || pains[0], 'Paper circulars get lost before parents ever read them');
  const p2 = cleanSnippet(pains[2] || pains[0], 'Staff lose late-night hours rewriting routine operational work');
  const p3 = cleanSnippet(pains[3] || pains[1] || pains[0], 'Disconnected records leave leadership guessing every week');
  const f0 = features[0] || { id: 'f0', tag: 'core_workflow', title: 'Automated Core Workflow', summary: 'Keeps every record verified and live.' };
  const f1 = features[1] || f0;
  const f2 = features[2] || f1;
  const f3 = features[3] || f2;
  const b0 = cleanSnippet(benefits[0], 'Predictable calm every week');
  const b1 = cleanSnippet(benefits[1] || benefits[0], 'Faster parent and team alignment');
  const b2 = cleanSnippet(benefits[2] || benefits[0], 'Hours saved every single term');
  const b3 = cleanSnippet(benefits[3] || benefits[1] || benefits[0], 'Zero avoidable morning surprises');

  // 44 unique, non-repeating cinematic beats (indices 1..44) between Hook (0) and CTA (last)
  // Structured as a movie-like 3-act curiosity journey:
  // Act 1: Cold Open + Curiosity Loop + Hidden Friction
  // Act 2: Escalation + The Turning Point + Concrete Practical Framework
  // Act 3: Real-World Proof + Soft System Reveal + Payoff
  return [
    // Act 1 — Intrigue & Unspoken Reality
    {
      headline: 'Wait until you see exam week',
      narration: 'Stay with me for thirty seconds — because the quiet leak starts in week one, yet only explodes in exam week.',
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'editorial_color_typography',
      sceneType: 'kinetic_statement',
      badge: 'THE OPEN LOOP',
      actionRole: 'tension',
    },
    {
      headline: 'Monday morning looks calm at first',
      narration: `On paper everything looks organized, until ${p0.toLowerCase()}.`,
      visualTag: 'OMNI LIVE VIDEO',
      visualWorld: 'full_bleed_broll',
      sceneType: 'kinetic_statement',
      shotWindow: 0,
      actionRole: 'tension',
    },
    {
      headline: 'The silent leak hides in handoffs',
      narration: 'Most leaders assume they have a discipline problem. Almost always, it is an invisible handoff gap.',
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'dark_3d_glass',
      sceneType: 'kinetic_statement',
      badge: 'ACT I · THE LEAK',
      actionRole: 'tension',
    },
    {
      headline: 'Paper slips vanish inside school bags',
      narration: `Think about how often ${p1.toLowerCase()}, leaving everyone reacting too late.`,
      visualTag: 'OMNI LIVE VIDEO',
      visualWorld: 'full_bleed_broll',
      sceneType: 'kinetic_statement',
      shotWindow: 1,
      actionRole: 'struggle',
    },
    {
      headline: 'Three hours gone before noon',
      narration: 'One missing confirmation turns into ten phone calls, awkward conversations, and a stalled morning.',
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'editorial_color_typography',
      sceneType: 'kinetic_statement',
      actionRole: 'struggle',
    },
    {
      headline: 'And then the night shift begins',
      narration: `By evening, ${p2.toLowerCase()} — quietly draining your sharpest people.`,
      visualTag: 'OMNI LIVE VIDEO',
      visualWorld: 'full_bleed_broll',
      sceneType: 'kinetic_statement',
      shotWindow: 1,
      actionRole: 'struggle',
    },
    {
      headline: 'Here is what nobody tells founders',
      narration: 'Working twice as hard inside a scattered process only multiplies the noise. Watch what happens when you flip the sequence.',
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'dark_3d_glass',
      sceneType: 'kinetic_statement',
      badge: 'THE TURN',
      actionRole: 'struggle',
    },
    // Act 2 — The Turning Point & Practical Playbook
    {
      headline: 'Rule one: one live ledger only',
      narration: 'First, kill duplicate notebooks and loose screenshots. Every record must land in one timestamped source of truth.',
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'editorial_color_typography',
      sceneType: 'kinetic_statement',
      badge: 'SHIFT 01',
      actionRole: 'workflow',
    },
    {
      headline: 'Confirm receipts before midday',
      narration: 'Second, match every incoming payment the same morning it arrives — never wait for end-of-month reconciliation.',
      visualTag: 'OMNI LIVE VIDEO',
      visualWorld: 'full_bleed_broll',
      sceneType: 'kinetic_statement',
      shotWindow: 1,
      actionRole: 'workflow',
    },
    {
      headline: 'Replace paper notes with direct pings',
      narration: 'Third, send critical updates directly to phones with delivery confirmation so nobody can say they never saw it.',
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'dark_3d_glass',
      sceneType: 'kinetic_statement',
      motionGraphicKind: 'notification_card',
      badge: 'SHIFT 02',
      actionRole: 'workflow',
    },
    {
      headline: 'Every step feeds the next cleanly',
      narration: 'When reminders, receipts, and daily logs connect in one loop, friction disappears before tension builds.',
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'dark_3d_glass',
      sceneType: 'shader_reveal',
      motionGraphicKind: 'system_flowchart',
      badge: 'THE CALM LOOP',
      actionRole: 'workflow',
    },
    {
      headline: 'And the fourth shift changes everything',
      narration: 'Wait until you hear the fourth habit — because it is the one top-run teams swear by every single term.',
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'editorial_color_typography',
      sceneType: 'kinetic_statement',
      badge: 'SHIFT 04',
      actionRole: 'workflow',
    },
    {
      headline: 'Schedule reminders before deadlines hit',
      narration: 'Never wait until the last week to chase commitments. Gentle, polite scheduled reminders do the heavy lifting automatically.',
      visualTag: 'OMNI LIVE VIDEO',
      visualWorld: 'full_bleed_broll',
      sceneType: 'kinetic_statement',
      shotWindow: 2,
      actionRole: 'resolution',
    },
    {
      headline: 'Give your team their evenings back',
      narration: 'Standardize repeatable prep templates once so your strongest staff spend energy on people, not repetitive retyping.',
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'editorial_color_typography',
      sceneType: 'kinetic_statement',
      actionRole: 'workflow',
    },
    {
      headline: 'Track exceptions, not every row',
      narration: 'Instead of auditing every single name manually, let a clean status view surface only the few items needing care.',
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'dark_3d_glass',
      sceneType: 'kinetic_statement',
      actionRole: 'workflow',
    },
    {
      headline: 'Calm leaders run predictable weeks',
      narration: `Suddenly, ${b0.toLowerCase()} stops feeling like a miracle and starts feeling like normal Tuesday morning.`,
      visualTag: 'OMNI LIVE VIDEO',
      visualWorld: 'full_bleed_broll',
      sceneType: 'kinetic_statement',
      shotWindow: 2,
      actionRole: 'resolution',
    },
    {
      headline: 'No awkward morning confrontations',
      narration: `Because families receive polite clarity days earlier, ${b1.toLowerCase()} happens naturally.`,
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'editorial_color_typography',
      sceneType: 'kinetic_statement',
      actionRole: 'resolution',
    },
    {
      headline: 'Why disconnected tools still fail',
      narration: `Even digital spreadsheets break down when ${p3.toLowerCase()} across four separate apps.`,
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'dark_3d_glass',
      sceneType: 'kinetic_statement',
      actionRole: 'struggle',
    },
    {
      headline: 'Speed comes from removing handoffs',
      narration: 'Every time information moves from paper to chat to ledger by hand, errors sneak in silently.',
      visualTag: 'OMNI LIVE VIDEO',
      visualWorld: 'full_bleed_broll',
      sceneType: 'kinetic_statement',
      shotWindow: 1,
      actionRole: 'struggle',
    },
    {
      headline: 'Audit one single week first',
      narration: 'Start simple: write down every repetitive message your team sent twice this week. That list is your biggest goldmine.',
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'editorial_color_typography',
      sceneType: 'kinetic_statement',
      badge: 'QUICK AUDIT',
      actionRole: 'workflow',
    },
    {
      headline: 'Turn every recurring task into a trigger',
      narration: 'When one event automatically updates the next record, nobody drops the ball during rush hour.',
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'dark_3d_glass',
      sceneType: 'kinetic_statement',
      actionRole: 'workflow',
    },
    {
      headline: 'Clarity builds instant trust',
      narration: 'Parents and teams do not resist structure — they love knowing their records are accurate and respected.',
      visualTag: 'OMNI LIVE VIDEO',
      visualWorld: 'full_bleed_broll',
      sceneType: 'kinetic_statement',
      shotWindow: 2,
      actionRole: 'resolution',
    },
    {
      headline: 'Protect your highest-leverage hours',
      narration: `Imagine walking into mid-term with ${b2.toLowerCase()} and zero frantic paperwork on your desk.`,
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'editorial_color_typography',
      sceneType: 'kinetic_statement',
      actionRole: 'resolution',
    },
    {
      headline: 'One dashboard replaces five folders',
      narration: 'When leadership sees live status in ten seconds, decisions happen calmly before small issues escalate.',
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'dark_3d_glass',
      sceneType: 'kinetic_statement',
      actionRole: 'workflow',
    },
    {
      headline: 'Zero guesswork on Friday afternoon',
      narration: `You close every week knowing ${b3.toLowerCase()} — with every receipt and update accounted for.`,
      visualTag: 'OMNI LIVE VIDEO',
      visualWorld: 'full_bleed_broll',
      sceneType: 'kinetic_statement',
      shotWindow: 2,
      actionRole: 'resolution',
    },
    {
      headline: 'Small systems outperform big heroics',
      narration: 'Heroic late nights look impressive once, but quiet reliable workflows win every term of the year.',
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'editorial_color_typography',
      sceneType: 'kinetic_statement',
      actionRole: 'workflow',
    },
    {
      headline: 'Keep every parent in the loop',
      narration: 'When updates arrive clearly on mobile with instant proof, confusion disappears overnight.',
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'dark_3d_glass',
      sceneType: 'kinetic_statement',
      motionGraphicKind: 'notification_card',
      actionRole: 'workflow',
    },
    {
      headline: 'Standardize once, benefit all year',
      narration: 'Build the rhythm once at the start of term and watch the entire staff breathe easier.',
      visualTag: 'OMNI LIVE VIDEO',
      visualWorld: 'full_bleed_broll',
      sceneType: 'kinetic_statement',
      shotWindow: 2,
      actionRole: 'resolution',
    },
    {
      headline: 'Real control feels remarkably quiet',
      narration: 'The best-run organizations are rarely the loudest — they are simply the ones with the cleanest rails.',
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'editorial_color_typography',
      sceneType: 'kinetic_statement',
      actionRole: 'resolution',
    },
    {
      headline: 'Stop rebuilding the same wheel',
      narration: 'Every term repeats the exact same milestones. Your calendar should anticipate them automatically.',
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'dark_3d_glass',
      sceneType: 'kinetic_statement',
      actionRole: 'workflow',
    },
    {
      headline: 'Visibility creates immediate accountability',
      narration: 'When everyone works from the same verified status, polite follow-ups replace tense arguments.',
      visualTag: 'OMNI LIVE VIDEO',
      visualWorld: 'full_bleed_broll',
      sceneType: 'kinetic_statement',
      shotWindow: 2,
      actionRole: 'resolution',
    },
    {
      headline: 'Save your energy for real growth',
      narration: 'Administration should support your mission silently in the background, never hijack your week.',
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'editorial_color_typography',
      sceneType: 'kinetic_statement',
      actionRole: 'resolution',
    },
    {
      headline: 'Check the hidden bottleneck today',
      narration: 'Look closely at where your team waits on paper confirmations — that single knot slows everything downstream.',
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'dark_3d_glass',
      sceneType: 'kinetic_statement',
      actionRole: 'struggle',
    },
    {
      headline: 'One tap beats twenty callbacks',
      narration: 'Clear digital trails give staff confidence and give leadership real-time peace of mind.',
      visualTag: 'OMNI LIVE VIDEO',
      visualWorld: 'full_bleed_broll',
      sceneType: 'kinetic_statement',
      shotWindow: 2,
      actionRole: 'workflow',
    },
    {
      headline: 'Every detail ready when asked',
      narration: 'Whether a parent calls or a board meeting starts, verified history is always two seconds away.',
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'editorial_color_typography',
      sceneType: 'kinetic_statement',
      actionRole: 'resolution',
    },
    {
      headline: 'Momentum compounds every term',
      narration: 'Once term one runs smoothly, term two feels effortless — and families notice the professionalism immediately.',
      visualTag: 'OMNI LIVE VIDEO',
      visualWorld: 'full_bleed_broll',
      sceneType: 'kinetic_statement',
      shotWindow: 2,
      actionRole: 'resolution',
    },
    {
      headline: 'Ready to automate the entire loop?',
      narration: 'You can run this checklist manually on paper — or let one purpose-built system handle every step automatically.',
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'dark_3d_glass',
      sceneType: 'kinetic_statement',
      isSoftBrandMention: true,
      badge: 'THE SYSTEM',
      actionRole: 'workflow',
    },
    // Act 3 — Soft Brand Reveal (Final ~15%)
    {
      headline: `How ${ws.productName} runs this quietly`,
      narration: `That exact calm workflow is built directly into ${ws.productName}, starting with ${f0.title.toLowerCase()}.`,
      visualTag: 'REAL PHONE UI',
      visualWorld: 'light_mode_ui',
      sceneType: 'ui_3d_showcase',
      featureTag: f0.tag,
      isSoftBrandMention: true,
      actionRole: 'workflow',
    },
    {
      headline: f1.title,
      narration: `From there, ${f1.title} keeps every update moving cleanly — ${f1.summary}`,
      visualTag: 'REAL PHONE UI',
      visualWorld: 'light_mode_ui',
      sceneType: 'ui_3d_showcase',
      featureTag: f1.tag,
      isSoftBrandMention: true,
      actionRole: 'workflow',
    },
    {
      headline: f2.title,
      narration: `Plus ${f2.title} takes the heavy manual prep off your team — ${f2.summary}`,
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'dark_3d_glass',
      sceneType: 'kinetic_statement',
      featureTag: f2.tag,
      isSoftBrandMention: true,
      actionRole: 'workflow',
    },
    {
      headline: `One connected rhythm in ${ws.productName}`,
      narration: `Everything from ${f0.title.toLowerCase()} to ${f3.title.toLowerCase()} stays synced automatically at ${domain}.`,
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'dark_3d_glass',
      sceneType: 'shader_reveal',
      motionGraphicKind: 'system_flowchart',
      featureTag: f3.tag,
      isSoftBrandMention: true,
      actionRole: 'resolution',
    },
    {
      headline: 'Calm mornings. Full visibility.',
      narration: `Same dedicated team, completely different term — with ${b0.toLowerCase()} before exam week even begins.`,
      visualTag: 'OMNI LIVE VIDEO',
      visualWorld: 'full_bleed_broll',
      sceneType: 'kinetic_statement',
      shotWindow: 2,
      isSoftBrandMention: true,
      actionRole: 'resolution',
    },
    {
      headline: 'Try the checklist or automate it',
      narration: `Grab the free checklist below by commenting "${commentKeyword}", or test the full automated flow yourself.`,
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'editorial_color_typography',
      sceneType: 'kinetic_statement',
      isSoftBrandMention: true,
      actionRole: 'resolution',
    },
    {
      headline: 'One calm system before next term',
      narration: `Start next term calm instead of scrambling, with every workflow linked cleanly inside ${ws.productName}.`,
      visualTag: 'OMNI LIVE VIDEO',
      visualWorld: 'full_bleed_broll',
      sceneType: 'kinetic_statement',
      shotWindow: 2,
      isSoftBrandMention: true,
      actionRole: 'resolution',
    },
  ];
}

function buildProductAdArcPool(
  ws: CompanyWorkspace,
  pains: string[],
  features: CompanyWorkspace['connectedFeaturesList'],
  benefits: string[],
  domain: string,
  narrativeScope: NarrativeScope
): StoryBeatSeed[] {
  const p0 = cleanSnippet(pains[0], 'Manual tracking creates costly friction every week');
  const p1 = cleanSnippet(pains[1] || pains[0], 'Critical parent updates vanish on paper slips');
  const p2 = cleanSnippet(pains[2] || pains[0], 'Staff burn late nights on repetitive admin work');
  const p3 = cleanSnippet(pains[3] || pains[1] || pains[0], 'Disconnected records slow down every decision');
  const activeFeatures =
    narrativeScope === 'single_pain_deep_dive' ? [features[0] || features[0]] : features;
  const f0 = activeFeatures[0] || { id: 'f0', tag: 'core_workflow', title: 'Automated Core Workflow', summary: 'Eliminates manual tracking with live verified updates.' };
  const f1 = activeFeatures[1] || f0;
  const f2 = activeFeatures[2] || f1;
  const f3 = activeFeatures[3] || f0;
  const b0 = cleanSnippet(benefits[0], 'Predictable cash flow before exam week');
  const b1 = cleanSnippet(benefits[1] || benefits[0], 'Instant verified parent communication');
  const b2 = cleanSnippet(benefits[2] || benefits[0], 'Hours saved for leadership and staff');
  const b3 = cleanSnippet(benefits[3] || benefits[1] || benefits[0], 'Zero avoidable morning stress');

  return [
    // Act 1 — Curiosity Open Loop & Sharp Problem Reality
    {
      headline: 'Wait until exam week arrives',
      narration: `It starts small in week one — then hits hardest when ${p0.toLowerCase()}.`,
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'editorial_color_typography',
      sceneType: 'kinetic_statement',
      badge: 'THE HIDDEN COST',
      actionRole: 'tension',
    },
    {
      headline: 'Paper folders cannot keep pace',
      narration: `Every week that ${p1.toLowerCase()}, your team spends hours chasing answers that should already be live.`,
      visualTag: 'OMNI LIVE VIDEO',
      visualWorld: 'full_bleed_broll',
      sceneType: 'kinetic_statement',
      shotWindow: 1,
      actionRole: 'struggle',
    },
    {
      headline: 'Late nights should not be normal',
      narration: `Meanwhile ${p2.toLowerCase()}, pulling great people away from the work that actually matters.`,
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'dark_3d_glass',
      sceneType: 'kinetic_statement',
      actionRole: 'struggle',
    },
    {
      headline: 'Scattered tools multiply the stress',
      narration: `When ${p3.toLowerCase()}, even simple questions turn into twenty-minute searches.`,
      visualTag: 'OMNI LIVE VIDEO',
      visualWorld: 'full_bleed_broll',
      sceneType: 'kinetic_statement',
      shotWindow: 1,
      actionRole: 'struggle',
    },
    // Act 2 — The Turn & Connected Architecture
    {
      headline: `Meet ${ws.productName}`,
      narration: `There is a calmer way to run every single week. Meet ${ws.productName} — built specifically for ${ws.audienceProfile}.`,
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'editorial_color_typography',
      sceneType: 'kinetic_statement',
      badge: ws.productName.toUpperCase(),
      actionRole: 'workflow',
    },
    {
      headline: 'One connected operating system',
      narration: `${ws.productName} links ${features.slice(0, 4).map((f) => f.title).join(', ')} in one unified workspace.`,
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'dark_3d_glass',
      sceneType: 'shader_reveal',
      motionGraphicKind: 'system_flowchart',
      featureTag: f0.tag,
      actionRole: 'workflow',
    },
    {
      headline: f0.title,
      narration: `Start with ${f0.title}: ${f0.summary}`,
      visualTag: 'REAL PHONE UI',
      visualWorld: 'light_mode_ui',
      sceneType: 'ui_3d_showcase',
      featureTag: f0.tag,
      actionRole: 'workflow',
    },
    {
      headline: 'Verified proof in real time',
      narration: `Every confirmation arrives instantly with clear delivery proof — ${b0}.`,
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'dark_3d_glass',
      sceneType: 'kinetic_statement',
      motionGraphicKind: 'notification_card',
      featureTag: f0.tag,
      actionRole: 'workflow',
    },
    {
      headline: f1.title,
      narration: `Next comes ${f1.title}: ${f1.summary}`,
      visualTag: 'REAL PHONE UI',
      visualWorld: 'light_mode_ui',
      sceneType: 'ui_3d_showcase',
      featureTag: f1.tag,
      actionRole: 'workflow',
    },
    {
      headline: 'Every parent reached in seconds',
      narration: `No crumpled slips lost in bags — ${b1.toLowerCase()} straight from your phone or desk.`,
      visualTag: 'OMNI LIVE VIDEO',
      visualWorld: 'full_bleed_broll',
      sceneType: 'kinetic_statement',
      shotWindow: 2,
      featureTag: f1.tag,
      actionRole: 'resolution',
    },
    {
      headline: f2.title,
      narration: `And for your staff, ${f2.title} changes the week: ${f2.summary}`,
      visualTag: 'REAL PHONE UI',
      visualWorld: 'light_mode_ui',
      sceneType: 'ui_3d_showcase',
      featureTag: f2.tag,
      actionRole: 'workflow',
    },
    {
      headline: 'Reclaim your evenings and weekends',
      narration: `${b2}, so your team walks in rested and ready every morning.`,
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'editorial_color_typography',
      sceneType: 'kinetic_statement',
      featureTag: f2.tag,
      actionRole: 'resolution',
    },
    {
      headline: f3.title,
      narration: `Even ${f3.title.toLowerCase()} stays linked automatically: ${f3.summary}`,
      visualTag: 'REAL PHONE UI',
      visualWorld: 'light_mode_ui',
      sceneType: 'ui_3d_showcase',
      featureTag: f3.tag,
      actionRole: 'workflow',
    },
    {
      headline: 'Zero manual copy-pasting',
      narration: 'Update one record and every connected screen reflects the truth immediately.',
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'dark_3d_glass',
      sceneType: 'kinetic_statement',
      featureTag: f3.tag,
      actionRole: 'workflow',
    },
    // Act 3 — Deep Proof, Relief & High-Conviction Payoff (for 45s–120s runtimes)
    {
      headline: 'Built for real local workflows',
      narration: `Designed around how ${ws.audienceProfile} actually work every day — fast on mobile, clear for every staff member.`,
      visualTag: 'OMNI LIVE VIDEO',
      visualWorld: 'full_bleed_broll',
      sceneType: 'kinetic_statement',
      shotWindow: 2,
      actionRole: 'resolution',
    },
    {
      headline: 'Polite reminders replace tension',
      narration: 'Automated gentle nudges go out days ahead so awkward conversations never have to happen.',
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'dark_3d_glass',
      sceneType: 'kinetic_statement',
      motionGraphicKind: 'notification_card',
      featureTag: f0.tag,
      actionRole: 'workflow',
    },
    {
      headline: 'Instant audit trail on demand',
      narration: 'Every payment, message, and daily log stays timestamped and searchable in two taps.',
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'editorial_color_typography',
      sceneType: 'kinetic_statement',
      actionRole: 'workflow',
    },
    {
      headline: 'See the entire operation at a glance',
      narration: `From morning check-in to end-of-term wrap-up, ${b3.toLowerCase()} becomes your new baseline.`,
      visualTag: 'OMNI LIVE VIDEO',
      visualWorld: 'full_bleed_broll',
      sceneType: 'kinetic_statement',
      shotWindow: 2,
      actionRole: 'resolution',
    },
    {
      headline: 'Onboard your team in one afternoon',
      narration: 'No complicated IT setup or heavy training manuals — staff pick it up on day one.',
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'editorial_color_typography',
      sceneType: 'kinetic_statement',
      actionRole: 'workflow',
    },
    {
      headline: 'Zero upfront risk to start',
      narration: `Test ${ws.productName} live inside your real operations before spending anything upfront.`,
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'dark_3d_glass',
      sceneType: 'kinetic_statement',
      badge: '30-DAY FREE TRIAL',
      actionRole: 'resolution',
    },
    {
      headline: 'Every ledger entry reconciled cleanly',
      narration: 'No more hunting through bank alerts or faded carbon receipts at the end of the week.',
      visualTag: 'REAL PHONE UI',
      visualWorld: 'light_mode_ui',
      sceneType: 'ui_3d_showcase',
      featureTag: f0.tag,
      actionRole: 'workflow',
    },
    {
      headline: 'Clear communication builds trust',
      narration: 'Families notice immediately when updates arrive cleanly, politely, and right on schedule.',
      visualTag: 'OMNI LIVE VIDEO',
      visualWorld: 'full_bleed_broll',
      sceneType: 'kinetic_statement',
      shotWindow: 2,
      actionRole: 'resolution',
    },
    {
      headline: 'Designed to scale with every term',
      narration: 'Whether you manage one hundred records or two thousand, speed stays effortless.',
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'editorial_color_typography',
      sceneType: 'kinetic_statement',
      actionRole: 'workflow',
    },
    {
      headline: 'One calm command center',
      narration: 'Replace scattered chats, binders, and spreadsheets with one dependable home.',
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'dark_3d_glass',
      sceneType: 'shader_reveal',
      motionGraphicKind: 'system_flowchart',
      actionRole: 'workflow',
    },
    {
      headline: 'Spot gaps days before they hurt',
      narration: 'Live status views highlight pending items early so leadership acts calmly, never reactively.',
      visualTag: 'REAL PHONE UI',
      visualWorld: 'light_mode_ui',
      sceneType: 'ui_3d_showcase',
      featureTag: f1.tag,
      actionRole: 'workflow',
    },
    {
      headline: 'Staff morale rises immediately',
      narration: 'When repetitive paperwork disappears, teachers and admins bring fresh energy back into every room.',
      visualTag: 'OMNI LIVE VIDEO',
      visualWorld: 'full_bleed_broll',
      sceneType: 'kinetic_statement',
      shotWindow: 2,
      actionRole: 'resolution',
    },
    {
      headline: 'Works smoothly on everyday phones',
      narration: 'Built light and responsive so busy leaders check live progress from anywhere.',
      visualTag: 'REAL PHONE UI',
      visualWorld: 'light_mode_ui',
      sceneType: 'ui_3d_showcase',
      featureTag: f2.tag,
      actionRole: 'workflow',
    },
    {
      headline: 'Never chase the same update twice',
      narration: 'Delivered, read, and settled — every milestone closes the loop cleanly.',
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'dark_3d_glass',
      sceneType: 'kinetic_statement',
      motionGraphicKind: 'notification_card',
      actionRole: 'workflow',
    },
    {
      headline: 'Predictable cash flow every term',
      narration: 'Plan staffing, upgrades, and growth with real numbers instead of rough estimates.',
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'editorial_color_typography',
      sceneType: 'kinetic_statement',
      actionRole: 'resolution',
    },
    {
      headline: 'Your reputation rises with precision',
      narration: 'Modern parents judge operational excellence from their very first interaction with your office.',
      visualTag: 'OMNI LIVE VIDEO',
      visualWorld: 'full_bleed_broll',
      sceneType: 'kinetic_statement',
      shotWindow: 2,
      actionRole: 'resolution',
    },
    {
      headline: 'Security and structure built in',
      narration: 'Role-based clarity ensures every team member sees exactly what they need to do their best work.',
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'dark_3d_glass',
      sceneType: 'kinetic_statement',
      actionRole: 'workflow',
    },
    {
      headline: 'From morning rush to peaceful close',
      narration: 'Watch how much lighter every Friday feels when the system carries the routine load.',
      visualTag: 'OMNI LIVE VIDEO',
      visualWorld: 'full_bleed_broll',
      sceneType: 'kinetic_statement',
      shotWindow: 2,
      actionRole: 'resolution',
    },
    {
      headline: 'Stop paying the hidden chaos tax',
      narration: 'Manual friction costs far more in lost hours and delayed payments than modern automation ever will.',
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'editorial_color_typography',
      sceneType: 'kinetic_statement',
      actionRole: 'tension',
    },
    {
      headline: 'Everything connected from day one',
      narration: `Launch cleanly on the Starter plan and watch ${ws.productName} tie every workflow together.`,
      visualTag: 'REAL PHONE UI',
      visualWorld: 'light_mode_ui',
      sceneType: 'ui_3d_showcase',
      featureTag: f3.tag,
      actionRole: 'workflow',
    },
    {
      headline: 'Trusted rhythm for modern leaders',
      narration: `Built for ambitious teams ready to trade frantic follow-ups for lasting calm.`,
      visualTag: 'OMNI LIVE VIDEO',
      visualWorld: 'full_bleed_broll',
      sceneType: 'kinetic_statement',
      shotWindow: 2,
      actionRole: 'resolution',
    },
    {
      headline: 'Next term starts calmer today',
      narration: `Set up your workspace in minutes at ${domain} and feel the difference before Monday morning.`,
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'editorial_color_typography',
      sceneType: 'kinetic_statement',
      actionRole: 'resolution',
    },
    {
      headline: 'Zero credit card stress to try',
      narration: 'Experience one full month free on the Starter plan and prove the value inside your own walls.',
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'dark_3d_glass',
      sceneType: 'kinetic_statement',
      actionRole: 'resolution',
    },
    {
      headline: 'Clear fees. Clear messages. Calm team.',
      narration: `Every pillar of ${ws.productName} works together so nothing slips through the cracks.`,
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'dark_3d_glass',
      sceneType: 'shader_reveal',
      motionGraphicKind: 'system_flowchart',
      actionRole: 'resolution',
    },
    {
      headline: 'Step out of manual firefighting',
      narration: 'Lead with clarity instead of chasing paper trails from morning till dusk.',
      visualTag: 'OMNI LIVE VIDEO',
      visualWorld: 'full_bleed_broll',
      sceneType: 'kinetic_statement',
      shotWindow: 2,
      actionRole: 'resolution',
    },
    {
      headline: 'Verified results in your first week',
      narration: 'From your very first automated notice, your staff will wonder how they ever worked the old way.',
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'editorial_color_typography',
      sceneType: 'kinetic_statement',
      actionRole: 'resolution',
    },
    {
      headline: 'Your calmest term begins now',
      narration: `Everything is waiting for you at ${domain} — built cleanly from the ground up.`,
      visualTag: 'OMNI LIVE VIDEO',
      visualWorld: 'full_bleed_broll',
      sceneType: 'kinetic_statement',
      shotWindow: 2,
      actionRole: 'resolution',
    },
    {
      headline: 'Ready for effortless operations?',
      narration: `Take five minutes today to put ${ws.productName} to work for your whole team.`,
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'editorial_color_typography',
      sceneType: 'kinetic_statement',
      actionRole: 'resolution',
    },
    {
      headline: 'One connected decision changes everything',
      narration: `Start free, stay calm, and let ${ws.productName} handle the routine automatically.`,
      visualTag: 'EDITORIAL MOTION',
      visualWorld: 'dark_3d_glass',
      sceneType: 'kinetic_statement',
      actionRole: 'resolution',
    },
    {
      headline: 'See it live inside your own office',
      narration: `Visit ${domain} now and launch your free month on the Starter plan.`,
      visualTag: 'OMNI LIVE VIDEO',
      visualWorld: 'full_bleed_broll',
      sceneType: 'kinetic_statement',
      shotWindow: 2,
      actionRole: 'resolution',
    },
  ];
}

/**
 * Selects evenly spaced unique beats across the full 3-act story pool so 30s, 45s, 60s, 90s, and 120s
 * ALWAYS preserve Act 1 (Hook Tension), Act 2 (Turning Point / Playbook), and Act 3 (Payoff)
 * with ZERO repeated headlines or looped filler cards.
 */
function pickEvenlyDistributedBeats(pool: StoryBeatSeed[], count: number): StoryBeatSeed[] {
  if (count <= 0) return [];
  if (count >= pool.length) return pool.slice(0, count);
  const picked: StoryBeatSeed[] = [];
  const used = new Set<number>();
  for (let i = 0; i < count; i++) {
    let idx = Math.round((i / Math.max(1, count - 1)) * (pool.length - 1));
    while (used.has(idx) && idx < pool.length - 1) idx++;
    while (used.has(idx) && idx > 0) idx--;
    used.add(idx);
    picked.push(pool[idx]);
  }
  return picked;
}

/**
 * Deterministically builds a company-agnostic, zero-black-frame 1.5s–2.5s micro-cut timeline
 * locked to the EXACT chosen runtime (30s–120s) in BOTH Organic Story and Product Ad modes,
 * using ONE single multi-shot Omni clip (slot 0 sliced across 3 narrative timestamps),
 * authentic local visualCastingAndSetting, zero repeated beats, and zero meaningless KPI bars.
 */
export function buildMicroCutTimelineForSettings(
  ws: CompanyWorkspace,
  opts: MicroCutBuildOptions
): DirectorScene[] {
  const preset = resolveDurationPreset(opts.targetDurationSec);
  const totalBeats = preset.recommendedBeats;
  const clipDurSec = preset.omniClipDurationSec;
  const domain = cleanPublicDomain(ws.domain || ws.url, 'example.com');
  const casting = resolveVisualCasting(ws);
  const speechOpts = {
    productName: ws.productName,
    spokenPronunciation: ws.spokenPronunciation,
  };
  const commentKeyword =
    (opts.organicCommentKeyword || ws.defaultCTAs.commentKeyword || 'SYSTEM').trim().toUpperCase();

  const pains =
    ws.corePainPoints.length > 0
      ? ws.corePainPoints
      : ['Manual handoffs create costly delays every week', 'Teams lose hours chasing missing updates'];
  const features =
    ws.connectedFeaturesList.length > 0
      ? ws.connectedFeaturesList
      : [
          {
            id: 'feat-1',
            tag: 'core_workflow',
            title: 'Automated Core Workflow',
            summary: 'Replaces repetitive manual tracking with verified live records.',
          },
          {
            id: 'feat-2',
            tag: 'live_alerts',
            title: 'Tracked Instant Updates',
            summary: 'Delivers clear, verified updates to every stakeholder on time.',
          },
        ];
  const benefits =
    ws.realBenefits.length > 0
      ? ws.realBenefits
      : ['Zero manual chasing', 'Faster daily clarity', 'Calm predictable operations'];

  const hookHeadlineByFramework: Record<ViralHookFramework, { head: string; line: string }> = {
    mistake_callout: {
      head: 'Stop running on broken manual handoffs',
      line: `Stop trusting manual routines that quietly drain your week. ${pains[0]}.`,
    },
    hidden_cost_reveal: {
      head: 'The silent leak draining your entire term',
      line: `Almost nobody notices this leak in week one — yet ${pains[0].toLowerCase()}.`,
    },
    behind_the_scenes: {
      head: '8:15 AM. One slip starts the fire.',
      line: `Watch how one small Monday morning gap derails an entire week. ${pains[0]}.`,
    },
    contrarian_take: {
      head: 'Working harder will not fix this',
      line: `Hiring more hands never solves a broken workflow. ${pains[0]}.`,
    },
    step_by_step_tactic: {
      head: 'The calm operations playbook',
      line: `Use this practical sequence to stop ${pains[0].toLowerCase()} starting this week.`,
    },
    before_after_transformation: {
      head: 'Same team. Completely different term.',
      line: `Same dedicated staff, zero chaos. Here is what changed once ${pains[0].toLowerCase()} ended.`,
    },
  };

  const hookSeed = hookHeadlineByFramework[opts.hookFramework];
  const isOrganic = opts.contentMode === 'organic_value_story';

  // Exact duration distribution so total scene durations match targetDurationSec cleanly
  const closingSec = 3.8;
  const openingSec = 2.2;
  const middleCount = Math.max(4, totalBeats - 2);
  const middleBudgetSec = Math.max(12, opts.targetDurationSec - closingSec - openingSec);
  const baseMiddleSec = Number((middleBudgetSec / middleCount).toFixed(2));

  const fullPool = isOrganic
    ? buildOrganicStoryArcPool(ws, pains, features, benefits, domain, commentKeyword, hookSeed)
    : buildProductAdArcPool(ws, pains, features, benefits, domain, opts.narrativeScope);

  const selectedMiddle = pickEvenlyDistributedBeats(fullPool, middleCount);

  // Single 10s or 12s multi-shot Omni clip timestamp windows
  const shotWindowBounds: Array<[number, number]> =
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

  const scenes: DirectorScene[] = [];
  let cursorSec = 0;

  for (let i = 0; i < totalBeats; i++) {
    const isFirst = i === 0;
    const isLast = i === totalBeats - 1;
    const ratio = i / Math.max(1, totalBeats - 1);

    let beatDurationSec: number;
    if (isFirst) {
      beatDurationSec = openingSec;
    } else if (isLast) {
      beatDurationSec = closingSec;
    } else {
      const jitter = i % 3 === 0 ? 0.14 : i % 3 === 1 ? -0.12 : 0;
      beatDurationSec = Number(Math.min(2.6, Math.max(1.5, baseMiddleSec + jitter)).toFixed(2));
    }

    let headline = '';
    let narration = '';
    let visualTag: DirectorScene['visualTag'] = 'EDITORIAL MOTION';
    let visualWorld: DirectorScene['visualWorld'] = 'editorial_color_typography';
    let sceneType: DirectorScene['sceneType'] = 'kinetic_statement';
    let motionGraphic: MotionGraphicSpec | undefined;
    let featureTag: string | undefined;
    let isSoftBrandMention = false;
    let shotWindow: 0 | 1 | 2 = ratio < 0.3 ? 0 : ratio < 0.68 ? 1 : 2;
    let actionRole: 'tension' | 'struggle' | 'workflow' | 'resolution' =
      ratio < 0.3 ? 'tension' : ratio < 0.62 ? 'struggle' : 'resolution';

    if (isFirst) {
      visualTag = 'OMNI LIVE VIDEO';
      visualWorld = 'full_bleed_broll';
      sceneType = 'cold_open_tension';
      headline = hookSeed.head;
      narration = hookSeed.line;
      shotWindow = 0;
      actionRole = 'tension';
      motionGraphic = {
        kind: 'kinetic_highlight',
        highlightText: headline,
        subtitle: '',
      };
    } else if (isLast) {
      visualTag = 'EDITORIAL MOTION';
      visualWorld = 'airy_light_brand_close';
      sceneType = 'earned_cta';
      actionRole = 'resolution';
      if (isOrganic) {
        isSoftBrandMention = true;
        headline = `Comment "${commentKeyword}" below`;
        narration =
          ws.defaultCTAs.organicCommentCta ||
          `Comment "${commentKeyword}" and we will send you our 1-page checklist, or test ${ws.productName} free for 30 days at ${domain}.`;
        motionGraphic = {
          kind: 'kinetic_highlight',
          highlightBadge: `COMMENT "${commentKeyword}"`,
          highlightText: headline,
          subtitle: `Free 1-Page Checklist · ${domain}`,
        };
      } else {
        headline = `Start your 1-month free trial at ${domain}`;
        narration =
          ws.defaultCTAs.directProductCta ||
          `Start your 1-month free trial on the Starter plan at ${domain} with zero upfront cost.`;
        motionGraphic = {
          kind: 'kinetic_highlight',
          highlightBadge: domain,
          highlightText: headline,
          subtitle: '1-Month Free Trial · Starter Plan · Zero Upfront Cost',
        };
      }
    } else {
      const seed = selectedMiddle[i - 1];
      headline = seed.headline;
      narration = seed.narration;
      visualTag = seed.visualTag;
      visualWorld = seed.visualWorld;
      sceneType = seed.sceneType;
      featureTag = seed.featureTag;
      isSoftBrandMention = Boolean(seed.isSoftBrandMention);
      actionRole = seed.actionRole;
      if (seed.shotWindow !== undefined) {
        shotWindow = seed.shotWindow;
      }

      if (seed.motionGraphicKind === 'system_flowchart') {
        motionGraphic = {
          kind: 'system_flowchart',
          title: isOrganic && !isSoftBrandMention ? 'CONNECTED CALM WORKFLOW' : `${ws.productName.toUpperCase()} SYSTEM`,
          nodes: features.slice(0, 4).map((f) => f.title),
          subtitle: isOrganic && !isSoftBrandMention ? 'Every step feeds the next cleanly' : domain,
        };
      } else if (seed.motionGraphicKind === 'notification_card') {
        motionGraphic = {
          kind: 'notification_card',
          senderName: isOrganic && !isSoftBrandMention ? 'Parent Update · WhatsApp & SMS' : `${ws.productName} · Verified`,
          messagePreview:
            isOrganic && !isSoftBrandMention
              ? 'Term update & fee receipt confirmed on parent phone'
              : `${features[0]?.title || 'Live update'} confirmed instantly`,
          statusBadge: 'DELIVERED',
        };
      } else {
        motionGraphic = {
          kind: 'kinetic_highlight',
          highlightBadge: seed.badge || '',
          highlightText: headline,
          subtitle: seed.sublabel || '',
        };
      }
    }

    const [winStart, winEnd] = shotWindowBounds[shotWindow];
    const maxOffset = Math.max(0, winEnd - winStart - beatDurationSec);
    const clipStartSec = Number((winStart + ((i * 0.35) % Math.max(0.25, maxOffset + 0.01))).toFixed(2));
    const clipEndSec = Number(Math.min(winEnd, clipStartSec + beatDurationSec).toFixed(2));

    const cleanRawHeadline = headline.replace(/\s*[\u2014\u2013]\s*/g, ', ').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
    const cleanRawNarration = narration.replace(/\s*[\u2014\u2013]\s*/g, ', ').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
    const displayText = buildCleanDisplayText(cleanRawHeadline, domain, speechOpts);
    const cleanNarrationDisplay = buildCleanDisplayText(cleanRawNarration, domain, speechOpts);
    const spokenText = buildSpokenTtsScript(cleanRawNarration, domain, speechOpts);
    const safeAction = buildLiteralSafeSceneAction(`${displayText} ${cleanNarrationDisplay}`, actionRole, ws);

    scenes.push({
      id: `scene-${i + 1}`,
      sceneType,
      visualTag,
      visualWorld,
      featureTag,
      isSoftBrandMention,
      motionGraphic,
      // Single cost-optimized multi-shot Omni clip lives at slot 0 and slices cleanly by shotWindow!
      clipSlotIndex: visualTag === 'OMNI LIVE VIDEO' ? 0 : undefined,
      clipStartSec: visualTag === 'OMNI LIVE VIDEO' ? clipStartSec : undefined,
      clipEndSec: visualTag === 'OMNI LIVE VIDEO' ? clipEndSec : undefined,
      startBeat: Math.round(cursorSec * 2),
      durationBeats: Math.max(3, Math.round(beatDurationSec * 2)),
      startTimeSec: Number(cursorSec.toFixed(3)),
      durationSec: beatDurationSec,
      transitionIn: 'hard_beat_cut',
      shaderPreset:
        visualWorld === 'light_mode_ui'
          ? 'fluted_glass'
          : visualWorld === 'editorial_color_typography'
            ? 'paper_grain'
            : 'dark_aurora',
      editorialTheme: {
        canvasHex:
          visualWorld === 'airy_light_brand_close'
            ? '#FAF8F5'
            : opts.visualDirection === 'kinetic_collage'
              ? '#FFFFFF'
              : ws.secondaryHex || '#0B3061',
        accentStat: isLast ? domain : undefined,
        iconType: isLast ? 'check' : isFirst ? 'alert' : 'spark',
      },
      brollQuery: safeAction,
      brollPrompt: `Authentic 35mm documentary scene: ${safeAction}. CASTING & SETTING: ${casting}`,
      metaphorPrompt: `Editorial 35mm photography of ${safeAction}. CASTING & SETTING: ${casting} Crisp cinematic depth, rich natural contrast, zero on-screen text.`,
      cameraRig: {
        startZoom: 1.0,
        endZoom: 1.08,
        startPanX: 0,
        endPanX: i % 2 === 0 ? 4 : -4,
        startPanY: 2,
        endPanY: -2,
        rotateX: 1,
        rotateY: i % 2 === 0 ? -1.5 : 1.5,
        focusBlur: 0,
      },
      uiSimulation: {
        type:
          visualTag === 'REAL PHONE UI'
            ? 'floating_3d_screenshot'
            : motionGraphic?.kind === 'notification_card'
              ? 'whatsapp_alert_pop'
              : 'none',
        surfaceTheme: visualWorld === 'light_mode_ui' ? 'light' : 'dark',
        title: ws.productName,
        subtitle: displayText,
        senderName: motionGraphic?.senderName || ws.productName,
        messagePreview: motionGraphic?.messagePreview || displayText,
        badgeAfter: motionGraphic?.statusBadge || 'DELIVERED',
      },
      cursorPath: {
        enabled: false,
        startX: 0.5,
        startY: 0.5,
        controlX: 0.5,
        controlY: 0.5,
        endX: 0.5,
        endY: 0.5,
        clickBeatOffset: 1,
      },
      kineticText: {
        headline: displayText,
        sublabel: isLast
          ? isOrganic
            ? `Comment "${commentKeyword}" · ${domain}`
            : `1-Month Free Trial · ${domain}`
          : '',
        style: isFirst ? 'scale_down_fade' : isLast ? 'center_pop' : 'line_slide_mask',
      },
      displayText,
      narrationLine: cleanNarrationDisplay,
      spokenText,
      sfxTriggers: [
        {
          type: isFirst ? 'bass_drop' : isLast ? 'chime' : i % 3 === 0 ? 'notification_ping' : 'whoosh',
          beatOffset: 0.05,
        },
      ],
    });

    cursorSec += beatDurationSec;
  }

  return scenes;
}
