/**
 * Glue: keep the seam between two parts closed whatever the deformers do to each.
 *
 * Pairs are found by position, not vertex number: at load every vertex of part A within `near`
 * px of part B (optionally inside a box) is paired with B's nearest vertex, and the other way
 * round. So glue fits grid and mesh parts alike and survives regenerating a mesh.
 *
 * Each frame, after every part is deformed (and grips applied), each glued vertex's displacement
 * from rest moves toward the weighted mean of its pairs' displacements:
 *   d = weight * dA + (1 - weight) * dB,   dA' = lerp(dA, d, s),   dB' = lerp(dB, d, s)
 * Working on displacements keeps the pair's rest offset, so parts that merely touch stay touching.
 * A vertex in several pairs needs a few rounds to settle; the closed seam is solved first and
 * strength then blends toward it (see applyGlues), independent of the order of glues or pairs.
 */

export interface GlueStrength {
  readonly param: string;
  readonly keys: readonly number[];
  readonly values: readonly number[];
}

export interface RigGlue {
  readonly id: string;
  readonly a: string;
  readonly b: string;
  /** Pairing distance at rest, canvas px. */
  readonly near: number;
  /** Only vertices inside this box (canvas px) are paired. */
  readonly within?: {
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
  };
  /** Share of A in the meeting point: 1 = B follows A, 0 = A follows B. */
  readonly weight: number;
  /** 0..1, constant or over one parameter (piecewise linear, held past the ends). */
  readonly strength: number | GlueStrength;
  readonly mirrorOf?: string;
}

/** Vertex pairs [iA, iB, ...] (indices into each part's vertex list) for one glue. */
export function gluePairs(
  restA: ArrayLike<number>,
  restB: ArrayLike<number>,
  near: number,
  within?: RigGlue['within']
): number[] {
  const inBox = (x: number, y: number) =>
    !within ||
    (x >= within.x && x <= within.x + within.w && y >= within.y && y <= within.y + within.h);
  const nearest = (P: ArrayLike<number>, i: number, Q: ArrayLike<number>): number => {
    const x = P[2 * i],
      y = P[2 * i + 1];
    let best = -1,
      bd = near * near;
    for (let j = 0; j < Q.length / 2; j++) {
      if (!inBox(Q[2 * j], Q[2 * j + 1])) continue;
      const d = (Q[2 * j] - x) ** 2 + (Q[2 * j + 1] - y) ** 2;
      if (d <= bd) {
        bd = d;
        best = j;
      }
    }
    return best;
  };
  const seen = new Set<number>();
  const pairs: number[] = [];
  const push = (ia: number, ib: number) => {
    const k = ia * 65536 + ib;
    if (!seen.has(k)) {
      seen.add(k);
      pairs.push(ia, ib);
    }
  };
  for (let i = 0; i < restA.length / 2; i++) {
    if (!inBox(restA[2 * i], restA[2 * i + 1])) continue;
    const j = nearest(restA, i, restB);
    if (j >= 0) push(i, j);
  }
  for (let j = 0; j < restB.length / 2; j++) {
    if (!inBox(restB[2 * j], restB[2 * j + 1])) continue;
    const i = nearest(restB, j, restA);
    if (i >= 0) push(i, j);
  }
  return pairs;
}

/** Strength at the current parameter value. */
export function glueStrengthAt(
  s: RigGlue['strength'],
  params: Readonly<Record<string, number>>
): number {
  if (typeof s === 'number') return s;
  const v = params[s.param];
  const { keys, values } = s;
  if (!(v > keys[0])) return values[0];
  if (v >= keys[keys.length - 1]) return values[values.length - 1];
  let k = 0;
  while (k < keys.length - 2 && v > keys[k + 1]) k++;
  const t = (v - keys[k]) / (keys[k + 1] - keys[k]);
  return values[k] * (1 - t) + values[k + 1] * t;
}

export interface GlueSide {
  readonly rest: ArrayLike<number>;
  readonly live: Float32Array;
}

