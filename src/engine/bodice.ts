import type { BodiceRig } from '../characters/types.ts';

function ease(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** Linear between tangent parabolic joins, with zero slope at each end. */
function ramp(t: number, edge: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  if (t < edge) return (t * t) / (2 * edge * (1 - edge));
  if (t > 1 - edge) return 1 - ((1 - t) * (1 - t)) / (2 * edge * (1 - edge));
  return (t - edge * 0.5) / (1 - edge);
}

/** A metal ornament follows a projected point on the body, without inheriting
 * the local shear of the fabric. Both lapels use these same two frames. */
class Frame {
  x0 = 0;
  y0 = 0;
  private x = 0;
  private y = 0;
  private xx = 1;
  private xy = 0;
  private yx = 0;
  private yy = 1;
  set(
    at: readonly [number, number],
    x: number,
    y: number,
    sx: number,
    sy: number,
    angle: number
  ): void {
    this.x0 = at[0];
    this.y0 = at[1];
    this.x = x;
    this.y = y;
    const c = Math.cos(angle),
      s = Math.sin(angle);
    this.xx = sx * c;
    this.xy = -sy * s;
    this.yx = sx * s;
    this.yy = sy * c;
  }
  projectX(x: number, y: number): number {
    return this.x + this.xx * (x - this.x0) + this.xy * (y - this.y0);
  }
  projectY(x: number, y: number): number {
    return this.y + this.yx * (x - this.x0) + this.yy * (y - this.y0);
  }
}

/** Protect a painted detail inside a softly blended ellipse. */
class RigidPatch extends Frame {
  private invW = 1;
  private invH = 1;
  private falloff = 2;
  place(
    at: readonly [number, number],
    x: number,
    y: number,
    w: number,
    h: number,
    sx: number,
    angle: number,
    falloff: number
  ): void {
    this.set(at, x, y, sx, 1, angle);
    this.invW = 1 / w;
    this.invH = 1 / h;
    this.falloff = falloff;
  }
  apply(x: number, y: number, out: Float32Array, weight = 1): void {
    const dx = x - this.x0,
      dy = y - this.y0;
    const u = dx * this.invW,
      v = dy * this.invH;
    const r2 = u * u + v * v;
    if (r2 >= this.falloff * this.falloff) return;
    const w = weight * (1 - ease(0.8, this.falloff, Math.sqrt(r2)));
    out[0] += w * (this.projectX(x, y) - out[0]);
    out[1] += w * (this.projectY(x, y) - out[1]);
  }
}

export class Bodice {
  readonly choker = new Frame();
  readonly buckle = new Frame();
  readonly wrist = new RigidPatch();
  readonly plush = new RigidPatch();
  private neckX = 0;
  private neckY = 0;
  private span = 1;
  private slide = 0;
  private rise = 0;
  private twist = 0;

  prepare(
    spec: BodiceRig,
    span: number,
    yaw: number,
    nod: number,
    roll: number,
    pitchY: number
  ): void {
    this.span = span;
    this.neckX = spec.neck[0];
    this.neckY = spec.neck[1];
    this.slide = 0.212 * yaw * span;
    this.rise =
      (0.079 * Math.abs(yaw) + 0.126 * Math.max(0, nod) + 0.034 * Math.abs(roll)) * span -
      0.58 * pitchY;
    this.twist = 0.34 * roll;
  }
  /** Map the two lapels through the same pair of frames. A linear section
   * between rounded joins keeps each edge straight on a torso turn. */
  fit(x: number, y: number, out: Float32Array): void {
    const a = this.choker,
      b = this.buckle;
    const top = (a.y0 - y) / this.span,
      bottom = (y - b.y0) / this.span;
    if (top >= 0.44 || bottom >= 0.96) return;
    const z = (y - a.y0) / (b.y0 - a.y0);
    const u = ease(-0.06, 0.95, z);
    const width = 0.415 + 0.3 * u;
    const dist = Math.abs(x - (a.x0 + (b.x0 - a.x0) * u)) / this.span;
    const w =
      (1 - ease(width, width + 0.67, dist)) *
      (1 - ease(0.115, 0.44, top)) *
      (1 - ease(0.236, 0.96, bottom));
    if (w <= 0) return;
    const t = ramp((z - 0.143) / 0.65, 0.2);
    const px = a.projectX(x, y),
      py = a.projectY(x, y);
    out[0] += w * (px + t * (b.projectX(x, y) - px) - out[0]);
    out[1] += w * (py + t * (b.projectY(x, y) - py) - out[1]);
  }

  /** Only the neck follows the jaw. The two raised collar points stay on the shoulders. */
  private neck(x: number, y: number, out: Float32Array): void {
    const u = x - this.neckX,
      v = this.neckY - y;
    const h = ramp((v / this.span + 0.06) / 0.68, 0.16);
    const w = h * (1 - ease(0.31, 1.12, Math.abs(u) / this.span));
    out[0] += w * (this.slide + this.twist * v - (u * 0.43 * Math.abs(this.slide)) / this.span);
    out[1] += w * (-this.rise + this.twist * u);
  }

  /** Apply the same frames on either side of a seam. The plush is painted on
   * the sleeve, so leave the shoulder corner free where it meets the lapel. */
  attach(x: number, y: number, out: Float32Array, body: boolean, toy: boolean): void {
    const span = this.span;
    this.fit(x, y, out);
    if (body && y < this.neckY + 0.06 * span) this.neck(x, y, out);
    if (toy) {
      const v = (y - this.plush.y0) / span;
      const tuck =
        1 -
        ease(0.21, 0.657, (x - this.plush.x0) / span) *
          ease(-1.205, -0.67, v) *
          (1 - ease(-0.22, 0.75, v));
      this.plush.apply(x, y, out, tuck);
    } else if (x > this.wrist.x0 - span * 0.96) {
      const contact =
        ease(-0.96, -0.27, (x - this.wrist.x0) / span) *
        ease(-0.86, -0.28, (y - this.wrist.y0) / span);
      this.wrist.apply(x, y, out, contact);
    }
  }
}

/** Round the falloff at the clavicles so the torso turn has no vertical crease. */
export function upperChest(lat: number): number {
  const q = Math.min(1, lat * lat);
  return (1 - q) * (1 - q) * (1 + 1.45 * q);
}
