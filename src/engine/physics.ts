export interface SpringParams {
  frame: number;
  fps: number;
  stiffness?: number;
  damping?: number;
  mass?: number;
}

/**
 * Closed-form analytical damped harmonic oscillator solver.
 * Evaluates frame N in O(1) with zero sequential state accumulation,
 * guaranteeing 100% deterministic scrubbing and WebCodecs export parity.
 */
export function spring({
  frame,
  fps,
  stiffness = 190,
  damping = 24,
  mass = 1,
}: SpringParams): number {
  if (frame <= 0 || fps <= 0) return 0;

  const t = frame / fps;
  const m = Math.max(0.05, mass);
  const k = Math.max(1, stiffness);
  const c = Math.max(0.1, damping);

  const omega0 = Math.sqrt(k / m);
  const zeta = c / (2 * Math.sqrt(k * m));

  if (zeta < 1 - 1e-5) {
    const omegaD = omega0 * Math.sqrt(1 - zeta * zeta);
    const envelope = Math.exp(-zeta * omega0 * t);
    const value =
      1 -
      envelope *
        (Math.cos(omegaD * t) + ((zeta * omega0) / omegaD) * Math.sin(omegaD * t));
    return Math.abs(1 - value) < 1e-4 && t > 0.35 ? 1 : value;
  }

  if (Math.abs(zeta - 1) <= 1e-5) {
    const envelope = Math.exp(-omega0 * t);
    return 1 - envelope * (1 + omega0 * t);
  }

  const rootTerm = Math.sqrt(zeta * zeta - 1);
  const r1 = -omega0 * (zeta - rootTerm);
  const r2 = -omega0 * (zeta + rootTerm);
  return 1 - (r2 * Math.exp(r1 * t) - r1 * Math.exp(r2 * t)) / (r2 - r1);
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function interpolate(
  value: number,
  inputRange: [number, number],
  outputRange: [number, number],
  shouldClamp = true
): number {
  const [inMin, inMax] = inputRange;
  const [outMin, outMax] = outputRange;
  if (Math.abs(inMax - inMin) < 1e-9) return outMin;
  let t = (value - inMin) / (inMax - inMin);
  if (shouldClamp) {
    t = clamp(t, 0, 1);
  }
  return lerp(outMin, outMax, t);
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0 || 1), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Motionmaxxing decelerate-in curve: fast high-energy launch that locks cleanly
 * into position within ~10 frames at 30fps / ~20 frames at 60fps (0.33s).
 */
export function decelerateIn(progress: number): number {
  const t = clamp(progress, 0, 1);
  return 1 - Math.pow(1 - t, 3.8);
}

/**
 * Motionmaxxing accelerate-out curve: crisp departure into whip/scale cuts.
 */
export function accelerateOut(progress: number): number {
  const t = clamp(progress, 0, 1);
  return Math.pow(t, 2.5);
}

/**
 * Motionmaxxing hero card arrival: NEVER scales up from 0%.
 * Snaps in from slight oversize (default 1.06 -> 1.0) in 10 frames @ 30fps / 20 frames @ 60fps.
 */
export function oversizeArrival(
  localFrame: number,
  fps: number,
  initialScale = 1.06
): { scale: number; opacity: number; yOffsetNorm: number } {
  const safeFps = Math.max(24, fps);
  const arrivalWindowFrames = Math.max(1, Math.round(safeFps * (10 / 30)));
  const rawProgress = clamp(localFrame / arrivalWindowFrames, 0, 1);
  const decel = decelerateIn(rawProgress);
  const springSettle = spring({
    frame: localFrame,
    fps: safeFps,
    stiffness: 340,
    damping: 32,
    mass: 0.85,
  });

  const blended = clamp(decel * 0.72 + springSettle * 0.28, 0, 1.02);
  const scale = lerp(initialScale, 1.0, blended);
  const opacity = clamp(decelerateIn(clamp(localFrame / Math.max(1, arrivalWindowFrames * 0.45), 0, 1)), 0, 1);
  const yOffsetNorm = lerp(0.024, 0, decel);

  return { scale, opacity, yOffsetNorm };
}

/**
 * Continuous non-repeating organic 3D camera micro-drift so zero frames ever freeze.
 */
export function cameraMicroDrift(
  timeSec: number,
  sceneSeed = 0
): {
  driftX: number;
  driftY: number;
  driftZ: number;
  pitchRad: number;
  yawRad: number;
} {
  const phase = sceneSeed * 1.713;
  const driftX = Math.sin(timeSec * 0.95 + phase) * 0.045 + Math.cos(timeSec * 0.43 + phase) * 0.02;
  const driftY = Math.cos(timeSec * 0.82 + phase * 0.7) * 0.038 + Math.sin(timeSec * 0.37) * 0.015;
  const driftZ = Math.sin(timeSec * 0.64 + phase * 1.3) * 0.055;
  const pitchRad = Math.sin(timeSec * 0.78 + phase) * 0.014;
  const yawRad = Math.cos(timeSec * 0.68 + phase * 1.1) * 0.018;
  return { driftX, driftY, driftZ, pitchRad, yawRad };
}

export function quadraticBezierPoint(
  t: number,
  p0: { x: number; y: number },
  p1: { x: number; y: number },
  p2: { x: number; y: number }
): { x: number; y: number } {
  const u = clamp(t, 0, 1);
  const inv = 1 - u;
  return {
    x: inv * inv * p0.x + 2 * inv * u * p1.x + u * u * p2.x,
    y: inv * inv * p0.y + 2 * inv * u * p1.y + u * u * p2.y,
  };
}

export function hexToRgbNormalized(hex: string): [number, number, number] {
  const clean = (hex || '#3B82F6').replace('#', '').trim();
  const expanded =
    clean.length === 3
      ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
      : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(expanded, 16);
  if (Number.isNaN(num)) return [0.23, 0.51, 0.96];
  return [
    ((num >> 16) & 255) / 255,
    ((num >> 8) & 255) / 255,
    (num & 255) / 255,
  ];
}

export function hexToRgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgbNormalized(hex);
  return `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${clamp(alpha, 0, 1)})`;
}
