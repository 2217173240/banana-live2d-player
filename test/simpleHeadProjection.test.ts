import { describe, expect, it } from 'vitest';
import { parseRigManifest } from '../src/characters/parseRig.ts';
import { createHead9AxisDeformerState } from '../src/engine/head9Axis.ts';
import { HAIR_KEYFORMS, hairKeyformOffset } from '../src/engine/hairKeyforms.ts';
import { Role, type RigRole } from '../src/engine/rigRoles.ts';
import {
  projectSimpleHeadPoint,
  resolveSimpleHeadSpan,
  simpleHeadLayerDepth,
} from '../src/engine/simpleHeadProjection.ts';
import { Live2DWebGLRenderer } from '../src/engine/webglRenderer.ts';
import { createDefaultParams, type ParamValues } from '../src/types/live2d.ts';

const STACKED_FACE_ROLES: readonly RigRole[] = [
  Role.EYE_SCLERA,
  Role.EYE_IRIS,
  Role.EYE_PUPIL,
  Role.EYE_HIGHLIGHT_MAIN,
  Role.EYE_HIGHLIGHT_SUB,
  Role.EYE_STARRY,
  Role.EYE_LASHES_UPPER,
  Role.EYE_LASHES_LOWER,
  Role.EYE_CREASE,
  Role.EYE_CLOSED,
  Role.EYE_GENERIC,
  Role.BROW,
  Role.MOUTH_CLOSED,
  Role.MOUTH_POUT,
  Role.MOUTH_CAVITY,
  Role.MOUTH_TEETH,
  Role.MOUTH_TONGUE,
  Role.MOUTH_TONGUE_OUT,
  Role.MOUTH_GENERIC,
  Role.GLASSES,
  Role.PROP_HEAD,
];

interface RigFixture {
  name: string;
  canvasWidth: number;
  canvasHeight: number;
  eyeLCenter: [number, number];
  eyeRCenter: [number, number];
  mouthCenter: [number, number];
  headPivot: [number, number];
  neckPivot: [number, number];
  faceBottomY: number;
  bodyTopY: number;
}

const RIG_FIXTURES: readonly RigFixture[] = [
  {
    name: 'dafeiyu',
    canvasWidth: 864,
    canvasHeight: 1152,
    eyeLCenter: [471.7, 231],
    eyeRCenter: [392.3, 231.4],
    mouthCenter: [432, 281],
    headPivot: [432, 314],
    neckPivot: [432, 340],
    faceBottomY: 319,
    bodyTopY: 269,
  },
  {
    name: 'ai-mistral',
    canvasWidth: 1152,
    canvasHeight: 1536,
    eyeLCenter: [625.4, 230.46],
    eyeRCenter: [559.87, 242.17],
    mouthCenter: [598.44, 273.06],
    headPivot: [586.5, 299.29],
    neckPivot: [586.5, 314.05],
    faceBottomY: 307,
    bodyTopY: 241,
  },
  {
    name: 'kuroha',
    canvasWidth: 864,
    canvasHeight: 1152,
    eyeLCenter: [454.55, 302.09],
    eyeRCenter: [410.68, 302.09],
    mouthCenter: [434.05, 331.61],
    headPivot: [432, 345.96],
    neckPivot: [432, 368.92],
    faceBottomY: 355,
    bodyTopY: 331,
  },
];

