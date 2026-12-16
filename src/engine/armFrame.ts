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
