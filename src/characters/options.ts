import type { CharacterRenderConfig } from './types.ts';
import { PART_GROUPS } from '../types/live2d.ts';
import { parseLipSeam } from './lipSeam.ts';
import { parseBackHairGlobe } from './backHair.ts';
import { validateHeadwear } from './headwear.ts';
import { parseGarments } from './garments.ts';

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function shadowColor(input: unknown, field: string): { color?: [number, number, number] } {
  if (input === undefined) return {};
  if (
    !Array.isArray(input) ||
    input.length !== 3 ||
    !input.every((c) => typeof c === 'number' && c >= 0 && c <= 1)
  ) {
    throw new Error(`Expected three color channels in [0, 1] at ${field}`);
  }
  return { color: [input[0], input[1], input[2]] };
}

function asNumber(v: unknown, field: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    throw new Error(`Invalid character pack numeric field "${field}"`);
  }
  return v;
}

/** render.headSolid; throws on a number that is missing or out of range. */
function parseHeadSolid(raw: unknown, field: string): CharacterRenderConfig['headSolid'] {
  if (raw === undefined) return undefined;
  const h = raw as NonNullable<CharacterRenderConfig['headSolid']>;
  const nums = (v: unknown, n: number) =>
    Array.isArray(v) && v.length === n && v.every((x) => Number.isFinite(x));
  const w = isRecord(raw) ? h.headwear : undefined;
  validateHeadwear(w, field + '.headwear');
  const ok =
    isRecord(raw) &&
    nums(h.at, 2) &&
    nums(h.radii, 3) &&
    h.radii.every((r) => r > 0) &&
    nums(h.neck, 3) &&
    [h.turn, h.up, h.down].every((a) => Number.isFinite(a) && a >= 0 && a <= 60) &&
    (h.back === undefined || (Number.isFinite(h.back) && h.back >= 0)) &&
    (h.hairRoundness === undefined ||
      (Number.isFinite(h.hairRoundness) && h.hairRoundness >= 0 && h.hairRoundness <= 1)) &&
    (h.faceDepth === undefined ||
      (Number.isFinite(h.faceDepth) && h.faceDepth > 0 && h.faceDepth <= h.radii[2])) &&
    (h.backKeys === undefined ||
      (isRecord(h.backKeys) && nums(h.backKeys.left, 6) && nums(h.backKeys.right, 6)));
  if (!ok) throw new Error(`${field} must give at, radii, turn, up, down and neck as numbers`);
  return h;
}