function createRendererHarness(
  fixture: RigFixture,
  params: ParamValues,
  opts?: {
    faceTurn?: boolean;
    collarTop?: number;
    frontHairUnified?: boolean;
    head9AxisParallax?: number;
    turnOn?: boolean;
  }
) {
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

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- exercising internal kinematics in unit tests
  const raw = renderer as any;
  raw.manifest = {
    canvasWidth: fixture.canvasWidth,
    canvasHeight: fixture.canvasHeight,
    parts: [],
    faceTurn: opts?.faceTurn ? { chinHeight: 1 } : undefined,
    head9Axis:
      opts?.head9AxisParallax !== undefined
        ? { parallaxScale: opts.head9AxisParallax, deformers: [] }
        : undefined,
    eyeLCenter: fixture.eyeLCenter,
    eyeRCenter: fixture.eyeRCenter,
    mouthCenter: fixture.mouthCenter,
    capabilities: { ledGlow: false },
  };
  raw.renderConfig = {
    bangsShadow: { alpha: 0, offsetY: 0 },
    ...(opts?.collarTop !== undefined ? { collarTop: opts.collarTop } : {}),
    ...(opts?.frontHairUnified ? { frontHairUnified: true } : {}),
  };
  if (opts?.head9AxisParallax !== undefined) {
    const bounds = { x: 0, y: 0, w: 1, h: 1 };
    const state = createHead9AxisDeformerState({ bounds }, -1);
    raw.head9AxisDeformers = [
      {
        id: 'stub',
        cols: 0,
        rows: 0,
        zeros: new Float32Array(16),
        bounds,
        invW: 1,
        invH: 1,
        gridSet: {},
        keyforms: { axes: [], keys: [], strides: [], forms: [], rotForms: null, count: 0 },
        blends: [],
        blendDx: new Float32Array(16),
        blendDy: new Float32Array(16),
        blendRot: new Float32Array(2),
        liveDx: new Float32Array(16),
        liveDy: new Float32Array(16),
        active: false,
        state,
        rotation: false,
        rot: new Float32Array([0, 1]),
        sampleDx: null,
        sampleDy: null,
      },
    ];
    raw.head9AxisStates = [state];
  }

  const anchors = {
    headBase0X: fixture.headPivot[0],
    headBase0Y: fixture.headPivot[1],
    neckBase0X: fixture.neckPivot[0],
    neckBase0Y: fixture.neckPivot[1],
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

  raw.prepareFrameKinematics(params, raw.manifest, anchors, 0, opts?.turnOn ?? true);
  return { raw, anchors };
}

function makePart(
  role: RigRole,
  bounds: { x: number; y: number; w: number; h: number },
  sideSign: number,
  basePositions: Float32Array
) {
  const uvs = new Float32Array(basePositions.length);
  for (let i = 0; i < basePositions.length; i += 2) {
    uvs[i] = (basePositions[i] - bounds.x) / bounds.w;
    uvs[i + 1] = (basePositions[i + 1] - bounds.y) / bounds.h;
  }
  return {
    role,
    sideSign,
    hashPhase: 0,
    rootX: bounds.x + bounds.w * 0.5,
    rootY: bounds.y + bounds.h * 0.5,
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
    basePositions,
    deformedPositions: new Float32Array(basePositions.length),
    uvs,
    meta: {
      id: `test_${role}_${sideSign}`,
      opacity: 1,
      visible: true,
      bounds,
    },
  };
}

describe('simpleHeadProjection', () => {
  it('is exact identity at rest and mirror-symmetric across yaw and x', () => {
    const out: [number, number] = [0, 0];
    const outMirror: [number, number] = [0, 0];
    const x0 = 432;
    const y0 = 314;
    const span = 79.4;

    for (const role of Object.values(Role)) {
      const zL = simpleHeadLayerDepth(role);
      for (const u of [-2.4, -1.1, -0.5, 0, 0.5, 1.1, 2.4]) {
        for (const v of [-1.8, -0.6, 0, 0.6]) {
          const x = x0 + u * span;
          const y = y0 + v * span;
          projectSimpleHeadPoint(x, y, x0, y0, span, 0, 0, zL, out);
          expect(out[0]).toBe(x);
          expect(out[1]).toBe(y);
        }
      }

      for (const yaw of [-1, -0.5, 0.35, 1]) {
        for (const pitch of [-1, 0, 0.65, 1]) {
          const u = 0.72;
          const v = -0.35;
          projectSimpleHeadPoint(x0 + u * span, y0 + v * span, x0, y0, span, yaw, pitch, zL, out);
          projectSimpleHeadPoint(
            x0 - u * span,
            y0 + v * span,
            x0,
            y0,
            span,
            -yaw,
            pitch,
            zL,
            outMirror
          );
          expect(Math.abs(out[0] - x0 + (outMirror[0] - x0))).toBeLessThan(1e-12);
          expect(Math.abs(out[1] - outMirror[1])).toBeLessThan(1e-12);
        }
      }
    }
  });

  it("is strictly globally monotonic (du'/du > 0.5) for all u in [-4, 4] and yaw in [-1, 1], and clamps |yaw| > 1", () => {
    const outA: [number, number] = [0, 0];
    const outB: [number, number] = [0, 0];
    const eps = 1e-5;
    let minDeriv = Infinity;

    for (let yi = -10; yi <= 10; yi++) {
      const yaw = yi / 10;
      for (let ui = -400; ui <= 400; ui++) {
        const u = ui / 100;
        const analytic = Math.cos(0.5 * yaw) + (-u / (1 + 0.25 * u * u) ** 2) * Math.sin(0.5 * yaw);
        projectSimpleHeadPoint(u - eps, 0, 0, 0, 1, yaw, 0, 0.24, outA);
        projectSimpleHeadPoint(u + eps, 0, 0, 0, 1, yaw, 0, 0.24, outB);
        const numeric = (outB[0] - outA[0]) / (2 * eps);
        expect(Math.abs(numeric - analytic)).toBeLessThan(1e-7);
        minDeriv = Math.min(minDeriv, numeric);
        expect(numeric).toBeGreaterThan(0.5);
      }
    }
    expect(minDeriv).toBeGreaterThan(0.566);

    // Clamping check beyond |yaw| = 1 / |pitch| = 1
    projectSimpleHeadPoint(1.2, -0.5, 0, 0, 80, 1, 1, 0.24, outA);
    projectSimpleHeadPoint(1.2, -0.5, 0, 0, 80, 1.8, 1.5, 0.24, outB);
    expect(outB).toEqual(outA);
  });

  it('keeps zero inter-layer drift across all 11 eye roles, brow, mouth roles, glasses, and PROP_HEAD', () => {
    const fixture = RIG_FIXTURES[0];
    const params: ParamValues = {
      ...createDefaultParams(),
      ParamAngleX: 30,
      ParamAngleY: -22,
      ParamAngleZ: 18,
    };
    const { raw, anchors } = createRendererHarness(fixture, params);
    const sharedPoints: Array<[number, number]> = [
      [471, 231],
      [392, 231],
      [432, 281],
    ];

    // 1. Every stacked face role maps identical rest points to the exact same live coordinates (0.00 px drift).
    for (const [x, y] of sharedPoints) {
      let refX = NaN;
      let refY = NaN;
      for (const role of STACKED_FACE_ROLES) {
        raw.skullRole = role;
        raw.applyHeadTransformInPlace(x, y, 0, 0, 0, true);
        if (Number.isNaN(refX)) {
          refX = raw.tmpX as number;
          refY = raw.tmpY as number;
        } else {
          expect(Math.abs((raw.tmpX as number) - refX), `${role}.x`).toBe(0);
          expect(Math.abs((raw.tmpY as number) - refY), `${role}.y`).toBe(0);
        }
      }
    }

    // 2. End-to-end deformPart with deliberately disjoint boxCx (up to 26 px spread, no squeeze drift!).
    const sharedPts = new Float32Array([380, 220, 392, 231, 412, 225]);
    const endToEndRoles: readonly RigRole[] = [
      Role.EYE_SCLERA,
      Role.EYE_IRIS,
      Role.EYE_PUPIL,
      Role.EYE_HIGHLIGHT_MAIN,
      Role.EYE_HIGHLIGHT_SUB,
      Role.EYE_LASHES_UPPER,
      Role.EYE_LASHES_LOWER,
      Role.EYE_CREASE,
      Role.EYE_GENERIC,
      Role.BROW,
      Role.GLASSES,
      Role.PROP_HEAD,
    ];
    const boxOffsets = [-12, -5, 0, 7, 14];
    let refPositions: number[] | null = null;

    for (let i = 0; i < endToEndRoles.length; i++) {
      const role = endToEndRoles[i];
      const ox = boxOffsets[i % boxOffsets.length];
      const part = makePart(
        role,
        { x: 332 + ox, y: 205, w: 120, h: 33 },
        i % 2 === 0 ? 1 : -1,
        sharedPts
      );
      raw.deformPart(part, params, anchors);
      const live = Array.from(part.deformedPositions);
      if (refPositions === null) {
        refPositions = live;
      } else {
        for (let k = 0; k < live.length; k++) {
          expect(Math.abs(live[k] - refPositions[k]), `${role}[${k}]`).toBe(0);
        }
      }
    }
  });

  it('narrows the far eye, far cheek, far ear, and far cat ear relative to the near side at Ax = ±30°', () => {
    const fixture = RIG_FIXTURES[0];
    const span = resolveSimpleHeadSpan(fixture);
    const x0 = fixture.headPivot[0];
    const y0 = fixture.headPivot[1];
    const out0: [number, number] = [0, 0];
    const out1: [number, number] = [0, 0];

    const measure = (u0: number, u1: number, yaw: number, zL: number) => {
      projectSimpleHeadPoint(x0 + u0 * span, y0, x0, y0, span, yaw, 0, zL, out0);
      projectSimpleHeadPoint(x0 + u1 * span, y0, x0, y0, span, yaw, 0, zL, out1);
      return Math.abs(out1[0] - out0[0]);
    };

    // At Ax = +30° (yaw = +1), L (u > 0) is far and R (u < 0) is near.
    const farEye = measure(0.25, 0.75, 1, simpleHeadLayerDepth(Role.EYE_SCLERA));
    const nearEye = measure(-0.75, -0.25, 1, simpleHeadLayerDepth(Role.EYE_SCLERA));
    expect(farEye).toBeLessThan(nearEye);
    expect(farEye / nearEye).toBeCloseTo(0.6186, 3);

    // At Ax = -30° (yaw = -1), R (u < 0) is far and L (u > 0) is near.
    expect(measure(-0.75, -0.25, -1, simpleHeadLayerDepth(Role.EYE_SCLERA))).toBeCloseTo(farEye, 9);
    expect(measure(0.25, 0.75, -1, simpleHeadLayerDepth(Role.EYE_SCLERA))).toBeCloseTo(nearEye, 9);

    // Far cheek narrower than near cheek
    const farCheek = measure(0.5, 1.08, 1, simpleHeadLayerDepth(Role.FACE_BASE));
    const nearCheek = measure(-1.08, -0.5, 1, simpleHeadLayerDepth(Role.FACE_BASE));
    expect(farCheek).toBeLessThan(nearCheek);

    // End-to-end renderer check: EAR and CAT_EAR have no inverted widening sign
    const params: ParamValues = { ...createDefaultParams(), ParamAngleX: 30 };
    const { raw, anchors } = createRendererHarness(fixture, params);
    const widthOf = (role: RigRole, sideSign: number, u0: number, u1: number) => {
      const xA = x0 + u0 * span;
      const xB = x0 + u1 * span;
      const part = makePart(
        role,
        { x: Math.min(xA, xB), y: y0 - 80, w: Math.abs(xB - xA), h: 40 },
        sideSign,
        new Float32Array([xA, y0 - 60, xB, y0 - 60])
      );
      raw.deformPart(part, params, anchors);
      return Math.abs(part.deformedPositions[2] - part.deformedPositions[0]);
    };

    expect(widthOf(Role.EAR, 1, 1.05, 1.45)).toBeLessThan(widthOf(Role.EAR, -1, -1.45, -1.05));
    expect(widthOf(Role.CAT_EAR, 1, 0.5, 1.1)).toBeLessThan(widthOf(Role.CAT_EAR, -1, -1.1, -0.5));
    expect(widthOf(Role.EYE_SCLERA, 1, 0.25, 0.75)).toBeLessThan(
      widthOf(Role.EYE_SCLERA, -1, -0.75, -0.25)
    );
  });

  it('scales facial shift identically relative to eyeSpan across dafeiyu, ai-mistral, and kuroha', () => {
    const ratios: number[] = [];
    const faceOut: [number, number] = [0, 0];
    const eyeOut: [number, number] = [0, 0];

    for (const fixture of RIG_FIXTURES) {
      const span = resolveSimpleHeadSpan(fixture);
      const [x0, y0] = fixture.headPivot;
      projectSimpleHeadPoint(
        x0,
        y0,
        x0,
        y0,
        span,
        1,
        0,
        simpleHeadLayerDepth(Role.FACE_BASE),
        faceOut
      );
      projectSimpleHeadPoint(
        x0,
        y0,
        x0,
        y0,
        span,
        1,
        0,
        simpleHeadLayerDepth(Role.EYE_SCLERA),
        eyeOut
      );
      ratios.push((eyeOut[0] - faceOut[0]) / span);
    }

    expect(ratios[0]).toBeCloseTo(0.24 * Math.sin(0.5), 10);
    expect(ratios[1]).toBeCloseTo(ratios[0], 10);
    expect(ratios[2]).toBeCloseTo(ratios[0], 10);
  });

  it('keeps collar pinned, headPivot C^0 continuous, upper-neck roll lag at 0°, body angles active, and chin-neck overlap positive at Ay = ±30°', () => {
    for (const fixture of RIG_FIXTURES) {
      // Combined head + body tilt
      const params: ParamValues = {
        ...createDefaultParams(),
        ParamAngleX: 30,
        ParamAngleY: 30,
        ParamAngleZ: 30,
        ParamBodyAngleX: 10,
        ParamBodyAngleY: -6,
        ParamBodyAngleZ: 20,
      };
      const { raw } = createRendererHarness(fixture, params);
      const collarY = raw.fNeckCollarY as number;
      const neckSpan = raw.fNeckSpan as number;
      const neckX = fixture.neckPivot[0];

      // 1. Collar-body gap === 0.00 px
      raw.applyNeckDeformInPlace(neckX, collarY);
      const neckCollarX = raw.tmpX as number;
      const neckCollarY = raw.tmpY as number;
      raw.evalBodyPointInPlace(neckX, collarY, 1.0, true);
      expect(Math.hypot(neckCollarX - raw.tmpX, neckCollarY - raw.tmpY)).toBe(0);

      // 2. ParamBodyAngleX/Y/Z remain active and move the collar away from rest
      expect(Math.hypot(neckCollarX - neckX, neckCollarY - collarY)).toBeGreaterThan(2);

      // 3. C^0 continuity across overTab = 0 (neckT = 1)
      const eps = 1e-4;
      raw.applyNeckDeformInPlace(neckX + 12, collarY - neckSpan * (1 - eps));
      const xBelow = raw.tmpX as number;
      const yBelow = raw.tmpY as number;
      raw.applyNeckDeformInPlace(neckX + 12, collarY - neckSpan * (1 + eps));
      expect(Math.hypot(raw.tmpX - xBelow, raw.tmpY - yBelow)).toBeLessThan(0.05);

      // 4. Upper-neck roll tracks the curvature-bounded cap at Az = ±30° (overTab = 0.4)
      for (const az of [-30, 30]) {
        const rollParams: ParamValues = {
          ...createDefaultParams(),
          ParamAngleZ: az,
          ParamBodyAngleZ: 15,
        };
        const r = createRendererHarness(fixture, rollParams).raw;
        const topY = (r.fNeckCollarY as number) - (r.fNeckSpan as number) * 1.4;
        r.applyNeckDeformInPlace(neckX, topY);
        const ax = r.tmpX as number;
        const ay = r.tmpY as number;
        r.applyNeckDeformInPlace(neckX + 20, topY);
        const neckRoll = Math.atan2((r.tmpY as number) - ay, (r.tmpX as number) - ax);
        const headOwnRoll = r.fHeadOwnRoll as number;
        const cap = Math.min(Math.abs(headOwnRoll), 0.18 * ((r.fNeckSpan as number) / 24));
        const expectedTotalRoll = (r.fBodyRollAtHead as number) + (headOwnRoll < 0 ? -cap : cap);
        expect(Math.abs(neckRoll - expectedTotalRoll), `${fixture.name} Az=${az}`).toBeLessThan(
          1e-9
        );
      }

      // 5. Vertical chin-neck overlap at Ay = ±30° (zero gap opens)
      for (const ayDeg of [-30, 30]) {
        const pitchParams: ParamValues = { ...createDefaultParams(), ParamAngleY: ayDeg };
        const p = createRendererHarness(fixture, pitchParams);
        const faceChin = makePart(
          Role.FACE_BASE,
          {
            x: fixture.headPivot[0] - 40,
            y: fixture.bodyTopY,
            w: 80,
            h: fixture.faceBottomY - fixture.bodyTopY,
          },
          0,
          new Float32Array([fixture.headPivot[0], fixture.faceBottomY])
        );
        p.raw.deformPart(faceChin, pitchParams, p.anchors);
        const liveChinY = faceChin.deformedPositions[1];
        p.raw.applyNeckDeformInPlace(fixture.neckPivot[0], fixture.bodyTopY);
        const liveBodyTopY = p.raw.tmpY as number;
        expect(
          liveChinY - liveBodyTopY,
          `${fixture.name} Ay=${ayDeg} chin should remain below body_inner top`
        ).toBeGreaterThan(10);
      }
    }
  });

  it('keeps collarPinned neck, faceTurn rigs, and head9Axis (parallaxScale = 0) completely untouched', () => {
    const fixture = RIG_FIXTURES[0];
    const params: ParamValues = {
      ...createDefaultParams(),
      ParamAngleX: 28,
      ParamAngleY: -18,
      ParamAngleZ: 30,
      ParamBodyAngleZ: 15,
    };

    // 1. fCollarPinned branch retains original localBend = fNeckRoll * smoothW + fAzRad * 0.36 * overTab
    const pinned = createRendererHarness(fixture, params, { collarTop: 0.31 }).raw;
    const pinnedTopY = (pinned.fNeckCollarY as number) - (pinned.fNeckSpan as number) * 1.4;
    pinned.applyNeckDeformInPlace(fixture.neckPivot[0], pinnedTopY);
    const px = pinned.tmpX as number;
    const py = pinned.tmpY as number;
    pinned.applyNeckDeformInPlace(fixture.neckPivot[0] + 20, pinnedTopY);
    const pinnedRoll = Math.atan2((pinned.tmpY as number) - py, (pinned.tmpX as number) - px);
    const expectedPinned =
      (pinned.fLiveBodyRollAtNeck as number) +
      (pinned.fNeckRoll as number) +
      (pinned.fAzRad as number) * 0.36 * 0.4;
    expect(pinnedRoll).toBeCloseTo(expectedPinned, 9);

    // 2. faceTurn rigs retain original upper-neck roll too (0.00 px change on langcore/ai-gemini)
    const faceTurn = createRendererHarness(fixture, params, { faceTurn: true }).raw;
    expect(faceTurn.skull.active).toBe(true);
    const ftTopY = (faceTurn.fNeckCollarY as number) - (faceTurn.fNeckSpan as number) * 1.4;
    faceTurn.applyNeckDeformInPlace(fixture.neckPivot[0], ftTopY);
    const fx = faceTurn.tmpX as number;
    const fy = faceTurn.tmpY as number;
    faceTurn.applyNeckDeformInPlace(fixture.neckPivot[0] + 20, ftTopY);
    const ftRoll = Math.atan2((faceTurn.tmpY as number) - fy, (faceTurn.tmpX as number) - fx);
    const expectedFt = (faceTurn.fNeckRoll as number) + (faceTurn.fAzRad as number) * 0.36 * 0.4;
    expect(ftRoll).toBeCloseTo(expectedFt, 9);

    // 3. head9Axis with parallaxScale = 0 produces 0.00 px shift on ParamAngleX/Y
    const h9Params: ParamValues = { ...createDefaultParams(), ParamAngleX: 30, ParamAngleY: -30 };
    const h9 = createRendererHarness(fixture, h9Params, { head9AxisParallax: 0 });
    expect(Math.abs(h9.raw.fTurnX)).toBe(0);
    expect(Math.abs(h9.raw.fTurnY)).toBe(0);
    const h9Part = makePart(
      Role.EYE_SCLERA,
      { x: 450, y: 215, w: 40, h: 30 },
      1,
      new Float32Array([455, 225, 485, 235])
    );
    h9.raw.deformPart(h9Part, h9Params, h9.anchors);
    // Relative to the live neck-carried head pivot, zero parallax produces exact 0.00 px local shift.
    const neckDx = (h9.raw.fLiveHeadPivotX as number) - fixture.headPivot[0];
    const neckDy = (h9.raw.fLiveHeadPivotY as number) - fixture.headPivot[1];
    expect(h9Part.deformedPositions[0] - neckDx).toBeCloseTo(h9Part.basePositions[0], 4);
    expect(h9Part.deformedPositions[1] - neckDy).toBeCloseTo(h9Part.basePositions[1], 4);
    expect(h9Part.deformedPositions[2] - neckDx).toBeCloseTo(h9Part.basePositions[2], 4);
    expect(h9Part.deformedPositions[3] - neckDy).toBeCloseTo(h9Part.basePositions[3], 4);

    // 4. frontHairUnified on non-faceTurn rigs places overlapping bangs and side locks identically
    const fh = createRendererHarness(fixture, params, { frontHairUnified: true });
    const pt = new Float32Array([460, 220]);
    const bangs = makePart(Role.HAIR_BANGS, { x: 400, y: 180, w: 100, h: 120 }, 0, pt);
    const side = makePart(Role.HAIR_SIDE, { x: 440, y: 180, w: 60, h: 180 }, 1, pt);
    fh.raw.deformPart(bangs, params, fh.anchors);
    fh.raw.deformPart(side, params, fh.anchors);
    expect(Array.from(bangs.deformedPositions)).toEqual(Array.from(side.deformedPositions));
  });

  it('keeps compact-neck Jacobian positive, C^1 across neckT=1, and tucks the far-cheek backing tab inside face_base', () => {
    const compact = RIG_FIXTURES[1]; // ai-mistral: hits fNeckSpan = 24 clamp with wide neck_shadow
    const neckX = compact.neckPivot[0];
    const eps = 1e-3;

    // 1. Positive Jacobian determinant across fNeckSpan=24, |lx| <= 80, Ay in [-30, 30], Az in [-30, 30]
    let minDet = Infinity;
    for (const ax of [-30, 0, 30]) {
      for (const ay of [-30, 0, 30]) {
        for (const az of [-30, 30]) {
          const { raw } = createRendererHarness(compact, {
            ...createDefaultParams(),
            ParamAngleX: ax,
            ParamAngleY: ay,
            ParamAngleZ: az,
          });
          expect(raw.fNeckSpan).toBe(24);
          const collarY = raw.fNeckCollarY as number;
          for (const t of [0.2, 0.5, 0.7, 1.0, 1.2, 1.38]) {
            const y = collarY - t * 24;
            for (const lx of [-80, -40, 0, 40, 80]) {
              const x = neckX + lx;
              raw.applyNeckDeformInPlace(x - eps, y);
              const x0 = raw.tmpX as number;
              const y0 = raw.tmpY as number;
              raw.applyNeckDeformInPlace(x + eps, y);
              const dxdx = ((raw.tmpX as number) - x0) / (2 * eps);
              const dydx = ((raw.tmpY as number) - y0) / (2 * eps);
              raw.applyNeckDeformInPlace(x, y - eps);
              const x1 = raw.tmpX as number;
              const y1 = raw.tmpY as number;
              raw.applyNeckDeformInPlace(x, y + eps);
              const dxdy = ((raw.tmpX as number) - x1) / (2 * eps);
              const dydy = ((raw.tmpY as number) - y1) / (2 * eps);
              const det = dxdx * dydy - dydx * dxdy;
              minDet = Math.min(minDet, det);
              expect(det, `Ax=${ax} Ay=${ay} Az=${az} t=${t} lx=${lx}`).toBeGreaterThan(0);
            }
          }
        }
      }
    }
    expect(minDet).toBeGreaterThan(0.15);

    // 2. C^1 slope continuity across neckT = 1.0
    const { raw: rollRaw } = createRendererHarness(compact, {
      ...createDefaultParams(),
      ParamAngleZ: 30,
    });
    const cy = rollRaw.fNeckCollarY as number;
    const ns = rollRaw.fNeckSpan as number;
    const dY = (t: number) => {
      rollRaw.applyNeckDeformInPlace(neckX + 40, cy - (t - eps) * ns);
      const yA = rollRaw.tmpY as number;
      rollRaw.applyNeckDeformInPlace(neckX + 40, cy - (t + eps) * ns);
      return ((rollRaw.tmpY as number) - yA) / (2 * eps * ns);
    };
    expect(Math.abs(dY(1 - 0.01) - dY(1 + 0.01))).toBeLessThan(0.05);

    // 3. Far-cheek backing tab (overTab > 0) stays behind face_base's turned far edge
    for (const ax of [-30, 30]) {
      const { raw } = createRendererHarness(compact, {
        ...createDefaultParams(),
        ParamAngleX: ax,
      });
      const farFaceX = ax > 0 ? 523 + 127 : 523;
      const farNsX = ax > 0 ? 539 + 106 : 539;
      raw.skullRole = Role.FACE_BASE;
      raw.applyHeadTransformInPlace(farFaceX, 261, 0, 0, 0);
      const liveFaceX = raw.tmpX as number;
      raw.applyNeckDeformInPlace(farNsX + (ax / 30) * 4.5, 261);
      const liveNsX = raw.tmpX as number;
      const clearance = ax > 0 ? liveFaceX - liveNsX : liveNsX - liveFaceX;
      expect(clearance, `Ax=${ax}`).toBeGreaterThan(2);
    }
  });

  it('guards non-finite yaw/pitch, refreshes hoisted eyeSpan cache, handles skirt C^1 hem, and hairKeyforms edge cases', () => {
    const out: [number, number] = [0, 0];
    const restOut: [number, number] = [0, 0];
    projectSimpleHeadPoint(480, 260, 432, 314, 79.4, NaN, Infinity, 0.24, out);
    projectSimpleHeadPoint(480, 260, 432, 314, 79.4, 0, 0, 0.24, restOut);
    expect(out).toEqual(restOut);

    // Cache invalidates if eye centers change (even with in-place array mutation)
    const mutable = {
      eyeLCenter: [480, 230] as [number, number],
      eyeRCenter: [400, 230] as [number, number],
    };
    expect(resolveSimpleHeadSpan(mutable)).toBeCloseTo(80, 10);
    mutable.eyeLCenter[0] = 450;
    expect(resolveSimpleHeadSpan(mutable)).toBeCloseTo(50, 10);

    // Skirt svRaw > 1 continuation matches C^1 derivative of cubic Bezier at sv = 1 (zero breath flare)
    const fixture = RIG_FIXTURES[0];
    const skirtParams: ParamValues = {
      ...createDefaultParams(),
      ParamSkirtSway: 0.7,
      ParamSkirtSway2: 0.4,
      ParamBreath: 0,
    };
    const { raw, anchors } = createRendererHarness(fixture, skirtParams);
    raw.hasSkirtSway2 = true;
    const skirtAnchors = {
      ...anchors,
      hasSkirtBounds: true,
      skirtX: 300,
      skirtY: 500,
      skirtW: 200,
      skirtH: 200,
    };
    raw.prepareFrameKinematics(skirtParams, raw.manifest, skirtAnchors, 0, true);
    const eps = 1e-4;
    const sampleSkirt = (su: number, svRaw: number) => {
      const x = skirtAnchors.skirtX + su * skirtAnchors.skirtW;
      const y = skirtAnchors.skirtY + svRaw * skirtAnchors.skirtH;
      const part = makePart(
        Role.CLOTH_SWAY,
        {
          x: skirtAnchors.skirtX,
          y: skirtAnchors.skirtY,
          w: skirtAnchors.skirtW,
          h: skirtAnchors.skirtH * 1.5,
        },
        0,
        new Float32Array([x, y])
      );
      raw.deformPart(part, skirtParams, skirtAnchors);
      return [part.deformedPositions[0] - x, part.deformedPositions[1] - y];
    };
    const su = 0.75;
    const dBelow = sampleSkirt(su, 1 - eps);
    const d1 = sampleSkirt(su, 1);
    const dAbove = sampleSkirt(su, 1 + eps);
    const slopeBelowX = (d1[0] - dBelow[0]) / eps;
    const slopeBelowY = (d1[1] - dBelow[1]) / eps;
    const slopeAboveX = (dAbove[0] - d1[0]) / eps;
    const slopeAboveY = (dAbove[1] - d1[1]) / eps;
    expect(Math.abs(slopeAboveX - slopeBelowX)).toBeLessThan(0.5);
    expect(Math.abs(slopeAboveY - slopeBelowY)).toBeLessThan(0.5);

    // hairKeyforms: onLimb at u = 0 avoids Math.sign(0) jump, and subnormal upKeep stays finite
    const h0 = { du: 0, dv: 0 };
    const hPos = { du: 0, dv: 0 };
    hairKeyformOffset(HAIR_KEYFORMS.side, 0, 0.2, 1, 0, h0, true);
    hairKeyformOffset(HAIR_KEYFORMS.side, 1e-6, 0.2, 1, 0, hPos, true);
    expect(h0.du).toBeGreaterThan(0.5);
    expect(h0.du).toBeCloseTo(hPos.du, 5);

    const hSub = { du: 0, dv: 0 };
    const hZero = { du: 0, dv: 0 };
    hairKeyformOffset(HAIR_KEYFORMS.side, 0.8, 0.6, 1, 1, hSub, false, true, 1e-320);
    hairKeyformOffset(HAIR_KEYFORMS.side, 0.8, 0.6, 1, 1, hZero, false, true, 0);
    expect(Number.isFinite(hSub.du)).toBe(true);
    expect(Number.isFinite(hSub.dv)).toBe(true);
    expect(Math.abs(hSub.du)).toBeLessThan(10);
    expect(Number.isFinite(hZero.du)).toBe(true);
  });

  it('deletes pending GL handles on mid-part load throw and clears getManifest() on context loss', async () => {
    const deleted = { tex: 0, buf: 0, vao: 0 };
    let bufferCalls = 0;
    const listeners = new Map<string, (e: { preventDefault: () => void }) => void>();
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
      enable() {},
      disable() {},
      blendFunc() {},
      colorMask() {},
      pixelStorei() {},
      activeTexture() {},
      bindTexture() {},
      texParameteri() {},
      texParameterf() {},
      texImage2D() {},
      generateMipmap() {},
      bindVertexArray() {},
      bindBuffer() {},
      bufferData() {},
      enableVertexAttribArray() {},
      vertexAttribPointer() {},
      createTexture: () => ({ kind: 'tex' }),
      createBuffer: () => {
        bufferCalls++;
        if (bufferCalls === 3) throw new Error('OOM buffer');
        return { kind: 'buf', id: bufferCalls };
      },
      createVertexArray: () => ({ kind: 'vao' }),
      deleteTexture: () => {
        deleted.tex++;
      },
      deleteBuffer: () => {
        deleted.buf++;
      },
      deleteVertexArray: () => {
        deleted.vao++;
      },
      isContextLost: () => false,
    };
    const canvas = {
      width: 512,
      height: 512,
      clientWidth: 512,
      clientHeight: 512,
      getContext: () => gl,
      addEventListener(name: string, fn: (e: { preventDefault: () => void }) => void) {
        listeners.set(name, fn);
      },
      removeEventListener() {},
      ownerDocument: { defaultView: { devicePixelRatio: 1 } },
    } as unknown as HTMLCanvasElement;
    const renderer = new Live2DWebGLRenderer(canvas, {
      loadImage: async () =>
        ({ width: 16, height: 16, naturalWidth: 16, naturalHeight: 16 }) as HTMLImageElement,
    });
    const manifest = parseRigManifest(
      {
        schema: 2,
        modelName: 'test',
        version: '1.0.0',
        canvasWidth: 512,
        canvasHeight: 512,
        headPivot: [256, 200],
        neckPivot: [256, 250],
        eyeLCenter: [290, 160],
        eyeRCenter: [222, 160],
        mouthCenter: [256, 190],
        bust: false,
        parts: [
          {
            id: 'face_base',
            name: 'face_base',
            group: 'face',
            role: Role.FACE_BASE,
            zIndex: 1,
            pivot: [256, 200],
            meshCols: 2,
            meshRows: 2,
            src: './parts/face_base.png',
            bounds: { x: 200, y: 120, w: 112, h: 120 },
            visible: true,
            opacity: 1,
          },
        ],
      },
      'test' as never
    );
    await expect(renderer.loadRig(manifest)).rejects.toThrow('OOM buffer');
    expect(deleted.tex).toBe(1);
    expect(deleted.buf).toBe(2);

    // Context loss clears renderer.getManifest()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- checking context-lost cleanup
    (renderer as any).manifest = manifest;
    expect(renderer.getManifest()).not.toBeNull();
    listeners.get('webglcontextlost')?.({ preventDefault() {} });
    expect(renderer.getManifest()).toBeNull();
  });
});
