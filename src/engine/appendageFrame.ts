import type { AnchorPartLike } from './rigAnchors.ts';
import { Role, type RigRole } from './rigRoles.ts';

export type AppendageSideBucket = 'L' | 'R' | 'C';
export type AppendageRole = typeof Role.TWINTAIL | typeof Role.HEAD_FIN | typeof Role.CAT_EAR;

const TUFT_AUTO_PIVOT_REL_Y = 0.7;
export const TUFT_DEAD_ZONE = 0.12;
export const EAR_DEAD_ZONE = 0.08;
export const MIN_APPENDAGE_SPAN = 24;

export interface AppendageGroupFrame {
  readonly role: AppendageRole;
  readonly side: AppendageSideBucket;
  readonly primaryId: string;
  readonly rootX: number;
  readonly rootY: number;
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  /** Unit cantilever axis from shared root R toward union bbox center. */
  readonly axisX: number;
  readonly axisY: number;
  /** Axial span L_parallel = max(24, max_corner (c - R) · t_hat). */
  readonly axialSpan: number;
  /** Vertical twintail drop span L_twin = max(24, y1 - ry). */
  readonly dropSpan: number;
  readonly memberCount: number;
}

interface AppendageSideMap {
  readonly L: AppendageGroupFrame | null;
  readonly R: AppendageGroupFrame | null;
  readonly C: AppendageGroupFrame | null;
}

export interface AppendageFrameSet {
  readonly twintail: AppendageSideMap;
  readonly headFin: AppendageSideMap;
  readonly catEar: AppendageSideMap;
}

export interface MutableAppendageFrame {
  rootX: number;
  rootY: number;
  axisX: number;
  axisY: number;
  axialSpan: number;
  dropSpan: number;
}

export interface CantileverFlexResult {
  wMid: number;
  wTip: number;
}

export interface TuftFrame {
  rootX: number;
  rootY: number;
  axisX: number;
  axisY: number;
  axialSpan: number;
}

export function sideBucketOf(sideSign: number): AppendageSideBucket {
  return sideSign > 0 ? 'L' : sideSign < 0 ? 'R' : 'C';
}

function legacyPrimaryId(role: AppendageRole, side: AppendageSideBucket): string {
  const stem =
    role === Role.TWINTAIL ? 'twintail' : role === Role.HEAD_FIN ? 'head_fin' : 'cat_ear';
  return side === 'C' ? stem : `${stem}_${side}`;
}

function fallbackAxis(role: AppendageRole, sideSign: number): readonly [number, number] {
  if (role === Role.TWINTAIL) return [0, 1];
  const sign = sideSign > 0 ? 1 : sideSign < 0 ? -1 : 0;
  const fx = 0.35 * sign;
  const fy = -0.94;
  const len = Math.hypot(fx, fy);
  return [fx / len, fy / len];
}

function maxCornerProjection(
  rx: number,
  ry: number,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  tx: number,
  ty: number
): number {
  let span = MIN_APPENDAGE_SPAN;
  const p0 = (minX - rx) * tx + (minY - ry) * ty;
  const p1 = (maxX - rx) * tx + (minY - ry) * ty;
  const p2 = (minX - rx) * tx + (maxY - ry) * ty;
  const p3 = (maxX - rx) * tx + (maxY - ry) * ty;
  if (p0 > span) span = p0;
  if (p1 > span) span = p1;
  if (p2 > span) span = p2;
  if (p3 > span) span = p3;
  return span;
}

/**
 * Resolves the shared root, union bounding box, unit cantilever axis, and axial/drop spans
 * for one `(role, sideBucket)` appendage group (`TWINTAIL`, `HEAD_FIN`, or `CAT_EAR`).
 *
 * Visibility-aware: visible parts define the active group; falls back to all matching parts
 * only if none are visible. Center parts (`sideSign === 0`) stay in `'C'` and never fold into `'L'`.
 */
