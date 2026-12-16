import { test } from 'vitest';
import assert from 'node:assert/strict';
import {
  STAR_GONE_BELOW,
  STAR_OPAQUE_AT,
  STAR_SMALLEST,
  STAR_WHOLE_ABOVE,
  closedEyeAlpha,
  eyeGaze,
  starAlpha,
  starReveal,
  starScale,
} from '../src/engine/eyeOverlays.ts';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);

test('closed-eye layer follows how far the eye has shut', () => {
  assert.equal(closedEyeAlpha(1, 0), 0);
  assert.equal(closedEyeAlpha(1, 1), 1);
  close(closedEyeAlpha(0.5, 0.5), 0.25);
  assert.equal(closedEyeAlpha(0, 1), 0, 'a layer set to 0% stays hidden');
  assert.equal(closedEyeAlpha(2, 3), 1);
  assert.equal(closedEyeAlpha(NaN, 1), 0);
  assert.equal(closedEyeAlpha(1, NaN), 0);
});

test('the star turns opaque early and is whole from STAR_OPAQUE_AT', () => {
  assert.equal(starReveal(0), 0);
  assert.equal(starReveal(STAR_OPAQUE_AT), 1);
  assert.equal(starReveal(1), 1);
  assert.ok(starReveal(STAR_OPAQUE_AT / 2) > 0.4);
  assert.equal(starReveal(-1), 0);
  assert.equal(starReveal(NaN), 0);
});

test('the star grows from its smallest size to full', () => {
  assert.equal(starScale(0), STAR_SMALLEST);
  assert.equal(starScale(1), 1);
  assert.equal(starScale(5), 1);
  assert.equal(starScale(NaN), STAR_SMALLEST);
  let last = 0;
  for (let s = 0; s <= 1.0001; s += 0.1) {
    assert.ok(starScale(s) >= last);
    last = starScale(s);
  }
});

test('star alpha: reveal times layer opacity while the eye is open', () => {
  close(starAlpha(1, 1, 0, 1), 1);
  close(starAlpha(0.5, 1, 0, 1), 0.5);
  assert.equal(starAlpha(1, 0, 0, 1), 0);
  assert.equal(starAlpha(0, 1, 0, 1), 0, 'a layer set to 0% stays hidden');
});

test('the star fades out as the eye shuts', () => {
  assert.equal(starAlpha(1, 1, 0, STAR_GONE_BELOW), 0);
  close(starAlpha(1, 1, 0, STAR_WHOLE_ABOVE), 1);
  close(starAlpha(1, 1, 0, (STAR_GONE_BELOW + STAR_WHOLE_ABOVE) / 2), 0.5);
  close(starAlpha(1, 1, 0.5, 1), 0.4);
  assert.equal(starAlpha(1, 1, 1, 1), 0);
  assert.equal(starAlpha(1, 1, 5, 1), 0);
  close(starAlpha(1, 1, -1, 1), 1);
  assert.equal(starAlpha(1, 1, 0, NaN), 0);
});

test('each eye gets the shared gaze plus or minus the difference', () => {
  close(eyeGaze(0.2, 0.1, true), 0.3);
  close(eyeGaze(0.2, 0.1, false), 0.1);
  assert.equal(eyeGaze(0.9, 0.5, true), 1);
  assert.equal(eyeGaze(-0.9, 0.5, false), -1);
  assert.equal(eyeGaze(NaN, NaN, true), 0);
  assert.ok(Object.is(eyeGaze(-0, 0, true), 0), 'no negative zero');
  assert.ok(Object.is(eyeGaze(0, 0, false), 0));
});
