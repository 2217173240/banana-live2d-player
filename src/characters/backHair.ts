import type { CharacterRenderConfig, HairFinish } from './types.ts';

type Globe = NonNullable<CharacterRenderConfig['backHairGlobe']>;

function record(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function vector(v: unknown, field: string, count: number): number[] {
  if (!Array.isArray(v) || v.length !== count || !v.every(Number.isFinite))
    throw new Error(`Invalid ${field}: expected ${count} finite numbers`);
  return v;
}

function interval(v: unknown, field: string): [number, number] {
  const [a, b] = vector(v, field, 2);
  if (Math.abs(a - b) < 0.01) throw new Error(`Invalid ${field}: empty interval`);
  return [a, b];
}

export function parseBackHairGlobe(raw: unknown, field: string): Globe {
  if (!record(raw) || typeof raw.rim !== 'number' || !(raw.rim > 0 && raw.rim <= 300))
    throw new Error(`Invalid ${field}.rim: expected 0..300 px`);
  const globe: Globe = { rim: raw.rim };
  if (raw.drapeDepth !== undefined) {
    if (typeof raw.drapeDepth !== 'number' || !(raw.drapeDepth > 0 && raw.drapeDepth <= 300))
      throw new Error(`Invalid ${field}.drapeDepth`);
    globe.drapeDepth = raw.drapeDepth;
  }
  if (raw.cover !== undefined) {
    if (typeof raw.cover !== 'boolean') throw new Error(`Invalid ${field}.cover: expected boolean`);
    globe.cover = raw.cover;
  }
  if (raw.nape !== undefined) {
    const rgba = vector(raw.nape, field + '.nape', 4);
    if (rgba.some((n) => n < 0 || n > 1))
      throw new Error(`Invalid ${field}.nape: expected RGBA in [0,1]`);
    globe.nape = [rgba[0], rgba[1], rgba[2], rgba[3]];
  }
  if (raw.finish !== undefined) {
    if (!record(raw.finish)) throw new Error(`Invalid ${field}.finish`);
    const finish: Record<string, HairFinish> = Object.create(null);
    for (const [id, f] of Object.entries(raw.finish)) {
      const at = `${field}.finish.${id}`;
      if (!record(f) || !id.trim()) throw new Error(`Invalid ${at}`);
      const item: HairFinish = {};
      if (f.fadeX !== undefined) item.fadeX = interval(f.fadeX, at + '.fadeX');
      if (f.fadeY !== undefined) item.fadeY = interval(f.fadeY, at + '.fadeY');
      if (f.ink !== undefined) {
        const [from, to, width] = vector(f.ink, at + '.ink', 3);
        if (to - from < 0.01 || width === 0 || Math.abs(width) > 8)
          throw new Error(`Invalid ${at}.ink: expected [top, bottom, signed width up to 8 px]`);
        item.ink = [from, to, width];
      }
      if (!item.fadeX && !item.fadeY && !item.ink)
        throw new Error(`Invalid ${at}: expected fadeX, fadeY or ink`);
      finish[id] = item;
    }
    globe.finish = finish;
  }
  return globe;
}
