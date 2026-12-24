import test from 'node:test';
import assert from 'node:assert/strict';
import {
  spring,
  quadraticBezierPoint,
  interpolate,
  oversizeArrival,
  cameraMicroDrift,
} from './physics';
import {
  estimateReadingWordTimings,
  findActiveWordIndex,
  getTotalDurationSec,
  getTotalFrames,
  resolveSceneAtFrame,
  sanitizeKineticCopy,
  validateAndApplyScenesJson,
} from './timeline';
import {
  ensureAccessibleTextHex,
  getContrastRatio,
  getSafeZoneMargins,
  runGeometryAndCausalityGate,
} from './geometryGate';
import {
  applySparsePatchesToScenes,
  buildDeterministicFastPatches,
} from './directorPatcher';
import {
  masterStereoPcmToLufs,
  measureTruePeakDbTp,
} from './audioMastering';
import {
  applyVisualDirectionToScenes,
  buildDomainAuthenticComparisonRows,
  buildDomainAuthenticOcrLines,
  computeMusicalDropTimestampSec,
  containsBannedCorporateSlop,
  scrubCorporateSlop,
} from './visualDirection';
import { encodeStereoPcmToWavBase64 } from './audioEngine';
import { resolveLivePreviewDimensions } from './threeMotionStage';
import { buildLightweightLocalStorageBrand } from './brandAssetStorage';
import {
  buildCleanDisplayText,
  buildSpokenTtsScript,
  buildStorySlug,
  cleanPublicDomain,
  sanitizeBrandClosingCopy,
  spokenDomainForVoiceover,
} from './brandUtils';
import { buildReadyToPostSocialKit } from './socialKit';
import { safeParseJson } from '../utils/safeFetchJson';
import {
  DEFAULT_NGURU_STRATEGIST_CONCEPTS,
  INITIAL_BRAND,
  NGURU_OS_PROJECT,
  NGURU_WORKSPACE_PRESET,
} from '../presets/nguruPreset';
import {
  buildLiteralSafeSceneAction,
  buildMicroCutTimelineForSettings,
  buildSingleMultiShotOmniPrompt,
  estimateMediaCost,
  exportWorkspaceJson,
  matchScreenshotByFeatureTag,
  parseImportedWorkspaceJson,
  resolveDurationPreset,
  resolveVisualCasting,
} from './workspaceStore';
import { stripForbiddenCanvasLabel } from './uiTexturePainter';
import type { TargetDurationSec } from '../types/trailer';

test('closed-form damped spring and motionmaxxing oversizeArrival (1.06 -> 1.0) are deterministic', () => {
  const atZero = spring({ frame: 0, fps: 60, stiffness: 180, damping: 14, mass: 1 });
  assert.equal(atZero, 0);

  const midPeak = spring({ frame: 14, fps: 60, stiffness: 180, damping: 12, mass: 1 });
  assert.ok(midPeak > 1.01, `Expected under-damped overshoot > 1.01, got ${midPeak}`);

  // Motionmaxxing: never arrives from 0%; starts at 1.06 and settles to ~1.0 by 20 frames @ 60fps
  const frame0 = oversizeArrival(0, 60, 1.06);
  assert.ok(Math.abs(frame0.scale - 1.06) < 0.001);

  const frame20 = oversizeArrival(20, 60, 1.06);
  assert.ok(Math.abs(frame20.scale - 1.0) < 0.015, `Expected settled ~1.0 at frame 20, got ${frame20.scale}`);
  assert.equal(frame20.opacity, 1);

  // Continuous camera micro-drift never freezes across consecutive frames
  const driftA = cameraMicroDrift(1.0, 2);
  const driftB = cameraMicroDrift(1.5, 2);
  assert.notEqual(driftA.driftX, driftB.driftX);
  assert.notEqual(driftA.driftZ, driftB.driftZ);
});

test('quadratic Bezier cursor path hits start at t=0 and target click point at t=1', () => {
  const p0 = { x: 100, y: 800 };
  const p1 = { x: 400, y: 300 };
  const p2 = { x: 540, y: 960 };

  assert.deepEqual(quadraticBezierPoint(0, p0, p1, p2), p0);
  assert.deepEqual(quadraticBezierPoint(1, p0, p1, p2), p2);
  assert.equal(interpolate(5, [0, 10], [0, 100]), 50);
});

test('kinetic copy sanitizer strips em dashes, en dashes, and underscores and enforces max words', () => {
  const dirty = 'Welcome_to Nguru—fast_school–automation that never sleeps tonight!';
  const cleaned = sanitizeKineticCopy(dirty, 7);
  assert.ok(!cleaned.includes('—'));
  assert.ok(!cleaned.includes('–'));
  assert.ok(!cleaned.includes('_'));
  assert.ok(cleaned.split(' ').length <= 7);
});

