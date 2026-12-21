import { describe, expect, it, vi } from 'vitest';
import { parseRigManifest } from '../src/characters/parseRig.ts';
import {
  computeAppendageFrames,
  EAR_DEAD_ZONE,
  evalCantileverFlex,
  evalTuftTorque,
  isTuftHairPart,
  resolveAppendageGroup,
  resolveTuftFrame,
  sideBucketOf,
  TUFT_DEAD_ZONE,
} from '../src/engine/appendageFrame.ts';
import type { AnchorPartLike } from '../src/engine/rigAnchors.ts';
import { Role, type RigRole } from '../src/engine/rigRoles.ts';
import { Live2DWebGLRenderer } from '../src/engine/webglRenderer.ts';
import {
  createDefaultParams,
  type CharacterId,
  type CharacterRenderConfig,
  type ParamValues,
  type RenderOptions,
} from '../src/types/live2d.ts';

const PACK_ID = 'appendage-frame-test' as CharacterId;

const RENDER_OPTS: RenderOptions = {
  showMeshWireframe: false,
  showPivots: false,
  showBounds: false,
  zoom: 1,
  panX: 0,
  panY: 0,
  backgroundStyle: 'transparent',
  head9AxisEnabled: true,
  timeSec: 0,
};

const BASE_RENDER_CFG: CharacterRenderConfig = {
  bangsShadow: { alpha: 0.2, offsetY: 6 },
};

