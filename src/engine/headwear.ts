import type { CharacterRenderConfig, HatShape } from '../characters/types.ts';

type Wear = NonNullable<NonNullable<CharacterRenderConfig['headSolid']>['headwear']>;
type Seat = NonNullable<Wear['join']>;
type Layer = 'hat-solid' | 'hat-clip' | 'hat-band' | 'hat-ribbon';

// Rounded ends with a nearly uniform extension through the middle of the strap.
function strap(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const m = 0.185,
    k = 1 / (1 - m);
  if (t < m) return (0.5 * k * t * t) / m;
  if (t > 1 - m) return 1 - (0.5 * k * (1 - t) * (1 - t)) / m;
  return k * (t - 0.5 * m);
}
function ease(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

const N = 36;

/** Inextensible strip along the long diagonal from the knot to the two ends.
 * Each element has a local frame. The loop shares the root, then the long
 * lengths bend in response to two independent samples of the pendulum. */
class Ribbon {
  private readonly px = new Float64Array(N + 1);
  private readonly py = new Float64Array(N + 1);
  private readonly angle = new Float64Array(N + 1);
  private dx = 0;
  private dy = 0;
  private step = 1;
  private scale = 1;
  private fork = 0;
  private charm = 0;

  prepare(
    spec: HatShape['ribbon'],
    x: number,
    y: number,
    scale: number,
    root: number,
    roll: number,
    bias: number,
    mid: number,
    tail: number,
    charm: number
  ): void {
    const [a, b] = spec.ends;
    const vx = (a[0] + b[0]) / 2 - spec.tie[0],
      vy = (a[1] + b[1]) / 2 - spec.tie[1];
    const len = Math.hypot(vx, vy);
    this.dx = vx / len;
    this.dy = vy / len;
    this.step = len / N;
    this.scale = scale;
    this.px[0] = x;
    this.py[0] = y;
    this.angle[0] = root;
    // The ribbon falls freely toward the outside of the shoulder. On the inside
    // of a tilt the plush takes up the slack, so it follows the pin more closely.
    const tilt = Math.sqrt(roll * roll + 0.0025) - 0.05;
    const lift = -0.34 * roll + 0.33 * tilt + bias;
    this.fork = 0.032 * Math.tanh(0.6 * (tail - 0.55 * mid) + 0.29 * charm);
    this.charm = 0.17 * Math.tanh(-0.65 * charm - 1.22 * roll + 0.24 * tail);
    for (let i = 1; i <= N; i++) {
      const t = i / N;
      const bend = ease(0.03, 0.65, t);
      const phi0 = root + lift * bend;
      const swing = -0.11 * mid * bend - 0.145 * tail * ease(0.39, 0.95, t);
      // Keep weight in the hanging ends at combined yaw and tilt extremes.
      const excess = Math.max(0, phi0 - 0.32);
      this.angle[i] =
        phi0 +
        ease(0.03, 0.68, t) * (0.135 * Math.tanh(excess / 0.135) - excess) +
        swing * (1 - 0.26 * ease(0.3, 0.68, phi0));
      const phi = (this.angle[i] + this.angle[i - 1]) * 0.5;
      const c = Math.cos(phi) * this.step * scale,
        s = Math.sin(phi) * this.step * scale;
      this.px[i] = this.px[i - 1] + c * this.dx - s * this.dy;
      this.py[i] = this.py[i - 1] + s * this.dx + c * this.dy;
    }
  }

  map(spec: HatShape['ribbon'], x: number, y: number, out: Float64Array): void {
    const [a, b] = spec.ends;
    const midX = (a[0] + b[0]) / 2;
    const sep = b[0] - a[0];
    const tail = ease(midX + 0.018 * sep, midX + 0.217 * sep, x + 0.6 * Math.min(y - a[1], 0));
    const length = this.step * N;
    const steered = ease(a[1] - 0.32 * length, a[1], y) * this.fork * (2 * tail - 1);
    const knotX = midX + 0.28 * length,
      knotY = a[1] - 0.32 * length;
    let c = Math.cos(steered),
      s = Math.sin(steered);
    let u = knotX + c * (x - knotX) - s * (y - knotY),
      v = knotY + s * (x - knotX) + c * (y - knotY);
    // Each metal end swings about its last stitch.
    for (let i = 0; i < 2; i++) {
      const w = i ? tail : 1 - tail;
      if (w === 0) continue;
      const tx = spec.ends[i][0],
        ty = spec.ends[i][1];
      const theta = this.charm * (1 - 0.16 * i) * ease(-0.042 * length, 0.036 * length, y - ty);
      if (theta === 0) continue;
      c = Math.cos(theta);
      s = Math.sin(theta);
      u += w * ((c - 1) * (x - tx) - s * (y - ty));
      v += w * (s * (x - tx) + (c - 1) * (y - ty));
    }
    u -= spec.tie[0];
    v -= spec.tie[1];
    const at = Math.max(0, Math.min(N, (this.dx * u + this.dy * v) / this.step));
    const i = Math.min(N - 1, Math.floor(at)),
      f = at - i;
    const phi = this.angle[i] + f * (this.angle[i + 1] - this.angle[i]);
    const p = u - this.dx * at * this.step,
      q = v - this.dy * at * this.step;
    c = Math.cos(phi) * this.scale;
    s = Math.sin(phi) * this.scale;
    out[0] = this.px[i] + f * (this.px[i + 1] - this.px[i]) + c * p - s * q;
    out[1] = this.py[i] + f * (this.py[i + 1] - this.py[i]) + s * p + c * q;
  }
}

interface HeadwearFrame {
  /** Projected seats, in the same model-space pixels as the unwarped artwork. */
  cx: number;
  cy: number;
  pinX: number;
  pinY: number;
  bandX: number;
  bandY: number;
  /** Roll, rest eye-line, horizontal and vertical arc in radians. Yaw and pitch are normalized. */
  eye: number;
  roll: number;
  yaw: number;
  pitch: number;
  turn: number;
  nod: number;
  mid: number;
  tail: number;
  charm: number;
}

/** One rotating crown seat carries a cylindrical hat, its clip and its band.
 * The hinge below the clip and the ribbon have independent angular motion.
 * No hair, breath or ear control is applied a second time to these layers. */
export class Headwear {
  private shape: HatShape | null = null;
  private join!: Seat;
  private readonly ribbon = new Ribbon();
  private readonly out = new Float64Array(2);
  private x = 0;
  private y = 0;
  private c = 1;
  private s = 0;
  private cr = 1;
  private sr = 0;
  private height = 1;
  private opening = 1;
  private rise = 1;
  private width = 1;
  private bend = 0;
  private around = 0;
  private seatX = 0;
  private seatY = 0;
  private clipC = 1;
  private clipS = 0;
  private pendant = 0;
  private bandX = 0;
  private bandY = 0;
  private jewelX = 0;
  private jewelY = 0;
  private jewelC = 1;
  private jewelS = 0;
  private aspect = 1;

  clear(): void {
    this.shape = null;
  }
  layer(id: string): Layer | undefined {
    const cap = this.shape;
    if (!cap) return;
    if (id === cap.part) return 'hat-solid';
    if (id === this.join.part) return 'hat-clip';
    if (id === cap.ribbon.part || id === cap.ribbon.returnPart) return 'hat-ribbon';
    if (id === cap.band.part) return 'hat-band';
  }

  prepare(worn: Wear, frame: HeadwearFrame): void {
    const { cx, cy, pinX, pinY, bandX, bandY, eye, roll, yaw, pitch, turn, nod, mid, tail, charm } =
      frame;
    const h = worn.shape;
    if (!h || !worn.join) {
      this.clear();
      return;
    }
    this.shape = h;
    this.join = worn.join;
    this.x = cx;
    this.y = cy;
    const dx = h.top[0] - h.brim[0],
      dy = h.top[1] - h.brim[1];
    this.height = Math.hypot(dx, dy);
    this.c = -dy / this.height;
    this.s = dx / this.height;

    // The projected axis and minor radius of a tilted cylinder come from
    // the same rotated unit normal. Limit foreshortening before the top
    // would turn edge-on: the painting has no underside.
    const phi = Math.atan2(dx, -dy) - eye;
    const a = 0.57 * turn,
      b = 0.52 * nod;
    const vz = h.opening,
      r = Math.sqrt(1 - vz * vz);
    const vx = Math.sin(phi) * r,
      vy = -Math.cos(phi) * r;
    const ax = vx * Math.cos(a) + vz * Math.sin(a);
    const az = vz * Math.cos(a) - vx * Math.sin(a);
    const ay = vy * Math.cos(b) - az * Math.sin(b);
    const nz = az * Math.cos(b) + vy * Math.sin(b);
    const lean = 0.14 * Math.tanh((Math.atan2(ax, -ay) - phi) / 0.18);
    const angle = roll + phi + eye + lean;
    this.cr = Math.cos(angle);
    this.sr = Math.sin(angle);
    const depthScale = 1 - 0.024 * yaw + 0.009 * pitch;
    this.width = depthScale * (1 - 0.067 * yaw * yaw);
    this.rise = depthScale * (1 + 0.46 * (Math.hypot(ax, ay) / r - 1));
    this.opening = depthScale * (1 + 0.17 * Math.tanh((nz - vz) / 0.25));
    this.bend = 0.024 * pitch;
    this.around = 0.04 * yaw;

    this.hat(h, ...this.join.at);
    const clipAngle = roll + 0.105 * yaw + 0.02 * pitch,
      clipScale = 1 + 0.036 * yaw - 0.009 * pitch;
    this.clipC = Math.cos(clipAngle) * clipScale;
    this.clipS = Math.sin(clipAngle) * clipScale;
    const u = h.pin[0] - this.join.at[0],
      v = h.pin[1] - this.join.at[1];
    const rx = pinX - (this.out[0] + this.clipC * u - this.clipS * v);
    const ry = pinY - (this.out[1] + this.clipS * u + this.clipC * v);
    // Take up a little of the change in length at the brim. Keep the pin seated on
    // the temple, even when the far side of the scalp recedes during a turn.
    this.x += rx * 0.43;
    this.y += ry * 0.54;
    this.seatX = this.out[0] + rx * 0.945;
    this.seatY = this.out[1] + ry * 0.885;
    this.pendant = 0.21 * Math.tanh(-1.8 * roll - 0.47 * charm - 0.22 * yaw);
    this.pin(h, ...h.ribbon.tie);
    this.ribbon.prepare(
      h.ribbon,
      this.out[0],
      this.out[1],
      clipScale,
      clipAngle,
      roll,
      0.218 * ease(0, 1.055, yaw) - 0.027 * pitch + 0.017 * pitch * pitch,
      mid,
      tail,
      charm
    );
    this.hat(h, ...h.band.end);
    this.bandX = (bandX - this.out[0]) * 0.9;
    this.bandY = (bandY - this.out[1]) * 0.9;
    this.hat(h, ...h.buckle.at);
    this.jewelX = this.out[0];
    this.jewelY = this.out[1];
    const rot = roll + lean;
    this.jewelC = Math.cos(rot) * depthScale;
    this.jewelS = Math.sin(rot) * depthScale;
    this.aspect = 1 - 0.042 * yaw * yaw;
  }

  private hat(h: HatShape, x: number, y: number): void {
    // Resolve in the tilted hat's basis, scaling each ellipse about its
    // own centre. The intervening wall changes height continuously.
    const u = x - h.brim[0],
      v = y - h.brim[1];
    const a = u * this.c + v * this.s,
      b = v * this.c - u * this.s;
    const w = ease(-this.height, 0, b);
    const wall = ease(-0.74 * this.height, -0.11 * this.height, b);
    const offset = b + this.height * (1 - wall);
    const arc = h.radius * (1 - (a / h.radius) ** 2);
    const tx = a * this.width + this.around * arc * w;
    const ty = b * this.rise + (this.opening - this.rise) * offset + this.bend * arc * wall;
    this.out[0] = this.x + tx * this.cr - ty * this.sr;
    this.out[1] = this.y + tx * this.sr + ty * this.cr;
  }

  private pin(h: HatShape, x: number, y: number): void {
    const [px, py] = h.pendant;
    const unit = h.radius;
    let dx = x - this.join.at[0],
      dy = y - this.join.at[1];
    if (y > py - 0.04 * unit) {
      // Only the two hanging diamonds turn about the eyelet. The folded
      // ribbon beside them stays with the pin.
      const drop = Math.max(0, y - py);
      const across = x - px + 0.18 * drop;
      const left = ease(0.106 * unit, 0.174 * unit + 0.48 * drop, -across);
      const right = ease(0.009 * unit, 0.068 * unit, x - px - 0.429 * drop);
      const free = 1 - left - right;
      const angle = this.pendant * ease(-0.04, 0.095, (y - py) / unit) * free;
      const c = Math.cos(angle) - 1,
        s = Math.sin(angle);
      dx += c * (x - px) - s * (y - py);
      dy += s * (x - px) + c * (y - py);
    }
    this.out[0] = this.seatX + this.clipC * dx - this.clipS * dy;
    this.out[1] = this.seatY + this.clipS * dx + this.clipC * dy;
    const q = (y - this.join.at[1] - 0.49 * (x - this.join.at[0])) / this.join.reach;
    const w = 1 - strap((q + 0.025) / 1.032);
    if (w > 0) {
      const ax = this.out[0],
        ay = this.out[1];
      this.hat(h, x, y);
      this.out[0] = ax + (this.out[0] - ax) * w;
      this.out[1] = ay + (this.out[1] - ay) * w;
    }
  }

  map(layer: Layer, x: number, y: number): Float64Array {
    const h = this.shape!;
    if (layer === 'hat-ribbon') this.ribbon.map(h.ribbon, x, y, this.out);
    else if (layer === 'hat-clip') this.pin(h, x, y);
    else {
      this.hat(h, x, y);
      // Preserve the plane of the buckle. The surrounding cloth takes up the
      // difference between the front plane and the curved wall of the hat.
      const dx = x - h.buckle.at[0],
        dy = y - h.buckle.at[1];
      const radius = h.buckle.radius;
      const r2 = (dx * dx + dy * dy) / (radius * radius);
      if (r2 < 7.5) {
        const t = r2 / 7.5;
        const blend = (1 - t) * (1 - t) * (1 - t) * (1 + 3 * t);
        this.out[0] +=
          (this.jewelX + dx * this.aspect * this.jewelC - dy * this.jewelS - this.out[0]) * blend;
        this.out[1] +=
          (this.jewelY + dx * this.aspect * this.jewelS + dy * this.jewelC - this.out[1]) * blend;
      }
      if (layer === 'hat-solid' && x < this.join.at[0] + this.join.reach) {
        const u = x - this.join.at[0],
          v = y - this.join.at[1];
        const d = (u + 0.28 * v) / this.join.reach;
        const w = (1 - ease(0.16, 0.62, d)) * (1 - ease(0.57, 1, v / this.join.reach));
        if (w > 0) {
          const a = this.out[0],
            b = this.out[1];
          this.pin(h, x, y);
          this.out[0] = a + (this.out[0] - a) * w;
          this.out[1] = b + (this.out[1] - b) * w;
        }
      }
      if (layer === 'hat-band') {
        const t = ease(h.band.seat[1], h.band.end[1], y);
        this.out[0] += this.bandX * t;
        this.out[1] += this.bandY * t;
      }
    }
    return this.out;
  }
}
