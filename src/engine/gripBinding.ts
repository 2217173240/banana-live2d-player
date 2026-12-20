/**
 * Grip binding: keep a point of one part (e.g. a hand holding up a skirt) locked onto the live,
 * deformed position of the same canvas point on another part.
 *
 * Pure helpers over the renderer's regular (optionally refined) vertex grids so they can be unit
 * tested without WebGL. Positions are interleaved [x0, y0, x1, y1, ...] in canvas pixels, laid out
 * row-major with (cols + 1) * (rows + 1) vertices.
 */

import type { PartGrip, PartGripMode } from '../types/live2d.ts';

export function resolveEffectiveGripMode(
  grip: Readonly<PartGrip>,
  isPendantRole: boolean
): PartGripMode {
  if (grip.mode) return grip.mode;
  if (grip.at2) return 'rigid';
  return isPendantRole ? 'pendulum' : 'blend';
}

export interface GripGridMesh {
  readonly positions: Float32Array;
  readonly cols: number;
  readonly rows: number;
  /** Normalized [0, 1] column breaks when the grid was locally refined; null for a uniform grid. */
  readonly uBreaks: readonly number[] | null;
  readonly vBreaks: readonly number[] | null;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Places the shoulder axis and grip point on grid vertices so interpolation neither weakens the grip offset nor drags the shoulder axis. */
export function gripAxisBreaks(
  breaks: readonly number[] | null,
  count: number,
  start: number,
  length: number,
  pivot: number,
  grip: number
): number[] {
  const points = new Set(breaks ?? Array.from({ length: count + 1 }, (_, i) => i / count));
  points.add(clamp01((pivot - start) / length));
  points.add(clamp01((grip - start) / length));
  return [...points].sort((a, b) => a - b);
}

/** Cell index and in-cell fraction for a normalized coordinate. */
function locate(
  t: number,
  n: number,
  breaks: readonly number[] | null,
  out: Float64Array,
  slot: number
): void {
  if (!breaks) {
    const s = t * n;
    const i = Math.min(n - 1, Math.max(0, Math.floor(s)));
    out[slot] = i;
    out[slot + 1] = s - i;
    return;
  }
  let i = 0;
  while (i < n - 1 && breaks[i + 1] < t) i++;
  const span = breaks[i + 1] - breaks[i];
  out[slot] = i;
  out[slot + 1] = span > 1e-9 ? clamp01((t - breaks[i]) / span) : 0;
}

const cell = new Float64Array(4);

/**
 * Writes the deformed position of rest-pose canvas point (px, py) into out[0], out[1]
 * using the same two triangles as the WebGL index buffer (top right to bottom left).
 */
export function sampleGridInto(
  mesh: GripGridMesh,
  px: number,
  py: number,
  out: Float32Array
): void {
  const u = clamp01((px - mesh.x) / Math.max(1e-6, mesh.w));
  const v = clamp01((py - mesh.y) / Math.max(1e-6, mesh.h));
  locate(u, mesh.cols, mesh.uBreaks, cell, 0);
  locate(v, mesh.rows, mesh.vBreaks, cell, 2);
  const c = cell[0];
  const fu = cell[1];
  const r = cell[2];
  const fv = cell[3];
  const stride = mesh.cols + 1;
  const p = mesh.positions;
  const i00 = (r * stride + c) * 2;
  const i10 = i00 + 2;
  const i01 = i00 + stride * 2;
  const i11 = i01 + 2;
  const w11 = Math.max(0, fu + fv - 1);
  const w00 = Math.max(0, 1 - fu - fv);
  const w10 = fu - w11;
  const w01 = fv - w11;
  out[0] = p[i00] * w00 + p[i10] * w10 + p[i01] * w01 + p[i11] * w11;
  out[1] = p[i00 + 1] * w00 + p[i10 + 1] * w10 + p[i01 + 1] * w01 + p[i11 + 1] * w11;
}

/**
 * Smooth 0..1 weight of a rest-pose point along the root -> grip axis: 0 at (and behind) the root
 * pivot, 1 at (and beyond) the grip point, so the shoulder stays put while the hand follows.
 */
export function gripWeight(
  px: number,
  py: number,
  rootX: number,
  rootY: number,
  gripX: number,
  gripY: number
): number {
  const ax = gripX - rootX;
  const ay = gripY - rootY;
  const len2 = ax * ax + ay * ay;
  if (len2 < 1e-6) return 1;
  const t = clamp01(((px - rootX) * ax + (py - rootY) * ay) / len2);
  return t * t * (3 - 2 * t);
}

export interface GripOrderNode {
  readonly id: string;
  readonly grip?: { readonly part: string; readonly part2?: string };
}

/**
 * Validates that grip bindings form an acyclic directed graph over unique target IDs (across both
 * `grip.part` and `grip.part2` edges) and returns the gripped nodes ordered target-before-source
 * (deterministic topological order).
 */
export function resolveGripOrder<T extends GripOrderNode>(parts: readonly T[]): T[] {
  const byId = new Map<string, T>();
  const duplicateIds = new Set<string>();
  for (const part of parts) {
    if (byId.has(part.id)) {
      duplicateIds.add(part.id);
    } else {
      byId.set(part.id, part);
    }
  }

  const validateTarget = (source: T, targetId: string): void => {
    if (targetId === source.id) {
      throw new Error(`Invalid grip cycle: ${source.id} -> ${targetId}`);
    }
    if (duplicateIds.has(targetId) || !byId.has(targetId)) {
      throw new Error(`Invalid grip on "${source.id}": expected one unique target "${targetId}"`);
    }
  };

  for (const part of parts) {
    const grip = part.grip;
    if (!grip) continue;
    validateTarget(part, grip.part);
    if (grip.part2 !== undefined) {
      validateTarget(part, grip.part2);
    }
  }

  // 0 = unvisited, 1 = visiting (active stack), 2 = visited
  const state = new Map<T, 0 | 1 | 2>();
  const stack: T[] = [];
  const ordered: T[] = [];

  const visit = (node: T): void => {
    const current = state.get(node) ?? 0;
    if (current === 2) return;
    if (current === 1) {
      const start = stack.indexOf(node);
      const cycle = [...stack.slice(start).map((n) => n.id), node.id];
      throw new Error(`Invalid grip cycle: ${cycle.join(' -> ')}`);
    }
    state.set(node, 1);
    stack.push(node);
    const grip = node.grip;
    if (grip) {
      visit(byId.get(grip.part)!);
      if (grip.part2 !== undefined && grip.part2 !== grip.part) {
        visit(byId.get(grip.part2)!);
      }
      ordered.push(node);
    }
    stack.pop();
    state.set(node, 2);
  };

  for (const part of parts) {
    if (part.grip) {
      visit(part);
    }
  }

  return ordered;
}

/** Adds (dx, dy) to every deformed vertex, weighted by its rest-pose position along root -> grip. */
export function applyGripOffsetInPlace(
  deformed: Float32Array,
  base: Float32Array,
  rootX: number,
  rootY: number,
  gripX: number,
  gripY: number,
  dx: number,
  dy: number
): void {
  if (Math.abs(dx) < 1e-4 && Math.abs(dy) < 1e-4) return;
  for (let i = 0; i < base.length; i += 2) {
    const w = gripWeight(base[i], base[i + 1], rootX, rootY, gripX, gripY);
    if (w <= 0) continue;
    deformed[i] += dx * w;
    deformed[i + 1] += dy * w;
  }
}

/** Translates every vertex rigidly by `(dx, dy)` (constant weight 1.0). */
export function applyRigidGripOffsetInPlace(deformed: Float32Array, dx: number, dy: number): void {
  if (Math.abs(dx) < 1e-4 && Math.abs(dy) < 1e-4) return;
  for (let i = 0; i < deformed.length; i += 2) {
    deformed[i] += dx;
    deformed[i + 1] += dy;
  }
}

/**
 * Evaluates the per-part world-space pendulum swing angle `theta` (radians, clamped to [-0.35, 0.35])
 * for a `pendant` part from its dynamic lag delta. Returns 0 when `delta === 0` or `physicsScale === 0`.
 */
export function evalPendantSwingAngle(delta: number, physicsScale: number): number {
  if (delta === 0 || physicsScale === 0) return 0;
  const theta = -0.3 * physicsScale * delta;
  return theta < -0.35 ? -0.35 : theta > 0.35 ? 0.35 : theta;
}

/**
 * Rotates a pendant mesh rigidly in rest space around `(pivotX, pivotY)` by `theta` radians
 * without applying head or body roll, preserving world-plumb orientation.
 * Copies `base` bit-for-bit when `theta === 0`.
 */
export function deformPendantRestInPlace(
  base: Readonly<Float32Array>,
  deformed: Float32Array,
  pivotX: number,
  pivotY: number,
  theta: number
): void {
  if (theta === 0) {
    deformed.set(base);
    return;
  }
  const cosT = Math.cos(theta);
  const sinT = Math.sin(theta);
  for (let i = 0; i < base.length; i += 2) {
    const rx = base[i] - pivotX;
    const ry = base[i + 1] - pivotY;
    deformed[i] = pivotX + rx * cosT - ry * sinT;
    deformed[i + 1] = pivotY + rx * sinT + ry * cosT;
  }
}

/**
 * Maps rest-pose vertices `base` into `deformed` via the 2D similarity transform carrying
 * rest anchors `(ax1, ay1), (ax2, ay2)` onto live target points `(tx1, ty1), (tx2, ty2)`.
 * Exact bit-identical copy when targets equal rest anchors; scale clamped to [0.45, 2.2].
 */
export function applySimilarityGripFromRestInPlace(
  deformed: Float32Array,
  base: Readonly<Float32Array>,
  ax1: number,
  ay1: number,
  ax2: number,
  ay2: number,
  tx1: number,
  ty1: number,
  tx2: number,
  ty2: number
): void {
  const sx = ax2 - ax1;
  const sy = ay2 - ay1;
  const s2 = sx * sx + sy * sy;
  if (s2 < 1e-4) {
    const dx = tx1 - ax1;
    const dy = ty1 - ay1;
    if (dx === 0 && dy === 0) {
      deformed.set(base);
      return;
    }
    for (let i = 0; i < base.length; i += 2) {
      deformed[i] = base[i] + dx;
      deformed[i + 1] = base[i + 1] + dy;
    }
    return;
  }
  const tx = tx2 - tx1;
  const ty = ty2 - ty1;
  if (tx === sx && ty === sy && tx1 === ax1 && ty1 === ay1) {
    deformed.set(base);
    return;
  }
  let a = (tx * sx + ty * sy) / s2;
  let b = (ty * sx - tx * sy) / s2;
  const scale = Math.hypot(a, b);
  if (scale <= 1e-6) {
    a = 0.45;
    b = 0;
  } else if (scale < 0.45) {
    const f = 0.45 / scale;
    a *= f;
    b *= f;
  } else if (scale > 2.2) {
    const f = 2.2 / scale;
    a *= f;
    b *= f;
  }
  for (let i = 0; i < base.length; i += 2) {
    const rx = base[i] - ax1;
    const ry = base[i + 1] - ay1;
    deformed[i] = tx1 + a * rx - b * ry;
    deformed[i + 1] = ty1 + b * rx + a * ry;
  }
}
