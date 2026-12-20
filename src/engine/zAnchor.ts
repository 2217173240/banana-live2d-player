/**
 * Relative draw-order (`zAnchor`) resolution.
 *
 * Resolves declarative `{ above?, below? }` anchors against exact part IDs or semantic layer
 * tokens into deterministic fractional `zIndex` values without mutating static parts.
 */

import type { Live2DPartMeta, PartZAnchor } from '../types/live2d.ts';
import { isEyeRole, resolveRole, Role, type RigRole } from './rigRoles.ts';

export const Z_ANCHOR_SEMANTIC_TOKENS = [
  'back_hair',
  'body',
  'body_inner',
  'ear',
  'face',
  'face_base',
  'eyes',
  'hair_side',
  'hair_bangs',
  'headdress',
] as const;

export type ZAnchorSemanticToken = (typeof Z_ANCHOR_SEMANTIC_TOKENS)[number];

export interface ZAnchorPartLike {
  readonly id: string;
  readonly group?: Live2DPartMeta['group'];
  readonly role?: Live2DPartMeta['role'];
  readonly side?: Live2DPartMeta['side'];
  readonly roleAs?: Live2DPartMeta['roleAs'];
  zIndex: number;
  readonly zAnchor?: PartZAnchor;
}

function matchesSemanticToken(token: string, role: RigRole): boolean {
  switch (token) {
    case 'back_hair':
      return role === Role.BACK_HAIR_WARP || role === Role.HAIR_BACK_STRAND;
    case 'body':
    case 'body_inner':
      return role === Role.BODY_INNER;
    case 'ear':
      return role === Role.EAR;
    case 'face':
    case 'face_base':
      return role === Role.FACE_BASE;
    case 'eyes':
      return isEyeRole(role);
    case 'hair_side':
      return role === Role.HAIR_SIDE;
    case 'hair_bangs':
      return role === Role.HAIR_BANGS;
    case 'headdress':
      return role === Role.MAID_HEADDRESS || role === Role.PROP_HEAD;
    default:
      return false;
  }
}

interface StaticPartEntry {
  readonly id: string;
  readonly role: RigRole;
  readonly zIndex: number;
}

function resolveTargetZ(
  target: string,
  bound: 'above' | 'below',
  resolvedById: ReadonlyMap<string, number>,
  staticEntries: readonly StaticPartEntry[]
): number | null {
  const exactZ = resolvedById.get(target);
  if (exactZ !== undefined) return exactZ;

  let matched: number | null = null;
  for (let i = 0; i < staticEntries.length; i++) {
    const entry = staticEntries[i];
    if (!matchesSemanticToken(target, entry.role)) continue;
    if (matched === null) {
      matched = entry.zIndex;
    } else if (bound === 'above') {
      if (entry.zIndex > matched) matched = entry.zIndex;
    } else if (entry.zIndex < matched) {
      matched = entry.zIndex;
    }
  }
  return matched;
}

function findNextHigherZ(referenceZs: readonly number[], lo: number): number {
  let nextZ = Infinity;
  for (let i = 0; i < referenceZs.length; i++) {
    const z = referenceZs[i];
    if (z > lo && z < nextZ) nextZ = z;
  }
  return Number.isFinite(nextZ) ? nextZ : lo + 1;
}

function findPrevLowerZ(referenceZs: readonly number[], hi: number): number {
  let prevZ = -Infinity;
  for (let i = 0; i < referenceZs.length; i++) {
    const z = referenceZs[i];
    if (z < hi && z > prevZ) prevZ = z;
  }
  return Number.isFinite(prevZ) ? prevZ : hi - 1;
}

function findZAnchorCycle<T extends ZAnchorPartLike>(remaining: readonly T[]): string[] {
  const byId = new Map<string, T>();
  for (let i = 0; i < remaining.length; i++) {
    if (!byId.has(remaining[i].id)) byId.set(remaining[i].id, remaining[i]);
  }
  const state = new Map<string, number>(); // 1 = visiting, 2 = visited
  const stack: string[] = [];

  const dfs = (id: string): string[] | null => {
    state.set(id, 1);
    stack.push(id);
    const anchor = byId.get(id)?.zAnchor;
    const nexts = [anchor?.above, anchor?.below];
    for (let i = 0; i < nexts.length; i++) {
      const next = nexts[i];
      if (next === undefined || !byId.has(next)) continue;
      const st = state.get(next);
      if (st === 1) {
        const start = stack.indexOf(next);
        return [...stack.slice(start), next];
      }
      if (st === undefined) {
        const found = dfs(next);
        if (found) return found;
      }
    }
    stack.pop();
    state.set(id, 2);
    return null;
  };

  for (let i = 0; i < remaining.length; i++) {
    const id = remaining[i].id;
    if (state.get(id) === undefined) {
      const found = dfs(id);
      if (found) return found;
    }
  }
  return remaining.map((p) => p.id);
}

