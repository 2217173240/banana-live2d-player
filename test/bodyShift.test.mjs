import { test } from 'vitest';
import assert from 'node:assert/strict';
import { BodyShift } from '../src/engine/bodyShift.ts';

// A 1000 x 1500 canvas: waist at y 1200, neck at 500, upper body 700 tall.
const shift = (x, y, z) => new BodyShift().set(x, y, z, 1000, 1500, 500, 1200, 500, 700);
const at = (s, x, y, weight) => {
  const out = [0, 0];
  const scale = s.project(x, y, out, weight);
  return { x: out[0], y: out[1], scale };
};

test('at rest, and at weight 0, points come back unchanged', () => {
  const rest = shift(0, 0, 0);
  assert.equal(rest.active, false);
  assert.deepEqual(at(rest, 123, 456), { x: 123, y: 456, scale: 1 });
  assert.deepEqual(at(shift(1, 1, 1), 123, 456, 0), { x: 123, y: 456, scale: 1 });
  assert.deepEqual(at(shift(1, 1, 1), 123, 456, NaN), { x: 123, y: 456, scale: 1 });
  assert.equal(
    shift(NaN, Infinity, -Infinity).active,
    false,
    'a value that is not a number counts as rest'
  );
  assert.equal(shift(5, 0, 0).active, true);
  assert.equal(
    at(shift(5, 0, 0), 500, 300).x,
    at(shift(1, 0, 0), 500, 300).x,
    'values past the limit clamp to it'
  );
});

test('sideways: the head travels further than the waist, both the same way', () => {
  const s = shift(1, 0, 0);
  const head = at(s, 500, 300).x - 500;
  const waist = at(s, 500, 1200).x - 500;
  assert.ok(waist > 0 && head > waist * 2);
  assert.ok(at(shift(-1, 0, 0), 500, 300).x < 500);
});

test('up and down: rising moves less than sinking', () => {
  const rise = 300 - at(shift(0, 1, 0), 500, 300).y;
  const sink = at(shift(0, -1, 0), 500, 300).y - 300;
  assert.ok(rise > 0 && sink > rise);
});

test('leaning in enlarges, more at the head than at the waist; leaning back shrinks', () => {
  const near = shift(0, 0, 1);
  const head = at(near, 600, 300);
  const waist = at(near, 600, 1200);
  assert.ok(head.scale > waist.scale && waist.scale > 1);
  assert.ok(head.x - 500 > 100);
  assert.ok(at(shift(0, 0, -1), 600, 300).scale < 1);
});

test('the field depends on position only, so parts that touch stay touching', () => {
  const s = shift(0.7, -0.4, 0.9);
  const a = at(s, 480, 520);
  const b = at(s, 480, 520);
  assert.deepEqual(a, b);
  const near = at(s, 480.001, 520.001);
  assert.ok(Math.abs(near.x - a.x) < 0.01 && Math.abs(near.y - a.y) < 0.01);
});

test('rows never cross: a lower point stays lower at every extreme', () => {
  for (const x of [-1, 0, 1]) {
    for (const y of [-1, 0, 1]) {
      for (const z of [-1, 0, 1]) {
        const s = shift(x, y, z);
        let last = -Infinity;
        for (let py = 0; py <= 1500; py += 25) {
          const p = at(s, 500, py);
          assert.ok(p.y > last, `(${x},${y},${z}) at y ${py}`);
          last = p.y;
        }
      }
    }
  }
});

test('a short character does not fold over either', () => {
  const s = new BodyShift().set(0, -1, 1, 1000, 1500, 500, 800, 760, 40);
  let last = -Infinity;
  for (let py = 600; py <= 900; py += 5) {
    const out = [0, 0];
    s.project(500, py, out);
    assert.ok(out[1] > last);
    last = out[1];
  }
});

test('weight scales the shift', () => {
  const s = shift(1, 0, 0);
  const full = at(s, 500, 300).x - 500;
  const half = at(s, 500, 300, 0.5).x - 500;
  assert.ok(Math.abs(half - full / 2) < 1e-9);
  assert.equal(at(s, 500, 300, 5).x, at(s, 500, 300, 1).x);
});

test('missing pivots fall back to the canvas', () => {
  const s = new BodyShift().set(1, 0, 0, 1000, 1500, NaN, NaN, NaN, NaN);
  const out = [0, 0];
  s.project(500, 300, out);
  assert.ok(Number.isFinite(out[0]) && Number.isFinite(out[1]));
});