function makeAnchorPart(
  id: string,
  role: RigRole,
  sideSign: number,
  rootX: number,
  rootY: number,
  bounds: { x: number; y: number; w: number; h: number },
  visible = true
): AnchorPartLike {
  return {
    role,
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

function makeRawPart(id: string, zIndex: number, extra: Record<string, unknown> = {}) {
  return {
    id,
    name: id,
    group: 'hair',
    zIndex,
    pivot: [432, 260],
    meshCols: 4,
    meshRows: 4,
    src: `./parts/${id}.png`,
    bounds: { x: 360, y: 240, w: 144, h: 160 },
    visible: true,
    opacity: 1,
    ...extra,
  };
}

function makeRawRig(parts: Record<string, unknown>[], extra: Record<string, unknown> = {}) {
  return {
    schema: 2,
    modelName: 'AppendageTestRig',
    version: '1.0.0',
    canvasWidth: 864,
    canvasHeight: 1152,
    headPivot: [432, 340],
    neckPivot: [432, 410],
    eyeLCenter: [480, 290],
    eyeRCenter: [384, 290],
    mouthCenter: [432, 348],
    bust: false,
    parts: [
      makeRawPart('face_base', 10, {
        group: 'face',
        role: 'face_base',
        pivot: [432, 340],
        bounds: { x: 350, y: 220, w: 164, h: 200 },
      }),
      ...parts,
    ],
    ...extra,
  };
}

function createMockRenderer() {
  const gl: Record<string, unknown> = {
    drawingBufferWidth: 864,
    drawingBufferHeight: 1152,
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    MAX_VIEWPORT_DIMS: 0x0d3a,
    MAX_RENDERBUFFER_SIZE: 0x84e8,
    MAX_TEXTURE_SIZE: 0x0d33,
    COLOR_BUFFER_BIT: 0x4000,
    STENCIL_BUFFER_BIT: 0x0400,
    STENCIL_TEST: 0x0b90,
    TRIANGLES: 0x0004,
    UNSIGNED_SHORT: 0x1403,
    TEXTURE0: 0x84c0,
    TEXTURE_2D: 0x0de1,
    RGBA: 0x1908,
    UNSIGNED_BYTE: 0x1401,
    ARRAY_BUFFER: 0x8892,
    ELEMENT_ARRAY_BUFFER: 0x8893,
    STATIC_DRAW: 0x88e4,
    DYNAMIC_DRAW: 0x88e8,
    FLOAT: 0x1406,
    LINEAR: 0x2601,
    LINEAR_MIPMAP_LINEAR: 0x2703,
    CLAMP_TO_EDGE: 0x812f,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    BLEND: 0x0be2,
    ONE: 1,
    ONE_MINUS_SRC_ALPHA: 0x0303,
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
    getAttribLocation: () => 0,
    getParameter: () => 4096,
    getExtension: () => null,
    createBuffer: () => ({}),
    bindBuffer() {},
    bufferData() {},
    bufferSubData() {},
    createVertexArray: () => ({}),
    bindVertexArray() {},
    enableVertexAttribArray() {},
    vertexAttribPointer() {},
    createTexture: () => ({}),
    bindTexture() {},
    texImage2D() {},
    texParameteri() {},
    texParameterf() {},
    generateMipmap() {},
    pixelStorei() {},
    viewport() {},
    clearColor() {},
    clearStencil() {},
    clear() {},
    useProgram() {},
    uniform1i() {},
    uniform1f() {},
    uniform2f() {},
    uniform2fv() {},
    uniform3f() {},
    uniform4f() {},
    uniformMatrix4fv() {},
    activeTexture() {},
    drawElements() {},
    enable() {},
    disable() {},
    blendFunc() {},
    colorMask() {},
    stencilFunc() {},
    stencilOp() {},
    stencilMask() {},
    deleteTexture() {},
    deleteBuffer() {},
    deleteVertexArray() {},
    deleteProgram() {},
  };

  const canvas = {
    width: 864,
    height: 1152,
    clientWidth: 864,
    clientHeight: 1152,
    getContext: () => gl,
    addEventListener() {},
    removeEventListener() {},
    ownerDocument: { defaultView: { devicePixelRatio: 1 } },
  } as unknown as HTMLCanvasElement;

  const renderer = new Live2DWebGLRenderer(canvas, {
    loadImage: async () =>
      ({ width: 64, height: 64, naturalWidth: 64, naturalHeight: 64 }) as HTMLImageElement,
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- inspecting internal renderer state in unit tests
  const raw = renderer as any;
  return { renderer, raw };
}

function vertexIndexNearest(base: Float32Array, tx: number, ty: number): number {
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < base.length; i += 2) {
    const d = Math.hypot(base[i] - tx, base[i + 1] - ty);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function maxSharedVertexDelta(
  a: { base: Float32Array; deformed: Float32Array },
  b: { base: Float32Array; deformed: Float32Array },
  eps = 1e-4
): { count: number; maxDelta: number } {
  let count = 0;
  let maxDelta = 0;
  for (let i = 0; i < a.base.length; i += 2) {
    for (let j = 0; j < b.base.length; j += 2) {
      if (
        Math.abs(a.base[i] - b.base[j]) <= eps &&
        Math.abs(a.base[i + 1] - b.base[j + 1]) <= eps
      ) {
        count++;
        const d = Math.hypot(a.deformed[i] - b.deformed[j], a.deformed[i + 1] - b.deformed[j + 1]);
        if (d > maxDelta) maxDelta = d;
      }
    }
  }
  return { count, maxDelta };
}

describe('appendageFrame pure math kernel', () => {
  it('resolves side buckets without folding center into left and respects visibility & anchor priority', () => {
    expect(sideBucketOf(1)).toBe('L');
    expect(sideBucketOf(-1)).toBe('R');
    expect(sideBucketOf(0)).toBe('C');

    const finLHidden = makeAnchorPart(
      'head_fin_L',
      Role.HEAD_FIN,
      1,
      500,
      200,
      { x: 490, y: 140, w: 60, h: 70 },
      false
    );
    const finLBase = makeAnchorPart(
      'ear_fin_L_base',
      Role.HEAD_FIN,
      1,
      520,
      220,
      { x: 510, y: 160, w: 80, h: 80 },
      true
    );
    const finLTip = makeAnchorPart(
      'ear_fin_L_tip',
      Role.HEAD_FIN,
      1,
      560,
      180,
      { x: 540, y: 120, w: 70, h: 70 },
      true
    );
    const finCenter = makeAnchorPart(
      'head_fin_center',
      Role.HEAD_FIN,
      0,
      432,
      180,
      { x: 410, y: 110, w: 44, h: 70 },
      true
    );

    const frames = computeAppendageFrames([finLHidden, finLTip, finLBase, finCenter]);
    // Hidden legacy head_fin_L must not hijack visible ear_fin_L_base
    expect(frames.headFin.L?.primaryId).toBe('ear_fin_L_base');
    expect(frames.headFin.L?.rootX).toBe(520);
    expect(frames.headFin.L?.rootY).toBe(220);
    // Union bbox spans ear_fin_L_base + ear_fin_L_tip (excluding hidden head_fin_L and center fin)
    expect(frames.headFin.L?.minX).toBe(510);
    expect(frames.headFin.L?.minY).toBe(120);
    expect(frames.headFin.L?.maxX).toBe(610);
    expect(frames.headFin.L?.maxY).toBe(240);
    expect(frames.headFin.L?.memberCount).toBe(2);
    // Center part stays in C, never folded into L
    expect(frames.headFin.C?.primaryId).toBe('head_fin_center');
    expect(frames.headFin.C?.rootX).toBe(432);
    expect(frames.headFin.R).toBeNull();

    // Fallback to all parts when none are visible
    const allHidden = resolveAppendageGroup([finLHidden], Role.HEAD_FIN, 'L');
    expect(allHidden?.primaryId).toBe('head_fin_L');

    // TWINTAIL falls back to lowest bounds.y when no legacy/base/main/upper suffix exists
    const twinLower = makeAnchorPart('twin_L_seg2', Role.TWINTAIL, 1, 540, 480, {
      x: 520,
      y: 480,
      w: 90,
      h: 200,
    });
    const twinTop = makeAnchorPart('twin_L_seg1', Role.TWINTAIL, 1, 530, 260, {
      x: 515,
      y: 260,
      w: 80,
      h: 220,
    });
    const twinGroup = resolveAppendageGroup([twinLower, twinTop], Role.TWINTAIL, 'L');
    expect(twinGroup?.primaryId).toBe('twin_L_seg1');
    expect(twinGroup?.rootX).toBe(530);
    expect(twinGroup?.rootY).toBe(260);
    expect(twinGroup?.dropSpan).toBe(420); // maxY=680 - ry=260
  });

  it('guarantees flex === 0 at p_parallel <= 0 for upward, diagonal, and drooping orientations', () => {
    const rx = 500;
    const ry = 200;
    const span = 100;
    const orientations: Array<{ name: string; tx: number; ty: number }> = [
      { name: 'upward', tx: 0, ty: -1 },
      { name: 'diagonal-up-right', tx: Math.SQRT1_2, ty: -Math.SQRT1_2 },
      { name: 'diagonal-down-out', tx: 0.94, ty: 0.3411744421846396 },
      { name: 'drooping', tx: 0, ty: 1 },
    ];

    for (const { name, tx, ty } of orientations) {
      // Strictly at root (p_parallel == 0)
      const atRoot = evalCantileverFlex(rx, ry, rx, ry, tx, ty, span, EAR_DEAD_ZONE);
      expect(atRoot, `${name} at root`).toEqual({ wMid: 0, wTip: 0 });

      // Behind root plane (p_parallel < 0)
      const behind = evalCantileverFlex(
        rx - tx * 25,
        ry - ty * 25,
        rx,
        ry,
        tx,
        ty,
        span,
        EAR_DEAD_ZONE
      );
      expect(behind, `${name} behind root`).toEqual({ wMid: 0, wTip: 0 });

      // Inside dead zone (0 < s <= d0)
      const deadZone = evalCantileverFlex(
        rx + tx * (span * EAR_DEAD_ZONE * 0.9),
        ry + ty * (span * EAR_DEAD_ZONE * 0.9),
        rx,
        ry,
        tx,
        ty,
        span,
        EAR_DEAD_ZONE
      );
      expect(deadZone, `${name} dead zone`).toEqual({ wMid: 0, wTip: 0 });

      // At tip (s == 1)
      const atTip = evalCantileverFlex(
        rx + tx * span,
        ry + ty * span,
        rx,
        ry,
        tx,
        ty,
        span,
        EAR_DEAD_ZONE
      );
      expect(atTip.wMid, `${name} tip wMid`).toBeCloseTo(1, 10);
      expect(atTip.wTip, `${name} tip wTip`).toBeCloseTo(1, 10);
    }
  });

  it('produces C-infinity continuous 360-degree tuft torque with zero sign jump across horizontal axis', () => {
    const steps = 720;
    const s1 = 0.11;
    const s2 = 0.15;
    const b = 0.08;
    const wMid = 0.72;
    const wTip = 0.54;
    let maxStep = 0;
    let prev = evalTuftTorque(Math.cos(0), Math.sin(0), wMid, wTip, s1, s2, b);
    for (let k = 1; k <= steps; k++) {
      const phi = (k / steps) * Math.PI * 2;
      const cur = evalTuftTorque(Math.cos(phi), Math.sin(phi), wMid, wTip, s1, s2, b);
      maxStep = Math.max(maxStep, Math.abs(cur - prev));
      prev = cur;
    }
    // Analytic max derivative is hypot(s1*wMid + s2*wTip, b*wMid) ~ 0.17 -> per-step delta < 0.002
    expect(maxStep).toBeLessThan(0.002);

    // Specifically verify continuity across horizontal t_y = 0 (phi = 0 and phi = pi)
    const eps = 1e-4;
    for (const basePhi of [0, Math.PI]) {
      const minus = evalTuftTorque(
        Math.cos(basePhi - eps),
        Math.sin(basePhi - eps),
        wMid,
        wTip,
        s1,
        s2,
        b
      );
      const plus = evalTuftTorque(
        Math.cos(basePhi + eps),
        Math.sin(basePhi + eps),
        wMid,
        wTip,
        s1,
        s2,
        b
      );
      expect(Math.abs(plus - minus)).toBeLessThan(1e-3);
    }

    // Verify auto-tuft threshold & explicit overrides
    expect(isTuftHairPart(Role.HAIR_BANGS, undefined, 200, { y: 100, h: 100 })).toBe(true); // pivotRelY = 1.0 > 0.70
    expect(isTuftHairPart(Role.HAIR_SIDE, undefined, 170, { y: 100, h: 100 })).toBe(false); // pivotRelY = 0.70 (strict >)
    expect(isTuftHairPart(Role.HAIR_BANGS, 'hang', 200, { y: 100, h: 100 })).toBe(false);
    expect(isTuftHairPart(Role.HAIR_SIDE, 'tuft', 150, { y: 100, h: 100 })).toBe(true);
    expect(isTuftHairPart(Role.BACK_HAIR_WARP, 'tuft', 200, { y: 100, h: 100 })).toBe(false);

    // Verify degenerate tuft axis falls back to (0, -1)
    const degenerate = resolveTuftFrame(400, 200, { x: 350, y: 150, w: 100, h: 100 });
    expect(degenerate.axisX).toBe(0);
    expect(degenerate.axisY).toBe(-1);
    expect(TUFT_DEAD_ZONE).toBe(0.12);
  });
});

describe('parseRigManifest parts[].hairMode validation and contentHash parity [D12]', () => {
  it('accepts hang/tuft on HAIR_BANGS and HAIR_SIDE, rejects other roles or unknown values, and preserves omitted contentHash', () => {
    const omitted = parseRigManifest(
      makeRawRig([
        makeRawPart('hair_bangs', 30, {
          pivot: [432, 230],
          bounds: { x: 350, y: 220, w: 164, h: 120 },
        }),
        makeRawPart('hair_side_L', 25, {
          pivot: [500, 240],
          bounds: { x: 470, y: 240, w: 80, h: 160 },
        }),
      ]),
      PACK_ID
    );
    const bangsMeta = omitted.parts.find((p) => p.id === 'hair_bangs')!;
    expect(bangsMeta.hairMode).toBeUndefined();
    expect(Object.hasOwn(bangsMeta, 'hairMode')).toBe(false);

    // Omitted hash must be exact baseline (re-parsing with explicit undefined gives same hash)
    const omittedAgain = parseRigManifest(
      makeRawRig([
        makeRawPart('hair_bangs', 30, {
          pivot: [432, 230],
          bounds: { x: 350, y: 220, w: 164, h: 120 },
        }),
        makeRawPart('hair_side_L', 25, {
          pivot: [500, 240],
          bounds: { x: 470, y: 240, w: 80, h: 160 },
        }),
      ]),
      PACK_ID
    );
    expect(omitted.contentHash).toBe(omittedAgain.contentHash);

    // Explicit hang / tuft on HAIR_BANGS and HAIR_SIDE parse and change contentHash
    const explicitTuft = parseRigManifest(
      makeRawRig([
        makeRawPart('hair_bangs', 30, {
          pivot: [432, 230],
          bounds: { x: 350, y: 220, w: 164, h: 120 },
          hairMode: 'tuft',
        }),
        makeRawPart('hair_side_L', 25, {
          pivot: [500, 240],
          bounds: { x: 470, y: 240, w: 80, h: 160 },
          hairMode: 'hang',
        }),
      ]),
      PACK_ID
    );
    expect(explicitTuft.parts.find((p) => p.id === 'hair_bangs')?.hairMode).toBe('tuft');
    expect(explicitTuft.parts.find((p) => p.id === 'hair_side_L')?.hairMode).toBe('hang');
    expect(explicitTuft.contentHash).not.toBe(omitted.contentHash);

    // Works when role is declared explicitly on a custom part ID
    const customSide = parseRigManifest(
      makeRawRig([
        makeRawPart('cheek_fluff_L', 25, {
          role: 'hair_side',
          hairMode: 'tuft',
          pivot: [500, 280],
          bounds: { x: 500, y: 250, w: 70, h: 60 },
        }),
      ]),
      PACK_ID
    );
    expect(customSide.parts.find((p) => p.id === 'cheek_fluff_L')?.hairMode).toBe('tuft');

    // Reject unknown hairMode values
    for (const bad of ['rigid', 'float', '', true, 1]) {
      expect(() =>
        parseRigManifest(makeRawRig([makeRawPart('hair_bangs', 30, { hairMode: bad })]), PACK_ID)
      ).toThrow(/hairMode/);
    }

    // Reject hairMode on any non-HAIR_BANGS / non-HAIR_SIDE role (including back hair, ahoge, twintail, cat_ear)
    for (const [id, role] of [
      ['hair_back_core', 'back_hair_warp'],
      ['hair_back_strand_L', 'hair_back_strand'],
      ['ahoge', 'ahoge'],
      ['twintail_L', 'twintail'],
      ['cat_ear_L', 'cat_ear'],
    ] as const) {
      expect(() =>
        parseRigManifest(makeRawRig([makeRawPart(id, 20, { role, hairMode: 'tuft' })]), PACK_ID)
      ).toThrow(/hairMode/);
    }
  });
});

describe('360-degree cantilever hair tufts & standard HAIR_BANGS Y-lift gating', () => {
  it('auto-activates cantilever tuft when pivotRelY > 0.70, honors explicit hang/tuft, bypasses frontHairUnified, and stays 0px at rest', async () => {
    const manifest = parseRigManifest(
      makeRawRig([
        // Upward tuft (xiongmaoren-like pivotRelY = 1.0 > 0.70)
        makeRawPart('hair_bangs', 30, {
          pivot: [432, 200],
          bounds: { x: 350, y: 100, w: 164, h: 100 },
        }),
        // Explicit opt-out despite pivotRelY > 0.70
        makeRawPart('hair_side_R', 26, {
          hairMode: 'hang',
          pivot: [360, 200],
          bounds: { x: 320, y: 100, w: 60, h: 100 },
        }),
        // Horizontal cheek tuft (pivotRelY = 0.50, unlocked via explicit hairMode: 'tuft')
        makeRawPart('hair_side_L', 25, {
          hairMode: 'tuft',
          pivot: [500, 250],
          bounds: { x: 500, y: 220, w: 80, h: 60 },
        }),
      ]),
      PACK_ID
    );

    const { renderer } = createMockRenderer();
    await renderer.loadRig(manifest, { ...BASE_RENDER_CFG, frontHairUnified: true });

    // Rest pose (ParamBreath=0.5, all physics=0): zero local tuft torque (pure rigid breath translation,
    // 0.000 px X shift and 0.000 px root-to-tip distortion)
    const restParams: ParamValues = { ...createDefaultParams(), ParamBreath: 0.5 };
    renderer.render(restParams, RENDER_OPTS);
    for (const id of ['hair_bangs', 'hair_side_L']) {
      const pos = renderer.getPartPositions(id)!;
      const refDy = pos.deformed[1] - pos.base[1];
      for (let i = 0; i < pos.base.length; i += 2) {
        expect(Math.abs(pos.deformed[i] - pos.base[i]), `${id} rest X delta`).toBe(0);
        expect(
          Math.abs(pos.deformed[i + 1] - pos.base[i + 1] - refDy),
          `${id} rest rel Y`
        ).toBeLessThan(1e-5);
      }
    }

    // Active lateral hair swing + bounce (ParamBreath=0 isolates pure tuft torque with zero breath lift)
    const activeParams: ParamValues = {
      ...createDefaultParams(),
      ParamHairFront: 1,
      ParamHairSide1: 1,
      ParamHairSide2: 1,
      ParamCatEarBounce: 1,
      ParamBreath: 0,
    };
    renderer.render(activeParams, RENDER_OPTS);

    // Upward bangs tuft: root at y=200 stays pinned (0.000 px slip), top tip at y=100 swings right (+X)
    const bangsPos = renderer.getPartPositions('hair_bangs')!;
    const rootIdx = vertexIndexNearest(bangsPos.base, 432, 200);
    const tipIdx = vertexIndexNearest(bangsPos.base, 432, 100);
    expect(
      Math.hypot(
        bangsPos.deformed[rootIdx] - bangsPos.base[rootIdx],
        bangsPos.deformed[rootIdx + 1] - bangsPos.base[rootIdx + 1]
      )
    ).toBeLessThan(1e-5);
    expect(bangsPos.deformed[tipIdx] - bangsPos.base[tipIdx]).toBeGreaterThan(10);

    // Horizontal cheek tuft (t_hat = (+1, 0)): root at x=500 pinned, outer tip at x=580 deflects in Y from bounce
    const cheekPos = renderer.getPartPositions('hair_side_L')!;
    const cheekRootIdx = vertexIndexNearest(cheekPos.base, 500, 250);
    const cheekTipIdx = vertexIndexNearest(cheekPos.base, 580, 250);
    expect(
      Math.hypot(
        cheekPos.deformed[cheekRootIdx] - cheekPos.base[cheekRootIdx],
        cheekPos.deformed[cheekRootIdx + 1] - cheekPos.base[cheekRootIdx + 1]
      )
    ).toBeLessThan(1e-5);
    expect(cheekPos.deformed[cheekTipIdx + 1] - cheekPos.base[cheekTipIdx + 1]).toBeGreaterThan(3);

    // Explicit hairMode: 'hang' opts out of tuft mode (runs standard hanging/frontHairUnified path)
    const hangOptOut = renderer.getPartPositions('hair_side_R')!;
    const hangBottomIdx = vertexIndexNearest(hangOptOut.base, 360, 200);
    // In hanging mode, bottom edge (by0=200) is the tip and deflects strongly laterally instead of staying pinned
    expect(
      Math.abs(hangOptOut.deformed[hangBottomIdx] - hangOptOut.base[hangBottomIdx])
    ).toBeGreaterThan(5);
  });

  it('gates standard HAIR_BANGS Y-lift by skull.strandWeight when skull.active is true', async () => {
    const manifest = parseRigManifest(
      makeRawRig(
        [
          makeRawPart('hair_bangs', 30, {
            pivot: [432, 220],
            bounds: { x: 350, y: 220, w: 164, h: 140 },
          }),
        ],
        { faceTurn: { chinHeight: 1.0 } }
      ),
      PACK_ID
    );

    const { renderer, raw } = createMockRenderer();
    await renderer.loadRig(manifest, BASE_RENDER_CFG);

    // Spy strandWeight -> 0 so both X-sway and Y-lift must vanish when ParamHairFront != 0
    vi.spyOn(raw.skull, 'strandWeight').mockReturnValue(0);
    const neutralBangs: ParamValues = {
      ...createDefaultParams(),
      ParamAngleX: 15,
      ParamHairFront: 0,
    };
    const swungBangs: ParamValues = {
      ...createDefaultParams(),
      ParamAngleX: 15,
      ParamHairFront: 1,
    };

    renderer.render(neutralBangs, RENDER_OPTS);
    const atZero = new Float32Array(renderer.getPartPositions('hair_bangs')!.deformed);
    renderer.render(swungBangs, RENDER_OPTS);
    const atFull = new Float32Array(renderer.getPartPositions('hair_bangs')!.deformed);

    const maxDiff = Math.max(...Array.from(atZero, (v, i) => Math.abs(v - atFull[i])));
    expect(maxDiff).toBeLessThan(1e-5);
  });
});

describe('TWINTAIL rotational gravity counter-roll, split-segment cohesion, and swing fixes', () => {
  it('counter-rolls single- and split-segment TWINTAIL around R_live with < 0.01 px seam delta and 0.000 px rest delta', async () => {
    const singleManifest = parseRigManifest(
      makeRawRig([
        makeRawPart('twintail_L', 4, {
          role: 'twintail',
          pivot: [530, 260],
          bounds: { x: 510, y: 260, w: 100, h: 400 },
          meshCols: 4,
          meshRows: 8,
        }),
      ]),
      PACK_ID
    );

    const splitManifest = parseRigManifest(
      makeRawRig([
        makeRawPart('twintail_L_upper', 4, {
          role: 'twintail',
          pivot: [530, 260],
          bounds: { x: 510, y: 260, w: 100, h: 200 },
          meshCols: 4,
          meshRows: 4,
        }),
        makeRawPart('twintail_L_lower', 5, {
          role: 'twintail',
          pivot: [530, 460],
          bounds: { x: 510, y: 460, w: 100, h: 200 },
          meshCols: 4,
          meshRows: 4,
        }),
      ]),
      PACK_ID
    );

    const rSingle = createMockRenderer();
    const rSplit = createMockRenderer();
    await rSingle.renderer.loadRig(singleManifest, BASE_RENDER_CFG);
    await rSplit.renderer.loadRig(splitManifest, BASE_RENDER_CFG);

    // Unified hashPhase === 0 across multi-segment TWINTAIL
    expect(rSplit.raw.partMap.get('twintail_L_upper').hashPhase).toBe(0);
    expect(rSplit.raw.partMap.get('twintail_L_lower').hashPhase).toBe(0);

    // 1. Neutral rest (ParamBreath = 0): 0.000 px delta from basePositions AND 0.000 px single vs split
    const zeroRest: ParamValues = { ...createDefaultParams(), ParamBreath: 0 };
    rSingle.renderer.render(zeroRest, RENDER_OPTS);
    rSplit.renderer.render(zeroRest, RENDER_OPTS);
    const singleRest = rSingle.renderer.getPartPositions('twintail_L')!;
    expect(
      Math.max(...Array.from(singleRest.base, (v, i) => Math.abs(v - singleRest.deformed[i])))
    ).toBe(0);
    const restSeam = maxSharedVertexDelta(
      rSplit.renderer.getPartPositions('twintail_L_upper')!,
      rSplit.renderer.getPartPositions('twintail_L_lower')!
    );
    expect(restSeam.count).toBe(5);
    expect(restSeam.maxDelta).toBe(0);

    // 2. Full head tilt (+30 deg) + yaw + hair sway: counter-roll hangs near vertical, seam < 0.01 px
    const tilted: ParamValues = {
      ...createDefaultParams(),
      ParamAngleZ: 30,
      ParamAngleX: 18,
      ParamHairBack1: 0.4,
      ParamHairBack2: 0.5,
      ParamHairSide1: 0.2,
    };
    rSingle.renderer.render(tilted, RENDER_OPTS);
    rSplit.renderer.render(tilted, RENDER_OPTS);

    const singlePos = rSingle.renderer.getPartPositions('twintail_L')!;
    const upperPos = rSplit.renderer.getPartPositions('twintail_L_upper')!;
    const lowerPos = rSplit.renderer.getPartPositions('twintail_L_lower')!;

    // Seam delta between upper & lower segments must be < 0.01 px
    const tiltedSeam = maxSharedVertexDelta(upperPos, lowerPos);
    expect(tiltedSeam.count).toBe(5);
    expect(tiltedSeam.maxDelta).toBeLessThan(0.01);

    // Split segments must match single-segment twintail at all shared rest vertices (< 0.01 px)
    const upperVsSingle = maxSharedVertexDelta(upperPos, singlePos);
    const lowerVsSingle = maxSharedVertexDelta(lowerPos, singlePos);
    expect(upperVsSingle.count).toBeGreaterThanOrEqual(20);
    expect(lowerVsSingle.count).toBeGreaterThanOrEqual(20);
    expect(upperVsSingle.maxDelta).toBeLessThan(0.01);
    expect(lowerVsSingle.maxDelta).toBeLessThan(0.01);

    // Verify rotational gravity counter-roll on pure +30 deg head tilt (no sway):
    // Rigid rotation of (0, +400) by +fHeadOwnRoll (+0.4084 rad) would swing tip left by -400*sin(0.4084) = -159 px.
    // With -0.70*fHeadOwnRoll counter-roll, net angle is +0.30*0.4084 = +0.1225 rad -> dx_from_root ~ -49 px (hangs cleanly!).
    const pureTilt: ParamValues = { ...createDefaultParams(), ParamAngleZ: 30, ParamBreath: 0 };
    rSingle.renderer.render(pureTilt, RENDER_OPTS);
    const rootIdx = vertexIndexNearest(singlePos.base, 535, 260);
    const tipIdx = vertexIndexNearest(singlePos.base, 535, 660);
    const dxRootToTip = singlePos.deformed[tipIdx] - singlePos.deformed[rootIdx];
    const dyRootToTip = singlePos.deformed[tipIdx + 1] - singlePos.deformed[rootIdx + 1];
    const netTiltAngle = Math.atan2(-dxRootToTip, dyRootToTip);
    const fHeadOwnRoll = ((30 * Math.PI) / 180) * 0.78;
    // Expected net angle ~ 0.30 * fHeadOwnRoll (~0.1225 rad), definitely NOT rigid (~0.408 rad) and NOT past vertical (< 0)
    expect(netTiltAngle).toBeGreaterThan(0.05);
    expect(netTiltAngle).toBeLessThan(0.2);
    expect(netTiltAngle).toBeCloseTo(0.3 * fHeadOwnRoll, 2);
  });

  it('fixes parts[].swing to work on group=accessory, share group root/span, and use bodyRollAtHead + fHeadOwnRoll*follow', async () => {
    const manifest = parseRigManifest(
      makeRawRig([
        makeRawPart('twintail_L_upper', 4, {
          group: 'accessory',
          role: 'twintail',
          swing: { amp: 0.5, follow: 0.25, bend: 0.3 },
          pivot: [530, 260],
          bounds: { x: 510, y: 260, w: 100, h: 200 },
          meshCols: 4,
          meshRows: 4,
        }),
        makeRawPart('twintail_L_lower', 5, {
          group: 'accessory',
          role: 'twintail',
          swing: { amp: 0.5, follow: 0.25, bend: 0.3 },
          pivot: [530, 460],
          bounds: { x: 510, y: 460, w: 100, h: 200 },
          meshCols: 4,
          meshRows: 4,
        }),
      ]),
      PACK_ID
    );

    const { renderer } = createMockRenderer();
    await renderer.loadRig(manifest, BASE_RENDER_CFG);

    // Under body roll + head roll, swing must execute (not skipped by group==='accessory'),
    // keep upper/lower seam locked (< 0.01 px), and incorporate bodyRollAtHead.
    const bodyOnly: ParamValues = { ...createDefaultParams(), ParamBodyAngleZ: 10, ParamBreath: 0 };
    const headAndBody: ParamValues = {
      ...createDefaultParams(),
      ParamBodyAngleZ: 10,
      ParamAngleZ: 25,
      ParamHairBack1: 0.5,
      ParamBreath: 0,
    };

    renderer.render(headAndBody, RENDER_OPTS);
    const upperPos = renderer.getPartPositions('twintail_L_upper')!;
    const lowerPos = renderer.getPartPositions('twintail_L_lower')!;
    const seam = maxSharedVertexDelta(upperPos, lowerPos);
    expect(seam.count).toBe(5);
    expect(seam.maxDelta).toBeLessThan(0.01);

    // Pure body roll (ParamAngleZ = 0, ParamBodyAngleZ = 10):
    // Since hanging = bodyRollAtHead + fHeadOwnRoll*follow = bodyRollAtHead = headRoll,
    // the tip rotates with bodyRollAtHead (nonzero angle, not forced to 0 as old fAzRad*follow did!).
    renderer.render(bodyOnly, RENDER_OPTS);
    const uBody = renderer.getPartPositions('twintail_L_upper')!;
    const lBody = renderer.getPartPositions('twintail_L_lower')!;
    const rootIdx = vertexIndexNearest(uBody.base, 535, 260);
    const tipIdx = vertexIndexNearest(lBody.base, 535, 660);
    const tipAngle = Math.atan2(
      -(lBody.deformed[tipIdx] - uBody.deformed[rootIdx]),
      lBody.deformed[tipIdx + 1] - uBody.deformed[rootIdx + 1]
    );
    expect(Math.abs(tipAngle)).toBeGreaterThan(0.04);
  });
});

describe('HEAD_FIN & CAT_EAR root-locked flex, skull seating, and runtime refresh [D11]', () => {
  it('locks ear/fin root without faceTurn across upward, outward-downward, and drooping ears with 0.000 px multi-layer delta', async () => {
    const manifest = parseRigManifest(
      makeRawRig([
        // Multi-layer outward-downward HEAD_FIN (dafeiyu-style)
        makeRawPart('head_fin_L_base', 18, {
          group: 'accessory',
          role: 'head_fin',
          pivot: [520, 226],
          bounds: { x: 508, y: 196, w: 115, h: 89 },
          meshCols: 4,
          meshRows: 4,
        }),
        makeRawPart('head_fin_L_glow', 19, {
          group: 'accessory',
          role: 'head_fin',
          pivot: [540, 240],
          bounds: { x: 508, y: 196, w: 115, h: 89 },
          meshCols: 4,
          meshRows: 4,
        }),
        // Multi-layer drooping CAT_EAR (lop ear pointing downward)
        makeRawPart('cat_ear_R_base', 20, {
          group: 'accessory',
          role: 'cat_ear',
          pivot: [350, 200],
          bounds: { x: 300, y: 200, w: 60, h: 120 },
          meshCols: 4,
          meshRows: 4,
        }),
        makeRawPart('cat_ear_R_inner', 21, {
          group: 'accessory',
          role: 'cat_ear',
          pivot: [330, 260],
          bounds: { x: 300, y: 200, w: 60, h: 120 },
          meshCols: 4,
          meshRows: 4,
        }),
      ]),
      PACK_ID
    );

    const { renderer } = createMockRenderer();
    await renderer.loadRig(manifest, BASE_RENDER_CFG);

    // Compare ParamCatEarBounce=0 vs ParamCatEarBounce=1 at fixed ParamAngleX=20 (no faceTurn!)
    const calm: ParamValues = {
      ...createDefaultParams(),
      ParamAngleX: 20,
      ParamCatEarBounce: 0,
      ParamEyeLSmile: 0,
      ParamEyeRSmile: 0,
    };
    const perked: ParamValues = {
      ...createDefaultParams(),
      ParamAngleX: 20,
      ParamCatEarBounce: 1,
      ParamEyeLSmile: 1,
      ParamEyeRSmile: 1,
    };

    renderer.render(calm, RENDER_OPTS);
    const finCalm = new Float32Array(renderer.getPartPositions('head_fin_L_base')!.deformed);
    const earCalm = new Float32Array(renderer.getPartPositions('cat_ear_R_base')!.deformed);

    renderer.render(perked, RENDER_OPTS);
    const finBase = renderer.getPartPositions('head_fin_L_base')!;
    const finGlow = renderer.getPartPositions('head_fin_L_glow')!;
    const earBase = renderer.getPartPositions('cat_ear_R_base')!;
    const earInner = renderer.getPartPositions('cat_ear_R_inner')!;

    // 1. 0.000 px cross-layer delta between stacked HEAD_FIN and CAT_EAR sub-layers
    expect(maxSharedVertexDelta(finBase, finGlow).maxDelta).toBe(0);
    expect(maxSharedVertexDelta(earBase, earInner).maxDelta).toBe(0);

    // 2. Root vertices (p_parallel <= 0) must stay 0.000 px locked when bounce/smile triggers, while tips flex!
    const finRootIdx = vertexIndexNearest(finBase.base, 508, 196); // behind root along outward-down axis
    const finTipIdx = vertexIndexNearest(finBase.base, 623, 285);
    expect(
      Math.hypot(
        finBase.deformed[finRootIdx] - finCalm[finRootIdx],
        finBase.deformed[finRootIdx + 1] - finCalm[finRootIdx + 1]
      )
    ).toBe(0);
    expect(
      Math.hypot(
        finBase.deformed[finTipIdx] - finCalm[finTipIdx],
        finBase.deformed[finTipIdx + 1] - finCalm[finTipIdx + 1]
      )
    ).toBeGreaterThan(5);

    const earRootIdx = vertexIndexNearest(earBase.base, 350, 200); // top root of drooping lop ear
    const earTipIdx = vertexIndexNearest(earBase.base, 300, 320); // bottom tip of drooping lop ear
    expect(
      Math.hypot(
        earBase.deformed[earRootIdx] - earCalm[earRootIdx],
        earBase.deformed[earRootIdx + 1] - earCalm[earRootIdx + 1]
      )
    ).toBe(0);
    expect(
      Math.hypot(
        earBase.deformed[earTipIdx] - earCalm[earTipIdx],
        earBase.deformed[earTipIdx + 1] - earCalm[earTipIdx + 1]
      )
    ).toBeGreaterThan(5);
  });

  it('preserves CAT_EAR_FAR_NARROW foreshortening and eliminates HEAD_FIN cross-layer shear under skull.active [D11]', async () => {
    const manifest = parseRigManifest(
      makeRawRig(
        [
          makeRawPart('cat_ear_L', 20, {
            group: 'accessory',
            role: 'cat_ear',
            pivot: [510, 210],
            bounds: { x: 480, y: 120, w: 80, h: 90 },
            meshCols: 4,
            meshRows: 4,
          }),
          makeRawPart('head_fin_L_base', 18, {
            group: 'accessory',
            role: 'head_fin',
            pivot: [520, 220],
            bounds: { x: 510, y: 150, w: 90, h: 80 },
            meshCols: 4,
            meshRows: 4,
          }),
          makeRawPart('head_fin_L_glow', 19, {
            group: 'accessory',
            role: 'head_fin',
            pivot: [555, 185],
            bounds: { x: 510, y: 150, w: 90, h: 80 },
            meshCols: 4,
            meshRows: 4,
          }),
        ],
        { faceTurn: { chinHeight: 1.0 } }
      ),
      PACK_ID
    );

    const { renderer, raw } = createMockRenderer();
    await renderer.loadRig(manifest, BASE_RENDER_CFG);

    const anchorSpy = vi.spyOn(raw.skull, 'anchorAt');

    // Head turns toward canvas right (ParamAngleX = +28 -> left ear at +X is the FAR receding ear)
    const turnedFar: ParamValues = { ...createDefaultParams(), ParamAngleX: 28, ParamBreath: 0 };
    const turnedNear: ParamValues = { ...createDefaultParams(), ParamAngleX: -28, ParamBreath: 0 };

    renderer.render(turnedFar, RENDER_OPTS);
    // HEAD_FIN must also hoist skull.anchorAt(rx, ry, CAT_EAR_SEAT) once per part
    expect(anchorSpy).toHaveBeenCalledWith(520, 220, 0.5);

    // Multi-layer HEAD_FIN under skull.active: strictly 0.000 px cross-layer shear!
    const finShear = maxSharedVertexDelta(
      renderer.getPartPositions('head_fin_L_base')!,
      renderer.getPartPositions('head_fin_L_glow')!
    );
    expect(finShear.count).toBe(25);
    expect(finShear.maxDelta).toBe(0);

    // Measure far-ear tip width vs near-ear tip width on cat_ear_L (CAT_EAR_FAR_NARROW preserved!)
    const earFarPos = renderer.getPartPositions('cat_ear_L')!;
    const tipLeftIdx = vertexIndexNearest(earFarPos.base, 480, 120);
    const tipRightIdx = vertexIndexNearest(earFarPos.base, 560, 120);
    const farTipWidth = Math.abs(earFarPos.deformed[tipRightIdx] - earFarPos.deformed[tipLeftIdx]);

    renderer.render(turnedNear, RENDER_OPTS);
    const earNearPos = renderer.getPartPositions('cat_ear_L')!;
    const nearTipWidth = Math.abs(
      earNearPos.deformed[tipRightIdx] - earNearPos.deformed[tipLeftIdx]
    );

    // Far ear narrows by ~20% (CAT_EAR_FAR_NARROW = 0.2) relative to near ear at the free tip
    expect(farTipWidth).toBeLessThan(nearTipWidth * 0.88);
  });

  it('refreshes appendage group frames on updatePartState and updatePartGeometry with zero stale roots', async () => {
    const manifest = parseRigManifest(
      makeRawRig([
        makeRawPart('head_fin_L', 18, {
          group: 'accessory',
          role: 'head_fin',
          pivot: [510, 220],
          bounds: { x: 500, y: 160, w: 80, h: 70 },
        }),
        makeRawPart('head_fin_L_alt', 19, {
          group: 'accessory',
          role: 'head_fin',
          visible: false,
          pivot: [540, 250],
          bounds: { x: 530, y: 190, w: 90, h: 80 },
        }),
      ]),
      PACK_ID
    );

    const { renderer, raw } = createMockRenderer();
    await renderer.loadRig(manifest, BASE_RENDER_CFG);
    expect(raw.anchors.appendages.headFin.L.primaryId).toBe('head_fin_L');
    expect(raw.anchors.appendages.headFin.L.rootX).toBe(510);

    // Toggle primary off and alt on via updatePartState -> group root must switch immediately
    renderer.updatePartState({
      head_fin_L: { visible: false, opacity: 1 },
      head_fin_L_alt: { visible: true, opacity: 1 },
    });
    expect(raw.anchors.appendages.headFin.L.primaryId).toBe('head_fin_L_alt');
    expect(raw.anchors.appendages.headFin.L.rootX).toBe(540);
    expect(raw.anchors.appendages.headFin.L.rootY).toBe(250);

    // Move active fin via updatePartGeometry -> group root & span must refresh immediately
    renderer.updatePartGeometry('head_fin_L_alt', { x: 550, y: 170, w: 100, h: 90 }, [560, 240]);
    expect(raw.anchors.appendages.headFin.L.rootX).toBe(560);
    expect(raw.anchors.appendages.headFin.L.rootY).toBe(240);
  });

  it('refreshes appendage anchors and rendered vertices on rig cache-hit reload after visibility toggle', async () => {
    const manifestA = parseRigManifest(
      makeRawRig([
        makeRawPart('head_fin_L', 18, {
          group: 'accessory',
          role: 'head_fin',
          visible: true,
          pivot: [510, 220],
          bounds: { x: 500, y: 160, w: 80, h: 70 },
        }),
        makeRawPart('head_fin_L_alt', 19, {
          group: 'accessory',
          role: 'head_fin',
          visible: false,
          pivot: [580, 260],
          bounds: { x: 560, y: 190, w: 90, h: 80 },
        }),
      ]),
      PACK_ID
    );
    const manifestB = parseRigManifest(
      makeRawRig([
        makeRawPart('cat_ear_L', 18, {
          group: 'accessory',
          role: 'cat_ear',
          pivot: [500, 200],
          bounds: { x: 480, y: 130, w: 60, h: 70 },
        }),
      ]),
      'appendage-other-rig' as CharacterId
    );

    const { renderer, raw } = createMockRenderer();
    const pose: ParamValues = {
      ...createDefaultParams(),
      ParamAngleX: 18,
      ParamCatEarBounce: 1,
      ParamEyeLSmile: 0.8,
      ParamBreath: 0,
    };

    // Baseline render on fresh load of manifestA (head_fin_L visible, head_fin_L_alt hidden)
    await renderer.loadRig(manifestA, BASE_RENDER_CFG);
    renderer.render(pose, RENDER_OPTS);
    const freshDeformed = new Float32Array(renderer.getPartPositions('head_fin_L')!.deformed);

    // Mutate cached entry's appendage anchors by toggling visibility to head_fin_L_alt
    renderer.updatePartState({
      head_fin_L: { visible: false, opacity: 1 },
      head_fin_L_alt: { visible: true, opacity: 1 },
    });
    expect(raw.anchors.appendages.headFin.L.primaryId).toBe('head_fin_L_alt');
    expect(raw.anchors.headFinLRootX).toBe(580);

    // Switch to another rig and switch back -> hits rigCache -> activateRigEntry restores manifestA.visible
    await renderer.loadRig(manifestB, BASE_RENDER_CFG);
    await renderer.loadRig(manifestA, BASE_RENDER_CFG);

    expect(raw.anchors.appendages.headFin.L.primaryId).toBe('head_fin_L');
    expect(raw.anchors.appendages.headFin.L.rootX).toBe(510);
    expect(raw.anchors.appendages.headFin.L.rootY).toBe(220);
    expect(raw.anchors.headFinLRootX).toBe(510);
    expect(raw.anchors.headFinLRootY).toBe(220);

    // Rendered vertices must match fresh load bit-for-bit (zero stale anchor carry-over)
    renderer.render(pose, RENDER_OPTS);
    expect(Array.from(renderer.getPartPositions('head_fin_L')!.deformed)).toEqual(
      Array.from(freshDeformed)
    );
  });
});