test('Inverted Word-Synced Timing & 2.4 words/sec fallback generate monotonic word timestamps', () => {
  const est = estimateReadingWordTimings(
    'Watch unpaid tuition balances drop straight to zero Naira.',
    4.0,
    2.4
  );
  assert.equal(est.wordTimings.length, 9);
  assert.ok(est.durationSec >= 3.5 && est.durationSec <= 4.6);

  for (let i = 1; i < est.wordTimings.length; i++) {
    assert.ok(est.wordTimings[i].startMs > est.wordTimings[i - 1].startMs);
    assert.ok(est.wordTimings[i].endMs > est.wordTimings[i].startMs);
  }

  const activeMid = findActiveWordIndex(est.wordTimings, est.wordTimings[4].startMs + 20);
  assert.equal(activeMid, 4);
});

test('2026 Nguru OS flagship preset runs 13-beat 30s hybrid micro-cuts (1.5s-2.5s body beats), single multi-shot Omni slot 0, zero debug tags or fake cursors', () => {
  const { scenes, format } = NGURU_OS_PROJECT;
  assert.ok(scenes.length >= 12 && scenes.length <= 16, `Expected 12-16 micro-cut beats for 30s preset, got ${scenes.length}`);
  assert.equal(scenes[0].sceneType, 'cold_open_tension');
  assert.equal(scenes[0].visualWorld, 'full_bleed_broll');
  // Canvas renderer MUST strip any studio metadata tag so debug labels never appear on video
  assert.equal(stripForbiddenCanvasLabel(scenes[0].visualTag), '');
  assert.equal(scenes[0].clipSlotIndex, 0);
  const closingScene = scenes[scenes.length - 1];
  assert.equal(closingScene.sceneType, 'earned_cta');
  assert.ok(
    (closingScene.durationSec ?? 0) >= 2.2 && (closingScene.durationSec ?? 0) <= 5.5,
    `Expected closing card in [2.2, 5.5]s, got ${closingScene.durationSec}`
  );

  const totalSec = getTotalDurationSec(scenes, format.bpm);
  assert.ok(totalSec >= 24 && totalSec <= 38, `Expected ~30s runtime, got ${totalSec}`);

  let omniCount = 0;
  for (let i = 0; i < scenes.length; i++) {
    const scene = scenes[i];
    if (scene.visualWorld === 'full_bleed_broll') {
      omniCount += 1;
      assert.equal(scene.clipSlotIndex, 0, 'All Omni beats must slice from single multi-shot slot 0');
    }
    assert.notEqual(scene.transitionIn as string, 'dither_wipe');
    assert.equal(scene.cursorPath.enabled, false, 'Mouse cursors are permanently disabled');
    assert.ok(Array.isArray(scene.wordTimings) && scene.wordTimings.length > 0);
    assert.ok(!/[\u2014\u2013_]/.test(scene.kineticText.headline));
    assert.ok(!/[\u2014\u2013_]/.test(scene.narrationLine));
    assert.ok(!/\bdot\s+org\b/i.test(scene.displayText || scene.kineticText.headline));
    assert.ok(!/en-goo-roo|ngoo-roo/i.test(scene.displayText || scene.kineticText.headline));
    assert.notEqual(scene.motionGraphic?.kind, 'live_kpi_counter');
    assert.notEqual(scene.motionGraphic?.kind, 'problem_vs_solution');
    if (i < scenes.length - 1) {
      assert.ok(
        (scene.durationSec ?? 0) >= 1.5 && (scene.durationSec ?? 0) <= 2.6,
        `Expected body micro-cut ${i + 1} in [1.5, 2.6]s, got ${scene.durationSec}`
      );
    }
  }
  assert.ok(omniCount >= 3, `Expected >= 3 sliced Omni beats, got ${omniCount}`);

  const totalFrames = getTotalFrames(scenes, format.bpm, format.fps);
  assert.ok(totalFrames > 700);
  assert.equal(resolveSceneAtFrame(0, scenes, format.bpm, format.fps).sceneIndex, 0);
  assert.equal(
    resolveSceneAtFrame(totalFrames - 1, scenes, format.bpm, format.fps).sceneIndex,
    scenes.length - 1
  );
});

test('Stage 4A Geometry & Causality Gate enforces 9:16 safe zones, WCAG >= 4.5 contrast, and -95ms whoosh lead', () => {
  const accessible = ensureAccessibleTextHex('#334155', '#090D16', 4.5);
  assert.ok(getContrastRatio(accessible, '#090D16') >= 4.5);

  const brokenScenes = NGURU_OS_PROJECT.scenes.map((s, idx) =>
    idx === 2
      ? {
          ...s,
          sceneType: 'ui_3d_showcase' as const,
          visualWorld: 'light_mode_ui' as const,
          transitionIn: 'match_scale' as const,
          uiSimulation: {
            ...s.uiSimulation,
            type: 'floating_3d_screenshot' as const,
          },
          kineticText: {
            ...s.kineticText,
            headline: 'Extraordinarily complicated reconciliation infrastructure',
            anchorY: 0.55, // Collides directly with 3D device rig!
          },
          sfxTriggers: [],
        }
      : s
  );

  const report = runGeometryAndCausalityGate(
    brokenScenes,
    { ...NGURU_OS_PROJECT.brand, backgroundHex: '#FFFFFF' }, // Invalid bright background
    '9:16',
    124
  );

  assert.ok(report.totalRepairs >= 3);
  assert.equal(report.adjustedBrand.backgroundHex, '#080C14');
  // Headline anchor separated above 3D device rig into 9:16 upper safe zone [0.14 .. 0.27]
  const repairedAnchor = report.scenes[2].kineticText.anchorY!;
  assert.ok(repairedAnchor >= 0.14 && repairedAnchor <= 0.27, `Got anchorY=${repairedAnchor}`);
  // Psychoacoustic -95ms lead whoosh automatically attached to match_scale hero transition
  assert.ok(
    report.scenes[2].sfxTriggers.some((t) => t.type === 'whoosh' && t.offsetMs === -95)
  );
});

