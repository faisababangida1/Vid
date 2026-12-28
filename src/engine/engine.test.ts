import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAudienceDiagnosis } from './audienceDiagnosis';
import { describeMicPermissionError } from '../utils/mobileVoiceAudio';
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
import { resolvePersistentVaultState } from '../utils/brandVaultIdb';
import {
  DIRECTOR_VOICE_PRESETS,
  normalizeDirectorVoiceId,
  resolveRequestedVoiceFromMessage,
} from '../utils/directorVoices';
import { CONNECTION_TEST_CACHE_TTL_MS } from '../server/adapters/connectionTester';
import {
  DEFAULT_NGURU_STRATEGIST_CONCEPTS,
  INITIAL_BRAND,
  NGURU_OS_PROJECT,
  NGURU_WORKSPACE_PRESET,
} from '../presets/nguruPreset';
import {
  BLANK_BRAND,
  BLANK_PROJECT,
  BLANK_WORKSPACE,
} from '../presets/blankPreset';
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
import { buildH264ProbeLadder, resolveExportDimensions } from './videoExporter';
import {
  CAMERA_VERBS,
  DEFAULT_STYLE_BIBLE,
  DIRECTIONAL_LIGHTING_PRESETS,
  LENS_FOV_PRESETS,
  type TargetDurationSec,
} from '../types/trailer';
import {
  appendStyleBibleRule,
  isValidCameraVerb,
  isValidDirectionalLightingPreset,
  normalizeStyleBible,
  resolveCameraVerbRig,
  resolveDirectionalLightingPreset,
} from './visualDirection';
import { runBestOfNVlmCritique, saveFixToStyleBible } from './directorPatcher';
import {
  CRAFT_MOTION_GRAMMAR_PREFIX,
  CRAFT_PREFIX_SECTION_ORDER,
  estimateTokenCount,
} from '../server/craftSystemPrefix';
import {
  assertPublicHttpUrl,
  isPrivateOrReservedIp,
  parseAllowedOrigins,
} from '../server/security';
import {
  annotateTimelineRenderModes,
  inferBeatRenderMode,
  inferDirectorIntent,
} from './intentRouter';
import {
  VOYAGE_EMBEDDING_MODEL,
  normalizeVaultHierarchy,
  normalizeYandexPostgresUrl,
  queryIsolatedTasteMemory,
  vaultSelectionToCompanyWorkspace,
} from '../server/adapters/vaultStoreAdapter';
import {
  DEFAULT_YANDEX_S3_BUCKET,
  YANDEX_GATEWAY_SAFE_BYTES,
  YANDEX_S3_ENDPOINT,
  YANDEX_S3_REGION,
  buildS3PresignedGetUrl,
  buildS3SigV4Headers,
  sanitizeS3BucketName,
} from '../server/adapters/storageAdapter';
import { extractReferenceVideoInE2b } from '../server/adapters/e2bAdapter';
import {
  buildBlenderCyclesScript,
  buildColabMcpHeaders,
  consumeColabOAuthState,
  createColabOAuthState,
  normalizeGpuRuntime,
} from '../server/adapters/colabMcpAdapter';
import fs from 'node:fs';
import path from 'node:path';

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