export function resolveAppendageGroup(
  parts: readonly AnchorPartLike[],
  role: AppendageRole,
  side: AppendageSideBucket
): AppendageGroupFrame | null {
  const matching: AnchorPartLike[] = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p.role === role && sideBucketOf(p.sideSign) === side) matching.push(p);
  }
  if (matching.length === 0) return null;

  let hasVisible = false;
  for (let i = 0; i < matching.length; i++) {
    if (matching[i].meta.visible) {
      hasVisible = true;
      break;
    }
  }
  const active = hasVisible ? matching.filter((p) => p.meta.visible) : matching;

  const exactId = legacyPrimaryId(role, side);
  let primary: AnchorPartLike | undefined = active.find((p) => p.meta.id === exactId);
  if (!primary) {
    primary = active.find((p) => /_(base|main|upper)$/i.test(p.meta.id));
  }
  if (!primary) {
    if (role === Role.TWINTAIL) {
      primary = active[0];
      for (let i = 1; i < active.length; i++) {
        if (active[i].meta.bounds.y < primary.meta.bounds.y) primary = active[i];
      }
    } else {
      primary = active[0];
    }
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < active.length; i++) {
    const b = active[i].meta.bounds;
    if (b.x < minX) minX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.x + b.w > maxX) maxX = b.x + b.w;
    if (b.y + b.h > maxY) maxY = b.y + b.h;
  }

  const rx = primary.rootX;
  const ry = primary.rootY;
  const dx = (minX + maxX) * 0.5 - rx;
  const dy = (minY + maxY) * 0.5 - ry;
  const len = Math.hypot(dx, dy);
  let axisX: number;
  let axisY: number;
  if (len >= 4) {
    axisX = dx / len;
    axisY = dy / len;
  } else {
    const sideSign = side === 'L' ? 1 : side === 'R' ? -1 : 0;
    const [fx, fy] = fallbackAxis(role, sideSign);
    axisX = fx;
    axisY = fy;
  }

  const axialSpan = maxCornerProjection(rx, ry, minX, minY, maxX, maxY, axisX, axisY);
  const dropSpan = Math.max(MIN_APPENDAGE_SPAN, maxY - ry);

  return {
    role,
    side,
    primaryId: primary.meta.id,
    rootX: rx,
    rootY: ry,
    minX,
    minY,
    maxX,
    maxY,
    axisX,
    axisY,
    axialSpan,
    dropSpan,
    memberCount: active.length,
  };
}

/** Precomputes all `(role, side)` appendage group frames once on load or visibility/geometry refresh. */
export function computeAppendageFrames(parts: readonly AnchorPartLike[]): AppendageFrameSet {
  return {
    twintail: {
      L: resolveAppendageGroup(parts, Role.TWINTAIL, 'L'),
      R: resolveAppendageGroup(parts, Role.TWINTAIL, 'R'),
      C: resolveAppendageGroup(parts, Role.TWINTAIL, 'C'),
    },
    headFin: {
      L: resolveAppendageGroup(parts, Role.HEAD_FIN, 'L'),
      R: resolveAppendageGroup(parts, Role.HEAD_FIN, 'R'),
      C: resolveAppendageGroup(parts, Role.HEAD_FIN, 'C'),
    },
    catEar: {
      L: resolveAppendageGroup(parts, Role.CAT_EAR, 'L'),
      R: resolveAppendageGroup(parts, Role.CAT_EAR, 'R'),
      C: resolveAppendageGroup(parts, Role.CAT_EAR, 'C'),
    },
  };
}

/** Selects the precomputed group frame for a part without allocation. */
export function selectAppendageGroup(
  frames: AppendageFrameSet | undefined,
  role: AppendageRole,
  sideSign: number
): AppendageGroupFrame | null {
  if (!frames) return null;
  const sideMap =
    role === Role.TWINTAIL
      ? frames.twintail
      : role === Role.HEAD_FIN
        ? frames.headFin
        : frames.catEar;
  return sideMap[sideBucketOf(sideSign)];
}

/**
 * Single-part fallback into a reusable scratch frame (zero allocation) when a caller
 * invokes `deformPart` without precomputed `anchors.appendages`.
 */
export function resolveSinglePartAppendageInto(
  rootX: number,
  rootY: number,
  bounds: Readonly<{ x: number; y: number; w: number; h: number }>,
  role: AppendageRole,
  sideSign: number,
  out: MutableAppendageFrame
): MutableAppendageFrame {
  const minX = bounds.x;
  const minY = bounds.y;
  const maxX = bounds.x + bounds.w;
  const maxY = bounds.y + bounds.h;
  const dx = (minX + maxX) * 0.5 - rootX;
  const dy = (minY + maxY) * 0.5 - rootY;
  const len = Math.hypot(dx, dy);
  let axisX: number;
  let axisY: number;
  if (len >= 4) {
    axisX = dx / len;
    axisY = dy / len;
  } else {
    const [fx, fy] = fallbackAxis(role, sideSign);
    axisX = fx;
    axisY = fy;
  }
  out.rootX = rootX;
  out.rootY = rootY;
  out.axisX = axisX;
  out.axisY = axisY;
  out.axialSpan = maxCornerProjection(rootX, rootY, minX, minY, maxX, maxY, axisX, axisY);
  out.dropSpan = Math.max(MIN_APPENDAGE_SPAN, maxY - rootY);
  return out;
}

