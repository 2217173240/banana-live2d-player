import assert from 'node:assert/strict';
import { createSyntheticRigRaw } from './helpers/syntheticRig.ts';
import { test } from 'vitest';
import { Role, roleFromName } from '../src/engine/rigRoles.ts';
import { computeMouthScaleX, computePoutBlend } from '../src/engine/fineMouth.ts';
import {
  computeTailSpineSet,
  computeUnifiedSkirtBounds,
  resolveArmAnchor,
  resolveHeadFinAnchor,
  selectTailSpine,
} from '../src/engine/rigAnchors.ts';
import {
  HAIR_KEYFORM_MAX_V,
  HAIR_KEYFORMS,
  hairKeyformOffset,
} from '../src/engine/hairKeyforms.ts';
import { TONGUE_OPENS_MOUTH, TongueFrame } from '../src/engine/tongue.ts';
import { deriveRigCapabilities, parseRigManifest } from '../src/characters/parseRig.ts';
import { createDefaultParams, haveParamsChanged } from '../src/types/live2d.ts';

function minimalPart(id, extra = {}) {
  return {
    id,
    name: id,
    nameZh: id,
    group: 'head',
    zIndex: 1,
    pivot: [256, 256],
    meshCols: 4,
    meshRows: 4,
    src: `./model/parts/${id}.png`,
    bounds: { x: 100, y: 100, w: 100, h: 100 },
    visible: true,
    opacity: 1,
    ...extra,
  };
}

test('G1: roleFromName matches hat/helmet by word boundary without false positives', () => {
  assert.equal(roleFromName('prop_hat').role, 'prop_head');
  assert.equal(roleFromName('prop_witch_hat_L').role, 'prop_head');
  assert.equal(roleFromName('prop_cyber-helmet').role, 'prop_head');
  assert.equal(roleFromName('prop_chat_bubble').role, 'prop_float');
  assert.equal(roleFromName('prop_what_item').role, 'prop_float');
});

test('G1: CAT_EAR LED glow is gated on explicit ledGlow or ParamCatEarGlow expressions', () => {
  // Organic animal ears (e.g. fox/cat ears without LED expressions or ledGlow: true) must NOT glow
  const organic = deriveRigCapabilities([
    minimalPart('ear_L', { role: 'cat_ear', side: 'L' }),
    minimalPart('ear_R', { role: 'cat_ear', side: 'R' }),
  ]);
  assert.equal(organic.catEars, true);
  assert.equal(organic.ledGlow, false);

  // Explicit opt-in on part enables ledGlow
  const optIn = deriveRigCapabilities([
    minimalPart('ear_L', { role: 'cat_ear', side: 'L', ledGlow: true }),
    minimalPart('ear_R', { role: 'cat_ear', side: 'R' }),
  ]);
  assert.equal(optIn.ledGlow, true);

  // Explicit opt-out on all cat_ear parts disables ledGlow even if expressions mention ParamCatEarGlow
  const optOut = deriveRigCapabilities(
    [
      minimalPart('cat_ear_L', { role: 'cat_ear', side: 'L', ledGlow: false }),
      minimalPart('cat_ear_R', { role: 'cat_ear', side: 'R', ledGlow: false }),
    ],
    null,
    null,
    [{ id: 'happy', label: 'Happy', params: { ParamCatEarGlow: 1.2 } }]
  );
  assert.equal(optOut.ledGlow, false);

  // Bundled langcore rig (public/model/rig.json) preserves ledGlow: true via its expressions
  const langcoreRaw = createSyntheticRigRaw();
  const langcore = parseRigManifest(langcoreRaw, 'langcore');
  assert.equal(langcore.capabilities.catEars, true);
  assert.equal(langcore.capabilities.ledGlow, true);
});

