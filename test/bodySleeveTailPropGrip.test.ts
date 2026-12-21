import { describe, expect, it } from 'vitest';
import { parseRigManifest } from '../src/characters/parseRig.ts';
import { sampleGridInto, type GripGridMesh } from '../src/engine/gripBinding.ts';
import {
  computeTailSpineSet,
  selectTailSpine,
  type AnchorPartLike,
} from '../src/engine/rigAnchors.ts';
import { declaredRole, resolveRole, Role, roleFromName } from '../src/engine/rigRoles.ts';
import { Live2DWebGLRenderer } from '../src/engine/webglRenderer.ts';
import { createDefaultRenderOptions } from '../src/sdk/player.ts';
import {
  createDefaultParams,
  type CharacterId,
  type CharacterRenderConfig,
  type RenderOptions,
} from '../src/types/live2d.ts';

const PACK_ID = 'body-sleeve-tail-prop-grip-test' as CharacterId;

const BASE_RENDER_CFG: CharacterRenderConfig = {
  bangsShadow: { alpha: 0.2, offsetY: 6 },
};

const DUMMY_IMAGE = {
  naturalWidth: 16,
  naturalHeight: 16,
  width: 16,
  height: 16,
} as unknown as HTMLImageElement;

function createMockWebGL2Canvas(): HTMLCanvasElement {
  const glStub = new Proxy(
    {
      drawingBufferWidth: 1024,
      drawingBufferHeight: 1536,
      getShaderParameter: () => true,
      getProgramParameter: () => true,
      getShaderInfoLog: () => '',
      getProgramInfoLog: () => '',
      createShader: () => ({}),
      createProgram: () => ({}),
      createTexture: () => ({}),
      createBuffer: () => ({}),
      createVertexArray: () => ({}),
      createFramebuffer: () => ({}),
      getUniformLocation: () => ({}),
      getAttribLocation: () => 0,
      getExtension: () => null,
      getParameter: () => 4096,
    } as Record<string, unknown>,
    {
      get(target, prop) {
        if (prop in target) return target[prop as string];
        if (typeof prop === 'string' && prop === prop.toUpperCase()) return 1;
        return () => undefined;
      },
    }
  );
  return {
    width: 1024,
    height: 1536,
    clientWidth: 1024,
    clientHeight: 1536,
    ownerDocument: { defaultView: { devicePixelRatio: 1 } },
    getContext: (type: string) => (type === 'webgl2' ? glStub : null),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    getBoundingClientRect: () => ({ width: 1024, height: 1536, left: 0, top: 0 }),
  } as unknown as HTMLCanvasElement;
}

function makeRenderer(): Live2DWebGLRenderer {
  return new Live2DWebGLRenderer(createMockWebGL2Canvas(), {
    loadImage: async () => DUMMY_IMAGE,
  });
}

function makeRawPart(id: string, zIndex: number, extra: Record<string, unknown> = {}) {
  return {
    id,
    name: id,
    group: 'body',
    zIndex,
    pivot: [512, 620],
    meshCols: 4,
    meshRows: 4,
    src: `./parts/${id}.png`,
    bounds: { x: 400, y: 560, w: 224, h: 280 },
    visible: true,
    opacity: 1,
    ...extra,
  };
}

function makeRawRig(parts: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}) {
  return {
    schema: 2,
    modelName: 'BodySleeveTailPropGripRig',
    version: '1.0.0',
    canvasWidth: 1024,
    canvasHeight: 1536,
    headPivot: [512, 420],
    neckPivot: [512, 520],
    eyeLCenter: [576, 360],
    eyeRCenter: [448, 360],
    mouthCenter: [512, 430],
    bust: false,
    parts: [
      makeRawPart('body_inner', 10, {
        group: 'body',
        role: 'body_inner',
        pivot: [512, 660],
        bounds: { x: 380, y: 520, w: 264, h: 420 },
      }),
      makeRawPart('face_base', 20, {
        group: 'face',
        role: 'face_base',
        pivot: [512, 420],
        bounds: { x: 380, y: 260, w: 264, h: 260 },
      }),
      ...parts,
    ],
    ...extra,
  };
}

function samplePartAt(
  renderer: Live2DWebGLRenderer,
  partId: string,
  bounds: { x: number; y: number; w: number; h: number },
  px: number,
  py: number
): [number, number] {
  const base = renderer.getPartBasePositions(partId);
  const deformed = renderer.getPartDeformedPositions(partId);
  expect(base, `base positions for ${partId}`).not.toBeNull();
  expect(deformed, `deformed positions for ${partId}`).not.toBeNull();
  const uSet = new Set<number>();
  const vSet = new Set<number>();
  for (let i = 0; i < base!.length; i += 2) {
    uSet.add(Number(((base![i] - bounds.x) / bounds.w).toFixed(6)));
    vSet.add(Number(((base![i + 1] - bounds.y) / bounds.h).toFixed(6)));
  }
  const uBreaks = [...uSet].sort((a, b) => a - b);
  const vBreaks = [...vSet].sort((a, b) => a - b);
  const mesh: GripGridMesh = {
    positions: deformed!,
    cols: uBreaks.length - 1,
    rows: vBreaks.length - 1,
    uBreaks,
    vBreaks,
    x: bounds.x,
    y: bounds.y,
    w: bounds.w,
    h: bounds.h,
  };
  const out = new Float32Array(2);
  sampleGridInto(mesh, px, py, out);
  return [out[0], out[1]];
}

function makeTailAnchorPart(
  id: string,
  sideSign: number,
  bounds: { x: number; y: number; w: number; h: number },
  rootX: number,
  rootY: number,
  visible = true
): AnchorPartLike {
  return {
    role: Role.WHALE_TAIL,
    sideSign,
    rootX,
    rootY,
    meta: {
      id,
      side: sideSign > 0 ? 'L' : sideSign < 0 ? 'R' : 'C',
      visible,
      bounds,
    },
  };
}

