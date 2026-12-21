import { describe, expect, it } from 'vitest';
import { parseRigManifest } from '../src/characters/parseRig.ts';
import { refineRender } from '../src/characters/options.ts';
import {
  HAIR_KEYFORMS,
  HAIR_KEYFORM_MAX_V,
  hairKeyformOffset,
} from '../src/engine/hairKeyforms.ts';
import { Live2DPhysicsEngine } from '../src/engine/physics.ts';
import { releaseTilt } from '../src/engine/rearHair.ts';
import { Role } from '../src/engine/rigRoles.ts';
import { SkullSurface } from '../src/engine/skullSurface.ts';
import { Live2DWebGLRenderer } from '../src/engine/webglRenderer.ts';
import { CuteRigPlayer, type PlayerRendererLike } from '../src/sdk/player.ts';
import {
  createDefaultParams,
  type CharacterId,
  type CharacterRenderConfig,
  type ParamValues,
  type PhysicsConfig,
  type RenderOptions,
} from '../src/types/live2d.ts';

const PACK_ID = 'head-foundation-test' as CharacterId;

const PHYSICS_CFG: PhysicsConfig = {
  enabled: true,
  hairStiffness: 1,
  hairDamping: 0.72,
  eyeJellyIntensity: 1,
  clothIntensity: 1,
  earBounce: 1,
  bustIntensity: 1,
  bustSoftness: 1,
  breathEnabled: false,
  breathSpeed: 1,
  breathAmp: 1,
  autoBlink: false,
  blinkInterval: 3.6,
  ledPulse: false,
};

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

function makePart(id: string, zIndex: number, extra: Record<string, unknown> = {}) {
  return {
    id,
    name: id,
    group: 'face',
    zIndex,
    pivot: [432, 340],
    meshCols: 4,
    meshRows: 4,
    src: `./parts/${id}.png`,
    bounds: { x: 360, y: 260, w: 144, h: 160 },
    visible: true,
    opacity: 1,
    ...extra,
  };
}

function makeRig(extra: Record<string, unknown> = {}) {
  return {
    schema: 2,
    modelName: 'HeadFoundationRig',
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
      makePart('face_base', 10, { role: 'face_base' }),
      makePart('hair_back', 2, {
        group: 'hair',
        role: 'back_hair_warp',
        pivot: [432, 240],
        bounds: { x: 280, y: 220, w: 304, h: 600 },
      }),
      makePart('hair_back_strand_L', 3, {
        group: 'hair',
        role: 'hair_back_strand',
        pivot: [480, 260],
        bounds: { x: 460, y: 260, w: 120, h: 520 },
      }),
      makePart('hair_side_L', 25, {
        group: 'hair',
        role: 'hair_side',
        pivot: [500, 260],
        bounds: { x: 470, y: 260, w: 110, h: 480 },
      }),
      makePart('hair_bangs', 30, {
        group: 'hair',
        role: 'hair_bangs',
        pivot: [432, 230],
        bounds: { x: 350, y: 220, w: 164, h: 360 },
      }),
      makePart('twintail_L', 4, {
        group: 'hair',
        role: 'twintail',
        pivot: [530, 290],
        bounds: { x: 510, y: 290, w: 120, h: 480 },
      }),
    ],
    ...extra,
  };
}

function createMockRenderer() {
  const uniform2fCalls: Array<{ loc: unknown; x: number; y: number }> = [];
  const uniformLocations = new Map<string, { name: string }>();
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
    getUniformLocation: (_prog: unknown, name: unknown) => {
      const key = String(name);
      let loc = uniformLocations.get(key);
      if (!loc) {
        loc = { name: key };
        uniformLocations.set(key, loc);
      }
      return loc;
    },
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
    uniform2f(loc: unknown, x: unknown, y: unknown) {
      uniform2fCalls.push({ loc, x: Number(x), y: Number(y) });
    },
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
  return { renderer, raw, uniform2fCalls };
}

