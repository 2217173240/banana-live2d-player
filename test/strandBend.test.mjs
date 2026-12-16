import { test } from 'vitest';
import assert from 'node:assert/strict';
import { buildStrands } from '../src/engine/strandBend.ts';

const spec = (o = {}) => ({
  path: [
    [0, 0],
    [0, 100],
    [0, 200],
    [0, 300],
  ],
  outer: 0,
  amp: 0.2,
  ...o,
});
const move = (s, x, y) => {
  const o = [0, 0];
  s.map(x, y, s.locate(x, y), o);
  return Math.hypot(o[0] - x, o[1] - y);
};
const run = (m, inner, outer = inner, root = 0) => {
  const o = [0, 0];
  for (const s of m.values()) s.update(inner, outer, root, o);
};

test('at rest nothing moves', () => {
  const m = buildStrands(new Map([['a', spec()]]));
  run(m, [0, 0]);
  for (const [x, y] of [
    [0, 0],
    [6, 150],
    [-8, 300],
  ])
    assert.ok(move(m.get('a'), x, y) < 1e-9);
});

test('root stays, the swing grows through the middle to the tip', () => {
  const m = buildStrands(new Map([['a', spec()]]));
  run(m, [1, 1]);
  const d = [0, 75, 150, 225, 300].map((y) => move(m.get('a'), 0, y));
  assert.ok(d[0] < 1e-9);
  for (let i = 1; i < d.length; i++) assert.ok(d[i] > d[i - 1], d.join(' '));
  assert.ok(d[4] > 2 * d[2]);
});

test('a push to the right carries the tip right', () => {
  const m = buildStrands(new Map([['a', spec()]]));
  run(m, [1, 1]);
  const o = [0, 0];
  m.get('a').map(0, 300, 40, o);
  assert.ok(o[0] > 0);
});

test('an outer strand listens to the outer pendulums', () => {
  const m = buildStrands(
    new Map([
      ['in', spec()],
      ['out', spec({ outer: 1 })],
    ])
  );
  run(m, [0.2, 0.2], [1, 1]);
  assert.ok(move(m.get('out'), 0, 300) > 4 * move(m.get('in'), 0, 300));
});

test('a child rides on its parent: the join does not open', () => {
  const m = buildStrands(
    new Map([
      [
        'kid',
        spec({
          path: [
            [0, 200],
            [60, 260],
            [120, 260],
          ],
          parent: 'a',
        }),
      ],
      ['a', spec()],
    ])
  );
  assert.deepEqual([...m.keys()], ['a', 'kid']);
  run(m, [1, -0.5]);
  const p = [0, 0],
    k = [0, 0];
  m.get('a').map(0, 200, m.get('a').locate(0, 200), p);
  m.get('kid').map(0, 200, 0, k);
  assert.ok(Math.hypot(p[0] - k[0], p[1] - k[1]) < 1e-9);
});

test('unknown parents and loops are refused', () => {
  assert.throws(() => buildStrands(new Map([['a', spec({ parent: 'b' })]])), /not a strand/);
  assert.throws(
    () =>
      buildStrands(
        new Map([
          ['a', spec({ parent: 'b' })],
          ['b', spec({ parent: 'a' })],
        ])
      ),
    /itself/
  );
});