function renderOpts(timeSec = 0): RenderOptions {
  return createDefaultRenderOptions({ timeSec, head9AxisEnabled: false });
}

describe('Draped sleeves and followBody damping', () => {
  it('un-gates declarative parts[].drape on non-bodice rigs with exact 0.00 px offset at t=0, sway=0', async () => {
    const bounds = { x: 600, y: 560, w: 120, h: 280 };
    const manifest = parseRigManifest(
      makeRawRig([
        makeRawPart('arm_L', 30, {
          role: 'arm_limb',
          side: 'L',
          pivot: [610, 580],
          bounds,
          drape: { cols: 1, rows: 1, weights: [0, 0, 1, 1], amp: 28 },
        }),
        makeRawPart('sleeve_L_zero', 31, {
          role: 'arm_limb',
          side: 'L',
          pivot: [610, 580],
          bounds,
          drape: { cols: 1, rows: 1, weights: [0, 0, 1, 1], amp: 0 },
        }),
      ]),
      PACK_ID
    );

    const renderer = makeRenderer();
    try {
      await renderer.loadRig(manifest, BASE_RENDER_CFG);
      // Precomputed drapeWeights exist even without renderConfig.bodice
      const raw = renderer as unknown as {
        partMap: Map<string, { drapeWeights: Float32Array | null }>;
      };
      expect(raw.partMap.get('arm_L')?.drapeWeights).not.toBeNull();

      // At t = 0 and sway = 0, amp=28 and amp=0 must be bit-identical (0.00 px drape offset)
      const rest = createDefaultParams();
      renderer.render(rest, renderOpts(0));
      const posAmp = renderer.getPartDeformedPositions('arm_L')!;
      const posZero = renderer.getPartDeformedPositions('sleeve_L_zero')!;
      for (let i = 0; i < posAmp.length; i++) {
        expect(Math.abs(posAmp[i] - posZero[i])).toBe(0);
      }

      // Under large sway, drapeDrive decelerates smoothly (< linear input * amp * w)
      renderer.render({ ...rest, ParamRibbonSway: 1.5, ParamSkirtSway: 1.0 }, renderOpts(0));
      const hemPos = samplePartAt(renderer, 'arm_L', bounds, 660, 840);
      const zeroHemPos = samplePartAt(renderer, 'sleeve_L_zero', bounds, 660, 840);
      const weights = raw.partMap.get('arm_L')!.drapeWeights!;
      const bottomDrapeW = weights[weights.length - 1];
      const rawInput = 1.5 * 0.8 + 1.0 * 0.35; // 1.55 > 0.42
      const linearDx = rawInput * 28 * bottomDrapeW;
      const actualDx = Math.abs(hemPos[0] - zeroHemPos[0]);
      expect(actualDx).toBeGreaterThan(10);
      expect(actualDx).toBeLessThan(linearDx * 0.7);
    } finally {
      renderer.dispose();
    }
  });

  it('auto-synthesizes below-elbow drapeWeights for ARM_LIMB isBackLayer and executes drape path end-to-end', async () => {
    const armBounds = { x: 600, y: 560, w: 120, h: 280 };
    const sleeveBounds = { x: 590, y: 560, w: 160, h: 320 };
    const manifest = parseRigManifest(
      makeRawRig([
        makeRawPart('arm_L', 30, {
          role: 'arm_limb',
          side: 'L',
          pivot: [610, 580],
          bounds: armBounds,
        }),
        makeRawPart('sleeve_L_back', 28, {
          role: 'arm_limb',
          side: 'L',
          pivot: [610, 580],
          bounds: sleeveBounds,
          meshCols: 4,
          meshRows: 8,
        }),
      ]),
      PACK_ID
    );

    const renderer = makeRenderer();
    try {
      await renderer.loadRig(manifest, BASE_RENDER_CFG);
      const raw = renderer as unknown as {
        partMap: Map<string, { drapeWeights: Float32Array | null; basePositions: Float32Array }>;
      };
      const sleeve = raw.partMap.get('sleeve_L_back')!;
      expect(sleeve.drapeWeights).not.toBeNull();
      expect(raw.partMap.get('arm_L')?.drapeWeights).toBeNull();

      // Verify exact below-elbow weight profile: 0 above elbowY, 1 at bottom hem
      const elbowY = Math.max(
        sleeveBounds.y + 0.22 * sleeveBounds.h,
        armBounds.y + 0.42 * armBounds.h
      );
      let topChecked = 0;
      let bottomChecked = 0;
      for (let i = 0; i < sleeve.drapeWeights!.length; i++) {
        const by0 = sleeve.basePositions[i * 2 + 1];
        const w = sleeve.drapeWeights![i];
        if (by0 <= elbowY) {
          expect(w).toBe(0);
          topChecked++;
        } else if (Math.abs(by0 - (sleeveBounds.y + sleeveBounds.h)) < 1e-3) {
          expect(w).toBeCloseTo(1, 5);
          bottomChecked++;
        }
      }
      expect(topChecked).toBeGreaterThan(0);
      expect(bottomChecked).toBeGreaterThan(0);

      // End-to-end execution check [D14.4]: under arm swing, top seam (above elbowY) stays locked
      // to arm_L with 0.00 px slip while bottom hem swings via drapeOffset (default amp=26)
      renderer.render({ ...createDefaultParams(), ParamArmL: 0.7 }, renderOpts(0));
      const armTop = samplePartAt(renderer, 'arm_L', armBounds, 620, 560);
      const sleeveTop = samplePartAt(renderer, 'sleeve_L_back', sleeveBounds, 620, 560);
      expect(Math.hypot(sleeveTop[0] - armTop[0], sleeveTop[1] - armTop[1])).toBeLessThan(1e-3);

      // Compare bottom hem against non-drape arm at the same y=840 under pure ribbon sway:
      // drape path produces ~drapeDrive(0.72)*26 > 15px, whereas non-drape is 0.9*9.5 = 8.55px.
      renderer.render({ ...createDefaultParams(), ParamRibbonSway: 0.9 }, renderOpts(0));
      const restRendererPos = samplePartAt(renderer, 'sleeve_L_back', sleeveBounds, 670, 880);
      renderer.render(createDefaultParams(), renderOpts(0));
      const hemRest = samplePartAt(renderer, 'sleeve_L_back', sleeveBounds, 670, 880);
      expect(Math.abs(restRendererPos[0] - hemRest[0])).toBeGreaterThan(14);

      // updatePartGeometry refreshes auto-drapeWeights for resized bounds
      const shiftedBounds = { x: 590, y: 700, w: 160, h: 200 };
      const weightsBefore = Float32Array.from(sleeve.drapeWeights!);
      renderer.updatePartGeometry('sleeve_L_back', shiftedBounds, [610, 710]);
      const weightsAfter = sleeve.drapeWeights!;
      // Since armTopY is still 560, elbowY=max(744, 677.6)=744, weights should differ from before
      let diffCount = 0;
      for (let i = 0; i < weightsBefore.length; i++) {
        if (Math.abs(weightsBefore[i] - weightsAfter[i]) > 1e-3) diffCount++;
      }
      expect(diffCount).toBeGreaterThan(0);
    } finally {
      renderer.dispose();
    }
  });

  it('damps ParamRibbonSway and skirtTurn leaks by (1 - followBody) on ARM_LIMB', async () => {
    const bounds = { x: 600, y: 560, w: 120, h: 280 };
    const manifest = parseRigManifest(
      makeRawRig([
        makeRawPart('arm_L', 30, {
          role: 'arm_limb',
          side: 'L',
          pivot: [610, 580],
          bounds,
          followBody: 1,
        }),
        makeRawPart('arm_R', 31, {
          role: 'arm_limb',
          side: 'R',
          pivot: [414, 580],
          bounds: { x: 304, y: 560, w: 120, h: 280 },
          followBody: 0.5,
        }),
      ]),
      PACK_ID
    );

    const renderer = makeRenderer();
    try {
      await renderer.loadRig(manifest, BASE_RENDER_CFG);
      const baseParams = { ...createDefaultParams(), ParamBodyAngleX: 8 };
      renderer.render(baseParams, renderOpts(0));
      const armLBaseline = Float32Array.from(renderer.getPartDeformedPositions('arm_L')!);

      // With followBody=1, neither ParamRibbonSway nor ParamSkirtSway may leak into arm_L
      renderer.render({ ...baseParams, ParamRibbonSway: 1.0, ParamSkirtSway: 1.0 }, renderOpts(0));
      const armLWithSway = renderer.getPartDeformedPositions('arm_L')!;
      for (let i = 0; i < armLBaseline.length; i++) {
        expect(Math.abs(armLWithSway[i] - armLBaseline[i])).toBeLessThan(1e-5);
      }

      // Partial followBody=0.5 damps skirtTurn & ribbon sway relative to followBody=0
      const manifestFree = parseRigManifest(
        makeRawRig([
          makeRawPart('arm_R', 31, {
            role: 'arm_limb',
            side: 'R',
            pivot: [414, 580],
            bounds: { x: 304, y: 560, w: 120, h: 280 },
          }),
        ]),
        'follow-free-test' as CharacterId
      );
      const rendererFree = makeRenderer();
      try {
        await rendererFree.loadRig(manifestFree, BASE_RENDER_CFG);
        const swayOnly = { ...createDefaultParams(), ParamRibbonSway: 0.8, ParamSkirtSway: 0.8 };
        renderer.render(createDefaultParams(), renderOpts(0));
        const rHalfRest = Float32Array.from(renderer.getPartDeformedPositions('arm_R')!);
        renderer.render(swayOnly, renderOpts(0));
        const rHalfSway = renderer.getPartDeformedPositions('arm_R')!;

        rendererFree.render(createDefaultParams(), renderOpts(0));
        const rFreeRest = Float32Array.from(rendererFree.getPartDeformedPositions('arm_R')!);
        rendererFree.render(swayOnly, renderOpts(0));
        const rFreeSway = rendererFree.getPartDeformedPositions('arm_R')!;

        const halfMaxDelta = Math.max(
          ...Array.from(rHalfSway, (v, i) => Math.abs(v - rHalfRest[i]))
        );
        const freeMaxDelta = Math.max(
          ...Array.from(rFreeSway, (v, i) => Math.abs(v - rFreeRest[i]))
        );
        expect(freeMaxDelta).toBeGreaterThan(5);
        expect(halfMaxDelta).toBeLessThan(freeMaxDelta * 0.65);
      } finally {
        rendererFree.dispose();
      }
    } finally {
      renderer.dispose();
    }
  });
});

