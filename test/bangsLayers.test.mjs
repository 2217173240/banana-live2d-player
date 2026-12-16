import { test } from 'vitest';
import assert from 'node:assert/strict';
import {
  DRAW_FLOOR,
  EFFECT_FLOOR,
  FringeFrame,
  drivesFringeEffects,
  fringeShadowAlpha,
  isDrawn,
} from '../src/engine/bangsLayers.ts';

const layer = (opacity, main = false) => ({ opacity, main });
const scan = (layers) =>
  new FringeFrame().scan(
    layers,
    (l) => l.opacity,
    (l) => l.main
  );

test('thresholds: drawn above the draw floor, effects above the effect floor', () => {
  assert.equal(isDrawn(DRAW_FLOOR), false);
  assert.ok(isDrawn(DRAW_FLOOR + 1e-6));
  assert.equal(drivesFringeEffects(EFFECT_FLOOR), false);
  assert.ok(drivesFringeEffects(EFFECT_FLOOR + 1e-6));
  for (const bad of [NaN, Infinity, -Infinity, -1]) {
    assert.equal(isDrawn(bad), false, String(bad));
    assert.equal(drivesFringeEffects(bad), false, String(bad));
  }
});

test('no fringe, or only faint fringe: no effects and no over-fringe pass', () => {
  for (const layers of [[], [layer(0)], [layer(0.01), layer(0.015, true)]]) {
    const f = scan(layers);
    assert.equal(f.active, false);
    assert.equal(f.mainCastsAlone, false);
    assert.equal(f.overPassAfter, -1);
  }
});

test('a single fringe layer casts alone and the over-fringe pass follows it', () => {
  const f = scan([layer(1, true)]);
  assert.ok(f.active);
  assert.ok(f.mainCastsAlone);
  assert.equal(f.overPassAfter, 0);
});

test('strands without the main layer: every strand casts', () => {
  const f = scan([layer(1), layer(0.5)]);
  assert.ok(f.active);
  assert.equal(f.mainCastsAlone, false);
  assert.equal(f.overPassAfter, 1);
});

test('hiding the top strand moves the over-fringe pass to the last strand still drawn', () => {
  const f = scan([layer(1, true), layer(0.8), layer(0)]);
  assert.equal(f.overPassAfter, 1);
  assert.ok(f.mainCastsAlone);
});

test('a strand drawn but too faint for effects still places the over-fringe pass', () => {
  const f = scan([layer(1), layer(0.01)]);
  assert.ok(f.active);
  assert.equal(f.overPassAfter, 1);
});

test('a faint main layer does not take over the shadow', () => {
  const f = scan([layer(0.01, true), layer(1)]);
  assert.ok(f.active);
  assert.equal(f.mainCastsAlone, false);
});

test('scan overwrites the previous frame', () => {
  const f = new FringeFrame();
  f.scan(
    [layer(1, true)],
    (l) => l.opacity,
    (l) => l.main
  );
  f.scan(
    [layer(0, true)],
    (l) => l.opacity,
    (l) => l.main
  );
  assert.deepEqual({ ...f }, { active: false, mainCastsAlone: false, overPassAfter: -1 });
});

test('shadow alpha scales with the caster and stays in [0, 1]', () => {
  assert.equal(fringeShadowAlpha(0.4, 0.5), 0.2);
  assert.equal(fringeShadowAlpha(0.4, 0), 0);
  assert.equal(fringeShadowAlpha(2, 1), 1);
  assert.equal(fringeShadowAlpha(-1, 1), 0);
  assert.equal(fringeShadowAlpha(NaN, 1), 0);
  assert.equal(fringeShadowAlpha(0.4, Infinity), 0);
});
