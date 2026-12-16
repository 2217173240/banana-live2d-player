/**
 * Sticking the tongue out (ParamMouthTongueOut, 0..1), as the renderer needs it for one frame.
 *
 * A character shows it in one of two ways. With a tongue-out layer (role mouth_tongue_out) the
 * layer slides down out of the mouth from a line just under the upper teeth; what is still above
 * that line is cut away in texture space, and the tongue inside the mouth hands over to it.
 * Without one, the tongue inside the mouth is stretched: its tip droops and narrows, and a second
 * pass redraws it over the lower lip.
 *
 * `TongueFrame.set` is called once per frame; everything else reads from it.
 */

import { isDrawn } from './bangsLayers.ts';

interface Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** Below this the tongue stays in: tracking jitter does not flick it out. */
export const TONGUE_STARTS = 0.08;
/** The lips part at least this far once the tongue is out. */
export const TONGUE_OPENS_MOUTH = 0.3;

/** Tongue-out layer: where its root sits and how far up it rests, in box heights. */
export const TONGUE_LAYER_ROOT = 0.12;
export const TONGUE_LAYER_TUCK = 0.75;
/** Soft edge of the cut at the root line, in rig pixels. */
export const TONGUE_LAYER_CUT_FEATHER = 1.2;
const LAYER_LENGTH_IN = 0.9;
const LAYER_LENGTH_GROWTH = 0.14;
const LAYER_TIP_SAG = 3.0;
const LAYER_WHOLE_AT = TONGUE_STARTS + 0.04;

/** Stretched inner tongue: full reach by this value. */
const STRETCH_FULL_AT = 0.28;
const TIP_POWER = 1.35;
const TIP_SWAY = 4.5;

const unit = (v: number): number => (Number.isFinite(v) ? (v <= 0 ? 0 : v >= 1 ? 1 : v) : 0);
const eased = (v: number, from: number, to: number): number => {
  const t = unit((v - from) / (to - from));
  return t * t * (3 - 2 * t);
};

function anyShown<T>(layers: readonly T[], opacityOf: (layer: T) => number, scale = 1): boolean {
  for (let i = 0; i < layers.length; i++) {
    if (isDrawn(opacityOf(layers[i]) * scale)) return true;
  }
  return false;
}

export class TongueFrame {
  /** ParamMouthTongueOut, cleaned to [0, 1]. */
  out = 0;
  /** How far the tongue-out layer has slid out, 0..1. Eases out: it moves at once and settles. */
  slide = 0;
  /** The mouth is drawn at least this open, so the tongue never pokes through a closed line. */
  mouthOpenFloor = 0;
  /** Multiplier on the pout blend: the pout layer is gone by the time the tongue shows. */
  poutKeep = 1;

  /** The rig has a tongue-out layer that is shown. */
  hasOutLayer = false;
  /** The stretched inner tongue is redrawn over the lower lip this frame. */
  overLipPass = false;
  /** Index (in the cavity list given to `plan`) of the layer that pass follows, or -1. */
  overLipAfter = -1;

  // The stretch of the inner tongue at one height, filled by `reach`.
  private narrow = 1;
  private swayX = 0;
  private rootDrop = 0;
  private tipDroop = 0;

  set(tongueOut: number, allowClosedBlep = false): this {
    const t = unit(tongueOut);
    this.out = t;
    const x = unit((t - TONGUE_STARTS) / (1 - TONGUE_STARTS));
    this.slide = 1 - (1 - x) * (1 - x);
    const moving = t > 0.001;
    this.mouthOpenFloor = allowClosedBlep || !moving ? 0 : eased(t, 0.02, 0.2) * TONGUE_OPENS_MOUTH;
    this.poutKeep = moving ? 1 - eased(t, 0.06, 0.32) : 1;
    return this;
  }

