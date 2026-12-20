import { describe, expect, it } from 'vitest';
import { parseRigManifest } from '../src/characters/parseRig.ts';
import { resolveGripOrder, sampleGridInto, type GripGridMesh } from '../src/engine/gripBinding.ts';
import { movesWithHead, resolveRole, Role, roleFromName } from '../src/engine/rigRoles.ts';
import { Live2DWebGLRenderer } from '../src/engine/webglRenderer.ts';
import { createDefaultRenderOptions } from '../src/sdk/player.ts';
import { createDefaultParams, type CharacterId } from '../src/types/live2d.ts';

const PACK_ID = 'test_prop_grip' as CharacterId;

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

function makePart(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    name: id,
    nameZh: id,
    group: 'body',
    src: `./parts/${id}.png`,
    zIndex: 10,
    pivot: [460, 560],
    bounds: { x: 380, y: 500, w: 264, h: 300 },
    meshCols: 4,
    meshRows: 4,
    visible: true,
    opacity: 1,
    ...extra,
  };
}

function makeRig(parts: Array<Record<string, unknown>>) {
  return {
    schema: 2,
    modelName: 'SyntheticGripRig',
    version: '1.0.0',
    canvasWidth: 1024,
    canvasHeight: 1536,
    headPivot: [512, 540],
    neckPivot: [512, 590],
    eyeLCenter: [576, 448],
    eyeRCenter: [448, 448],
    mouthCenter: [512, 520],
    bust: false,
    parts,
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
  expect(base).not.toBeNull();
  expect(deformed).not.toBeNull();
  // Reconstruct unique sorted u/v breaks from the part's rest grid vertices.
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

describe('prop_* role token boundaries and prop_glasses', () => {
  it('classifies hat/helmet with optional trailing digits as prop_head without substring false positives', () => {
    for (const id of [
      'prop_hat',
      'prop_hat2',
      'prop_hat2_L',
      'prop_hat_1',
      'prop_witch-hat',
      'prop_helmet',
      'prop_space_helmet2',
    ]) {
      expect(roleFromName(id), id).toEqual({ role: Role.PROP_HEAD, side: 0 });
    }

    for (const id of [
      'prop_chat_bubble',
      'prop_shatter_fx',
      'prop_what_item',
      'prop_hatter_card',
      'prop_tophat',
    ]) {
      expect(roleFromName(id).role, id).toBe(Role.PROP_FLOAT);
    }
  });

  it('classifies prop_glasses* as Role.GLASSES before falling through to prop_float', () => {
    for (const id of [
      'prop_glasses',
      'prop_glasses_frame',
      'prop_glasses-frame',
      'prop_glasses2',
    ]) {
      const resolved = roleFromName(id);
      expect(resolved, id).toEqual({ role: Role.GLASSES, side: 0 });
      expect(movesWithHead(resolved.role)).toBe(true);
    }
    expect(roleFromName('prop_glassescase').role).toBe(Role.PROP_FLOAT);
  });

  it('matches hand on token boundaries, drops legacy rice/basin substrings, and honors explicit role', () => {
    for (const id of [
      'prop_hand',
      'prop_hand_fan',
      'prop_hand2',
      'prop_left-hand',
      'prop_hand_L',
    ]) {
      expect(roleFromName(id).role, id).toBe(Role.PROP_HAND);
    }
    expect(roleFromName('prop_hand_L').side).toBe(1);
    expect(roleFromName('prop_hand_R').side).toBe(-1);

    for (const id of [
      'prop_price_tag',
      'prop_chandelier',
      'prop_rice_cooker',
      'prop_basin_decoration',
      'prop_handle',
      'prop_white_rice_bowl',
      'prop_begging_basin',
    ]) {
      expect(roleFromName(id).role, id).toBe(Role.PROP_FLOAT);
    }

    // Legacy packs declaring explicit role: "prop_hand" keep held behavior
    expect(
      resolveRole({ id: 'prop_white_rice_bowl', group: 'accessory', role: 'prop_hand' }).role
    ).toBe(Role.PROP_HAND);
    expect(
      resolveRole({ id: 'prop_begging_basin', group: 'accessory', role: 'prop_hand' }).role
    ).toBe(Role.PROP_HAND);
  });
});

describe('multi-hop grip DAG validation and topological ordering', () => {
  it('orders 2-hop, 3-hop, and part/part2 diamond chains target-before-source regardless of input order', () => {
    const twoHop = resolveGripOrder([
      { id: 'charm', grip: { part: 'hand_prop' } },
      { id: 'hand_prop', grip: { part: 'skirt_pleated' } },
      { id: 'skirt_pleated' },
    ]).map((n) => n.id);
    expect(twoHop).toEqual(['hand_prop', 'charm']);

    const threeHop = resolveGripOrder([
      { id: 'ribbon', grip: { part: 'earring' } },
      { id: 'earring', grip: { part: 'hair_lock' } },
      { id: 'hair_lock', grip: { part: 'face_base' } },
      { id: 'face_base' },
    ]).map((n) => n.id);
    expect(threeHop).toEqual(['hair_lock', 'earring', 'ribbon']);

    // part2 edges are ordered before the node that consumes them
    const part2Diamond = resolveGripOrder([
      { id: 'bridge', grip: { part: 'ear_L', part2: 'ear_R' } },
      { id: 'ear_R', grip: { part: 'face_base' } },
      { id: 'ear_L', grip: { part: 'face_base' } },
      { id: 'face_base' },
    ]).map((n) => n.id);
    expect(part2Diamond.indexOf('ear_L')).toBeLessThan(part2Diamond.indexOf('bridge'));
    expect(part2Diamond.indexOf('ear_R')).toBeLessThan(part2Diamond.indexOf('bridge'));
    expect(part2Diamond).toEqual(['ear_L', 'ear_R', 'bridge']);
  });

  it('rejects self-grip, mixed part/part2 cycles with explicit cycle paths, and duplicate referenced IDs', () => {
    expect(() => resolveGripOrder([{ id: 'self', grip: { part: 'self' } }])).toThrow(
      /grip cycle: self -> self/i
    );
    expect(() =>
      resolveGripOrder([{ id: 'root' }, { id: 'self', grip: { part: 'root', part2: 'self' } }])
    ).toThrow(/grip cycle: self -> self/i);

    // Mixed part + part2 2-cycle: a.part2 -> b, b.part -> a
    expect(() =>
      resolveGripOrder([
        { id: 'root' },
        { id: 'a', grip: { part: 'root', part2: 'b' } },
        { id: 'b', grip: { part: 'a' } },
      ])
    ).toThrow(/grip cycle: a -> b -> a/i);

    // Tail feeding into a 3-cycle reports only the cycle path
    expect(() =>
      resolveGripOrder([
        { id: 'root' },
        { id: 'tail', grip: { part: 'a' } },
        { id: 'a', grip: { part: 'b' } },
        { id: 'b', grip: { part: 'root', part2: 'c' } },
        { id: 'c', grip: { part: 'a' } },
      ])
    ).toThrow(/grip cycle: a -> b -> c -> a/i);

    // Duplicate unbound target ID
    expect(() =>
      resolveGripOrder([{ id: 'a', grip: { part: 'dup' } }, { id: 'dup' }, { id: 'dup' }])
    ).toThrow(/unique target "dup"/);

    // Duplicate-ID source node when referenced via part or part2 (never silently picks first)
    expect(() =>
      resolveGripOrder([
        { id: 'mid', grip: { part: 'root' } },
        { id: 'mid' },
        { id: 'leaf', grip: { part: 'mid' } },
        { id: 'root' },
      ])
    ).toThrow(/unique target "mid"/);

    expect(() =>
      resolveGripOrder([
        { id: 'mid', grip: { part: 'root' } },
        { id: 'mid' },
        { id: 'leaf', grip: { part: 'root', part2: 'mid' } },
        { id: 'root' },
      ])
    ).toThrow(/unique target "mid"/);
  });

  it('parseRigManifest accepts 3-hop and part2 multi-hop chains and rejects mixed part/part2 cycles and duplicate targets', () => {
    const valid3Hop = parseRigManifest(
      makeRig([
        makePart('ribbon', { zIndex: 5, grip: { part: 'earring', at: [520, 640] } }),
        makePart('earring', { zIndex: 15, grip: { part: 'hair_lock', at: [515, 660] } }),
        makePart('hair_lock', { zIndex: 25, grip: { part: 'skirt_pleated', at: [510, 700] } }),
        makePart('skirt_pleated', { zIndex: 40 }),
      ]),
      PACK_ID
    );
    expect(valid3Hop.parts.find((p) => p.id === 'ribbon')?.grip?.part).toBe('earring');

    const validPart2Chain = parseRigManifest(
      makeRig([
        makePart('bridge', {
          zIndex: 5,
          grip: { part: 'skirt_pleated', at: [440, 620], part2: 'earring', at2: [540, 660] },
        }),
        makePart('earring', { zIndex: 15, grip: { part: 'skirt_pleated', at: [510, 700] } }),
        makePart('skirt_pleated', { zIndex: 40 }),
      ]),
      PACK_ID
    );
    expect(validPart2Chain.parts.find((p) => p.id === 'bridge')?.grip?.part2).toBe('earring');

    // Mixed part/part2 cycle rejected by parseRigManifest with cycle path
    expect(() =>
      parseRigManifest(
        makeRig([
          makePart('root', { zIndex: 10 }),
          makePart('a', {
            zIndex: 20,
            grip: { part: 'root', at: [440, 620], part2: 'b', at2: [540, 660] },
          }),
          makePart('b', { zIndex: 30, grip: { part: 'a', at: [500, 640] } }),
        ]),
        PACK_ID
      )
    ).toThrow(/grip cycle: a -> b -> a/i);

    // Duplicate-ID source referenced by child rejected by parseRigManifest
    expect(() =>
      parseRigManifest(
        makeRig([
          makePart('root', { zIndex: 10 }),
          makePart('mid', { zIndex: 20, grip: { part: 'root', at: [500, 640] } }),
          makePart('mid', { zIndex: 21 }),
          makePart('leaf', { zIndex: 30, grip: { part: 'mid', at: [510, 650] } }),
        ]),
        PACK_ID
      )
    ).toThrow(/unique target "mid"/);
  });

  it('Live2DWebGLRenderer propagates 3-hop and part2 multi-hop grips topologically with inverted zIndex', async () => {
    const bounds = { x: 380, y: 500, w: 264, h: 300 };
    const manifestA = parseRigManifest(
      makeRig([
        makePart('body_inner', { zIndex: 1 }),
        makePart('face_base', {
          group: 'face',
          zIndex: 2,
          pivot: [512, 460],
          bounds: { x: 360, y: 310, w: 304, h: 290 },
        }),
        // Inverted zIndex order: bridge (z=4) & ribbon (z=5) < earring (z=15) < hair_lock (z=25) < skirt_pleated (z=40)
        makePart('bridge', {
          group: 'accessory',
          zIndex: 4,
          pivot: [460, 560],
          bounds,
          grip: { part: 'body_inner', at: [430, 610], part2: 'earring', at2: [525, 650] },
        }),
        makePart('ribbon', {
          group: 'accessory',
          zIndex: 5,
          pivot: [460, 560],
          bounds,
          grip: { part: 'earring', at: [520, 640] },
        }),
        makePart('earring', {
          group: 'accessory',
          zIndex: 15,
          pivot: [450, 550],
          bounds,
          grip: { part: 'hair_lock', at: [515, 680] },
        }),
        makePart('hair_lock', {
          group: 'accessory',
          zIndex: 25,
          pivot: [450, 550],
          bounds,
          grip: { part: 'skirt_pleated', at: [510, 720] },
        }),
        makePart('skirt_pleated', {
          group: 'body',
          zIndex: 40,
          pivot: [512, 520],
          bounds,
        }),
      ]),
      'chain_a' as CharacterId
    );

    const manifestB = parseRigManifest(
      makeRig([
        makePart('body_inner', { zIndex: 1 }),
        makePart('face_base', {
          group: 'face',
          zIndex: 2,
          pivot: [512, 460],
          bounds: { x: 360, y: 310, w: 304, h: 290 },
        }),
      ]),
      'chain_b' as CharacterId
    );

    let imageLoads = 0;
    const renderer = new Live2DWebGLRenderer(createMockWebGL2Canvas(), {
      loadImage: async () => {
        imageLoads++;
        return DUMMY_IMAGE;
      },
    });
    try {
      await renderer.loadRig(manifestA);

      const params = {
        ...createDefaultParams(),
        ParamSkirtSway: 1.0,
        ParamBodyAngleX: 10,
      };
      const opts = createDefaultRenderOptions({ timeSec: 0, head9AxisEnabled: false });

      const assertChainsLocked = (label: string) => {
        // Confirm skirt actually deformed substantially so assertions aren't vacuous
        const skirtAt720 = samplePartAt(renderer, 'skirt_pleated', bounds, 510, 720);
        expect(Math.hypot(skirtAt720[0] - 510, skirtAt720[1] - 720), label).toBeGreaterThan(1.0);

        // Hop 1: hair_lock @ [510, 720] === skirt_pleated @ [510, 720]
        const hairAt720 = samplePartAt(renderer, 'hair_lock', bounds, 510, 720);
        expect(
          Math.hypot(hairAt720[0] - skirtAt720[0], hairAt720[1] - skirtAt720[1]),
          label
        ).toBeLessThan(1e-3);

        // Hop 2: earring @ [515, 680] === post-grip hair_lock @ [515, 680]
        const hairAt680 = samplePartAt(renderer, 'hair_lock', bounds, 515, 680);
        const earringAt680 = samplePartAt(renderer, 'earring', bounds, 515, 680);
        expect(
          Math.hypot(earringAt680[0] - hairAt680[0], earringAt680[1] - hairAt680[1]),
          label
        ).toBeLessThan(1e-3);

        // Hop 3: ribbon (z=5) @ [520, 640] === post-grip earring @ [520, 640]
        const earringAt640 = samplePartAt(renderer, 'earring', bounds, 520, 640);
        const ribbonAt640 = samplePartAt(renderer, 'ribbon', bounds, 520, 640);
        expect(
          Math.hypot(ribbonAt640[0] - earringAt640[0], ribbonAt640[1] - earringAt640[1]),
          label
        ).toBeLessThan(1e-3);

        // 2-point part/part2 chain: bridge (z=4) @ [430, 610] === body_inner, @ [525, 650] === post-grip earring
        const bodyAt610 = samplePartAt(renderer, 'body_inner', bounds, 430, 610);
        const bridgeAt610 = samplePartAt(renderer, 'bridge', bounds, 430, 610);
        expect(
          Math.hypot(bridgeAt610[0] - bodyAt610[0], bridgeAt610[1] - bodyAt610[1]),
          label
        ).toBeLessThan(1e-3);

        const earringAt650 = samplePartAt(renderer, 'earring', bounds, 525, 650);
        const bridgeAt650 = samplePartAt(renderer, 'bridge', bounds, 525, 650);
        expect(
          Math.hypot(bridgeAt650[0] - earringAt650[0], bridgeAt650[1] - earringAt650[1]),
          label
        ).toBeLessThan(1e-3);
      };

      renderer.render(params, opts);
      assertChainsLocked('initial load');

      // Hot-swap away and back via rigCache preserves topological grip order
      await renderer.loadRig(manifestB);
      await renderer.loadRig(manifestA);
      const swayParams = { ...params, ParamSkirtSway: -0.9 };
      renderer.render(swayParams, opts);
      assertChainsLocked('after rigCache hot-swap');

      // Hiding intermediate earring detaches ribbon cleanly; showing it again re-locks the chain
      const ribbonBeforeHide = samplePartAt(renderer, 'ribbon', bounds, 520, 640);
      renderer.updatePartState({ earring: { visible: false, opacity: 1 } });
      renderer.render(swayParams, opts);
      const ribbonWhileHidden = samplePartAt(renderer, 'ribbon', bounds, 520, 640);
      expect(
        Math.hypot(
          ribbonWhileHidden[0] - ribbonBeforeHide[0],
          ribbonWhileHidden[1] - ribbonBeforeHide[1]
        )
      ).toBeGreaterThan(1.0);
      renderer.updatePartState({ earring: { visible: true, opacity: 1 } });
      renderer.render(swayParams, opts);
      assertChainsLocked('after intermediate visibility toggle');

      // Direct loadRig with a cyclic manifest fails fast before loading any images
      const loadsBefore = imageLoads;
      const cyclicManifest = {
        ...manifestB,
        packId: 'cyclic' as CharacterId,
        contentHash: 'cyclic_hash',
        parts: [
          {
            ...manifestB.parts[0],
            id: 'a',
            zIndex: 1,
            grip: { part: 'b', at: [500, 650] as [number, number] },
          },
          {
            ...manifestB.parts[0],
            id: 'b',
            zIndex: 2,
            grip: { part: 'a', at: [500, 650] as [number, number] },
          },
        ],
      };
      await expect(renderer.loadRig(cyclicManifest)).rejects.toThrow(/grip cycle: a -> b -> a/i);
      expect(imageLoads).toBe(loadsBefore);
    } finally {
      renderer.dispose();
    }
  });
});
