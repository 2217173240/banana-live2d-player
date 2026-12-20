/**
 * Small mouth and nose movements on top of open / wide / pucker: lips pressed together, a shrug
 * of the chin, the upper lip lifting, the lower lip dropping, and a wrinkled nose.
 *
 * `MouthDetail.set` takes the frame's parameter values once; the renderer then asks it per layer
 * and per vertex. With all five fine parameters at 0 every answer is exactly what the plain
 * mouth gives, so characters that never use them draw as before.
 */

import { evalBezierPath1D } from './bezierWarp.ts';

const unit = (v: number): number => (Number.isFinite(v) ? (v <= 0 ? 0 : v >= 1 ? 1 : v) : 0);
const clamp02 = (v: number): number => (Number.isFinite(v) ? (v <= 0 ? 0 : v >= 2 ? 2 : v) : 0);

/**
 * Blend weight (0..1) for switching from the open mouth cavity to a dedicated `mouth_pout` layer
 * on U/O vowels. Returns 0 when the rig has no visible `mouth_pout` layer so U/O vowels never
 * fade the cavity out into nothing.
 */
export function computePoutBlend(
  poutDriver: number,
  poutKeep: number,
  hasVisiblePout: boolean
): number {
  if (!hasVisiblePout) return 0;
  const x = Math.max(0, Math.min(1, (poutDriver - 0.36) / (0.5 - 0.36)));
  const smooth = x * x * (3 - 2 * x);
  return smooth * unit(poutKeep);
}

/**
 * Horizontal mouth scale for open mouth layers. When a rig lacks a visible `mouth_pout`
 * layer, simultaneous funnel + pucker + negative mouthForm would otherwise pinch the single-
 * topology mouth cavity down to a ~0.16 slit; enforce a round O/U floor (0.44) in that case,
 * and a 0.25 non-inversion safety floor otherwise.
 */
export function computeMouthScaleX(
  mouthForm: number,
  mouthFunnel: number,
  mouthPucker: number,
  fineDelta: number,
  hasVisiblePout: boolean
): number {
  const raw = 0.86 + mouthForm * 0.28 - mouthFunnel * 0.32 - mouthPucker * 0.38 + fineDelta;
  const minScale = hasVisiblePout ? 0.25 : 0.44;
  return Math.max(minScale, Math.min(1.45, raw));
}

export class MouthDetail {
  /** The four fine values this frame, each 0 to 1. */
  press = 0;
  shrug = 0;
  upperUp = 0;
  lowerDown = 0;

  /** Opacity multiplier for the cavity and tongue: dimmer behind pressed lips. */
  cavityAlpha = 1;
  /** Opacity multiplier for the teeth. */
  teethAlpha = 1;
  /** Vertical scale of the open mouth. Always positive, so the mesh never turns inside out. */
  heightScale = 1;
  /** Whether shrug or lip parting moves cavity vertices this frame. */
  shifts = false;

  set(
    mouthOpen: number,
    mouthFunnel: number,
    mouthPucker: number,
    mouthPress: number,
    mouthShrug: number,
    mouthUpperUp: number,
    mouthLowerDown: number
  ): this {
    const open = clamp02(mouthOpen);
    const funnel = clamp02(mouthFunnel);
    const pucker = clamp02(mouthPucker);
    const press = (this.press = clamp02(mouthPress));
    const shrug = (this.shrug = clamp02(mouthShrug));
    const upperUp = (this.upperUp = clamp02(mouthUpperUp));
    const lowerDown = (this.lowerDown = clamp02(mouthLowerDown));

    this.cavityAlpha = 1 - press * 0.35;

    // Teeth: hidden behind a pucker, shown more by a lifted upper lip, less by pressed lips.
    const plainTeeth = Math.max(0.18, 1 - pucker * 0.65 - funnel * 0.35);
    this.teethAlpha =
      press === 0 && upperUp === 0
        ? plainTeeth
        : Math.max(0.08, Math.min(1, plainTeeth + upperUp * 0.45) * (1 - press * 0.55));

    // Height: parting lips add to it; pressing multiplies it down, which cannot reach zero.
    const plainHeight = Math.max(0.05, 0.24 + open * 0.92 + funnel * 0.24 - pucker * 0.16);
    this.heightScale =
      press === 0 && upperUp === 0 && lowerDown === 0
        ? plainHeight
        : (plainHeight + upperUp * 0.12 + lowerDown * 0.16) * (1 - press * 0.28);

    this.shifts = shrug !== 0 || upperUp !== 0 || lowerDown !== 0;
    return this;
  }

  /**
   * How far down (rig px) a cavity vertex moves, at (u, v) across and down the mouth box. The
   * upper lip lifts the top edge, the lower lip drops the bottom edge, both most at the centre;
   * a shrug lifts the whole mouth. Never decreases with v, so rows cannot cross.
   */
  /**
   * The four values weighed into one number: how much they change some measure of the mouth
   * (a width, a height, a drop). Each weight is that measure's change at a value of 1.
   */
  weigh(press: number, shrug: number, upperUp: number, lowerDown: number): number {
    return (
      this.press * press + this.shrug * shrug + this.upperUp * upperUp + this.lowerDown * lowerDown
    );
  }

  /** What pressed lips leave of a height or an alpha: 1 at rest, 1 - amount when fully pressed. */
  pressed(amount: number): number {
    return 1 - this.press * amount;
  }

  /**
   * Vertical shift of a lip point at height v (0 top, 1 bottom), in pixels at a value of 1:
   * a shrug lifts the whole mouth, the upper lip lifts its top, the lower lip drops its bottom.
   */
  lipShiftY(v: number, shrug: number, upperUp: number, lowerDown: number): number {
    return -this.shrug * shrug - this.upperUp * upperUp * (1 - v) + this.lowerDown * lowerDown * v;
  }

  cavityShiftY(u: number, v: number): number {
    if (!this.shifts || !Number.isFinite(u) || !Number.isFinite(v)) return 0;
    const centre = evalBezierPath1D(u, 0.15, 1.0, 1.0, 0.15);
    return (
      -this.upperUp * 4.6 * centre * (1 - v) +
      this.lowerDown * 5.0 * centre * v -
      this.shrug * 3.2 * (0.4 + 0.6 * centre)
    );
  }
}

/** How far a full nose wrinkle lifts the nose, in rig px. */
export const NOSE_WRINKLE_LIFT = 3.2;

/** Vertical move of the nose for ParamNoseSneer (negative is up), for layers that follow its tip. */
export function noseWrinkleLiftY(noseSneer: number): number {
  const s = unit(noseSneer);
  return s <= 0 ? 0 : -s * NOSE_WRINKLE_LIFT;
}

/** A nose vertex under ParamNoseSneer: wider, shorter and lifted about the centre of its box. */
export function wrinkleNoseInto(
  x: number,
  y: number,
  boxCentreX: number,
  boxCentreY: number,
  noseSneer: number,
  out: Float32Array | [number, number]
): void {
  const s = unit(noseSneer);
  if (s <= 0) {
    out[0] = x;
    out[1] = y;
    return;
  }
  out[0] = boxCentreX + (x - boxCentreX) * (1 + s * 0.1);
  out[1] = boxCentreY + (y - boxCentreY) * (1 - s * 0.18) - s * NOSE_WRINKLE_LIFT;
}