test('safeParseJson reports exact HTTP status, endpoint, and HTML fallback titles without hardcoded /api/media text', () => {
  const truncated = '{"ok":true,"unifiedAudioUrl":"/api/media/abc","broken":"unterminated_str';
  const resTruncated = safeParseJson(truncated, { status: 500, url: '/api/director-chat' });
  assert.equal(resTruncated.ok, false);
  if (!resTruncated.ok) {
    assert.ok(resTruncated.error.includes('HTTP 500'));
    assert.ok(resTruncated.error.includes('/api/director-chat'));
    assert.ok(!resTruncated.error.includes('Network response was interrupted'));
  }

  const htmlGateway = '<!DOCTYPE html><html><head><title>404 Not Found</title></head><body>SPA fallback</body></html>';
  const resHtml = safeParseJson(htmlGateway, { status: 404, url: '/api/connections/test' });
  assert.equal(resHtml.ok, false);
  if (!resHtml.ok) {
    assert.ok(resHtml.error.includes('HTTP 404'));
    assert.ok(resHtml.error.includes('/api/connections/test'));
    assert.ok(resHtml.error.includes('404 Not Found'));
    assert.ok(resHtml.error.includes('/api/*'));
  }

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

test('H.264 WebCodecs probe ladder starts at Level 4.2 (1080x1920 60fps) and steps cleanly down to Level 4.0 (30fps) with zero WebM', () => {
  const ladder60 = buildH264ProbeLadder(1080, 1920, 60, false);
  assert.ok(ladder60.length >= 4);
  assert.equal(ladder60[0].codec, 'avc1.64002a');
  assert.equal(ladder60[0].fps, 60);
  assert.equal(ladder60[1].codec, 'avc1.4d002a');
  assert.equal(ladder60[1].fps, 60);
  assert.ok(
    ladder60.some((e) => e.codec === 'avc1.4d0028' && e.fps === 30),
    'Probe ladder must step down cleanly to H.264 Level 4.0 (avc1.4d0028) at 30fps'
  );
  for (const entry of ladder60) {
    assert.ok(entry.codec.startsWith('avc1.'), `Expected H.264 AVC codec, got ${entry.codec}`);
    assert.equal(entry.config.width % 2, 0);
    assert.equal(entry.config.height % 2, 0);
  }

  const ladder30Mobile = buildH264ProbeLadder(1080, 1920, 30, true);
  assert.equal(ladder30Mobile[0].fps, 30);
  assert.ok(ladder30Mobile.some((e) => e.codec === 'avc1.4d0028'));
});

test('Deterministic Craft System Prefix exceeds 4,096 tokens and preserves strict 4-section caching order', () => {
  const tokens = estimateTokenCount(CRAFT_MOTION_GRAMMAR_PREFIX);
  assert.ok(
    tokens >= 4096,
    `Expected static craft system prefix >= 4096 tokens for implicit caching, got ${tokens}`
  );

  let prevIdx = -1;
  for (const heading of CRAFT_PREFIX_SECTION_ORDER) {
    const idx = CRAFT_MOTION_GRAMMAR_PREFIX.indexOf(heading);
    assert.ok(idx > prevIdx, `Expected section "${heading}" to appear strictly in order (idx=${idx}, prev=${prevIdx})`);
    prevIdx = idx;
  }

  // Verify every single one of the 22 camera verbs and 6 lighting presets is documented in Section 2
  for (const verb of CAMERA_VERBS) {
    assert.ok(
      CRAFT_MOTION_GRAMMAR_PREFIX.includes(`"${verb}"`),
      `Missing camera verb "${verb}" in static prefix`
    );
  }
  for (const preset of Object.keys(DIRECTIONAL_LIGHTING_PRESETS)) {
    assert.ok(
      CRAFT_MOTION_GRAMMAR_PREFIX.includes(`"${preset}"`),
      `Missing lighting preset "${preset}" in static prefix`
    );
  }
});

test('Style Bible optics/lighting presets, 22 camera verbs, M+/M- learned rules, and Best-of-N VLM critique loop work deterministically', async () => {
  assert.equal(CAMERA_VERBS.length, 22);
  assert.equal(Object.keys(DIRECTIONAL_LIGHTING_PRESETS).length, 6);
  assert.deepEqual(
    Object.keys(LENS_FOV_PRESETS).map(Number).sort((a, b) => b - a),
    [84, 47, 29]
  );

  for (const verb of CAMERA_VERBS) {
    assert.equal(isValidCameraVerb(verb), true);
    const { cameraRig } = resolveCameraVerbRig(verb);
    assert.ok(Number.isFinite(cameraRig.startZoom) && Number.isFinite(cameraRig.endZoom));
  }
  assert.equal(isValidCameraVerb('invented_verb'), false);

  for (const key of Object.keys(DIRECTIONAL_LIGHTING_PRESETS)) {
    assert.equal(isValidDirectionalLightingPreset(key), true);
    const presetKey = resolveDirectionalLightingPreset(key);
    assert.equal(presetKey, key);
  }

  // M+/M- learned rule persistence & deduplication
  let bible = normalizeStyleBible({ ...DEFAULT_STYLE_BIBLE, learnedRules: [] });
  bible = appendStyleBibleRule(bible, 'M+', 'Keep Scene 1 headlines under 5 punchy words.');
  bible = saveFixToStyleBible(bible, 'M-', 'Never place callout pills below y=0.78 on 9:16.');
  bible = appendStyleBibleRule(bible, 'M+', 'keep scene 1 headlines under 5 punchy words.'); // duplicate ignored
  assert.equal(bible.learnedRules.length, 2);
  assert.ok(bible.learnedRules.some((r) => r.polarity === 'M+'));
  assert.ok(bible.learnedRules.some((r) => r.polarity === 'M-'));

  // Geometry gate verifies monotonic temporal order & scores cleanly
  const outOfOrderScenes = NGURU_OS_PROJECT.scenes.map((s, idx) =>
    idx === 2 ? { ...s, startTimeSec: 0.2 } : s
  );
  const geom = runGeometryAndCausalityGate(
    outOfOrderScenes,
    NGURU_OS_PROJECT.brand,
    '9:16',
    124
  );
  assert.equal(geom.passed, true);
  assert.equal(geom.checks.temporalOrderClean, true);
  assert.ok(geom.score >= 70 && geom.score <= 100);
  assert.ok(geom.totalRepairs >= 1);

  // Best-of-N VLM Critique runs max 2 passes and retains the highest-scoring revision
  let calls = 0;
  const result = await runBestOfNVlmCritique({
    scenes: NGURU_OS_PROJECT.scenes,
    brand: NGURU_OS_PROJECT.brand,
    aspectRatio: '9:16',
    bpm: 124,
    maxPasses: 2,
    renderContactSheet: async () => 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
    evaluateContactSheet: async (_sheet, _scenes, passIndex) => {
      calls += 1;
      if (passIndex === 1) {
        return {
          approved: false,
          score: 89,
          summary: 'Sharpen Scene 1 camera verb to dolly_push.',
          patches: [{ sceneIndex: 0, cameraVerb: 'dolly_push', lightingPreset: 'golden_rim_right' }],
        };
      }
      // Second pass scores lower — Best-of-N must retain Pass 1's superior revision!
      return {
        approved: false,
        score: 76,
        summary: 'Second pass regressed.',
        patches: [{ sceneIndex: 0, headline: 'Regressed Headline' }],
      };
    },
  });

  assert.equal(calls, 2);
  assert.equal(result.passesRun, 2);
  assert.equal(result.bestScore, 89);
  assert.equal(result.bestScenes[0].cameraVerb, 'dolly_push');
  assert.equal(result.bestScenes[0].lightingPreset, 'golden_rim_right');
  assert.notEqual(result.bestScenes[0].kineticText.headline, 'Regressed Headline');
});

test('Security hardening blocks SSRF localhost/private/metadata/non-http URLs and parses strict CORS allowlists', async () => {
  // Private/reserved IPv4 & IPv6 detection
  assert.equal(isPrivateOrReservedIp('127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('10.0.0.5'), true);
  assert.equal(isPrivateOrReservedIp('172.16.10.1'), true);
  assert.equal(isPrivateOrReservedIp('192.168.1.20'), true);
  assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
  assert.equal(isPrivateOrReservedIp('::1'), true);
  assert.equal(isPrivateOrReservedIp('fc00::1'), true);
  assert.equal(isPrivateOrReservedIp('fe80::1'), true);
  assert.equal(isPrivateOrReservedIp('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('8.8.8.8'), false);

  // Blocked SSRF URLs
  const blockedUrls = [
    'http://localhost:3000/api/health',
    'http://127.0.0.1:3000',
    'http://10.0.0.1/admin',
    'http://172.16.0.1/internal',
    'http://192.168.1.1/router',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]:3000',
    'http://metadata.google.internal/computeMetadata/v1/',
    'file:///etc/passwd',
    'ftp://example.com/secret.txt',
    'javascript:alert(1)',
  ];
  for (const bad of blockedUrls) {
    await assert.rejects(
      () => assertPublicHttpUrl(bad),
      `Expected assertPublicHttpUrl to reject "${bad}"`
    );
  }

  // Strict CORS allowlist parsing
  const origins = parseAllowedOrigins(
    'https://studio.example.com, http://localhost:3000, not-a-url, ftp://bad.example.com'
  );
  assert.equal(origins.size, 2);
  assert.equal(origins.has('https://studio.example.com'), true);
  assert.equal(origins.has('http://localhost:3000'), true);
});

test('Multi-Brand Vault strictly isolates Company -> Sub-Brand -> Product context and M+/M- taste memory', async () => {
  const exampleVaultPath = path.resolve(process.cwd(), 'data/vault.example.json');
  const parsedExample = JSON.parse(fs.readFileSync(exampleVaultPath, 'utf8'));
  const vault = normalizeVaultHierarchy(parsedExample);

  assert.ok(vault.companies.length >= 2);
  assert.ok(vault.products.length >= 2);

  // Query Nguru OS isolated memory — must NEVER contain Acme Cloud / Acme Deploy rules
  const nguruMemory = await queryIsolatedTasteMemory({
    vault,
    companyId: 'co-nguru-edtech',
    subBrandId: 'sb-nguru-schools',
    productId: 'prod-nguru-os',
    queryText: 'classroom lighting and typography rules',
    limit: 6,
  });
  assert.ok(nguruMemory.length >= 1);
  for (const item of nguruMemory) {
    assert.equal(item.companyId, 'co-nguru-edtech');
    assert.equal(item.productId, 'prod-nguru-os');
    assert.ok(!item.lesson.toLowerCase().includes('acme'), 'Nguru memory must never leak Acme rules');
  }

  // Query Acme Deploy isolated memory — must NEVER contain Nguru rules
  const acmeMemory = await queryIsolatedTasteMemory({
    vault,
    companyId: 'co-acme-cloud',
    subBrandId: 'sb-acme-velocity',
    productId: 'prod-acme-deploy',
    queryText: 'kinetic typography and terminal UI motion',
    limit: 6,
  });
  assert.ok(acmeMemory.length >= 1);
  for (const item of acmeMemory) {
    assert.equal(item.companyId, 'co-acme-cloud');
    assert.equal(item.productId, 'prod-acme-deploy');
    assert.ok(!item.lesson.toLowerCase().includes('nguru'), 'Acme memory must never leak Nguru rules');
  }

  // Switching product selection cleanly swaps domain, palette, and StyleBible
  const nguruSel = vaultSelectionToCompanyWorkspace(vault, 'prod-nguru-os');
  const acmeSel = vaultSelectionToCompanyWorkspace(vault, 'prod-acme-deploy');
  assert.equal(nguruSel.workspace.domain, 'nguru.org');
  assert.equal(acmeSel.workspace.domain, 'acmecloud.example');
  assert.notEqual(nguruSel.workspace.primaryHex, acmeSel.workspace.primaryHex);
});

test('Intent Auto-Router infers duration, aspect ratio, per-beat renderMode, surgical edits, and asks <= 2 questions only when vague', () => {
  const defaults = {
    durationSec: 45 as TargetDurationSec,
    aspectRatio: '9:16' as const,
    contentMode: 'organic_value_story' as const,
    visualDirection: 'luxury_editorial' as const,
  };

  // Specific prompt -> zero clarifying questions, auto-routes duration + aspect + renderMode
  const specific = inferDirectorIntent(
    'Create a 60 second YouTube 16:9 product showcase featuring real UI dashboard metrics and cinematic classroom footage.',
    defaults
  );
  assert.equal(specific.targetDurationSec, 60);
  assert.equal(specific.aspectRatio, '16:9');
  assert.equal(specific.intentType, 'create_film');
  assert.equal(specific.clarifyingQuestions.length, 0);

  // Surgical revision prompt -> preserves untouched scenes
  const edit = inferDirectorIntent('Make Scene 2 faster and zoom tighter on the fee tracker.', defaults);
  assert.equal(edit.intentType, 'surgical_edit');
  assert.equal(edit.clarifyingQuestions.length, 0);

  // Ultra-vague prompt -> asks 1-2 short clarifying questions (never > 2)
  const vague = inferDirectorIntent('make a video', defaults);
  assert.equal(vague.intentType, 'clarify');
  assert.ok(vague.clarifyingQuestions.length >= 1 && vague.clarifyingQuestions.length <= 2);

  // Per-beat render mode classification covers all 3 modes cleanly
  const annotated = annotateTimelineRenderModes(NGURU_OS_PROJECT.scenes);
  assert.equal(annotated.length, NGURU_OS_PROJECT.scenes.length);
  for (const scene of annotated) {
    assert.ok(
      scene.renderMode === 'code_motion' ||
        scene.renderMode === 'generative_footage' ||
        scene.renderMode === 'hybrid_layered'
    );
  }
  assert.equal(
    inferBeatRenderMode({
      ...NGURU_OS_PROJECT.scenes[0],
      visualWorld: 'editorial_color_typography',
      brollPrompt: '',
      narrationLine: 'Clean software workflow automation.',
      motionGraphic: {
        kind: 'system_flowchart',
        title: 'Connected Workflow',
      },
    }),
    'code_motion'
  );
});

test('S3 SigV4 signing produces valid AWS4-HMAC-SHA256 headers and E2B URL extractor blocks SSRF targets', async () => {
  const headers = buildS3SigV4Headers({
    method: 'PUT',
    url: new URL('https://storage.yandexcloud.net/demo-bucket/vault/logo.png'),
    region: 'ru-central1',
    accessKeyId: 'YCAJEDEMOKEY123456',
    secretAccessKey: 'YCPDEMOSECRET987654321',
    contentType: 'image/png',
    payload: Buffer.from('test-png-bytes'),
    now: new Date('2026-12-24T12:00:00.000Z'),
  });
  assert.ok(headers.Authorization.startsWith('AWS4-HMAC-SHA256 Credential=YCAJEDEMOKEY123456/20261224/ru-central1/s3/aws4_request'));
  assert.equal(headers['x-amz-date'], '20261224T120000Z');
  assert.ok(headers['x-amz-content-sha256'].length === 64);

  // E2B video extraction must reject cloud metadata / localhost URLs via SSRF guard
  await assert.rejects(
    () => extractReferenceVideoInE2b('http://169.254.169.254/latest/meta-data/'),
    /private|loopback|reserved|metadata|blocked/i
  );
});

test('Google Colab Remote MCP enforces single-use CSRF state, Bearer + X-Goog-User-Project headers, GPU normalization, and Blender Cycles scripts', () => {
  // 1. Wrong nonce fails and invalidates/does not accept forged callback
  const pair1 = createColabOAuthState();
  assert.equal(consumeColabOAuthState(pair1.state, 'wrong-nonce'), false);
  // Single-use: even the right nonce cannot replay after state was consumed
  assert.equal(consumeColabOAuthState(pair1.state, pair1.nonce), false);

  // 2. Valid state + matching nonce succeeds exactly once
  const pair2 = createColabOAuthState();
  assert.equal(consumeColabOAuthState(pair2.state, pair2.nonce), true);
  assert.equal(consumeColabOAuthState(pair2.state, pair2.nonce), false);

  // 3. Headers attach Bearer token and optional X-Goog-User-Project
  const withQuota = buildColabMcpHeaders('ya29.test-token', 'my-billing-proj');
  assert.equal(withQuota.Authorization, 'Bearer ya29.test-token');
  assert.equal(withQuota['X-Goog-User-Project'], 'my-billing-proj');

  const withoutQuota = buildColabMcpHeaders('ya29.test-token', '');
  assert.equal(withoutQuota.Authorization, 'Bearer ya29.test-token');
  assert.equal(withoutQuota['X-Goog-User-Project'], undefined);

  // 4. GPU runtime normalizer supports T4, L4, A100 and falls back safely to L4
  assert.equal(normalizeGpuRuntime('t4'), 'T4');
  assert.equal(normalizeGpuRuntime('L4'), 'L4');
  assert.equal(normalizeGpuRuntime('a100'), 'A100');
  assert.equal(normalizeGpuRuntime('unknown-gpu'), 'L4');

  // 5. Blender Cycles script configures GPU rendering cleanly
  const script = buildBlenderCyclesScript({
    productName: 'Nguru OS',
    primaryHex: '#F4835B',
    gpuRuntime: 'A100',
    samples: 128,
    width: 1080,
    height: 1920,
    fps: 30,
    sceneCount: 6,
  });
  assert.ok(script.includes("scene.render.engine = 'CYCLES'"));
  assert.ok(script.includes("scene.cycles.device = 'GPU'"));
  assert.ok(script.includes('READY_CYCLES_GPU_A100'));
});

test('.env.example hygiene & hardcoded provider defaults keep active/dormant env vars clean and delete duplicate/bloat vars', () => {
  const envExample = fs.readFileSync(path.resolve(process.cwd(), '.env.example'), 'utf8');

  // Active Core Env Vars
  for (const requiredActive of [
    'GEMINI_API_KEY',
    'E2B_API_KEY',
    'NIMBLE_API_KEY',
    'TELNYX_API_KEY',
    'VOYAGE_API_KEY',
    'YANDEX_S3_BUCKET',
    'YANDEX_S3_ACCESS_KEY_ID',
    'YANDEX_S3_SECRET_ACCESS_KEY',
    'YANDEX_DATABASE_URL',
  ]) {
    assert.ok(envExample.includes(requiredActive), `Missing active var ${requiredActive} in .env.example`);
  }

  // Dormant Ready-for-Launch Env Vars
  for (const requiredDormant of [
    'GOOGLE_CLIENT_ID',
    'GOOGLE_CLIENT_SECRET',
    'OAUTH_REDIRECT_URI',
    'COLAB_QUOTA_PROJECT',
    'AUTH0_DOMAIN',
    'AUTH0_AUDIENCE',
  ]) {
    assert.ok(envExample.includes(requiredDormant), `Missing dormant var ${requiredDormant} in .env.example`);
  }

  // Deleted duplicate/unowned providers and removed config-bloat vars MUST NOT appear
  for (const bannedVar of [
    'MONGODB_URI',
    'MONGODB_DB_NAME',
    'RUNWARE_API_KEY',
    'PEXELS_API_KEY',
    'ELEVENLABS_API_KEY',
    'S3_ENDPOINT',
    'S3_REGION',
    'VOYAGE_MODEL',
    'TELNYX_VOICE_ID',
    'ALLOWED_ORIGINS',
    'AUTH0_ORG_ID',
  ]) {
    assert.equal(envExample.includes(bannedVar), false, `Banned/removed env var still present: ${bannedVar}`);
  }

  // Hardcoded clean defaults
  assert.equal(YANDEX_S3_ENDPOINT, 'https://storage.yandexcloud.net');
  assert.equal(YANDEX_S3_REGION, 'ru-central1');
  assert.equal(VOYAGE_EMBEDDING_MODEL, 'voyage-3.5-lite');
});

test('5-persona audience diagnosis returns bounded hook score, drop-off second, 5 distinct personas, and 2 actionable fixes', () => {
  const diag = buildAudienceDiagnosis({
    prompt: 'Make a punchy 25s vertical reel about ending manual fee receipt chaos for school founders.',
    scenes: NGURU_OS_PROJECT.scenes,
    durationSec: 30,
    aspectRatio: '9:16',
    productName: 'Nguru OS',
  });

  assert.ok(diag.hookScorePct >= 48 && diag.hookScorePct <= 96, `Hook score out of bounds: ${diag.hookScorePct}`);
  assert.ok(diag.dropOffSec > 0 && diag.dropOffSec <= 30, `Drop-off second out of bounds: ${diag.dropOffSec}`);
  assert.equal(diag.personas.length, 5);
  const names = new Set(diag.personas.map((p) => p.persona));
  assert.equal(names.size, 5);
  for (const p of diag.personas) {
    assert.ok(p.verdict === 'holds' || p.verdict === 'watch');
    assert.ok(p.reaction.trim().length >= 8);
  }
  assert.equal(diag.topFixes.length, 2);
  for (const fix of diag.topFixes) {
    assert.ok(fix.label.trim().length >= 4);
    assert.ok(fix.actionPrompt.trim().length >= 8);
  }
});

test('Mobile voice mic error mapper produces clear actionable messages for common browser permission states', () => {
  const denied = describeMicPermissionError({ name: 'NotAllowedError' });
  assert.ok(/permission|blocked|allow/i.test(denied));

  const missing = describeMicPermissionError({ name: 'NotFoundError' });
  assert.ok(/no working microphone|no microphone/i.test(missing));

  const insecure = describeMicPermissionError({ name: 'SecurityError' });
  assert.ok(/https/i.test(insecure));

  const noSpeech = describeMicPermissionError('no-speech');
  assert.ok(/hear|heard|voice|closer/i.test(noSpeech));
});

test('Vercel compatibility: vercel.json builds self-contained ESM api/index.mjs via vercel-build with maxDuration 60', () => {
  const vercelCfg = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'vercel.json'), 'utf8')
  ) as {
    buildCommand?: string;
    outputDirectory?: string;
    functions?: Record<string, { maxDuration?: number }>;
    rewrites?: Array<{ source: string; destination: string }>;
  };
  const pkg = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8')
  ) as { scripts?: Record<string, string> };

  assert.equal(vercelCfg.buildCommand, 'npm run vercel-build');
  assert.equal(vercelCfg.outputDirectory, 'dist');
  assert.equal(vercelCfg.functions?.['api/index.mjs']?.maxDuration, 60);
  assert.ok(
    pkg.scripts?.['vercel-build']?.includes('--outfile=api/index.mjs'),
    'package.json must define vercel-build bundling to api/index.mjs'
  );
  assert.equal(fs.existsSync(path.resolve(process.cwd(), 'api/index.ts')), false);
  assert.ok(Array.isArray(vercelCfg.rewrites));
  const apiRewriteIdx = vercelCfg.rewrites!.findIndex(
    (r) => r.source === '/api/(.*)' && r.destination === '/api/index.mjs'
  );
  const spaRewriteIdx = vercelCfg.rewrites!.findIndex(
    (r) => r.source === '/(.*)' && r.destination === '/index.html'
  );
  assert.ok(apiRewriteIdx >= 0, 'vercel.json must rewrite /api/(.*) to /api/index.mjs');
  assert.ok(spaRewriteIdx >= 0, 'vercel.json must rewrite /(.*) to /index.html');
  assert.ok(
    apiRewriteIdx < spaRewriteIdx,
    '/api/(.*) rewrite must appear BEFORE /(.*) SPA fallback'
  );

  const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  assert.ok(serverSrc.includes('export default app'));
  assert.ok(serverSrc.includes('!process.env.VERCEL && !isProd'));
  assert.ok(serverSrc.includes('isDirectEntry'));
});

test('Brand Vault IndexedDB persistence overrides serverless cold-start defaults while honoring newer Yandex PostgreSQL state', () => {
  const baseVault = {
    activeCompanyId: 'co-1',
    activeSubBrandId: 'sb-1',
    activeProductId: 'prod-1',
    companies: [{ id: 'co-1', name: 'Nguru', industry: 'EdTech', defaultRegion: 'Global', createdAt: '2026-01-01T00:00:00.000Z' }],
    subBrands: [{ id: 'sb-1', companyId: 'co-1', name: 'Nguru', voiceTone: 'Warm', primaryHex: '#0F172A', secondaryHex: '#0B3061', accentHex: '#F4835B', backgroundHex: '#111618', fontVibe: INITIAL_BRAND.fontVibe, logoUrl: '' }],
    products: [{
      id: 'prod-1', companyId: 'co-1', subBrandId: 'sb-1', workspaceId: 'ws-1', name: 'Default Product',
      domain: 'nguru.org', url: 'https://nguru.org', tagline: 'Default', audienceProfile: 'Founders',
      visualCastingAndSetting: '',
      corePainPoints: [], connectedFeaturesList: [], realBenefits: [], forbiddenClaims: [], assets: [],
      defaultCTAs: { organicCommentCta: '', commentKeyword: 'SYSTEM', directProductCta: '' },
      styleBible: DEFAULT_STYLE_BIBLE,
      updatedAt: '2026-01-01T00:00:00.000Z',
    }],
    tasteMemory: [],
  };

  const customVault = {
    ...baseVault,
    products: [{ ...baseVault.products[0], name: 'My Saved Brand', updatedAt: '2026-02-01T12:00:00.000Z' }],
  };

  const coldStartResolution = resolvePersistentVaultState(
    { vault: customVault, savedAt: '2026-02-01T12:00:00.000Z', userCustomized: true },
    baseVault,
    'local_json'
  );
  assert.equal(coldStartResolution.source, 'browser_idb');
  assert.equal(coldStartResolution.shouldPushLocalToServer, true);
  assert.equal(coldStartResolution.chosenVault?.products[0].name, 'My Saved Brand');

  const newerCloudVault = {
    ...baseVault,
    products: [{ ...baseVault.products[0], name: 'Yandex Cloud Brand', updatedAt: '2026-03-01T12:00:00.000Z' }],
  };
  const cloudResolution = resolvePersistentVaultState(
    { vault: customVault, savedAt: '2026-02-01T12:00:00.000Z', userCustomized: true },
    newerCloudVault,
    'yandex_postgres'
  );
  assert.equal(cloudResolution.source, 'server_db');
  assert.equal(cloudResolution.shouldPushLocalToServer, false);
  assert.equal(cloudResolution.chosenVault?.products[0].name, 'Yandex Cloud Brand');
});

test('Yandex Postgres URL normalization, S3 bucket trimming, chat intent guard, and mobile 540p 24fps preset', () => {
  const normalized = normalizeYandexPostgresUrl(
    'postgresql://user:pass@rc1a-host.mdb.yandexcloud.net:6432/pulsecut?sslmode=verify-full&sslrootcert=/tmp/ca.pem&target_session_attrs=read-write'
  );
  assert.equal(normalized.connectionString.includes('sslmode='), false);
  assert.equal(normalized.connectionString.includes('sslrootcert='), false);
  assert.equal(normalized.connectionString.includes('target_session_attrs=read-write'), true);
  assert.equal(normalized.disableSsl, false);

  const disabled = normalizeYandexPostgresUrl('postgresql://user:pass@localhost:5432/db?sslmode=disable');
  assert.equal(disabled.connectionString.includes('sslmode='), false);
  assert.equal(disabled.disableSsl, true);

  assert.equal(sanitizeS3BucketName('  /my-yandex-bucket/  '), 'my-yandex-bucket');

  const defaults = {
    durationSec: 30 as TargetDurationSec,
    aspectRatio: '9:16' as const,
    contentMode: 'organic_value_story' as const,
    visualDirection: 'luxury_editorial' as const,
  };
  assert.equal(inferDirectorIntent('hi', defaults).intentType, 'chat');
  assert.equal(inferDirectorIntent('hello there', defaults).intentType, 'chat');
  assert.equal(inferDirectorIntent('what can you do?', defaults).intentType, 'chat');
  assert.equal(
    inferDirectorIntent('make a 25s vertical launch reel for Nguru OS', defaults).intentType,
    'create_film'
  );
  assert.equal(
    inferDirectorIntent('make scene 2 faster', defaults).intentType,
    'surgical_edit'
  );

  const mobileDims = resolveExportDimensions('9:16', 'fast_540p');
  assert.equal(mobileDims.width, 540);
  assert.equal(mobileDims.height, 960);
  assert.equal(mobileDims.fps, 24);
});

test('Blank slate defaults, exact duration & engine intent routing, and clean SigV4 GET headers', () => {
  assert.equal(BLANK_PROJECT.scenes.length, 0);
  assert.equal(BLANK_PROJECT.voiceVolume, 0);
  assert.equal(BLANK_BRAND.productName, '');
  assert.equal(BLANK_BRAND.publicDomain, '');
  assert.equal(BLANK_WORKSPACE.productName, '');

  const defaults = {
    durationSec: 30 as TargetDurationSec,
    aspectRatio: '9:16' as const,
    contentMode: 'product_showcase' as const,
    visualDirection: 'luxury_editorial' as const,
  };

  const twoSec = inferDirectorIntent('make a 2s title card test saying Hello World', defaults);
  assert.equal(twoSec.intentType, 'create_film');
  assert.equal(twoSec.exactDurationSec, 2);
  assert.equal(twoSec.recommendedEngine, 'e2b_code_motion');
  assert.equal(twoSec.wantsNarration, false);

  const sixSecOmni = inferDirectorIntent('create a 6s realistic sunset over ocean clip', defaults);
  assert.equal(sixSecOmni.intentType, 'create_film');
  assert.equal(sixSecOmni.exactDurationSec, 6);
  assert.equal(sixSecOmni.recommendedEngine, 'gemini_omni_flash');
  assert.equal(sixSecOmni.dominantRenderMode, 'generative_footage');

  const hybridPlan = inferDirectorIntent(
    'make a 15s vertical ad with real people and 3D UI dashboard cards',
    defaults
  );
  assert.equal(hybridPlan.exactDurationSec, 15);
  assert.equal(hybridPlan.recommendedEngine, 'hybrid');
  assert.equal(hybridPlan.dominantRenderMode, 'hybrid_layered');

  const getHeaders = buildS3SigV4Headers({
    method: 'GET',
    url: new URL('https://storage.yandexcloud.net/demo-bucket?list-type=2&max-keys=1'),
    region: 'ru-central1',
    accessKeyId: 'YCAJEDEMOKEY1234567890123',
    secretAccessKey: 'YCPDEMOSECRET987654321098765432109876543',
    contentType: 'application/xml',
    payload: Buffer.alloc(0),
    now: new Date('2026-12-26T12:00:00.000Z'),
  });
  assert.equal(getHeaders['Content-Type'], undefined);
  assert.equal(
    Object.keys(getHeaders).some((k) => k.toLowerCase().startsWith('x-amz-checksum-')),
    false
  );
  assert.ok(getHeaders.Authorization.includes('SignedHeaders=host;x-amz-content-sha256;x-amz-date'));
});

test('Director 4-voice selector, natural chat voice switching, and 30s connection test cache', () => {
  assert.equal(DIRECTOR_VOICE_PRESETS.length, 4);
  assert.deepEqual(
    DIRECTOR_VOICE_PRESETS.map((v) => v.id),
    ['Telnyx.Ultra.Clara', 'Telnyx.Ultra.aura', 'gemini_warm', 'gemini_crisp']
  );
  assert.equal(normalizeDirectorVoiceId('aura'), 'Telnyx.Ultra.aura');
  assert.equal(normalizeDirectorVoiceId('Gemini Crisp'), 'gemini_crisp');

  assert.equal(
    resolveRequestedVoiceFromMessage('Can you switch your voice to Aura?', 'Telnyx.Ultra.Clara'),
    'Telnyx.Ultra.aura'
  );
  assert.equal(
    resolveRequestedVoiceFromMessage('Use Gemini Crisp voice please', 'Telnyx.Ultra.Clara'),
    'gemini_crisp'
  );
  assert.equal(
    resolveRequestedVoiceFromMessage('Change your voice', 'Telnyx.Ultra.Clara'),
    'Telnyx.Ultra.aura'
  );
  assert.equal(
    resolveRequestedVoiceFromMessage('Make a 2s title card test saying Hello', 'Telnyx.Ultra.Clara'),
    null
  );

  const defaults = {
    durationSec: 30 as TargetDurationSec,
    aspectRatio: '9:16' as const,
    contentMode: 'product_showcase' as const,
    visualDirection: 'luxury_editorial' as const,
  };
  assert.equal(
    inferDirectorIntent('switch your voice to Aura', defaults).intentType,
    'chat'
  );
  assert.equal(
    inferDirectorIntent('swap voice to Gemini Warm', defaults).intentType,
    'chat'
  );
  assert.equal(CONNECTION_TEST_CACHE_TTL_MS, 30_000);
});

test('Yandex Cloud Serverless Containers: presigned S3 offload, production server, Node 22 Dockerfile, and deploy-yandex.yml workflow', () => {
  assert.equal(DEFAULT_YANDEX_S3_BUCKET, 'nguru-pulsecut-2026');
  assert.ok(YANDEX_GATEWAY_SAFE_BYTES <= 2.5 * 1024 * 1024);

  const presigned = buildS3PresignedGetUrl({
    bucket: DEFAULT_YANDEX_S3_BUCKET,
    objectKey: 'exports/2026-12-27/e2b-export-abcdef.mp4',
    accessKeyId: 'YCAJEDEMOKEY1234567890123',
    secretAccessKey: 'YCPDEMOSECRET987654321098765432109876543',
    expiresInSec: 3600,
    now: new Date('2026-12-27T01:00:00.000Z'),
  });
  const parsed = new URL(presigned);
  assert.equal(parsed.origin, 'https://storage.yandexcloud.net');
  assert.equal(parsed.pathname, '/nguru-pulsecut-2026/exports/2026-12-27/e2b-export-abcdef.mp4');
  assert.equal(parsed.searchParams.get('X-Amz-Algorithm'), 'AWS4-HMAC-SHA256');
  assert.equal(parsed.searchParams.get('X-Amz-Expires'), '3600');
  assert.equal(parsed.searchParams.get('X-Amz-SignedHeaders'), 'host');
  assert.ok((parsed.searchParams.get('X-Amz-Signature') || '').length === 64);
  assert.equal(presigned.includes('YCPDEMOSECRET'), false, 'Presigned URL must never leak secret key');

  const dockerfile = fs.readFileSync(path.resolve(process.cwd(), 'Dockerfile'), 'utf8');
  assert.ok(dockerfile.includes('FROM node:22-slim AS builder'));
  assert.ok(dockerfile.includes('FROM node:22-slim AS runner'));
  assert.ok(dockerfile.includes('ffmpeg'));
  assert.ok(dockerfile.includes('npm run build'));
  assert.ok(dockerfile.includes('ENV NODE_ENV=production'));
  assert.ok(dockerfile.includes('ENV PORT=8080'));
  assert.ok(dockerfile.includes('USER node'));

  const workflow = fs.readFileSync(
    path.resolve(process.cwd(), '.github/workflows/deploy-yandex.yml'),
    'utf8'
  );
  assert.ok(workflow.includes('cr.yandex/crpl29tvqg8ruhff0ua4/pulsecut-studio'));
  assert.ok(workflow.includes('provenance: false'));
  assert.ok(workflow.includes('sbom: false'));
  assert.ok(workflow.includes('platforms: linux/amd64'));
  assert.ok(workflow.includes('yc-actions/yc-sls-container-deploy@v5'));
  assert.ok(workflow.includes('pulsecut-studio'));
  assert.ok(workflow.includes('YC_FOLDER_ID: b1gbs04bam56ocqj87g2'));
  assert.ok(workflow.includes('YC_REGISTRY_ID: crpl29tvqg8ruhff0ua4'));
  assert.ok(workflow.includes('YC_SERVICE_ACCOUNT_ID: ajej5628guutsd3t8fos'));
  assert.ok(workflow.includes('YANDEX_S3_BUCKET: nguru-pulsecut-2026'));
  assert.ok(workflow.includes('revision-cores: 2'));
  assert.ok(workflow.includes('revision-memory: 2Gb'));
  assert.ok(workflow.includes('revision-execution-timeout: 300'));
  assert.ok(
    workflow.includes('revision-env: ${{ steps.validate_env.outputs.revision_env }}'),
    'yc-sls-container-deploy@v5 requires revision-env (not revision-environment)'
  );
  assert.equal(
    /^\s*revision-environment\s*:/m.test(workflow),
    false,
    'Workflow must not pass invalid input revision-environment'
  );
  assert.equal(
    /^\s*public\s*:/m.test(workflow),
    false,
    'Workflow must omit public input so serverless-containers.editor never calls setAccessBindings'
  );
  const referencedSecrets = [
    ...new Set([...workflow.matchAll(/secrets\.([A-Z0-9_]+)/g)].map((m) => m[1])),
  ].sort();
  assert.deepEqual(referencedSecrets, ['APP_ENV', 'YC_SA_JSON_CREDENTIALS']);

  const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  assert.ok(serverSrc.includes("const isProd = process.env.NODE_ENV === 'production'"));
  assert.ok(serverSrc.includes('isProd ? 8080 : 3000'));
  assert.ok(serverSrc.includes("app.listen(port, '0.0.0.0'"));
  assert.ok(serverSrc.includes("res.setHeader('Content-Length', String(buf.byteLength))"));
  assert.ok(serverSrc.includes("res.removeHeader('Transfer-Encoding')"));
  assert.ok(serverSrc.includes('Asset not found:'));
});