describe('rig.hairHang, options.ts refineRender, and hangSpan decoupling', () => {
  it('parses rig.hairHang in [0, 1], omits it when unset, and fingerprints contentHash only when declared', () => {
    const plain = parseRigManifest(makeRig(), PACK_ID);
    expect(plain.hairHang).toBeUndefined();
    expect(Object.hasOwn(plain, 'hairHang')).toBe(false);

    const zero = parseRigManifest(makeRig({ hairHang: 0 }), PACK_ID);
    const high = parseRigManifest(makeRig({ hairHang: 0.85 }), PACK_ID);
    const full = parseRigManifest(makeRig({ hairHang: 1 }), PACK_ID);
    expect(zero.hairHang).toBe(0);
    expect(high.hairHang).toBe(0.85);
    expect(full.hairHang).toBe(1);
    expect(zero.contentHash).not.toBe(plain.contentHash);
    expect(high.contentHash).not.toBe(zero.contentHash);

    for (const bad of [-0.01, 1.01, Number.NaN, '0.5']) {
      expect(() => parseRigManifest(makeRig({ hairHang: bad }), PACK_ID)).toThrow(/hairHang/);
    }
  });

  it('parses and validates render.hairHang in refineRender', () => {
    const base = { bangsShadow: { alpha: 0.2, offsetY: 6 } } as unknown as CharacterRenderConfig;
    const omitted = refineRender(base, { bangsShadow: {} }, 'pack');
    expect(omitted.hairHang).toBeUndefined();

    const set = refineRender(base, { bangsShadow: {}, hairHang: 0.85 }, 'pack');
    expect(set.hairHang).toBe(0.85);

    const zero = refineRender(
      { ...base, hairHang: 0.85 },
      { bangsShadow: {}, hairHang: 0 },
      'pack'
    );
    expect(zero.hairHang).toBe(0);

    for (const bad of [-0.1, 1.5, '0.8']) {
      expect(() => refineRender(base, { bangsShadow: {}, hairHang: bad }, 'pack')).toThrow(
        /hairHang/
      );
    }
  });

  it('decouples hangSpan from poseSpan, lets manifest.hairHang override renderConfig, passes restX to releaseTilt, and excludes TWINTAIL', async () => {
    const params: ParamValues = { ...createDefaultParams(), ParamAngleZ: 24 };
    const cfg: CharacterRenderConfig = { bangsShadow: { alpha: 0.2, offsetY: 6 } };

    const plainManifest = parseRigManifest(makeRig(), PACK_ID);
    const hangManifest = parseRigManifest(makeRig({ hairHang: 0.85 }), PACK_ID);
    const zeroHangManifest = parseRigManifest(makeRig({ hairHang: 0 }), PACK_ID);

    const rPlain = createMockRenderer();
    const rHang = createMockRenderer();
    const rOverride = createMockRenderer();
    await rPlain.renderer.loadRig(plainManifest, cfg);
    await rHang.renderer.loadRig(hangManifest, cfg);
    await rOverride.renderer.loadRig(zeroHangManifest, { ...cfg, hairHang: 0.9 });

    rPlain.renderer.render(params, RENDER_OPTS);
    rHang.renderer.render(params, RENDER_OPTS);
    rOverride.renderer.render(params, RENDER_OPTS);

    expect(rPlain.raw.poseSpan).toBe(0);
    expect(rPlain.raw.hangSpan).toBe(0);
    expect(rHang.raw.poseSpan).toBe(0);
    expect(rHang.raw.hangSpan).toBeGreaterThan(0);

    const partPos = (raw: ReturnType<typeof createMockRenderer>['raw'], id: string): Float32Array =>
      raw.partMap.get(id).deformedPositions;

    // Hanging hair roles must counter-rotate when manifest.hairHang is set (without faceTurn)
    for (const id of ['hair_back', 'hair_back_strand_L', 'hair_side_L']) {
      const a = partPos(rPlain.raw, id);
      const b = partPos(rHang.raw, id);
      const maxDiff = Math.max(...Array.from(a, (v, i) => Math.abs(v - b[i])));
      expect(maxDiff, `${id} should hang under rig.hairHang`).toBeGreaterThan(2);
    }

    // manifest.hairHang=0 overrides renderConfig.hairHang=0.9 (zero counter-tilt -> matches plain)
    expect(Array.from(partPos(rOverride.raw, 'hair_back'))).toEqual(
      Array.from(partPos(rPlain.raw, 'hair_back'))
    );

    // TWINTAIL is excluded from relaxHairInPlace (PR 3 owns TWINTAIL counter-roll)
    expect(Array.from(partPos(rHang.raw, 'twintail_L'))).toEqual(
      Array.from(partPos(rPlain.raw, 'twintail_L'))
    );

    // Verify restX activates releaseTilt on HAIR_BACK_STRAND, HAIR_SIDE, and frontHairInPlace when skull.rear.active
    const rearManifest = parseRigManifest(
      makeRig({
        faceTurn: { chinHeight: 1.0 },
        hairHang: 0.85,
        parts: [
          makePart('face_base', 10, { role: 'face_base' }),
          makePart('hair_back_strand_L', 3, {
            group: 'hair',
            role: 'hair_back_strand',
            pivot: [620, 412],
            bounds: { x: 600, y: 412, w: 80, h: 40 },
          }),
          makePart('hair_side_L', 25, {
            group: 'hair',
            role: 'hair_side',
            pivot: [620, 412],
            bounds: { x: 600, y: 412, w: 80, h: 40 },
          }),
          makePart('hair_bangs', 30, {
            group: 'hair',
            role: 'hair_bangs',
            pivot: [620, 412],
            bounds: { x: 600, y: 412, w: 80, h: 40 },
          }),
        ],
      }),
      PACK_ID
    );
    const rearCfg: CharacterRenderConfig = {
      bangsShadow: { alpha: 0.2, offsetY: 6 },
      frontHairUnified: true,
      headSolid: {
        at: [432, 300],
        radii: [140, 160, 80],
        turn: 26,
        up: 16,
        down: 18,
        neck: [20, 8, 8],
      },
      backHairGlobe: { rim: 30, drapeDepth: 60 },
    };
    const rRear = createMockRenderer();
    await rRear.renderer.loadRig(rearManifest, rearCfg);
    rRear.renderer.render(params, RENDER_OPTS);
    expect(rRear.raw.skull.rear.active).toBe(true);

    // At (bx0=680, by0=452) with headBase0=(432,340), neckBase0Y=410, hangSpan=96:
    // smoothstep(below=42 / 384) = 0.033 vs releaseTilt(dx=248, dy=112, 96) > 0.24
    const span = rRear.raw.hangSpan as number;
    const rtW = releaseTilt(680 - 432, 452 - 340, span);
    const below = Math.max(0, 452 - 410);
    const smT = Math.min(1, below / (4 * span));
    const smW = smT * smT * (3 - 2 * smT);
    expect(rtW).toBeGreaterThan(smW * 3);

    // Compare relaxHairInPlace(452, 680) vs relaxHairInPlace(452) directly on the live frame state
    rRear.raw.tmpX = 680;
    rRear.raw.tmpY = 452;
    rRear.raw.relaxHairInPlace(452, 680);
    const withRestX = [rRear.raw.tmpX as number, rRear.raw.tmpY as number];

    rRear.raw.tmpX = 680;
    rRear.raw.tmpY = 452;
    rRear.raw.relaxHairInPlace(452);
    const withoutRestX = [rRear.raw.tmpX as number, rRear.raw.tmpY as number];
    expect(
      Math.hypot(withRestX[0] - withoutRestX[0], withRestX[1] - withoutRestX[1])
    ).toBeGreaterThan(5);

    // Confirm HAIR_BACK_STRAND and frontHairInPlace (HAIR_SIDE / HAIR_BANGS) used restX (matching releaseTilt)
    const rNoUnified = createMockRenderer();
    await rNoUnified.renderer.loadRig(rearManifest, { ...rearCfg, frontHairUnified: false });
    rNoUnified.renderer.render(params, RENDER_OPTS);

    for (const [label, harness, id] of [
      ['HAIR_BACK_STRAND', rRear, 'hair_back_strand_L'],
      ['frontHairInPlace(HAIR_SIDE)', rRear, 'hair_side_L'],
      ['frontHairInPlace(HAIR_BANGS)', rRear, 'hair_bangs'],
      ['HAIR_SIDE', rNoUnified, 'hair_side_L'],
    ] as const) {
      const part = harness.raw.partMap.get(id);
      const lastIdx = part.deformedPositions.length - 2;
      const actualX = part.deformedPositions[lastIdx];
      const actualY = part.deformedPositions[lastIdx + 1];
      // Verify that turning off rear.active changes the vertex (proving releaseTilt ran via restX)
      const rNoDrape = createMockRenderer();
      await rNoDrape.renderer.loadRig(rearManifest, {
        ...rearCfg,
        frontHairUnified: harness === rRear,
        backHairGlobe: { rim: 30 },
      });
      rNoDrape.renderer.render(params, RENDER_OPTS);
      const refPart = rNoDrape.raw.partMap.get(id);
      const dist = Math.hypot(
        actualX - refPart.deformedPositions[lastIdx],
        actualY - refPart.deformedPositions[lastIdx + 1]
      );
      expect(dist, `${label} should activate releaseTilt with restX`).toBeGreaterThan(5);
    }
  });
});

