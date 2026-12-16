import { test } from 'vitest';
import assert from 'node:assert/strict';
import {
  TONGUE_LAYER_ROOT,
  TONGUE_OPENS_MOUTH,
  TONGUE_STARTS,
  TongueFrame,
  mouthCavityDrawn,
} from '../src/engine/tongue.ts';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);
const box = { x: 100, y: 200, w: 40, h: 30 };
const layer = (own, live = own) => ({ own, live });
const own = (l) => l.own;
const live = (l) => l.live;
const frame = (t) => new TongueFrame().set(t);

test('at rest nothing changes: no floor, full pout, no slide', () => {
  for (const t of [0, -1, NaN, 0.001]) {
    const f = frame(t);
    assert.equal(f.slide, 0);
    assert.equal(f.mouthOpenFloor, 0);
    assert.equal(f.poutKeep, 1);
  }
});

test('the mouth opens and the pout goes before the tongue shows', () => {
  const start = frame(TONGUE_STARTS);
  assert.equal(start.slide, 0);
  assert.ok(start.mouthOpenFloor > 0.05);
  assert.ok(start.poutKeep < 1);
  const full = frame(1);
  assert.equal(full.slide, 1);
  close(full.mouthOpenFloor, TONGUE_OPENS_MOUTH);
  assert.equal(full.poutKeep, 0);
});

test('the slide eases out: fast at first, never past 1, never backwards', () => {
  let last = 0;
  for (let t = 0; t <= 1.0001; t += 0.02) {
    const s = frame(t).slide;
    assert.ok(s >= last && s <= 1);
    last = s;
  }
  assert.ok(frame(0.5).slide > 0.6);
  assert.equal(frame(7).slide, 1);
});

test('plan: a shown tongue-out layer is used, and then there is no over-lip pass', () => {
  const f = frame(0.8).plan([layer(1)], [layer(1)], [layer(1)], own, live);
  assert.ok(f.hasOutLayer);
  assert.equal(f.overLipPass, false);
  assert.equal(f.overLipAfter, -1);
});

test('plan: without one, the stretched tongue is redrawn after the last cavity layer drawn', () => {
  const cavity = [layer(1), layer(1), layer(1, 0)];
  const f = frame(0.8).plan(cavity, [layer(1)], [layer(0)], own, live);
  assert.equal(f.hasOutLayer, false);
  assert.ok(f.overLipPass);
  assert.equal(f.overLipAfter, 1);
});

test('plan: no over-lip pass with the tongue in, no inner tongue, or no cavity drawn', () => {
  assert.equal(frame(TONGUE_STARTS).plan([layer(1)], [layer(1)], [], own, live).overLipPass, false);
  assert.equal(frame(0.8).plan([layer(1)], [layer(0)], [], own, live).overLipPass, false);
  assert.equal(frame(0.8).plan([layer(1, 0)], [layer(1)], [], own, live).overLipPass, false);
  assert.equal(frame(0.8).plan([], [layer(1)], [], own, live).overLipPass, false);
});

test('plan overwrites the previous frame', () => {
  const f = frame(0.8).plan([layer(1)], [layer(1)], [], own, live);
  assert.ok(f.overLipPass);
  f.set(0).plan([layer(1)], [layer(1)], [], own, live);
  assert.equal(f.overLipPass, false);
  assert.equal(f.overLipAfter, -1);
});

test('tongue-out layer: hidden until the tongue starts and over a shut mouth, opaque soon after', () => {
  assert.equal(frame(TONGUE_STARTS).outLayerAlpha(1, 1), 0);
  assert.equal(frame(0.5).outLayerAlpha(1, 0), 0);
  assert.equal(frame(0.5).outLayerAlpha(0, 1), 0);
  close(frame(0.2).outLayerAlpha(1, 1), 1);
  close(frame(0.2).outLayerAlpha(0.5, 0.5), 0.25);
});

test('inner tongue: unchanged with the tongue in', () => {
  const f = frame(0).plan([], [], [], own, live);
  close(f.innerAlpha(0.8, 0.5, 0.25), 0.8 * 0.5 * 0.75);
  close(f.innerAlpha(0.8, 0.5, 0.25, false, true), 0.8 * 0.5 * 0.75);
});

