import { describe, expect, it } from 'vitest';
import { parseRigManifest } from '../src/characters/parseRig.ts';
import { mouthOpenWithTongue } from '../src/engine/trackingMouth.ts';
import { Live2DWebGLRenderer } from '../src/engine/webglRenderer.ts';
import { IPhoneVtsTracker, createDefaultTrackingConfig } from '../src/tracking.ts';
import {
  createDefaultParams,
  type CharacterId,
  type CharacterRenderConfig,
  type RenderOptions,
} from '../src/types/live2d.ts';

const PACK_ID = 'blep-stencil-test' as CharacterId;

const RENDER_OPTS: RenderOptions = {
  showMeshWireframe: false,
  showPivots: false,
  showBounds: false,
  zoom: 1,
  panX: 0,
  panY: 0,
  backgroundStyle: 'transparent',
  head9AxisEnabled: false,
  timeSec: 0,
};

const GL_CONST = {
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
  ALWAYS: 0x0207,
  EQUAL: 0x0202,
  NOTEQUAL: 0x0205,
  LESS: 0x0201,
  KEEP: 0x1e00,
  REPLACE: 0x1e01,
  INCR: 0x1e02,
  TRIANGLES: 0x0004,
  LINES: 0x0001,
  UNSIGNED_SHORT: 0x1403,
  TEXTURE0: 0x84c0,
  TEXTURE1: 0x84c1,
  TEXTURE_2D: 0x0de1,
  ONE: 1,
  DST_COLOR: 0x0306,
  DST_ALPHA: 0x0304,
  ONE_MINUS_SRC_ALPHA: 0x0303,
  ONE_MINUS_DST_ALPHA: 0x0305,
} as const;

interface DrawRecord {
  partId: string;
  mode: number;
  stencilEnabled: boolean;
  stencilFunc: [number, number, number];
  stencilOp: [number, number, number];
  colorMask: [boolean, boolean, boolean, boolean];
}

function makePart(
  id: string,
  zIndex: number,
  extra: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    id,
    name: id,
    group: 'face',
    zIndex,
    pivot: [432, 348],
    meshCols: 4,
    meshRows: 4,
    src: `./parts/${id}.png`,
    bounds: { x: 400, y: 320, w: 64, h: 64 },
    visible: true,
    opacity: 1,
    ...extra,
  };
}

function makeRig(parts: Array<Record<string, unknown>>) {
  return {
    schema: 2,
    modelName: 'BlepStencilRig',
    version: '1.0.0',
    canvasWidth: 864,
    canvasHeight: 1152,
    headPivot: [432, 340],
    neckPivot: [432, 410],
    eyeLCenter: [485, 290],
    eyeRCenter: [379, 290],
    mouthCenter: [432, 348],
    bust: false,
    parts,
  };
}