/** Extend the validated settings without changing the pack registry or input data. */
export function refineRender(
  base: CharacterRenderConfig,
  render: Record<string, unknown>,
  sourcePath: string
): CharacterRenderConfig {
  if (!isRecord(render.bangsShadow)) throw new Error('Invalid bangsShadow in ' + sourcePath);
  let sideHairThrough: number | undefined;
  if (render.sideHairThrough !== undefined) {
    sideHairThrough = asNumber(render.sideHairThrough, `${sourcePath}.render.sideHairThrough`);
    if (sideHairThrough < 0 || sideHairThrough > 1)
      throw new Error(`Invalid sideHairThrough in ${sourcePath}`);
  }
  let cheekCurve: number | undefined;
  if (render.cheekCurve !== undefined) {
    cheekCurve = asNumber(render.cheekCurve, `${sourcePath}.render.cheekCurve`);
    if (cheekCurve < 0.5 || cheekCurve > 4)
      throw new Error(`Expected cheekCurve between 0.5 and 4 in ${sourcePath}`);
  }
  let hairHang: number | undefined;
  if (render.hairHang !== undefined) {
    hairHang = asNumber(render.hairHang, `${sourcePath}.render.hairHang`);
    if (hairHang < 0 || hairHang > 1) throw new Error(`Invalid hairHang in ${sourcePath}`);
  }
  const fringeSoft =
    render.bangsShadow.soft === undefined
      ? undefined
      : asNumber(render.bangsShadow.soft, `${sourcePath}.render.bangsShadow.soft`);
  if (fringeSoft !== undefined && (fringeSoft < 0 || fringeSoft > 8))
    throw new Error(`Invalid bangsShadow.soft in ${sourcePath}`);
  const inset = render.bangsShadow.inset;
  let lockOffsets: Record<string, number> | undefined;
  if (inset !== undefined) {
    const at = sourcePath + '.render.bangsShadow.inset';
    if (!isRecord(inset)) throw new Error('Invalid ' + at);
    lockOffsets = Object.create(null) as Record<string, number>;
    for (const [id, v] of Object.entries(inset)) {
      const dx = asNumber(v, at + '.' + id);
      if (!id.trim() || Math.abs(dx) > 40) throw new Error('Invalid lock offset in ' + at);
      lockOffsets[id] = dx;
    }
  }
  const bangsShadow: CharacterRenderConfig['bangsShadow'] = {
    ...(lockOffsets ? { inset: lockOffsets } : {}),
    ...shadowColor(render.bangsShadow.color, `${sourcePath}.render.bangsShadow.color`),
    ...(fringeSoft !== undefined ? { soft: fringeSoft } : {}),
    ...(render.bangsShadow.singleLayer === true ? { singleLayer: true } : {}),
    ...base.bangsShadow,
  };
  let light = base.light;
  if (light && isRecord(render.light)) {
    const l = render.light;
    const at = sourcePath + '.render.light';
    if (l.softCast !== undefined && typeof l.softCast !== 'boolean')
      throw new Error(`Invalid ${at}.softCast`);
    const reach = l.maxReach === undefined ? undefined : asNumber(l.maxReach, `${at}.maxReach`);
    if (reach !== undefined && !(reach > 1 && reach <= 5))
      throw new Error(`Expected ${at}.maxReach in (1,5]`);
    light = {
      ...light,
      ...(l.softCast === true ? { softCast: true } : {}),
      ...(reach !== undefined ? { maxReach: reach } : {}),
    };
  }
  let hairRootPin = base.hairRootPin;
  if (hairRootPin && isRecord(render.hairRootPin)) {
    const h = render.hairRootPin;
    const at = sourcePath + '.render.hairRootPin';
    const arc = h.arc === undefined ? 0 : asNumber(h.arc, `${at}.arc`);
    if (!(arc >= 0 && arc <= 2)) throw new Error(`Invalid ${at}.arc: expected 0..2`);
    let edge: [number, number][] | undefined;
    if (h.edge !== undefined) {
      if (!Array.isArray(h.edge) || h.edge.length < 2)
        throw new Error(`Invalid ${at}.edge: expected two or more [x, y] points`);
      edge = h.edge.map((q: unknown, i: number): [number, number] => {
        if (!Array.isArray(q) || q.length !== 2)
          throw new Error(`Invalid ${at}.edge[${i}]: expected [x, y]`);
        return [asNumber(q[0], `${at}.edge[${i}][0]`), asNumber(q[1], `${at}.edge[${i}][1]`)];
      });
      if (edge.some((q, i) => i > 0 && q[0] <= edge![i - 1][0]))
        throw new Error(`Invalid ${at}.edge: x must increase`);
    }
    hairRootPin = {
      ...hairRootPin,
      ...(arc ? { arc } : {}),
      ...(edge ? { edge } : {}),
    };
  }
  const neckShadow =
    base.neckShadow && isRecord(render.neckShadow)
      ? {
          ...base.neckShadow,
          ...shadowColor(render.neckShadow.color, sourcePath + '.render.neckShadow.color'),
        }
      : undefined;
  const backHairShadow =
    base.backHairShadow && isRecord(render.backHairShadow)
      ? {
          ...base.backHairShadow,
          ...shadowColor(render.backHairShadow.color, sourcePath + '.render.backHairShadow.color'),
        }
      : undefined;
  let sampling: CharacterRenderConfig['sampling'];
  if (render.sampling !== undefined) {
    const q = render.sampling;
    const path = `${sourcePath}.render.sampling`;
    if (!isRecord(q)) throw new Error(`Invalid ${path}`);
    const anisotropy = asNumber(q.anisotropy, `${path}.anisotropy`);
    const mipBias = asNumber(q.mipBias, `${path}.mipBias`);
    if (!(anisotropy >= 1 && anisotropy <= 16 && Math.abs(mipBias) <= 1))
      throw new Error(`Invalid ${path}: expected 1..16 taps and a mip bias within one level`);
    sampling = { anisotropy, mipBias };
    if (q.filterGroups !== undefined) {
      if (!Array.isArray(q.filterGroups)) throw new Error(`Expected ${path}.filterGroups array`);
      sampling.filterGroups = q.filterGroups.map((value) => {
        const group = PART_GROUPS.find((g) => g === value);
        if (!group) throw new Error(`Invalid group in ${path}.filterGroups`);
        return group;
      });
    }
  }
  const garments = parseGarments(render, `${sourcePath}.render`);
  let backHairGlobe: CharacterRenderConfig['backHairGlobe'];
  if (render.backHairGlobe !== undefined) {
    backHairGlobe = parseBackHairGlobe(render.backHairGlobe, `${sourcePath}.render.backHairGlobe`);
  }
  const lipSeam = parseLipSeam(render.lipSeam, `${sourcePath}.render.lipSeam`);
  const headSolid = parseHeadSolid(render.headSolid, `${sourcePath}.render.headSolid`);
  return {
    ...base,
    bangsShadow,
    ...(base.lashBend && render.smileBend === true ? { smileBend: true } : {}),
    ...(lipSeam ? { lipSeam } : {}),
    ...(backHairShadow ? { backHairShadow } : {}),
    ...(light ? { light } : {}),
    ...(hairRootPin ? { hairRootPin } : {}),
    ...(headSolid ? { headSolid } : {}),
    ...(backHairGlobe ? { backHairGlobe } : {}),
    ...(neckShadow ? { neckShadow } : {}),
    ...garments,
    ...(sampling ? { sampling } : {}),
    ...(cheekCurve !== undefined ? { cheekCurve } : {}),
    ...(hairHang !== undefined ? { hairHang } : {}),
    ...(sideHairThrough !== undefined ? { sideHairThrough } : {}),
  };
}

export { extraLabels } from './labels.ts';

export const extraMirrorChannels = [
  'ParamHeadRibbon1',
  'ParamHeadRibbon2',
  'ParamHeadPendant',
] as const;
