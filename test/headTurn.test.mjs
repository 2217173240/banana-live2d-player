import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createSyntheticRigRaw } from './helpers/syntheticRig.ts';
import {
  HEAD_9_AXIS_POSE_KEYS,
  headTurnOn,
  interpolateHead9AxisGridNInto,
} from '../src/engine/head9Axis.ts';
import { parseRigManifest } from '../src/characters/parseRig.ts';
import {
  fineMouthFromTracking,
  mouthOpenWithTongue,
  tongueFromTracking,
} from '../src/engine/trackingMouth.ts';

test('the nine pose names of an old rig, centre first', () => {
  assert.deepEqual(
    [...HEAD_9_AXIS_POSE_KEYS],
    ['center', 'left', 'right', 'up', 'down', 'upLeft', 'upRight', 'downLeft', 'downRight']
  );
});

test('the head deformers run when the rig has them and the switch is not off', () => {
  assert.equal(headTurnOn(undefined, { head9Axis: true }), true);
  assert.equal(headTurnOn(true, { head9Axis: true }), true);
  assert.equal(headTurnOn(false, { head9Axis: true }), false);
  assert.equal(headTurnOn(true, { head9Axis: false }), false);
  assert.equal(headTurnOn(true, null), false);
  assert.equal(headTurnOn(undefined, undefined), false);
});

const blend = (poses, turn, tilt) => {
  const dx = new Float32Array(1),
    dy = new Float32Array(1);
  const moved = interpolateHead9AxisGridNInto(poses, turn, tilt, dx, dy, new Float32Array(1));
  return [moved, dx[0], dy[0]];
};
const pose = (x, y) => ({ dx: [x], dy: [y] });

test('old poses: straight lines from the centre to each side', () => {
  const poses = { right: pose(10, 0), left: pose(-6, 0), up: pose(0, -8) };
  assert.deepEqual(blend(poses, 0, 0), [false, 0, 0]);
  assert.deepEqual(blend(poses, 1, 0), [true, 10, 0]);
  assert.deepEqual(blend(poses, 0.5, 0), [true, 5, 0]);
  assert.deepEqual(blend(poses, -0.5, 0), [true, -3, 0]);
  assert.deepEqual(blend(poses, 0, 1), [true, 0, -8]);
  assert.deepEqual(blend(poses, 0, -1), [false, 0, 0]);
});

test('old poses: without a diagonal the side and the tilt add; with one, the corner is that pose', () => {
  const poses = { right: pose(10, 0), up: pose(0, -8) };
  assert.deepEqual(blend(poses, 1, 1), [true, 10, -8]);
  assert.deepEqual(blend({ ...poses, upRight: pose(4, -2) }, 1, 1), [true, 4, -2]);
  assert.deepEqual(blend({ ...poses, upRight: pose(4, -2) }, 0.5, 0.5), [true, 3.5, -2.5]);
});

test('old poses: angles past the last pose stop there; an angle that is not a number is the centre', () => {
  const poses = { center: pose(1, 1), right: pose(10, 0) };
  assert.deepEqual(blend(poses, 3, 0), blend(poses, 1, 0));
  assert.deepEqual(blend(poses, NaN, Infinity), [true, 1, 1]);
  assert.deepEqual(blend({}, 0.3, 0.3), [false, 0, 0]);
});

const rig = () => createSyntheticRigRaw();

test('语核酱: the deformers at the top level and head9Axis.parallaxScale end up in one config', () => {
  const m = parseRigManifest(rig());
  assert.equal(m.capabilities.head9Axis, true);
  assert.equal(m.head9Axis.parallaxScale, 0);
  assert.ok(m.head9Axis.deformers.length > 10);
  assert.deepEqual(Object.keys(m.head9Axis).sort(), ['deformers', 'parallaxScale', 'version']);
});