test('G3: computePoutBlend stays 0 when rig has no visible mouth_pout layer', () => {
  assert.equal(computePoutBlend(1.0, 1.0, false), 0);
  assert.equal(computePoutBlend(0.8, 1.0, false), 0);
  assert.equal(computePoutBlend(1.0, 1.0, true), 1);
  assert.equal(computePoutBlend(0.2, 1.0, true), 0);
  assert.equal(computePoutBlend(1.0, 0.0, true), 0);
});

test('G7: haveParamsChanged ignores identical/sub-epsilon frames and detects real changes', () => {
  const base = createDefaultParams();
  const same = { ...base };
  assert.equal(haveParamsChanged(null, base), true);
  assert.equal(haveParamsChanged(base, same), false);

  const tinyDrift = { ...base, ParamAngleX: base.ParamAngleX + 0.0004 };
  assert.equal(haveParamsChanged(base, tinyDrift), false);

  const moved = { ...base, ParamAngleX: base.ParamAngleX + 0.05 };
  assert.equal(haveParamsChanged(base, moved), true);
});

test('G3: computeMouthScaleX prevents single-topology O/U vowels from pinching into a narrow slit', () => {
  // Without a visible mouth_pout layer, simultaneous funnel + pucker + negative mouthForm stays >= 0.44
  assert.equal(computeMouthScaleX(-0.5, 1.0, 1.0, -0.1, false), 0.44);
  assert.ok(computeMouthScaleX(-0.3, 0.8, 0.7, 0, false) >= 0.44);

  // With a visible mouth_pout layer, normal rest/smile values match the original formula and never invert
  assert.ok(Math.abs(computeMouthScaleX(0, 0, 0, 0, true) - 0.86) < 1e-6);
  assert.ok(Math.abs(computeMouthScaleX(1, 0, 0, 0, true) - 1.14) < 1e-6);
  assert.equal(computeMouthScaleX(-1, 1, 1, -0.24, true), 0.25);
});

test('G4: TongueFrame supports closed-mouth blep when allowClosedBlep is enabled without breaking default contract', () => {
  const blep = new TongueFrame().set(0.5, true);
  assert.equal(blep.mouthOpenFloor, 0);
  assert.ok(blep.outLayerAlpha(1, 0, true) > 0.9);

  // Default 1-arg set / 2-arg outLayerAlpha preserves existing contract for rigs without mouth_tongue_out
  const fallback = new TongueFrame().set(1.0);
  assert.equal(fallback.mouthOpenFloor, TONGUE_OPENS_MOUTH);
  assert.equal(fallback.outLayerAlpha(1, 0), 0);
});

function anchorPart(id, role, side, bounds, extra = {}) {
  const sideSign = side === 'L' ? 1 : side === 'R' ? -1 : 0;
  return {
    role,
    sideSign,
    rootX: extra.rootX ?? bounds.x + bounds.w * 0.5,
    rootY: extra.rootY ?? bounds.y,
    isBackLayer: extra.isBackLayer ?? false,
    meta: {
      id,
      side,
      visible: extra.visible ?? true,
      bounds,
    },
  };
}

test('G5: resolveHeadFinAnchor unifies multi-layer HEAD_FIN anchors per side', () => {
  const finLBase = anchorPart('ear_fin_L_base', Role.HEAD_FIN, 'L', {
    x: 100,
    y: 120,
    w: 60,
    h: 80,
  });
  const finLGlow = anchorPart('ear_fin_L_glow', Role.HEAD_FIN, 'L', {
    x: 110,
    y: 130,
    w: 40,
    h: 50,
  });
  const finRBase = anchorPart('ear_fin_R_base', Role.HEAD_FIN, 'R', {
    x: 340,
    y: 120,
    w: 60,
    h: 80,
  });
  const finRGlow = anchorPart('ear_fin_R_glow', Role.HEAD_FIN, 'R', {
    x: 350,
    y: 130,
    w: 40,
    h: 50,
  });
  const parts = [finLGlow, finLBase, finRGlow, finRBase];
  const map = new Map(parts.map((p) => [p.meta.id, p]));

  assert.equal(resolveHeadFinAnchor(parts, map, 'L'), finLBase);
  assert.equal(resolveHeadFinAnchor(parts, map, 'R'), finRBase);

  // Legacy head_fin_L / head_fin_R still take priority when present
  const legacyL = anchorPart('head_fin_L', Role.HEAD_FIN, 'L', { x: 95, y: 115, w: 60, h: 80 });
  const withLegacy = [...parts, legacyL];
  const legacyMap = new Map(withLegacy.map((p) => [p.meta.id, p]));
  assert.equal(resolveHeadFinAnchor(withLegacy, legacyMap, 'L'), legacyL);
});

