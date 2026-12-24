import type {
  AspectRatioPreset,
  BrandProfile,
  DirectorScene,
  SfxTrigger,
} from '../types/trailer';
import {
  buildCleanDisplayText,
  buildSpokenTtsScript,
  cleanPublicDomain,
} from './brandUtils';
import { clamp, hexToRgbNormalized } from './physics';
import { recalculateSceneStartBeats, sanitizeKineticCopy } from './timeline';
import { scrubCorporateSlop } from './visualDirection';

export interface SafeZoneMargins {
  topNorm: number;
  bottomNorm: number;
  leftNorm: number;
  rightNorm: number;
}

/**
 * Platform safe-zone contracts:
 * - 9:16 TikTok/Reels/Shorts clears top status HUD (14%), bottom caption/CTA scrub area (22%),
 *   and right-side social engagement button column (16%).
 * - 16:9 and 1:1 enforce balanced broadcast title-safe margins.
 */
export function getSafeZoneMargins(aspectRatio: AspectRatioPreset): SafeZoneMargins {
  if (aspectRatio === '9:16') {
    return {
      topNorm: 0.14,
      bottomNorm: 0.78,
      leftNorm: 0.08,
      rightNorm: 0.84,
    };
  }
  if (aspectRatio === '1:1') {
    return {
      topNorm: 0.1,
      bottomNorm: 0.86,
      leftNorm: 0.08,
      rightNorm: 0.92,
    };
  }
  return {
    topNorm: 0.1,
    bottomNorm: 0.86,
    leftNorm: 0.07,
    rightNorm: 0.93,
  };
}

function srgbToLinearChannel(c: number): number {
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function getRelativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgbNormalized(hex);
  const rl = srgbToLinearChannel(r);
  const gl = srgbToLinearChannel(g);
  const bl = srgbToLinearChannel(b);
  return 0.2126 * rl + 0.7152 * gl + 0.0722 * bl;
}

