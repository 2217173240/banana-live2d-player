import { Role, type PartSide, type RigRole } from './rigRoles.ts';

export interface TailSpineMetrics {
  rootX: number;
  rootY: number;
  dirX: number;
  dirY: number;
  perpX: number;
  perpY: number;
  maxProj: number;
  mode: 'spine' | 'radial';
  maxRadius: number;
}

export interface TailSpineSet {
  shared: TailSpineMetrics;
  left: TailSpineMetrics | null;
  right: TailSpineMetrics | null;
}

export interface UnifiedSkirtBounds {
  hasSkirtBounds: boolean;
  skirtX: number;
  skirtY: number;
  skirtW: number;
  skirtH: number;
}

export interface AnchorPartLike {
  readonly role: RigRole;
  readonly sideSign: number;
  readonly rootX: number;
  readonly rootY: number;
  readonly isBackLayer?: boolean;
  readonly meta: {
    readonly id: string;
    readonly side?: PartSide;
    readonly visible: boolean;
    readonly bounds: {
      readonly x: number;
      readonly y: number;
      readonly w: number;
      readonly h: number;
    };
  };
}

/**
 * Resolves the shared root anchor for multi-layer `HEAD_FIN` parts on one side.
 * Preserves legacy `head_fin_L` / `head_fin_R` priority while falling back to the
 * primary `HEAD_FIN` part on that side so custom-ID or multi-layer fins never separate.
 */
export function resolveHeadFinAnchor<T extends AnchorPartLike>(
  parts: readonly T[],
  partMap: ReadonlyMap<string, T>,
  side: 'L' | 'R'
): T | undefined {
  const exact = partMap.get(side === 'L' ? 'head_fin_L' : 'head_fin_R');
  if (exact) return exact;

  const isLeft = side === 'L';
  const candidates = parts.filter(
    (p) => p.role === Role.HEAD_FIN && (isLeft ? p.sideSign >= 0 : p.sideSign < 0)
  );
  if (candidates.length === 0) return undefined;

  const base = candidates.find((p) => /_(base|main)$/i.test(p.meta.id));
  return base ?? candidates[0];
}

/**
 * Resolves the shared shoulder anchor for multi-part `ARM_LIMB` layers on one side
 * (e.g. `arm_L_upper`, `sleeve_L`, `hand_L`). Preserves exact `arm_L` / `arm_R` priority.
 */
export function resolveArmAnchor<T extends AnchorPartLike>(
  parts: readonly T[],
  partMap: ReadonlyMap<string, T>,
  side: 'L' | 'R'
): T | undefined {
  const exact = partMap.get(side === 'L' ? 'arm_L' : 'arm_R');
  if (exact) return exact;

  const isLeft = side === 'L';
  const candidates = parts.filter(
    (p) => p.role === Role.ARM_LIMB && (isLeft ? p.sideSign >= 0 : p.sideSign < 0)
  );
  if (candidates.length === 0) return undefined;

  const primary = candidates.find(
    (p) => /^arm_/i.test(p.meta.id) || /_(upper|base|main)$/i.test(p.meta.id)
  );
  return primary ?? candidates[0];
}

/**
 * Computes unified skirt bounds across `SKIRT_PLEATED` and `CLOTH_SWAY` parts:
 * - Horizontal span covers all `SKIRT_PLEATED` and `CLOTH_SWAY` parts so wide dresses
 *   and overskirts are never truncated at the edge of a narrow inner skirt box.
 * - Vertical span comes from `SKIRT_PLEATED` (falling back to non-back `CLOTH_SWAY`
 *   layers) so `isBackLayer` coat tails keep their lower-hem `extraV` extension.
 */
export function computeUnifiedSkirtBounds(
  parts: readonly AnchorPartLike[],
  _partMap: ReadonlyMap<string, AnchorPartLike>
): UnifiedSkirtBounds {
  const allPleated = parts.filter((p) => p.role === Role.SKIRT_PLEATED);
  const pleated = allPleated.some((p) => p.meta.visible)
    ? allPleated.filter((p) => p.meta.visible)
    : allPleated;

  const allCloth = parts.filter((p) => p.role === Role.CLOTH_SWAY);
  const cloth = allCloth.some((p) => p.meta.visible)
    ? allCloth.filter((p) => p.meta.visible)
    : allCloth;

  const horizSources = [...pleated, ...cloth];
  if (horizSources.length === 0) {
    return { hasSkirtBounds: false, skirtX: 0, skirtY: 0, skirtW: 1, skirtH: 1 };
  }

  let vertSources: AnchorPartLike[];
  if (pleated.length > 0) {
    vertSources = pleated;
  } else {
    const frontCloth = cloth.filter((p) => !p.isBackLayer);
    vertSources = frontCloth.length > 0 ? frontCloth : cloth;
  }

  let minX = Infinity;
  let maxX = -Infinity;
  for (const p of horizSources) {
    const b = p.meta.bounds;
    if (b.x < minX) minX = b.x;
    if (b.x + b.w > maxX) maxX = b.x + b.w;
  }

  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of vertSources) {
    const b = p.meta.bounds;
    if (b.y < minY) minY = b.y;
    if (b.y + b.h > maxY) maxY = b.y + b.h;
  }

  return {
    hasSkirtBounds: true,
    skirtX: minX,
    skirtY: minY,
    skirtW: Math.max(1, maxX - minX),
    skirtH: Math.max(1, maxY - minY),
  };
}

