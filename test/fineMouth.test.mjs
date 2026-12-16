import { test } from 'vitest';
import assert from 'node:assert/strict';
import {
  MouthDetail,
  NOSE_WRINKLE_LIFT,
  noseWrinkleLiftY,
  wrinkleNoseInto,
} from '../src/engine/fineMouth.ts';
import { fineMouthFromTracking, tongueFromTracking } from '../src/engine/trackingMouth.ts';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);
// set(open, funnel, pucker, press, shrug, upperUp, lowerDown)
const detail = (...values) => new MouthDetail().set(...values);

test('with the fine parameters at 0 the mouth is the plain mouth', () => {
  const d = detail(0.5, 0.2, 0.1, 0, 0, 0, 0);
  assert.equal(d.cavityAlpha, 1);
  close(d.teethAlpha, 1 - 0.1 * 0.65 - 0.2 * 0.35);
  close(d.heightScale, 0.24 + 0.5 * 0.92 + 0.2 * 0.24 - 0.1 * 0.16);
  assert.equal(d.shifts, false);
  assert.equal(d.cavityShiftY(0.5, 0.5), 0);
});

test('pressed lips dim the cavity and teeth and flatten the mouth', () => {
  const plain = detail(0.5, 0, 0, 0, 0, 0, 0);
  const pressed = detail(0.5, 0, 0, 1, 0, 0, 0);
  assert.ok(pressed.cavityAlpha < 1 && pressed.cavityAlpha > 0.5);
  assert.ok(pressed.teethAlpha < plain.teethAlpha);
  assert.ok(pressed.heightScale < plain.heightScale);
});

test('a lifted upper lip shows more teeth; parting lips make the mouth taller', () => {
  const puckered = detail(0.5, 0, 1, 0, 0, 0, 0);
  const lifted = detail(0.5, 0, 1, 0, 0, 1, 0);
  assert.ok(lifted.teethAlpha > puckered.teethAlpha);
  assert.ok(lifted.heightScale > puckered.heightScale);
  assert.ok(detail(0.5, 0, 0, 0, 0, 0, 1).heightScale > detail(0.5, 0, 0, 0, 0, 0, 0).heightScale);
});

test('the mouth height stays positive and the teeth never vanish, whatever the values', () => {
  for (const open of [0, 0.5, 1]) {
    for (const funnel of [0, 1]) {
      for (const pucker of [0, 1]) {
        for (const press of [0, 1]) {
          for (const lip of [0, 1]) {
            const d = detail(open, funnel, pucker, press, 0, lip, lip);
            assert.ok(d.heightScale > 0, `height ${d.heightScale}`);
            assert.ok(d.teethAlpha >= 0.08 && d.teethAlpha <= 1, `teeth ${d.teethAlpha}`);
          }
        }
      }
    }
  }
  const bad = detail(NaN, Infinity, -1, 9, NaN, NaN, NaN);
  assert.ok(Number.isFinite(bad.heightScale) && Number.isFinite(bad.teethAlpha));
});

test('cavity shift: upper lip lifts the top, lower lip drops the bottom, most at the centre', () => {
  const up = detail(0.5, 0, 0, 0, 0, 1, 0);
  assert.ok(up.shifts);
  assert.ok(up.cavityShiftY(0.5, 0) < -3);
  assert.equal(up.cavityShiftY(0.5, 1), 0);
  assert.ok(Math.abs(up.cavityShiftY(0, 0)) < Math.abs(up.cavityShiftY(0.5, 0)));
  const down = detail(0.5, 0, 0, 0, 0, 0, 1);
  assert.ok(down.cavityShiftY(0.5, 1) > 3);
  assert.equal(down.cavityShiftY(0.5, 0), 0);
  assert.equal(up.cavityShiftY(NaN, 0), 0);
});

test('cavity shift never decreases down the mouth, so rows cannot cross', () => {
  const d = detail(0.5, 0, 0, 0, 1, 1, 1);
  for (const u of [0, 0.25, 0.5, 1]) {
    let last = -Infinity;
    for (let v = 0; v <= 1.0001; v += 0.1) {
      const dy = d.cavityShiftY(u, v);
      assert.ok(dy >= last - 1e-12);
      last = dy;
    }
  }
});

test('a shrug lifts the whole mouth', () => {
  const d = detail(0.5, 0, 0, 0, 1, 0, 0);
  for (const [u, v] of [
    [0, 0],
    [0.5, 0.5],
    [1, 1],
  ])
    assert.ok(d.cavityShiftY(u, v) < 0);
});