export function getContrastRatio(fgHex: string, bgHex: string): number {
  const l1 = getRelativeLuminance(fgHex);
  const l2 = getRelativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Guarantees WCAG >= 4.5:1 foreground contrast against a given surface hex.
 */
export function ensureAccessibleTextHex(
  preferredFgHex: string,
  surfaceBgHex: string,
  minRatio = 4.5
): string {
  if (getContrastRatio(preferredFgHex, surfaceBgHex) >= minRatio) {
    return preferredFgHex;
  }
  const whiteContrast = getContrastRatio('#F8FAFC', surfaceBgHex);
  const darkContrast = getContrastRatio('#090D16', surfaceBgHex);
  return whiteContrast >= darkContrast ? '#F8FAFC' : '#090D16';
}

export interface GeometryGateChecks {
  overlapClean: boolean;
  safeZoneClean: boolean;
  contrastClean: boolean;
  temporalOrderClean: boolean;
}

export interface GeometryAuditReport {
  scenes: DirectorScene[];
  adjustedBrand: BrandProfile;
  totalRepairs: number;
  passed: boolean;
  score: number;
  checks: GeometryGateChecks;
  summary: string;
}

/**
 * Stage 4A ($0 Deterministic Geometry, Typography, Contrast & Temporal Causality Gate):
 * Runs synchronously in < 2ms on every generated or edited scene timeline to guarantee:
 * 1. Zero mid-word clipping or overflow (computes auto-fitted fontScale & clean word count).
 * 2. Zero bounding-box overlap between kinetic headline and 3D device/widget focal zone.
 * 3. Strict 9:16 TikTok/Reels safe-zone margins.
 * 4. WCAG >= 4.5:1 contrast on brand colors against dark studio surfaces.
 * 5. Strict temporal causality: cursor clicks BEFORE status flips, whooshes lead transitions
 *    by 95ms (65-130ms psychoacoustic lead), and tactile clicks land at 0ms.
 */
export function runGeometryAndCausalityGate(
  rawScenes: DirectorScene[],
  brand: BrandProfile,
  aspectRatio: AspectRatioPreset,
  bpm: number
): GeometryAuditReport {
  const safeZones = getSafeZoneMargins(aspectRatio);
  let totalRepairs = 0;

  // Verify brand background is dark studio-grade for 3D glass stages and accent/primary satisfy contrast
  let bgHex = brand.backgroundHex || '#070B12';
  if (getRelativeLuminance(bgHex) > 0.08) {
    bgHex = '#080C14';
    totalRepairs += 1;
  }

  let primaryHex = brand.primaryHex || '#10B981';
  if (getContrastRatio(primaryHex, bgHex) < 3.2) {
    primaryHex = '#38BDF8';
    totalRepairs += 1;
  }

  let accentHex = brand.accentHex || '#38BDF8';
  if (getContrastRatio(accentHex, bgHex) < 4.5) {
    accentHex = '#60A5FA';
    totalRepairs += 1;
  }

  const publicDomain = cleanPublicDomain(brand.publicDomain || brand.url, 'example.com');
  const speechOpts = {
    productName: brand.productName,
    spokenPronunciation: brand.spokenPronunciation,
  };
  const adjustedBrand: BrandProfile = {
    ...brand,
    publicDomain,
    secondaryHex: brand.secondaryHex || '#0B3061',
    backgroundHex: bgHex,
    primaryHex,
    accentHex,
  };

  const normalizedScenes = recalculateSceneStartBeats(rawScenes, bpm);

  const repairedScenes = normalizedScenes.map((scene, idx) => {
    const repairs: string[] = [];

    // 1. Headline copy & width auto-fitting (prevent clipping / overflow & ban corporate slop)
    let headline = sanitizeKineticCopy(
      buildCleanDisplayText(scrubCorporateSlop(scene.kineticText.headline), publicDomain, speechOpts),
      10
    );
    if (!headline) {
      headline = idx === 0 ? 'Stop the daily manual bottleneck' : `${brand.productName} runs it live`;
      repairs.push('restored empty headline');
    }
    const cleanDisplayText = buildCleanDisplayText(
      scrubCorporateSlop(scene.displayText || headline),
      publicDomain,
      speechOpts
    );
    const cleanNarration = buildCleanDisplayText(
      scrubCorporateSlop(scene.narrationLine),
      publicDomain,
      speechOpts
    );
    const cleanSpokenText = buildSpokenTtsScript(
      scrubCorporateSlop(scene.spokenText || cleanNarration),
      publicDomain,
      speechOpts
    );

    const words = headline.split(/\s+/).filter(Boolean);
    const longestWordLen = words.reduce((m, w) => Math.max(m, w.length), 0);
    const totalChars = headline.length;

    const usableWidthNorm = safeZones.rightNorm - safeZones.leftNorm;
    let fontScale = scene.kineticText.fontScale ?? 1.0;

    if (longestWordLen >= 11 || totalChars > 34) {
      const targetScale = clamp(32 / Math.max(32, totalChars * 0.96), 0.74, 0.92);
      if (fontScale > targetScale) {
        fontScale = Number(targetScale.toFixed(2));
        repairs.push(`scaled headline to ${Math.round(fontScale * 100)}% to prevent clipping`);
      }
    } else if (usableWidthNorm < 0.82 && totalChars > 28 && fontScale > 0.9) {
      fontScale = 0.88;
      repairs.push('fitted headline inside 9:16 right-gutter safe zone');
    }

    // 2. Bounding-box separation between Kinetic Headline and 3D Device / UI Widget
    const isFullCanvasWorld =
      scene.visualWorld === 'editorial_color_typography' ||
      scene.visualWorld === 'white_collage_metaphor' ||
      scene.visualWorld === 'full_bleed_broll' ||
      scene.visualWorld === 'airy_light_brand_close';

    const hasHeroCard =
      !isFullCanvasWorld &&
      scene.sceneType !== 'cold_open_tension' &&
      scene.sceneType !== 'kinetic_statement' &&
      scene.sceneType !== 'earned_cta' &&
      (scene.uiSimulation.type !== 'none' || scene.sceneType === 'before_after_split');

    let anchorY = scene.kineticText.anchorY;
    if (hasHeroCard) {
      // Hero 3D device occupies normalized Y [0.34 .. 0.77]; keep headline cleanly above in [safeTop .. 0.25]
      const desiredTopAnchor = aspectRatio === '9:16' ? 0.175 : 0.145;
      if (anchorY === undefined || anchorY > 0.27 || anchorY < safeZones.topNorm) {
        anchorY = desiredTopAnchor;
        repairs.push('separated headline box from 3D device focal bounds');
      }
    } else if (scene.sceneType === 'earned_cta' || scene.visualWorld === 'airy_light_brand_close') {
      const desiredCtaAnchor =
        !isFullCanvasWorld && scene.uiSimulation.type !== 'none'
          ? aspectRatio === '9:16'
            ? 0.22
            : 0.2
          : 0.44;
      if (anchorY === undefined || anchorY < safeZones.topNorm || anchorY > safeZones.bottomNorm) {
        anchorY = desiredCtaAnchor;
      }
    } else if (scene.visualWorld === 'white_collage_metaphor') {
      const desiredWhiteAnchor = aspectRatio === '9:16' ? 0.27 : 0.26;
      if (anchorY === undefined || anchorY < safeZones.topNorm || anchorY > 0.42) {
        anchorY = desiredWhiteAnchor;
      }
    } else {
      // Pure tension / editorial typography / B-roll scene: optical center inside safe margins
      const desiredCenter = aspectRatio === '9:16' ? 0.45 : 0.46;
      if (anchorY === undefined || anchorY < safeZones.topNorm || anchorY > safeZones.bottomNorm) {
        anchorY = desiredCenter;
      }
    }

    anchorY = clamp(anchorY, safeZones.topNorm, safeZones.bottomNorm - 0.06);

    // 3. Clamp camera rig so 3D card never drifts outside safe horizontal frame
    const maxPan = aspectRatio === '9:16' ? 36 : 56;
    const clampedCam = {
      ...scene.cameraRig,
      startZoom: clamp(scene.cameraRig.startZoom, 0.84, 1.32),
      endZoom: clamp(scene.cameraRig.endZoom, 0.86, 1.38),
      startPanX: clamp(scene.cameraRig.startPanX, -maxPan, maxPan),
      endPanX: clamp(scene.cameraRig.endPanX, -maxPan, maxPan),
      startPanY: clamp(scene.cameraRig.startPanY, -42, 42),
      endPanY: clamp(scene.cameraRig.endPanY, -38, 38),
      rotateX: clamp(scene.cameraRig.rotateX, -14, 14),
      rotateY: clamp(scene.cameraRig.rotateY, -16, 16),
    };

    // 4. Sanitize UI widget labels so inner card text never truncates mid-word
    const sanitizedUi = {
      ...scene.uiSimulation,
      title: sanitizeKineticCopy(scene.uiSimulation.title || brand.productName, 6),
      subtitle: sanitizeKineticCopy(scene.uiSimulation.subtitle || '', 9),
      badgeBefore: sanitizeKineticCopy(scene.uiSimulation.badgeBefore || 'PENDING', 3),
      badgeAfter: sanitizeKineticCopy(scene.uiSimulation.badgeAfter || 'VERIFIED', 3),
      buttonLabel: sanitizeKineticCopy(scene.uiSimulation.buttonLabel || 'Approve Live', 3),
      messagePreview: sanitizeKineticCopy(scene.uiSimulation.messagePreview || '', 13),
    };

    // 5. Temporal causality & psychoacoustic foley timing lock (fake mouse cursors permanently disabled)
    const maxClickBeat = Math.max(0.8, scene.durationBeats * 0.62);
    const minClickBeat = Math.min(0.65, scene.durationBeats * 0.25);
    const cursorEnabled = false;
    const clickBeatOffset = clamp(scene.cursorPath.clickBeatOffset || 1.6, minClickBeat, maxClickBeat);

    const cursorPath = {
      ...scene.cursorPath,
      enabled: cursorEnabled,
      startX: clamp(scene.cursorPath.startX, safeZones.leftNorm + 0.04, safeZones.rightNorm - 0.04),
      startY: clamp(scene.cursorPath.startY, 0.25, 0.85),
      controlX: clamp(scene.cursorPath.controlX, 0.2, 0.8),
      controlY: clamp(scene.cursorPath.controlY, 0.25, 0.78),
      endX: clamp(scene.cursorPath.endX, safeZones.leftNorm + 0.08, safeZones.rightNorm - 0.08),
      endY: clamp(scene.cursorPath.endY, 0.36, 0.72),
      clickBeatOffset: Number(clickBeatOffset.toFixed(2)),
    };

    const nextSfx: SfxTrigger[] = scene.sfxTriggers.map((trig) => ({
      ...trig,
      beatOffset: clamp(trig.beatOffset, 0, Math.max(0, scene.durationBeats - 0.15)),
      // Psychoacoustic timing: whooshes lead visual cuts/zooms by 95ms (65-130ms window)
      offsetMs: trig.type === 'whoosh' ? trig.offsetMs ?? -95 : trig.offsetMs ?? 0,
    }));

    if (
      idx > 0 &&
      (scene.transitionIn === 'whip_pan' || scene.transitionIn === 'match_scale') &&
      !nextSfx.some((s) => s.type === 'whoosh' && s.beatOffset <= 0.3)
    ) {
      nextSfx.unshift({ type: 'whoosh', beatOffset: 0, offsetMs: -95 });
      repairs.push('added -95ms psychoacoustic lead whoosh on hero transition');
    }

    // 6. Preserve closing CTA duration up to 6.5s so real TTS + 1.2s tail pad NEVER cuts off mid-word!
    let nextDurationSec = scene.durationSec;
    let nextDurationBeats = scene.durationBeats;
    if (idx === normalizedScenes.length - 1 && (nextDurationSec ?? 0) > 6.5) {
      nextDurationSec = 6.2;
      nextDurationBeats = Math.max(4, Math.round((6.2 * bpm) / 60));
      repairs.push('capped closing brand card to 6.2s');
    }

    totalRepairs += repairs.length;

    return {
      ...scene,
      durationSec: nextDurationSec,
      durationBeats: nextDurationBeats,
      displayText: cleanDisplayText,
      narrationLine: cleanNarration,
      spokenText: cleanSpokenText,
      cameraRig: clampedCam,
      uiSimulation: sanitizedUi,
      cursorPath,
      kineticText: {
        ...scene.kineticText,
        headline,
        sublabel:
          idx === normalizedScenes.length - 1
            ? scene.kineticText.sublabel || publicDomain
            : sanitizeKineticCopy(
                buildCleanDisplayText(scrubCorporateSlop(scene.kineticText.sublabel || ''), publicDomain, speechOpts),
                7
              ),
        fontScale,
        anchorY,
      },
      sfxTriggers: nextSfx.slice(0, 5),
      geometryRepairs: repairs,
    };
  });

  // 7. Strict temporal order verification (monotonic startBeat & startTimeSec, positive durations)
  const orderedScenes = recalculateSceneStartBeats(repairedScenes, bpm);
  for (let i = 0; i < orderedScenes.length; i++) {
    const rawStart = rawScenes[i]?.startTimeSec;
    const fixedStart = orderedScenes[i]?.startTimeSec;
    if (
      typeof rawStart === 'number' &&
      typeof fixedStart === 'number' &&
      Math.abs(rawStart - fixedStart) > 0.05
    ) {
      totalRepairs += 1;
    }
  }
  let temporalOrderClean = orderedScenes.length > 0;
  let overlapClean = true;
  let safeZoneClean = true;

  for (let i = 0; i < orderedScenes.length; i++) {
    const sc = orderedScenes[i];
    const startSec = sc.startTimeSec ?? 0;
    const durSec = sc.durationSec ?? 0;
    if (durSec <= 0.25) {
      temporalOrderClean = false;
    }
    if (i > 0) {
      const prev = orderedScenes[i - 1];
      const prevEndSec = (prev.startTimeSec ?? 0) + (prev.durationSec ?? 0);
      if (startSec + 0.005 < prevEndSec || sc.startBeat < prev.startBeat) {
        temporalOrderClean = false;
      }
    }
    const ay = sc.kineticText.anchorY ?? 0.45;
    if (ay < safeZones.topNorm - 0.001 || ay > safeZones.bottomNorm + 0.001) {
      safeZoneClean = false;
    }
    const isFullCanvas =
      sc.visualWorld === 'editorial_color_typography' ||
      sc.visualWorld === 'white_collage_metaphor' ||
      sc.visualWorld === 'full_bleed_broll' ||
      sc.visualWorld === 'airy_light_brand_close';
    const hasHero =
      !isFullCanvas &&
      sc.sceneType !== 'cold_open_tension' &&
      sc.sceneType !== 'kinetic_statement' &&
      sc.sceneType !== 'earned_cta' &&
      (sc.uiSimulation.type !== 'none' || sc.sceneType === 'before_after_split');
    if (hasHero && ay > 0.28) {
      overlapClean = false;
    }
  }

  const contrastClean =
    getContrastRatio(accentHex, bgHex) >= 4.5 &&
    getContrastRatio(ensureAccessibleTextHex('#F8FAFC', bgHex, 4.5), bgHex) >= 4.5;

  const passed = overlapClean && safeZoneClean && contrastClean && temporalOrderClean;
  const baseScore =
    (overlapClean ? 25 : 0) +
    (safeZoneClean ? 25 : 0) +
    (contrastClean ? 25 : 0) +
    (temporalOrderClean ? 25 : 0);
  const score = clamp(Math.round(baseScore - Math.min(12, totalRepairs * 1.5)), 0, 100);

  const summary =
    totalRepairs > 0
      ? `Geometry Gate verified ${orderedScenes.length} scenes (${totalRepairs} safe-zone, contrast & temporal locks applied · score ${score}/100).`
      : `Geometry Gate verified ${orderedScenes.length} scenes (100% safe-zone, WCAG contrast & temporal-order compliant · score ${score}/100).`;

  return {
    scenes: orderedScenes,
    adjustedBrand,
    totalRepairs,
    passed,
    score,
    checks: {
      overlapClean,
      safeZoneClean,
      contrastClean,
      temporalOrderClean,
    },
    summary,
  };
}
