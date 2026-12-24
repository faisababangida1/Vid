import { clamp } from './physics';

interface BiquadCoeffs {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

/**
 * Computes ITU-R BS.1770-4 K-weighting filter coefficients for arbitrary sample rates
 * (48kHz standard export & 44.1kHz browser contexts).
 */
function getKWeightingFilters(sampleRate: number): [BiquadCoeffs, BiquadCoeffs] {
  // Stage 1: High-shelf pre-filter (+4.0 dB @ ~1681.97 Hz, Q = 0.7071)
  const f0Shelf = 1681.974450955533;
  const gainDb = 3.999843853973347;
  const qShelf = 0.7071752369554196;
  const A = Math.pow(10, gainDb / 40);
  const w0s = (2 * Math.PI * f0Shelf) / sampleRate;
  const cosW0s = Math.cos(w0s);
  const sinW0s = Math.sin(w0s);
  const alphaS = (sinW0s / 2) * Math.sqrt((A + 1 / A) * (1 / qShelf - 1) + 2);
  const twoSqrtAAlpha = 2 * Math.sqrt(A) * alphaS;

  const a0s = A + 1 - (A - 1) * cosW0s + twoSqrtAAlpha;
  const stage1: BiquadCoeffs = {
    b0: (A * (A + 1 + (A - 1) * cosW0s + twoSqrtAAlpha)) / a0s,
    b1: (-2 * A * (A - 1 + (A + 1) * cosW0s)) / a0s,
    b2: (A * (A + 1 + (A - 1) * cosW0s - twoSqrtAAlpha)) / a0s,
    a1: (2 * (A - 1 - (A + 1) * cosW0s)) / a0s,
    a2: (A + 1 - (A - 1) * cosW0s - twoSqrtAAlpha) / a0s,
  };

  // Stage 2: RLB High-pass filter (f0 = 38.13547 Hz, Q = 0.5003)
  const f0Hp = 38.13547087602444;
  const qHp = 0.5003270373238773;
  const w0h = (2 * Math.PI * f0Hp) / sampleRate;
  const cosW0h = Math.cos(w0h);
  const sinW0h = Math.sin(w0h);
  const alphaH = sinW0h / (2 * qHp);

  const a0h = 1 + alphaH;
  const stage2: BiquadCoeffs = {
    b0: (1 + cosW0h) / 2 / a0h,
    b1: -(1 + cosW0h) / a0h,
    b2: (1 + cosW0h) / 2 / a0h,
    a1: (-2 * cosW0h) / a0h,
    a2: (1 - alphaH) / a0h,
  };

  return [stage1, stage2];
}

/**
 * Measures integrated loudness in LUFS according to ITU-R BS.1770-4
 * (streaming zero-allocation K-weighted stereo sum + 400ms 75%-overlap blocks +
 * -70 LUFS absolute & -10 LU relative gating).
 */
export function measureIntegratedLufs(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number
): number {
  const n = Math.min(left.length, right.length);
  if (n === 0) return -70;

  const [s1, s2] = getKWeightingFilters(sampleRate);
  const { b0: a_b0, b1: a_b1, b2: a_b2, a1: a_a1, a2: a_a2 } = s1;
  const { b0: b_b0, b1: b_b1, b2: b_b2, a1: b_a1, a2: b_a2 } = s2;

  const hopSamples = Math.max(1, Math.floor(sampleRate * 0.1));
  const blockSamples = hopSamples * 4;

  // Scalar IIR state for L & R across both K-weighting stages (zero heap array copies)
  let l1x1 = 0, l1x2 = 0, l1y1 = 0, l1y2 = 0;
  let l2x1 = 0, l2x2 = 0, l2y1 = 0, l2y2 = 0;
  let r1x1 = 0, r1x2 = 0, r1y1 = 0, r1y2 = 0;
  let r2x1 = 0, r2x2 = 0, r2y1 = 0, r2y2 = 0;

  if (n < blockSamples) {
    let sumEnergy = 0;
    for (let i = 0; i < n; i++) {
      const xl0 = left[i];
      const yl1 = a_b0 * xl0 + a_b1 * l1x1 + a_b2 * l1x2 - a_a1 * l1y1 - a_a2 * l1y2;
      l1x2 = l1x1; l1x1 = xl0; l1y2 = l1y1; l1y1 = yl1;
      const yl2 = b_b0 * yl1 + b_b1 * l2x1 + b_b2 * l2x2 - b_a1 * l2y1 - b_a2 * l2y2;
      l2x2 = l2x1; l2x1 = yl1; l2y2 = l2y1; l2y1 = yl2;

      const xr0 = right[i];
      const yr1 = a_b0 * xr0 + a_b1 * r1x1 + a_b2 * r1x2 - a_a1 * r1y1 - a_a2 * r1y2;
      r1x2 = r1x1; r1x1 = xr0; r1y2 = r1y1; r1y1 = yr1;
      const yr2 = b_b0 * yr1 + b_b1 * r2x1 + b_b2 * r2x2 - b_a1 * r2y1 - b_a2 * r2y2;
      r2x2 = r2x1; r2x1 = yr1; r2y2 = r2y1; r2y1 = yr2;

      sumEnergy += yl2 * yl2 + yr2 * yr2;
    }
    const meanSq = sumEnergy / n;
    return meanSq <= 1e-12 ? -70 : -0.691 + 10 * Math.log10(meanSq);
  }

  const numHops = Math.floor(n / hopSamples);
  const hopMeanSq = new Float64Array(numHops);

  for (let h = 0; h < numHops; h++) {
    const start = h * hopSamples;
    const end = start + hopSamples;
    let sumSq = 0;
    for (let i = start; i < end; i++) {
      const xl0 = left[i];
      const yl1 = a_b0 * xl0 + a_b1 * l1x1 + a_b2 * l1x2 - a_a1 * l1y1 - a_a2 * l1y2;
      l1x2 = l1x1; l1x1 = xl0; l1y2 = l1y1; l1y1 = yl1;
      const yl2 = b_b0 * yl1 + b_b1 * l2x1 + b_b2 * l2x2 - b_a1 * l2y1 - b_a2 * l2y2;
      l2x2 = l2x1; l2x1 = yl1; l2y2 = l2y1; l2y1 = yl2;

      const xr0 = right[i];
      const yr1 = a_b0 * xr0 + a_b1 * r1x1 + a_b2 * r1x2 - a_a1 * r1y1 - a_a2 * r1y2;
      r1x2 = r1x1; r1x1 = xr0; r1y2 = r1y1; r1y1 = yr1;
      const yr2 = b_b0 * yr1 + b_b1 * r2x1 + b_b2 * r2x2 - b_a1 * r2y1 - b_a2 * r2y2;
      r2x2 = r2x1; r2x1 = yr1; r2y2 = r2y1; r2y1 = yr2;

      sumSq += yl2 * yl2 + yr2 * yr2;
    }
    hopMeanSq[h] = sumSq / hopSamples;
  }

  const numBlocks = numHops - 3;
  if (numBlocks <= 0) return -70;

  const absGateLinear = Math.pow(10, (-70 + 0.691) / 10);
  const blockEnergies = new Float64Array(numBlocks);
  let sumAbs = 0;
  let countAbs = 0;

  for (let b = 0; b < numBlocks; b++) {
    const z = 0.25 * (hopMeanSq[b] + hopMeanSq[b + 1] + hopMeanSq[b + 2] + hopMeanSq[b + 3]);
    blockEnergies[b] = z;
    if (z > absGateLinear) {
      sumAbs += z;
      countAbs++;
    }
  }

  if (countAbs === 0) return -70;
  const ungatedLufs = -0.691 + 10 * Math.log10(sumAbs / countAbs);
  const relGateLinear = Math.pow(10, (ungatedLufs - 10 + 0.691) / 10);

  let sumRel = 0;
  let countRel = 0;
  for (let b = 0; b < numBlocks; b++) {
    const z = blockEnergies[b];
    if (z > absGateLinear && z > relGateLinear) {
      sumRel += z;
      countRel++;
    }
  }
  if (countRel === 0) return ungatedLufs;

  return -0.691 + 10 * Math.log10(Math.max(1e-12, sumRel / countRel));
}

/**
 * Measures 2x oversampled true-peak ceiling in dBTP.
 */
export function measureTruePeakDbTp(left: Float32Array, right: Float32Array): number {
  const n = Math.min(left.length, right.length);
  let maxPeak = 1e-9;
  let prevL = 0;
  let prevR = 0;
  for (let i = 0; i < n; i++) {
    const curL = left[i];
    const curR = right[i];
    const al = curL < 0 ? -curL : curL;
    const ar = curR < 0 ? -curR : curR;
    if (al > maxPeak) maxPeak = al;
    if (ar > maxPeak) maxPeak = ar;
    if (i > 0) {
      const midL = 0.5 * (prevL + curL);
      const midR = 0.5 * (prevR + curR);
      const aml = midL < 0 ? -midL : midL;
      const amr = midR < 0 ? -midR : midR;
      if (aml > maxPeak) maxPeak = aml;
      if (amr > maxPeak) maxPeak = amr;
    }
    prevL = curL;
    prevR = curR;
  }
  return 20 * Math.log10(maxPeak);
}

export interface MasteringSummary {
  inputLufs: number;
  outputLufs: number;
  outputTruePeakDb: number;
  appliedGainDb: number;
}

/**
 * Broadcast Social Audio Master:
 * Normalizes integrated stereo loudness to `-16.0 LUFS` (TikTok / Reels / YouTube Shorts
 * sweet spot) and passes audio through a zero-allocation O(n) 2.5ms lookahead brickwall
 * true-peak limiter capped strictly at `-1.0 dBTP`. Mutates `left` and `right` in-place.
 */
export function masterStereoPcmToLufs(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  targetLufs = -16.0,
  ceilingDbTp = -1.0
): MasteringSummary {
  const n = Math.min(left.length, right.length);
  const inputLufs = measureIntegratedLufs(left, right, sampleRate);
  if (n === 0 || inputLufs <= -68) {
    return {
      inputLufs,
      outputLufs: inputLufs,
      outputTruePeakDb: -90,
      appliedGainDb: 0,
    };
  }

  const desiredGainDb = clamp(targetLufs - inputLufs, -18, 18);
  const makeupLinear = Math.pow(10, desiredGainDb / 20);
  const ceilingLinear = Math.pow(10, (ceilingDbTp - 0.04) / 20);

  let maxAbs = 0;
  for (let i = 0; i < n; i++) {
    const l = (left[i] *= makeupLinear);
    const r = (right[i] *= makeupLinear);
    const al = l < 0 ? -l : l;
    const ar = r < 0 ? -r : r;
    if (al > maxAbs) maxAbs = al;
    if (ar > maxAbs) maxAbs = ar;
  }

  const runLookaheadLimiter = () => {
    const lookaheadSamples = Math.max(4, Math.floor(sampleRate * 0.0025));
    const releaseCoeff = Math.exp(-1 / Math.max(1, sampleRate * 0.035));
    const attackCoeff = Math.exp(-1 / Math.max(1, lookaheadSamples * 0.45));

    // Tiny ring-backed monotonic max deque (< 2 KB instead of 6 MB full-buffer array)
    const cap = lookaheadSamples + 2;
    const dqIdx = new Int32Array(cap);
    const dqVal = new Float32Array(cap);
    let head = 0;
    let tail = 0;
    let size = 0;
    let pushCursor = 0;
    let prevRawPushL = 0;
    let prevRawPushR = 0;

    const pushFutureSample = (idx: number) => {
      const curL = left[idx];
      const curR = right[idx];
      const al = curL < 0 ? -curL : curL;
      const ar = curR < 0 ? -curR : curR;
      let p = al > ar ? al : ar;
      if (idx > 0) {
        const ml = 0.5 * (prevRawPushL + curL);
        const mr = 0.5 * (prevRawPushR + curR);
        const aml = ml < 0 ? -ml : ml;
        const amr = mr < 0 ? -mr : mr;
        if (aml > p) p = aml;
        if (amr > p) p = amr;
      }
      prevRawPushL = curL;
      prevRawPushR = curR;

      while (size > 0) {
        const backPos = (tail - 1 + cap) % cap;
        if (dqVal[backPos] <= p) {
          tail = backPos;
          size--;
        } else {
          break;
        }
      }
      dqIdx[tail] = idx;
      dqVal[tail] = p;
      tail = (tail + 1) % cap;
      size++;
    };

    // Prime deque up to initial lookahead window
    const initEnd = Math.min(n, lookaheadSamples);
    while (pushCursor < initEnd) {
      pushFutureSample(pushCursor++);
    }

    let gainReduction = 1.0;
    let curInstAtHead = dqVal[head];

    for (let i = 0; i < n; i++) {
      if (pushCursor < n) {
        pushFutureSample(pushCursor++);
      }
      while (size > 0 && dqIdx[head] < i) {
        head = (head + 1) % cap;
        size--;
      }

      const windowMax = size > 0 ? dqVal[head] : 0;
      const targetGain = windowMax > ceilingLinear ? ceilingLinear / windowMax : 1.0;
      if (targetGain < gainReduction) {
        gainReduction = attackCoeff * gainReduction + (1 - attackCoeff) * targetGain;
      } else {
        gainReduction = releaseCoeff * gainReduction + (1 - releaseCoeff) * targetGain;
      }

      const l = left[i];
      const r = right[i];
      const al = l < 0 ? -l : l;
      const ar = r < 0 ? -r : r;
      curInstAtHead = al > ar ? al : ar;
      const applied = Math.min(
        gainReduction,
        curInstAtHead > ceilingLinear ? ceilingLinear / curInstAtHead : 1.0
      );
      left[i] = l * applied;
      right[i] = r * applied;
    }
  };

  if (maxAbs > ceilingLinear * 0.96) {
    runLookaheadLimiter();
  }

  const midLufs = measureIntegratedLufs(left, right, sampleRate);
  const residualDb = clamp(targetLufs - midLufs, -6, 6);
  if (Math.abs(residualDb) > 0.25) {
    const trimLinear = Math.pow(10, residualDb / 20);
    let postTrimMax = 0;
    for (let i = 0; i < n; i++) {
      const l = (left[i] *= trimLinear);
      const r = (right[i] *= trimLinear);
      const al = l < 0 ? -l : l;
      const ar = r < 0 ? -r : r;
      if (al > postTrimMax) postTrimMax = al;
      if (ar > postTrimMax) postTrimMax = ar;
    }
    if (postTrimMax > ceilingLinear * 0.96) {
      runLookaheadLimiter();
    }
  }

  const outputLufs = measureIntegratedLufs(left, right, sampleRate);
  const outputTruePeakDb = measureTruePeakDbTp(left, right);

  return {
    inputLufs: Number(inputLufs.toFixed(2)),
    outputLufs: Number(outputLufs.toFixed(2)),
    outputTruePeakDb: Number(outputTruePeakDb.toFixed(2)),
    appliedGainDb: Number((desiredGainDb + residualDb).toFixed(2)),
  };
}