function createTracingRenderer() {
  const draws: DrawRecord[] = [];
  let stencilOnlyClears = 0;
  let currentMode = 0;
  let stencilEnabled = false;
  let stencilFunc: [number, number, number] = [GL_CONST.ALWAYS, 0, 0xff];
  let stencilOp: [number, number, number] = [GL_CONST.KEEP, GL_CONST.KEEP, GL_CONST.KEEP];
  let colorMask: [boolean, boolean, boolean, boolean] = [true, true, true, true];
  let boundTexture: unknown = null;
  let nextTexId = 1;
  const textureToPart = new Map<unknown, string>();

  const resetTrace = () => {
    draws.length = 0;
    stencilOnlyClears = 0;
  };

  const gl = new Proxy(
    {
      ...GL_CONST,
      drawingBufferWidth: 864,
      drawingBufferHeight: 1152,
      isContextLost: () => false,
      createShader: () => ({}),
      createProgram: () => ({}),
      createTexture: () => ({ texId: nextTexId++ }),
      createBuffer: () => ({}),
      createVertexArray: () => ({}),
      createFramebuffer: () => ({}),
      getShaderParameter: () => true,
      getProgramParameter: () => true,
      getShaderInfoLog: () => '',
      getProgramInfoLog: () => '',
      getUniformLocation: (_prog: unknown, name: string) => ({ name }),
      getAttribLocation: () => 0,
      getExtension: () => null,
      getParameter: (pname: number) =>
        pname === GL_CONST.MAX_VIEWPORT_DIMS ? new Int32Array([4096, 4096]) : 4096,
      bindTexture: (_target: number, tex: unknown) => {
        boundTexture = tex;
      },
      uniform1i: (loc: { name?: string } | null, value: number) => {
        if (loc?.name === 'u_mode') currentMode = value;
      },
      enable: (cap: number) => {
        if (cap === GL_CONST.STENCIL_TEST) stencilEnabled = true;
      },
      disable: (cap: number) => {
        if (cap === GL_CONST.STENCIL_TEST) stencilEnabled = false;
      },
      stencilFunc: (func: number, ref: number, mask: number) => {
        stencilFunc = [func, ref, mask];
      },
      stencilOp: (fail: number, zfail: number, zpass: number) => {
        stencilOp = [fail, zfail, zpass];
      },
      colorMask: (r: boolean, g: boolean, b: boolean, a: boolean) => {
        colorMask = [r, g, b, a];
      },
      clear: (mask: number) => {
        if (mask === GL_CONST.STENCIL_BUFFER_BIT) stencilOnlyClears++;
      },
      drawElements: () => {
        draws.push({
          partId: textureToPart.get(boundTexture) ?? 'unknown',
          mode: currentMode,
          stencilEnabled,
          stencilFunc: [...stencilFunc],
          stencilOp: [...stencilOp],
          colorMask: [...colorMask],
        });
      },
    } as Record<string, unknown>,
    {
      get(target, prop) {
        if (prop in target) return target[prop as string];
        if (typeof prop === 'string' && prop === prop.toUpperCase()) return 0x9999;
        return () => undefined;
      },
    }
  );

  const canvas = {
    width: 864,
    height: 1152,
    clientWidth: 864,
    clientHeight: 1152,
    ownerDocument: { defaultView: { devicePixelRatio: 1 } },
    getContext: (kind: string) => (kind === 'webgl2' ? gl : null),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    getBoundingClientRect: () => ({ width: 864, height: 1152, left: 0, top: 0 }),
  } as unknown as HTMLCanvasElement;

  const dummyImage = {
    naturalWidth: 32,
    naturalHeight: 32,
    width: 32,
    height: 32,
  } as unknown as HTMLImageElement;

  const renderer = new Live2DWebGLRenderer(canvas, {
    loadImage: async () => dummyImage,
  });

  const indexPartTextures = () => {
    textureToPart.clear();
    const partMap = (
      renderer as unknown as {
        partMap: Map<string, { texture: unknown }>;
      }
    ).partMap;
    for (const [id, part] of partMap.entries()) {
      textureToPart.set(part.texture, id);
    }
  };

  const getLiveOpacity = (id: string): number => {
    const partMap = (
      renderer as unknown as {
        partMap: Map<string, { liveOpacity: number }>;
      }
    ).partMap;
    const part = partMap.get(id);
    if (!part) throw new Error(`Missing part ${id}`);
    return part.liveOpacity;
  };

  return {
    renderer,
    draws,
    getStencilOnlyClears: () => stencilOnlyClears,
    resetTrace,
    indexPartTextures,
    getLiveOpacity,
  };
}

function stepIphone(blendShapes: Record<string, number>, mirror = true) {
  const tracker = new IPhoneVtsTracker();
  const internal = tracker as unknown as {
    status: ReturnType<IPhoneVtsTracker['getStatus']>;
    lastPacketMs: number;
    latestPacket: Record<string, unknown>;
  };
  internal.status = { ...tracker.getStatus(), connected: true, receiving: true };
  internal.lastPacketMs = performance.now();
  internal.latestPacket = {
    timestamp: Date.now(),
    hotkey: -1,
    faceFound: true,
    rotation: { x: 0, y: 0, z: 0 },
    position: { x: 0, y: 0, z: 0 },
    eyeLeft: { x: 0, y: 0, z: 0 },
    eyeRight: { x: 0, y: 0, z: 0 },
    blendShapes,
    pps: 60,
  };
  return tracker.step(
    createDefaultTrackingConfig({
      mode: 'webcam',
      mirror,
      mouthSensitivity: 1,
    })
  );
}

