/**
 * Strands of hanging hair that bend along their own centre line (rig.json `parts[].strand`).
 *
 * A strand is a path from its root to its tip. Its root stays with whatever it grows out of;
 * from there the bend builds up along the length, so the middle swings a little and the tip
 * swings most, and the strand keeps its length instead of being sheared. Two pendulums drive
 * it: the first bends the strand as a whole, the second, which follows later, adds the curl of
 * the last stretch. A strand may grow out of another one and then rides on it.
 *
 * No WebGL here, so the tests run the same arithmetic as the renderer.
 */

export interface StrandSpec {
  /** Centre line at rest, canvas px, root first. */
  readonly path: readonly (readonly [number, number])[];
  /** Id of the strand part this one grows out of. */
  readonly parent?: string;
  /** 0 = an inner strand (short, quick swing) ... 1 = an outer one (wide, slow, late swing). */
  readonly outer: number;
  /** Bend at the tip for a pendulum at 1, radians. */
  readonly amp: number;
}

/** Where a mapped point is written. */
type Out = [number, number] | Float32Array;

/** Pieces the path is cut into; the bend is constant over one. */
const STEPS = 40;

/** Share of the tip's bend reached at s (0 root, 1 tip) by the first and second pendulum. */
export function strandBendAt(s: number, b1: number, b2: number): number {
  const t = s < 0 ? 0 : s > 1 ? 1 : s;
  return 0.5 * b1 * t * t * (3 - 2 * t) + 0.5 * b2 * t * t;
}

function resample(path: StrandSpec['path']): Float64Array {
  // Catmull-Rom through the points, then even steps along the length.
  const fine: number[] = [];
  const at = (i: number) => path[Math.max(0, Math.min(path.length - 1, i))];
  for (let i = 0; i < path.length - 1; i++) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    for (let k = 0; k < 12; k++) {
      const t = k / 12,
        t2 = t * t,
        t3 = t2 * t;
      for (const j of [0, 1] as const) {
        fine.push(
          0.5 *
            (2 * b[j] +
              (c[j] - a[j]) * t +
              (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t2 +
              (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t3)
        );
      }
    }
  }
  const last = path[path.length - 1];
  fine.push(last[0], last[1]);
  const n = fine.length / 2,
    len = new Float64Array(n);
  for (let i = 1; i < n; i++)
    len[i] =
      len[i - 1] + Math.hypot(fine[2 * i] - fine[2 * i - 2], fine[2 * i + 1] - fine[2 * i - 1]);
  const out = new Float64Array((STEPS + 1) * 2);
  for (let i = 0, k = 0; i <= STEPS; i++) {
    const want = (len[n - 1] * i) / STEPS;
    while (k < n - 2 && len[k + 1] < want) k++;
    const f = (want - len[k]) / Math.max(1e-9, len[k + 1] - len[k]);
    out[2 * i] = fine[2 * k] + (fine[2 * k + 2] - fine[2 * k]) * f;
    out[2 * i + 1] = fine[2 * k + 1] + (fine[2 * k + 3] - fine[2 * k + 1]) * f;
  }
  return out;
}

export class Strand {
  private readonly rest: Float64Array;
  private readonly live: Float64Array;
  private readonly angle = new Float64Array(STEPS + 1);
  /** Where along the parent the root sits, in steps. */
  private readonly seat: number;
  readonly spec: StrandSpec;
  readonly parent: Strand | null;

  constructor(spec: StrandSpec, parent: Strand | null) {
    this.spec = spec;
    this.parent = parent;
    this.rest = resample(spec.path);
    this.live = Float64Array.from(this.rest);
    this.seat = parent ? parent.locate(this.rest[0], this.rest[1]) : 0;
  }

  /** The nearest place on the path to a rest point, in steps from the root (fractional). */
  locate(x: number, y: number): number {
    const r = this.rest;
    let best = Infinity,
      at = 0;
    for (let i = 0; i < STEPS; i++) {
      const ax = r[2 * i],
        ay = r[2 * i + 1],
        dx = r[2 * i + 2] - ax,
        dy = r[2 * i + 3] - ay;
      const f = Math.max(
        0,
        Math.min(1, ((x - ax) * dx + (y - ay) * dy) / Math.max(1e-9, dx * dx + dy * dy))
      );
      const d = (ax + dx * f - x) ** 2 + (ay + dy * f - y) ** 2;
      if (d < best) {
        best = d;
        at = i + f;
      }
    }
    return at;
  }

  /**
   * Bends the strand. inner / outer: the two pendulum pairs [whole strand, last stretch].
   * rootDx: how far whatever carries the root has swung (strands without a parent).
   */
  update(
    inner: readonly [number, number],
    outer: readonly [number, number],
    rootDx: number,
    out: Out
  ): void {
    const { outer: o, amp } = this.spec,
      r = this.rest,
      l = this.live;
    const b1 = inner[0] + (outer[0] - inner[0]) * o,
      b2 = inner[1] + (outer[1] - inner[1]) * o;
    let carried = 0;
    if (this.parent) {
      carried = this.parent.map(r[0], r[1], this.seat, out);
      l[0] = out[0];
      l[1] = out[1];
    } else {
      l[0] = r[0] + rootDx;
      l[1] = r[1];
    }
    this.angle[0] = carried;
    for (let i = 1; i <= STEPS; i++) {
      // A push to the right (+) turns a hanging strand counter-clockwise on a y-down canvas.
      const a = carried - amp * strandBendAt((i - 0.5) / STEPS, b1, b2);
      const c = Math.cos(a),
        s = Math.sin(a),
        dx = r[2 * i] - r[2 * i - 2],
        dy = r[2 * i + 1] - r[2 * i - 1];
      l[2 * i] = l[2 * i - 2] + dx * c - dy * s;
      l[2 * i + 1] = l[2 * i - 1] + dx * s + dy * c;
      this.angle[i] = carried - amp * strandBendAt(i / STEPS, b1, b2);
    }
  }

  /** Carries a rest point lying beside the path at `at` steps; returns the bend there. */
  map(x: number, y: number, at: number, out: Out): number {
    const i = Math.min(STEPS - 1, Math.floor(at)),
      f = at - i,
      r = this.rest,
      l = this.live;
    const a = this.angle[i] + (this.angle[i + 1] - this.angle[i]) * f;
    const dx = x - (r[2 * i] + (r[2 * i + 2] - r[2 * i]) * f),
      dy = y - (r[2 * i + 1] + (r[2 * i + 3] - r[2 * i + 1]) * f);
    const c = Math.cos(a),
      s = Math.sin(a);
    out[0] = l[2 * i] + (l[2 * i + 2] - l[2 * i]) * f + dx * c - dy * s;
    out[1] = l[2 * i + 1] + (l[2 * i + 3] - l[2 * i + 1]) * f + dx * s + dy * c;
    return a;
  }
}

/** Builds every strand, parents first. Throws on an unknown parent or a loop. */
export function buildStrands(specs: ReadonlyMap<string, StrandSpec>): Map<string, Strand> {
  const done = new Map<string, Strand>();
  const open = new Set<string>();
  const make = (id: string): Strand => {
    const had = done.get(id);
    if (had) return had;
    const spec = specs.get(id);
    if (!spec) throw new Error(`strand parent "${id}" is not a strand`);
    if (open.has(id)) throw new Error(`strand "${id}" grows out of itself`);
    open.add(id);
    const strand = new Strand(spec, spec.parent ? make(spec.parent) : null);
    done.set(id, strand);
    return strand;
  };
  for (const id of specs.keys()) make(id);
  return done; // insertion order: every parent comes before its children
}
