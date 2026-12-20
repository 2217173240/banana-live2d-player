import { describe, expect, it, vi } from 'vitest';
import { Live2DWebGLRenderer } from '../src/engine/webglRenderer.ts';
import { Role, type RigRole } from '../src/engine/rigRoles.ts';
import { SkullSurface } from '../src/engine/skullSurface.ts';
import { createDefaultParams, type ParamValues } from '../src/types/live2d.ts';

interface RendererHarness {
  renderer: Live2DWebGLRenderer;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- testing internal hot-path methods
  raw: any;
  gl: Record<string, (...args: unknown[]) => unknown>;
  anchors: Record<string, unknown>;
}

function makeRenderer(
  params: ParamValues,
  opts?: { faceTurn?: boolean; neckJoin?: [number, number] }
): RendererHarness {
  const gl: Record<string, (...args: unknown[]) => unknown> = {
    createShader: () => ({}),
    getShaderParameter: () => true,
    createProgram: () => ({}),
    getProgramParameter: () => true,
    shaderSource() {},
    compileShader() {},
    deleteShader() {},
    attachShader() {},
    linkProgram() {},
    getUniformLocation: () => ({}),
    getParameter: () => 4096,
    getExtension: () => null,
    useProgram() {},
    uniform1i() {},
    uniform1f() {},
    uniform2f() {},
    uniform2fv() {},
    uniform3f() {},
    uniform4f() {},
    bindVertexArray() {},
    activeTexture() {},
    bindTexture() {},
    drawElements() {},
    enable() {},
    disable() {},
    blendFunc() {},
    colorMask() {},
    texParameterf() {},
    texParameteri() {},
  };

  const renderer = new Live2DWebGLRenderer({
    getContext: () => gl,
    addEventListener() {},
    removeEventListener() {},
    ownerDocument: {},
  } as unknown as HTMLCanvasElement);

  const raw = renderer as unknown as Record<string, unknown> & {
    prepareFrameKinematics: (...args: unknown[]) => void;
    deformPart: (...args: unknown[]) => void;
    drawPartMesh: (...args: unknown[]) => void;
    resetGlStateCache: () => void;
    skull: SkullSurface;
  };

  raw.manifest = {
    canvasWidth: 200,
    canvasHeight: 300,
    parts: [],
    faceTurn: opts?.faceTurn ? { neckJoin: opts.neckJoin } : undefined,
    eyeLCenter: [140, 80],
    eyeRCenter: [60, 80],
    mouthCenter: [100, 130],
    capabilities: { ledGlow: true },
  };

  const anchors = {
    headBase0X: 100,
    headBase0Y: 80,
    neckBase0X: 100,
    neckBase0Y: 140,
    eyeGazeScaleX: 1,
    eyeGazeScaleY: 1,
    eyeBlinkScale: 1,
    hasArmL: false,
    hasArmR: false,
    hasSideHairL: false,
    hasSideHairR: false,
    hasHeadFinL: false,
    hasHeadFinR: false,
    hasHeaddressBase: false,
    hasSkirtBounds: false,
    hasBackHairBounds: false,
    hasBangsBounds: false,
    hairRoots: null,
    tailSpines: [],
  };

  raw.prepareFrameKinematics(params, raw.manifest, anchors, 4.25, Boolean(opts?.faceTurn));
  return { renderer, raw, gl, anchors };
}

function makePart(role: RigRole, overrides: Record<string, unknown> = {}) {
  const metaOverrides = (overrides.meta as Record<string, unknown> | undefined) ?? {};
  return {
    role,
    sideSign: 1,
    hashPhase: 0.5,
    rootX: 80,
    rootY: 60,
    isBowHead: false,
    isBackLayer: false,
    isSkirtPanel: false,
    isSkirtRibbon: false,
    isIrisGlow: false,
    isTailGlow: false,
    isNeckSubPart: false,
    cavityTongue: false,
    bustMode: 0,
    bustAnchorX: 0,
    bustAnchorY: 0,
    drapeWeights: null,
    vertexBlends: null,
    vertexOffset: null,
    head9AxisDeformerChain: null,
    strand: null,
    strandAt: null,
    lineDist: null,
    blendOpacity: null,
    basePositions: new Float32Array([40, 60, 80, 75, 120, 100, 55, 90]),
    deformedPositions: new Float32Array(8),
    uvs: new Float32Array([0, 0, 0.5, 0.375, 1, 1, 0.1875, 0.75]),
    ...overrides,
    meta: {
      id: `sample_${role}`,
      opacity: 1,
      visible: true,
      bounds: { x: 40, y: 60, w: 80, h: 40 },
      ...metaOverrides,
    },
  };
}