test('G6: computeUnifiedSkirtBounds expands horizontally for wide dresses while preserving vertical hem span', () => {
  const innerSkirt = anchorPart('dress_skirt', Role.SKIRT_PLEATED, 'C', {
    x: 200,
    y: 400,
    w: 120,
    h: 160,
  });
  const wideOverskirt = anchorPart('overskirt_frill', Role.CLOTH_SWAY, 'C', {
    x: 120,
    y: 410,
    w: 280,
    h: 170,
  });
  const backCoatTail = anchorPart(
    'coat_back_tail',
    Role.CLOTH_SWAY,
    'C',
    { x: 180, y: 420, w: 160, h: 300 },
    { isBackLayer: true }
  );
  const parts = [innerSkirt, wideOverskirt, backCoatTail];
  const map = new Map(parts.map((p) => [p.meta.id, p]));

  const bounds = computeUnifiedSkirtBounds(parts, map);
  assert.equal(bounds.hasSkirtBounds, true);
  // Horizontal spans the full wide overskirt (120..400 -> width 280)
  assert.equal(bounds.skirtX, 120);
  assert.equal(bounds.skirtW, 280);
  // Vertical stays anchored to SKIRT_PLEATED (400..560) so backCoatTail keeps extraV below 560
  assert.equal(bounds.skirtY, 400);
  assert.equal(bounds.skirtH, 160);
});

test('G6: computeTailSpineSet keeps central whale tail unified, splits bilateral tails, and ignores hidden alternates', () => {
  // 1. Central whale tail with L/R flukes stays ONE shared spine
  const base = anchorPart(
    'whale_tail_base',
    Role.WHALE_TAIL,
    'C',
    { x: 240, y: 500, w: 40, h: 120 },
    { rootX: 260, rootY: 500 }
  );
  const finL = anchorPart('whale_tail_fin_L', Role.WHALE_TAIL, 'L', {
    x: 200,
    y: 600,
    w: 50,
    h: 40,
  });
  const finR = anchorPart('whale_tail_fin_R', Role.WHALE_TAIL, 'R', {
    x: 270,
    y: 600,
    w: 50,
    h: 40,
  });
  const centralParts = [base, finL, finR];
  const centralSpines = computeTailSpineSet(
    centralParts,
    new Map(centralParts.map((p) => [p.meta.id, p])),
    512,
    800
  );
  assert.equal(centralSpines.left, null);
  assert.equal(centralSpines.right, null);
  assert.equal(selectTailSpine(centralSpines, 1), centralSpines.shared);
  assert.equal(selectTailSpine(centralSpines, -1), centralSpines.shared);

  // 2. Bilateral paired tails (no central tail part) produce distinct L/R spines
  const tailL = anchorPart(
    'tail_L',
    Role.WHALE_TAIL,
    'L',
    { x: 80, y: 500, w: 120, h: 120 },
    { rootX: 200, rootY: 500 }
  );
  const tailR = anchorPart(
    'tail_R',
    Role.WHALE_TAIL,
    'R',
    { x: 312, y: 500, w: 120, h: 120 },
    { rootX: 312, rootY: 500 }
  );
  const bilateralParts = [tailL, tailR];
  const bilateralSpines = computeTailSpineSet(
    bilateralParts,
    new Map(bilateralParts.map((p) => [p.meta.id, p])),
    512,
    800
  );
  assert.ok(bilateralSpines.left !== null);
  assert.ok(bilateralSpines.right !== null);
  assert.ok(selectTailSpine(bilateralSpines, 1).dirX < 0);
  assert.ok(selectTailSpine(bilateralSpines, -1).dirX > 0);

  // 3. Hidden alternate tail does not distort the visible tail's spine
  const hiddenAlt = anchorPart(
    'whale_tail_alt',
    Role.WHALE_TAIL,
    'C',
    { x: 10, y: 10, w: 50, h: 50 },
    { rootX: 10, rootY: 10, visible: false }
  );
  const withHidden = [hiddenAlt, base];
  const hiddenSpines = computeTailSpineSet(
    withHidden,
    new Map(withHidden.map((p) => [p.meta.id, p])),
    512,
    800
  );
  assert.equal(hiddenSpines.shared.rootX, 260);
  assert.equal(hiddenSpines.shared.rootY, 500);
});