test('Conversational Director fast-path & sparse patcher update targeted scenes without wiping timeline', () => {
  const fast = buildDeterministicFastPatches('Make Scene 1 faster', NGURU_OS_PROJECT.scenes, 0);
  assert.ok(fast);
  const patched = applySparsePatchesToScenes(NGURU_OS_PROJECT.scenes, fast.patches, 124, 0);
  assert.ok((patched[0].durationSec ?? 3.1) < (NGURU_OS_PROJECT.scenes[0].durationSec ?? 3.1));
  assert.equal(patched[3].kineticText.headline, NGURU_OS_PROJECT.scenes[3].kineticText.headline);

  // Also check JSON schema validator strips deprecated dither_wipe cleanly
  const raw = JSON.stringify({
    scenes: NGURU_OS_PROJECT.scenes.map((s, idx) =>
      idx === 2 ? { ...s, transitionIn: 'dither_wipe' } : s
    ),
  });
  const validated = validateAndApplyScenesJson(raw, NGURU_OS_PROJECT);
  assert.equal(validated.error, undefined);
  assert.equal(validated.scenes?.[2].transitionIn, 'hard_beat_cut');
});

test('ITU-R BS.1770-4 K-weighted audio master normalizes to ~ -16 LUFS and limits true peak <= -1.0 dBTP', () => {
  const sampleRate = 48000;
  const durationSec = 2.0;
  const n = sampleRate * durationSec;
  const left = new Float32Array(n);
  const right = new Float32Array(n);

  // Quiet -26 dBFS stereo synth tone with transient spike
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    const tone = 0.045 * Math.sin(2 * Math.PI * 220 * t) + 0.03 * Math.sin(2 * Math.PI * 880 * t);
    const transient = i > 24000 && i < 24400 ? 0.65 * Math.sin(2 * Math.PI * 1200 * t) : 0;
    left[i] = tone + transient;
    right[i] = tone * 0.95 + transient;
  }

  const summary = masterStereoPcmToLufs(left, right, sampleRate, -16.0, -1.0);
  assert.ok(
    Math.abs(summary.outputLufs - -16.0) < 1.2,
    `Expected mastered loudness near -16.0 LUFS, got ${summary.outputLufs}`
  );

  const truePeakDb = measureTruePeakDbTp(left, right);
  assert.ok(
    truePeakDb <= -0.99,
    `Expected brickwall true-peak ceiling <= -1.0 dBTP, got ${truePeakDb}`
  );
});

test('Zero-alloc audio master handles 30s 48kHz stereo buffers cleanly within -16 LUFS and -1 dBTP', () => {
  const sampleRate = 48000;
  const n = sampleRate * 30;
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const s = 0.08 * Math.sin((2 * Math.PI * 180 * i) / sampleRate);
    left[i] = i % 12000 === 0 ? 0.9 : s;
    right[i] = i % 12000 === 0 ? -0.9 : s * 0.92;
  }

  const t0 = performance.now();
  const res = masterStereoPcmToLufs(left, right, sampleRate, -16.0, -1.0);
  const elapsedMs = performance.now() - t0;

  assert.ok(Math.abs(res.outputLufs - -16.0) < 1.2, `Expected ~ -16.0 LUFS, got ${res.outputLufs}`);
  assert.ok(res.outputTruePeakDb <= -0.98, `Expected peak <= -1.0 dBTP, got ${res.outputTruePeakDb}`);
  assert.ok(elapsedMs < 1500, `Expected fast mastering (< 1500ms), took ${elapsedMs.toFixed(0)}ms`);
});

