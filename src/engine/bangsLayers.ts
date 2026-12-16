/**
 * Fringe layers for one frame. A character's fringe may be one layer or several strands, each
 * with its own live opacity. Two effects hang off it: the shadow the fringe casts on the
 * forehead, and the pass that redraws brows and lashes faintly over the fringe. This works out,
 * from the strands as they are this frame, whether those effects run, which strand casts the
 * shadow, and after which strand the over-fringe pass goes.
 */

/** A layer fainter than this is not drawn in the main pass. */
export const DRAW_FLOOR = 0.004;
/** A fringe layer fainter than this casts no shadow and gets no over-fringe pass. */
export const EFFECT_FLOOR = 0.02;

const usable = (opacity: number): number => (Number.isFinite(opacity) ? opacity : 0);

/** The layer is drawn in the main pass. Pass 0 for a hidden layer. */
export function isDrawn(opacity: number): boolean {
  return usable(opacity) > DRAW_FLOOR;
}

/** The fringe layer is strong enough to cast a shadow and to be drawn over. */
export function drivesFringeEffects(opacity: number): boolean {
  return usable(opacity) > EFFECT_FLOOR;
}

/** Forehead shadow alpha: the configured alpha scaled by how opaque the casting layer is, in [0, 1]. */
export function fringeShadowAlpha(configuredAlpha: number, casterOpacity: number): number {
  const alpha = usable(configuredAlpha) * usable(casterOpacity);
  return alpha <= 0 ? 0 : alpha >= 1 ? 1 : alpha;
}

/**
 * The fringe this frame. Reused across frames: `scan` overwrites every field and allocates nothing.
 */
export class FringeFrame {
  /** Some fringe layer is strong enough for the shadow and the over-fringe pass. */
  active = false;
  /**
   * The main fringe layer is one of them, so it alone casts the shadow. With several strands
   * casting, their shadows would stack where they overlap.
   */
  mainCastsAlone = false;
  /** Index (in the scanned list) of the last fringe layer drawn; the over-fringe pass follows it. -1 when not active. */
  overPassAfter = -1;

  /**
   * @param layers   the fringe layers in draw order
   * @param opacityOf live opacity of a layer, 0 when it is hidden
   * @param isMain    the layer is the main fringe (the whole fringe when it is not split into strands)
   */
  scan<T>(
    layers: readonly T[],
    opacityOf: (layer: T) => number,
    isMain: (layer: T) => boolean
  ): this {
    this.active = false;
    this.mainCastsAlone = false;
    let lastDrawn = -1;
    for (let i = 0; i < layers.length; i++) {
      const opacity = opacityOf(layers[i]);
      if (!isDrawn(opacity)) continue;
      lastDrawn = i;
      if (!drivesFringeEffects(opacity)) continue;
      this.active = true;
      if (isMain(layers[i])) this.mainCastsAlone = true;
    }
    this.overPassAfter = this.active ? lastDrawn : -1;
    return this;
  }
}
