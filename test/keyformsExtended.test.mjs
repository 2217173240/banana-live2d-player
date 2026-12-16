import { test } from 'vitest';
import assert from 'node:assert/strict';
import { HEAD_9_AXIS_POSE_KEYS } from '../src/engine/head9Axis.ts';
import {
  compileKeyforms,
  evalKeyformsInto,
  evalKeyformsRotationInto,
  legacyPosesToKeyforms,
} from '../src/engine/keyforms.ts';
import { parseRigManifest } from '../src/characters/parseRig.ts';

// Extended interpolation (Cubism 拡張補完): per axis the parabola through neighbouring keys.

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const close = (a, b, eps = 1e-4, label = '') =>
  assert.ok(Math.abs(a - b) < eps, `${label} ${a} != ${b}`);

function evalAt(c, params, n) {
  const dx = new Float32Array(n);
  const dy = new Float32Array(n);
  evalKeyformsInto(c, params, dx, dy);
  return { dx, dy };
}

/**
 * Reference: the extended 3x3 head blend as the langcore-r1 engine computed it (Lagrange weights of
 * the nine poses; a missing edge pose is zero, a missing corner is edge + edge - center).
 */
function reference(set, ax, ay, n) {
  const x = Math.max(-1, Math.min(1, ax / 30));
  const y = Math.max(-1, Math.min(1, ay / 30));
  const lx = [(x * (x - 1)) / 2, 1 - x * x, (x * (x + 1)) / 2];
  const ly = [(y * (y - 1)) / 2, 1 - y * y, (y * (y + 1)) / 2];
  const poses = [
    set.downLeft,
    set.down,
    set.downRight,
    set.left,
    set.center,
    set.right,
    set.upLeft,
    set.up,
    set.upRight,
  ];
  const out = new Float64Array(n);
  for (let k = 0; k < 9; k++) {
    const r = Math.floor(k / 3),
      c = k % 3;
    const w = ly[r] * lx[c];
    for (let i = 0; i < n; i++) {
      let v;
      if (poses[k]) v = poses[k].dx[i];
      else if (r === 1 || c === 1) v = 0;
      else v = (poses[3 + c]?.dx[i] ?? 0) + (poses[r * 3 + 1]?.dx[i] ?? 0) - (poses[4]?.dx[i] ?? 0);
      out[i] += w * v;
    }
  }
  return out;
}

test('extended 3x3 head keyforms match the reference blend, missing poses included', () => {
  const r = rng(7);
  for (let trial = 0; trial < 40; trial++) {
    const n = 6;
    const set = {};
    for (const key of HEAD_9_AXIS_POSE_KEYS) {
      if (r() < 0.35) continue;
      set[key] = {
        dx: Array.from({ length: n }, () => (r() - 0.5) * 80),
        dy: Array.from({ length: n }, () => 0),
      };
    }
    const c = compileKeyforms({ ...legacyPosesToKeyforms(set), interpolation: 'extended' }, n);
    for (const [ax, ay] of [
      [0, 0],
      [30, 0],
      [-30, 30],
      [12.5, -7],
      [-22, 19],
      [45, -45],
      [3, 29],
    ]) {
      const got = evalAt(c, { ParamAngleX: ax, ParamAngleY: ay }, n).dx;
      const want = reference(set, ax, ay, n);
      for (let i = 0; i < n; i++)
        close(got[i], want[i], 1e-3, `trial ${trial} (${ax},${ay})[${i}]`);
    }
  }
});

test('extended interpolation hits keys and keeps its speed through the default key', () => {
  // Up and down keyforms of different size: linear kinks at 0, extended does not.
  const kf = (interpolation) => ({
    axes: ['ParamAngleY'],
    keys: [[-30, 0, 30]],
    defaults: [0],
    forms: [{ dx: [20], dy: [0] }, null, { dx: [-11], dy: [0] }],
    ...(interpolation ? { interpolation } : {}),
  });
  const ext = compileKeyforms(kf('extended'), 1);
  const lin = compileKeyforms(kf(), 1);
  const v = (c, y) => evalAt(c, { ParamAngleY: y }, 1).dx[0];
  close(v(ext, -30), 20);
  close(v(ext, 0), 0);
  close(v(ext, 30), -11);
  const h = 1e-2;
  const slope = (c, s) => (v(c, s * h) - v(c, 0)) / (s * h);
  close(slope(ext, 1), slope(ext, -1), 2e-2, 'extended slope');
  assert.ok(Math.abs(slope(lin, 1) - slope(lin, -1)) > 0.2, 'linear kinks at 0');
});

