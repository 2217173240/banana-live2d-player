import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createSyntheticRigRaw } from './helpers/syntheticRig.ts';
import {
  HEAD_9_AXIS_POSE_KEYS,
  interpolateHead9AxisGridNInto,
  interpolateHead9AxisRotation,
} from '../src/engine/head9Axis.ts';
import {
  compileKeyforms,
  evalKeyformsInto,
  evalKeyformsRotationInto,
  legacyPosesToKeyforms,
} from '../src/engine/keyforms.ts';
import { parseRigManifest } from '../src/characters/parseRig.ts';

// Deterministic PRNG so failures reproduce.
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const ANGLES = [-45, -30, -29.5, -17.3, -7, -1e-9, -0, 0, 1e-9, 0.3, 7, 15, 22.2, 29.99, 30, 31];

function randomGridSet(r, n, rotation) {
  const set = {};
  for (const key of HEAD_9_AXIS_POSE_KEYS) {
    if (r() < 0.3) continue;
    const pose = {
      dx: Array.from({ length: n }, () => Math.round((r() - 0.5) * 8000) / 100),
      dy: Array.from({ length: n }, () => Math.round((r() - 0.5) * 8000) / 100),
    };
    if (rotation && r() < 0.7) pose.angle = Math.round((r() - 0.5) * 3000) / 100;
    if (rotation && r() < 0.5) pose.scale = 0.8 + r() * 0.4;
    set[key] = pose;
  }
  return set;
}

const sameBits = (a, b, label) => {
  for (let i = 0; i < a.length; i++) {
    assert.ok(
      Object.is(a[i], b[i]) || (a[i] === 0 && b[i] === 0),
      `${label}[${i}]: ${a[i]} vs ${b[i]}`
    );
  }
};

test('legacy 3x3 head poses evaluate bit-identically through keyforms', () => {
  const r = rng(7);
  for (let trial = 0; trial < 200; trial++) {
    const n = [1, 16, 9, 99][trial % 4];
    const set = randomGridSet(r, n, false);
    const c = compileKeyforms(legacyPosesToKeyforms(set), n);
    const zeros = new Float32Array(n);
    const ax = new Float32Array(n),
      ay = new Float32Array(n),
      bx = new Float32Array(n),
      by = new Float32Array(n);
    for (const x of ANGLES) {
      for (const y of ANGLES) {
        const legacy = interpolateHead9AxisGridNInto(set, x / 30, y / 30, ax, ay, zeros);
        const next = evalKeyformsInto(c, { ParamAngleX: x, ParamAngleY: y }, bx, by);
        assert.equal(next, legacy, `nonZero at ${x},${y}`);
        sameBits(bx, ax, `dx@${x},${y}`);
        sameBits(by, ay, `dy@${x},${y}`);
      }
    }
  }
});

test('legacy rotation poses evaluate bit-identically through keyforms', () => {
  const r = rng(11);
  const a = new Float32Array(2),
    b = new Float32Array(2);
  for (let trial = 0; trial < 200; trial++) {
    const set = randomGridSet(r, 1, true);
    const c = compileKeyforms(legacyPosesToKeyforms(set), 1);
    for (const x of ANGLES) {
      for (const y of ANGLES) {
        interpolateHead9AxisRotation(set, x / 30, y / 30, a);
        evalKeyformsRotationInto(c, { ParamAngleX: x, ParamAngleY: y }, b);
        sameBits(b, a, `rot@${x},${y}`);
      }
    }
  }
});

test('one axis: linear between keys, clamped outside, default when missing', () => {
  const c = compileKeyforms(
    {
      axes: ['ParamEyeLOpen'],
      keys: [[0, 0.5, 1]],
      defaults: [1],
      forms: [{ dx: [10], dy: [-4] }, { dx: [4], dy: [0] }, null],
    },
    1
  );
  const dx = new Float32Array(1),
    dy = new Float32Array(1);
  assert.equal(evalKeyformsInto(c, { ParamEyeLOpen: 1 }, dx, dy), false);
  evalKeyformsInto(c, { ParamEyeLOpen: 0.25 }, dx, dy);
  assert.deepEqual([dx[0], dy[0]], [7, -2]);
  evalKeyformsInto(c, { ParamEyeLOpen: -3 }, dx, dy);
  assert.deepEqual([dx[0], dy[0]], [10, -4]);
  evalKeyformsInto(c, {}, dx, dy);
  assert.deepEqual([dx[0], dy[0]], [0, 0]);
});