describe('iPhone tracker purity for closed-mouth blep', () => {
  it('emits raw ParamMouthOpenY === 0 and independent ParamMouthTongueOut on jawOpen=0, tongueOut=0.9', () => {
    for (const mirror of [true, false]) {
      const frame = stepIphone({ jawOpen: 0, mouthClose: 0.4, tongueOut: 0.9 }, mirror);
      expect(frame.params?.ParamMouthTongueOut).toBeGreaterThan(0.7);
      expect(frame.params?.ParamMouthOpenY).toBe(0);
      expect(frame.telemetry.jawOpen).toBe(0);
    }

    const openFrame = stepIphone({ jawOpen: 0.8, tongueOut: 0.9 }, true);
    expect(openFrame.params?.ParamMouthOpenY).toBeGreaterThan(0.9);
    expect(openFrame.telemetry.jawOpen).toBeGreaterThan(0.9);

    // Public helper stays exported and keeps its documented behavior
    expect(mouthOpenWithTongue(0, 0.8)).toBeGreaterThan(0.2);
    expect(mouthOpenWithTongue(0, 0.8, true)).toBe(0);
  });
});

describe('parseRig authoredOpacity role-resolution order', () => {
  it('resolves explicit role before applying authoredOpacity to opacity: 0 layers', () => {
    const manifest = parseRigManifest(
      makeRig([
        makePart('blep_tip', 25, { role: 'mouth_tongue_out', opacity: 0, visible: true }),
        makePart('custom_blink_L', 26, { role: 'eye_closed', opacity: 0, visible: true }),
        makePart('eye_closed_L', 27, { role: 'face_extra', opacity: 0, visible: true }),
      ]),
      PACK_ID
    );
    expect(manifest.parts.find((p) => p.id === 'blep_tip')?.opacity).toBe(1);
    expect(manifest.parts.find((p) => p.id === 'custom_blink_L')?.opacity).toBe(1);
    expect(manifest.parts.find((p) => p.id === 'eye_closed_L')?.opacity).toBe(0);
  });
});

describe('renderer isDrawn alignment & closed-blep visibility', () => {
  it('supports closed blep with drawn mouth_tongue_out and falls back when opacity is below DRAW_FLOOR (0.002)', async () => {
    const raw = makeRig([
      makePart('face_base', 10, { role: 'face_base' }),
      makePart('mouth_cavity', 20, { role: 'mouth_cavity' }),
      makePart('mouth_tongue', 21, { role: 'mouth_tongue', clipBy: 'mouth_cavity' }),
      makePart('mouth_closed', 22, { role: 'mouth_closed' }),
      makePart('blep_tip', 23, { role: 'mouth_tongue_out', opacity: 0 }),
    ]);
    const manifest = parseRigManifest(raw, PACK_ID);
    const { renderer, draws, resetTrace, indexPartTextures, getLiveOpacity } =
      createTracingRenderer();
    await renderer.loadRig(manifest, { bangsShadow: { alpha: 0, offsetY: 0 } });
    indexPartTextures();

    // 1. Drawn mouth_tongue_out: closed mouth stays shut while blep layer renders
    resetTrace();
    renderer.render(
      { ...createDefaultParams(), ParamMouthOpenY: 0, ParamMouthTongueOut: 0.9 },
      RENDER_OPTS
    );
    expect(getLiveOpacity('mouth_closed')).toBe(1);
    expect(getLiveOpacity('mouth_cavity')).toBe(0);
    expect(getLiveOpacity('blep_tip')).toBeGreaterThan(0.9);
    expect(draws.some((d) => d.partId === 'blep_tip' && d.mode === 0)).toBe(true);
    expect(draws.some((d) => d.mode === 5)).toBe(false);

    // 2. Open mouth with drawn mouth_tongue_out: both cavity and blep layer render
    resetTrace();
    renderer.render(
      { ...createDefaultParams(), ParamMouthOpenY: 0.8, ParamMouthTongueOut: 0.9 },
      RENDER_OPTS
    );
    expect(getLiveOpacity('mouth_cavity')).toBeGreaterThan(0.9);
    expect(getLiveOpacity('blep_tip')).toBeGreaterThan(0.9);

    // 3. Sub-DRAW_FLOOR opacity (0.002 <= 0.004): ignored by isDrawn -> 0.30 fallback floor & mode=5 over-lip pass fire
    renderer.updatePartState({ blep_tip: { visible: true, opacity: 0.002 } });
    resetTrace();
    renderer.render(
      { ...createDefaultParams(), ParamMouthOpenY: 0, ParamMouthTongueOut: 0.9 },
      RENDER_OPTS
    );
    expect(getLiveOpacity('mouth_cavity')).toBeGreaterThan(0.9);
    expect(getLiveOpacity('mouth_closed')).toBeLessThan(0.1);
    expect(draws.some((d) => d.partId === 'blep_tip')).toBe(false);
    expect(draws.some((d) => d.partId === 'mouth_tongue' && d.mode === 5)).toBe(true);
  });
});