  /**
   * Looks at the mouth layers and decides how the tongue is shown this frame. Call after `set`.
   * @param cavity   the mouth cavity layers, in draw order
   * @param inner    the tongue layers inside the mouth
   * @param outward  the tongue-out layers
   * @param ownOpacity  the layer's own opacity, 0 when it is hidden
   * @param liveOpacity the opacity it is drawn with this frame, 0 when it is hidden
   */
  plan<T>(
    cavity: readonly T[],
    inner: readonly T[],
    outward: readonly T[],
    ownOpacity: (layer: T) => number,
    liveOpacity: (layer: T) => number
  ): this {
    this.hasOutLayer = anyShown(outward, ownOpacity);
    let lastCavity = -1;
    for (let i = 0; i < cavity.length; i++) {
      if (isDrawn(liveOpacity(cavity[i]))) lastCavity = i;
    }
    this.overLipPass =
      !this.hasOutLayer &&
      this.out > TONGUE_STARTS &&
      lastCavity >= 0 &&
      anyShown(inner, ownOpacity);
    this.overLipAfter = this.overLipPass ? lastCavity : -1;
    return this;
  }

  /** Tongue-out layer alpha. 0 until the tongue starts (and while the mouth is shut unless closed blep is enabled). */
  outLayerAlpha(layerOpacity: number, mouthOpenAlpha: number, allowClosedBlep = false): number {
    const base = unit(layerOpacity);
    if (base <= 0 || this.out <= TONGUE_STARTS) return 0;
    if (allowClosedBlep) {
      return base * eased(this.out, TONGUE_STARTS, LAYER_WHOLE_AT);
    }
    const open = unit(mouthOpenAlpha);
    if (open <= 0) return 0;
    return base * eased(this.out, TONGUE_STARTS, LAYER_WHOLE_AT) * open;
  }

  /**
   * Alpha of a tongue inside the mouth.
   * @param clipped        the layer is clipped to the mouth cavity
   * @param overLipDrawn   a cavity layer is drawn this frame, so the over-lip pass can run
   */
  innerAlpha(
    layerOpacity: number,
    mouthOpenAlpha: number,
    poutBlend: number,
    clipped = true,
    overLipDrawn = true
  ): number {
    const shown = unit(layerOpacity) * unit(mouthOpenAlpha);
    const noPout = 1 - unit(poutBlend);
    if (this.out <= 0.001) return shown * noPout;
    // The sliding layer takes over once it has reached the inner tongue's place.
    if (this.hasOutLayer) return shown * noPout * (1 - eased(this.slide, 0.25, 0.55));
    const stretched = eased(this.out, TONGUE_STARTS, STRETCH_FULL_AT);
    // Unclipped, its raw edge would show twice behind the lip: the over-lip pass draws it instead.
    if (!clipped && overLipDrawn) return shown * noPout * (1 - stretched);
    return shown * Math.max(noPout, stretched);
  }

  /** Alpha of the stretched tongue in the over-lip pass. 0 while the mouth is shut. */
  overLipAlpha(layerOpacity: number, mouthOpenAlpha: number): number {
    const base = unit(layerOpacity);
    const open = unit(mouthOpenAlpha);
    if (base <= 0 || open <= 0 || this.out <= TONGUE_STARTS) return 0;
    return base * eased(this.out, TONGUE_STARTS, STRETCH_FULL_AT) * open;
  }

  /** Length of the tongue-out layer relative to its artwork. */
  private get layerLength(): number {
    return LAYER_LENGTH_IN + this.slide * LAYER_LENGTH_GROWTH;
  }

  /**
   * The texture-space cut for the tongue-out layer: texels with v below out[0] are still inside
   * the mouth and are not drawn; out[1] is the half-width of the soft edge, in v.
   */
  outLayerCutInto(boxHeight: number, out: Float32Array | [number, number]): void {
    const h = Number.isFinite(boxHeight) && boxHeight > 0 ? boxHeight : 1;
    const length = this.layerLength;
    const tucked = (1 - this.slide) * h * TONGUE_LAYER_TUCK;
    out[0] = (TONGUE_LAYER_ROOT * h * length + tucked) / (h * length + this.slide * LAYER_TIP_SAG);
    out[1] = TONGUE_LAYER_CUT_FEATHER / (h * length);
  }

