import type { RigMouthProfile } from '../characters/types.ts';

export interface ResolvedMouthProfile {
  readonly hingeV: number;
  readonly openGain: number;
  readonly formGain: number;
  readonly roundGain: number;
  readonly pressGain: number;
  readonly shiftGain: number;
  readonly pxScale: number;
  readonly fallbackJawGain: number;
}

/** Accepted range of one `rig.json` mouth field; `min` and `max` are inclusive unless marked exclusive. */
export interface MouthProfileRange {
  readonly min: number;
  readonly max: number;
  readonly minExclusive: boolean;
  readonly maxExclusive: boolean;
}

const GAIN: MouthProfileRange = { min: 0, max: 2, minExclusive: false, maxExclusive: false };

export const MOUTH_PROFILE_RANGES: Readonly<Record<keyof ResolvedMouthProfile, MouthProfileRange>> =
  {
    hingeV: { min: 0, max: 1, minExclusive: true, maxExclusive: true },
    openGain: GAIN,
    formGain: GAIN,
    roundGain: GAIN,
    pressGain: GAIN,
    shiftGain: GAIN,
    pxScale: { min: 0, max: 4, minExclusive: true, maxExclusive: false },
    fallbackJawGain: GAIN,
  };

/** The literals the mouth code used before the profile existed, so an omitted field changes no arithmetic. */
const DEFAULT_MOUTH_PROFILE: ResolvedMouthProfile = Object.freeze({
  hingeV: 0.24,
  openGain: 1,
  formGain: 1,
  roundGain: 1,
  pressGain: 1,
  shiftGain: 1,
  pxScale: 1,
  fallbackJawGain: 1,
});

/** Fills every omitted field of a parsed `rig.json` mouth block with its default. */
export function resolveMouthProfile(profile: RigMouthProfile | undefined): ResolvedMouthProfile {
  if (!profile) return DEFAULT_MOUTH_PROFILE;
  const d = DEFAULT_MOUTH_PROFILE;
  return Object.freeze({
    hingeV: profile.hingeV ?? d.hingeV,
    openGain: profile.openGain ?? d.openGain,
    formGain: profile.formGain ?? d.formGain,
    roundGain: profile.roundGain ?? d.roundGain,
    pressGain: profile.pressGain ?? d.pressGain,
    shiftGain: profile.shiftGain ?? d.shiftGain,
    pxScale: profile.pxScale ?? d.pxScale,
    fallbackJawGain: profile.fallbackJawGain ?? d.fallbackJawGain,
  });
}