describe('hairKeyforms V > 1.6 rational drape decay', () => {
  it('stays bit-identical for v <= 1.6 and has C^1 join at v = 1.6', () => {
    const outJaw = { du: 0, dv: 0 };
    const outJustBelow = { du: 0, dv: 0 };
    hairKeyformOffset(HAIR_KEYFORMS.side, 1.6, HAIR_KEYFORM_MAX_V, 1, 0, outJaw);
    hairKeyformOffset(HAIR_KEYFORMS.side, 1.6, HAIR_KEYFORM_MAX_V + 1e-4, 1, 0, outJustBelow);
    // Exact bottom row of side.turn at u=+1.6 is -15 / 100 (sample clamps y at NV - 1.0001)
    expect(outJaw.du).toBeCloseTo(-0.15, 5);
    // Zero-slope rational join: O((1e-4 / 1.6)^2) ~ 4e-9
    expect(Math.abs(outJustBelow.du - outJaw.du)).toBeLessThan(1e-7);

    const outBackJaw = { du: 0, dv: 0 };
    hairKeyformOffset(HAIR_KEYFORMS.back, -1.6, HAIR_KEYFORM_MAX_V, 1, 0, outBackJaw);
    // Exact bottom row of back.turn at u=-1.6 (col 2) is -9 / 100
    expect(outBackJaw.du).toBeCloseTo(-0.09, 5);
  });

  it('decays monotonically with zero sign flip on side.turn (u=+1.6) and zero amplification on back.turn (u=-1.6)', () => {
    const vs = [1.6, 2.0, 3.0, 4.0, 6.0, 8.0, 10.0, 12.0];
    let prevSideAbs = Infinity;
    let prevBackAbs = Infinity;
    const out = { du: 0, dv: 0 };

    for (const v of vs) {
      hairKeyformOffset(HAIR_KEYFORMS.side, 1.6, v, 1, 0, out);
      expect(out.du, `side.turn at v=${v} must not flip sign`).toBeLessThan(0);
      expect(Math.abs(out.du), `side.turn at v=${v} must decay monotonically`).toBeLessThanOrEqual(
        prevSideAbs
      );
      prevSideAbs = Math.abs(out.du);

      hairKeyformOffset(HAIR_KEYFORMS.back, -1.6, v, 1, 0, out);
      expect(out.du, `back.turn at v=${v} must stay negative`).toBeLessThan(0);
      expect(Math.abs(out.du), `back.turn at v=${v} must not amplify`).toBeLessThanOrEqual(
        prevBackAbs
      );
      prevBackAbs = Math.abs(out.du);
    }

    // Far waist/knee tips decay well below 0.05x
    expect(prevSideAbs).toBeLessThan(0.01);
    expect(prevBackAbs).toBeLessThan(0.01);
  });
});