test('extended interpolation over five keys is continuous and hits every key', () => {
  const keys = [-30, -15, 0, 10, 30];
  const vals = [9, -4, 0, 6, -2];
  const c = compileKeyforms(
    {
      axes: ['ParamAngleX'],
      keys: [keys],
      defaults: [0],
      forms: vals.map((x) => ({ dx: [x], dy: [0] })),
      interpolation: 'extended',
    },
    1
  );
  const v = (x) => evalAt(c, { ParamAngleX: x }, 1).dx[0];
  keys.forEach((k, i) => close(v(k), vals[i], 1e-4, `key ${k}`));
  let prev = v(-30);
  for (let x = -30 + 0.05; x <= 30; x += 0.05) {
    const cur = v(x);
    assert.ok(Math.abs(cur - prev) < 0.2, `jump at ${x.toFixed(2)}: ${prev} -> ${cur}`);
    prev = cur;
  }
  close(v(-50), vals[0]);
  close(v(50), vals[4]);
});

test('extended rotation keyforms blend angle and scale the same way', () => {
  const c = compileKeyforms(
    {
      axes: ['ParamAngleX'],
      keys: [[-30, 0, 30]],
      defaults: [0],
      forms: [
        { dx: [0], dy: [0], angle: -12, scale: 0.9 },
        null,
        { dx: [0], dy: [0], angle: 6, scale: 1.2 },
      ],
      interpolation: 'extended',
    },
    1
  );
  const out = new Float32Array(2);
  evalKeyformsRotationInto(c, { ParamAngleX: 15 }, out);
  // Parabola through (-1, -12), (0, 0), (1, 6) at 0.5: 0.5*(0.5-1)/2*-12 + 0.5*1.5/2*6
  close(out[0], ((0.5 * (0.5 - 1)) / 2) * -12 + ((0.5 * 1.5) / 2) * 6);
  close(out[1], 1 + ((0.5 * (0.5 - 1)) / 2) * -0.1 + ((0.5 * 1.5) / 2) * 0.2);
});

const baseRig = (extra) => ({
  modelName: 't',
  version: '1',
  canvasWidth: 100,
  canvasHeight: 100,
  headPivot: [0.5, 0.3],
  neckPivot: [0.5, 0.4],
  eyeLCenter: [0.6, 0.3],
  eyeRCenter: [0.4, 0.3],
  mouthCenter: [0.5, 0.4],
  parts: [
    {
      id: 'face_base',
      name: 'f',
      group: 'face',
      zIndex: 1,
      pivot: [0.5, 0.3],
      meshCols: 2,
      meshRows: 2,
      src: './f.png',
      bounds: { x: 10, y: 10, w: 40, h: 40 },
      visible: true,
      opacity: 1,
    },
  ],
  ...extra,
});
const legacyDef = {
  id: 'face',
  parts: ['face_base'],
  bounds: { x: 10, y: 10, w: 40, h: 40 },
  right: { dx: Array(16).fill(1), dy: Array(16).fill(0) },
};

test('head9Axis.interpolation reaches every legacy deformer; top-level deformers carry their own', () => {
  const legacy = parseRigManifest(
    baseRig({ head9Axis: { version: 1, interpolation: 'extended', deformers: [legacyDef] } }),
    't'
  );
  assert.equal(legacy.head9Axis.deformers[0].keyforms.interpolation, 'extended');
  const plain = parseRigManifest(
    baseRig({ head9Axis: { version: 1, deformers: [legacyDef] } }),
    't'
  );
  assert.equal(plain.head9Axis.deformers[0].keyforms.interpolation, undefined);
  const top = {
    id: 'face',
    parts: ['face_base'],
    bounds: { x: 10, y: 10, w: 40, h: 40 },
    keyforms: {
      axes: ['ParamAngleX'],
      keys: [[-30, 0, 30]],
      forms: [null, null, { dx: Array(16).fill(1), dy: Array(16).fill(0) }],
      interpolation: 'extended',
    },
  };
  const parsed = parseRigManifest(baseRig({ deformers: [top] }), 't');
  assert.equal(parsed.head9Axis.deformers[0].keyforms.interpolation, 'extended');
  assert.throws(
    () =>
      parseRigManifest(
        baseRig({ head9Axis: { version: 1, interpolation: 'extended' }, deformers: [top] }),
        't'
      ),
    /each deformer's keyforms/
  );
  assert.throws(
    () =>
      parseRigManifest(
        baseRig({ deformers: [{ ...top, keyforms: { ...top.keyforms, interpolation: 'cubic' } }] }),
        't'
      ),
    /expected "linear" or "extended"/
  );
});