describe('maskOnly exclusion from layers.cavity', () => {
  it('keeps maskOnly MOUTH_CAVITY parts out of layers.cavity so over-lip tongue mode=5 still draws', async () => {
    const raw = makeRig([
      makePart('face_base', 10, { role: 'face_base' }),
      makePart('mouth_cavity', 20, { role: 'mouth_cavity' }),
      makePart('mouth_tongue', 21, { role: 'mouth_tongue', clipBy: 'mouth_cavity' }),
      makePart('mouth_cavity_teeth_mask', 25, { role: 'mouth_cavity', maskOnly: true }),
      makePart('mouth_teeth', 26, { role: 'mouth_teeth', clipBy: 'mouth_cavity_teeth_mask' }),
    ]);
    const manifest = parseRigManifest(raw, PACK_ID);
    const { renderer, draws, resetTrace, indexPartTextures } = createTracingRenderer();
    await renderer.loadRig(manifest, { bangsShadow: { alpha: 0, offsetY: 0 } });
    indexPartTextures();

    resetTrace();
    renderer.render(
      { ...createDefaultParams(), ParamMouthOpenY: 0.8, ParamMouthTongueOut: 0.9 },
      RENDER_OPTS
    );

    expect(draws.some((d) => d.partId === 'mouth_cavity_teeth_mask' && d.mode === 0)).toBe(false);
    expect(draws.some((d) => d.partId === 'mouth_tongue' && d.mode === 5)).toBe(true);
  });
});