test('head9Axis: a bad scale, a bad version and an unknown key are refused; old pose grids are passed over', () => {
  const withBlock = (block) => {
    const r = rig();
    r.head9Axis = block;
    return () => parseRigManifest(r);
  };
  assert.throws(withBlock({ parallaxScale: 2 }), /parallaxScale/);
  assert.throws(withBlock({ version: 2 }), /version/);
  assert.throws(withBlock({ wobble: 1 }), /wobble/);
  assert.throws(withBlock(7), /head9Axis/);
  const passed = withBlock({ parallaxScale: 0.5, groups: { hair: {} }, parts: {} })();
  assert.equal(passed.head9Axis.parallaxScale, 0.5);
});

test('a rig with no deformers and no block has no head-turn config', () => {
  const r = rig();
  delete r.deformers;
  delete r.head9Axis;
  delete r.blends;
  delete r.glue;
  for (const p of r.parts) delete p.angleOpacity;
  const m = parseRigManifest(r);
  assert.equal(m.head9Axis, null);
  assert.equal(m.capabilities.head9Axis, false);
});

test("the rig hash follows the deformers, the parallax scale and a part's angle fade", () => {
  const hash = (edit) => {
    const r = rig();
    edit(r);
    return parseRigManifest(r).contentHash;
  };
  const base = hash(() => {});
  assert.equal(
    hash(() => {}),
    base
  );
  assert.notEqual(
    hash((r) => {
      r.head9Axis.parallaxScale = 0.5;
    }),
    base
  );
  assert.notEqual(
    hash((r) => {
      r.deformers[0].bounds.w += 1;
    }),
    base
  );
  assert.notEqual(
    hash((r) => {
      r.parts.find((p) => p.angleOpacity).angleOpacity.x.maxOpacity = 0.5;
    }),
    base
  );
});

test('tracking: a resting face sends exactly nothing', () => {
  const rest = fineMouthFromTracking({}, 'iphone', 1, 1);
  assert.deepEqual(Object.values(rest), [0, 0, 0, 0, 0, 0]);
  assert.equal(tongueFromTracking(0.05, 1), 0);
  assert.equal(tongueFromTracking(NaN, 1), 0);
  assert.equal(mouthOpenWithTongue(0.4, 0), 0.4);
});

test('tracking: pressed lips, a raised lip and a tongue come through, scaled by sensitivity', () => {
  const pressed = fineMouthFromTracking(
    { mouthPressLeft: 0.8, mouthPressRight: 0.8 },
    'iphone',
    1,
    1
  );
  assert.ok(pressed.mouthPress > 0.5 && pressed.mouthUpperUp === 0, JSON.stringify(pressed));
  const more = fineMouthFromTracking({ mouthPressLeft: 0.4, mouthPressRight: 0.4 }, 'iphone', 2, 1);
  const less = fineMouthFromTracking(
    { mouthPressLeft: 0.4, mouthPressRight: 0.4 },
    'iphone',
    0.5,
    1
  );
  assert.ok(more.mouthPress > less.mouthPress);
  assert.equal(tongueFromTracking(1, 1), 1);
  assert.ok(tongueFromTracking(0.5, 1) > 0.4 && tongueFromTracking(0.5, 1) < 0.7);
});

test('tracking: a lopsided lip pulls the mouth to one side, and mirroring flips it', () => {
  const shapes = { mouthUpperUpLeft: 0.9, noseSneerLeft: 0.6 };
  const a = fineMouthFromTracking(shapes, 'iphone', 1, 1).mouthSkewX;
  const b = fineMouthFromTracking(shapes, 'iphone', 1, -1).mouthSkewX;
  assert.ok(a !== 0 && a === -b && Math.abs(a) <= 0.28, `${a} ${b}`);
});

test('tracking: a tongue on its way out parts closed lips, and never narrows an open mouth', () => {
  assert.ok(mouthOpenWithTongue(0, 0.5) > 0.2);
  assert.equal(mouthOpenWithTongue(0.9, 0.5), 0.9);
  assert.equal(mouthOpenWithTongue(NaN, 0), 0);
});
