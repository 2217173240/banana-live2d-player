type BackKeys = { left: readonly number[]; right: readonly number[] };

function tangent(a: number, b: number): number {
  return a * b > 0 ? (2 * a * b) / (a + b) : 0;
}

/** Interpolate the travel of the hidden hemisphere, not the gain alone. Linear
 * gain changes gave the rim a visible change of velocity at each five-degree key.
 * Harmonic tangents preserve monotonic travel and the two sides meet at rest. */
export function rearGain(keys: BackKeys | undefined, yaw: number): number {
  if (!keys) return 1;
  const gains = yaw < 0 ? keys.left : keys.right;
  const x = Math.min(6, Math.abs(yaw) * 6);
  const m0 = tangent(keys.left[0], keys.right[0]);
  if (x < 1e-6) return m0;
  const i = Math.min(5, Math.floor(x)),
    f = x - i;
  const a = i === 0 ? 0 : gains[i - 1] * i;
  const b = gains[i] * (i + 1);
  const d = b - a;
  const before = i <= 1 ? a : a - gains[i - 2] * (i - 1);
  const after = i === 5 ? d : gains[i + 1] * (i + 2) - b;
  const m = i === 0 ? m0 : tangent(before, d);
  const n = tangent(d, after);
  return (a + f * (m + f * (3 * d - 2 * m - n + f * (m + n - 2 * d)))) / x;
}

/** Use the existing mesh budget on painted pixels, preserving the outer UVs.
 * Some wide sheets contain only a small painted strip in the middle. */
export function paintedGrid(
  alpha: { w: number; h: number; data: Uint8Array },
  cols: number,
  rows: number
) {
  const { w, h, data } = alpha;
  let left = w,
    top = h,
    right = 0,
    bottom = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (data[y * w + x] > 3) {
        left = Math.min(x, left);
        top = Math.min(y, top);
        right = Math.max(x + 1, right);
        bottom = Math.max(y + 1, bottom);
      }
  function axis(n: number, start: number, end: number, size: number) {
    if (n < 8 || end <= start || end - start > size * 0.75) return null;
    const pad = Math.max(4, ((end - start) * 1.5) / n);
    const a = Math.max(0, start - pad) / size,
      b = Math.min(size, end + pad) / size;
    const first = a > 0 ? 1 : 0,
      last = b < 1 ? n - 1 : n;
    const points = Array.from(
      { length: n + 1 },
      (_, i) => a + ((b - a) * (i - first)) / (last - first)
    );
    points[0] = 0;
    points[n] = 1;
    return points;
  }
  return { u: axis(cols, left, right, w), v: axis(rows, top, bottom, h) };
}

/** The view of the hair hanging behind the neck, in interocular spans. */
export class RearHair {
  active = false;
  private dx = 0;
  private dy = 0;
  private squeeze = 0;
  private tilt = 0;

  prepare(depth: number, yaw: number, pitch: number, turn: number): void {
    this.active = depth > 0;
    if (!this.active) return;
    const angle = Math.max(-1, Math.min(1, yaw)) * turn;
    const nod = Math.max(-1, Math.min(1, pitch));
    // The hanging curtain is pulled by the rear of the skull. The section lying
    // over the shoulders does not inherit the full pitch or yaw of the head.
    this.dx = -depth * Math.sin(angle) * (0.84 + 0.045 * nod);
    this.dy = depth * nod * (0.185 + 0.045 * nod);
    this.squeeze = (Math.cos(angle) - 1) * 0.22;
    this.tilt = Math.sin(angle) * nod * 0.07;
  }

  offset(u: number, v: number, out: { du: number; dv: number }): void {
    // Rolls off at the outer edge so neither fan can overtake its own roots.
    const side = u / Math.sqrt(1 + 0.21 * u * u);
    const crown = Math.min(1, Math.max(0, (-v - 0.15) / 1.7));
    const h = crown * crown * (3 - 2 * crown);
    out.du = this.dx * (1 - 0.23 * h) + this.squeeze * side;
    out.dv = this.dy * (1 - 0.13 * h) + this.tilt * side;
  }
}

/** Smooth continuation of max(0,1-x²) at both temples and under the hat. */
export function rimDepth(x: number, h: number): number {
  const q = 1 - x * x,
    p = 1 - h * h * h * h;
  const w = 0.5 * (q + Math.sqrt(q * q + 0.0144));
  const r = 0.5 * (p + Math.sqrt(p * p + 0.0121));
  return w * Math.sqrt(r);
}

/** The long locks fan out over the shoulders. Distance along that fan releases
 * the head tilt even on the locks that have curled upwards at their tips. */
export function releaseTilt(x: number, y: number, span: number): number {
  if (y <= 0) return 0;
  const h = Math.min(1, y / (1.86 * span));
  const t = h * h * (3 - 2 * h);
  const r2 = (x * x + y * y) / (span * span);
  if (r2 <= 2.25) return 0;
  if (r2 >= 32.49) return t;
  const u = Math.log(r2 / 2.25) / Math.log(32.49 / 2.25);
  return t * u * u * (3 - 2 * u);
}