/**
 * Resolves `zAnchor` on parts in place, assigning deterministic fractional `zIndex` values while
 * leaving all non-`zAnchor` parts (and any parts before `startIndex`) untouched.
 */
export function resolvePartZAnchors<T extends ZAnchorPartLike>(
  parts: readonly T[],
  startIndex = 0
): void {
  const staticEntries: StaticPartEntry[] = [];
  const resolvedById = new Map<string, number>();
  const referenceZs: number[] = [];
  const pending: T[] = [];
  const pendingCount = new Map<string, number>();

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const isTarget = i >= startIndex && part.zAnchor !== undefined;
    if (isTarget) {
      pending.push(part);
      pendingCount.set(part.id, (pendingCount.get(part.id) ?? 0) + 1);
    } else if (Number.isFinite(part.zIndex)) {
      const role = resolveRole({
        id: part.id,
        group: part.group ?? 'body',
        role: part.role,
        side: part.side,
        roleAs: part.roleAs,
      }).role;
      staticEntries.push({ id: part.id, role, zIndex: part.zIndex });
      if (!resolvedById.has(part.id)) {
        resolvedById.set(part.id, part.zIndex);
      }
      referenceZs.push(part.zIndex);
    }
  }

  if (pending.length === 0) return;

  let remaining = pending;
  for (let pass = 0; pass < pending.length && remaining.length > 0; pass++) {
    const ready: Array<{ part: T; lo: number | null; hi: number | null }> = [];
    const deferred: T[] = [];

    for (let i = 0; i < remaining.length; i++) {
      const part = remaining[i];
      const anchor = part.zAnchor!;
      const waitAbove =
        anchor.above !== undefined &&
        (pendingCount.get(anchor.above) ?? 0) > 0 &&
        !resolvedById.has(anchor.above);
      const waitBelow =
        anchor.below !== undefined &&
        (pendingCount.get(anchor.below) ?? 0) > 0 &&
        !resolvedById.has(anchor.below);
      if (waitAbove || waitBelow) {
        deferred.push(part);
        continue;
      }

      let lo =
        anchor.above !== undefined
          ? resolveTargetZ(anchor.above, 'above', resolvedById, staticEntries)
          : null;
      let hi =
        anchor.below !== undefined
          ? resolveTargetZ(anchor.below, 'below', resolvedById, staticEntries)
          : null;

      if (lo !== null && hi !== null && lo >= hi) {
        hi = null;
      }

      ready.push({ part, lo, hi });
    }

    if (ready.length === 0) break;

    const groups = new Map<string, Array<{ part: T; lo: number | null; hi: number | null }>>();
    for (let i = 0; i < ready.length; i++) {
      const item = ready[i];
      pendingCount.set(item.part.id, (pendingCount.get(item.part.id) ?? 1) - 1);
      if (item.lo === null && item.hi === null) {
        if (Number.isFinite(item.part.zIndex)) {
          if (!resolvedById.has(item.part.id)) {
            resolvedById.set(item.part.id, item.part.zIndex);
          }
          referenceZs.push(item.part.zIndex);
        }
        continue;
      }
      const key = `${item.lo ?? ''}|${item.hi ?? ''}`;
      let bucket = groups.get(key);
      if (!bucket) {
        bucket = [];
        groups.set(key, bucket);
      }
      bucket.push(item);
    }

    for (const bucket of groups.values()) {
      const { lo, hi } = bucket[0];
      const count = bucket.length;
      let minZ: number;
      let maxZ: number;
      if (lo !== null && hi !== null) {
        minZ = lo;
        maxZ = hi;
      } else if (lo !== null) {
        minZ = lo;
        maxZ = findNextHigherZ(referenceZs, lo);
      } else {
        maxZ = hi!;
        minZ = findPrevLowerZ(referenceZs, maxZ);
      }
      const span = maxZ - minZ;
      for (let k = 0; k < count; k++) {
        const part = bucket[k].part;
        part.zIndex = minZ + span * ((k + 1) / (count + 1));
        if (!resolvedById.has(part.id)) {
          resolvedById.set(part.id, part.zIndex);
        }
        referenceZs.push(part.zIndex);
      }
    }

    remaining = deferred;
  }

  if (remaining.length > 0) {
    const cycle = findZAnchorCycle(remaining);
    throw new Error(`Circular zAnchor dependency: ${cycle.join(' -> ')}`);
  }
}