/**
 * Clamped-free Euler-Bernoulli cantilever flex weights (`wMid`, `wTip`) along axis `t̂ = (tx, ty)`.
 * Vertices at or behind the root plane (`p_parallel <= 0`) strictly return `{ wMid: 0, wTip: 0 }`.
 */
export function evalCantileverFlexInto(
  x: number,
  y: number,
  rx: number,
  ry: number,
  tx: number,
  ty: number,
  span: number,
  d0: number,
  out: CantileverFlexResult
): CantileverFlexResult {
  const pParallel = (x - rx) * tx + (y - ry) * ty;
  if (pParallel <= 0) {
    out.wMid = 0;
    out.wTip = 0;
    return out;
  }
  const s = span > 1e-6 ? Math.min(1, pParallel / span) : 0;
  const denom = 1 - d0;
  const rawU = denom > 1e-6 ? (s - d0) / denom : s > d0 ? 1 : 0;
  const u = rawU <= 0 ? 0 : rawU >= 1 ? 1 : rawU;
  out.wMid = 0.5 * u * u * (3 - u);
  out.wTip = u * u * u;
  return out;
}

/** Pure allocating convenience wrapper around `evalCantileverFlexInto` for unit tests. */
export function evalCantileverFlex(
  x: number,
  y: number,
  rx: number,
  ry: number,
  tx: number,
  ty: number,
  span: number,
  d0: number
): CantileverFlexResult {
  return evalCantileverFlexInto(x, y, rx, ry, tx, ty, span, d0, { wMid: 0, wTip: 0 });
}

/**
 * Determines whether a `HAIR_BANGS` or `HAIR_SIDE` part runs as a 360° cantilever hair tuft:
 * - explicit `hairMode: 'tuft'` -> true
 * - explicit `hairMode: 'hang'` -> false
 * - omitted -> auto-tuft when `pivotRelY = (rootY - bounds.y) / bounds.h > 0.70`
 */
export function isTuftHairPart(
  role: RigRole,
  hairMode: 'hang' | 'tuft' | undefined,
  rootY: number,
  bounds: Readonly<{ y: number; h: number }>
): boolean {
  if (role !== Role.HAIR_BANGS && role !== Role.HAIR_SIDE) return false;
  if (hairMode === 'tuft') return true;
  if (hairMode === 'hang') return false;
  const pivotRelY = (rootY - bounds.y) / Math.max(1, bounds.h);
  return pivotRelY > TUFT_AUTO_PIVOT_REL_Y;
}

/** Resolves a cantilever tuft's own root, unit axis (fallback `(0, -1)`), and axial span into `out`. */
export function resolveTuftFrameInto(
  rootX: number,
  rootY: number,
  bounds: Readonly<{ x: number; y: number; w: number; h: number }>,
  out: TuftFrame
): TuftFrame {
  const minX = bounds.x;
  const minY = bounds.y;
  const maxX = bounds.x + bounds.w;
  const maxY = bounds.y + bounds.h;
  const dx = (minX + maxX) * 0.5 - rootX;
  const dy = (minY + maxY) * 0.5 - rootY;
  const len = Math.hypot(dx, dy);
  const axisX = len >= 4 ? dx / len : 0;
  const axisY = len >= 4 ? dy / len : -1;
  out.rootX = rootX;
  out.rootY = rootY;
  out.axisX = axisX;
  out.axisY = axisY;
  out.axialSpan = maxCornerProjection(rootX, rootY, minX, minY, maxX, maxY, axisX, axisY);
  return out;
}

export function resolveTuftFrame(
  rootX: number,
  rootY: number,
  bounds: Readonly<{ x: number; y: number; w: number; h: number }>
): TuftFrame {
  return resolveTuftFrameInto(rootX, rootY, bounds, {
    rootX: 0,
    rootY: 0,
    axisX: 0,
    axisY: -1,
    axialSpan: MIN_APPENDAGE_SPAN,
  });
}

/**
 * Singularity-free 2D cantilever torque across all 360° tuft orientations:
 * `θ(P) = -t_y * (S1 * wMid + S2 * wTip) + t_x * B * wMid`.
 */
export function evalTuftTorque(
  tx: number,
  ty: number,
  wMid: number,
  wTip: number,
  s1: number,
  s2: number,
  b: number
): number {
  return -ty * (s1 * wMid + s2 * wTip) + tx * b * wMid;
}
