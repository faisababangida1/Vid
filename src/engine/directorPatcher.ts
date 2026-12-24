import type {
  DirectorScene,
  KineticRevealStyle,
  ShaderPreset,
  TransitionType,
  UiSimulationType,
} from '../types/trailer';
import { clamp } from './physics';
import { recalculateSceneStartBeats, sanitizeKineticCopy } from './timeline';

export interface SparseScenePatch {
  sceneIndex: number;
  durationSec?: number;
  transitionIn?: string;
  shaderPreset?: string;
  headline?: string;
  sublabel?: string;
  kineticStyle?: string;
  narrationLine?: string;
  startZoom?: number;
  endZoom?: number;
  rotateX?: number;
  rotateY?: number;
  uiType?: string;
  screenshotIndex?: number;
  uiTitle?: string;
  uiSubtitle?: string;
  zoomEnabled?: boolean;
  zoomX?: number;
  zoomY?: number;
  zoomFactor?: number;
  calloutLabel?: string;
}

const VALID_SHADERS: ShaderPreset[] = [
  'dark_aurora',
  'fluted_glass',
  'paper_grain',
  'god_rays',
  'swirl',
  'mesh_gradient',
  'simplex_noise',
];

const VALID_TRANSITIONS: TransitionType[] = [
  'hard_beat_cut',
  'match_scale',
  'whip_pan',
];

const VALID_UI_TYPES: UiSimulationType[] = [
  'none',
  'live_ledger_counter',
  'whatsapp_alert_pop',
  'status_badge_flip',
  'ocr_handwriting_scan',
  'approval_tap_flow',
  'floating_3d_screenshot',
];

const VALID_KINETIC_STYLES: KineticRevealStyle[] = [
  'scale_down_fade',
  'line_slide_mask',
  'center_pop',
];

export function applySparsePatchesToScenes(
  scenes: DirectorScene[],
  patches: SparseScenePatch[],
  bpm: number,
  screenshotCount: number
): DirectorScene[] {
  if (!Array.isArray(patches) || patches.length === 0) return scenes;

  const cloned = scenes.map((s) => ({
    ...s,
    cameraRig: { ...s.cameraRig },
    uiSimulation: { ...s.uiSimulation },
    cursorPath: { ...s.cursorPath },
    kineticText: { ...s.kineticText },
    zoomTarget: s.zoomTarget ? { ...s.zoomTarget } : undefined,
  }));

  for (const patch of patches) {
    const idx = Number(patch.sceneIndex);
    if (!Number.isInteger(idx) || idx < 0 || idx >= cloned.length) continue;
    const target = cloned[idx];

    if (typeof patch.durationSec === 'number' && Number.isFinite(patch.durationSec)) {
      target.durationSec = clamp(Number(patch.durationSec.toFixed(2)), 1.6, 8.5);
      target.wordTimings = undefined;
    }

    if (patch.transitionIn && VALID_TRANSITIONS.includes(patch.transitionIn as TransitionType)) {
      target.transitionIn = idx === 0 ? 'hard_beat_cut' : (patch.transitionIn as TransitionType);
    }

    if (patch.shaderPreset && VALID_SHADERS.includes(patch.shaderPreset as ShaderPreset)) {
      target.shaderPreset = patch.shaderPreset as ShaderPreset;
    }

    if (typeof patch.headline === 'string' && patch.headline.trim()) {
      target.kineticText.headline = sanitizeKineticCopy(patch.headline, 7);
    }

    if (typeof patch.sublabel === 'string') {
      target.kineticText.sublabel = sanitizeKineticCopy(patch.sublabel, 7);
    }

    if (patch.kineticStyle && VALID_KINETIC_STYLES.includes(patch.kineticStyle as KineticRevealStyle)) {
      target.kineticText.style = patch.kineticStyle as KineticRevealStyle;
    }

    if (typeof patch.narrationLine === 'string' && patch.narrationLine.trim()) {
      target.narrationLine = sanitizeKineticCopy(patch.narrationLine, 26);
      target.wordTimings = undefined;
    }

    if (typeof patch.startZoom === 'number' && Number.isFinite(patch.startZoom)) {
      target.cameraRig.startZoom = clamp(patch.startZoom, 0.84, 1.32);
    }

    if (typeof patch.endZoom === 'number' && Number.isFinite(patch.endZoom)) {
      target.cameraRig.endZoom = clamp(patch.endZoom, 0.86, 1.38);
    }

    if (typeof patch.rotateX === 'number' && Number.isFinite(patch.rotateX)) {
      target.cameraRig.rotateX = clamp(patch.rotateX, -14, 14);
    }

    if (typeof patch.rotateY === 'number' && Number.isFinite(patch.rotateY)) {
      target.cameraRig.rotateY = clamp(patch.rotateY, -16, 16);
    }

    if (patch.uiType && VALID_UI_TYPES.includes(patch.uiType as UiSimulationType)) {
      if (patch.uiType === 'floating_3d_screenshot' && screenshotCount === 0) {
        target.uiSimulation.type = 'status_badge_flip';
      } else {
        target.uiSimulation.type = patch.uiType as UiSimulationType;
      }
    }

    if (typeof patch.screenshotIndex === 'number' && screenshotCount > 0) {
      target.uiSimulation.screenshotIndex = clamp(
        Math.round(patch.screenshotIndex),
        0,
        screenshotCount - 1
      );
    }

    if (typeof patch.uiTitle === 'string' && patch.uiTitle.trim()) {
      target.uiSimulation.title = sanitizeKineticCopy(patch.uiTitle, 6);
    }

    if (typeof patch.uiSubtitle === 'string') {
      target.uiSimulation.subtitle = sanitizeKineticCopy(patch.uiSubtitle, 9);
    }

    if (
      patch.zoomEnabled !== undefined ||
      patch.zoomFactor !== undefined ||
      patch.zoomX !== undefined ||
      patch.zoomY !== undefined ||
      patch.calloutLabel !== undefined
    ) {
      const prevZ = target.zoomTarget || {
        enabled: true,
        x: 0.5,
        y: 0.5,
        zoom: 1.26,
      };
      target.zoomTarget = {
        enabled: patch.zoomEnabled ?? true,
        x: clamp(patch.zoomX ?? prevZ.x, 0.2, 0.8),
        y: clamp(patch.zoomY ?? prevZ.y, 0.2, 0.8),
        zoom: clamp(patch.zoomFactor ?? prevZ.zoom, 1.12, 1.48),
        calloutLabel:
          patch.calloutLabel !== undefined
            ? sanitizeKineticCopy(patch.calloutLabel, 4)
            : prevZ.calloutLabel,
      };
    }
  }

  return recalculateSceneStartBeats(cloned, bpm);
}