describe('SkullSurface headAnchor+headSolid, TWINTAIL/BUTTERFLY rear projection, and eye-line neckU/V', () => {
  it('passes (anchorU, anchorV) to solidOffset when headAnchor + headSolid are active', () => {
    const manifest = parseRigManifest(makeRig({ faceTurn: { chinHeight: 1.0 } }), PACK_ID);
    const skull = new SkullSurface();
    skull.prepare(manifest, 96, 1, 0.4);
    skull.solid = skull.solidFrom({
      at: [432, 300],
      radii: [140, 160, 80],
      turn: 26,
      up: 16,
      down: 18,
      neck: [20, 8, 8],
      headwear: { depth: 60 },
    });
    skull.anchorAt(432, 210, 0, false);
    skull.anchorDepth = 60 / 96;

    skull.project(360, 180, Role.PROP_HEAD, false);
    const dx1 = skull.x - 360;
    const dy1 = skull.y - 180;

    skull.project(520, 260, Role.PROP_HEAD, false);
    const dx2 = skull.x - 520;
    const dy2 = skull.y - 260;

    // A rigid anchored part on headSolid must translate every vertex by the exact same offset.
    expect(dx1).toBeCloseTo(dx2, 8);
    expect(dy1).toBeCloseTo(dy2, 8);
  });

  it('projects TWINTAIL and BUTTERFLY behind the skull (du * yaw < 0)', () => {
    const manifest = parseRigManifest(makeRig({ faceTurn: { chinHeight: 1.0 } }), PACK_ID);
    const skull = new SkullSurface();

    for (const yaw of [-1, 1]) {
      skull.prepare(manifest, 96, yaw, 0);
      for (const [x, y] of [
        [300, 340],
        [564, 340],
        [580, 560],
      ]) {
        skull.project(x, y, Role.TWINTAIL, false);
        expect((skull.x - x) * yaw, `TWINTAIL at (${x},${y}) yaw=${yaw}`).toBeLessThan(0);
      }
      for (const [x, y] of [
        [355, 175],
        [432, 290],
        [540, 210],
        [310, 330],
      ]) {
        skull.project(x, y, Role.BUTTERFLY, false);
        expect((skull.x - x) * yaw, `BUTTERFLY at (${x},${y}) yaw=${yaw}`).toBeLessThan(0);
      }
    }
  });

  it('rotates neckU/V into eye-line coordinates at eyeAngle=-26 deg with zero pitch-to-yaw leak', () => {
    const angleRad = (-26 * Math.PI) / 180;
    const halfSpan = 48;
    const cx = 432;
    const cy = 290;
    const manifest = parseRigManifest(
      makeRig({
        faceTurn: { chinHeight: 1.0 },
        eyeLCenter: [cx + halfSpan * Math.cos(angleRad), cy + halfSpan * Math.sin(angleRad)],
        eyeRCenter: [cx - halfSpan * Math.cos(angleRad), cy - halfSpan * Math.sin(angleRad)],
      }),
      PACK_ID
    );
    const skull = new SkullSurface();
    const span = 96;
    skull.prepare(manifest, span, 0, 1);
    skull.setNeckShift(0, -10);

    // Exact inverse rotation of (neckU, neckV) back into canvas space has 0 pitch->yaw leak
    const c = Math.cos(skull.eyeAngle);
    const s = Math.sin(skull.eyeAngle);
    expect((skull.neckU * c - skull.neckV * s) * span).toBeCloseTo(0, 10);
    expect((skull.neckU * s + skull.neckV * c) * span).toBeCloseTo(-10, 10);

    // Project a far-below hair point where hairKeyforms att -> 0 so output shift is purely -neck shift.
    const x = cx;
    const y = cy + 2000 * span;
    skull.project(x, y, Role.HAIR_BACK_STRAND, false);
    // Pure vertical canvas neck shift (0, -10) must subtract cleanly with ~0 horizontal leak
    expect(Math.abs(skull.x - x)).toBeLessThan(1e-4);
    expect(skull.y - y).toBeCloseTo(10, 3);

    // Pure horizontal canvas neck shift (4, 0) must produce ~0 vertical leak
    skull.prepare(manifest, span, 1, 0);
    skull.setNeckShift(4, 0);
    expect((skull.neckU * c - skull.neckV * s) * span).toBeCloseTo(4, 10);
    expect((skull.neckU * s + skull.neckV * c) * span).toBeCloseTo(0, 10);
    skull.project(x, y, Role.HAIR_BACK_STRAND, false);
    expect(skull.x - x).toBeCloseTo(-4, 3);
    expect(Math.abs(skull.y - y)).toBeLessThan(1e-4);
  });
});