const turnedParams: ParamValues = {
  ...createDefaultParams(),
  ParamAngleX: 14,
  ParamAngleY: -7,
  ParamAngleZ: 6,
  ParamBodyAngleX: 5,
  ParamBodyAngleY: -3,
  ParamBodyAngleZ: 7,
  ParamBreath: 0.6,
  ParamRibbonSway: 0.3,
  ParamSkirtSway: -0.25,
  ParamHairBack1: 0.4,
  ParamHairBack2: -0.3,
  ParamHairSide1: 0.2,
  ParamHairSide2: -0.15,
  ParamCatEarBounce: 0.35,
  ParamAhoge: 0.45,
  ParamEyeLSmile: 0.5,
  ParamEyeRSmile: 0.3,
  ParamEyeStarry: 0.8,
  ParamBrowLAngle: 0.7,
  ParamBrowRAngle: -0.44,
  ParamArmL: 0.4,
  ParamArmR: -0.35,
  ParamHeadPendant: 0.6,
};

describe('Live2DWebGLRenderer hot-path hoisting and SkullSurface.evalEdgesAt', () => {
  it('produces bit-identical vertex coordinates across neutral, turned, drape, headAnchor, CAT_EAR, and neckJoin roles', () => {
    const neutralParams = createDefaultParams();
    // Exact IEEE 754 float32 bit patterns recorded from the pre-optimization renderer (upstream/main d06df5f).
    const cases: Array<
      [
        string,
        ParamValues,
        { faceTurn?: boolean; neckJoin?: [number, number] },
        ReturnType<typeof makePart>,
        number[],
      ]
    > = [
      [
        'neutral_ARM_LIMB',
        neutralParams,
        {},
        makePart(Role.ARM_LIMB, { sideSign: 1 }),
        [
          0x42200000, 0x4260e148, 0x42a00000, 0x428e70a4, 0x42f00000, 0x42c070a4, 0x425c0000,
          0x42ac70a4,
        ],
      ],
      [
        'turned_STRAP',
        turnedParams,
        {},
        makePart(Role.STRAP, { sideSign: 1 }),
        [
          0x4271c309, 0x4260be05, 0x42c91745, 0x4291bea8, 0x430f5558, 0x42c5dc4c, 0x429b4e6c,
          0x42acc677,
        ],
      ],
      [
        'turned_HIP_POUCH',
        turnedParams,
        {},
        makePart(Role.HIP_POUCH, { sideSign: 1 }),
        [
          0x42716d41, 0x425ed2b1, 0x42bf7d1f, 0x42919ea4, 0x430d076e, 0x42c5ed1b, 0x42936c26,
          0x42abd6b7,
        ],
      ],
      [
        'turned_WAIST_RIBBON',
        turnedParams,
        {},
        makePart(Role.WAIST_RIBBON, { sideSign: 1 }),
        [
          0x4270c2b8, 0x425ef08c, 0x42c1e131, 0x4291116b, 0x43127d2d, 0x42c4df99, 0x42992489,
          0x42ab205d,
        ],
      ],
      [
        'turned_RIBBON',
        turnedParams,
        {},
        makePart(Role.RIBBON, { sideSign: 1 }),
        [
          0x426de879, 0x425f0bdb, 0x42c4bd39, 0x42901ae2, 0x43111eff, 0x42c3a84d, 0x429a2ae5,
          0x42ab02dd,
        ],
      ],
      [
        'turned_ARM_LIMB_L',
        turnedParams,
        {},
        makePart(Role.ARM_LIMB, { sideSign: 1 }),
        [
          0x426bdb68, 0x426aeabf, 0x42c7d514, 0x429146b2, 0x430edaf2, 0x42c0fe9c, 0x42991184,
          0x42b08a01,
        ],
      ],
      [
        'turned_ARM_LIMB_R',
        turnedParams,
        {},
        makePart(Role.ARM_LIMB, { sideSign: -1 }),
        [
          0x426bcd2e, 0x426761a9, 0x42c72b79, 0x42914fc1, 0x430dfc7c, 0x42c2ea82, 0x4297b9fa,
          0x42af888f,
        ],
      ],
      [
        'turned_ARM_LIMB_drape',
        turnedParams,
        {},
        makePart(Role.ARM_LIMB, {
          sideSign: 1,
          meta: { drape: { cols: 1, rows: 1, weights: [0, 0.2, 0.5, 1.0], amp: 24 } },
        }),
        [
          0x426bdb68, 0x426aeabf, 0x42c90ad9, 0x42911f00, 0x430edd62, 0x42c1bcc7, 0x42984d1c,
          0x42afd56d,
        ],
      ],
      [
        'turned_TWINTAIL',
        turnedParams,
        {},
        makePart(Role.TWINTAIL, { sideSign: 1 }),
        [
          0x426fc19a, 0x425bf255, 0x42d241d5, 0x4292e5e8, 0x42fb855e, 0x42c47e03, 0x42940e19,
          0x42a96c02,
        ],
      ],
      [
        'turned_BUTTERFLY',
        turnedParams,
        {},
        makePart(Role.BUTTERFLY, { sideSign: -1 }),
        [
          0x426de25b, 0x4268e680, 0x42c5e43f, 0x4294a36c, 0x430a25c8, 0x42c9119e, 0x4293357a,
          0x42b1ed40,
        ],
      ],
      [
        'turned_CAT_EAR_skull',
        turnedParams,
        { faceTurn: true },
        makePart(Role.CAT_EAR, {
          sideSign: 1,
          rootX: 120,
          rootY: 50,
          basePositions: new Float32Array([100, 10, 120, 30, 140, 50, 110, 60]),
        }),
        [
          0x42eada82, 0x41c1cf08, 0x43056da2, 0x42381afa, 0x43177ee7, 0x42866354, 0x42f1c522,
          0x429642c2,
        ],
      ],
      [
        'turned_HEAD_FIN_noskull',
        turnedParams,
        {},
        makePart(Role.HEAD_FIN, { sideSign: -1 }),
        [
          0x4279ac61, 0x426aac7d, 0x42c6ce6b, 0x42951cca, 0x43081410, 0x42c93c23, 0x42970fa2,
          0x42b2e291,
        ],
      ],
      [
        'turned_MAID_HEADDRESS_bow_center',
        turnedParams,
        {},
        makePart(Role.MAID_HEADDRESS, { isBowHead: true, sideSign: 0 }),
        [
          0x427ddc11, 0x42680416, 0x42c9699d, 0x4297e979, 0x4307d4db, 0x42d7b8bc, 0x4296718d,
          0x42b1d710,
        ],
      ],
      [
        'turned_MAID_HEADDRESS_bow_side',
        turnedParams,
        {},
        makePart(Role.MAID_HEADDRESS, { isBowHead: true, sideSign: -1 }),
        [
          0x427ddc11, 0x42680416, 0x42cb0a68, 0x4298205a, 0x430a5956, 0x42d3cc2e, 0x4296718d,
          0x42b1d710,
        ],
      ],
      [
        'turned_MAID_HEADDRESS_band',
        turnedParams,
        {},
        makePart(Role.MAID_HEADDRESS, { isBowHead: false, sideSign: 0 }),
        [
          0x4280ac3f, 0x425f34b9, 0x42ca1341, 0x429740e6, 0x430820d5, 0x42d5d123, 0x429554c7,
          0x42af5186,
        ],
      ],
      [
        'turned_EYE_STARRY',
        turnedParams,
        {},
        makePart(Role.EYE_STARRY, { sideSign: 1 }),
        [
          0x42a6c7f0, 0x428b7891, 0x42ce41de, 0x429d862d, 0x42f50c7f, 0x42b9f5e1, 0x42b3ec44,
          0x42ab7e52,
        ],
      ],
      [
        'turned_BROW_L',
        turnedParams,
        {},
        makePart(Role.BROW, { sideSign: 1 }),
        [
          0x427dea56, 0x427a2550, 0x42cdb289, 0x4298e82d, 0x430e67fb, 0x42c8cfda, 0x429d6dee,
          0x42b8354a,
        ],
      ],
      [
        'turned_BROW_R',
        turnedParams,
        {},
        makePart(Role.BROW, { sideSign: -1 }),
        [
          0x42813b89, 0x427101a0, 0x42ce4197, 0x4298e884, 0x430d44da, 0x42cd60d2, 0x429c5618,
          0x42b55915,
        ],
      ],
      [
        'turned_AHOGE',
        turnedParams,
        {},
        makePart(Role.AHOGE, { sideSign: 1 }),
        [
          0x429087d1, 0x424f9952, 0x42cd2a16, 0x429a87c5, 0x4302f7c7, 0x42e1a884, 0x42925212,
          0x42a8e61d,
        ],
      ],
      [
        'turned_PROP_HEAD',
        turnedParams,
        {},
        makePart(Role.PROP_HEAD, { sideSign: 1 }),
        [
          0x4288e36a, 0x425a6e91, 0x42d141a4, 0x4296917d, 0x430b4dcd, 0x42d3c8c2, 0x429cb425,
          0x42ace8e1,
        ],
      ],
      [
        'turned_PROP_HEAD_headAnchor',
        turnedParams,
        { faceTurn: true },
        makePart(Role.PROP_HEAD, {
          sideSign: 1,
          meta: { headAnchor: { at: [100, 35], kind: 'headwear' } },
        }),
        [
          0x42312e50, 0x427daaf3, 0x42a5a1f0, 0x42a3c5f1, 0x42f0e91e, 0x42dca274, 0x42625cd9,
          0x42bd3f02,
        ],
      ],
      [
        'turned_PROP_HAND',
        turnedParams,
        {},
        makePart(Role.PROP_HAND, { sideSign: 1 }),
        [
          0x425f28cf, 0x42418356, 0x42bd7a8b, 0x42806dd5, 0x4304bd97, 0x42b49a82, 0x428ad30c,
          0x429dde07,
        ],
      ],
      [
        'turned_PROP_FLOAT',
        turnedParams,
        {},
        makePart(Role.PROP_FLOAT, { sideSign: 1 }),
        [
          0x421d3cb6, 0x4268ce11, 0x429e51fc, 0x42932fb0, 0x42edd35c, 0x42c5f818, 0x42580e70,
          0x42b0b1ad,
        ],
      ],
      [
        'turned_FACE_BASE_neckJoin',
        turnedParams,
        { faceTurn: true, neckJoin: [100, 125] },
        makePart(Role.FACE_BASE, {
          sideSign: 0,
          basePositions: new Float32Array([80, 90, 100, 120, 120, 110, 95, 130]),
        }),
        [
          0x42c86521, 0x42ccbeda, 0x42e647c9, 0x43049145, 0x4306d54a, 0x42f6efd7, 0x42dadac5,
          0x430df500,
        ],
      ],
    ];

    for (const [name, params, opts, part, expectedBits] of cases) {
      const { raw, anchors } = makeRenderer(params, opts);
      raw.deformPart(part, params, anchors);
      const actualBits = Array.from(new Uint32Array(part.deformedPositions.buffer));
      expect(actualBits, name).toEqual(expectedBits);
    }
  });

  it('hoists non-zero PENDANT swing bit-identically against direct trig rotation', () => {
    const { raw, anchors } = makeRenderer(turnedParams);
    const swing = raw.fPendantSwing as number;
    expect(swing).not.toBe(0);

    const part = makePart(Role.PENDANT, { sideSign: 1 });
    raw.deformPart(part, turnedParams, anchors);

    // Reference calculation using direct per-vertex cos/sin + root head translation.
    raw.applyHeadTransformInPlace(part.rootX, part.rootY, 0.35, 0.35, 0.04);
    const rootDx = (raw.tmpX as number) - part.rootX;
    const rootDy = (raw.tmpY as number) - part.rootY;
    const expected = new Float32Array(part.basePositions.length);
    const c = Math.cos(swing);
    const s = Math.sin(swing);
    for (let i = 0; i < part.basePositions.length; i += 2) {
      const dx = part.basePositions[i] - part.rootX;
      const dy = part.basePositions[i + 1] - part.rootY;
      expected[i] = part.rootX + dx * c - dy * s + rootDx;
      expected[i + 1] = part.rootY + dx * s + dy * c + rootDy;
    }
    expect(Array.from(part.deformedPositions)).toEqual(Array.from(expected));
  });

  it('evaluates SkullSurface.evalEdgesAt in place with parity to edgesAt and caches faceEdgeProfile', () => {
    const { raw, gl } = makeRenderer(createDefaultParams(), { faceTurn: true });
    const skull = raw.skull;
    skull.profile = {
      v0: -1,
      step: 1,
      top: -1,
      bot: 1,
      width: 9,
      left: -4,
      right: 5,
      L: new Float32Array([-4, -2, -1]),
      R: new Float32Array([5, 4, 2]),
    };

    const tupleOut: [number, number] = [0, 0];
    const floatOut = new Float32Array(2);
    for (const [v, left, right] of [
      [-2, -4, 5],
      [-0.5, -3, 4.5],
      [2, -1, 2],
    ]) {
      expect(skull.evalEdgesAt(v, tupleOut)).toBeUndefined();
      expect([skull.edgeL, skull.edgeR]).toEqual([left, right]);
      expect(tupleOut).toEqual([left, right]);
      skull.evalEdgesAt(v, floatOut);
      expect([floatOut[0], floatOut[1]]).toEqual([left, right]);
      expect(skull.edgesAt(v)).toEqual([left, right]);
    }

    const uploaded: number[] = [];
    gl.uniform2fv = (_loc, data) => {
      uploaded.push((data as Float32Array)[0]);
    };
    const evalSpy = vi.spyOn(skull, 'evalEdgesAt');
    const face = makePart(Role.FACE_BASE);

    raw.drawPartMesh(face, 1, 0, 0, 0, 0);
    const firstCalls = evalSpy.mock.calls.length;
    expect(firstCalls).toBe(24);

    // Second draw with same profile hits faceEdgeProfile cache.
    raw.drawPartMesh(face, 1, 0, 0, 0, 0);
    expect(evalSpy.mock.calls.length).toBe(firstCalls);

    // Swapping profile invalidates cache and re-evaluates.
    skull.profile = { ...skull.profile, L: new Float32Array([-3, -2, -1]) };
    raw.drawPartMesh(face, 1, 0, 0, 0, 0);
    expect(evalSpy.mock.calls.length).toBe(firstCalls * 2);
    expect(uploaded).toEqual([-4, -4, -3]);

    // resetGlStateCache invalidates faceEdgeProfile so context restore / rig swap repopulates.
    raw.resetGlStateCache();
    raw.drawPartMesh(face, 1, 0, 0, 0, 0);
    expect(evalSpy.mock.calls.length).toBe(firstCalls * 3);
  });

  it('hoists CAT_EAR skull anchor once per part, preserves headAnchor without clobbering, and clears on error', () => {
    const { raw, anchors } = makeRenderer(turnedParams, { faceTurn: true });
    const anchorSpy = vi.spyOn(raw.skull, 'anchorAt');
    const clearSpy = vi.spyOn(raw.skull, 'clearAnchor');

    // 1. Plain CAT_EAR anchors once per part (not once per vertex) and clears once.
    raw.deformPart(makePart(Role.CAT_EAR), turnedParams, anchors);
    expect(anchorSpy).toHaveBeenCalledTimes(1);
    expect(clearSpy).toHaveBeenCalledTimes(1);

    // 2. CAT_EAR with explicit headAnchor keeps headAnchor intact (never overwritten by CAT_EAR_SEAT).
    anchorSpy.mockClear();
    clearSpy.mockClear();
    const anchoredEar = makePart(Role.CAT_EAR, {
      meta: { headAnchor: { at: [95, 25], kind: 'headwear' } },
    });
    raw.deformPart(anchoredEar, turnedParams, anchors);
    expect(anchorSpy).toHaveBeenCalledTimes(1);
    expect(anchorSpy).toHaveBeenCalledWith(95, 25, 0, false);
    expect(clearSpy).toHaveBeenCalledTimes(1);

    // 3. HEAD_FIN with explicit headAnchor stays anchored across every vertex (not cleared after v0).
    anchorSpy.mockClear();
    clearSpy.mockClear();
    const anchoredFin = makePart(Role.HEAD_FIN, {
      meta: { headAnchor: { at: [95, 25], kind: 'headwear' } },
    });
    raw.deformPart(anchoredFin, turnedParams, anchors);
    expect(anchorSpy).toHaveBeenCalledTimes(1);
    expect(anchorSpy).toHaveBeenCalledWith(95, 25, 0, false);
    expect(clearSpy).toHaveBeenCalledTimes(1);

    // 4. Interrupted CAT_EAR deformation releases the skull anchor in finally.
    anchorSpy.mockClear();
    clearSpy.mockClear();
    const projectSpy = vi.spyOn(raw.skull, 'project').mockImplementation(() => {
      throw new Error('projection failed');
    });
    expect(() => raw.deformPart(makePart(Role.CAT_EAR), turnedParams, anchors)).toThrow(
      /projection failed/
    );
    expect(anchorSpy).toHaveBeenCalledTimes(1);
    expect(clearSpy).toHaveBeenCalledTimes(1);

    // 5. Interrupted headAnchor deformation also releases the skull anchor in finally.
    anchorSpy.mockClear();
    clearSpy.mockClear();
    expect(() => raw.deformPart(anchoredEar, turnedParams, anchors)).toThrow(/projection failed/);
    expect(anchorSpy).toHaveBeenCalledTimes(1);
    expect(clearSpy).toHaveBeenCalledTimes(1);
    projectSpy.mockRestore();
  });
});
