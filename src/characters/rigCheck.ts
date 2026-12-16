/**
 * Rig check for authors (human or AI): errors block loading, warnings never do.
 *
 * Errors come from parseRigManifest (every deformer/keyform problem at once, with field paths).
 * Warnings flag things that are often mistakes but may be deliberate exaggeration for a cuter
 * look: big shape changes (whole-deformer shifts are normal and not flagged), keys outside a parameter's range, folded warp cells, unused deformers,
 * head parts that no deformer carries.
 */
import {
  parseRigManifest,
  RigValidationError,
  unknownPartKeys,
  type RigIssue,
} from './parseRig.ts';
import type { CharacterId, ParsedRigManifest } from './types.ts';
import { compileKeyforms, keyformCount } from '../engine/keyforms.ts';
import { wantsHeadDeformer } from '../engine/rigRoles.ts';
import { mirrorKeyforms } from '../engine/keyformMirror.ts';
import type { RigKeyforms } from '../engine/keyforms.ts';
import { PARAM_DEFINITIONS } from '../types/live2d.ts';

export interface RigCheckResult {
  readonly ok: boolean;
  readonly errors: readonly RigIssue[];
  readonly warnings: readonly RigIssue[];
  readonly manifest: ParsedRigManifest | null;
}

/** A shape change (move minus the form's overall shift) beyond this share of the box is flagged. */
const BIG_MOVE_SHARE = 0.6;
/** A warp cell whose area drops below this share of its rest area is flagged as folding. */
const MIN_CELL_AREA_SHARE = 0.05;

export interface RigCheckOptions {
  /**
   * Part keys the engine does not read: an error while editing a rig (the default), so a typo is not silently lost;
   * 'warn' when an existing model is only passed along. Keys from older engines are always just a warning.
   */
  readonly unknownPartKeys?: 'error' | 'warn';
}

export function checkRig(
  raw: unknown,
  packId = 'rig-check',
  options: RigCheckOptions = {}
): RigCheckResult {
  const strict = options.unknownPartKeys !== 'warn';
  const keyErrors: RigIssue[] = [];
  const keyWarnings: RigIssue[] = [];
  for (const { path, message, legacy } of unknownPartKeys(raw))
    (strict && !legacy ? keyErrors : keyWarnings).push({ path, message });
  let manifest: ParsedRigManifest;
  try {
    manifest = parseRigManifest(raw, packId as CharacterId);
  } catch (e) {
    const errors =
      e instanceof RigValidationError
        ? e.issues
        : [{ path: 'rig.json', message: (e as Error).message }];
    return {
      ok: false,
      errors: [...errors, ...keyErrors],
      warnings: keyWarnings,
      manifest: null,
    };
  }
  if (keyErrors.length > 0)
    return { ok: false, errors: keyErrors, warnings: keyWarnings, manifest: null };
  return { ok: true, errors: [], warnings: [...keyWarnings, ...rigWarnings(manifest)], manifest };
}

