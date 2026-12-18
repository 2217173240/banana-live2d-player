/** A continuous front surface shared by the fringe and both halves of each side lock. */
function ease(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** Depth in the frame of the tilted eye line. Bounded slope past the temples and under the hat. */
export function frontDepth(x: number, h: number, curve: number): number {
  const q = x * x;
  // Ease the last part of the dome instead of pinching it into the hat.
  const u = h <= 0.82 ? h : 1 - 0.18 / (1 + (h - 0.82) / 0.18);
  const z = u * u * u * u;
  const top = Math.sqrt(1 - z / (1 + 0.18 * z));
  const lead = (0.056 * (1 - ease(0.06, 0.75, u))) / (1 + 2 * q);
  return (top * (1 - q)) / (1 + curve * q) + lead;
}

interface FrontAnchors {
  bangsCx: number;
  bangsHalfW: number;
  bangsTopY: number;
  bangsH: number;
  sideHairLTopY: number;
  sideHairRTopY: number;
  sideHairLH: number;
  sideHairRH: number;
}

export class FrontHair {
  active = false;
  dx = 0;
  dy = 0;
  private span = 1;
  private front = 0;
  private mid = 0;
  private tip = 0;
  private readonly guard = [
    { x: 0, y: 0, dx: 0 },
    { x: 0, y: 0, dx: 0 },
  ];

  prepare(span: number, front: number, mid: number, tip: number): void {
    this.span = span;
    this.front = front;
    this.mid = mid;
    this.tip = tip;
    this.guard[0].dx = this.guard[1].dx = 0;
  }

  /** Bend a rooted length. Below the end of the bangs only the two-link side swing remains. */
  swing(x: number, y: number, a: FrontAnchors): void {
    const left = ease(-0.55, 0.55, (x - a.bangsCx) / a.bangsHalfW);
    const height = a.sideHairRH + left * (a.sideHairLH - a.sideHairRH);
    const root = a.sideHairRTopY + left * (a.sideHairLTopY - a.sideHairRTopY);
    const t = Math.max(0, (y - root) / height);
    const f = Math.max(0, (y - a.bangsTopY) / a.bangsH);
    const across = Math.abs(x - a.bangsCx) / a.bangsHalfW;
    const side = 1 - (1 - ease(0.15, 1.53, across)) * (1 - ease(0.79, 1.45, f));
    const wide = 1 + 0.15 * ease(0.8, 1.88, across);
    const lock = (this.mid * 0.08 * ease(0.1, 1.05, t) + this.tip * 0.148 * t * t) * wide;
    const fringe = this.front * 0.074 * f * f * (1.87 - 0.87 * f);
    this.dx = this.span * (fringe + (lock - fringe) * side);
    const length = (a.bangsH + (height - a.bangsH) * side) * 0.7;
    this.dy = (-0.5 * this.dx * this.dx) / length;
  }

  /** Measure clearance once per temple, then ease the whole lock over the eye. */
  setGuard(index: number, x: number, y: number, gap: number, turn: number): void {
    const g = this.guard[index];
    g.x = x;
    g.y = y;
    // A lock pressed towards an eye yields more than one already swinging clear of it.
    const push = gap > 0 ? (gap * gap) / (gap + 1.4) : 0;
    const follow = gap < 0 ? (0.2 * turn * gap * gap) / (gap - 2) : 0;
    g.dx = (index === 0 ? 1 : -1) * (push + follow);
  }

  clearance(x: number, y: number): number {
    const mid = (this.guard[0].x + this.guard[1].x) * 0.5;
    const g = this.guard[x > mid ? 0 : 1];
    const u = Math.abs(x - mid) / this.span;
    const v = (y - g.y) / (1.08 * this.span);
    const w = ease(0, 0.79, u) * (1 - 0.37 * ease(0.9, 1.76, u));
    return g.dx * w * (1 - ease(0.1, 1.13, Math.abs(v)));
  }
}
