import type { SkirtDrape } from '../characters/types.ts';

type Layer = 'skirt-first' | 'skirt-second' | 'skirt-cord' | 'skirt-centre';
function ease(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** One skirt surface across the centre, both back panels and the attachments of the cord.
 * The two springs control different lengths of cloth. The centre is painted on the
 * same layer as the legs, so it gives way to the leg anchors before the stockings. */
export class SkirtSurface {
  private spec: SkirtDrape | null = null;
  private span = 1;
  private skirt = 0;
  private ribbon = 0;
  private flare = 0;
  private lift = 0;
  x = 0;
  y = 0;
  planted = 0;

  prepare(spec: SkirtDrape | undefined, skirt: number, ribbon: number, breath: number) {
    this.spec = spec ?? null;
    if (!spec) return;
    this.span = spec.hem - spec.waist[1];
    this.skirt = skirt;
    this.ribbon = ribbon;
    this.flare = (0.011 * skirt * skirt + 0.0025 * breath) * this.span;
    this.lift = 0.008 * skirt * skirt * this.span;
  }
  layer(id: string): Layer | undefined {
    const q = this.spec;
    if (!q) return;
    if (id === q.panels[0].part) return 'skirt-first';
    if (id === q.panels[1].part) return 'skirt-second';
    if (id === q.cord) return 'skirt-cord';
  }
  map(layer: Layer, x: number, y: number): void {
    const spec = this.spec!;
    const t = (y - spec.waist[1]) / this.span;
    const u = (x - spec.waist[0]) / spec.halfWidth;
    const outer = ease(0.254, 0.87, Math.abs(u));
    const s = this.skirt,
      r = this.ribbon;
    const edge = ease(0, 1.025, t);
    const centre = ease(0, 0.75, t) * (1 - ease(0.54, 0.975, t));
    const weight = edge * outer + centre * (1 - outer) * 0.41;
    let dx = this.span * weight * (s * 0.05 + r * 0.008 * edge) + u * outer * edge * this.flare;
    let dy = -weight * (s * u * this.span * 0.018 + this.lift);
    this.planted = 0;
    if (layer === 'skirt-centre') {
      this.planted = ease(spec.hem, spec.feet, y);
      const leg = 1 - ease(1.025, 1.41, t);
      dx *= leg;
      dy *= leg;
    } else if (layer === 'skirt-cord') {
      // The two ends stay sewn to the skirt. The hanging loop lags behind.
      const sag = ease(1, 1.59, t);
      dx += sag * (this.span * (0.048 * s + 0.058 * r) - dx);
      dy += sag * (this.span * (-0.008 * r * r - 0.013 * s * u) - dy);
    } else if (t > 1) {
      // A local frame for each folded train. Rotate the trim without stretching its width.
      const i = layer === 'skirt-first' ? 0 : 1;
      const pivot = spec.panels[i].at;
      const a = -ease(1, 1.78, t) * (i ? 0.079 * r + 0.007 * s : 0.081 * r - 0.004 * s);
      const c = Math.cos(a) - 1,
        sn = Math.sin(a);
      dx += c * (x - pivot[0]) - sn * (y - pivot[1]);
      dy += sn * (x - pivot[0]) + c * (y - pivot[1]);
    }
    this.x = x + dx;
    this.y = y + dy;
  }
}