test('omitted corners synthesize additively, also away from the default (5 keys) and in 3D', () => {
  // f(x, y) = 2x + 3y on a 5x3 grid: only the default lines are written.
  const kx = [-2, -1, 0, 1, 2],
    ky = [-1, 0, 1];
  const forms = [];
  for (const y of ky)
    for (const x of kx) forms.push(x === 0 || y === 0 ? { dx: [2 * x + 3 * y], dy: [0] } : null);
  const c = compileKeyforms({ axes: ['A', 'B'], keys: [kx, ky], defaults: [0, 0], forms }, 1);
  const dx = new Float32Array(1),
    dy = new Float32Array(1);
  for (const [x, y] of [
    [-1.5, 0.5],
    [1.75, -0.25],
    [2, 1],
    [-2, -1],
  ]) {
    evalKeyformsInto(c, { A: x, B: y }, dx, dy);
    assert.ok(Math.abs(dx[0] - (2 * x + 3 * y)) < 1e-5, `${x},${y}: ${dx[0]}`);
  }
  // 3 axes: g(x, y, z) = x + 10y + 100z from the three default lines.
  const k = [-1, 0, 1];
  const f3 = [];
  for (const z of k)
    for (const y of k)
      for (const x of k) {
        const off = (x !== 0) + (y !== 0) + (z !== 0);
        f3.push(off <= 1 ? { dx: [x + 10 * y + 100 * z], dy: [0] } : null);
      }
  const c3 = compileKeyforms(
    { axes: ['X', 'Y', 'Z'], keys: [k, k, k], defaults: [0, 0, 0], forms: f3 },
    1
  );
  evalKeyformsInto(c3, { X: 0.5, Y: -0.5, Z: 1 }, dx, dy);
  assert.ok(Math.abs(dx[0] - (0.5 - 5 + 100)) < 1e-4, `${dx[0]}`);
});

test('an omitted corner on an axis without its default key is rejected with the axis named', () => {
  assert.throws(
    () =>
      compileKeyforms(
        {
          axes: ['A', 'B'],
          keys: [
            [1, 2],
            [0, 1],
          ],
          defaults: [0, 0],
          forms: [{ dx: [0], dy: [0] }, { dx: [0], dy: [0] }, { dx: [0], dy: [0] }, null],
        },
        1
      ),
    /axis "A" has no key at its default 0/
  );
});

test('top-level deformers with keyforms parse to the same runtime data as legacy head9Axis', () => {
  const migrated = createSyntheticRigRaw();
  // Rebuild the legacy layout (3x3 pose keys in head9Axis.deformers) from the keyform grids.
  const POSES = [
    ['downLeft', 'down', 'downRight'],
    ['left', 'center', 'right'],
    ['upLeft', 'up', 'upRight'],
  ];
  // Built from the parsed deformers, so mirrored ones (mirrorOf, keyforms.mirror) are already expanded.
  const parsed = parseRigManifest(migrated, 'langcore').head9Axis.deformers;
  const legacy = structuredClone(migrated);
  legacy.head9Axis.interpolation = 'extended';
  legacy.head9Axis.deformers = parsed.map(
    ({ keyforms, mirrorOf, control, controlKeyforms, ...meta }) => {
      assert.deepEqual(keyforms.axes, ['ParamAngleX', 'ParamAngleY']);
      const d = { ...meta };
      keyforms.forms.forEach((form, i) => {
        if (form) d[POSES[Math.floor(i / 3)][i % 3]] = form;
      });
      return d;
    }
  );
  delete legacy.deformers;
  delete legacy.blends; // written against the control nets, which the legacy layout does not have
  const a = parseRigManifest(legacy, 'langcore');
  const b = parseRigManifest(migrated, 'langcore');
  assert.equal(b.head9Axis.deformers.length, a.head9Axis.deformers.length);
  assert.equal(b.capabilities.head9Axis, true);
  for (let i = 0; i < a.head9Axis.deformers.length; i++) {
    const da = a.head9Axis.deformers[i],
      db = b.head9Axis.deformers[i];
    assert.equal(db.id, da.id);
    assert.deepEqual(db.keyforms, da.keyforms, da.id);
  }
});
