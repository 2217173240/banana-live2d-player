import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createSyntheticRigRaw } from './helpers/syntheticRig.ts';
import { parseRigManifest } from '../src/characters/parseRig.ts';
import { Role, resolveRole } from '../src/engine/rigRoles.ts';

const part = (id, extra = {}) => ({
  id,
  name: id,
  group: 'body',
  zIndex: 1,
  pivot: [0.5, 0.3],
  meshCols: 2,
  meshRows: 2,
  src: `./${id}.png`,
  bounds: { x: 10, y: 10, w: 40, h: 40 },
  visible: true,
  opacity: 1,
  ...extra,
});
const rig = (parts, deformers) => ({
  modelName: 't',
  version: '1',
  canvasWidth: 100,
  canvasHeight: 100,
  headPivot: [0.5, 0.3],
  neckPivot: [0.5, 0.4],
  eyeLCenter: [0.6, 0.3],
  eyeRCenter: [0.4, 0.3],
  mouthCenter: [0.5, 0.4],
  parts,
  ...(deformers ? { deformers } : {}),
});
const neckDef = (partId) => ({
  id: 'neck',
  parts: [partId],
  bounds: { x: 10, y: 10, w: 40, h: 40 },
  keyforms: {
    axes: ['ParamAngleX'],
    keys: [[-30, 0, 30]],
    forms: [null, null, { dx: Array(16).fill(1), dy: Array(16).fill(0) }],
  },
});

test('a head deformer carries a body part only when the part opts in with rideHead', () => {
  assert.throws(
    () => parseRigManifest(rig([part('neck_skin')], [neckDef('neck_skin')]), 't'),
    /set "rideHead": true on the part/
  );
  const ok = parseRigManifest(
    rig([part('neck_skin', { rideHead: true })], [neckDef('neck_skin')]),
    't'
  );
  assert.equal(ok.parts[0].rideHead, true);
  assert.throws(
    () => parseRigManifest(rig([part('neck_skin', { rideHead: 'yes' })]), 't'),
    /rideHead/
  );
});

test('blend: multiply and roleAs: face_base parse, and roleAs makes the part move like the face', () => {
  const m = parseRigManifest(
    rig([part('face_shade_L', { group: 'head', blend: 'multiply', roleAs: 'face_base' })]),
    't'
  );
  assert.equal(m.parts[0].blend, 'multiply');
  assert.equal(m.parts[0].roleAs, 'face_base');
  assert.equal(resolveRole(m.parts[0]).role, Role.FACE_BASE);
  assert.throws(
    () => parseRigManifest(rig([part('x', { blend: 'screen' })]), 't'),
    /expected "multiply"/
  );
  assert.throws(
    () => parseRigManifest(rig([part('x', { roleAs: 'nose' })]), 't'),
    /expected "face_base"/
  );
});

test('语核酱 carries the v12 head: extended interpolation, neck on a head deformer, multiply cheek shading', () => {
  const raw = createSyntheticRigRaw();
  const m = parseRigManifest(raw, 'langcore');
  assert.ok(m.head9Axis.deformers.every((d) => d.keyforms.interpolation === 'extended'));
  const neck = m.head9Axis.deformers.find((d) => d.id === 'p_neck_skin');
  assert.deepEqual(neck.parts, ['neck_skin']);
  for (const id of ['face_shade_L', 'face_shade_R']) {
    const p = m.parts.find((q) => q.id === id);
    assert.equal(p.blend, 'multiply');
    assert.equal(p.roleAs, 'face_base');
  }
});

test('a change of swing alone changes the content hash', () => {
  const hash = (swing) =>
    parseRigManifest(rig([part('twintail_L', { group: 'hair', swing })]), 'x').contentHash;
  assert.notEqual(hash({ amp: 0.2 }), hash({ amp: 0.5 }));
  assert.equal(hash({ amp: 0.2 }), hash({ amp: 0.2 }));
});
