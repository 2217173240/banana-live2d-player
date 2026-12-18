import type { CharacterRenderConfig } from './types.ts';

type Garments = Pick<CharacterRenderConfig, 'bodice' | 'skirtDrape' | 'cordBridge'>;

function finiteTuple(value: unknown, n: number): boolean {
  return Array.isArray(value) && value.length === n && value.every(Number.isFinite);
}

function point(value: unknown): boolean {
  return finiteTuple(value, 2);
}

function distinct(...parts: unknown[]): boolean {
  return (
    parts.every((id) => typeof id === 'string' && id.trim()) && new Set(parts).size === parts.length
  );
}

/** These optional fittings use rest-space distances as divisors. Check ordering
 * here and keep the legacy body / skirt paths for packs without these fields. */
export function parseGarments(render: Record<string, unknown>, path: string): Garments {
  const { bodice, skirtDrape, cordBridge } = render as Garments;
  const result: Garments = {};
  if (bodice !== undefined) {
    const b = bodice;
    if (
      !b ||
      !b.plush ||
      ![b.neck, b.choker, b.buckle, b.plush.at, b.wrist].every(point) ||
      !(b.neck[1] < b.choker[1] && b.choker[1] < b.buckle[1]) ||
      !distinct(b.lapel, b.plush.part)
    )
      throw new Error(`Invalid ${path}.bodice`);
    result.bodice = b;
  }
  if (skirtDrape !== undefined) {
    const s = skirtDrape;
    if (
      !s ||
      !point(s.waist) ||
      ![s.hem, s.feet, s.halfWidth].every(Number.isFinite) ||
      !(s.hem > s.waist[1] && s.feet > s.hem && s.halfWidth > 0) ||
      !Array.isArray(s.panels) ||
      s.panels.length !== 2 ||
      !s.panels.every((p) => p && point(p.at)) ||
      !distinct(s.cord, s.panels[0].part, s.panels[1].part)
    )
      throw new Error(`Invalid ${path}.skirtDrape`);
    result.skirtDrape = s;
  }
  if (cordBridge !== undefined) {
    const c = cordBridge;
    if (
      !c ||
      !distinct(c.part) ||
      ![c.from, c.to].every((p) => finiteTuple(p, 4) && p[3] > 0) ||
      !finiteTuple(c.ink, 3) ||
      !c.ink.every((x) => x >= 0 && x <= 1) ||
      (c.lift !== undefined && (!Number.isFinite(c.lift) || c.lift < 0 || c.lift > 1)) ||
      !(c.to[0] > c.from[0])
    )
      throw new Error(`Invalid ${path}.cordBridge`);
    result.cordBridge = c;
  }
  return result;
}