test('inner tongue: hands over to the tongue-out layer as it slides out', () => {
  const f = frame(1).plan([], [layer(1)], [layer(1)], own, live);
  assert.equal(f.innerAlpha(1, 1, 0), 0);
  const early = frame(0.1).plan([], [layer(1)], [layer(1)], own, live);
  close(early.innerAlpha(1, 1, 0), 1);
});

test('inner tongue, stretched: stays when clipped, gives way to the over-lip pass when not', () => {
  const f = frame(0.6).plan([layer(1)], [layer(1)], [], own, live);
  // Clipped to the cavity it stays, and a full pout no longer hides it.
  close(f.innerAlpha(1, 1, 1, true, true), 1);
  assert.equal(f.innerAlpha(1, 1, 0, false, true), 0);
  close(f.innerAlpha(1, 1, 0, false, false), 1);
  close(f.overLipAlpha(1, 1), 1);
  assert.equal(f.overLipAlpha(1, 0), 0);
  assert.equal(frame(TONGUE_STARTS).overLipAlpha(1, 1), 0);
});

test('tongue-out layer cut: everything hidden at rest, only the root line hidden when out', () => {
  const cut = [0, 0];
  frame(0).outLayerCutInto(box.h, cut);
  assert.ok(cut[0] > 0.9, `at rest ${cut[0]}`);
  assert.ok(cut[1] > 0);
  frame(1).outLayerCutInto(box.h, cut);
  assert.ok(Math.abs(cut[0] - TONGUE_LAYER_ROOT) < 0.02, `out ${cut[0]}`);
  frame(1).outLayerCutInto(NaN, cut);
  assert.ok(Number.isFinite(cut[0]) && Number.isFinite(cut[1]));
});

test('tongue-out layer: tucked up at rest, hangs from its root line when out', () => {
  const out = [0, 0];
  const tip = box.y + box.h;
  frame(0).deformOutLayerInto(120, tip, 0.5, 1, box, 1, 0, 0, out);
  assert.ok(out[1] < box.y + box.h * 0.5, 'tip is up inside the mouth');
  frame(1).deformOutLayerInto(120, tip, 0.5, 1, box, 1, 0, 0, out);
  assert.ok(out[1] > tip, 'tip hangs below the artwork box');
  const rootY = box.y + box.h * TONGUE_LAYER_ROOT;
  frame(1).deformOutLayerInto(120, rootY, 0.5, TONGUE_LAYER_ROOT, box, 1, 0, 0, out);
  close(out[1], rootY + 3 * TONGUE_LAYER_ROOT, 1e-6);
});

test('inner tongue vertex: the tip droops and narrows, the root barely moves', () => {
  const rest = [0, 0];
  const out = [0, 0];
  const args = (v) => [130, box.y + box.h * v, 0.75, v, box, 1, 0, 0.5, 0, 0];
  frame(0).deformInnerInto(...args(1), rest);
  frame(1).deformInnerInto(...args(1), out);
  assert.ok(out[1] > rest[1] + 15, 'tip drops');
  assert.ok(Math.abs(out[0] - 120) < Math.abs(rest[0] - 120), 'tip narrows');
  frame(0).deformInnerInto(...args(0), rest);
  frame(1).deformInnerInto(...args(0), out);
  assert.ok(out[1] - rest[1] < 5, 'root drops a little');
});

test('stretchInto leaves the point alone with the tongue in and matches the inner tongue stretch otherwise', () => {
  const out = [0, 0];
  frame(0).stretchInto(123, 215, 0.5, box, 2, 0.3, out);
  assert.deepEqual(out, [123, 215]);
  frame(1).stretchInto(123, 215, 1, box, 0, 0, out);
  assert.ok(out[1] > 215 + 15);
  assert.ok(Math.abs(out[0] - 120) < 3);
});

test('mouthCavityDrawn: needs an open mouth, no full pout, and a shown layer', () => {
  assert.ok(mouthCavityDrawn([layer(1)], own, 1, 0));
  assert.equal(mouthCavityDrawn([layer(1)], own, 0, 0), false);
  assert.equal(mouthCavityDrawn([layer(1)], own, 1, 1), false);
  assert.equal(mouthCavityDrawn([layer(0)], own, 1, 0), false);
  assert.equal(mouthCavityDrawn([], own, 1, 0), false);
  assert.equal(mouthCavityDrawn([layer(NaN)], own, 1, 0), false);
});