test('G2: hairKeyformOffset stays continuous at jaw edge and attenuates long-hair shear below v = 1.6', () => {
  const atJawLeft = { du: 0, dv: 0 };
  const atJawRight = { du: 0, dv: 0 };
  hairKeyformOffset(HAIR_KEYFORMS.side, -1.2, HAIR_KEYFORM_MAX_V, 1.0, 0, atJawLeft);
  hairKeyformOffset(HAIR_KEYFORMS.side, 1.2, HAIR_KEYFORM_MAX_V, 1.0, 0, atJawRight);
  const jawSpread = Math.abs(atJawLeft.du - atJawRight.du);

  const waistLeft = { du: 0, dv: 0 };
  const waistRight = { du: 0, dv: 0 };
  hairKeyformOffset(HAIR_KEYFORMS.side, -1.2, 4.0, 1.0, 0, waistLeft);
  hairKeyformOffset(HAIR_KEYFORMS.side, 1.2, 4.0, 1.0, 0, waistRight);
  const waistSpread = Math.abs(waistLeft.du - waistRight.du);

  // Left-right horizontal shear must decay substantially below the jaw on long waist-length hair
  assert.ok(jawSpread > 0.2);
  assert.ok(
    waistSpread < jawSpread * 0.65,
    `expected waist spread ${waistSpread} << jaw ${jawSpread}`
  );

  // Continuity across v = 1.6 (tiny step below jaw should barely move)
  const justBelow = { du: 0, dv: 0 };
  hairKeyformOffset(HAIR_KEYFORMS.side, -1.2, HAIR_KEYFORM_MAX_V + 1e-4, 1.0, 0, justBelow);
  assert.ok(Math.abs(justBelow.du - atJawLeft.du) < 1e-3);
});

test('G6: resolveArmAnchor unifies split arm/sleeve/hand layers per side while keeping arm_L/R priority', () => {
  const upperL = anchorPart('arm_L_upper', Role.ARM_LIMB, 'L', { x: 300, y: 260, w: 60, h: 120 });
  const sleeveL = anchorPart('sleeve_L', Role.ARM_LIMB, 'L', { x: 290, y: 280, w: 80, h: 140 });
  const handL = anchorPart('hand_L', Role.ARM_LIMB, 'L', { x: 320, y: 400, w: 40, h: 40 });
  const parts = [sleeveL, handL, upperL];
  const map = new Map(parts.map((p) => [p.meta.id, p]));

  assert.equal(resolveArmAnchor(parts, map, 'L'), upperL);
  assert.equal(resolveArmAnchor(parts, map, 'R'), undefined);

  const exactL = anchorPart('arm_L', Role.ARM_LIMB, 'L', { x: 300, y: 260, w: 60, h: 180 });
  const withExact = [...parts, exactL];
  assert.equal(
    resolveArmAnchor(withExact, new Map(withExact.map((p) => [p.meta.id, p])), 'L'),
    exactL
  );
});
