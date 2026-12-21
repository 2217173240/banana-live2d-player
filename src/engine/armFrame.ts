/**
 * Arm swing that stays in the picture.
 *
 * Arms swing around the shoulder (ParamArmL / ParamArmR: negative = inward, positive = outward).
 * Arms drawn close to the canvas edge lose their hands past the frame on an outward swing. With
 * rig.json "armSwing": { "keepInFrame": true }, the outward angle is eased with tanh toward the
 * largest angle at which no art pixel of that arm crosses the canvas edge (or goes further out
 * than it already is at rest), so the arm slows and stops at the edge instead of being cut.
 */

export interface ArmSwingConfig {
  /** Radians at ParamArm = -1 (inward). */
  readonly in: number;
  /** Radians at ParamArm = +1 (outward). */
  readonly out: number;
  readonly keepInFrame: boolean;
}

/** A fitted sleeve is painted at the bottom of the breath. Keep its resting
 * pose at time zero and avoid adding an inward bias to the hand or its cuff.
 * Different frequencies, rather than a time offset, separate the two folds. */
export function sleeveFlutter(time: number, phase: number): number {
  return (
    Math.sin(time * (1.32 + 0.18 * phase)) * 0.056 + Math.sin(time * (0.83 - 0.09 * phase)) * 0.037
  );
}

export function sleeveBreath(breath: number): number {
  return 0.021 * breath;
}

export const DEFAULT_ARM_SWING: ArmSwingConfig = { in: 0.25, out: 0.25, keepInFrame: false };

/**
 * Largest outward rotation (radians, up to maxAngle) around the shoulder that keeps every art
 * point inside the canvas. side 'L' swings outward toward +x (the canvas' right edge), 'R' toward
 * x = 0. Points: [x0, y0, x1, y1, ...] in canvas px at rest.
 */
export function outwardSwingLimit(
  points: ArrayLike<number>,
  pivot: readonly [number, number],
  side: 'L' | 'R',
  canvasWidth: number,
  maxAngle: number
): number {
  if (points.length < 2) return maxAngle;
  const sign = side === 'L' ? 1 : -1;
  // Outermost reach along the swing direction, at rest and at angle a.
  const reach = (a: number) => {
    const c = Math.cos(a),
      s = Math.sin(a);
    let m = -Infinity;
    for (let i = 0; i < points.length; i += 2) {
      const dx = points[i] - pivot[0],
        dy = points[i + 1] - pivot[1];
      // Outward rotation: right arm turns positive, left arm negative (screen y down).
      const x = pivot[0] + dx * c + sign * dy * s;
      m = Math.max(m, sign * x);
    }
    return m;
  };
  const edge = side === 'L' ? canvasWidth : 0;
  const bound = Math.max(sign * edge, reach(0));
  if (reach(maxAngle) <= bound) return maxAngle;
  let lo = 0,
    hi = maxAngle;
  for (let k = 0; k < 40; k++) {
    const mid = (lo + hi) / 2;
    if (reach(mid) <= bound) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** Outward angle a (>= 0) eased so it approaches limit and never passes it. */
export function easeOutward(a: number, limit: number): number {
  if (!(a > 0) || limit === Infinity) return a;
  if (!(limit > 1e-6)) return 0;
  return limit * Math.tanh(a / limit);
}

/** A part's drape weight at (u, v) in its box, bilinear over the drape grid; 0 outside. */
export function sampleDrape(
  d: { cols: number; rows: number; weights: number[] },
  u: number,
  v: number
): number {
  if (!(u >= 0 && u <= 1 && v >= 0 && v <= 1)) return 0;
  const gx = u * d.cols,
    gy = v * d.rows;
  const c0 = Math.min(d.cols - 1, Math.floor(gx)),
    r0 = Math.min(d.rows - 1, Math.floor(gy));
  const fx = gx - c0,
    fy = gy - r0,
    stride = d.cols + 1,
    w = d.weights;
  const top = w[r0 * stride + c0] * (1 - fx) + w[r0 * stride + c0 + 1] * fx;
  const bot = w[(r0 + 1) * stride + c0] * (1 - fx) + w[(r0 + 1) * stride + c0 + 1] * fx;
  return top * (1 - fy) + bot * fy;
}

/** Preserve the measured small swings. When several springs push in the same
 * direction, decelerate before the loose edge can fold into the planted arm. */
export function drapeDrive(input: number): number {
  const d = Math.abs(input) - 0.42;
  return d <= 0 ? input : Math.sign(input) * (0.42 + d / (1 + 1.35 * d));
}

/** Sample a painted drape with a non-negative cubic B-spline. Cache the result at
 * rest: the weights belong to the cloth and do not slide across it as it bends. */
export function bindDrape(
  d: { cols: number; rows: number; weights: number[] },
  uvs: Float32Array
): Float32Array {
  const out = new Float32Array(uvs.length / 2);
  const stride = d.cols + 1;
  // A one-cell falloff in the source becomes a visible corner in the
  // outline of a lifted sleeve. Convolve once in rest space, never on the artwork.
  let weights = d.weights;
  for (const step of [1, stride, 1, stride]) {
    const prev = weights;
    weights = prev.map((v, i) => {
      const k = step === 1 ? i % stride : Math.floor(i / stride);
      const n = step === 1 ? d.cols : d.rows;
      return 0.5 * v + 0.25 * ((k === 0 ? v : prev[i - step]) + (k === n ? v : prev[i + step]));
    });
  }
  const basis = (t: number) => {
    const a = 1 - t;
    return [
      (a * a * a) / 6,
      (4 - 6 * t * t + 3 * t * t * t) / 6,
      (4 - 6 * a * a + 3 * a * a * a) / 6,
      (t * t * t) / 6,
    ];
  };
  for (let i = 0; i < out.length; i++) {
    const x = uvs[2 * i] * d.cols,
      y = uvs[2 * i + 1] * d.rows;
    if (x < 0 || y < 0 || x > d.cols || y > d.rows) continue;
    const c = Math.floor(x),
      r = Math.floor(y);
    const fx = basis(x - c),
      fy = basis(y - r);
    let f = 0;
    for (let b = 0; b < 4; b++) {
      const row = Math.max(0, Math.min(d.rows, r + b - 1)) * stride;
      for (let a = 0; a < 4; a++) {
        const col = Math.max(0, Math.min(d.cols, c + a - 1));
        f += weights[row + col] * fx[a] * fy[b];
      }
    }
    out[i] = Math.min(1, Math.max(0, f));
  }
  return out;
}

/**
 * Synthesizes smooth below-elbow drape weights for back-layer arm sleeves
 * (`ARM_LIMB && isBackLayer && !meta.drape`) so loose cuffs hang naturally
 * without requiring an authored drape map.
 */
export function buildAutoBackSleeveDrapeWeights(
  basePositions: ArrayLike<number>,
  bounds: { readonly y: number; readonly h: number },
  armTopY: number,
  armH: number
): Float32Array {
  const count = basePositions.length / 2;
  const out = new Float32Array(count);
  const bottomY = bounds.y + bounds.h;
  const elbowY = Math.max(bounds.y + 0.22 * bounds.h, armTopY + 0.42 * armH);
  const span = Math.max(1, bottomY - elbowY);
  for (let i = 0; i < count; i++) {
    const by0 = basePositions[2 * i + 1];
    const raw = (by0 - elbowY) / span;
    const t = raw <= 0 ? 0 : raw >= 1 ? 1 : raw;
    out[i] = t * t * (3 - 2 * t);
  }
  return out;
}
