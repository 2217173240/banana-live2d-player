import type { CharacterRenderConfig } from './types.ts';

type Wear = NonNullable<NonNullable<CharacterRenderConfig['headSolid']>['headwear']>;

function point(v: unknown): boolean {
  return Array.isArray(v) && v.length === 2 && v.every(Number.isFinite);
}

/** Validate the optional projection before its geometry is used to build a mesh. */
export function validateHeadwear(w: Wear | undefined, field: string): void {
  if (w === undefined) return;
  const fail = (key: string): never => {
    throw new Error(`Invalid ${field}.${key}`);
  };
  if (!w || !Number.isFinite(w.depth)) fail('depth');
  const join = w.join;
  if (
    join !== undefined &&
    (!join ||
      typeof join.part !== 'string' ||
      !join.part.trim() ||
      !point(join.at) ||
      !Number.isFinite(join.reach) ||
      join.reach <= 0)
  )
    fail('join');
  const h = w.shape;
  if (h === undefined) return;
  if (!join || !h || !h.band || !h.ribbon) return fail('shape');
  if (!h.buckle || !point(h.buckle.at) || !Number.isFinite(h.buckle.radius) || h.buckle.radius <= 0)
    fail('shape.buckle');
  const s = h.contact;
  if (
    s !== undefined &&
    (!s ||
      ![s.alpha, s.depth, s.soft].every(Number.isFinite) ||
      s.alpha < 0 ||
      s.alpha > 1 ||
      s.depth < 0 ||
      s.depth > h.radius ||
      s.soft <= 0 ||
      s.soft > 40)
  )
    fail('shape.contact');
  if (
    s?.ramp !== undefined &&
    (!point(s.ramp) || s.ramp[0] < 0 || s.ramp[1] > 1 || s.ramp[0] >= s.ramp[1])
  )
    fail('shape.contact.ramp');
  const ids = [join.part, h.part, h.band.part, h.ribbon.part];
  if (h.ribbon.returnPart !== undefined) ids.push(h.ribbon.returnPart);
  if (!ids.every((id) => typeof id === 'string' && id.trim()) || new Set(ids).size !== ids.length)
    fail('shape.part');
  if (
    !Number.isFinite(h.radius) ||
    h.radius <= 0 ||
    !Number.isFinite(h.opening) ||
    h.opening <= 0 ||
    h.opening >= 1
  )
    fail('shape.ellipse');
  const ends = h.ribbon.ends;
  if (
    !Array.isArray(ends) ||
    ends.length !== 2 ||
    ![h.top, h.brim, h.pin, h.pendant, h.band.seat, h.band.end, h.ribbon.tie, ...ends].every(point)
  )
    fail('shape.points');
  if (
    h.brim[1] <= h.top[1] ||
    h.band.end[1] <= h.band.seat[1] ||
    h.pendant[1] <= h.pin[1] ||
    h.pin[1] <= join.at[1] ||
    ends[0][0] >= ends[1][0] ||
    ends.some((p) => p[1] <= h.ribbon.tie[1])
  )
    fail('shape.anchors');
}