describe('Declarative role: "tail" alias, visible-only tailSpine, and bilateral radial mode', () => {
  it('maps declarative role: "tail" to Role.WHALE_TAIL without altering roleFromName for *_tail IDs', () => {
    expect(declaredRole({ role: 'tail' })).toEqual({
      role: Role.WHALE_TAIL,
      side: 0,
      borrowed: false,
    });
    expect(declaredRole({ role: 'tail', side: 'L' })).toEqual({
      role: Role.WHALE_TAIL,
      side: 1,
      borrowed: false,
    });
    expect(resolveRole({ id: 'dragon_tail', group: 'body', role: 'tail' })).toEqual({
      role: Role.WHALE_TAIL,
      side: 0,
      borrowed: false,
      named: false,
    });

    // roleFromName must NOT auto-classify arbitrary *_tail names as whale_tail
    expect(roleFromName('cat_tail', 'body').role).toBe(Role.FALLBACK_BODY);
    expect(roleFromName('jacket_back_tail', 'body').role).toBe(Role.FALLBACK_BODY);
    expect(roleFromName('ribbon_tail', 'body').role).toBe(Role.RIBBON);
    expect(roleFromName('dragon_tail', 'body').role).toBe(Role.FALLBACK_BODY);
    expect(roleFromName('tail', 'body').role).toBe(Role.FALLBACK_BODY);

    const manifest = parseRigManifest(
      makeRawRig([
        makeRawPart('dragon_tail', 5, {
          role: 'tail',
          pivot: [512, 760],
          bounds: { x: 140, y: 400, w: 744, h: 720 },
        }),
      ]),
      PACK_ID
    );
    const tailMeta = manifest.parts.find((p) => p.id === 'dragon_tail')!;
    expect(tailMeta.role).toBe(Role.WHALE_TAIL);
    expect(manifest.capabilities.whaleTail).toBe(true);
  });

  it('computes bilateral split from visible tails only and refreshes spines across toggle, geometry update, and cache-hit reload', async () => {
    // Hidden R alt tail must NOT flip bilateral mode when only tail_L is visible
    const tailL = makeTailAnchorPart(
      'tail_L',
      1,
      { x: 520, y: 700, w: 180, h: 160 },
      520,
      720,
      true
    );
    const tailRHidden = makeTailAnchorPart(
      'tail_R',
      -1,
      { x: 300, y: 700, w: 180, h: 160 },
      480,
      720,
      false
    );
    const spines = computeTailSpineSet(
      [tailL, tailRHidden],
      new Map([
        ['tail_L', tailL],
        ['tail_R', tailRHidden],
      ]),
      1024,
      1536
    );
    expect(spines.left).toBeNull();
    expect(spines.right).toBeNull();
    expect(selectTailSpine(spines, 1)).toBe(spines.shared);
    expect(spines.shared.rootX).toBe(520);

    // Renderer lifecycle: toggle visibility, updatePartGeometry, and cache-hit reload
    const manifestA = parseRigManifest(
      makeRawRig([
        makeRawPart('tail_L', 5, {
          role: 'tail',
          side: 'L',
          pivot: [560, 760],
          bounds: { x: 560, y: 720, w: 200, h: 180 },
          visible: true,
        }),
        makeRawPart('tail_R', 6, {
          role: 'tail',
          side: 'R',
          pivot: [464, 760],
          bounds: { x: 264, y: 720, w: 200, h: 180 },
          visible: true,
        }),
      ]),
      'tail-lifecycle-a' as CharacterId
    );
    const manifestB = parseRigManifest(makeRawRig([]), 'tail-lifecycle-b' as CharacterId);

    const renderer = makeRenderer();
    const raw = renderer as unknown as {
      anchors: { tailSpines: ReturnType<typeof computeTailSpineSet> };
    };
    try {
      await renderer.loadRig(manifestA, BASE_RENDER_CFG);
      expect(raw.anchors.tailSpines.left).not.toBeNull();
      expect(raw.anchors.tailSpines.right).not.toBeNull();

      // Hide tail_R -> collapses to single visible spine
      renderer.updatePartState({ tail_R: { visible: false, opacity: 1 } });
      expect(raw.anchors.tailSpines.left).toBeNull();
      expect(raw.anchors.tailSpines.right).toBeNull();

      // Move tail_L via updatePartGeometry -> refreshes tailSpines rootX
      renderer.updatePartGeometry('tail_L', { x: 600, y: 740, w: 200, h: 180 }, [610, 770]);
      expect(raw.anchors.tailSpines.shared.rootX).toBe(610);

      // Hot-swap away and back (cache-hit activateRigEntry with both tails visible in manifestA)
      await renderer.loadRig(manifestB, BASE_RENDER_CFG);
      await renderer.loadRig(manifestA, BASE_RENDER_CFG);
      expect(raw.anchors.tailSpines.left).not.toBeNull();
      expect(raw.anchors.tailSpines.right).not.toBeNull();
    } finally {
      renderer.dispose();
    }
  });

  it('keeps all 4 official unilateral whale_tail shapes in spine mode and activates smooth radial mode on wide bilateral tails', async () => {
    // 4 representative unilateral whale_tail geometries (side fractions 7.9%..16.4%, -minProj/maxProj <= 0.285)
    const unilateralShapes = [
      { name: 'unilateral_7.9pct', bounds: { x: 460, y: 700, w: 400, h: 280 }, root: [491.6, 730] },
      {
        name: 'unilateral_10.4pct',
        bounds: { x: 450, y: 680, w: 380, h: 260 },
        root: [489.5, 720],
      },
      {
        name: 'unilateral_13.7pct',
        bounds: { x: 420, y: 650, w: 360, h: 250 },
        root: [469.3, 710],
      },
      {
        name: 'unilateral_16.4pct',
        bounds: { x: 400, y: 660, w: 340, h: 240 },
        root: [455.8, 705],
      },
    ];
    for (const s of unilateralShapes) {
      const part = makeTailAnchorPart('whale_tail', 0, s.bounds, s.root[0], s.root[1]);
      const set = computeTailSpineSet([part], new Map([['whale_tail', part]]), 1024, 1536);
      expect(set.shared.mode, s.name).toBe('spine');
      expect(set.shared.maxRadius, s.name).toBeGreaterThan(24);
    }

    // Wide wrap-around bilateral tail (50%/50% straddle around root, spLen ~ 0.5px)
    const radialBounds = { x: 137, y: 400, w: 750, h: 722 };
    const rootX = 512;
    const rootY = 761;
    const radialAnchor = makeTailAnchorPart('dragon_tail', 0, radialBounds, rootX, rootY);
    const radialSet = computeTailSpineSet(
      [radialAnchor],
      new Map([['dragon_tail', radialAnchor]]),
      1024,
      1536
    );
    expect(radialSet.shared.mode).toBe('radial');
    expect(radialSet.shared.maxRadius).toBeCloseTo(Math.hypot(375, 361), 1);

    // End-to-end renderer deform for radial tail
    const manifest = parseRigManifest(
      makeRawRig([
        makeRawPart('dragon_tail', 5, {
          role: 'tail',
          pivot: [rootX, rootY],
          bounds: radialBounds,
          meshCols: 4,
          meshRows: 4,
        }),
      ]),
      'radial-tail-test' as CharacterId
    );
    const renderer = makeRenderer();
    try {
      await renderer.loadRig(manifest, BASE_RENDER_CFG);

      // Neutral rest: S=0, bx=0, breath=0.5 -> 0.000 px tail displacement vs body-eval baseline
      const rest = createDefaultParams();
      renderer.render(rest, renderOpts(0));
      const restCenter = samplePartAt(renderer, 'dragon_tail', radialBounds, rootX, rootY);
      const restLeft = samplePartAt(
        renderer,
        'dragon_tail',
        radialBounds,
        radialBounds.x + 20,
        rootY
      );
      const restRight = samplePartAt(
        renderer,
        'dragon_tail',
        radialBounds,
        radialBounds.x + radialBounds.w - 20,
        rootY
      );
      // At rest (bx=0, by=0, bz=0, breath=0.5), x must equal rest x (0.000 px horizontal drift)
      expect(restCenter[0]).toBeCloseTo(rootX, 5);
      expect(restLeft[0]).toBeCloseTo(radialBounds.x + 20, 5);
      expect(restRight[0]).toBeCloseTo(radialBounds.x + radialBounds.w - 20, 5);

      // Strong ParamTailSway: r=0 stays at exact restCenter (0.000 px singularity),
      // while BOTH left/top (proj < 0) and right/bottom tips move substantially!
      renderer.render({ ...rest, ParamTailSway: 1.0 }, renderOpts(0));
      const swayCenter = samplePartAt(renderer, 'dragon_tail', radialBounds, rootX, rootY);
      expect(Math.hypot(swayCenter[0] - restCenter[0], swayCenter[1] - restCenter[1])).toBeLessThan(
        1e-4
      );

      // Check vertices across all 4 quadrants (including proj < 0 relative to nominal spine dir)
      const topTipRest = [rootX, radialBounds.y + 10] as const;
      const topTipSway = samplePartAt(
        renderer,
        'dragon_tail',
        radialBounds,
        topTipRest[0],
        topTipRest[1]
      );
      const leftTipSway = samplePartAt(
        renderer,
        'dragon_tail',
        radialBounds,
        radialBounds.x + 20,
        rootY
      );
      const rightTipSway = samplePartAt(
        renderer,
        'dragon_tail',
        radialBounds,
        radialBounds.x + radialBounds.w - 20,
        rootY
      );
      expect(
        Math.hypot(
          topTipSway[0] - topTipRest[0],
          topTipSway[1] - restCenter[1] + (rootY - topTipRest[1])
        )
      ).toBeGreaterThan(10);
      expect(
        Math.hypot(leftTipSway[0] - restLeft[0], leftTipSway[1] - restLeft[1])
      ).toBeGreaterThan(10);
      expect(
        Math.hypot(rightTipSway[0] - restRight[0], rightTipSway[1] - restRight[1])
      ).toBeGreaterThan(10);
    } finally {
      renderer.dispose();
    }
  });
});