function rigWarnings(manifest: ParsedRigManifest): RigIssue[] {
  const warnings: RigIssue[] = [];
  const ranges = new Map<string, (typeof PARAM_DEFINITIONS)[number]>(
    PARAM_DEFINITIONS.map((d) => [d.id, d])
  );
  const poses: [
    string,
    readonly { id: string; params: Partial<Record<string, number>> }[] | null,
  ][] = [
    ['expressions', manifest.expressions],
    ['visemes', manifest.visemes],
  ];
  for (const [section, list] of poses) {
    (list ?? []).forEach((pose, i) => {
      for (const [id, v] of Object.entries(pose.params)) {
        const d = ranges.get(id);
        if (d && typeof v === 'number' && (v < d.min || v > d.max)) {
          warnings.push({
            path: `${section}[${i}] (${pose.id}).params.${id}`,
            message: `${v} is outside ${d.min}..${d.max}; the engine clamps or extrapolates it (fine if the exaggeration is on purpose)`,
          });
        }
      }
    });
  }
  (manifest.physics ?? []).forEach((chain, ci) => {
    const path = `physics.chains[${ci}] (${chain.id})`;
    if (chain.nodes.length >= 3) {
      warnings.push({
        path,
        message: `${chain.nodes.length} segments: the last one tends to swing too hard; two segments plus a separate tip chain is steadier`,
      });
    }
    if (chain.angle.length === 0 && chain.move.length === 0) {
      warnings.push({ path, message: 'no angle or move input, so it never moves' });
    }
  });
  // A brush folds the art over itself once its move outruns its falloff: the steepest slope of
  // (1 - q)^2 is 8 / (3 * sqrt(3)) ~ 1.54 per radius.
  (manifest.blends ?? []).forEach((blend, bi) => {
    for (const t of blend.parts) {
      (t.shapes ?? []).forEach((sh, k) => {
        sh.brushes.forEach((br, j) => {
          const stretch = 1.54 * Math.hypot(br.move[0] / br.r[0], br.move[1] / br.r[1]);
          if (stretch >= 0.9) {
            warnings.push({
              path: `blends[${bi}] (${blend.id}).parts.${t.part}.${k}.brushes[${j}]`,
              message: `moves ${Math.hypot(br.move[0], br.move[1]).toFixed(1)} px with radius ${br.r.join('x')}: the art ${stretch >= 1 ? 'folds over' : 'nearly folds'} near the edge; widen r to at least ${Math.ceil(1.6 * Math.hypot(br.move[0], br.move[1]))} px or move less`,
            });
          }
        });
      });
    }
  });
  const deformers = manifest.head9Axis?.deformers ?? [];
  if (deformers.length === 0) return warnings;
  const paramById = new Map<string, (typeof PARAM_DEFINITIONS)[number]>(
    PARAM_DEFINITIONS.map((d) => [d.id, d])
  );
  const hasChild = new Set(deformers.map((d) => d.parent).filter((p): p is string => !!p));
  const bound = new Set(deformers.flatMap((d) => d.parts));

  deformers.forEach((def, di) => {
    const path = `deformers[${di}] (${def.id})`;
    const kf = def.keyforms;
    if (def.parts.length === 0 && !hasChild.has(def.id)) {
      warnings.push({ path, message: 'carries no parts and no child deformers; it has no effect' });
    }
    if (!kf) return;
    kf.axes.forEach((axis, a) => {
      const p = paramById.get(axis);
      if (!p) return;
      for (const key of kf.keys[a]) {
        if (key < p.min || key > p.max) {
          warnings.push({
            path: `${path}.keyforms.keys[${a}]`,
            message: `key ${key} is outside ${axis} range ${p.min}..${p.max}; it is only reached if the value is pushed past the range`,
          });
        }
      }
    });
    if (def.type === 'rotation') return;
    const cols = def.lattice ? def.lattice[0] : 3;
    const rows = def.lattice ? def.lattice[1] : 3;
    const n = (cols + 1) * (rows + 1);
    const limit = BIG_MOVE_SHARE * Math.max(def.bounds.w, def.bounds.h);
    const compiled = compileKeyforms(kf, n);
    const total = keyformCount(kf.keys);
    for (let f = 0; f < total; f++) {
      const dx = compiled.dx[f];
      const dy = compiled.dy[f];
      const authored = kf.forms[f] !== null;
      let mx = 0;
      let my = 0;
      for (let i = 0; i < n; i++) {
        mx += dx[i] / n;
        my += dy[i] / n;
      }
      let biggest = 0;
      for (let i = 0; i < n; i++) biggest = Math.max(biggest, Math.hypot(dx[i] - mx, dy[i] - my));
      if (authored && biggest > limit) {
        warnings.push({
          path: `${path}.keyforms.forms[${f}]`,
          message: `changes shape by up to ${biggest.toFixed(1)}px (beyond its overall shift), over ${Math.round(BIG_MOVE_SHARE * 100)}% of the ${Math.round(
            Math.max(def.bounds.w, def.bounds.h)
          )}px box; fine if the exaggeration is on purpose`,
        });
      }
      if (!def.lattice) continue;
      const folded: string[] = [];
      const cw = def.bounds.w / cols;
      const ch = def.bounds.h / rows;
      const rest = cw * ch;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          // Each cell as its two triangles (like the render gate): a crossed "bow-tie" cell can keep
          // a positive total area while one triangle is turned inside out.
          const tl = r * (cols + 1) + c,
            tr = tl + 1,
            bl = tl + cols + 1,
            br = bl + 1;
          const px = (i: number) => (i % (cols + 1)) * cw + dx[i];
          const py = (i: number) => Math.floor(i / (cols + 1)) * ch + dy[i];
          const tri = (a: number, b: number, e: number) =>
            ((px(b) - px(a)) * (py(e) - py(a)) - (px(e) - px(a)) * (py(b) - py(a))) / 2;
          const area = Math.min(tri(tl, tr, bl), tri(tr, br, bl)) * 2;
          if (area < MIN_CELL_AREA_SHARE * rest) folded.push(`(${c},${r})`);
        }
      }
      if (folded.length > 0) {
        warnings.push({
          path: `${path}.keyforms.forms[${f}]${authored ? '' : ' (synthesized corner)'}`,
          message: `${folded.length} lattice cell(s) folded or collapsed at column,row ${folded.slice(0, 6).join(' ')}${
            folded.length > 6 ? ' …' : ''
          }; the art will flip or tear there`,
        });
      }
    }
  });

  // Left/right symmetry: exact twins can be written once (mirrorOf); big differences are worth a look.
  const byId = new Map(deformers.map((d) => [d.id, d]));
  const formsDiff = (a: RigKeyforms['forms'], b: RigKeyforms['forms']): number => {
    let m = 0;
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const fa = a[i],
        fb = b[i];
      if (!fa && !fb) continue;
      const n = Math.max(fa?.dx.length ?? 0, fb?.dx.length ?? 0);
      for (let k = 0; k < n; k++) {
        m = Math.max(
          m,
          Math.abs((fa?.dx[k] ?? 0) - (fb?.dx[k] ?? 0)),
          Math.abs((fa?.dy[k] ?? 0) - (fb?.dy[k] ?? 0))
        );
      }
      m = Math.max(m, Math.abs((fa?.angle ?? 0) - (fb?.angle ?? 0)));
    }
    return m;
  };
  deformers.forEach((def, di) => {
    const twin = def.id.endsWith('_L') ? byId.get(def.id.replace(/_L$/, '_R')) : undefined;
    if (!twin || !def.keyforms || !twin.keyforms || def.mirrorOf) return;
    if (def.type !== twin.type || JSON.stringify(def.lattice) !== JSON.stringify(twin.lattice))
      return;
    if (!def.keyforms.forms.some((f) => f) && !twin.keyforms.forms.some((f) => f)) return;
    const rot = def.type === 'rotation';
    const cols = rot ? 1 : def.lattice ? def.lattice[0] : 3;
    const rows = rot ? 1 : def.lattice ? def.lattice[1] : 3;
    const mirrored = mirrorKeyforms(twin.keyforms, cols, rows, rot, () => 0);
    if (JSON.stringify(mirrored.axes) !== JSON.stringify(def.keyforms.axes)) return;
    const diff = formsDiff(def.keyforms.forms, mirrored.forms);
    const path = `deformers[${di}] (${def.id})`;
    if (diff < 0.01) {
      warnings.push({
        path,
        message: `moves exactly as the mirror image of ${twin.id}; it can be written as "mirrorOf": "${twin.id}"`,
      });
    } else if (diff > 20) {
      warnings.push({
        path,
        message: `differs from the mirror image of ${twin.id} by up to ${diff.toFixed(0)}px; fine if the art is asymmetric, otherwise check the side that looks off`,
      });
    }
  });

  for (const part of manifest.parts) {
    if (wantsHeadDeformer(part) && !bound.has(part.id)) {
      warnings.push({
        path: `parts (${part.id})`,
        message: 'head part is not bound to any deformer, so head keyforms do not move it',
      });
    }
  }
  return warnings;
}
