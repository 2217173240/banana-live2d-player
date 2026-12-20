import { describe, expect, it, vi } from 'vitest';
import { parseRigManifest } from '../src/characters/parseRig.ts';
import {
  applyRigidGripOffsetInPlace,
  applySimilarityGripFromRestInPlace,
  deformPendantRestInPlace,
  evalPendantSwingAngle,
  resolveEffectiveGripMode,
} from '../src/engine/gripBinding.ts';
import { meshHash } from '../src/engine/partMesh.ts';
import { Live2DPhysicsEngine } from '../src/engine/physics.ts';
import { Live2DWebGLRenderer } from '../src/engine/webglRenderer.ts';
import { resolvePartZAnchors } from '../src/engine/zAnchor.ts';
import { isRigRole, resolveRole, Role } from '../src/engine/rigRoles.ts';
import { createDefaultPhysicsConfig, createDefaultRenderOptions } from '../src/sdk/player.ts';
import { createDefaultParams, type CharacterId } from '../src/types/live2d.ts';

const PACK_ID = 'test' as CharacterId;

function createMockWebGL2Canvas(): HTMLCanvasElement {
  const glStub = new Proxy(
    {
      drawingBufferWidth: 512,
      drawingBufferHeight: 768,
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
    width: 512,
    height: 768,
    clientWidth: 512,
    clientHeight: 768,
    ownerDocument: { defaultView: { devicePixelRatio: 1 } },
    getContext: (type: string) => (type === 'webgl2' ? glStub : null),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    getBoundingClientRect: () => ({ width: 512, height: 768, left: 0, top: 0 }),
  } as unknown as HTMLCanvasElement;
}

const DUMMY_IMAGE = {
  naturalWidth: 16,
  naturalHeight: 16,
  width: 16,
  height: 16,
} as unknown as HTMLImageElement;

function partAngleDeg(base: Float32Array, deformed: Float32Array): number {
  const bx = base[base.length - 2] - base[0];
  const by = base[base.length - 1] - base[1];
  const dx = deformed[deformed.length - 2] - deformed[0];
  const dy = deformed[deformed.length - 1] - deformed[1];
  const a0 = Math.atan2(by, bx);
  const a1 = Math.atan2(dy, dx);
  return ((a1 - a0) * 180) / Math.PI;
}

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

  it('validates grip.part2 existence, chains/cycles, and grip.at2 bounds', () => {
    const targetB = {
      id: 'target_b',
      label: 'Target B',
      group: 'face',
      role: 'face_extra',
      src: './parts/target_b.png',
      zIndex: 25,
      opacity: 1,
      visible: true,
      meshCols: 4,
      meshRows: 4,
      bounds: { x: 420, y: 380, w: 200, h: 200 },
      pivot: [520, 480],
    };
    const makeAnchored = (
      grip: Record<string, unknown>,
      extra: Array<Record<string, unknown>> = []
    ) =>
      makeBaseRig([
        targetB,
        ...extra,
        {
          id: 'strap_part',
          label: 'Strap',
          group: 'accessory',
          role: 'fallback_head',
          src: './parts/strap.png',
          zIndex: 30,
          opacity: 1,
          visible: true,
          meshCols: 4,
          meshRows: 4,
          bounds: { x: 400, y: 380, w: 200, h: 180 },
          pivot: [500, 450],
          grip,
        },
      ]);

    // Valid 2-part grip parses cleanly
    const valid = parseRigManifest(
      makeAnchored({ part: 'face_base', at: [440, 440], part2: 'target_b', at2: [540, 440] }),
      PACK_ID
    );
    expect(valid.parts.find((p) => p.id === 'strap_part')?.grip?.part2).toBe('target_b');

    // Missing part2
    expect(() =>
      parseRigManifest(
        makeAnchored({ part: 'face_base', at: [440, 440], part2: 'missing_part', at2: [540, 440] }),
        PACK_ID
      )
    ).toThrow(/unique target "missing_part"/);

    // Acyclic multi-hop chain via part2 parses cleanly
    const chainedViaPart2 = parseRigManifest(
      makeAnchored({ part: 'face_base', at: [440, 440], part2: 'chained_mid', at2: [540, 440] }, [
        {
          id: 'chained_mid',
          label: 'Chained Mid',
          group: 'accessory',
          src: './parts/chained_mid.png',
          zIndex: 26,
          opacity: 1,
          visible: true,
          meshCols: 2,
          meshRows: 2,
          bounds: { x: 420, y: 380, w: 200, h: 200 },
          pivot: [450, 400],
          grip: { part: 'face_base', at: [500, 440] },
        },
      ]),
      PACK_ID
    );
    expect(chainedViaPart2.parts.find((p) => p.id === 'strap_part')?.grip?.part2).toBe(
      'chained_mid'
    );

    // Cycle involving part2 (strap_part.part2 -> cycle_peer, cycle_peer.part -> strap_part)
    expect(() =>
      parseRigManifest(
        makeAnchored({ part: 'face_base', at: [440, 440], part2: 'cycle_peer', at2: [540, 440] }, [
          {
            id: 'cycle_peer',
            label: 'Cycle Peer',
            group: 'accessory',
            src: './parts/cycle_peer.png',
            zIndex: 26,
            opacity: 1,
            visible: true,
            meshCols: 2,
            meshRows: 2,
            bounds: { x: 420, y: 380, w: 200, h: 200 },
            pivot: [450, 400],
            grip: { part: 'strap_part', at: [500, 440] },
          },
        ]),
        PACK_ID
      )
    ).toThrow(/grip cycle: cycle_peer -> strap_part -> cycle_peer/i);

    // at2 outside canvas
    expect(() =>
      parseRigManifest(
        makeAnchored({ part: 'face_base', at: [440, 440], part2: 'target_b', at2: [1200, 440] }),
        PACK_ID
      )
    ).toThrow(/outside canvas/);

    // at2 outside source bounds
    expect(() =>
      parseRigManifest(
        makeAnchored({ part: 'face_base', at: [440, 440], part2: 'target_b', at2: [615, 440] }),
        PACK_ID
      )
    ).toThrow(/outside "strap_part" bounds/);

    // at2 outside target2 bounds
    expect(() =>
      parseRigManifest(
        makeAnchored({ part: 'face_base', at: [440, 440], part2: 'target_b', at2: [405, 440] }),
        PACK_ID
      )
    ).toThrow(/outside "target_b" bounds/);

    // at2 without part2 outside target1 bounds
    expect(() =>
      parseRigManifest(
        makeAnchored({ part: 'face_base', at: [440, 440], at2: [440, 620] }),
        PACK_ID
      )
    ).toThrow(/outside "strap_part" bounds|outside "face_base" bounds/);
  });

  it('forces custom meta.mesh referenced by grip.part2 onto a rectangular grid without NaN vertices', async () => {
    const b = { x: 420, y: 380, w: 180, h: 180 };
    const vertices = [b.x, b.y, b.x + b.w, b.y, b.x, b.y + b.h];
    const triangles = [0, 1, 2];
    const manifest = parseRigManifest(
      makeBaseRig([
        {
          id: 'target_mesh_2',
          label: 'Custom Mesh Target 2',
          group: 'face',
          role: 'face_extra',
          src: './parts/target_mesh_2.png',
          zIndex: 25,
          opacity: 1,
          visible: true,
          meshCols: 4,
          meshRows: 4,
          bounds: b,
          pivot: [510, 470],
          mesh: { vertices, triangles, hash: meshHash(vertices, triangles) },
        },
        {
          id: 'bridge_part',
          label: 'Bridge',
          group: 'accessory',
          role: 'fallback_head',
          src: './parts/bridge.png',
          zIndex: 30,
          opacity: 1,
          visible: true,
          meshCols: 2,
          meshRows: 2,
          bounds: { x: 420, y: 380, w: 180, h: 180 },
          pivot: [500, 470],
          grip: { part: 'face_base', at: [440, 440], part2: 'target_mesh_2', at2: [560, 520] },
        },
      ]),
      PACK_ID
    );

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const renderer = new Live2DWebGLRenderer(createMockWebGL2Canvas(), {
        loadImage: async () => DUMMY_IMAGE,
      });
      await renderer.loadRig(manifest);
      const target2Pos = renderer.getPartBasePositions('target_mesh_2')!;
      // Must keep its 4x4 rectangular grid ((4+1)*(4+1)*2 = 50 floats), NOT the 3-vertex custom mesh (6 floats)
      expect(target2Pos.length).toBe(50);

      const params = { ...createDefaultParams(), ParamAngleZ: 25 };
      renderer.render(params, createDefaultRenderOptions({ timeSec: 0 }));
      const bridgePos = renderer.getPartDeformedPositions('bridge_part')!;
      expect(bridgePos.length).toBeGreaterThan(0);
      expect(Array.from(bridgePos).every((n) => Number.isFinite(n))).toBe(true);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('keeps gripped and un-gripped Role.PENDANT plumb at steady ParamAngleZ=+30 deg while swinging dynamically on motion', async () => {
    const manifest = parseRigManifest(
      makeBaseRig([
        {
          id: 'pendant_gripped',
          label: 'Gripped Pendant',
          group: 'accessory',
          role: 'pendant',
          src: './parts/pendant_g.png',
          zIndex: 30,
          opacity: 1,
          visible: true,
          meshCols: 2,
          meshRows: 2,
          bounds: { x: 420, y: 420, w: 40, h: 80 },
          pivot: [440, 420],
          grip: { part: 'face_base', at: [440, 420] },
        },
        {
          id: 'pendant_free',
          label: 'Free Pendant',
          group: 'accessory',
          role: 'pendant',
          src: './parts/pendant_f.png',
          zIndex: 31,
          opacity: 1,
          visible: true,
          meshCols: 2,
          meshRows: 2,
          bounds: { x: 560, y: 420, w: 40, h: 80 },
          pivot: [580, 420],
        },
      ]),
      PACK_ID
    );

    const renderer = new Live2DWebGLRenderer(createMockWebGL2Canvas(), {
      loadImage: async () => DUMMY_IMAGE,
    });
    await renderer.loadRig(manifest);

    // Run physics for 4 seconds with steady ParamAngleZ = +30 deg
    const physics = new Live2DPhysicsEngine();
    const cfg = createDefaultPhysicsConfig({
      breathEnabled: false,
      autoBlink: false,
      ledPulse: false,
    });
    const steadyInput = { ...createDefaultParams(), ParamAngleZ: 30 };
    let peakDynamicAngle = 0;
    let settled = steadyInput;
    for (let i = 0; i < 240; i++) {
      // Ramp quickly from 0 -> 30 in the first 0.25s, then hold steady at +30 deg
      const z = i < 15 ? (30 * (i + 1)) / 15 : 30;
      settled = physics.update(1 / 60, { ...createDefaultParams(), ParamAngleZ: z }, cfg, false);
      if (i < 45) {
        renderer.render(settled, createDefaultRenderOptions({ timeSec: i / 60 }));
        const gBase = renderer.getPartBasePositions('pendant_gripped')!;
        const gLive = renderer.getPartDeformedPositions('pendant_gripped')!;
        peakDynamicAngle = Math.max(peakDynamicAngle, Math.abs(partAngleDeg(gBase, gLive)));
      }
    }

    // Dynamic motion during the tilt ramp must produce real swing
    expect(peakDynamicAngle).toBeGreaterThan(1.5);

    // After settling at steady +30 deg, both gripped and un-gripped pendants must hang plumb (~0 deg)
    renderer.render(settled, createDefaultRenderOptions({ timeSec: 4 }));
    const gBase = renderer.getPartBasePositions('pendant_gripped')!;
    const gLive = renderer.getPartDeformedPositions('pendant_gripped')!;
    const fBase = renderer.getPartBasePositions('pendant_free')!;
    const fLive = renderer.getPartDeformedPositions('pendant_free')!;

    expect(Math.abs(partAngleDeg(gBase, gLive))).toBeLessThan(0.5);
    expect(Math.abs(partAngleDeg(fBase, fLive))).toBeLessThan(0.5);
    // Un-gripped pendant still follows the tilted head's pivot translation
    expect(Math.hypot(fLive[0] - fBase[0], fLive[1] - fBase[1])).toBeGreaterThan(5);
  });

  it('keeps grip.mode (rigid, pendulum, blend) orthogonal to Role.PENDANT and non-PENDANT roles', async () => {
    const manifest = parseRigManifest(
      makeBaseRig([
        {
          id: 'pendant_rigid',
          label: 'Pendant Rigid',
          group: 'accessory',
          role: 'pendant',
          src: './parts/p_rigid.png',
          zIndex: 30,
          opacity: 1,
          visible: true,
          meshCols: 2,
          meshRows: 2,
          bounds: { x: 420, y: 420, w: 40, h: 80 },
          pivot: [440, 420],
          grip: { part: 'face_base', at: [440, 420], mode: 'rigid' },
        },
        {
          id: 'pendant_blend',
          label: 'Pendant Blend',
          group: 'accessory',
          role: 'pendant',
          src: './parts/p_blend.png',
          zIndex: 31,
          opacity: 1,
          visible: true,
          meshCols: 2,
          meshRows: 2,
          bounds: { x: 420, y: 420, w: 40, h: 80 },
          pivot: [440, 420],
          grip: { part: 'face_base', at: [440, 490], mode: 'blend' },
        },
        {
          id: 'head_pendulum',
          label: 'Head Pendulum',
          group: 'accessory',
          role: 'fallback_head',
          src: './parts/h_pend.png',
          zIndex: 32,
          opacity: 1,
          visible: true,
          meshCols: 2,
          meshRows: 2,
          bounds: { x: 560, y: 420, w: 40, h: 80 },
          pivot: [580, 420],
          grip: { part: 'face_base', at: [580, 420], mode: 'pendulum' },
        },
        {
          id: 'head_rigid',
          label: 'Head Rigid',
          group: 'accessory',
          role: 'fallback_head',
          src: './parts/h_rigid.png',
          zIndex: 33,
          opacity: 1,
          visible: true,
          meshCols: 2,
          meshRows: 2,
          bounds: { x: 560, y: 420, w: 40, h: 80 },
          pivot: [580, 420],
          grip: { part: 'face_base', at: [580, 420], mode: 'rigid' },
        },
      ]),
      PACK_ID
    );

    const renderer = new Live2DWebGLRenderer(createMockWebGL2Canvas(), {
      loadImage: async () => DUMMY_IMAGE,
    });
    await renderer.loadRig(manifest);

    // Active dynamic swing with zero head tilt:
    // - mode: 'rigid' on Role.PENDANT must NOT swing (0 deg)
    // - mode: 'pendulum' on non-PENDANT (fallback_head) MUST swing
    // - mode: 'rigid' on non-PENDANT must NOT swing
    renderer.render(
      { ...createDefaultParams(), ParamHeadPendant: 0.8 },
      createDefaultRenderOptions({ timeSec: 0 })
    );
    const prBase = renderer.getPartBasePositions('pendant_rigid')!;
    const prLive = renderer.getPartDeformedPositions('pendant_rigid')!;
    expect(Math.abs(partAngleDeg(prBase, prLive))).toBeLessThan(1e-4);

    const hpBase = renderer.getPartBasePositions('head_pendulum')!;
    const hpLive = renderer.getPartDeformedPositions('head_pendulum')!;
    expect(Math.abs(partAngleDeg(hpBase, hpLive))).toBeGreaterThan(10);

    const hrBase = renderer.getPartBasePositions('head_rigid')!;
    const hrLive = renderer.getPartDeformedPositions('head_rigid')!;
    expect(Math.abs(partAngleDeg(hrBase, hrLive))).toBeLessThan(1e-4);

    // Steady head tilt +30 deg, zero dynamic swing:
    // - head_pendulum stays plumb (~0 deg), head_rigid tilts with head (>15 deg)
    // - pendant_blend moves its pivot with the head (no rest-space anchor tearing) and preserves length
    renderer.render(
      { ...createDefaultParams(), ParamAngleZ: 30, ParamHeadPendant: 0 },
      createDefaultRenderOptions({ timeSec: 1 })
    );
    expect(
      Math.abs(partAngleDeg(hpBase, renderer.getPartDeformedPositions('head_pendulum')!))
    ).toBeLessThan(1e-4);
    expect(
      Math.abs(partAngleDeg(hrBase, renderer.getPartDeformedPositions('head_rigid')!))
    ).toBeGreaterThan(15);

    const pbBase = renderer.getPartBasePositions('pendant_blend')!;
    const pbLive = renderer.getPartDeformedPositions('pendant_blend')!;
    // Top-center pivot vertex moved with head (not stuck in rest space)
    const restLen = Math.hypot(
      pbBase[pbBase.length - 2] - pbBase[0],
      pbBase[pbBase.length - 1] - pbBase[1]
    );
    const liveLen = Math.hypot(
      pbLive[pbLive.length - 2] - pbLive[0],
      pbLive[pbLive.length - 1] - pbLive[1]
    );
    expect(Math.hypot(pbLive[0] - pbBase[0], pbLive[1] - pbBase[1])).toBeGreaterThan(5);
    expect(Math.abs(liveLen - restLen) / restLen).toBeLessThan(0.15);
  });

  it('clamps degenerate coincident target scale in applySimilarityGripFromRestInPlace instead of collapsing to a point', () => {
    const rest = new Float32Array([0, 0, 10, 0, 0, 10]);
    const live = new Float32Array(rest.length);
    applySimilarityGripFromRestInPlace(live, rest, 0, 0, 10, 0, 50, 60, 50, 60);
    // Anchor 1 lands on (50, 60), mesh stays non-degenerate at minimum clamped scale 0.45
    expect(live[0]).toBeCloseTo(50, 5);
    expect(live[1]).toBeCloseTo(60, 5);
    expect(Math.hypot(live[2] - live[0], live[3] - live[1])).toBeCloseTo(4.5, 4);
    expect(Math.hypot(live[4] - live[0], live[5] - live[1])).toBeCloseTo(4.5, 4);
  });

  it('prevents zAnchor NaN propagation, indexes finite fallbacks, and throws on zAnchor cycles', () => {
    // 1. Unresolved NaN zIndex must NOT propagate to dependent part with a valid fallback
    const nanParts = [
      { id: 'face_base', group: 'face' as const, role: 'face_base', zIndex: 20 },
      { id: 'hair_bangs', group: 'hair' as const, role: 'hair_bangs', zIndex: 40 },
      {
        id: 'missing_dep',
        group: 'accessory' as const,
        zIndex: Number.NaN,
        zAnchor: { above: 'does_not_exist' },
      },
      {
        id: 'child_with_fallback',
        group: 'accessory' as const,
        zIndex: 25,
        zAnchor: { above: 'missing_dep', below: 'hair_bangs' },
      },
      {
        id: 'child_only_missing_dep',
        group: 'accessory' as const,
        zIndex: 28,
        zAnchor: { above: 'missing_dep' },
      },
    ];
    resolvePartZAnchors(nanParts);
    expect(Number.isNaN(nanParts[2].zIndex)).toBe(true);
    expect(Number.isFinite(nanParts[3].zIndex)).toBe(true);
    expect(nanParts[3].zIndex).toBeLessThan(40);
    expect(nanParts[4].zIndex).toBe(28);

    // 2. Finite fallback must be pushed to referenceZs so sibling ordering sees it
    const fallbackParts = [
      { id: 'face_base', group: 'face' as const, role: 'face_base', zIndex: 20 },
      { id: 'hair_bangs', group: 'hair' as const, role: 'hair_bangs', zIndex: 40 },
      {
        id: 'fallback_mid',
        group: 'accessory' as const,
        zIndex: 30,
        zAnchor: { above: 'does_not_exist' },
      },
      {
        id: 'above_face',
        group: 'accessory' as const,
        zIndex: Number.NaN,
        zAnchor: { above: 'face_base' },
      },
    ];
    resolvePartZAnchors(fallbackParts);
    expect(fallbackParts[2].zIndex).toBe(30);
    // Sibling above face_base (20) must sit between 20 and fallback_mid (30), not collide at 30
    expect(fallbackParts[3].zIndex).toBeGreaterThan(20);
    expect(fallbackParts[3].zIndex).toBeLessThan(30);

    // 3. Explicit cycle detection with fallback zIndex (previously silently passed!)
    expect(() =>
      parseRigManifest(
        makeBaseRig([
          {
            id: 'cyc_a',
            label: 'Cyc A',
            group: 'accessory',
            src: './parts/cyc_a.png',
            zIndex: 25,
            zAnchor: { above: 'cyc_b' },
            opacity: 1,
            visible: true,
            meshCols: 2,
            meshRows: 2,
            bounds: { x: 400, y: 400, w: 40, h: 40 },
            pivot: [420, 420],
          },
          {
            id: 'cyc_b',
            label: 'Cyc B',
            group: 'accessory',
            src: './parts/cyc_b.png',
            zIndex: 26,
            zAnchor: { above: 'cyc_a' },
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
    ).toThrow(/Circular zAnchor dependency.*cyc_a -> cyc_b -> cyc_a/);

    // 4. Explicit cycle detection WITHOUT fallback zIndex (must report cycle, not "no matching target")
    expect(() =>
      parseRigManifest(
        makeBaseRig([
          {
            id: 'tail_node',
            label: 'Tail',
            group: 'accessory',
            src: './parts/tail.png',
            zAnchor: { above: 'cyc_x' },
            opacity: 1,
            visible: true,
            meshCols: 2,
            meshRows: 2,
            bounds: { x: 400, y: 400, w: 40, h: 40 },
            pivot: [420, 420],
          },
          {
            id: 'cyc_x',
            label: 'Cyc X',
            group: 'accessory',
            src: './parts/cyc_x.png',
            zAnchor: { above: 'cyc_y' },
            opacity: 1,
            visible: true,
            meshCols: 2,
            meshRows: 2,
            bounds: { x: 400, y: 400, w: 40, h: 40 },
            pivot: [420, 420],
          },
          {
            id: 'cyc_y',
            label: 'Cyc Y',
            group: 'accessory',
            src: './parts/cyc_y.png',
            zAnchor: { below: 'cyc_x' },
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
    ).toThrow(/Circular zAnchor dependency: cyc_x -> cyc_y -> cyc_x/);
  });
});
