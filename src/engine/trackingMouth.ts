/**
 * Turns face-tracking blendshapes (ARKit names) into the fine mouth, nose and tongue parameters.
 * This is input shaping only: a dead zone so a resting face reads as exactly 0, then a gain.
 * A phone's depth camera separates these channels cleanly; a webcam guesses them from a flat
 * picture, so it gets wider dead zones and is told to ignore what an open or puckered mouth
 * leaks into them.
 */

import { TongueFrame } from './tongue.ts';

export type TrackingSource = 'iphone' | 'webcam';

const unit = (v: number): number => (Number.isFinite(v) ? (v <= 0 ? 0 : v >= 1 ? 1 : v) : 0);

/** 0 up to `deadZone`, then rising to 1 at an input of 1 (before `gain`). */
function shaped(raw: number, deadZone: number, gain: number): number {
  return raw <= deadZone ? 0 : unit(((raw - deadZone) / (1 - deadZone)) * gain);
}

/** The stronger of two cues plus a share of the weaker, capped at 1. */
function blended(a: number, b: number, share: number): number {
  return Math.min(1, Math.max(a, b) + Math.min(a, b) * share);
}

interface Shaping {
  readonly deadZone: number;
  readonly gain: number;
}
const shaping = (deadZone: number, gain: number): Shaping => ({ deadZone, gain });

const CHANNELS: Record<
  TrackingSource,
  Record<'press' | 'shrug' | 'upperUp' | 'lowerDown' | 'sneer' | 'skew', Shaping>
> = {
  iphone: {
    press: shaping(0.04, 1.25),
    shrug: shaping(0.05, 1.22),
    upperUp: shaping(0.04, 1.35),
    lowerDown: shaping(0.04, 1.3),
    sneer: shaping(0.05, 1.35),
    skew: shaping(0.06, 0.32),
  },
  webcam: {
    press: shaping(0.16, 1.05),
    shrug: shaping(0.18, 1.0),
    upperUp: shaping(0.08, 1.25),
    lowerDown: shaping(0.08, 1.2),
    sneer: shaping(0.1, 1.22),
    skew: shaping(0.12, 0.32),
  },
};

/** Largest sideways pull a lopsided lip or sneer adds to ParamMouthX. */
const SKEW_LIMIT = 0.28;

export interface FineMouthParams {
  mouthPress: number;
  mouthShrug: number;
  mouthUpperUp: number;
  mouthLowerDown: number;
  noseSneer: number;
  /** Added to ParamMouthX when one side of the lip or nose lifts more than the other. */
  mouthSkewX: number;
}

/**
 * @param shapes      blendshape values by ARKit name; missing ones count as 0
 * @param sensitivity the user's mouth sensitivity (1 = as tracked)
 * @param screenRight +1 when the user's screen-right maps to +ParamMouthX, -1 when not mirrored
 */
export function fineMouthFromTracking(
  shapes: Readonly<Record<string, number>>,
  source: TrackingSource,
  sensitivity: number,
  screenRight: 1 | -1
): FineMouthParams {
  const read = (name: string): number => {
    const v = shapes[name];
    return typeof v === 'number' ? unit(v) : 0;
  };
  const mean = (a: string, b: string): number => (read(a) + read(b)) * 0.5;
  const sens = Number.isFinite(sensitivity) ? Math.max(0, sensitivity) : 1;
  const ch = CHANNELS[source];
  const webcam = source === 'webcam';

  // Pressed lips show as the corners pressing or as the lips rolling in.
  let press = blended(
    mean('mouthPressLeft', 'mouthPressRight'),
    mean('mouthRollUpper', 'mouthRollLower'),
    0.35
  );
  // A shrug is the lower lip pushing up, helped by the upper lip or the jaw coming forward.
  let shrug = blended(
    read('mouthShrugLower'),
    Math.max(read('mouthShrugUpper') * 0.85, read('jawForward') * 0.75),
    0.3
  );
  if (webcam) {
    press *= 1 - Math.min(0.65, read('jawOpen') * 0.85);
    shrug = Math.max(0, shrug - read('mouthPucker') * 0.25);
  }

  // Phone trackers name sides as seen on screen, webcams by the user's own anatomy.
  const handed = webcam ? -1 : 1;
  const lopsided =
    handed *
    ((read('mouthUpperUpLeft') - read('mouthUpperUpRight')) * 0.65 +
      (read('noseSneerLeft') - read('noseSneerRight')) * 0.35);
  const skew = shaped(Math.abs(lopsided), ch.skew.deadZone, ch.skew.gain * sens);

  return {
    mouthPress: shaped(press, ch.press.deadZone, ch.press.gain * sens),
    mouthShrug: shaped(shrug, ch.shrug.deadZone, ch.shrug.gain * sens),
    mouthUpperUp: shaped(
      mean('mouthUpperUpLeft', 'mouthUpperUpRight'),
      ch.upperUp.deadZone,
      ch.upperUp.gain * sens
    ),
    mouthLowerDown: shaped(
      mean('mouthLowerDownLeft', 'mouthLowerDownRight'),
      ch.lowerDown.deadZone,
      ch.lowerDown.gain * sens
    ),
    noseSneer: shaped(
      mean('noseSneerLeft', 'noseSneerRight'),
      ch.sneer.deadZone,
      ch.sneer.gain * sens
    ),
    mouthSkewX: skew === 0 ? 0 : Math.sign(lopsided) * Math.min(SKEW_LIMIT, skew) * screenRight,
  };
}

/** Tracked tongue below this is speech, not a tongue stuck out. */
const TONGUE_DEAD_ZONE = 0.08;
const TONGUE_GAIN = 1.25;

/** ParamMouthTongueOut from the tracked tongueOut blendshape. */
export function tongueFromTracking(tongueOut: number, sensitivity: number): number {
  if (!Number.isFinite(tongueOut) || tongueOut <= TONGUE_DEAD_ZONE) return 0;
  const sens = Number.isFinite(sensitivity) ? Math.max(0, sensitivity) : 1;
  return unit(((tongueOut - TONGUE_DEAD_ZONE) / (1 - TONGUE_DEAD_ZONE)) * TONGUE_GAIN * sens) + 0;
}

const tongueScratch = new TongueFrame();

/** The mouth opening to send along with a tongue: one on its way out parts the lips at least a little. */
export function mouthOpenWithTongue(
  mouthOpen: number,
  tongue: number,
  allowClosedBlep = false
): number {
  const open = Number.isFinite(mouthOpen) ? unit(mouthOpen) : 0;
  return Math.max(open, tongueScratch.set(tongue, allowClosedBlep).mouthOpenFloor);
}
