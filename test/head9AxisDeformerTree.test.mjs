import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createSyntheticRigRaw } from './helpers/syntheticRig.ts';
import { parseRigManifest } from '../src/characters/parseRig.ts';
import {
  createHead9AxisDeformerState,
  interpolateHead9AxisRotation,
  mapHead9AxisPointInto,
  updateHead9AxisDeformerState,
} from '../src/engine/head9Axis.ts';

const box = { x: 0, y: 0, w: 100, h: 100 };
const out = new Float32Array(2);
const map = (states, i, x, y) => {
  mapHead9AxisPointInto(states, i, x, y, out);
  return [out[0], out[1]];
};
const close = (a, b, eps = 1e-3) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('child warp is nested in its parent: it follows the parent move', () => {
  const states = [createHead9AxisDeformerState({ bounds: box, lattice: [1, 1] }, -1)];
  states.push(
    createHead9AxisDeformerState({ bounds: { x: 20, y: 20, w: 40, h: 40 }, lattice: [1, 1] }, 0)
  );
  updateHead9AxisDeformerState(states, 0, [10, 10, 10, 10], [5, 5, 5, 5]);
  updateHead9AxisDeformerState(states, 1, [0, 3, 0, 3], [0, 0, 0, 0]);
  const [x, y] = map(states, 1, 60, 40);
  close(x, 60 + 3 + 10);
  close(y, 40 + 5);
});

test('child grid is carried through a stretching parent (composition, not addition)', () => {
  const states = [createHead9AxisDeformerState({ bounds: box, lattice: [1, 1] }, -1)];
  states.push(
    createHead9AxisDeformerState({ bounds: { x: 40, y: 0, w: 20, h: 100 }, lattice: [1, 1] }, 0)
  );
  // Parent doubles in width (right edge +100).
  updateHead9AxisDeformerState(states, 0, [0, 100, 0, 100], [0, 0, 0, 0]);
  // Child moves its right edge by +10 in the parent's space.
  updateHead9AxisDeformerState(states, 1, [0, 10, 0, 10], [0, 0, 0, 0]);
  const [x] = map(states, 1, 60, 50);
  // Nested: parent maps 70 -> 140. Additive would give 60 + 10 + 60 = 130.
  close(x, 140);
});

test('warp extrapolates linearly outside its box', () => {
  const states = [createHead9AxisDeformerState({ bounds: box, lattice: [1, 1] }, -1)];
  updateHead9AxisDeformerState(states, 0, [0, 100, 0, 100], [0, 0, 0, 0]);
  const [x] = map(states, 0, 150, 50);
  close(x, 300);
});

test('rotation deformer under a stretching warp stays rigid and follows the parent turn', () => {
  const states = [createHead9AxisDeformerState({ bounds: box, lattice: [1, 1] }, -1)];
  states.push(
    createHead9AxisDeformerState(
      { bounds: { x: 40, y: 40, w: 20, h: 20 }, type: 'rotation', origin: [50, 50] },
      0
    )
  );
  // Parent: stretch x2 and shear (bottom row shifted right).
  updateHead9AxisDeformerState(states, 0, [0, 100, 30, 130], [0, 0, 0, 0]);
  updateHead9AxisDeformerState(states, 1, [0], [0], 10, 1);
  const a = map(states, 1, 45, 50);
  const b = map(states, 1, 55, 50);
  const c = map(states, 1, 50, 58);
  // Distances are preserved: no stretch, no shear.
  close(Math.hypot(b[0] - a[0], b[1] - a[1]), 10);
  close(Math.hypot(c[0] - (a[0] + b[0]) / 2, c[1] - (a[1] + b[1]) / 2), 8);
  // The origin follows the parent: (50, 50) -> (100 + 15, 50).
  const o = map(states, 1, 50, 50);
  close(o[0], 115);
  close(o[1], 50);
});

test('rotation keyforms interpolate angle and scale, synthesizing corners', () => {
  const r = new Float32Array(2);
  interpolateHead9AxisRotation(
    { right: { dx: [0], dy: [0], angle: 10 }, up: { dx: [0], dy: [0], scale: 1.2 } },
    1,
    1,
    r
  );
  close(r[0], 10);
  close(r[1], 1.2);
  interpolateHead9AxisRotation({ right: { dx: [0], dy: [0], angle: 10 } }, 0.5, 0, r);
  close(r[0], 5);
  close(r[1], 1);
});

test('langcore rig parses with a rotation root and the course hierarchy', () => {
  const raw = createSyntheticRigRaw();
  const m = parseRigManifest(raw, 'langcore');
  const defs = m.head9Axis.deformers;
  const head = defs.find((d) => d.id === 'head');
  assert.equal(head.type, 'rotation');
  assert.equal(head.parent, undefined);
  // 脸部总曲面挂在头部旋转下，五官和耳朵挂在脸部总曲面下（转头时被它带着走）
  assert.equal(defs.find((d) => d.id === 'face').parent, 'head');
  for (const id of [
    'face_contour',
    'eye_R',
    'eye_L',
    'nose',
    'mouth',
    'brow_R',
    'brow_L',
    'ear_R',
    'ear_L',
  ]) {
    assert.equal(defs.find((d) => d.id === id).parent, 'face', id);
  }
  // 每个关键形状都要排在父级后面
  const order = new Map(defs.map((d, i) => [d.id, i]));
  for (const d of defs) if (d.parent) assert.ok(order.get(d.parent) < order.get(d.id), d.id);
});

test('parser rejects malformed rotation deformers', () => {
  const raw = createSyntheticRigRaw();
  const withHead = (patch) => {
    const copy = structuredClone(raw);
    Object.assign(copy.deformers[0], patch);
    return copy;
  };
  assert.throws(
    () => parseRigManifest(withHead({ lattice: [1, 1] }), 'langcore'),
    /rotation deformer has no lattice/
  );
  assert.throws(() => parseRigManifest(withHead({ origin: undefined }), 'langcore'), /origin/);
  const warpAngle = structuredClone(raw);
  // forms[5] = AngleX +30 (right), AngleY 0: an angle belongs to rotation deformers only.
  warpAngle.deformers[1].keyforms.forms[5] = {
    ...warpAngle.deformers[1].keyforms.forms[5],
    angle: 5,
  };
  assert.throws(() => parseRigManifest(warpAngle, 'langcore'), /Unknown key "angle"/);
});