describe('stencil lastMask caching on non-skull path', () => {
  it('shares a single stencil mask write across consecutive normal and clipInvert draws', async () => {
    const raw = makeRig([
      makePart('face_base', 10, { role: 'face_base' }),
      makePart('eye_L_sclera', 15, { role: 'eye_sclera', side: 'L' }),
      makePart('eye_L_iris', 16, { role: 'eye_iris', side: 'L', clipBy: 'eye_L_sclera' }),
      makePart('eye_L_highlight', 17, {
        role: 'eye_highlight_main',
        side: 'L',
        clipBy: 'eye_L_sclera',
      }),
      makePart('eye_L_cutout', 18, {
        role: 'face_extra',
        side: 'L',
        clipBy: 'eye_L_sclera',
        clipInvert: true,
      }),
    ]);
    const manifest = parseRigManifest(raw, PACK_ID);
    const { renderer, draws, getStencilOnlyClears, resetTrace, indexPartTextures } =
      createTracingRenderer();
    await renderer.loadRig(manifest, { bangsShadow: { alpha: 0, offsetY: 0 } });
    indexPartTextures();

    resetTrace();
    renderer.render(createDefaultParams(), RENDER_OPTS);

    const maskWrites = draws.filter((d) => d.partId === 'eye_L_sclera' && d.mode === 2);
    expect(maskWrites).toHaveLength(1);
    expect(getStencilOnlyClears()).toBe(1);

    const irisDraw = draws.find((d) => d.partId === 'eye_L_iris' && d.mode === 0)!;
    const hlDraw = draws.find((d) => d.partId === 'eye_L_highlight' && d.mode === 0)!;
    const invDraw = draws.find((d) => d.partId === 'eye_L_cutout' && d.mode === 0)!;

    for (const d of [irisDraw, hlDraw]) {
      expect(d.stencilEnabled).toBe(true);
      expect(d.stencilFunc).toEqual([GL_CONST.EQUAL, 1, 0xff]);
      expect(d.stencilOp).toEqual([GL_CONST.KEEP, GL_CONST.KEEP, GL_CONST.KEEP]);
      expect(d.colorMask).toEqual([true, true, true, true]);
    }
    expect(invDraw.stencilEnabled).toBe(true);
    expect(invDraw.stencilFunc).toEqual([GL_CONST.NOTEQUAL, 1, 0xff]);
    expect(invDraw.stencilOp).toEqual([GL_CONST.KEEP, GL_CONST.KEEP, GL_CONST.KEEP]);
    expect(invDraw.colorMask).toEqual([true, true, true, true]);
  });

  it('unconditionally invalidates stencil lastMask after drawCastShadow (softCast: false) and fringe stencil passes', async () => {
    const raw = makeRig([
      makePart('mask_a', 2, { role: 'face_extra', maskOnly: true }),
      makePart('clip_before_back', 3, { role: 'face_extra', clipBy: 'mask_a' }),
      makePart('hair_back', 5, { group: 'hair', role: 'back_hair_warp' }),
      makePart('clip_after_back_1', 6, { role: 'face_extra', clipBy: 'mask_a' }),
      makePart('clip_after_back_2', 7, { role: 'face_extra', clipBy: 'mask_a' }),
      makePart('body_inner', 8, { group: 'body', role: 'body_inner' }),
      makePart('clip_after_neck_1', 9, { role: 'face_extra', clipBy: 'mask_a' }),
      makePart('clip_after_neck_2', 10, { role: 'face_extra', clipBy: 'mask_a' }),
      makePart('face_base', 12, { role: 'face_base' }),
      makePart('clip_after_face', 14, { role: 'face_extra', clipBy: 'mask_a' }),
      makePart('hair_bangs', 20, { group: 'hair', role: 'hair_bangs' }),
      makePart('clip_after_fringe_1', 25, { role: 'face_extra', clipBy: 'mask_a' }),
      makePart('clip_after_fringe_2', 26, { role: 'face_extra', clipBy: 'mask_a' }),
    ]);
    const manifest = parseRigManifest(raw, PACK_ID);
    const { renderer, draws, resetTrace, indexPartTextures } = createTracingRenderer();
    const renderConfig: CharacterRenderConfig = {
      light: { dir: [0.3, 0.2, 0.9], softCast: false },
      backHairShadow: { alpha: 0.25, soft: 0, offsetX: 4, offsetY: 6 },
      neckShadow: { alpha: 0.25, soft: 0, depth: { face: 10, side: 8 } },
      bangsShadow: { alpha: 0.22, offsetY: 8, singleLayer: false },
    };
    await renderer.loadRig(manifest, renderConfig);
    indexPartTextures();

    resetTrace();
    renderer.render(createDefaultParams(), RENDER_OPTS);

    // 8 clipped parts split into 5 runs by 4 intervening stencil passes (backHairShadow, neckShadow,
    // face bangsShadow, fringe over-pass): mask_a must be re-stamped 5 times (once per run, never 8).
    const maskWrites = draws.filter((d) => d.partId === 'mask_a' && d.mode === 2);
    expect(maskWrites).toHaveLength(5);
  });
});