/**
 * Applies a set of glues in place. Each entry: the two sides, its pairs, weight and strength.
 *
 * First the fully closed seam is solved (a vertex in several pairs needs a few rounds: each round
 * moves every glued vertex to the mean of its pairs' meeting points, read from the previous
 * round), then every glued vertex moves `strength` of the way from where the deformers put it to
 * that closed position. So strength 1 closes the seam and 0.5 closes half of it, whatever the
 * number of rounds, and the result does not depend on the order of glues or pairs.
 */
export function applyGlues(
  entries: readonly {
    a: GlueSide;
    b: GlueSide;
    pairs: readonly number[];
    weight: number;
    strength: number;
  }[],
  rounds = 8
): void {
  const live = entries.filter((g) => g.strength > 0 && g.pairs.length);
  if (!live.length) return;
  // Working copies per side (closed solution) and the strength each vertex should end up with.
  const sides = new Map<
    Float32Array,
    {
      rest: ArrayLike<number>;
      pre: Float32Array;
      cur: Float32Array;
      s: Float32Array;
      n: Float32Array;
    }
  >();
  const side = (g: GlueSide) => {
    let e = sides.get(g.live);
    if (!e) {
      e = {
        rest: g.rest,
        pre: g.live.slice(),
        cur: g.live.slice(),
        s: new Float32Array(g.live.length / 2),
        n: new Float32Array(g.live.length / 2),
      };
      sides.set(g.live, e);
    }
    return e;
  };
  for (const g of live) {
    const ea = side(g.a),
      eb = side(g.b);
    for (let k = 0; k < g.pairs.length; k += 2) {
      const ia = g.pairs[k],
        ib = g.pairs[k + 1];
      ea.s[ia] += g.strength;
      ea.n[ia]++;
      eb.s[ib] += g.strength;
      eb.n[ib]++;
    }
  }
  for (let round = 0; round < rounds; round++) {
    const sum = new Map<Float32Array, Float32Array>();
    for (const e of sides.values()) sum.set(e.cur, new Float32Array(e.cur.length));
    for (const g of live) {
      const ea = side(g.a),
        eb = side(g.b),
        w = g.weight;
      const sa = sum.get(ea.cur)!,
        sb = sum.get(eb.cur)!;
      for (let k = 0; k < g.pairs.length; k += 2) {
        const ia = g.pairs[k],
          ib = g.pairs[k + 1];
        const dax = ea.cur[2 * ia] - ea.rest[2 * ia],
          day = ea.cur[2 * ia + 1] - ea.rest[2 * ia + 1];
        const dbx = eb.cur[2 * ib] - eb.rest[2 * ib],
          dby = eb.cur[2 * ib + 1] - eb.rest[2 * ib + 1];
        const mx = w * dax + (1 - w) * dbx,
          my = w * day + (1 - w) * dby;
        sa[2 * ia] += ea.rest[2 * ia] + mx;
        sa[2 * ia + 1] += ea.rest[2 * ia + 1] + my;
        sb[2 * ib] += eb.rest[2 * ib] + mx;
        sb[2 * ib + 1] += eb.rest[2 * ib + 1] + my;
      }
    }
    for (const e of sides.values()) {
      const sm = sum.get(e.cur)!;
      for (let i = 0; i < e.n.length; i++) {
        if (!e.n[i]) continue;
        e.cur[2 * i] = sm[2 * i] / e.n[i];
        e.cur[2 * i + 1] = sm[2 * i + 1] / e.n[i];
      }
    }
  }
  for (const [out, e] of sides) {
    for (let i = 0; i < e.n.length; i++) {
      if (!e.n[i]) continue;
      const s = Math.min(1, e.s[i] / e.n[i]);
      out[2 * i] = e.pre[2 * i] + s * (e.cur[2 * i] - e.pre[2 * i]);
      out[2 * i + 1] = e.pre[2 * i + 1] + s * (e.cur[2 * i + 1] - e.pre[2 * i + 1]);
    }
  }
}