  /** A vertex of the tongue-out layer: (x, y) in rig pixels, (u, v) across and down its box. */
  deformOutLayerInto(
    x: number,
    y: number,
    u: number,
    v: number,
    box: Box,
    mouthWidthScale: number,
    mouthShiftX: number,
    mouthX: number,
    out: Float32Array | [number, number]
  ): void {
    const centreX = box.x + box.w * 0.5;
    const rootY = box.y + box.h * TONGUE_LAYER_ROOT;
    const down = unit(v);
    const width = Math.max(0.55, mouthWidthScale * 0.96) * (0.94 + this.slide * 0.06);
    const tucked = -(1 - this.slide) * box.h * TONGUE_LAYER_TUCK;
    out[0] =
      centreX +
      (x - centreX) * width +
      mouthShiftX * 0.96 +
      mouthX * TIP_SWAY * this.slide * down * down;
    out[1] =
      rootY +
      (y - rootY) * this.layerLength +
      tucked +
      this.slide * LAYER_TIP_SAG * down -
      mouthX * (u - 0.5) * 2.4;
  }

  /** The stretch at height v of a box h tall: how much narrower, how far sideways, how far down. */
  /**
   * How far the inner tongue itself stretches out: not at all when the rig has a tongue-out
   * layer, which slides out in its place.
   */
  get stretch(): number {
    return this.hasOutLayer ? 0 : this.out;
  }

  private reach(v: number, h: number, mouthX: number): void {
    const far = this.stretch;
    const down = unit(v);
    const tip = Math.pow(down, TIP_POWER);
    this.narrow = 1 - far * (0.14 + 0.16 * tip);
    this.swayX = mouthX * TIP_SWAY * far * tip;
    this.rootDrop = far * h * 0.12 * (1 - down);
    this.tipDroop = far * (h * 0.52 + 8.0) * tip;
  }

  /** A vertex of a tongue inside the mouth. With the tongue in, it only follows the mouth shape. */
  deformInnerInto(
    x: number,
    y: number,
    u: number,
    v: number,
    box: Box,
    mouthWidthScale: number,
    mouthShiftX: number,
    mouthOpen: number,
    mouthPucker: number,
    mouthX: number,
    out: Float32Array | [number, number]
  ): void {
    const centreX = box.x + box.w * 0.5;
    const rootY = box.y + box.h * 0.15;
    const width = Math.max(0.5, mouthWidthScale * 0.95);
    const followY =
      rootY +
      (y - rootY) * (0.38 + mouthOpen * 0.8) +
      mouthOpen * 3.2 +
      mouthPucker * 2.2 -
      mouthX * (u - 0.5) * 3.6;
    if (this.stretch <= 0) {
      out[0] = centreX + (x - centreX) * width + mouthShiftX * 0.96;
      out[1] = followY;
      return;
    }
    this.reach(v, box.h, mouthX);
    out[0] = centreX + (x - centreX) * (width * this.narrow) + mouthShiftX * 0.96 + this.swayX;
    out[1] = followY + this.rootDrop + this.tipDroop;
  }

  /**
   * The same stretch for a point the mouth shape has already moved (a tongue painted as part of
   * the cavity). With the tongue in, the point is returned untouched.
   */
  stretchInto(
    x: number,
    y: number,
    v: number,
    box: Box,
    mouthShiftX: number,
    mouthX: number,
    out: Float32Array | [number, number]
  ): void {
    if (this.stretch <= 0) {
      out[0] = x;
      out[1] = y;
      return;
    }
    const centreX = box.x + box.w * 0.5 + mouthShiftX;
    this.reach(v, box.h, mouthX);
    out[0] = centreX + (x - centreX) * this.narrow + this.swayX;
    out[1] = y + this.rootDrop + this.tipDroop;
  }
}

/**
 * Some mouth cavity layer will be drawn this frame (so the over-lip pass has something to follow).
 * @param ownOpacity the layer's own opacity, 0 when it is hidden
 */
export function mouthCavityDrawn<T>(
  cavity: readonly T[],
  ownOpacity: (layer: T) => number,
  mouthOpenAlpha: number,
  poutBlend: number
): boolean {
  const scale = unit(mouthOpenAlpha) * (1 - unit(poutBlend));
  return scale > 0 && anyShown(cavity, ownOpacity, scale);
}