test('Corporate Slop Scrubber and Domain-Authentic OCR eliminate robotic cliches and hardcoded physics equations', () => {
  const robotic =
    'Manual sheets slow your operations down significantly, so leverage artificial intelligence that never sleeps to streamline workflow.';
  assert.equal(containsBannedCorporateSlop(robotic), true);

  const cleaned = scrubCorporateSlop(robotic);
  assert.equal(containsBannedCorporateSlop(cleaned), false);
  assert.ok(cleaned.includes('cost you hours every morning'));
  assert.ok(cleaned.includes('quiet daily automation'));

  // Reject legacy physics equations even if passed in existing ocrLines
  const ocrSchool = buildDomainAuthenticOcrLines(NGURU_OS_PROJECT.brand, [
    'Derive terminal velocity formula',
    'State Ohm law equation',
    'Balance redox half equation',
  ]);
  assert.equal(ocrSchool.length, 4);
  for (const line of ocrSchool) {
    assert.ok(!/terminal velocity|ohm law|redox half equation/i.test(line));
  }

  const devBrand = {
    ...NGURU_OS_PROJECT.brand,
    productName: 'EdgeShip Cloud',
    tagline: 'Deploy serverless git APIs in seconds',
    deepContext: 'Zero downtime preview branches and cloud CI deploys for developers',
  };
  const ocrDev = buildDomainAuthenticOcrLines(devBrand);
  assert.ok(ocrDev[0].includes('/api/checkout'));
  const cmpDev = buildDomainAuthenticComparisonRows(devBrand);
  assert.equal(cmpDev.before.length, 3);
  assert.equal(cmpDev.after.length, 3);

  for (const scene of NGURU_OS_PROJECT.scenes) {
    assert.equal(containsBannedCorporateSlop(scene.kineticText.headline), false);
    assert.equal(containsBannedCorporateSlop(scene.narrationLine), false);
    for (const line of scene.uiSimulation.ocrLines || []) {
      assert.ok(!/terminal velocity|ohm law|redox half equation/i.test(line));
    }
  }
});

test('Three Viral Director Modes enforce 2026 3-Layer Hybrid Rhythm (Scene 1 = Omni slot 0, zero debug labels)', () => {
  const luxury = applyVisualDirectionToScenes(
    NGURU_OS_PROJECT.scenes,
    'luxury_editorial',
    NGURU_OS_PROJECT.brand,
    NGURU_OS_PROJECT.format.bpm
  );
  // 2026 Hybrid Rule: Scene 1 is ALWAYS live moving Omni human motion (0-3s hook), and canvas strips debug tags
  assert.equal(luxury[0].visualWorld, 'full_bleed_broll');
  assert.equal(stripForbiddenCanvasLabel(luxury[0].visualTag), '');
  assert.equal(luxury[0].clipSlotIndex, 0);
  assert.ok(luxury.filter((s) => s.visualWorld === 'full_bleed_broll').length >= 2);
  assert.ok(luxury.some((s) => s.visualWorld === 'light_mode_ui' && s.uiSimulation.surfaceTheme === 'light'));
  assert.equal(luxury[luxury.length - 1].visualWorld, 'airy_light_brand_close');
  assert.equal(luxury[luxury.length - 1].editorialTheme?.canvasHex, '#FAF8F5');

  const collage = applyVisualDirectionToScenes(
    NGURU_OS_PROJECT.scenes,
    'kinetic_collage',
    NGURU_OS_PROJECT.brand,
    NGURU_OS_PROJECT.format.bpm
  );
  assert.equal(collage[0].visualWorld, 'full_bleed_broll');
  assert.ok(collage.filter((s) => s.visualWorld === 'full_bleed_broll').length >= 2);
  assert.ok(collage.some((s) => s.visualWorld === 'white_collage_metaphor'));
  assert.ok(collage.some((s) => s.visualWorld === 'light_mode_ui' && s.uiSimulation.surfaceTheme === 'light'));
  assert.equal(collage[collage.length - 1].visualWorld, 'airy_light_brand_close');

  const darkTech = applyVisualDirectionToScenes(
    NGURU_OS_PROJECT.scenes,
    'dark_tech_launch',
    NGURU_OS_PROJECT.brand,
    NGURU_OS_PROJECT.format.bpm
  );
  assert.equal(darkTech[0].visualWorld, 'full_bleed_broll');
  assert.ok(darkTech.some((s) => s.visualWorld === 'dark_3d_glass' && s.uiSimulation.surfaceTheme === 'dark'));

  const dropSec = computeMusicalDropTimestampSec(luxury, NGURU_OS_PROJECT.format.bpm);
  assert.ok(dropSec >= 2.0 && dropSec <= 12.0, `Expected musical drop in [2.0, 12.0]s, got ${dropSec}`);
});

test('encodeStereoPcmToWavBase64 produces valid 16-bit RIFF WAVE payload for Server FFmpeg 1080p export', () => {
  const frames = 240;
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    left[i] = Math.sin((2 * Math.PI * i) / 24) * 0.5;
    right[i] = Math.cos((2 * Math.PI * i) / 24) * 0.5;
  }

  const base64 = encodeStereoPcmToWavBase64(left, right, 48000);
  const bytes = Buffer.from(base64, 'base64');
  assert.equal(bytes.byteLength, 44 + frames * 4);
  assert.equal(bytes.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(bytes.subarray(8, 12).toString('ascii'), 'WAVE');
  assert.equal(bytes.subarray(36, 40).toString('ascii'), 'data');
});

test('safeParseJson catches truncated JSON payloads and HTML gateway pages without throwing Unterminated string exceptions', () => {
  const truncated = '{"ok":true,"unifiedAudioUrl":"/api/media/abc","broken":"unterminated_str';
  const resTruncated = safeParseJson(truncated);
  assert.equal(resTruncated.ok, false);
  if (!resTruncated.ok) {
    assert.ok(resTruncated.error.includes('/api/media'));
  }

  const htmlGateway = '<!DOCTYPE html><html><body>502 Bad Gateway</body></html>';
  const resHtml = safeParseJson(htmlGateway);
  assert.equal(resHtml.ok, false);

  const valid = safeParseJson<{ unifiedAudioUrl: string }>(
    '{"unifiedAudioUrl":"/api/media/vo-123.wav"}'
  );
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.data.unifiedAudioUrl, '/api/media/vo-123.wav');
  }
});

