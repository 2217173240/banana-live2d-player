import { test } from 'vitest';
import assert from 'node:assert/strict';
import { angleFade, readAngleFade } from '../src/engine/angleFade.ts';

const farCheek = { x: { minOpacity: 0, maxOpacity: 1, fadeInStart: 5, fadeInEnd: 15 } };

test('a part with a fade-in is hidden before it, whole after it, and halfway in the middle', () => {
  assert.equal(angleFade(farCheek, 0, 0), 0);
  assert.equal(angleFade(farCheek, 5, 0), 0);
  assert.equal(angleFade(farCheek, 10, 0), 0.5);
  assert.equal(angleFade(farCheek, 15, 0), 1);
  assert.equal(angleFade(farCheek, 30, 0), 1);
  assert.equal(angleFade(farCheek, -30, 0), 0);
});

test('the fade is eased: slower at both ends than in the middle', () => {
  const quarter = angleFade(farCheek, 7.5, 0);
  assert.ok(quarter > 0 && quarter < 0.25, String(quarter));
  assert.ok(Math.abs(quarter + angleFade(farCheek, 12.5, 0) - 1) < 1e-12);
});

test('a fade-out hides the part again, and a band needs both', () => {
  const band = {
    x: {
      minOpacity: 0,
      maxOpacity: 1,
      fadeInStart: -20,
      fadeInEnd: -10,
      fadeOutStart: 10,
      fadeOutEnd: 20,
    },
  };
  assert.deepEqual(
    [-30, -15, 0, 15, 30].map((a) => angleFade(band, a, 0)),
    [0, 0.5, 1, 0.5, 0]
  );
});

test('minOpacity and maxOpacity bound the result', () => {
  const dim = { y: { minOpacity: 0.2, maxOpacity: 0.8, fadeOutStart: 0, fadeOutEnd: 10 } };
  assert.equal(angleFade(dim, 0, -5), 0.8);
  assert.ok(Math.abs(angleFade(dim, 0, 5) - 0.5) < 1e-12);
  assert.ok(Math.abs(angleFade(dim, 0, 25) - 0.2) < 1e-12);
});

test('turn and nod multiply; an axis with no fade leaves the part alone', () => {
  const both = {
    x: farCheek.x,
    y: { minOpacity: 0, maxOpacity: 1, fadeInStart: 0, fadeInEnd: 20 },
  };
  assert.equal(angleFade(both, 10, 10), 0.25);
  assert.equal(angleFade({ x: { minOpacity: 0, maxOpacity: 0.6 } }, 30, 30), 0.6);
  assert.equal(angleFade({}, 30, 30), 1);
});

test('an angle that is not a number counts as facing forward', () => {
  assert.equal(angleFade(farCheek, NaN, 0), angleFade(farCheek, 0, 0));
  assert.equal(angleFade(farCheek, Infinity, 0), angleFade(farCheek, 0, 0));
});

test('readAngleFade returns what the rig wrote, and nothing else', () => {
  const raw = { x: { minOpacity: 0, maxOpacity: 1, fadeInStart: 5, fadeInEnd: 15 } };
  assert.deepEqual(readAngleFade(raw, 'parts[3].angleOpacity'), raw);
});

test('readAngleFade names the field that is wrong', () => {
  const bad = (raw, where) =>
    assert.throws(
      () => readAngleFade(raw, 'parts[3].angleOpacity'),
      (e) => e.message.includes(where),
      JSON.stringify(raw)
    );
  bad(null, 'parts[3].angleOpacity');
  bad({}, 'parts[3].angleOpacity');
  bad({ z: {} }, 'parts[3].angleOpacity.z');
  bad({ x: 1 }, 'parts[3].angleOpacity.x');
  bad({ x: { minOpacity: 0, maxOpacity: 1, fadeInStart: 5 } }, 'parts[3].angleOpacity.x');
  bad(
    { x: { minOpacity: 0, maxOpacity: 1, fadeInStart: 15, fadeInEnd: 5 } },
    'parts[3].angleOpacity.x'
  );
  bad({ y: { minOpacity: 0.9, maxOpacity: 0.1 } }, 'parts[3].angleOpacity.y');
  bad({ y: { minOpacity: 0, maxOpacity: 1, fade: 1 } }, 'parts[3].angleOpacity.y');
});
