import { describe, expect, it } from 'vitest';
import { parseRigManifest } from '../src/characters/parseRig.ts';
import { resolveMouthProfile } from '../src/engine/mouthProfile.ts';
import { MouthDetail } from '../src/engine/fineMouth.ts';
import type { CharacterId } from '../src/types/live2d.ts';

const PACK_ID = 'test' as CharacterId;

function makeBaseRig(extra: Record<string, unknown> = {}) {
  return {
    schema: 2,
    modelName: 'TestRig',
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
        zIndex: 10,
        opacity: 1,
        visible: true,
        meshCols: 8,
        meshRows: 8,
        bounds: { x: 380, y: 360, w: 264, h: 250 },
        pivot: [512, 540],
      },
      {
        id: 'mouth_cavity',
        label: 'Mouth Cavity',
        group: 'face',
        role: 'mouth_cavity',
        src: './parts/mouth_cavity.png',
        zIndex: 20,
        opacity: 1,
        visible: true,
        meshCols: 8,
        meshRows: 8,
        bounds: { x: 486, y: 520, w: 52, h: 36 },
        pivot: [512, 535],
      },
    ],
    ...extra,
  };
}

describe('declarative mouth, jawMesh, and headRange', () => {
  it('resolves omitted mouth profile to exact schema-2 defaults', () => {
    const p = resolveMouthProfile(undefined);
    expect(p).toEqual({
      hingeV: 0.24,
      openGain: 1,
      formGain: 1,
      roundGain: 1,
      pressGain: 1,
      shiftGain: 1,
      pxScale: 1,
      fallbackJawGain: 1,
    });
  });

  it('parses valid mouth, jawMesh, and headRange blocks and updates contentHash only when declared', () => {
    const plain = parseRigManifest(makeBaseRig(), PACK_ID);
    expect(plain.mouth).toBeUndefined();
    expect(plain.jawMesh).toBeUndefined();
    expect(plain.headRange).toBeUndefined();

    const custom = parseRigManifest(
      makeBaseRig({
        headRange: { x: 0.65, y: 0.7, z: 0.8 },
        jawMesh: { dropPx: 14, pivotY: 540, width: 120, bottomY: 610 },
        mouth: { hingeV: 0.18, openGain: 1.3, roundGain: 0.5, fallbackJawGain: 0 },
      }),
      PACK_ID
    );
    expect(custom.headRange).toEqual({ x: 0.65, y: 0.7, z: 0.8 });
    expect(custom.jawMesh).toEqual({ dropPx: 14, pivotY: 540, width: 120, bottomY: 610 });
    expect(custom.mouth).toEqual({
      hingeV: 0.18,
      openGain: 1.3,
      roundGain: 0.5,
      fallbackJawGain: 0,
    });
    expect(custom.contentHash).not.toBe(plain.contentHash);
  });

  it('rejects out-of-range mouth, jawMesh, and headRange fields', () => {
    expect(() => parseRigManifest(makeBaseRig({ mouth: { hingeV: 0 } }), PACK_ID)).toThrow();
    expect(() => parseRigManifest(makeBaseRig({ mouth: { unknown: 1 } }), PACK_ID)).toThrow();
    expect(() => parseRigManifest(makeBaseRig({ headRange: { x: 2.5 } }), PACK_ID)).toThrow();
    expect(() =>
      parseRigManifest(
        makeBaseRig({ jawMesh: { dropPx: 10, pivotY: 540, width: 100, bottomY: 500 } }),
        PACK_ID
      )
    ).toThrow();
  });

  it('preserves [0, 2] gain-scaled mouth drivers in MouthDetail without altering [0, 1] inputs', () => {
    const d1 = new MouthDetail().set(1, 0, 0, 0, 0, 0, 0);
    const d2 = new MouthDetail().set(1.5, 0, 0, 0, 0, 0, 0);
    expect(d1.heightScale).toBeCloseTo(1.16, 6);
    expect(d2.heightScale).toBeGreaterThan(d1.heightScale);

    // [0, 1] edge case stays bit-identical (0.24 - 0.16 = 0.08 > 0.05)
    expect(new MouthDetail().set(0, 0, 1, 0, 0, 0, 0).heightScale).toBeCloseTo(0.08, 6);
    // Max 2x pucker + press gain stays strictly positive so the mouth cavity never inverts
    expect(new MouthDetail().set(0, 0, 2, 2, 0, 0, 0).heightScale).toBeGreaterThan(0);
  });
});