describe('headRange consistency across physics, CuteRigPlayer, SkullSurface, and webglRenderer', () => {
  it('scales head-driven physics impulses & gravity sway by setHeadRange while keeping undefined/{1,1,1} bit-identical', () => {
    const runImpulse = (range: { x: number; y: number; z: number } | undefined | 'none') => {
      const eng = new Live2DPhysicsEngine();
      if (range !== 'none') eng.setHeadRange(range);
      const out = {
        hairFront: 0,
        hairSide2: 0,
        hairBack2: 0,
        ear: 0,
        bustX: 0,
        bustY: 0,
      };
      for (let i = 0; i < 40; i++) {
        const ramp = i < 10 ? 0 : i < 16 ? (i - 10) / 6 : 1;
        const p = eng.update(
          1 / 60,
          {
            ...createDefaultParams(),
            ParamAngleX: 10 * ramp,
            ParamAngleY: 10 * ramp,
            ParamAngleZ: 10 * ramp,
          },
          PHYSICS_CFG,
          false
        );
        out.hairFront = Math.max(out.hairFront, Math.abs(p.ParamHairFront));
        out.hairSide2 = Math.max(out.hairSide2, Math.abs(p.ParamHairSide2));
        out.hairBack2 = Math.max(out.hairBack2, Math.abs(p.ParamHairBack2));
        out.ear = Math.max(out.ear, Math.abs(p.ParamCatEarBounce));
        out.bustX = Math.max(out.bustX, Math.abs(p.ParamBustX));
        out.bustY = Math.max(out.bustY, Math.abs(p.ParamBustY));
      }
      return out;
    };

    const baseline = runImpulse('none');
    expect(runImpulse(undefined)).toEqual(baseline);
    expect(runImpulse({ x: 1, y: 1, z: 1 })).toEqual(baseline);

    const half = runImpulse({ x: 0.5, y: 0.5, z: 0.5 });
    expect(half.hairFront).toBeGreaterThan(0.01);
    expect(half.hairSide2).toBeGreaterThan(0.01);
    expect(half.bustX).toBeGreaterThan(0.005);
    expect(half.bustY).toBeGreaterThan(0.005);
    // Half headRange halves impulses/sway on head-driven chains and bust velocity terms
    expect(half.hairSide2).toBeLessThan(baseline.hairSide2 * 0.65);
    expect(half.hairBack2).toBeLessThan(baseline.hairBack2 * 0.65);
    expect(half.ear).toBeLessThan(baseline.ear * 0.65);
    expect(half.bustX / baseline.bustX).toBeCloseTo(0.5, 2);

    // Isolate ParamAngleY -> bustY without quadratic bustX^2 pendulum-arc coupling
    const runPitchBustY = (range: { x: number; y: number; z: number } | undefined) => {
      const eng = new Live2DPhysicsEngine();
      eng.setHeadRange(range);
      let peakY = 0;
      for (let i = 0; i < 40; i++) {
        const ramp = i < 10 ? 0 : i < 16 ? (i - 10) / 6 : 1;
        const p = eng.update(
          1 / 60,
          { ...createDefaultParams(), ParamAngleY: 5 * ramp },
          PHYSICS_CFG,
          false
        );
        peakY = Math.max(peakY, Math.abs(p.ParamBustY));
      }
      return peakY;
    };
    const baseBustY = runPitchBustY(undefined);
    const halfBustY = runPitchBustY({ x: 0.5, y: 0.5, z: 0.5 });
    expect(halfBustY / baseBustY).toBeCloseTo(0.5, 2);

    // Steady-state gravity sway from ParamAngleZ alone is halved (measure delta vs neutral)
    const steadyZ = (range: { x: number; y: number; z: number } | undefined) => {
      const tilt = new Live2DPhysicsEngine();
      const calm = new Live2DPhysicsEngine();
      tilt.setHeadRange(range);
      calm.setHeadRange(range);
      let diff = 0;
      for (let i = 0; i < 300; i++) {
        const a = tilt.update(
          1 / 60,
          { ...createDefaultParams(), ParamAngleZ: 20 },
          PHYSICS_CFG,
          false
        );
        const b = calm.update(1 / 60, createDefaultParams(), PHYSICS_CFG, false);
        diff = a.ParamHairSide2 - b.ParamHairSide2;
      }
      return diff;
    };
    const fullZ = steadyZ(undefined);
    const halfZ = steadyZ({ x: 0.5, y: 0.5, z: 0.5 });
    expect(Math.abs(fullZ)).toBeGreaterThan(0.05);
    expect(halfZ / fullZ).toBeCloseTo(0.5, 2);
  });

  it('wires manifest.headRange into CuteRigPlayer.physics on loadManifest', async () => {
    const stubRenderer: PlayerRendererLike = {
      async loadRig() {},
      updatePartState() {},
      render() {},
      dispose() {},
    };
    const player = new CuteRigPlayer(null, {
      renderer: stubRenderer,
      autoPlay: false,
      cursorFollow: false,
      autoBlink: false,
      autoBreath: false,
      physicsConfig: PHYSICS_CFG,
    });
    const halfManifest = parseRigManifest(
      makeRig({ headRange: { x: 0.5, y: 0.5, z: 0.5 } }),
      PACK_ID
    );
    await player.loadManifest(halfManifest);

    // Compare player's physics against a standalone engine with setHeadRange(0.5)
    // (loadManifest executes an initial step(0) right after reset())
    const ref = new Live2DPhysicsEngine();
    ref.setChains(halfManifest.physics, halfManifest.physicsFps);
    ref.setHeadRange(halfManifest.headRange);
    ref.reset();
    ref.update(0, createDefaultParams(), PHYSICS_CFG, false);

    const refUnscaled = new Live2DPhysicsEngine();
    refUnscaled.setChains(halfManifest.physics, halfManifest.physicsFps);
    refUnscaled.reset();
    refUnscaled.update(0, createDefaultParams(), PHYSICS_CFG, false);

    player.setParams({ ParamAngleX: 20, ParamAngleZ: 20 });
    let pOut = createDefaultParams();
    let rOut = createDefaultParams();
    let uOut = createDefaultParams();
    for (let i = 0; i < 40; i++) {
      pOut = player.step(1 / 60);
      rOut = ref.update(
        1 / 60,
        { ...createDefaultParams(), ParamAngleX: 20, ParamAngleZ: 20 },
        PHYSICS_CFG,
        false
      );
      uOut = refUnscaled.update(
        1 / 60,
        { ...createDefaultParams(), ParamAngleX: 20, ParamAngleZ: 20 },
        PHYSICS_CFG,
        false
      );
    }
    expect(pOut.ParamHairSide2).toBeCloseTo(rOut.ParamHairSide2, 6);
    expect(Math.abs(pOut.ParamHairSide2 - uOut.ParamHairSide2)).toBeGreaterThan(0.1);
    player.destroy();
  });

  it('clamps SkullSurface, pivotU, fNeckFollowX, and uHeadAngles when headRange > 1', async () => {
    const manifest = parseRigManifest(
      makeRig({
        faceTurn: { chinHeight: 1.0 },
        headRange: { x: 1.5, y: 1.5, z: 1.0 },
      }),
      PACK_ID
    );
    const cfg: CharacterRenderConfig = { bangsShadow: { alpha: 0.2, offsetY: 6 } };

    // At ParamAngleX=20, ParamAngleY=20 with headRange=1.5 -> fTurnX=1.0, fTurnY=1.0
    // At ParamAngleX=30, ParamAngleY=30 with headRange=1.5 -> fTurnX=1.5, fTurnY=1.5 (must clamp to 1.0)
    const rAtOne = createMockRenderer();
    const rOver = createMockRenderer();
    await rAtOne.renderer.loadRig(manifest, cfg);
    await rOver.renderer.loadRig(manifest, cfg);

    rAtOne.renderer.render(
      { ...createDefaultParams(), ParamAngleX: 20, ParamAngleY: 20 },
      RENDER_OPTS
    );
    rOver.renderer.render(
      { ...createDefaultParams(), ParamAngleX: 30, ParamAngleY: 30 },
      RENDER_OPTS
    );

    expect(rOver.raw.skull.pivotU).toBeCloseTo(rAtOne.raw.skull.pivotU, 8);
    expect(rOver.raw.fNeckFollowX).toBeCloseTo(rAtOne.raw.fNeckFollowX, 8);

    // u_headAngles shader uniform must be clamped to [-1, 1]
    const headAngleUniforms = rOver.uniform2fCalls.filter(
      (c) => (c.loc as { name: string }).name === 'u_headAngles' && (c.x !== 0 || c.y !== 0)
    );
    expect(headAngleUniforms.length).toBeGreaterThan(0);
    for (const u of headAngleUniforms) {
      expect(Math.abs(u.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(u.y)).toBeLessThanOrEqual(1);
    }

    // Direct SkullSurface.prepare clamp check: yaw=1.5 matches yaw=1.0
    const s1 = new SkullSurface();
    const s15 = new SkullSurface();
    s1.prepare(manifest, 96, 1.0, 1.0);
    s15.prepare(manifest, 96, 1.5, 1.5);
    s1.project(460, 340, Role.NOSE, true);
    s15.project(460, 340, Role.NOSE, true);
    expect(s15.x).toBeCloseTo(s1.x, 8);
    expect(s15.y).toBeCloseTo(s1.y, 8);
  });

  it('applies headRange-scaled degrees to preparePout and angleOpacity when head9AxisDeformers is empty, leaving head9Axis rigs unscaled', async () => {
    const poutRig = (extra: Record<string, unknown> = {}) =>
      makeRig({
        parts: [
          makePart('face_base', 10, { role: 'face_base' }),
          makePart('mouth_cavity', 15, { role: 'mouth_cavity' }),
          makePart('mouth_pout', 16, {
            role: 'mouth_pout',
            angleOpacity: { x: { minOpacity: 0, maxOpacity: 1, fadeOutStart: 10, fadeOutEnd: 20 } },
          }),
          makePart('cheek_shade', 18, {
            role: 'face_extra',
            angleOpacity: { x: { minOpacity: 0, maxOpacity: 1, fadeOutStart: 10, fadeOutEnd: 20 } },
          }),
        ],
        ...extra,
      });

    const mHalf = parseRigManifest(poutRig({ headRange: { x: 0.5, y: 0.5, z: 0.5 } }), PACK_ID);
    const mPlain = parseRigManifest(poutRig(), PACK_ID);
    const cfg: CharacterRenderConfig = { bangsShadow: { alpha: 0.2, offsetY: 6 } };

    // With headRange.x=0.5 at ParamAngleX=30, scaled angle is 15 deg (midpoint fade ~0.5),
    // matching plain rig at ParamAngleX=15 (whereas unscaled 30 deg would fade completely to 0).
    const rHalf = createMockRenderer();
    const rPlain15 = createMockRenderer();
    const rPlain30 = createMockRenderer();
    await rHalf.renderer.loadRig(mHalf, cfg);
    await rPlain15.renderer.loadRig(mPlain, cfg);
    await rPlain30.renderer.loadRig(mPlain, cfg);

    const pBase = { ...createDefaultParams(), ParamMouthOpenY: 0.8, ParamMouthPucker: 1 };
    rHalf.renderer.render({ ...pBase, ParamAngleX: 30 }, RENDER_OPTS);
    rPlain15.renderer.render({ ...pBase, ParamAngleX: 15 }, RENDER_OPTS);
    rPlain30.renderer.render({ ...pBase, ParamAngleX: 30 }, RENDER_OPTS);

    expect(rPlain30.raw.partMap.get('cheek_shade').liveOpacity).toBe(0);
    expect(rHalf.raw.partMap.get('cheek_shade').liveOpacity).toBeCloseTo(
      rPlain15.raw.partMap.get('cheek_shade').liveOpacity,
      6
    );
    expect(rHalf.raw.partMap.get('cheek_shade').liveOpacity).toBeGreaterThan(0.4);
    expect(rHalf.raw.fPoutBlend).toBeCloseTo(rPlain15.raw.fPoutBlend, 6);
    expect(rHalf.raw.fPoutBlend).toBeGreaterThan(0.4);
    expect(rPlain30.raw.fPoutBlend).toBe(0);

    // With head9AxisDeformers present, angleOpacity & preparePout stay unscaled by headRange
    const zeros9 = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    const shift9 = [5, 5, 5, 5, 5, 5, 5, 5, 5];
    const mWith9Axis = parseRigManifest(
      poutRig({
        format: 4,
        headRange: { x: 0.5, y: 0.5, z: 0.5 },
        deformers: [
          {
            id: 'head_turn',
            name: 'head_turn',
            parts: ['face_base'],
            bounds: { x: 300, y: 200, w: 300, h: 300 },
            lattice: [2, 2],
            keyforms: {
              axes: ['ParamAngleX'],
              keys: [[-30, 0, 30]],
              forms: [
                { dx: shift9.map((v) => -v), dy: zeros9 },
                { dx: zeros9, dy: zeros9 },
                { dx: shift9, dy: zeros9 },
              ],
            },
          },
        ],
      }) as Record<string, unknown>,
      PACK_ID
    );
    const r9Axis = createMockRenderer();
    await r9Axis.renderer.loadRig(mWith9Axis, cfg);
    expect(r9Axis.raw.head9AxisDeformers.length).toBeGreaterThan(0);
    r9Axis.renderer.render({ ...pBase, ParamAngleX: 30 }, RENDER_OPTS);
    expect(r9Axis.raw.partMap.get('cheek_shade').liveOpacity).toBe(0);
    expect(r9Axis.raw.fPoutBlend).toBe(0);
  });
});