test('nose wrinkle: wider, shorter, lifted; nothing at 0', () => {
  const out = new Float32Array(2);
  wrinkleNoseInto(12, 34, 10, 30, 0, out);
  assert.deepEqual([...out], [12, 34]);
  wrinkleNoseInto(12, 34, 10, 30, 1, out);
  assert.ok(out[0] > 12);
  assert.ok(out[1] < 34 - NOSE_WRINKLE_LIFT);
  assert.equal(noseWrinkleLiftY(0), 0);
  assert.equal(noseWrinkleLiftY(1), -NOSE_WRINKLE_LIFT);
  close(noseWrinkleLiftY(0.5), -NOSE_WRINKLE_LIFT / 2);
  assert.equal(noseWrinkleLiftY(NaN), 0);
});

test('tracking: a resting face gives exactly 0 on every channel, for both sources', () => {
  const rest = {
    mouthPressLeft: 0.03,
    mouthShrugLower: 0.04,
    mouthUpperUpLeft: 0.03,
    noseSneerLeft: 0.04,
    jawOpen: 0.1,
  };
  for (const source of ['iphone', 'webcam']) {
    const r = fineMouthFromTracking(rest, source, 1, 1);
    assert.deepEqual(r, {
      mouthPress: 0,
      mouthShrug: 0,
      mouthUpperUp: 0,
      mouthLowerDown: 0,
      noseSneer: 0,
      mouthSkewX: 0,
    });
  }
  assert.deepEqual(Object.values(fineMouthFromTracking({}, 'iphone', 1, 1)), [0, 0, 0, 0, 0, 0]);
});

test('tracking: full input reaches 1 and sensitivity scales it', () => {
  const full = {
    mouthPressLeft: 1,
    mouthPressRight: 1,
    mouthShrugLower: 1,
    mouthUpperUpLeft: 1,
    mouthUpperUpRight: 1,
    mouthLowerDownLeft: 1,
    mouthLowerDownRight: 1,
    noseSneerLeft: 1,
    noseSneerRight: 1,
  };
  const r = fineMouthFromTracking(full, 'iphone', 1, 1);
  assert.deepEqual(
    [r.mouthPress, r.mouthShrug, r.mouthUpperUp, r.mouthLowerDown, r.noseSneer],
    [1, 1, 1, 1, 1]
  );
  assert.equal(r.mouthSkewX, 0, 'both sides equal: no skew');
  const half = { mouthUpperUpLeft: 0.4, mouthUpperUpRight: 0.4 };
  assert.ok(
    fineMouthFromTracking(half, 'iphone', 0.5, 1).mouthUpperUp <
      fineMouthFromTracking(half, 'iphone', 1, 1).mouthUpperUp
  );
  assert.equal(fineMouthFromTracking(half, 'iphone', 0, 1).mouthUpperUp, 0);
});

test('tracking: a webcam is harder to trigger and ignores press while the jaw is open', () => {
  const shapes = { mouthPressLeft: 0.3, mouthPressRight: 0.3 };
  assert.ok(
    fineMouthFromTracking(shapes, 'webcam', 1, 1).mouthPress <
      fineMouthFromTracking(shapes, 'iphone', 1, 1).mouthPress
  );
  const open = { ...shapes, jawOpen: 1 };
  assert.equal(fineMouthFromTracking(open, 'webcam', 1, 1).mouthPress, 0);
  assert.ok(fineMouthFromTracking(open, 'iphone', 1, 1).mouthPress > 0);
});

test('tracking: a one-sided lift skews the mouth, opposite ways for the two sources and when unmirrored', () => {
  const oneSide = { mouthUpperUpLeft: 1, noseSneerLeft: 1 };
  const phone = fineMouthFromTracking(oneSide, 'iphone', 1, 1).mouthSkewX;
  const cam = fineMouthFromTracking(oneSide, 'webcam', 1, 1).mouthSkewX;
  assert.ok(phone > 0 && phone <= 0.28);
  assert.ok(cam < 0);
  assert.equal(fineMouthFromTracking(oneSide, 'iphone', 1, -1).mouthSkewX, -phone);
});

test('tracking: the tongue has a dead zone and reaches 1', () => {
  assert.equal(tongueFromTracking(0.08, 1), 0);
  assert.equal(tongueFromTracking(NaN, 1), 0);
  assert.ok(tongueFromTracking(0.2, 1) > 0);
  assert.equal(tongueFromTracking(1, 1), 1);
  assert.equal(tongueFromTracking(1, 0), 0);
  assert.ok(Object.is(tongueFromTracking(1, 0), 0));
});
