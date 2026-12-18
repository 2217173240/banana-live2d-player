/**
 * Fairs the outline of a turned face (rig.json faceTurn.fairOutline).
 *
 * The turn moves the outline row by row from measured tables. The steps between their rows, and
 * small bumps of the drawing that lie under the hair from the front, show as a wavy cheek and jaw
 * once the head turns. For each pose the cheek-to-chin line on either side is refitted by a local
 * quadratic along its length, which keeps its bends and takes out the waves, and the face is moved
 * by the difference. Each side is fitted on its own, so the chin keeps its corner, and both meet
 * half way between their ends.
 */

/** Front-view edges, one row per `step` of height, in the eye-line frame (span units). */
export interface FairRows {
  readonly v0: number;
  readonly step: number;
  /** Left and right edge per row. */
  readonly edges: readonly [Float32Array, Float32Array];
}

/** Length beside the chin tip, in spans, over which the two sides come together. */
const JOIN = 0.1;
/** Canvas px from the edge up to which points go with the line, and where that has eased out. */
const LINE_NEAR = 4,
  LINE_FAR = 50;

/** Height from which points beside the line go with it, and the numbers kept per point. */
const HOLD_FROM = 0.2,
  NEAR = 9;

const smooth = (t: number): number => {
  t = Math.max(0, Math.min(1, t));
  return t * t * (3 - 2 * t);
};

/** Reads the edges finer than a texel, so the fit does not answer to rounding. */
export function traceFairRows(
  alphaAt: (u: number, v: number) => number,
  uMin: number,
  uMax: number,
  vFrom: number,
  vTo: number,
  step = 0.01
): FairRows | null {
  const du = 0.004,
    L: number[] = [],
    R: number[] = [];
  const cross = (u: number, v: number, dir: number): number => {
    const a = alphaAt(u - dir * du, v),
      b = alphaAt(u, v);
    return u - (b > a ? (dir * du * (b - 128)) / (b - a) : 0);
  };
  for (let v = vFrom; v <= vTo; v += step) {
    let l = uMin,
      r = uMax;
    while (l < uMax && alphaAt(l, v) < 128) l += du;
    if (l >= uMax) break;
    while (r > l && alphaAt(r, v) < 128) r -= du;
    L.push(cross(l, v, 1));
    R.push(cross(r, v, -1));
  }
  if (L.length < 10) return null;
  return { v0: vFrom, step, edges: [Float32Array.from(L), Float32Array.from(R)] };
}

/**
 * Local quadratic fit along a line of points [x, y, x, y, ...], written to `out` as the shift of
 * each point. `reach` is the half window, `at` takes the length along the line.
 */
function fairLine(p: Float32Array, reach: number, out: Float32Array, at: Float32Array): void {
  const n = p.length / 2;
  at[0] = 0;
  for (let i = 1; i < n; i++)
    at[i] = at[i - 1] + Math.hypot(p[2 * i] - p[2 * i - 2], p[2 * i + 1] - p[2 * i - 1]);
  let from = 0;
  for (let i = 0; i < n; i++) {
    let s0 = 0,
      s1 = 0,
      s2 = 0,
      s3 = 0,
      s4 = 0,
      x0 = 0,
      x1 = 0,
      x2 = 0,
      y0 = 0,
      y1 = 0,
      y2 = 0,
      count = 0;
    while (at[i] - at[from] >= reach) from++;
    for (let k = from; k < n && at[k] - at[i] < reach; k++) {
      const t = (at[k] - at[i]) / reach,
        a = Math.abs(t);
      // Weighted by the length each point stands for: rows crowd where the line is steep.
      const len = (at[Math.min(n - 1, k + 1)] - at[Math.max(0, k - 1)]) / 2;
      const w = (1 - a * a * a) ** 3 * len,
        x = p[2 * k] - p[2 * i],
        y = p[2 * k + 1] - p[2 * i + 1];
      s0 += w;
      s1 += w * t;
      s2 += w * t * t;
      s3 += w * t * t * t;
      s4 += w * t * t * t * t;
      x0 += w * x;
      x1 += w * x * t;
      x2 += w * x * t * t;
      y0 += w * y;
      y1 += w * y * t;
      y2 += w * y * t * t;
      count++;
    }
    const a = s2 * s4 - s3 * s3,
      b = s2 * s3 - s1 * s4,
      c = s1 * s3 - s2 * s2,
      det = s0 * a + s1 * b + s2 * c;
    const ok = count > 4 && det > 1e-9 * s0 * s0 * s0;
    const k = ok ? 1 / det : 0;
    out[2 * i] = (a * x0 + b * x1 + c * x2) * k;
    out[2 * i + 1] = (a * y0 + b * y1 + c * y2) * k;
  }
}

