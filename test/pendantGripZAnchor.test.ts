import { describe, expect, it } from 'vitest';
import { parseRigManifest } from '../src/characters/parseRig.ts';
import {
  applyRigidGripOffsetInPlace,
  applySimilarityGripFromRestInPlace,
  deformPendantRestInPlace,
  evalPendantSwingAngle,
  resolveEffectiveGripMode,
} from '../src/engine/gripBinding.ts';
import { resolvePartZAnchors } from '../src/engine/zAnchor.ts';
import { isRigRole, resolveRole, Role } from '../src/engine/rigRoles.ts';
import type { CharacterId } from '../src/types/live2d.ts';

const PACK_ID = 'test' as CharacterId;

function makeBaseRig(extraParts: Array<Record<string, unknown>> = []) {
  return {
    schema: 2,
    modelName: 'PendantRig',
    version: '1.0.0',
    canvasWidth: 1024,
    canvasHeight: 1536,
    headPivot: [512, 540],
    neckPivot: [512, 620],
    eyeLCenter: [450, 460],
    eyeRCenter: [574, 460],
    mouthCenter: [512, 535],
    parts: [
      {
        id: 'face_base',
        label: 'Face',
        group: 'face',
        role: 'face_base',
        src: './parts/face_base.png',
        zIndex: 20,
        opacity: 1,
        visible: true,
        meshCols: 4,
        meshRows: 4,
        bounds: { x: 380, y: 360, w: 264, h: 250 },
        pivot: [512, 540],
      },
      {
        id: 'hair_bangs',
        label: 'Bangs',
        group: 'hair',
        role: 'hair_bangs',
        src: './parts/hair_bangs.png',
        zIndex: 40,
        opacity: 1,
        visible: true,
        meshCols: 4,
        meshRows: 4,
        bounds: { x: 360, y: 260, w: 304, h: 220 },
        pivot: [512, 340],
      },
      ...extraParts,
    ],
  };
}