describe('SE(2) rigid 1-pt & 2-hand grip, coherent ungripped PROP_HAND, and idle shouldDeformFrame', () => {
  it('transforms 1-pt mode:rigid PROP_HAND by local target SE(2) frame + bodyShift scale with zero wobble', async () => {
    const armBounds = { x: 580, y: 560, w: 120, h: 260 };
    const propBounds = { x: 600, y: 640, w: 120, h: 160 };
    const gemBounds = { x: 620, y: 660, w: 80, h: 80 };
    const manifest = parseRigManifest(
      makeRawRig([
        makeRawPart('arm_L', 30, {
          role: 'arm_limb',
          side: 'L',
          pivot: [610, 580],
          bounds: armBounds,
        }),
        makeRawPart('prop_hand_sword', 40, {
          role: 'prop_hand',
          side: 'L',
          pivot: [640, 740],
          bounds: propBounds,
          grip: { part: 'arm_L', at: [640, 740], mode: 'rigid' },
        }),
        makeRawPart('prop_hand_gem', 45, {
          role: 'prop_hand',
          side: 'L',
          pivot: [660, 700],
          bounds: gemBounds,
          grip: { part: 'prop_hand_sword', at: [660, 700], mode: 'rigid' },
        }),
      ]),
      'rigid-1pt-se2-test' as CharacterId
    );

    const renderer = makeRenderer();
    try {
      await renderer.loadRig(manifest, BASE_RENDER_CFG);

      // Arm swing rotates arm_L; sword must translate AND rotate rigidly with arm_L (0 stretch, 0 timeSec drift)
      const swingParams = { ...createDefaultParams(), ParamArmL: 0.85 };
      renderer.render(swingParams, renderOpts(0));
      const swordT0 = Float32Array.from(renderer.getPartDeformedPositions('prop_hand_sword')!);
      const armAnchor = samplePartAt(renderer, 'arm_L', armBounds, 640, 740);
      const armProbe = samplePartAt(renderer, 'arm_L', armBounds, 648, 740);
      const swordAnchor = samplePartAt(renderer, 'prop_hand_sword', propBounds, 640, 740);
      const swordProbe = samplePartAt(renderer, 'prop_hand_sword', propBounds, 700, 740);

      // Anchor locked < 1e-3 px
      expect(Math.hypot(swordAnchor[0] - armAnchor[0], swordAnchor[1] - armAnchor[1])).toBeLessThan(
        1e-3
      );

      // Rotation matches arm_L local tangent angle (NOT 0 deg!)
      const armAngle = Math.atan2(armProbe[1] - armAnchor[1], armProbe[0] - armAnchor[0]);
      const swordAngle = Math.atan2(swordProbe[1] - swordAnchor[1], swordProbe[0] - swordAnchor[0]);
      expect(Math.abs(armAngle)).toBeGreaterThan(0.1);
      expect(Math.abs(swordAngle - armAngle)).toBeLessThan(0.01);

      // Unit scale (exact 60 px rest chord length)
      expect(
        Math.hypot(swordProbe[0] - swordAnchor[0], swordProbe[1] - swordAnchor[1])
      ).toBeCloseTo(60, 3);

      // Multi-hop rigid child stays 0.000 px locked to parent sword
      const swordAtGem = samplePartAt(renderer, 'prop_hand_sword', propBounds, 660, 700);
      const gemAtGem = samplePartAt(renderer, 'prop_hand_gem', gemBounds, 660, 700);
      expect(Math.hypot(gemAtGem[0] - swordAtGem[0], gemAtGem[1] - swordAtGem[1])).toBeLessThan(
        1e-3
      );

      // Zero timeSec wobble
      renderer.render(swingParams, renderOpts(4.2));
      const swordT4 = renderer.getPartDeformedPositions('prop_hand_sword')!;
      for (let i = 0; i < swordT0.length; i++) {
        expect(Math.abs(swordT4[i] - swordT0[i])).toBeLessThan(1e-5);
      }

      // ParamBodyPosZ lean scales sword by bodyShift.project(...) (no ~13% shrink!)
      renderer.render({ ...createDefaultParams(), ParamBodyPosZ: 1.0 }, renderOpts(0));
      const leanAnchor = samplePartAt(renderer, 'prop_hand_sword', propBounds, 640, 740);
      const leanProbe = samplePartAt(renderer, 'prop_hand_sword', propBounds, 700, 740);
      const leanLen = Math.hypot(leanProbe[0] - leanAnchor[0], leanProbe[1] - leanAnchor[1]);
      expect(leanLen).toBeGreaterThan(60 * 1.05);
      expect(leanLen).toBeLessThan(60 * 1.2);
    } finally {
      renderer.dispose();
    }
  });

  it('applies unit-scale SE(2) + bodyShift scale + 1-hand fallback on 2-hand PROP_HAND while keeping similarity on non-PROP_HAND', async () => {
    const armLBounds = { x: 560, y: 560, w: 120, h: 260 };
    const armRBounds = { x: 344, y: 560, w: 120, h: 260 };
    const staffBounds = { x: 380, y: 680, w: 264, h: 100 };
    const ax1 = 600;
    const ay1 = 730;
    const ax2 = 424;
    const ay2 = 730;

    const manifest = parseRigManifest(
      makeRawRig([
        makeRawPart('arm_L', 30, {
          role: 'arm_limb',
          side: 'L',
          pivot: [580, 580],
          bounds: armLBounds,
        }),
        makeRawPart('arm_R', 31, {
          role: 'arm_limb',
          side: 'R',
          pivot: [444, 580],
          bounds: armRBounds,
        }),
        makeRawPart('prop_hand_staff', 40, {
          role: 'prop_hand',
          side: 'C',
          pivot: [512, 730],
          bounds: staffBounds,
          grip: { part: 'arm_L', at: [ax1, ay1], part2: 'arm_R', at2: [ax2, ay2] },
        }),
        makeRawPart('cloth_bridge', 41, {
          role: 'fallback_body',
          pivot: [512, 730],
          bounds: staffBounds,
          grip: { part: 'arm_L', at: [ax1, ay1], part2: 'arm_R', at2: [ax2, ay2] },
        }),
      ]),
      'two-hand-se2-test' as CharacterId
    );

    const renderer = makeRenderer();
    try {
      await renderer.loadRig(manifest, BASE_RENDER_CFG);

      // Diverging arm swings change distance between hand targets substantially
      const divergeParams = { ...createDefaultParams(), ParamArmL: 0.9, ParamArmR: 0.9 };
      renderer.render(divergeParams, renderOpts(0));

      const t1 = samplePartAt(renderer, 'arm_L', armLBounds, ax1, ay1);
      const t2 = samplePartAt(renderer, 'arm_R', armRBounds, ax2, ay2);
      const restChord = Math.hypot(ax2 - ax1, ay2 - ay1);
      const liveHandDist = Math.hypot(t2[0] - t1[0], t2[1] - t1[1]);
      expect(Math.abs(liveHandDist - restChord)).toBeGreaterThan(15);

      // PROP_HAND preserves exact rest chord length (unit-scale SE(2), zero inflation!)
      const p1 = samplePartAt(renderer, 'prop_hand_staff', staffBounds, ax1, ay1);
      const p2 = samplePartAt(renderer, 'prop_hand_staff', staffBounds, ax2, ay2);
      expect(Math.hypot(p2[0] - p1[0], p2[1] - p1[1])).toBeCloseTo(restChord, 3);

      // Midpoint lands on (T1 + T2)/2
      const pMid = samplePartAt(
        renderer,
        'prop_hand_staff',
        staffBounds,
        (ax1 + ax2) * 0.5,
        (ay1 + ay2) * 0.5
      );
      expect(
        Math.hypot(pMid[0] - (t1[0] + t2[0]) * 0.5, pMid[1] - (t1[1] + t2[1]) * 0.5)
      ).toBeLessThan(1e-3);

      // Non-PROP_HAND (cloth_bridge) retains similarity scaling and locks BOTH anchors < 1e-3 px [D14.1]
      const b1 = samplePartAt(renderer, 'cloth_bridge', staffBounds, ax1, ay1);
      const b2 = samplePartAt(renderer, 'cloth_bridge', staffBounds, ax2, ay2);
      expect(Math.hypot(b1[0] - t1[0], b1[1] - t1[1])).toBeLessThan(1e-3);
      expect(Math.hypot(b2[0] - t2[0], b2[1] - t2[1])).toBeLessThan(1e-3);

      // ParamBodyPosZ lean scales 2-hand PROP_HAND by bodyShift.project(midpoint) [D14.2]
      renderer.render({ ...createDefaultParams(), ParamBodyPosZ: 1.0 }, renderOpts(0));
      const leanP1 = samplePartAt(renderer, 'prop_hand_staff', staffBounds, ax1, ay1);
      const leanP2 = samplePartAt(renderer, 'prop_hand_staff', staffBounds, ax2, ay2);
      const leanChord = Math.hypot(leanP2[0] - leanP1[0], leanP2[1] - leanP1[1]);
      expect(leanChord).toBeGreaterThan(restChord * 1.05);
      expect(leanChord).toBeLessThan(restChord * 1.2);

      // 1-hand visibility fallback: hiding arm_R keeps staff locked to arm_L at (ax1, ay1)
      renderer.updatePartState({ arm_R: { visible: false, opacity: 1 } });
      renderer.render(divergeParams, renderOpts(0));
      const t1Only = samplePartAt(renderer, 'arm_L', armLBounds, ax1, ay1);
      const staffAt1 = samplePartAt(renderer, 'prop_hand_staff', staffBounds, ax1, ay1);
      expect(Math.hypot(staffAt1[0] - t1Only[0], staffAt1[1] - t1Only[1])).toBeLessThan(1e-3);

      // Reverse 1-hand visibility fallback: hiding arm_L keeps staff locked to arm_R at (ax2, ay2)
      renderer.updatePartState({
        arm_R: { visible: true, opacity: 1 },
        arm_L: { visible: false, opacity: 1 },
      });
      renderer.render(divergeParams, renderOpts(0));
      const t2Only = samplePartAt(renderer, 'arm_R', armRBounds, ax2, ay2);
      const staffAt2 = samplePartAt(renderer, 'prop_hand_staff', staffBounds, ax2, ay2);
      expect(Math.hypot(staffAt2[0] - t2Only[0], staffAt2[1] - t2Only[1])).toBeLessThan(1e-3);
    } finally {
      renderer.dispose();
    }
  });

  it('unifies multi-layer ungripped PROP_HAND (0.000 px drift, 1.0 depth, sideSign & centered 2-hand coupling)', async () => {
    const cupBounds = { x: 600, y: 660, w: 120, h: 120 };
    const steamBounds = { x: 600, y: 620, w: 120, h: 120 };
    const centerBounds = { x: 452, y: 680, w: 120, h: 100 };
    const crossSideBounds = { x: 420, y: 680, w: 100, h: 100 };

    const manifest = parseRigManifest(
      makeRawRig([
        makeRawPart('prop_hand_cup', 40, {
          role: 'prop_hand',
          side: 'L',
          pivot: [660, 740],
          bounds: cupBounds,
        }),
        makeRawPart('prop_hand_steam', 41, {
          role: 'prop_hand',
          side: 'L',
          pivot: [640, 640], // intentionally distinct pivot from lead layer
          bounds: steamBounds,
        }),
        makeRawPart('prop_hand_bowl', 42, {
          role: 'prop_hand',
          // no side, centered within 0.15 * W of headBase0X (512) -> slot 'C'
          pivot: [512, 730],
          bounds: centerBounds,
        }),
        makeRawPart('prop_hand_crossed_L', 43, {
          role: 'prop_hand',
          side: 'L',
          // rootX < headBase0X (512), but side: 'L' must win -> ParamArmL
          pivot: [460, 730],
          bounds: crossSideBounds,
        }),
        makeRawPart('body_ref', 44, {
          role: 'fallback_body',
          pivot: [660, 720],
          bounds: cupBounds,
        }),
      ]),
      'ungripped-prop-hand-test' as CharacterId
    );

    const renderer = makeRenderer();
    try {
      await renderer.loadRig(manifest, BASE_RENDER_CFG);

      // 1. 2-layer PROP_HAND in same slot has exact 0.000 px relative drift & zero timeSec drift
      const moveParams = {
        ...createDefaultParams(),
        ParamArmL: 0.75,
        ParamRibbonSway: 0.6,
        ParamBodyAngleX: 12,
      };
      renderer.render(moveParams, renderOpts(0));
      const cupOverlapT0 = samplePartAt(renderer, 'prop_hand_cup', cupBounds, 660, 700);
      const steamOverlapT0 = samplePartAt(renderer, 'prop_hand_steam', steamBounds, 660, 700);
      expect(
        Math.hypot(cupOverlapT0[0] - steamOverlapT0[0], cupOverlapT0[1] - steamOverlapT0[1])
      ).toBeLessThan(1e-4);

      renderer.render(moveParams, renderOpts(3.5));
      const cupOverlapT3 = samplePartAt(renderer, 'prop_hand_cup', cupBounds, 660, 700);
      expect(
        Math.hypot(cupOverlapT3[0] - cupOverlapT0[0], cupOverlapT3[1] - cupOverlapT0[1])
      ).toBeLessThan(1e-5);

      // 2. Body depth is 1.0 (matches fallback_body under pure ParamBodyAngleX at ParamBreath=0)
      const rest = createDefaultParams();
      const breathZero = { ...rest, ParamBreath: 0 };
      renderer.render(breathZero, renderOpts(0));
      const cupRest = samplePartAt(renderer, 'prop_hand_cup', cupBounds, 660, 720);
      const refRest = samplePartAt(renderer, 'body_ref', cupBounds, 660, 720);

      renderer.render({ ...breathZero, ParamBodyAngleX: 15 }, renderOpts(0));
      const cupTurn = samplePartAt(renderer, 'prop_hand_cup', cupBounds, 660, 720);
      const refTurn = samplePartAt(renderer, 'body_ref', cupBounds, 660, 720);
      expect(cupTurn[0] - cupRest[0]).toBeCloseTo(refTurn[0] - refRest[0], 3);

      // 3. Explicit side: 'L' honors sideSign even when rootX < headBase0X
      renderer.render(rest, renderOpts(0));
      const crossRest = Float32Array.from(
        renderer.getPartDeformedPositions('prop_hand_crossed_L')!
      );
      renderer.render({ ...rest, ParamArmR: 0.9 }, renderOpts(0));
      const crossArmR = renderer.getPartDeformedPositions('prop_hand_crossed_L')!;
      for (let i = 0; i < crossRest.length; i++) {
        expect(Math.abs(crossArmR[i] - crossRest[i])).toBeLessThan(1e-5);
      }
      renderer.render({ ...rest, ParamArmL: 0.9 }, renderOpts(0));
      const crossArmL = renderer.getPartDeformedPositions('prop_hand_crossed_L')!;
      expect(
        Math.max(...Array.from(crossArmL, (v, i) => Math.abs(v - crossRest[i])))
      ).toBeGreaterThan(5);

      // 4. Centered slot 'C' couples symmetrically to 0.5 * (ParamArmL + ParamArmR)
      renderer.render(rest, renderOpts(0));
      const bowlRest = Float32Array.from(renderer.getPartDeformedPositions('prop_hand_bowl')!);
      renderer.render({ ...rest, ParamArmL: 0.8 }, renderOpts(0));
      const bowlL = Float32Array.from(renderer.getPartDeformedPositions('prop_hand_bowl')!);
      renderer.render({ ...rest, ParamArmR: 0.8 }, renderOpts(0));
      const bowlR = Float32Array.from(renderer.getPartDeformedPositions('prop_hand_bowl')!);
      for (let i = 0; i < bowlL.length; i++) {
        expect(Math.abs(bowlL[i] - bowlR[i])).toBeLessThan(1e-5);
      }
      expect(Math.max(...Array.from(bowlL, (v, i) => Math.abs(v - bowlRest[i])))).toBeGreaterThan(
        2
      );

      // Opposite equal arm inputs cancel cleanly to rest
      renderer.render({ ...rest, ParamArmL: 0.8, ParamArmR: -0.8 }, renderOpts(0));
      const bowlCancel = renderer.getPartDeformedPositions('prop_hand_bowl')!;
      for (let i = 0; i < bowlCancel.length; i++) {
        expect(Math.abs(bowlCancel[i] - bowlRest[i])).toBeLessThan(1e-5);
      }
    } finally {
      renderer.dispose();
    }
  });

  it('excludes Role.PROP_HAND from hasVisibleAnimatedProp on fresh load, toggles, and cache-hit reload [D14.3]', async () => {
    const manifestPropHand = parseRigManifest(
      makeRawRig([
        makeRawPart('prop_hand_cup', 40, {
          role: 'prop_hand',
          side: 'L',
          pivot: [660, 740],
          bounds: { x: 600, y: 660, w: 120, h: 120 },
          visible: true,
        }),
      ]),
      'idle-prop-hand-test' as CharacterId
    );
    const manifestPropFloat = parseRigManifest(
      makeRawRig([
        makeRawPart('prop_badge', 40, {
          role: 'prop_float',
          pivot: [760, 360],
          bounds: { x: 700, y: 300, w: 120, h: 120 },
          visible: true,
        }),
      ]),
      'idle-prop-float-test' as CharacterId
    );

    const renderer = makeRenderer();
    const raw = renderer as unknown as {
      shouldDeformFrame: (p: ReturnType<typeof createDefaultParams>) => boolean;
    };
    try {
      const rest = createDefaultParams();
      await renderer.loadRig(manifestPropHand, BASE_RENDER_CFG);
      renderer.render(rest, renderOpts(0));
      // Fresh load idle check: visible PROP_HAND must NOT keep re-deforming every frame
      expect(raw.shouldDeformFrame(rest)).toBe(false);

      // Visibility toggle off and back on: still idle once rendered
      renderer.updatePartState({ prop_hand_cup: { visible: false, opacity: 1 } });
      renderer.render(rest, renderOpts(1));
      expect(raw.shouldDeformFrame(rest)).toBe(false);

      renderer.updatePartState({ prop_hand_cup: { visible: true, opacity: 1 } });
      renderer.render(rest, renderOpts(2));
      expect(raw.shouldDeformFrame(rest)).toBe(false);

      // Visible PROP_FLOAT MUST keep animating
      await renderer.loadRig(manifestPropFloat, BASE_RENDER_CFG);
      renderer.render(rest, renderOpts(0));
      expect(raw.shouldDeformFrame(rest)).toBe(true);

      // Cache-hit reload back to manifestPropHand must restore idle shouldDeformFrame === false
      await renderer.loadRig(manifestPropHand, BASE_RENDER_CFG);
      renderer.render(rest, renderOpts(0));
      expect(raw.shouldDeformFrame(rest)).toBe(false);
    } finally {
      renderer.dispose();
    }
  });
});