/** The shift of the face for one pose, read back by rest height and distance from the edges. */
export class OutlineFair {
  active = false;
  private rows: FairRows | null = null;
  private line = new Float32Array(0);
  /** Whole shift of each edge point from rest, canvas px; the painted line takes it as it is. */
  private travel: [Float32Array, Float32Array] = [new Float32Array(0), new Float32Array(0)];
  private along: [Float32Array, Float32Array] = [new Float32Array(0), new Float32Array(0)];
  private amount = 0;
  private span = 1;
  private shift: [Float32Array, Float32Array] = [new Float32Array(0), new Float32Array(0)];

  /**
   * `place` gives the live canvas point of a rest point; `amount` (0..1) and the top of the rows
   * ease the shift in. `span` is the length of one unit in canvas px, `reach` in units.
   */
  prepare(
    rows: FairRows | null,
    amount: number,
    reach: number,
    span: number,
    /** Writes the live canvas point, and the rest point two places on. */
    place: (u: number, v: number, out: Float32Array) => void
  ): void {
    this.active = !!rows && amount > 0;
    if (!rows || !this.active) return;
    const n = rows.edges[0].length;
    if (this.line.length !== 2 * n) {
      this.line = new Float32Array(2 * n);
      this.shift = [new Float32Array(2 * n), new Float32Array(2 * n)];
      this.travel = [new Float32Array(2 * n), new Float32Array(2 * n)];
      this.along = [new Float32Array(n), new Float32Array(n)];
    }
    if (this.rows !== rows || this.span !== span) this.near.length = 0;
    this.cursor = 0;
    this.rows = rows;
    this.amount = amount;
    this.span = span;
    for (const side of [0, 1] as const) {
      const out = this.shift[side];
      const go = this.travel[side],
        at = this.point;
      for (let i = 0; i < n; i++) {
        place(rows.edges[side][i], rows.v0 + i * rows.step, at);
        this.line[2 * i] = at[0];
        this.line[2 * i + 1] = at[1];
        go[2 * i] = at[0] - at[2];
        go[2 * i + 1] = at[1] - at[3];
      }
      fairLine(this.line, reach * span, out, this.along[side]);
    }
    const [a, b] = this.shift,
      end = 2 * n - 2;
    const ex = (a[end] + b[end]) / 2,
      ey = (a[end + 1] + b[end + 1]) / 2;
    for (const side of [0, 1] as const) {
      const out = this.shift[side],
        go = this.travel[side],
        at = this.along[side];
      const dx = ex - out[end],
        dy = ey - out[end + 1];
      for (let i = 0; i < n; i++) {
        const k = amount * smooth((i * rows.step) / 0.3);
        const j = 1 - smooth((at[n - 1] - at[i]) / (JOIN * span));
        out[2 * i] = (out[2 * i] + dx * j) * k;
        out[2 * i + 1] = (out[2 * i + 1] + dy * j) * k;
        go[2 * i] += out[2 * i];
        go[2 * i + 1] += out[2 * i + 1];
      }
    }
  }

  private readonly point = new Float32Array(4);