describe('pendant role, orthogonal grip modes, and zAnchor', () => {
  it('registers pendant in Role table and keeps rest-pose deform bit-identical', () => {
    expect(isRigRole('pendant')).toBe(true);
    expect(Role.PENDANT).toBe('pendant');
    expect(evalPendantSwingAngle(0, 1)).toBe(0);
    expect(evalPendantSwingAngle(0.5, 0)).toBe(0);
    expect(Math.abs(evalPendantSwingAngle(5, 1))).toBeLessThanOrEqual(0.35);

    const base = new Float32Array([100, 100, 100, 160]);
    const out = new Float32Array(base.length);
    deformPendantRestInPlace(base, out, 100, 100, 0);
    expect(Array.from(out)).toEqual(Array.from(base));

    deformPendantRestInPlace(base, out, 100, 100, Math.PI / 2);
    expect(out[0]).toBeCloseTo(100, 5);
    expect(out[1]).toBeCloseTo(100, 5);
    expect(out[2]).toBeCloseTo(40, 4);
    expect(out[3]).toBeCloseTo(100, 4);
  });

  it('resolves effective grip modes and applies rigid and 2-point similarity transforms', () => {
    expect(resolveEffectiveGripMode({ part: 'face_base', at: [400, 400] }, false)).toBe('blend');
    expect(resolveEffectiveGripMode({ part: 'face_base', at: [400, 400] }, true)).toBe('pendulum');
    expect(
      resolveEffectiveGripMode({ part: 'face_base', at: [400, 400], at2: [500, 400] }, false)
    ).toBe('rigid');

    const pts = new Float32Array([10, 20, 30, 40]);
    applyRigidGripOffsetInPlace(pts, 5, -3);
    expect(Array.from(pts)).toEqual([15, 17, 35, 37]);

    const rest = new Float32Array([0, 0, 10, 0, 0, 10]);
    const live = new Float32Array(rest.length);
    applySimilarityGripFromRestInPlace(live, rest, 0, 0, 10, 0, 0, 0, 10, 0);
    expect(Array.from(live)).toEqual(Array.from(rest));

    // Translate by (5, 7) and rotate +90deg
    applySimilarityGripFromRestInPlace(live, rest, 0, 0, 10, 0, 5, 7, 5, 17);
    expect(live[0]).toBeCloseTo(5, 5);
    expect(live[1]).toBeCloseTo(7, 5);
    expect(live[2]).toBeCloseTo(5, 5);
    expect(live[3]).toBeCloseTo(17, 5);
    expect(live[4]).toBeCloseTo(-5, 5);
    expect(live[5]).toBeCloseTo(7, 5);
  });

  it('parses zAnchor and pendant/rigid grip without altering hashes of rigs that omit them', () => {
    const plain = parseRigManifest(makeBaseRig(), PACK_ID);
    const anchored = parseRigManifest(
      makeBaseRig([
        {
          id: 'pendant_ear_L',
          label: 'Ear Pendant L',
          group: 'accessory',
          role: 'pendant',
          src: './parts/pendant_ear_L.png',
          zAnchor: { above: 'face_base', below: 'hair_bangs' },
          opacity: 1,
          visible: true,
          meshCols: 4,
          meshRows: 4,
          bounds: { x: 400, y: 420, w: 60, h: 80 },
          pivot: [430, 430],
          grip: { part: 'face_base', at: [430, 430] },
        },
      ]),
      PACK_ID
    );
    const pendant = anchored.parts.find((p) => p.id === 'pendant_ear_L')!;
    expect(pendant.zIndex).toBeGreaterThan(20);
    expect(pendant.zIndex).toBeLessThan(40);
    expect(anchored.contentHash).not.toBe(plain.contentHash);

    const parts = [
      { id: 'face_base', group: 'face' as const, role: 'face_base', zIndex: 10 },
      { id: 'hair_bangs', group: 'hair' as const, role: 'hair_bangs', zIndex: 20 },
      {
        id: 'acc_a',
        group: 'accessory' as const,
        zIndex: Number.NaN,
        zAnchor: { above: 'face', below: 'hair_bangs' },
      },
    ];
    resolvePartZAnchors(parts);
    expect(parts[2].zIndex).toBeCloseTo(15, 6);
  });

  it('resolves pendant_* IDs via resolveRole, validates contradictory zAnchor, and composes orthogonal pendulum grip', () => {
    expect(resolveRole({ id: 'pendant_ear_L', group: 'accessory' }).role).toBe(Role.PENDANT);

    const namedPendant = parseRigManifest(
      makeBaseRig([
        {
          id: 'pendant_charm_R',
          label: 'Charm R',
          group: 'accessory',
          src: './parts/pendant_charm_R.png',
          zAnchor: { above: 'face_base', below: 'hair_bangs' },
          opacity: 1,
          visible: true,
          meshCols: 4,
          meshRows: 4,
          bounds: { x: 560, y: 420, w: 60, h: 80 },
          pivot: [590, 430],
          grip: { part: 'face_base', at: [590, 430] },
        },
      ]),
      PACK_ID
    );
    expect(namedPendant.parts.some((p) => p.id === 'pendant_charm_R')).toBe(true);

    expect(() =>
      parseRigManifest(
        makeBaseRig([
          {
            id: 'acc_bad_z',
            label: 'Bad Z',
            group: 'accessory',
            src: './parts/acc_bad_z.png',
            zAnchor: { above: 'face_base', below: 'face_base' },
            opacity: 1,
            visible: true,
            meshCols: 2,
            meshRows: 2,
            bounds: { x: 400, y: 400, w: 40, h: 40 },
            pivot: [420, 420],
          },
        ]),
        PACK_ID
      )
    ).toThrow(/must be distinct/);

    // Orthogonal pendulum grip: rest-space swing around (gx, gy) + rigid offset onto target (tx, ty)
    const rest = new Float32Array([100, 100, 100, 160]);
    const live = new Float32Array(rest.length);
    deformPendantRestInPlace(rest, live, 100, 100, 0.25);
    applyRigidGripOffsetInPlace(live, 125 - 100, 110 - 100);
    expect(live[0]).toBeCloseTo(125, 5);
    expect(live[1]).toBeCloseTo(110, 5);
    expect(Math.hypot(live[2] - live[0], live[3] - live[1])).toBeCloseTo(60, 4);
  });
});