function buildTailSpine(
  groupParts: readonly AnchorPartLike[],
  preferredIds: readonly string[],
  fallback: TailSpineMetrics
): TailSpineMetrics {
  if (groupParts.length === 0) return fallback;
  const active = groupParts.some((p) => p.meta.visible)
    ? groupParts.filter((p) => p.meta.visible)
    : groupParts;

  let rootPart: AnchorPartLike | undefined;
  for (const id of preferredIds) {
    rootPart = active.find((p) => p.meta.id === id);
    if (rootPart) break;
  }
  if (!rootPart) {
    rootPart = active.find((p) => /(^|_)(base|whale_tail|tail)$/i.test(p.meta.id)) ?? active[0];
  }

  const rX = rootPart.rootX;
  const rY = rootPart.rootY;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const tp of active) {
    const b = tp.meta.bounds;
    if (b.x < minX) minX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.x + b.w > maxX) maxX = b.x + b.w;
    if (b.y + b.h > maxY) maxY = b.y + b.h;
  }

  const spX = (minX + maxX) * 0.5 - rX;
  const spY = (minY + maxY) * 0.5 - rY;
  const spLen = Math.hypot(spX, spY);
  const dirX = spLen >= 4 ? spX / spLen : 0;
  const dirY = spLen >= 4 ? spY / spLen : 1;
  // The spine's right-hand side: a positive ParamTailSway carries a hanging tail to screen
  // right, the same way it carries hair, skirt and ribbons.
  const perpX = dirY;
  const perpY = -dirX;

  let maxProj = 24;
  const cX0 = (minX - rX) * dirX + (minY - rY) * dirY;
  const cX1 = (maxX - rX) * dirX + (minY - rY) * dirY;
  const cX2 = (minX - rX) * dirX + (maxY - rY) * dirY;
  const cX3 = (maxX - rX) * dirX + (maxY - rY) * dirY;
  if (cX0 > maxProj) maxProj = cX0;
  if (cX1 > maxProj) maxProj = cX1;
  if (cX2 > maxProj) maxProj = cX2;
  if (cX3 > maxProj) maxProj = cX3;
  const minProj = Math.min(cX0, cX1, cX2, cX3);

  const spanW = maxX - minX;
  let maxRadius = 24;
  const r0 = Math.hypot(minX - rX, minY - rY);
  const r1 = Math.hypot(maxX - rX, minY - rY);
  const r2 = Math.hypot(minX - rX, maxY - rY);
  const r3 = Math.hypot(maxX - rX, maxY - rY);
  if (r0 > maxRadius) maxRadius = r0;
  if (r1 > maxRadius) maxRadius = r1;
  if (r2 > maxRadius) maxRadius = r2;
  if (r3 > maxRadius) maxRadius = r3;

  const mode: 'spine' | 'radial' =
    spanW > 0 &&
    rX - minX > 0.3 * spanW &&
    maxX - rX > 0.3 * spanW &&
    (minProj < -0.3 * maxProj || spLen < 0.25 * maxRadius)
      ? 'radial'
      : 'spine';

  return { rootX: rX, rootY: rY, dirX, dirY, perpX, perpY, maxProj, mode, maxRadius };
}

/**
 * Computes tail spine metrics for `WHALE_TAIL` parts:
 * - Single central tails (including rigs with `whale_tail_base` + `whale_tail_fin_L/R`)
 *   share one continuous spine so fins remain 0.00px locked to the central tail.
 * - Bilateral paired tails (no central/un-sided active tail part, with both L and R tail
 *   parts) compute independent left and right spines.
 * - Hidden alternate tails are ignored when visible tail parts exist so they cannot distort
 *   the active tail's spine.
 */
export function computeTailSpineSet(
  parts: readonly AnchorPartLike[],
  _partMap: ReadonlyMap<string, AnchorPartLike>,
  canvasW: number,
  canvasH: number
): TailSpineSet {
  const fallback: TailSpineMetrics = {
    rootX: canvasW * 0.5,
    rootY: canvasH * 0.7,
    dirX: 0,
    dirY: 1,
    perpX: 1,
    perpY: 0,
    maxProj: 1,
    mode: 'spine',
    maxRadius: 24,
  };

  const tailParts = parts.filter((p) => p.role === Role.WHALE_TAIL);
  if (tailParts.length === 0) {
    return { shared: fallback, left: null, right: null };
  }

  const activeTailParts = tailParts.some((p) => p.meta.visible)
    ? tailParts.filter((p) => p.meta.visible)
    : tailParts;

  const leftParts = activeTailParts.filter((p) => p.sideSign > 0);
  const rightParts = activeTailParts.filter((p) => p.sideSign < 0);
  const isBilateral =
    leftParts.length > 0 && rightParts.length > 0 && activeTailParts.every((p) => p.sideSign !== 0);

  if (isBilateral) {
    const left = buildTailSpine(
      leftParts,
      ['whale_tail_L', 'tail_L', 'whale_tail_base_L'],
      fallback
    );
    const right = buildTailSpine(
      rightParts,
      ['whale_tail_R', 'tail_R', 'whale_tail_base_R'],
      fallback
    );
    return { shared: left, left, right };
  }

  const shared = buildTailSpine(
    activeTailParts,
    ['whale_tail', 'whale_tail_base', 'tail', 'tail_base'],
    fallback
  );
  return { shared, left: null, right: null };
}

export function selectTailSpine(spines: TailSpineSet, sideSign: number): TailSpineMetrics {
  if (spines.left && sideSign > 0) return spines.left;
  if (spines.right && sideSign < 0) return spines.right;
  return spines.shared;
}