test('Brand Kit domain sanitizer collapses os.nguru.org to clean nguru.org and enforces En-goo-roo voiceover pronunciation', () => {
  assert.equal(cleanPublicDomain('https://os.nguru.org/login'), 'nguru.org');
  assert.equal(cleanPublicDomain('os.nguru.org'), 'nguru.org');
  assert.equal(cleanPublicDomain('https://www.nguru.org'), 'nguru.org');
  assert.equal(spokenDomainForVoiceover('https://os.nguru.org'), 'En-goo-roo dot org');

  const scrubbed = sanitizeBrandClosingCopy(
    'Visit https://os.nguru.org or say os dot nguru dot org today.',
    'https://os.nguru.org'
  );
  assert.ok(!scrubbed.includes('os.nguru.org'));
  assert.ok(!scrubbed.includes('os dot nguru dot org'));
  assert.ok(scrubbed.includes('nguru.org'));
  assert.ok(scrubbed.includes('En-goo-roo dot org'));

  // Verify default Brand Kit colors & clean closing beat
  assert.equal(INITIAL_BRAND.productName, 'Nguru OS');
  assert.equal(INITIAL_BRAND.publicDomain, 'nguru.org');
  assert.equal(INITIAL_BRAND.backgroundHex, '#0A1128');
  assert.equal(INITIAL_BRAND.secondaryHex, '#0B3061');
  assert.equal(INITIAL_BRAND.primaryHex, '#10B981');

  const closingScene = NGURU_OS_PROJECT.scenes[NGURU_OS_PROJECT.scenes.length - 1];
  assert.ok(
    (closingScene.kineticText.sublabel || '').includes('nguru.org'),
    `Expected closing sublabel to contain nguru.org, got "${closingScene.kineticText.sublabel}"`
  );
  assert.ok(
    (closingScene.displayText || closingScene.kineticText.headline).includes('nguru.org') ||
      closingScene.kineticText.sublabel === 'nguru.org'
  );
  assert.ok(!/\bdot\s+org\b/i.test(closingScene.displayText || ''));
  assert.ok(
    (closingScene.spokenText || closingScene.narrationLine).includes('En-goo-roo dot org')
  );
  assert.ok(!closingScene.narrationLine.includes('os dot nguru'));

  // Verify 60 / 25 / 15 Goodwill Content Mix concepts cover all three buckets & strict Nguru OS facts
  assert.ok(DEFAULT_NGURU_STRATEGIST_CONCEPTS.length >= 3);
  const categories = new Set(DEFAULT_NGURU_STRATEGIST_CONCEPTS.map((c) => c.mixCategory));
  assert.ok(categories.has('empathy_60'));
  assert.ok(categories.has('awe_25'));
  assert.ok(categories.has('contrarian_15'));
  for (const concept of DEFAULT_NGURU_STRATEGIST_CONCEPTS) {
    assert.ok(concept.blueprint.scenes.length >= 4);
    const roles = new Set(concept.blueprint.scenes.map((s) => s.beatRole));
    assert.ok(roles.size >= 3, `Expected >= 3 distinct narrative roles, got ${roles.size}`);
    for (const s of concept.blueprint.scenes) {
      assert.equal(containsBannedCorporateSlop(s.displayText || s.narrationLine), false);
    }
  }
});

test('Separate displayText vs spokenText (En-goo-roo Oh-Ess), 9:16 safe zones, Strict Nguru OS Fact Lock, and story slugs', () => {
  // Visual displayText NEVER shows "dot org", "En-goo-roo", "Ngoo-roo", or "os.nguru.org"
  const visual = buildCleanDisplayText(
    'En-goo-roo Oh-Ess keeps fees clear. Visit En-goo-roo dot org or os.nguru.org today.',
    'nguru.org'
  );
  assert.ok(visual.includes('Nguru OS'));
  assert.ok(visual.includes('nguru.org'));
  assert.ok(!/\bdot\s+org\b/i.test(visual));
  assert.ok(!/en-goo-roo|ngoo-roo/i.test(visual));
  assert.ok(!/os\.nguru\.org/i.test(visual));

  // Spoken TTS script turns Nguru OS -> En-goo-roo Oh-Ess and nguru.org -> En-goo-roo dot org (auto-upgrading legacy Ngoo-roo)
  const spoken = buildSpokenTtsScript(
    'Book a demo at nguru.org with Nguru OS. Legacy Ngoo-roo O S upgrades too.',
    'nguru.org'
  );
  assert.ok(spoken.includes('En-goo-roo dot org'));
  assert.ok(spoken.includes('En-goo-roo Oh-Ess'));
  assert.ok(!/ngoo-roo|naguru/i.test(spoken));

  // TikTok / Reels 9:16 safe zones leave 22% bottom and 16% right clearance
  const safe916 = getSafeZoneMargins('9:16');
  assert.equal(safe916.bottomNorm, 0.78);
  assert.equal(safe916.rightNorm, 0.84);

  // Strict Nguru OS Fact Lock bans hallucinated report cards / grading / webhooks / brass bells
  assert.equal(containsBannedCorporateSlop('RECONCILING WEBHOOK STREAM for bursary desk queue'), true);
  assert.equal(containsBannedCorporateSlop('Teachers typing report cards and grading score entry'), true);
  assert.equal(containsBannedCorporateSlop('brass desk bell rings in the hall'), true);
  const cleanedJargon = scrubCorporateSlop('bank webhook with brass desk bell and report cards');
  assert.equal(containsBannedCorporateSlop(cleanedJargon), false);

  // Story slug helper generates clean word-boundary filename-safe slugs
  assert.equal(buildStorySlug('The Paper Circular That Never Made It Home'), 'the-paper-circular-that-never');
});