  /**
   * Beside the edge a point goes with the nearest point of the line instead of its own row: rows
   * sliding past each other would smear the painted line where the chin swings. From the mouth
   * down only; the cheek beside the far eye is drawn together too closely for it. `du`, `dv` is the
   * plain turn's canvas shift of the point; `out` holds the correction so far.
   */
  private hold(u: number, v: number, du: number, dv: number, out: Float32Array): void {
    if (v <= HOLD_FROM) return;
    const c = this.near,
      o = NEAR * this.cursor++;
    if (c[o] !== u || c[o + 1] !== v) this.findNear(u, v, o);
    const w = this.amount * c[o + 2];
    if (!w) return;
    let x = 0,
      y = 0;
    for (const side of [0, 1] as const) {
      const share = c[o + 3 + 3 * side];
      if (!share) continue;
      const go = this.travel[side],
        k = 2 * c[o + 4 + 3 * side],
        f = c[o + 5 + 3 * side];
      x += share * (go[k] + (go[k + 2] - go[k]) * f);
      y += share * (go[k + 1] + (go[k + 3] - go[k + 1]) * f);
    }
    out[0] += (x - du - out[0]) * w;
    out[1] += (y - dv - out[1]) * w;
  }

  /**
   * Nearest line points of the rest points, in the order they are read: u, v, weight, then share,
   * row and fraction per side. The same vertices come every frame, so each is looked up once.
   */
  private near: number[] = [];
  private cursor = 0;

  private findNear(u: number, v: number, o: number): void {
    const c = this.near,
      r = this.rows!,
      n = r.edges[0].length,
      far = LINE_FAR / this.span,
      near = LINE_NEAR / this.span;
    const first = Math.max(0, Math.floor((v - far - r.v0) / r.step)),
      last = Math.min(n - 2, Math.ceil((v + far - r.v0) / r.step));
    let sum = 0,
      least = far;
    for (const side of [0, 1] as const) {
      const e = r.edges[side];
      let best = far,
        k = -1,
        f = 0;
      for (let i = first; i <= last; i++) {
        const a = e[i + 1] - e[i],
          px = u - e[i],
          py = v - r.v0 - i * r.step;
        const t = Math.max(0, Math.min(1, (px * a + py * r.step) / (a * a + r.step * r.step)));
        const d = Math.hypot(px - t * a, py - t * r.step);
        if (d < best) [best, k, f] = [d, i, t];
      }
      const w = k < 0 ? 0 : (1 - best / far) ** 2 / (best * best + 1e-6);
      sum += w;
      least = Math.min(least, best);
      c[o + 3 + 3 * side] = w;
      c[o + 4 + 3 * side] = k;
      c[o + 5 + 3 * side] = f;
    }
    c[o] = u;
    c[o + 1] = v;
    c[o + 2] = sum
      ? smooth((v - HOLD_FROM) / 0.3) * (1 - smooth((least - near) / (far - near)))
      : 0;
    if (sum) {
      c[o + 3] /= sum;
      c[o + 6] /= sum;
    }
  }

  /** Canvas shift at rest u, v: all of it at an edge, easing out across the cheek. */
  read(u: number, v: number, du: number, dv: number, out: Float32Array): void {
    out[0] = out[1] = 0;
    const r = this.rows!;
    const n = r.edges[0].length,
      t = Math.min(n - 1, (v - r.v0) / r.step);
    if (t <= 0) return;
    const i = Math.min(n - 2, Math.floor(t)),
      f = t - i;
    for (const side of [0, 1] as const) {
      const e = r.edges[side],
        edge = e[i] + (e[i + 1] - e[i]) * f;
      const w = 1 - smooth((side ? edge - u : u - edge) / 0.4);
      if (w <= 0) continue;
      // Where the face is narrow both edges reach a point; each then has its share by distance.
      const o = r.edges[1 - side],
        other = o[i] + (o[i + 1] - o[i]) * f;
      const share = smooth(Math.abs(u - other) / Math.max(1e-3, Math.abs(edge - other)));
      const s = this.shift[side];
      for (const k of [0, 1] as const)
        out[k] += (s[2 * i + k] + (s[2 * i + 2 + k] - s[2 * i + k]) * f) * w * share;
    }
    this.hold(u, v, du, dv, out);
  }
}
