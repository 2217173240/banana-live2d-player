/**
 * Eye layers whose visibility follows a parameter: the closed-eye layer (shown as the eye
 * shuts), the star overlay (shown with ParamEyeStarry), and the split of the shared gaze into
 * each eye's own.
 */

import type { EyeGazeConfig } from '../characters/types.ts';

const unit = (v: number): number => (Number.isFinite(v) ? (v <= 0 ? 0 : v >= 1 ? 1 : v) : 0);

/** 0 below `from`, 1 above `to`, linear between. */
const ramp = (v: number, from: number, to: number): number => unit((v - from) / (to - from));

/** As `ramp`, eased at both ends. */
const eased = (v: number, from: number, to: number): number => {
  const t = ramp(v, from, to);
  return t * t * (3 - 2 * t);
};

/** Closed-eye layer: its own opacity times how far the eye has shut (both in [0, 1]). */
export function closedEyeAlpha(layerOpacity: number, shut: number): number {
  return unit(layerOpacity) * unit(shut);
}

/** ParamEyeStarry at which the star is fully opaque. */
export const STAR_OPAQUE_AT = 0.15;
/** Size of the star when it first shows, as a fraction of its painted size. */
export const STAR_SMALLEST = 0.35;
/** The star is gone once the eye is open less than this, and whole from STAR_WHOLE_ABOVE up. */
export const STAR_GONE_BELOW = 0.04;
export const STAR_WHOLE_ABOVE = 0.16;
/** How fast the star fades as the closed-eye layer comes in: gone a little before the eye is fully shut. */
export const STAR_SHUT_FADE = 1.2;

/**
 * How much of the star shows for a ParamEyeStarry value. The overlay is mostly a translucent
 * glow, which reads as a grey cross over the pupil when faded in linearly. So it turns opaque
 * almost at once, and partial values show a smaller star instead (see starScale).
 */
export function starReveal(starry: number): number {
  return eased(Number.isFinite(starry) ? starry : 0, 0, STAR_OPAQUE_AT);
}

/** Size of the star for a ParamEyeStarry value: 1 at full, down to STAR_SMALLEST. */
export function starScale(starry: number): number {
  return STAR_SMALLEST + (1 - STAR_SMALLEST) * eased(unit(starry), 0, 1);
}

/**
 * Star overlay alpha: the layer's opacity, times the reveal, fading out as the eye shuts.
 * @param shut    how far the closed-eye layer has come in (0 = open)
 * @param eyeOpen the eye-open parameter
 */
export function starAlpha(
  layerOpacity: number,
  starry: number,
  shut: number,
  eyeOpen: number
): number {
  const shutNow = Number.isFinite(shut) && shut > 0 ? shut : 0;
  const stillOpen = ramp(Number.isFinite(eyeOpen) ? eyeOpen : 0, STAR_GONE_BELOW, STAR_WHOLE_ABOVE);
  return (
    unit(layerOpacity) * starReveal(starry) * Math.max(0, 1 - shutNow * STAR_SHUT_FADE) * stillOpen
  );
}

/**
 * One eye's gaze along an axis, in [-1, 1]: the shared gaze plus (the character's left eye) or
 * minus (her right eye) the difference between the eyes.
 */
export function eyeGaze(shared: number, difference: number, leftEye: boolean): number {
  const s = Number.isFinite(shared) ? shared : 0;
  const d = Number.isFinite(difference) ? difference : 0;
  const v = leftEye ? s + d : s - d;
  // `+ 0` turns -0 into 0, so a centred eye compares equal either way.
  return (v <= -1 ? -1 : v >= 1 ? 1 : v) + 0;
}

/** How far each eye layer travels at a full look to the side, up or down, in the rig's gaze units. */
export type GazeTravel = Readonly<EyeGazeConfig>;

/** A rig that gives no travel of its own and draws the eye in one layer: everything moves together. */
export const GAZE_TRAVEL_ONE_LAYER: GazeTravel = Object.freeze({
  irisX: 9.5,
  irisUpY: 6.5,
  irisDownY: 6.5,
  pupilX: 9.5,
  pupilUpY: 6.5,
  pupilDownY: 6.5,
  highlightMainX: 10.0,
  highlightMainY: 6.8,
  highlightSubX: 9.0,
  highlightSubY: 6.0,
});

/** The same for a rig with a pupil layer of its own: the pupil leads, the iris follows behind it. */
export const GAZE_TRAVEL_OWN_PUPIL: GazeTravel = Object.freeze({
  irisX: 4.4,
  irisUpY: 2.4,
  irisDownY: 3.2,
  pupilX: 10.4,
  pupilUpY: 6.6,
  pupilDownY: 5.4,
  highlightMainX: 9.2,
  highlightMainY: 5.8,
  highlightSubX: 5.0,
  highlightSubY: 3.2,
});

/** The star overlay of a one-layer eye with no travel of its own. */
const STAR_TRAVEL_ONE_LAYER_X = 9.6;
const STAR_TRAVEL_ONE_LAYER_Y = 6.5;

/** The travel in force for an eye: the rig's own (pack.json render.eyeGaze) when it gives one. */
export function gazeTravel(own: GazeTravel | undefined, hasOwnPupil: boolean): GazeTravel {
  return own ?? (hasOwnPupil ? GAZE_TRAVEL_OWN_PUPIL : GAZE_TRAVEL_ONE_LAYER);
}

/** The star overlay rides with the main highlight, except on a one-layer eye with no travel of its own. */
export function starTravelX(own: GazeTravel | undefined, hasOwnPupil: boolean): number {
  return own || hasOwnPupil ? gazeTravel(own, hasOwnPupil).highlightMainX : STAR_TRAVEL_ONE_LAYER_X;
}

export function starTravelY(own: GazeTravel | undefined, hasOwnPupil: boolean): number {
  return own || hasOwnPupil ? gazeTravel(own, hasOwnPupil).highlightMainY : STAR_TRAVEL_ONE_LAYER_Y;
}