test('buildReadyToPostSocialKit generates TikTok, Reels, Pinned First Comment, and 3-6 word Cover Headline with clean nguru.org CTA', () => {
  const kit = buildReadyToPostSocialKit(NGURU_OS_PROJECT);
  const coverWords = kit.videoCoverHeadline.trim().split(/\s+/);
  assert.ok(
    coverWords.length >= 3 && coverWords.length <= 6,
    `Expected 3-6 cover words, got "${kit.videoCoverHeadline}"`
  );
  assert.ok(kit.tiktokCaption.includes('nguru.org'));
  assert.ok(kit.tiktokCaption.includes('#'));
  assert.ok(kit.instagramReelsCaption.includes('nguru.org'));
  assert.ok(!kit.tiktokCaption.includes('os.nguru.org'));
  assert.ok(!kit.instagramReelsCaption.includes('os.nguru.org'));
  assert.ok(kit.pinnedFirstComment.endsWith('?'));
});

test('Zero-Crash Mobile Memory helpers cap live preview at 540px short edge and strip inline base64 images from localStorage Brand Kit', () => {
  assert.deepEqual(resolveLivePreviewDimensions('9:16', 540), { width: 540, height: 960 });
  assert.deepEqual(resolveLivePreviewDimensions('16:9', 540), { width: 960, height: 540 });
  assert.deepEqual(resolveLivePreviewDimensions('1:1', 540), { width: 540, height: 540 });

  const heavyBrand = {
    ...INITIAL_BRAND,
    logoUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB',
    cleanedLogoDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB',
    screenshots: [
      { id: 's1', name: 'heavy.png', dataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==', width: 1080, height: 1920 },
      { id: 's2', name: 'asset.jpg', dataUrl: '/api/brand-kit/assets/shot-123.jpg', width: 1080, height: 1920 },
    ],
  };

  const light = buildLightweightLocalStorageBrand(heavyBrand);
  assert.equal(light.productName, 'Nguru OS');
  assert.equal(light.publicDomain, 'nguru.org');
  assert.equal(light.logoUrl, '');
  assert.equal(light.cleanedLogoDataUrl, undefined);
  assert.equal(light.screenshots.length, 1);
  assert.equal(light.screenshots[0].dataUrl, '/api/brand-kit/assets/shot-123.jpg');

  const serverAssetBrand = {
    ...INITIAL_BRAND,
    logoUrl: '/api/brand-kit/assets/logo-abc.png',
    cleanedLogoDataUrl: '/api/brand-kit/assets/logo-clean-abc.png',
  };
  const preserved = buildLightweightLocalStorageBrand(serverAssetBrand);
  assert.equal(preserved.logoUrl, '/api/brand-kit/assets/logo-abc.png');
  assert.equal(preserved.cleanedLogoDataUrl, '/api/brand-kit/assets/logo-clean-abc.png');
});

test('Multi-duration micro-cut scaling (30s-120s), Organic Story vs Product Ad, company-agnostic TTS, strict screenshot matching, and Workspace JSON round-trip', () => {
  // 1. Duration scaling across 30s, 45s, 60s, 90s, 120s
  const durations: TargetDurationSec[] = [30, 45, 60, 90, 120];
  let prevBeats = 0;
  for (const dur of durations) {
    const preset = resolveDurationPreset(dur);
    const scenes = buildMicroCutTimelineForSettings(NGURU_WORKSPACE_PRESET, {
      targetDurationSec: dur,
      contentMode: 'product_showcase',
      narrativeScope: 'full_connected_system',
      hookFramework: 'hidden_cost_reveal',
      visualDirection: 'luxury_editorial',
    });
    assert.equal(scenes.length, preset.recommendedBeats);
    assert.ok(scenes.length > prevBeats, `Expected beat count to scale up for ${dur}s`);
    prevBeats = scenes.length;
    for (let i = 0; i < scenes.length - 1; i++) {
      assert.ok(
        (scenes[i].durationSec ?? 0) >= 1.5 && (scenes[i].durationSec ?? 0) <= 2.7,
        `Beat ${i + 1} for ${dur}s out of micro-cut range: ${scenes[i].durationSec}`
      );
      assert.ok(scenes[i].motionGraphic, `Beat ${i + 1} must carry a zero-black-frame motionGraphic`);
    }
  }

  // 2. Organic Story / Value Mode keeps first ~80% brand-free and ends with custom comment keyword CTA
  const organicScenes = buildMicroCutTimelineForSettings(NGURU_WORKSPACE_PRESET, {
    targetDurationSec: 60,
    contentMode: 'organic_value_story',
    narrativeScope: 'single_pain_deep_dive',
    hookFramework: 'mistake_callout',
    visualDirection: 'luxury_editorial',
    organicCommentKeyword: 'PLAYBOOK',
  });
  const firstEightyCount = Math.floor(organicScenes.length * 0.8);
  for (let i = 0; i < firstEightyCount; i++) {
    assert.equal(Boolean(organicScenes[i].isSoftBrandMention), false);
    assert.ok(
      !organicScenes[i].narrationLine.toLowerCase().includes('nguru'),
      `Organic first 80% beat ${i + 1} should not pitch brand: ${organicScenes[i].narrationLine}`
    );
  }
  const organicClosing = organicScenes[organicScenes.length - 1];
  assert.ok(
    (organicClosing.displayText || '').includes('PLAYBOOK'),
    `Expected Organic closing headline to feature PLAYBOOK keyword, got "${organicClosing.displayText}"`
  );

  // 3. Company-agnostic spoken pronunciation (works for ANY startup, not just Nguru)
  const spokenAcme = buildSpokenTtsScript('Try KoraPay at korapay.io today.', 'korapay.io', {
    productName: 'KoraPay',
    spokenPronunciation: 'Koh-rah Pay',
  });
  assert.ok(spokenAcme.includes('Koh-rah Pay'));
  assert.ok(spokenAcme.includes('Koh-rah Pay dot io') || spokenAcme.includes('korapay dot io'));
  const displayAcme = buildCleanDisplayText(spokenAcme, 'korapay.io', {
    productName: 'KoraPay',
    spokenPronunciation: 'Koh-rah Pay',
  });
  assert.ok(displayAcme.includes('KoraPay'));
  assert.ok(displayAcme.includes('korapay.io'));
  assert.ok(!displayAcme.includes('Koh-rah Pay'));

  // 4. Strict feature-tag screenshot matching prevents wrong screenshots appearing on unrelated features
  const taggedShots = [
    { id: 's1', name: 'fee-dashboard.png', dataUrl: '/api/brand-kit/assets/s1.png', width: 540, height: 960, featureTag: 'fee_billing' },
    { id: 's2', name: 'attendance.png', dataUrl: '/api/brand-kit/assets/s2.png', width: 540, height: 960, featureTag: 'attendance_alerts' },
  ];
  const matchedFee = matchScreenshotByFeatureTag(taggedShots, 'fee_billing', 'Automated fee receipts');
  assert.equal(matchedFee?.screenshot.id, 's1');
  const mismatchedExam = matchScreenshotByFeatureTag(taggedShots, 'exam_prep', 'AI exam question bank');
  assert.equal(mismatchedExam, null, 'Unrelated featureTag must return null instead of wrong screenshot');

  // 5. Workspace JSON Export & Import round-trip (preserving visualCastingAndSetting)
  const exported = exportWorkspaceJson(NGURU_WORKSPACE_PRESET);
  const reimported = parseImportedWorkspaceJson(exported);
  assert.equal(reimported.productName, 'Nguru OS');
  assert.equal(reimported.domain, 'nguru.org');
  assert.equal(reimported.connectedFeaturesList.length, NGURU_WORKSPACE_PRESET.connectedFeaturesList.length);
  assert.equal(reimported.defaultCTAs.commentKeyword, NGURU_WORKSPACE_PRESET.defaultCTAs.commentKeyword);
  assert.ok(
    reimported.visualCastingAndSetting.includes('Nigerian'),
    'Workspace round-trip must preserve mandatory visualCastingAndSetting'
  );
});

test('V5 Cost-Optimized 1-Clip Multi-Shot Omni Engine, Local Casting, Literal Safety, Forbidden Debug Strip, and Zero-Repetition 60s/120s Runtime Lock', () => {
  // 1. Upfront cost estimator keeps 1-clip Omni spend ~70% lower (~$0.75 for 30s-60s, ~$0.88 for 90s-120s)
  const cost60 = estimateMediaCost({ targetDurationSec: 60, useOmniVideo: true, useStudioMusic: true });
  assert.equal(cost60.omniClipCount, 1);
  assert.equal(cost60.omniDurationSec, 10);
  assert.ok(cost60.totalUsd <= 0.85, `Expected <= $0.85 for 60s single-clip Omni, got $${cost60.totalUsd}`);
  assert.ok(cost60.summaryLabel.includes('1 Multi-Shot Omni Clip (10s)'));

  const cost120 = estimateMediaCost({ targetDurationSec: 120, useOmniVideo: true, useStudioMusic: true });
  assert.equal(cost120.omniClipCount, 1);
  assert.equal(cost120.omniDurationSec, 12);
  assert.ok(cost120.totalUsd <= 1.05, `Expected <= $1.05 for 120s single-clip Omni, got $${cost120.totalUsd}`);

  const costStillsOnly = estimateMediaCost({ targetDurationSec: 60, useOmniVideo: false, useStudioMusic: false });
  assert.equal(costStillsOnly.omniClipCount, 0);
  assert.ok(costStillsOnly.totalUsd <= 0.35);

  // 2. Single Multi-Shot Omni prompt enforces 3 shots + Nigerian/West African casting + literal safety
  const casting = resolveVisualCasting(NGURU_WORKSPACE_PRESET);
  assert.ok(casting.includes('Nigerian') && casting.includes('West African'));
  const sampleScenes60 = buildMicroCutTimelineForSettings(NGURU_WORKSPACE_PRESET, {
    targetDurationSec: 60,
    contentMode: 'organic_value_story',
    narrativeScope: 'full_connected_system',
    hookFramework: 'hidden_cost_reveal',
    visualDirection: 'luxury_editorial',
  });
  const multiShotPrompt = buildSingleMultiShotOmniPrompt(NGURU_WORKSPACE_PRESET, sampleScenes60, 10);
  assert.ok(multiShotPrompt.includes('SHOT 1'));
  assert.ok(multiShotPrompt.includes('SHOT 2'));
  assert.ok(multiShotPrompt.includes('SHOT 3'));
  assert.ok(multiShotPrompt.includes('Nigerian'));
  assert.ok(/zero radio studios|never.*radio studio/i.test(multiShotPrompt));

  // 3. Literal-error protection stops "school broadcasts" from becoming a radio studio
  const safeBroadcast = buildLiteralSafeSceneAction(
    'School broadcasts sent to parents in the evening',
    'resolution',
    NGURU_WORKSPACE_PRESET
  );
  assert.ok(safeBroadcast.includes('WhatsApp') || safeBroadcast.includes('SMS'));
  assert.ok(/never a radio station|zero radio/i.test(safeBroadcast));

  // 4. Hard ban on debug/template overlay labels on video canvas
  assert.equal(stripForbiddenCanvasLabel('OMNI LIVE VIDEO'), '');
  assert.equal(stripForbiddenCanvasLabel('EDITORIAL MOTION'), '');
  assert.equal(stripForbiddenCanvasLabel('REAL PHONE UI'), '');
  assert.equal(stripForbiddenCanvasLabel('LIVE BEAT'), '');
  assert.equal(stripForbiddenCanvasLabel('STUDIO MOTION'), '');
  assert.equal(stripForbiddenCanvasLabel('Term Two Reality'), 'Term Two Reality');

  // 5. Non-repeating 60s and 120s runtime lock for BOTH Organic Story and Product Ad
  for (const mode of ['organic_value_story', 'product_showcase'] as const) {
    for (const dur of [60, 120] as const) {
      const preset = resolveDurationPreset(dur);
      assert.equal(preset.omniClips, 1, `Duration ${dur}s must use 1 multi-shot Omni clip`);
      const scenes = buildMicroCutTimelineForSettings(NGURU_WORKSPACE_PRESET, {
        targetDurationSec: dur,
        contentMode: mode,
        narrativeScope: 'full_connected_system',
        hookFramework: 'hidden_cost_reveal',
        visualDirection: 'luxury_editorial',
      });
      assert.equal(scenes.length, preset.recommendedBeats);

      const totalSec = getTotalDurationSec(scenes, 124);
      assert.ok(
        totalSec >= dur * 0.85 && totalSec <= dur * 1.18,
        `Expected ${mode} ${dur}s total runtime near ${dur}s, got ${totalSec.toFixed(1)}s`
      );

      // Zero duplicate headlines across the entire runtime
      const seenHeadlines = new Set<string>();
      for (const s of scenes) {
        const key = (s.displayText || s.kineticText.headline).trim().toLowerCase();
        assert.ok(!seenHeadlines.has(key), `Duplicate beat headline in ${mode} ${dur}s: "${key}"`);
        seenHeadlines.add(key);
        assert.notEqual(s.motionGraphic?.kind, 'live_kpi_counter');
        assert.notEqual(s.motionGraphic?.kind, 'problem_vs_solution');
        if (s.visualWorld === 'full_bleed_broll') {
          assert.equal(s.clipSlotIndex, 0, 'Every Omni cut must reference single multi-shot slot 0');
        }
      }

      // Concrete closing CTA check
      const last = scenes[scenes.length - 1];
      if (mode === 'organic_value_story') {
        assert.ok(
          (last.displayText || '').includes('SYSTEM') || (last.spokenText || '').includes('SYSTEM'),
          `Expected Organic closing CTA to reference SYSTEM keyword, got "${last.displayText}"`
        );
      } else {
        assert.ok(
          (last.spokenText || last.narrationLine).toLowerCase().includes('free trial') ||
            (last.displayText || '').toLowerCase().includes('free trial'),
          `Expected Product Ad closing CTA to include 1-month free trial, got "${last.spokenText}"`
        );
      }
    }
  }
});

