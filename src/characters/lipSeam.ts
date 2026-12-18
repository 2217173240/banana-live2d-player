type Pair = [number, number];

/** One rest seam, in canvas coordinates. The artist's closed stroke, cavity
 * and lip are still independent rig layers. Pigments are points in the two
 * open layers' UVs, so a palette edit follows the original textures. */
export interface LipSeamConfig {
  line: string;
  cavity: string;
  lip: string;
  at: Pair;
  slope: number;
  form: number;
  lineRadius: number;
  radii: Pair;
  shade: Pair;
  edge: Pair;
  tongue: Pair;
  tooth: Pair;
}

export function parseLipSeam(value: unknown, path: string): LipSeamConfig | undefined {
  if (value === undefined) return;
  if (!value || typeof value !== 'object') throw new Error(`Invalid ${path}`);
  const m = value as LipSeamConfig;
  const pair = (p: unknown): p is Pair =>
    Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
  const ids = [m.line, m.cavity, m.lip];
  if (
    !ids.every((v) => typeof v === 'string' && v.trim().length > 0) ||
    new Set(ids).size !== 3 ||
    !pair(m.at) ||
    !pair(m.radii) ||
    !m.radii.every((n) => n > 0) ||
    !Number.isFinite(m.slope) ||
    Math.abs(m.slope) > 1 ||
    !Number.isFinite(m.form) ||
    Math.abs(m.form) > 1 ||
    !Number.isFinite(m.lineRadius) ||
    m.lineRadius <= 0 ||
    ![m.shade, m.edge, m.tongue, m.tooth].every((p) => pair(p) && p.every((t) => t >= 0 && t <= 1))
  )
    throw new Error(
      `Invalid ${path}: expected three layers, a seam, positive radii and pigment UVs`
    );
  return m;
}