/**
 * Instant deterministic local patch interpreter for unambiguous speed/zoom/shader
 * directorial notes (used immediately or as resilient fallback).
 */
export function buildDeterministicFastPatches(
  prompt: string,
  scenes: DirectorScene[],
  screenshotCount: number
): { patches: SparseScenePatch[]; summary: string } | null {
  const lower = prompt.toLowerCase().trim();
  const sceneMatch = lower.match(/scene\s*(\d+)/);
  const explicitSceneIdx = sceneMatch
    ? clamp(parseInt(sceneMatch[1], 10) - 1, 0, scenes.length - 1)
    : null;

  const shotMatch = lower.match(/screenshot\s*(\d+)/);
  if (shotMatch && /zoom|closer|push|focus/.test(lower)) {
    const shotIdx = clamp(parseInt(shotMatch[1], 10) - 1, 0, Math.max(0, screenshotCount - 1));
    let targetSceneIdx = scenes.findIndex(
      (s) =>
        s.uiSimulation.type === 'floating_3d_screenshot' &&
        (s.uiSimulation.screenshotIndex ?? 0) === shotIdx
    );
    if (targetSceneIdx === -1) {
      targetSceneIdx = explicitSceneIdx ?? Math.min(scenes.length - 2, 2);
    }
    return {
      summary: `Zoomed closer into screenshot ${shotIdx + 1} on Scene ${targetSceneIdx + 1}.`,
      patches: [
        {
          sceneIndex: targetSceneIdx,
          ...(screenshotCount > 0
            ? { uiType: 'floating_3d_screenshot', screenshotIndex: shotIdx }
            : {}),
          endZoom: 1.32,
          zoomEnabled: true,
          zoomFactor: 1.38,
        },
      ],
    };
  }

  if (explicitSceneIdx !== null && /\b(faster|shorter|quicker|snappier|tighter)\b/.test(lower)) {
    const currentDur = scenes[explicitSceneIdx].durationSec ?? 3.5;
    const nextDur = clamp(Number((currentDur * 0.74).toFixed(2)), 1.7, 6.0);
    return {
      summary: `Tightened Scene ${explicitSceneIdx + 1} from ${currentDur.toFixed(1)}s to ${nextDur.toFixed(1)}s.`,
      patches: [{ sceneIndex: explicitSceneIdx, durationSec: nextDur }],
    };
  }

  if (explicitSceneIdx !== null && /\b(slower|longer|breathe)\b/.test(lower)) {
    const currentDur = scenes[explicitSceneIdx].durationSec ?? 3.5;
    const nextDur = clamp(Number((currentDur * 1.28).toFixed(2)), 2.2, 7.5);
    return {
      summary: `Extended Scene ${explicitSceneIdx + 1} to ${nextDur.toFixed(1)}s.`,
      patches: [{ sceneIndex: explicitSceneIdx, durationSec: nextDur }],
    };
  }

  if (explicitSceneIdx !== null && /\b(zoom\s*closer|zoom\s*in|closer)\b/.test(lower)) {
    return {
      summary: `Pushed 3D camera dolly closer on Scene ${explicitSceneIdx + 1}.`,
      patches: [
        {
          sceneIndex: explicitSceneIdx,
          endZoom: 1.32,
          zoomEnabled: true,
          zoomFactor: 1.35,
        },
      ],
    };
  }

  if (/fluted\s*glass/.test(lower)) {
    const idx = explicitSceneIdx ?? 0;
    return {
      summary: `Switched Scene ${idx + 1} backdrop to fluted architectural glass.`,
      patches: [{ sceneIndex: idx, shaderPreset: 'fluted_glass' }],
    };
  }

  return null;
}
