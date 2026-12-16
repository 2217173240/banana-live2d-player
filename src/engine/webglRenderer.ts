import {
  PARAM_DEFINITIONS,
  type CharacterRenderConfig,
  type Live2DPartMeta,
  type ParamId,
  type ParamValues,
  type PartRect,
  type RenderOptions,
  type RigManifest,
} from '../types/live2d.ts';
import type { RigBustConfig, EyeGazeConfig, FaceTurnShape } from '../characters/types.ts';
import { resolveCanvasPixelCoords } from './canvasCoords.ts';
import { evalBezierPath1D, evalCubicWarpDeltaInto } from './bezierWarp.ts';
import {
  CROWN_DEPTH_X,
  CROWN_DEPTH_Y,
  CROWN_PERSPECTIVE,
  hairRootBand,
  hairRootWeight,
  type HairRootBand,
} from './hairRoots.ts';
import {
  applyGripOffsetInPlace,
  gripAxisBreaks,
  sampleGridInto,
  type GripGridMesh,
} from './gripBinding.ts';
import { buildStrands, type Strand } from './strandBend.ts';
import { HAIR_KEYFORMS, hairKeyformOffset, type HairKind } from './hairKeyforms.ts';
import {
  closedEyeAlpha,
  eyeGaze,
  gazeTravel,
  starAlpha,
  starScale,
  starTravelX,
  starTravelY,
} from './eyeOverlays.ts';
import { FringeFrame, drivesFringeEffects, fringeShadowAlpha, isDrawn } from './bangsLayers.ts';
import { TongueFrame, mouthCavityDrawn } from './tongue.ts';
import {
  Role,
  followsGaze,
  isCavityTongueName,
  isEyeRole,
  isMouthRole,
  resolveRole,
  type RigRole,
} from './rigRoles.ts';
import {
  createHead9AxisDeformerState,
  head9AxisDeformerPointCount,
  headTurnOn,
  mapHead9AxisPointInto,
  updateHead9AxisDeformerState,
} from './head9Axis.ts';
import type { Head9AxisDeformerState, Head9AxisGridSet } from './head9Axis.ts';
import { angleFade } from './angleFade.ts';
import {
  compileKeyforms,
  evalKeyformsInto,
  evalKeyformsRotationInto,
  legacyPosesToKeyforms,
  type CompiledKeyforms,
} from './keyforms.ts';
import { addVertexShapeInto, blendSegment, evalBlendScalar, type VertexShape } from './blends.ts';
import { gridOnlyReason } from './partMesh.ts';
import { applyGlues, gluePairs, glueStrengthAt, type RigGlue } from './glue.ts';
import {
  DEFAULT_ARM_SWING,
  easeOutward,
  outwardSwingLimit,
  sampleDrape,
  type ArmSwingConfig,
} from './armFrame.ts';
import { BodyShift } from './bodyShift.ts';
import {
  computeMouthScaleX,
  computePoutBlend,
  MouthDetail,
  noseWrinkleLiftY,
  wrinkleNoseInto,
} from './fineMouth.ts';
import {
  computeTailSpineSet,
  computeUnifiedSkirtBounds,
  resolveArmAnchor,
  resolveHeadFinAnchor,
  selectTailSpine,
  type TailSpineSet,
} from './rigAnchors.ts';

const PARAM_KEYS: readonly ParamId[] = PARAM_DEFINITIONS.map((d) => d.id);
/** A parameter's value this frame; one that is not a number counts as the parameter at rest. */
const PARAM_REST = PARAM_DEFINITIONS.map((d) => d.defaultValue);
const paramOrRest = (p: ParamValues, i: number): number => {
  const v = p[PARAM_KEYS[i]];
  return Number.isFinite(v) ? v : PARAM_REST[i];
};
/** Clamped to 0..1; anything that is not a number is 0. */
const unit01 = (v: number): number => (v > 0 ? (v < 1 ? v : 1) : 0);

// Orthographic head in the illustration's eye-line coordinate frame.
// The shared cap is the rest surface for ear sockets, crown and hair roots.
// Distance from eye line to the lower face silhouette in interocular units.
// Measured from the alpha boundary in each bundled illustration's local axes.

// Head yaw at ParamAngleX = 30. The far eye of reference rigs keeps about half its width.
const TURN_RAD = 0.66;

// Outline of a turned face, measured on a hand-rigged reference model: how far
// each edge moves when the head turns, relative to the same pitch without the
// turn, at the heights in TURN_ROWS (forehead -> chin tip), in units of the front
// face width. Rows: AngleY -30, -15, 0, 15, 30, each at AngleX 15 then 30. Level,
// the near side flattens into the side of the head and the jaw becomes one
// diagonal; looking up the turn barely reshapes the face, looking down it does so
// more. The chin tip swings about 27% of the face width at every pitch, but over
// the last few percent of the height only, so the rows thicken toward the chin:
// spread over a coarser step the swing shears the jaw into a jutting wedge.
const TURN_ROWS = [
  0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.85, 0.9, 0.94, 0.97, 0.99, 1,
] as const;
const TURN_NEAR: readonly (readonly number[])[] = [
  [
    0.172, 0.173, 0.176, 0.166, 0.134, 0.109, 0.101, 0.097, 0.094, 0.092, 0.088, 0.097, 0.111,
    0.128, 0.133,
  ], // AngleX 15, AngleY -30
  [
    0.268, 0.33, 0.34, 0.331, 0.286, 0.228, 0.205, 0.198, 0.189, 0.188, 0.179, 0.199, 0.232, 0.257,
    0.275,
  ], // AngleX 30, AngleY -30
  [
    0.117, 0.143, 0.151, 0.149, 0.13, 0.108, 0.09, 0.081, 0.083, 0.087, 0.09, 0.105, 0.113, 0.13,
    0.136,
  ], // AngleX 15, AngleY -15
  [
    0.182, 0.276, 0.298, 0.294, 0.268, 0.219, 0.181, 0.163, 0.169, 0.177, 0.181, 0.206, 0.23, 0.263,
    0.282,
  ], // AngleX 30, AngleY -15
  [
    0.055, 0.114, 0.13, 0.131, 0.124, 0.107, 0.082, 0.063, 0.072, 0.08, 0.092, 0.104, 0.119, 0.131,
    0.145,
  ], // AngleX 15, AngleY 0
  [
    0.111, 0.228, 0.26, 0.262, 0.251, 0.214, 0.163, 0.127, 0.143, 0.158, 0.179, 0.205, 0.231, 0.265,
    0.282,
  ], // AngleX 30, AngleY 0
  [
    0.013, 0.065, 0.082, 0.087, 0.087, 0.073, 0.058, 0.046, 0.053, 0.06, 0.069, 0.078, 0.099, 0.126,
    0.139,
  ], // AngleX 15, AngleY 15
  [
    0.009, 0.124, 0.163, 0.175, 0.175, 0.153, 0.121, 0.095, 0.099, 0.109, 0.119, 0.133, 0.175,
    0.233, 0.273,
  ], // AngleX 30, AngleY 15
  [
    -0.056, 0.016, 0.038, 0.048, 0.049, 0.042, 0.034, 0.034, 0.038, 0.043, 0.046, 0.048, 0.081,
    0.125, 0.14,
  ], // AngleX 15, AngleY 30
  [
    -0.108, 0.03, 0.07, 0.096, 0.102, 0.096, 0.076, 0.068, 0.064, 0.067, 0.07, 0.057, 0.073, 0.163,
    0.226,
  ], // AngleX 30, AngleY 30
];
const TURN_FAR: readonly (readonly number[])[] = [
  [
    0.13, 0.056, 0.025, 0.012, 0.007, 0.012, 0.017, 0.041, 0.062, 0.072, 0.081, 0.091, 0.108, 0.121,
    0.127,
  ], // AngleX 15, AngleY -30
  [
    0.216, 0.115, 0.08, 0.065, 0.062, 0.067, 0.071, 0.114, 0.148, 0.159, 0.177, 0.196, 0.225, 0.249,
    0.264,
  ], // AngleX 30, AngleY -30
  [
    0.054, 0.034, 0.011, 0.002, 0.002, 0.005, 0.01, 0.033, 0.056, 0.063, 0.072, 0.084, 0.107, 0.121,
    0.13,
  ], // AngleX 15, AngleY -15
  [
    0.126, 0.08, 0.056, 0.049, 0.05, 0.057, 0.06, 0.097, 0.136, 0.143, 0.163, 0.185, 0.22, 0.248,
    0.266,
  ], // AngleX 30, AngleY -15
  [
    0.037, 0.006, -0.005, -0.006, -0.004, 0.002, 0.007, 0.023, 0.05, 0.056, 0.061, 0.081, 0.104,
    0.121, 0.129,
  ], // AngleX 15, AngleY 0
  [
    0.081, 0.033, 0.028, 0.032, 0.037, 0.048, 0.051, 0.08, 0.125, 0.131, 0.139, 0.173, 0.213, 0.251,
    0.266,
  ], // AngleX 30, AngleY 0
  [
    -0.022, -0.042, -0.048, -0.048, -0.039, -0.034, -0.021, 0.004, 0.034, 0.039, 0.041, 0.063,
    0.096, 0.117, 0.129,
  ], // AngleX 15, AngleY 15
  [
    -0.029, -0.061, -0.059, -0.049, -0.032, -0.022, -0.005, 0.049, 0.093, 0.097, 0.11, 0.15, 0.208,
    0.249, 0.267,
  ], // AngleX 30, AngleY 15
  [
    -0.038, -0.079, -0.086, -0.083, -0.067, -0.063, -0.046, -0.017, 0.015, 0.024, 0.03, 0.048,
    0.078, 0.113, 0.132,
  ], // AngleX 15, AngleY 30
  [
    -0.088, -0.141, -0.133, -0.116, -0.09, -0.077, -0.046, 0.02, 0.06, 0.067, 0.087, 0.13, 0.192,
    0.248, 0.272,
  ], // AngleX 30, AngleY 30
];

function sampleRows(t: readonly number[], f: number): number {
  f = Math.max(0, Math.min(1, f));
  let i = 0;
  while (i < TURN_ROWS.length - 2 && TURN_ROWS[i + 1] < f) i++;
  const g0 = TURN_ROWS[i],
    g1 = TURN_ROWS[i + 1];
  return t[i] + ((t[i + 1] - t[i]) * (f - g0)) / (g1 - g0);
}

/** Edge shift toward the turn at height f, for |yaw| and pitch in [-1, 1]. */
function turnShift(
  t: readonly (readonly number[])[],
  yaw: number,
  pitch: number,
  f: number
): number {
  const a = Math.min(1, Math.abs(yaw));
  const pt = (Math.max(-1, Math.min(1, pitch)) + 1) * 2;
  const pi = Math.min(3, Math.floor(pt)),
    pf = pt - pi;
  const at = (row: number) => {
    const half = sampleRows(t[row * 2], f);
    return a <= 0.5 ? half * a * 2 : half + (sampleRows(t[row * 2 + 1], f) - half) * (a * 2 - 1);
  };
  return at(pi) + (at(pi + 1) - at(pi)) * pf;
}

// How far painted features swing with the turn, by pitch (AngleY -30 ... 30),
// relative to a level head. Looking up, the face plane tips back and the features
// travel a shorter arc; looking down they travel a longer one.
const EYE_SWAY = [1.11, 1.02, 0.955, 0.79, 0.63] as const;
const NOSE_SWAY = [1.13, 1.05, 0.99, 0.88, 0.79] as const;
const MOUTH_SWAY = [1.08, 1.04, 0.99, 0.93, 0.875] as const;

// Tilt of the face's horizontal lines (eye line, brows, mouth) on a turn, per unit
// turn. Level, the near side drops and the far side lifts a little; looking down the
// lines bow into a U and the far side lifts steeply; looking up they bow into an n,
// so the tilt reverses and the far side drops (rigging spec §5.2, §5.4).
const TILT_LEVEL = 0.074;
const TILT_UP = 0.62;
const TILT_DOWN = 0.65;
const DEFAULT_FACE_TURN_SHAPE: Required<FaceTurnShape> = {
  farEye: 0,
  tiltLevel: TILT_LEVEL,
  tiltUp: TILT_UP,
  tiltDown: TILT_DOWN,
  foreheadUp: 0,
  lowerDown: 0,
  bow: 1,
  mouthBow: 0,
  neckUp: 0,
  jawShadowUp: 0,
  sideHairNear: 0,
  pitchExtra: 0,
  pitchExtraDown: 0,
  mouthDown: 0,
  neckFlareUp: 0,
  neckHang: 0,
  eyeArch: 0,
  eyeLidDown: 0,
};

// How the upper body of a shoulder rig follows the body angles, in eye spans, measured
// on the reference rig. A sideways lean swings it about half as far as the generic rig
// does and sinks it a little; leaning forward it sinks like a bow while leaning back
// barely lifts it, and the chest moves a little further than the head above it.
const BODY_ROLL_SWING = 0.54;
const BODY_ROLL_SINK = 0.0041; // per degree of sideways lean
const BODY_BOW_SINK = 0.43; // at full forward lean
const BODY_BACK_RISE = 0.1; // at full backward lean
const BODY_PITCH_NECK = 0.04; // head against chest, at full lean either way
const BODY_UPPER = 0.8; // part of the upper span, up from the hips, over which the lean builds

// Vertical squeeze of the eyes about the eye line, per unit of pitch, after the reference
// rig: looking up they hold their height, looking down the lids narrow them.
const EYE_OPEN_UP = -0.016;
const EYE_OPEN_DOWN = 0.111;
// Added on a full turn, for the eye turning away and the one turning toward the viewer.
const EYE_FAR_UP = 0.064;
const EYE_FAR_DOWN = 0.075;
const EYE_NEAR_DOWN = 0.032;

// Width of a fully turned face relative to the front view. The turn foreshortens
// linearly with the angle, the way a rig blends its front and side keyframes: half
// way round the face is already half as narrowed, so even a small turn reads as one.
const TURN_SQUEEZE = 0.717;
// How far the ears move against a full nod, in spans.
const EAR_PITCH = 0.13;
// How much narrower the far cat ear gets on a full turn; the near one keeps its width.
const CAT_EAR_FAR_NARROW = 0.2;
// Extra travel of the fringe over the eyes on a full turn and a full pitch, in spans.
const BANGS_LEAD_X = 0.15;
// How far a fringe strand group at the fringe's edge lags the middle on a full turn, in spans.
const STRAND_GROUP_LAG = 0.12;
// Length over which the back hair passes from the head's turn to its hanging motion, from the jaw down, in spans.
const BACK_HAND_OVER = 2.4;
// Extra room a full turn opens between the eye's outer corner and the hair beside it, in spans.
const EYE_CLEAR_TURN = 0.03;
const BANGS_LEAD_Y = 0;
// How far above its root, in spans, a cat ear meets the crown it moves with.
const CAT_EAR_SEAT = 0.5;

/**
 * Hair and headwear move by the reference rig's hair keyforms. Cat ears stand on the
 * fringe's crown; other headwear follows the reference's headdress.
 */
function hairKindOf(role: RigRole): HairKind | null {
  switch (role) {
    case Role.HAIR_BANGS:
    case Role.CAT_EAR:
      return 'bangs';
    case Role.HAIR_SIDE:
      return 'side';
    case Role.BACK_HAIR_WARP:
    case Role.HAIR_BACK_STRAND:
      return 'back';
    case Role.AHOGE:
    case Role.HEAD_FIN:
    case Role.MAID_HEADDRESS:
    case Role.PROP_HEAD:
      return 'headwear';
    default:
      return null;
  }
}

/** The role whose head-surface motion a part with headAnchor of each kind takes. */
const HEAD_ANCHOR_ROLE = {
  bangs: Role.HAIR_BANGS,
  side: Role.HAIR_SIDE,
  back: Role.BACK_HAIR_WARP,
  headwear: Role.MAID_HEADDRESS,
} as const satisfies Record<string, RigRole>;
interface AlphaMap {
  w: number;
  h: number;
  data: Uint8Array;
}

/** Front-view face outline in the eye-line frame (interocular span units). */
interface FaceProfile {
  v0: number;
  step: number;
  L: Float32Array;
  R: Float32Array;
  top: number;
  bot: number;
  width: number;
  /** Outermost left and right edges over all rows. */
  left: number;
  right: number;
}

function readAlpha(img: HTMLImageElement): AlphaMap | null {
  try {
    const w = img.naturalWidth,
      h = img.naturalHeight;
    if (!w || !h || typeof document === 'undefined') return null;
    const cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, w, h).data;
    const a = new Uint8Array(w * h);
    for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3];
    return { w, h, data: a };
  } catch {
    return null;
  }
}

/**
 * For every vertex, the signed distance (canvas px, + inside) to an alpha map's half-alpha
 * contour and the contour's inward normal at the nearest point, as [d, nx, ny] triples.
 */
function outlineDistances(alpha: AlphaMap, bounds: PartRect, verts: Float32Array): Float32Array {
  const { w, h, data } = alpha;
  const sx = bounds.w / w,
    sy = bounds.h / h;
  const at = (i: number, j: number) =>
    data[Math.max(0, Math.min(h - 1, j)) * w + Math.max(0, Math.min(w - 1, i))];
  const pts: number[] = [];
  const push = (fi: number, fj: number, i: number, j: number) => {
    // Inward normal: up the alpha gradient, in canvas units.
    let gx = (at(i + 1, j) - at(i - 1, j)) / sx;
    let gy = (at(i, j + 1) - at(i, j - 1)) / sy;
    const g = Math.hypot(gx, gy);
    if (g < 1e-6) return;
    gx /= g;
    gy /= g;
    pts.push(bounds.x + (fi + 0.5) * sx, bounds.y + (fj + 0.5) * sy, gx, gy);
  };
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const a = data[j * w + i] - 127.5;
      if (i + 1 < w) {
        const b = data[j * w + i + 1] - 127.5;
        if (a < 0 !== b < 0) push(i + a / (a - b), j, a > b ? i : i + 1, j);
      }
      if (j + 1 < h) {
        const b = data[(j + 1) * w + i] - 127.5;
        if (a < 0 !== b < 0) push(i, j + a / (a - b), i, a > b ? j : j + 1);
      }
    }
  }
  const out = new Float32Array((verts.length / 2) * 3);
  for (let v = 0, o = 0; v < verts.length; v += 2, o += 3) {
    const x = verts[v],
      y = verts[v + 1];
    let best = Infinity,
      k = -1;
    for (let q = 0; q < pts.length; q += 4) {
      const dd = (x - pts[q]) ** 2 + (y - pts[q + 1]) ** 2;
      if (dd < best) {
        best = dd;
        k = q;
      }
    }
    if (k < 0) {
      out[o] = 1e9;
      continue;
    }
    out[o] = (x - pts[k]) * pts[k + 2] + (y - pts[k + 1]) * pts[k + 3];
    out[o + 1] = pts[k + 2];
    out[o + 2] = pts[k + 3];
  }
  return out;
}

/** Fills lineDist for the mouth layers whose outline keeps its width (render.mouthLine). */
function measureMouthLines(
  parts: readonly LoadedPart[],
  partMap: ReadonlyMap<string, LoadedPart>
): void {
  // The open mouth's layers share the cavity's outline; the rounded mouth has its own.
  const cavity = partMap.get('mouth_cavity');
  for (const part of parts) {
    const ref =
      part.role === Role.MOUTH_POUT ? part : part.role === Role.MOUTH_CAVITY ? cavity : undefined;
    part.lineDist = ref?.alpha
      ? outlineDistances(ref.alpha, ref.meta.bounds, part.basePositions)
      : null;
  }
}

function sampleTable(t: readonly number[], f: number): number {
  const x = Math.max(0, Math.min(1, f)) * (t.length - 1);
  const i = Math.min(t.length - 2, Math.floor(x));
  return t[i] + (t[i + 1] - t[i]) * (x - i);
}

class SkullSurface {
  chin = 1;
  mouth = 0.6;
  eyeAngle = 0;
  active = false;
  x = 0;
  y = 0;
  private cx = 0;
  private cy = 0;
  private c = 1;
  private s = 0;
  private size = 1;
  private sinX = 0;
  private cosX = 1;
  private sinY = 0;
  private cosY = 1;
  private yaw = 0;
  private pitch = 0;
  private du = 0;
  private dv = 0;
  profile: FaceProfile | null = null;
  private shape: Required<FaceTurnShape> = DEFAULT_FACE_TURN_SHAPE;
  /** Sideways shift of the face toward the turn, in span units. */
  pivotU = 0;
  /** Sideways shift the neck gives the whole head, in span units. */
  neckU = 0;
  /** Vertical shift the neck gives the whole head when it pitches, in span units. */
  neckV = 0;
  private readonly hair = { du: 0, dv: 0 };
  /** Where a rigid part takes its offset, in span units; NaN to offset each point. */
  private anchorU = NaN;
  private anchorV = NaN;
  /** The anchor stands on the edge of the crown (a headband ear) rather than on the surface. */
  private anchorLimb = true;

  /**
   * Moves a rigid part as one piece with the hair at a canvas point, raised by lift spans.
   * limb: the point is on the edge of the crown, so a fringe dome treats it as its outline.
   */
  anchorAt(x: number, y: number, lift: number, limb = true): void {
    this.anchorU = ((x - this.cx) * this.c + (y - this.cy) * this.s) / this.size;
    this.anchorV = (-(x - this.cx) * this.s + (y - this.cy) * this.c) / this.size - lift;
    this.anchorLimb = limb;
  }

  clearAnchor(): void {
    this.anchorU = this.anchorV = NaN;
  }

  /** Traces the front-view face outline row by row in the eye-line frame. */
  buildProfile(a: AlphaMap, b: { x: number; y: number; w: number; h: number }): FaceProfile | null {
    if (!this.active) return null;
    const corners = [
      [b.x, b.y],
      [b.x + b.w, b.y],
      [b.x, b.y + b.h],
      [b.x + b.w, b.y + b.h],
    ];
    let uMin = Infinity,
      uMax = -Infinity,
      vMin = Infinity,
      vMax = -Infinity;
    for (const [x, y] of corners) {
      const u = ((x - this.cx) * this.c + (y - this.cy) * this.s) / this.size;
      const v = (-(x - this.cx) * this.s + (y - this.cy) * this.c) / this.size;
      uMin = Math.min(uMin, u);
      uMax = Math.max(uMax, u);
      vMin = Math.min(vMin, v);
      vMax = Math.max(vMax, v);
    }
    const step = 0.02,
      du = 0.008;
    const n = Math.ceil((vMax - vMin) / step) + 1;
    const L = new Float32Array(n).fill(NaN),
      R = new Float32Array(n).fill(NaN);
    for (let i = 0; i < n; i++) {
      const v = vMin + i * step;
      for (let u = uMin; u <= uMax; u += du) {
        const x = this.cx + (u * this.c - v * this.s) * this.size;
        const y = this.cy + (u * this.s + v * this.c) * this.size;
        const px = Math.floor(((x - b.x) / b.w) * a.w),
          py = Math.floor(((y - b.y) / b.h) * a.h);
        if (px < 0 || py < 0 || px >= a.w || py >= a.h || a.data[py * a.w + px] < 128) continue;
        if (Number.isNaN(L[i])) L[i] = u;
        R[i] = u;
      }
    }
    let first = -1,
      last = -1;
    for (let i = 0; i < n; i++)
      if (!Number.isNaN(L[i])) {
        if (first < 0) first = i;
        last = i;
      }
    if (first < 0 || last - first < 10) return null;
    const m = last - first + 1;
    const pl = new Float32Array(m),
      pr = new Float32Array(m);
    let width = 0,
      left = Infinity,
      right = -Infinity;
    for (let i = 0; i < m; i++) {
      const k = first + i;
      pl[i] = Number.isNaN(L[k]) ? pl[i - 1] : L[k];
      pr[i] = Number.isNaN(R[k]) ? pr[i - 1] : R[k];
      width = Math.max(width, pr[i] - pl[i]);
      left = Math.min(left, pl[i]);
      right = Math.max(right, pr[i]);
    }
    const v0 = vMin + first * step;
    return { v0, step, L: pl, R: pr, top: v0, bot: v0 + (m - 1) * step, width, left, right };
  }

  edgeL = 0;
  edgeR = 0;

  /** Zero-allocation front-view outline edges at height v (writes edgeL / edgeR). */
  edgesAtInPlace(v: number): void {
    const p = this.profile!;
    const t = Math.max(0, Math.min(p.L.length - 1, (v - p.v0) / p.step));
    const i = Math.min(p.L.length - 2, Math.floor(t));
    const f = t - i;
    this.edgeL = p.L[i] + (p.L[i + 1] - p.L[i]) * f;
    this.edgeR = p.R[i] + (p.R[i + 1] - p.R[i]) * f;
  }

  /** Front-view outline edges at height v. */
  edgesAt(v: number): [number, number] {
    this.edgesAtInPlace(v);
    return [this.edgeL, this.edgeR];
  }

  prepare(m: RigManifest, span: number, yaw: number, pitch: number): void {
    this.active = span > 0;
    if (!this.active) return;
    const [a, b] = m.eyeLCenter,
      [d, e] = m.eyeRCenter;
    this.cx = (a + d) / 2;
    this.cy = (b + e) / 2;
    this.size = span;
    const angle = Math.atan2(b - e, a - d);
    this.c = Math.cos(angle);
    this.s = Math.sin(angle);
    this.chin = m.faceTurn?.chinHeight ?? 1;
    this.shape = { ...DEFAULT_FACE_TURN_SHAPE, ...m.faceTurn?.shape };
    this.mouth = Math.max(
      0.35,
      ((m.mouthCenter[1] - this.cy) * this.c - (m.mouthCenter[0] - this.cx) * this.s) / span
    );
    this.eyeAngle = angle;
    this.yaw = yaw;
    this.pitch = pitch;
    const lift = pitch * 0.295;
    const turn = Math.min(1, Math.abs(yaw));
    this.sinX = Math.sin(TURN_RAD) * Math.sign(yaw) * turn;
    this.cosX = 1 - (1 - TURN_SQUEEZE) * turn;
    this.sinY = Math.sin(lift);
    this.cosY = Math.cos(lift);
  }

  private smooth(t: number): number {
    t = Math.max(0, Math.min(1, t));
    return t * t * (3 - 2 * t);
  }

  strandWeight(x: number, y: number): number {
    return this.smooth(
      ((-(x - this.cx) * this.s + (y - this.cy) * this.c) / this.size + 0.55) / 1.4
    );
  }

  project(x: number, y: number, role: RigRole, feature: boolean): void {
    if (!this.yaw && !this.pitch) {
      this.x = x;
      this.y = y;
      return;
    }
    const u = ((x - this.cx) * this.c + (y - this.cy) * this.s) / this.size;
    const v = (-(x - this.cx) * this.s + (y - this.cy) * this.c) / this.size;
    this.offset(u, v, role, feature);
    let du = this.du;
    const dv = this.dv;
    const p = this.profile;
    // Blush is paint on the cheek: it narrows with the face instead of spilling past it.
    const faceRole = role === Role.FACE_BASE || role === Role.FACE_EXTRA || role === Role.BLUSH;
    if (p && this.yaw && (faceRole || role === Role.EAR)) {
      // Rotation alone slides a front-view face sideways. Reshape its outline row by
      // row into the turned silhouette and carry the interior along with each edge.
      this.edgesAtInPlace(v);
      const l0 = this.edgeL;
      const r0 = this.edgeR;
      const f = (v - p.top) / (p.bot - p.top);
      const yaw = this.yaw,
        w = p.width * Math.sign(yaw);
      const near = turnShift(TURN_NEAR, yaw, this.pitch, f);
      const far = turnShift(TURN_FAR, yaw, this.pitch, f);
      // Targets are relative to the same pitch without the turn.
      this.offsetLevel(l0, v, role);
      let targetL = this.du + w * (yaw > 0 ? near : far) - this.pivotU;
      this.offsetLevel(r0, v, role);
      let targetR = this.du + w * (yaw > 0 ? far : near) - this.pivotU;
      // A turn narrows a row but never folds it. At the chin tip the rows are a few
      // pixels wide, less than the measured difference between their edge shifts.
      const w0 = r0 - l0;
      const fold = 0.35 * w0 - (w0 + targetR - targetL);
      if (fold > 0) {
        targetL -= fold / 2;
        targetR += fold / 2;
      }
      this.offset(l0, v, role, false);
      const cL = targetL - this.du;
      this.offset(r0, v, role, false);
      const cR = targetR - this.du;
      // Wide rows: the edges reshape the silhouette while the middle of the face keeps
      // its rotation. Narrow rows toward the chin move as one piece between their
      // edges; otherwise the middle of the chin tip lags a few pixels behind both
      // edges and the line art there pinches into a notch.
      const t = (u - l0) / Math.max(1e-3, w0);
      let corr = cL * (1 - this.smooth(t / 0.65)) + cR * this.smooth((t - 0.35) / 0.65);
      const narrow = 1 - this.smooth((w0 / p.width - 0.25) / 0.45);
      if (narrow > 0) {
        const tu = (u - (l0 + r0) / 2) / Math.max(w0, 0.12 * p.width) + 0.5;
        corr += (cL + (cR - cL) * this.smooth(tu) - corr) * narrow;
      }
      if (!faceRole) {
        const outside = Math.max(l0 - u, u - r0, 0);
        corr *= (1 - this.smooth(outside / 0.6)) * (1 - this.smooth((v - p.bot) / 0.5));
      }
      du += corr;
    }
    this.x = x + (du * this.c - dv * this.s) * this.size;
    this.y = y + (du * this.s + dv * this.c) * this.size;
  }

  /** offset() for the same pitch with the head facing forward. */
  private offsetLevel(u: number, v: number, role: RigRole): void {
    const { sinX, cosX, yaw } = this;
    this.sinX = 0;
    this.cosX = 1;
    this.yaw = 0;
    this.offset(u, v, role, false);
    this.sinX = sinX;
    this.cosX = cosX;
    this.yaw = yaw;
  }

  private offset(u: number, v: number, role: RigRole, feature: boolean): void {
    const kind = hairKindOf(role);
    if (kind) {
      const anchored = !Number.isNaN(this.anchorU);
      if (anchored) {
        u = this.anchorU;
        v = this.anchorV;
      }
      // Offsets are measured on the canvas; the neck has already carried the head. An anchored
      // part stands on the edge of the crown: its band runs down the side of the head, so
      // turning it with the middle of the crown would swing that band out past the fringe.
      hairKeyformOffset(
        HAIR_KEYFORMS[kind],
        u,
        v,
        this.yaw,
        this.pitch,
        this.hair,
        anchored && this.anchorLimb
      );
      this.du = this.hair.du - this.neckU;
      this.dv = this.hair.dv - this.neckV;
      if (role === Role.HAIR_BANGS && !anchored) {
        // The fringe hangs in front of the eyes, so over them it travels further than they
        // do; at the crown it stays with the skull (rigging spec §5.1-1). Over the far eye
        // it already leads, so the extra goes to the near side only, which also widens
        // there as the near side of a turned head should (§5.1-2) and keeps the far eye
        // in view (§1-1).
        const front = this.smooth((v + 1.15) / 1.05);
        const nearSide = this.smooth((0.25 - u * Math.sign(this.yaw)) / 0.7);
        // Past the middle of the near eye the strands lie over its lashes: there the
        // see-through fringe keeps pace with the eye (spec §13), so the lead fades out.
        const overLashes = this.smooth((Math.abs(u) - 0.4) / 0.3);
        this.du += BANGS_LEAD_X * this.yaw * front * nearSide * (1 - overLashes);
        this.dv += BANGS_LEAD_Y * this.pitch * front;
      }
      if (kind === 'side' && this.shape.sideHairNear) {
        // Side hair hangs at the side of the head, so on a turn it keeps with the face's
        // edge there instead of sliding across the near cheek.
        const nearSide = this.smooth((-u * Math.sign(this.yaw) - 0.2) / 0.4);
        this.du -= this.shape.sideHairNear * this.yaw * nearSide;
      }
      this.dv += this.foreheadDrop(v);
      if (this.shape.pitchExtra) {
        // The crown sits near the nod axis and barely moves; the fringe in front of the
        // face swings with it. Hanging lengths below the jaw move rigidly with their root.
        const front =
          kind === 'bangs' || kind === 'headwear'
            ? 0.6 * this.smooth((v + 1.6) / 1.2)
            : kind === 'side'
              ? 0.15
              : -0.15;
        this.dv += this.pitchTurn(Math.min(v, 0.6), front);
      }
      return;
    }
    const cap = 1 - this.smooth((v + 1.0) / 0.85);
    const side = Math.min(1.24, Math.abs(u));
    const rim = this.smooth((side - 0.56) / 0.53);
    const jaw = this.smooth((v - 0.18) / 0.83);
    const shell = 0.32 - 0.12 * side * side;
    const temple = 0.28 + 0.06 * jaw;
    const cheek = temple + (1 - rim) * (0.43 - 0.28 * jaw);
    let z = temple;
    let curvature = 0;
    if (feature || role === Role.BLUSH) {
      const lipsZ = isMouthRole(role);
      z = 0.83 - 0.42 * side * side - 0.12 * jaw + (role === Role.NOSE ? 0.12 : lipsZ ? 0.07 : 0);
      curvature = 1;
    } else if (role === Role.FACE_BASE || role === Role.FACE_EXTRA) {
      z = cheek;
      curvature = 0.6;
    } else if (role === Role.EAR) {
      z = cheek;
    } else {
      z = 0.39;
    }
    z += (shell - z) * cap;
    // Rotate around the skull, retaining volume at the silhouette.
    const h = v + 0.34;
    const dz = z * this.cosY + h * this.sinY * 0.24;
    // Painted features foreshorten as a whole; only the face silhouette keeps its rim.
    const flatten =
      feature || role === Role.BLUSH ? 1 : 0.42 + 0.58 * curvature * (1 - rim) * (1 - cap);
    let du = u * (this.cosX - 1) * flatten + dz * this.sinX + this.pivotU;
    // Lean of the face's horizontal lines; positive lowers the side toward +u.
    const S = this.shape;
    const tilt =
      -this.sinX *
      (S.tiltLevel + S.tiltDown * Math.max(0, -this.sinY) - S.tiltUp * Math.max(0, this.sinY));
    let dv = h * (this.cosY - 1) * 0.65 - z * this.sinY + tilt * u * 0.74;
    // Correct the silhouette separately from the rotation of the visible features.
    const up = Math.max(0, this.pitch),
      down = Math.max(0, -this.pitch);
    const depth = this.chin;
    const lower = this.smooth((v / depth - 0.25) / 0.73);
    const turn = this.yaw;
    const cross = tilt * u;
    // Looking up while turned, the jaw is seen from below as a shallow flat curve:
    // the chin lifts instead of sliding down toward the turn.
    const a = Math.min(1, Math.abs(turn));
    const chinLift = depth * up * a * (1.6 - 0.6 * a) * lower;
    if (feature || role === Role.BLUSH) {
      const nose = role === Role.NOSE;
      const lips = isMouthRole(role);
      if (feature) {
        const sway = sampleTable(
          nose ? NOSE_SWAY : lips ? MOUTH_SWAY : EYE_SWAY,
          (this.pitch + 1) / 2
        );
        du += dz * this.sinX * (sway - 1);
      }
      const center = lips ? this.mouth : nose ? this.mouth * 0.5 : 0;
      // The eyes keep their opening looking up and narrow looking down, as the lids close
      // over the eyeball; the rest of the face foreshortens both ways. Turned, the far eye
      // narrows looking up and keeps more of its opening looking down than the near one.
      const eye = isEyeRole(role);
      const farEye = this.smooth((u * Math.sign(this.yaw) + 0.2) / 0.4);
      const turned = Math.min(1, Math.abs(this.yaw));
      const eyeOpen =
        EYE_OPEN_UP * up +
        EYE_OPEN_DOWN * down +
        turned *
          (farEye * (EYE_FAR_UP * up - EYE_FAR_DOWN * down) + (1 - farEye) * EYE_NEAR_DOWN * down);
      const foreshorten = (v - center) * (eye ? eyeOpen : 0.11 * up * up + 0.095 * down * down);
      // Preserve the contour of each eye; arc the entire eye line around the skull.
      const arc = Math.min(1, side * side);
      const rise = nose ? 0.16 : lips ? 0.145 : 0.125;
      const fall = nose ? 0.23 : lips ? 0.2 : 0.225;
      dv =
        depth * ((fall - 0.066 * S.bow * arc) * down - (rise - 0.095 * S.bow * arc) * up) -
        foreshorten +
        cross -
        0.07 * chinLift;
      if (followsGaze(role)) {
        dv += depth * (0.022 * down - 0.012 * up);
      }
      du += turn * (nose ? 0.058 : lips ? 0.04 : 0.01);
      du -= u * (0.035 * up * up + 0.018 * down * down);
      if (eye && S.farEye) {
        // Anime keeps the far eye at about 0.7 of the near one: it widens about its own
        // center instead of foreshortening with the skull.
        // Looking up the far eye already keeps more of its width, looking down less.
        du += (u - Math.sign(u) * 0.5) * S.farEye * turned * farEye * (1 - 0.57 * up + 0.15 * down);
      }
      if (eye && S.eyeArch) {
        // Each eye wraps around the eyeball: looking up its lids arch into an n with the
        // corners dropping, looking down they flatten toward a U.
        const l = Math.max(-1.4, Math.min(1.4, (Math.abs(u) - 0.5) / 0.22));
        dv += depth * S.eyeArch * (up - 0.5 * down) * l * l;
      }
      if (eye && S.eyeLidDown) {
        // Looking down the upper lid comes down over the eyeball while the lower lid stays,
        // so the eye reads half closed instead of a squashed copy of the front view.
        const iris = followsGaze(role);
        dv += iris ? depth * 0.07 * S.eyeLidDown * down : -(v - 0.16) * S.eyeLidDown * down;
      }
      if (lips && S.mouthDown) {
        // Looking down the mouth closes on the nose while the chin keeps its volume.
        dv -= S.mouthDown * down;
      }
      if (lips && S.mouthBow) {
        // Looking up the mouth bows into an n with the other cross lines, down into a U.
        const t = Math.min(1, (u * u) / 0.04);
        dv += S.mouthBow * (up - down) * t;
      }
    } else if (role === Role.FACE_BASE || role === Role.FACE_EXTRA || role === Role.EAR) {
      const cheekBand = this.smooth((v / depth + 0.26) / 0.7);
      const contour = this.smooth((v / depth - 0.55) / 0.45);
      const faceWeight =
        (1 - cap) *
        (1 - this.smooth((side - 1.06) / 0.34)) *
        (1 - this.smooth((v / depth - 0.96) / 0.42));
      // Looking up, the chin stays nearly put while the features rise, so the
      // mouth-to-chin span opens.
      const jawY =
        depth * (down * (0.17 - 0.115 * lower) - up * (0.2 - 0.235 * lower)) * (1 - 0.8 * rim) +
        (this.sinY > 0 ? cross * (1 - lower) : cross * (1 - 0.6 * lower)) -
        0.09 * chinLift;
      dv += faceWeight * (jawY - dv);
      // Looking up shows the underside of the jaw: from the cheeks down, the face rounds
      // out from a V into a U. Kept narrow there, it reads as a face looking down.
      const eyeBand =
        this.smooth((v / depth + 0.45) / 0.45) * (1 - this.smooth((v / depth - 0.3) / 0.4));
      const underJaw = this.smooth((v / depth - 0.2) / 0.45);
      du +=
        faceWeight *
        (u *
          (0.085 * up * eyeBand +
            0.145 * up * underJaw +
            0.06 * up * contour -
            0.035 * down * cheekBand) +
          turn * (0.14 * contour - 0.038 * rim));
      // Far side of a turned face: the cheek under the eye tucks in toward the
      // cheekbone while the temple above it stays out, so the contour breaks.
      const far = this.smooth((u * Math.sign(turn) - 0.45) / 0.5);
      const under =
        this.smooth((v / depth - 0.05) / 0.3) * (1 - this.smooth((v / depth - 0.62) / 0.3));
      du -=
        faceWeight *
        turn *
        far *
        (0.075 * under - 0.03 * (1 - this.smooth((v / depth + 0.1) / 0.3)));
    }
    if (role === Role.EAR) {
      // The ears sit behind the axis the head nods about: looking down they rise a little
      // while the face drops, looking up they sink (rigging spec §5.2).
      dv = depth * EAR_PITCH * (up - down) + cross * 0.74;
    }
    if (role === Role.FACE_BASE || role === Role.FACE_EXTRA) {
      // The top of the forehead lies under the fringe: it goes where the fringe goes,
      // so it never shows past the crown.
      const under = this.smooth((-0.95 - v) / 0.65);
      if (under > 0) {
        hairKeyformOffset(HAIR_KEYFORMS.bangs, u, v, this.yaw, this.pitch, this.hair);
        du += (this.hair.du - this.neckU - du) * under;
        dv += (this.hair.dv - this.neckV - dv) * under;
      }
    }
    if (this.shape.lowerDown && v > 0.1 && role !== Role.EAR) {
      // Looking down the lower face foreshortens: the nose closes on the mouth, the chin shrinks.
      dv -= this.shape.lowerDown * Math.max(0, -this.pitch) * (v - 0.1);
    }
    dv += this.foreheadDrop(v);
    if (this.shape.pitchExtra) dv += this.pitchTurn(v, role === Role.EAR ? -0.1 : z);
    this.du = du;
    this.dv = dv;
  }

  /**
   * Extra nod about an axis behind the face at ear height (faceTurn.shape.pitchExtra):
   * points far in front of the axis (the face) travel much further than the crown.
   */
  private pitchTurn(v: number, z: number): number {
    const e =
      (this.pitch < 0
        ? this.shape.pitchExtraDown || this.shape.pitchExtra
        : this.shape.pitchExtra) * this.pitch;
    return (v - 0.3) * (Math.cos(e) - 1) - (z + 0.3) * Math.sin(e);
  }

  /** Looking up, the forehead and crown sink toward the eye line (shape.foreheadUp). */
  private foreheadDrop(v: number): number {
    const k = this.shape.foreheadUp;
    return k ? k * Math.max(0, this.pitch) * Math.max(0, -v - 0.4) : 0;
  }
}

// Source-space centroids measured from the alpha overlap of face_base and body_inner.

const DEFAULT_RENDER_CONFIG: CharacterRenderConfig = {
  bangsShadow: { alpha: 0.2, offsetY: 11 },
};

interface UnifiedRigAnchors {
  headBase0X: number;
  headBase0Y: number;
  neckBase0X: number;
  neckBase0Y: number;
  tailSpines: TailSpineSet;
  hasSkirtBounds: boolean;
  skirtX: number;
  skirtY: number;
  skirtW: number;
  skirtH: number;
  hairRoots: HairRootBand | null;
  hasBackHairBounds: boolean;
  backHairTopY: number;
  backHairH: number;
  hasBangsBounds: boolean;
  bangsTopY: number;
  bangsH: number;
  /** Centre and half width of the main fringe at rest, canvas px. */
  bangsCx: number;
  bangsHalfW: number;
  hasSideHairL: boolean;
  sideHairLRootX: number;
  sideHairLRootY: number;
  sideHairLTopY: number;
  sideHairLH: number;
  hasSideHairR: boolean;
  sideHairRRootX: number;
  sideHairRRootY: number;
  sideHairRTopY: number;
  sideHairRH: number;
  hasArmL: boolean;
  armLRootX: number;
  armLRootY: number;
  armLTopY: number;
  armLH: number;
  hasArmR: boolean;
  armRRootX: number;
  armRRootY: number;
  armRTopY: number;
  armRH: number;
  hasHeadFinL: boolean;
  headFinLRootX: number;
  headFinLRootY: number;
  hasHeadFinR: boolean;
  headFinRRootX: number;
  headFinRRootY: number;
  hasHeaddressBase: boolean;
  headdressRootX: number;
  headdressRootY: number;
  eyeGazeScaleX: number;
  eyeGazeScaleY: number;
  eyeBlinkScale: number;
}

const BustMode = {
  NONE: 0,
  /** Soft cloth/skin: every vertex samples the shared bust field (zero-seam across layers). */
  SOFT: 1,
  /** Rigid trinket resting on the chest: translates as one piece by the field at its anchor. */
  RIGID: 2,
} as const;
type BustMode = (typeof BustMode)[keyof typeof BustMode];

interface LoadedHead9AxisDeformer {
  id: string;
  /** Lattice divisions, or 0 for a 4x4 cubic Bezier grid. */
  cols: number;
  rows: number;
  zeros: Float32Array;
  bounds: PartRect;
  invW: number;
  invH: number;
  gridSet: Head9AxisGridSet;
  /** Parameter-driven keyform grid, compiled once at load. */
  keyforms: CompiledKeyforms;
  /** Blend layers on this deformer (rig.json blends), added after the main keyforms. */
  blends: CompiledKeyforms[];
  blendDx: Float32Array;
  blendDy: Float32Array;
  blendRot: Float32Array;
  liveDx: Float32Array;
  liveDy: Float32Array;
  active: boolean;
  /** Nested per-frame shape; parents always precede children. */
  state: Head9AxisDeformerState;
  rotation: boolean;
  /** Live [angle, scale] of a rotation deformer. */
  rot: Float32Array;
  /** 4x4 Bezier warps: deltas sampled at the 4x4 grid points, nested as a 3x3 lattice. */
  sampleDx: Float32Array | null;
  sampleDy: Float32Array | null;
}

interface LoadedPart {
  meta: Live2DPartMeta;
  /** Opacity blend layers (rig.json blends): param, keys, opacity difference per key. */
  blendOpacity: { param: string; keys: readonly number[]; values: readonly number[] }[] | null;
  /** Blend shapes on this part's vertices as authored (brushes / raw offsets), per blend. */
  vertexBlendSpecs:
    | { param: string; keys: readonly number[]; shapes: readonly VertexShape[] }[]
    | null;
  /** The same, sampled on the rest positions: one interleaved x/y offset array per key. */
  vertexBlends: { param: string; keys: readonly number[]; forms: Float32Array[] }[] | null;
  /** Per-frame sum of the vertex blends (scratch). */
  vertexOffset: Float32Array | null;
  /** A tongue drawn among the mouth cavity's layers (rigs without roles: "mouth_cavity_tongue"). */
  cavityTongue: boolean;
  /** Deformer tree chain (leaf first, then ancestors) as indices into the deformer list. */
  head9AxisDeformerChain: number[];
  role: RigRole;
  bustMode: BustMode;
  bustAnchorX: number;
  bustAnchorY: number;
  sideSign: number; // +1 = L, -1 = R, 0 = neutral
  isBowHead: boolean;
  isNeckSubPart: boolean;
  isIrisGlow: boolean;
  isTailGlow: boolean;
  isSkirtPanel: boolean;
  isSkirtRibbon: boolean;
  isBackLayer: boolean;
  hashPhase: number; // [-1, 1] deterministic phase offset for multi-strand hair/panels
  rootX: number; // Resolved canvas-pixel pivot X
  rootY: number; // Resolved canvas-pixel pivot Y
  texture: WebGLTexture;
  vertexBuffer: WebGLBuffer;
  uvBuffer: WebGLBuffer;
  indexBuffer: WebGLBuffer;
  wireIndexBuffer: WebGLBuffer;
  vao: WebGLVertexArrayObject;
  wireVao: WebGLVertexArrayObject;
  indexCount: number;
  /** Triangle vertex indices as drawn (grid cells or the custom mesh). */
  triangles: Uint16Array;
  wireIndexCount: number;
  basePositions: Float32Array;
  deformedPositions: Float32Array;
  uvs: Float32Array;
  /** Grid layout for point sampling (grip bindings). */
  grid: GripGridMesh;
  /** Alpha of the face base, used to trace its outline for head turns. */
  alpha: AlphaMap | null;
  /**
   * Per vertex: rest distance to the mouth outline (canvas px, + inside) and the outline's
   * inward normal there, [d, nx, ny]; set when render.mouthLine keeps the line's width.
   */
  lineDist: Float32Array | null;
  /** render.backHairGlobe: per vertex, how much of the head turn the back hair takes (0 on its outline). */
  globeW: Float32Array | null;
  /** parts[].strand: the strand and where along it each vertex sits. */
  strand: Strand | null;
  strandAt: Float32Array | null;
  // Live per-frame shader outputs stored in-place (zero object/Map allocation)
  liveOpacity: number;
  liveLedGlow: number;
  liveCheekBlush: number;
  liveSparkleBoost: number;
  needsDeform: boolean;
  /** Part of a glue: deformed together with its partner so the seam is computed from fresh positions. */
  glued: boolean;
  bufferDirty: boolean;
  lastMetaOpacity: number;
}

interface LiveGlue {
  spec: RigGlue;
  a: LoadedPart;
  b: LoadedPart;
  /** [iA, iB, ...] vertex pairs found at rest. */
  pairs: number[];
}

function buildGlue(spec: RigGlue, partMap: ReadonlyMap<string, LoadedPart>): LiveGlue | null {
  const a = partMap.get(spec.a),
    b = partMap.get(spec.b);
  if (!a || !b) return null;
  const pairs = gluePairs(a.basePositions, b.basePositions, spec.near, spec.within);
  if (!pairs.length)
    console.warn(
      `Glue "${spec.id}": no vertices of "${spec.a}" and "${spec.b}" lie within ${spec.near} px of each other; it does nothing.`
    );
  a.glued = b.glued = true;
  return { spec, a, b, pairs };
}

interface CachedRigEntry {
  glues: LiveGlue[];
  armSwing: ArmSwingConfig;
  /** Outward swing limit per arm (radians; Infinity = no limit): [left, right]. */
  armOutLimit: [number, number];
  key: string;
  manifest: RigManifest;
  renderConfig: CharacterRenderConfig;
  parts: LoadedPart[];
  partMap: Map<string, LoadedPart>;
  layers: LayerSets;
  lashThroughParts: LoadedPart[];
  browParts: LoadedPart[];
  head9AxisDeformers: LoadedHead9AxisDeformer[];
  hasIndependentPupilsL: boolean;
  hasIndependentPupilsR: boolean;
  anchors: UnifiedRigAnchors;
}

/** The part lists the draw loop walks besides the full one, built once per character. */
interface LayerSets {
  /** The fringe (bangs), in draw order. */
  fringe: LoadedPart[];
  /** The open mouth: cavity and lips, without the tongue. */
  cavity: LoadedPart[];
  /** Dedicated rounded/pout mouth layers (U/O vowels), if the rig provides any. */
  pout: LoadedPart[];
  /** Primary face base part, used so FACE_EXTRA overlays track jawDrop & cheek puff. */
  faceBase: LoadedPart | null;
  /** The tongue inside the mouth. */
  tongue: LoadedPart[];
  /** The tongue-out layer, in a rig that has one. */
  tongueOut: LoadedPart[];
  /** What casts render.backHairShadow on the back hair: the face, side locks and bangs. */
  backHairCasters: LoadedPart[];
  /** What the head's shadow falls on: the back hair's strands and the globe's base; and its last layer. */
  backHairUnder: LoadedPart[];
  backHairLast: LoadedPart | null;
  /** Strands that bend along their own line, parents first. */
  strands: Strand[];
}
/** Soft back-hair shadow: (dx, dy) in units of `soft` and each tap's share of the alpha (sum 1). */
const BACK_SHADOW_TAPS = [
  0, 0, 0.2, -0.5, 0, 0.12, 0.5, 0, 0.12, 0, -0.5, 0.12, 0, 0.5, 0.12, -1, -1, 0.08, 1, -1, 0.08,
  -1, 1, 0.08, 1, 1, 0.08,
];
const BACK_SHADOW_CENTER = [0, 0, 1];
/** The fringe's shadow on the skin: a soft cool violet. */
const FRINGE_SHADOW_COLOR = [0.24, 0.19, 0.42] as const;
/** The head's shadow on silver-grey back hair: a cool, nearly neutral grey. */
const BACK_HAIR_SHADOW_COLOR = [0.3, 0.3, 0.36] as const;
const NO_LAYERS: LayerSets = {
  fringe: [],
  cavity: [],
  pout: [],
  faceBase: null,
  tongue: [],
  tongueOut: [],
  backHairCasters: [],
  backHairUnder: [],
  backHairLast: null,
  strands: [],
};

/** Opacity as the rig and the layer switches give it; a hidden part counts as 0. */
const ownAlpha = (part: LoadedPart): number => (part.meta.visible ? part.meta.opacity : 0);
/** Opacity as drawn this frame, after the parameters had their say; a hidden part counts as 0. */
const liveAlpha = (part: LoadedPart): number => (part.meta.visible ? part.liveOpacity : 0);
/** The fringe layer that, while shown, casts the forehead shadow by itself. */
const isMainFringe = (part: LoadedPart): boolean => part.meta.id === 'hair_bangs';
/**
 * With render.frontHairUnified, a fringe split into pieces (hair_bangs_L, ...) is still the main
 * fringe, piece by piece. Other rigs use such names for separate layers, so it is opt-in.
 */
const isMainFringePiece = (part: LoadedPart): boolean =>
  isMainFringe(part) || part.meta.id.startsWith('hair_bangs_');

/** What drawPartMesh draws: 0 the part, 1 its wireframe, 2 a stencil of it, 3 its shadow, 4 a clip mask, 5 a stand-in tongue. */
type DrawMode = 0 | 1 | 2 | 3 | 4 | 5;

const MAX_RIG_CACHE = 2;

function smoothstep01(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0 || 1e-6)));
  return t * t * (3 - 2 * t);
}

const VERT_SRC = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_pos;
layout(location = 1) in vec2 a_uv;

uniform vec2 u_canvasSize;
uniform vec2 u_viewportSize;
uniform float u_zoom;
uniform vec2 u_pan;
uniform vec2 u_offsetPx;

out vec2 v_uv;
out vec2 v_pos;

void main() {
  v_uv = a_uv;
  v_pos = a_pos;
  float modelAspect = u_canvasSize.x / u_canvasSize.y;
  float viewAspect = u_viewportSize.x / u_viewportSize.y;

  float scaleX = 1.0;
  float scaleY = 1.0;
  if (viewAspect > modelAspect) {
    scaleX = modelAspect / viewAspect;
  } else {
    scaleY = viewAspect / modelAspect;
  }

  vec2 norm = ((a_pos + u_offsetPx) / u_canvasSize) * 2.0 - 1.0;
  norm.y = -norm.y;

  vec2 fitted = vec2(norm.x * scaleX, norm.y * scaleY) * u_zoom + u_pan;
  gl_Position = vec4(fitted, 0.0, 1.0);
}
`;

// Textures are uploaded with UNPACK_PREMULTIPLY_ALPHA_WEBGL = true so bilinear/mipmap
// sampling across transparent (0,0,0,0) borders produces zero dark-fringe halos.
const FRAG_SRC = `#version 300 es
precision highp float;
in vec2 v_uv;
in vec2 v_pos;

uniform sampler2D u_tex;
uniform float u_opacity;
uniform float u_alphaCutoff;
uniform float u_ledGlow;
uniform float u_cheekBlush;
uniform float u_sparkleBoost;
uniform vec2 u_headAngles;
uniform vec3 u_faceAxis;
uniform vec2 u_faceOrigin;
uniform vec3 u_nose;     // projected nose tip (rig px), interocular span (rig px)
uniform vec2 u_noseAxis; // cos/sin of the eye line after head roll
uniform vec2 u_faceEdge[24]; // front face outline (left, right) per row, span units
uniform vec3 u_faceRows;     // top, bottom row, 1 when the outline is known
uniform vec2 u_vClip; // x: texture-v cut (texels with smaller v are not drawn; < -0.5 disables), y: soft half-width in v
uniform int u_mode; // what to draw; see DrawMode
uniform vec3 u_shadowCol; // cast-shadow colour for mode 3
uniform sampler2D u_clipMask; // screen-sized coverage of the clipping part
uniform int u_useClip;

out vec4 outColor;

void main() {
  if (u_mode == 1) {
    outColor = vec4(0.32, 0.78, 1.0, 0.44);
    return;
  }
  if (u_mode == 5) {
    // Stand-in tongue for a rig with no tongue-out layer: a capsule in the inner tongue's own
    // colour, straight-sided above and round at the tip, fading in below the lip.
    vec2 q = vec2((v_uv.x - 0.5) * 2.0, v_uv.y);
    float halfWidth = mix(0.72, 0.60, smoothstep(0.18, 0.64, q.y));
    float d = length(vec2(q.x / halfWidth, max(q.y - 0.54, 0.0) / 0.40));
    float soft = max(fwidth(d), 0.03);
    float cover = (1.0 - smoothstep(1.0 - soft, 1.0 + soft, d)) * smoothstep(0.18, 0.42, q.y) * u_opacity;
    if (cover <= 0.002) discard;

    // The colour: the tongue art averaged down its middle (level 0, safe after the discard).
    vec4 sum = vec4(0.0);
    for (int k = 0; k < 4; k++) {
      vec4 t = textureLod(u_tex, vec2(0.5, 0.40 + 0.107 * float(k)), 0.0);
      if (t.a > 0.2) sum += vec4(clamp(t.rgb / t.a, 0.0, 1.0) * t.a, t.a);
    }
    vec3 flesh = sum.a > 0.01 ? sum.rgb / sum.a : vec3(0.95, 0.58, 0.58);

    // Darker under the lip and along the middle line, and toward the edge.
    float underLip = 0.20 * (1.0 - smoothstep(0.20, 0.50, q.y));
    float midLine = 0.10 * (1.0 - smoothstep(0.0, 0.14, abs(q.x))) * smoothstep(0.26, 0.42, q.y) * (1.0 - smoothstep(0.64, 0.80, q.y));
    float edge = 0.72 * smoothstep(0.76, 0.96, d) * smoothstep(0.28, 0.44, q.y);
    vec3 col = mix(flesh * (1.0 - underLip - midLine), flesh * vec3(0.54, 0.36, 0.40), edge);
    outColor = vec4(col * cover, cover);
    return;
  }

  vec4 c = texture(u_tex, v_uv);
  if (u_vClip.x > -0.5) {
    // Sliding mouth_tongue_out: hide what is still inside the mouth (premultiplied, so scale all).
    c *= smoothstep(u_vClip.x - u_vClip.y, u_vClip.x + u_vClip.y, v_uv.y);
  }
  if (u_mode == 2) {
    if (c.a < u_alphaCutoff) discard;
    outColor = vec4(1.0);
    return;
  }
  if (u_mode == 4) {
    // Clip mask for the screen-sized clip texture: the same alpha threshold as the stencil
    // mask, spread over one screen pixel so the clipped part ends on an anti-aliased edge.
    float m = clamp((c.a - u_alphaCutoff) / max(fwidth(c.a), 1e-4) + 0.5, 0.0, 1.0);
    outColor = vec4(m);
    return;
  }

  if (c.a <= 0.002) discard;

  // Dynamic anime bangs cast shadow (soft cool-violet skin tint)
  if (u_mode == 3) {
    float sa = c.a * u_opacity;
    outColor = vec4(u_shadowCol * sa, sa);
    return;
  }

  if (u_ledGlow > 0.001 || u_sparkleBoost > 0.001 || u_cheekBlush > 0.001) {
    vec3 rgb = clamp(c.rgb / c.a, 0.0, 1.0);

    // Cybernetic cat-ear cyan/neon-lime LED emissive glow
    if (u_ledGlow > 0.001) {
      float cyanMask = smoothstep(0.34, 0.85, rgb.b) * smoothstep(0.24, 0.75, rgb.g);
      float limeMask = smoothstep(0.42, 0.85, rgb.g) * (1.0 - smoothstep(0.35, 0.75, rgb.r * 0.5));
      rgb += vec3(0.08, 0.30, 0.45) * cyanMask * u_ledGlow * 0.7;
      rgb += vec3(0.20, 0.46, 0.09) * limeMask * u_ledGlow * 0.7;
      rgb = min(rgb, vec3(1.0));
    }

    // Glossy Eye Jelly, Iris Glow & LangCore Starry specular boost
    if (u_sparkleBoost > 0.001) {
      rgb = min(vec3(1.0), rgb * (1.0 + u_sparkleBoost * 0.32));
    }

    // Dynamic rosy cheek blush on earless face_base
    if (u_cheekBlush > 0.001) {
      vec2 leftCheek = vec2(0.23, 0.69);
      vec2 rightCheek = vec2(0.77, 0.69);
      float dL = length((v_uv - leftCheek) * vec2(1.0, 1.55));
      float dR = length((v_uv - rightCheek) * vec2(1.0, 1.55));
      float blush = (smoothstep(0.24, 0.02, dL) + smoothstep(0.24, 0.02, dR)) * u_cheekBlush * 0.38;
      rgb = mix(rgb, vec3(1.0, 0.44, 0.54), clamp(blush, 0.0, 0.48));
    }

    c.rgb = rgb * c.a;
  }

  if (u_headAngles.x != 0.0 || u_headAngles.y != 0.0) {
    // Face-local coordinates follow the painted eye line rather than screen space.
    vec2 r = v_uv * u_faceAxis.xy + u_faceOrigin;
    float ct = cos(u_faceAxis.z), st = sin(u_faceAxis.z);
    vec2 f = vec2(ct*r.x+st*r.y, -st*r.x+ct*r.y);
    float up = max(0.0,u_headAngles.y);
    float down = max(0.0,-u_headAngles.y);
    float side = smoothstep(0.33,1.04,abs(f.x));
    float shade = down*(0.038*smoothstep(0.10,0.74,f.y)+0.045*side);
    c.rgb *= vec3(1.0)-vec3(0.62,1.0,0.88)*shade;
    if (u_faceRows.z > 0.0 && u_headAngles.x != 0.0) {
      // Near side of a turned head: a pale side plane.
      float h = clamp((f.y-u_faceRows.x)/(u_faceRows.y-u_faceRows.x), 0.0, 1.0);
      float t = h*23.0;
      int i0 = int(floor(t));
      int i1 = min(i0+1, 23);
      vec2 e = mix(u_faceEdge[i0], u_faceEdge[i1], t-float(i0));
      float s = (f.x-e.x)/max(1e-3, e.y-e.x);
      float sn = u_headAngles.x > 0.0 ? s : 1.0-s;
      float k = smoothstep(0.05, 0.85, abs(u_headAngles.x));
      float plane = (1.0-smoothstep(0.10, 0.36, sn))*smoothstep(0.08, 0.30, h)*k;
      // The painted blush already warms the lower cheek; keep the plane itself pale.
      plane *= 1.0-0.6*smoothstep(0.55, 0.75, h);
      c.rgb *= vec3(1.0) - vec3(0.0, 0.028, 0.03)*plane;
    } else if (u_faceRows.z <= 0.0) {
      c.rgb *= vec3(1.0)-vec3(0.62,1.0,0.88)*smoothstep(0.18,0.92,-f.x*u_headAngles.x)*0.105;
    }
    if (u_nose.z > 0.0 && abs(u_headAngles.x) > 0.02) {
      // Nose in profile: a fold that points toward the turn, with the bridge
      // fading upward and the side plane shaded behind it.
      vec2 d = v_pos - u_nose.xy;
      vec2 q = vec2(u_noseAxis.x*d.x + u_noseAxis.y*d.y,
                   -u_noseAxis.y*d.x + u_noseAxis.x*d.y) / u_nose.z;
      float yaw = u_headAngles.x;
      float k = smoothstep(0.08, 0.75, abs(yaw));
      q.x *= sign(yaw);
      vec2 B = vec2(-0.05*k, -0.16);
      vec2 C = vec2(-0.035*k, 0.062);
      // Drawn like the painting around it: about one art pixel wide with a soft edge of its
      // own (an art pixel is ~0.01 span), not a crisp one-screen-pixel vector line.
      float aa = max(fwidth(q.x), fwidth(q.y));
      float soft = max(0.007, aa);
      float tU = clamp(dot(q,B)/dot(B,B), 0.0, 1.0);
      float tL = clamp(dot(q,C)/dot(C,C), 0.0, 1.0);
      float lineU = (1.0-smoothstep(0.002, 0.004+1.6*soft, length(q-B*tU)))
        * (1.0-tU)*(1.0-tU) * 0.22;
      float wL = 0.0045*(1.2-0.6*tL);
      float lineL = (1.0-smoothstep(wL-0.002, wL+soft, length(q-C*tL))) * (1.0-0.5*tL);
      float line = max(lineU, lineL) * k;
      float edge = q.y < 0.0 ? B.x*(q.y/B.y) : C.x*(q.y/C.y);
      float behind = edge - q.x;
      float plane = smoothstep(0.0, 0.015, behind) * (1.0-smoothstep(0.02, 0.10, behind))
        * smoothstep(-0.18, -0.06, q.y) * (1.0-smoothstep(0.04, 0.09, q.y)) * k;
      c.rgb *= vec3(1.0) - vec3(0.30, 0.70, 0.62)*plane*0.14;
      // The warm brown of the painted mouth line, not a saturated red.
      c.rgb = mix(c.rgb, c.rgb*vec3(0.80, 0.62, 0.58), line*0.75);
    }
  }
  outColor = vec4(c.rgb * u_opacity, c.a * u_opacity);
  if (u_useClip == 1) outColor *= texelFetch(u_clipMask, ivec2(gl_FragCoord.xy), 0).a;
  else if (u_useClip == 2) outColor *= 1.0 - texelFetch(u_clipMask, ivec2(gl_FragCoord.xy), 0).a;
}
`;

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type);
  if (!sh) throw new Error('Failed to create shader');
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error(`Shader compile error: ${log}`);
  }
  return sh;
}

function createProgram(gl: WebGL2RenderingContext): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
  const prog = gl.createProgram();
  if (!prog) throw new Error('Failed to create program');
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error(`Program link error: ${gl.getProgramInfoLog(prog)}`);
  }
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  return prog;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (typeof img.decode === 'function') {
        img.decode().then(
          () => resolve(img),
          () => resolve(img)
        );
      } else {
        resolve(img);
      }
    };
    img.onerror = (e) => reject(new Error(`Failed to load ${url}: ${String(e)}`));
    img.src = url;
  });
}

function hashIdToPhase(id: string): number {
  // Strip _upper / _lower suffix so paired hair strand segments share one seamless column phase
  const key = id.replace(/_(upper|lower)$/, '');
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000) / 500 - 1; // [-1, 1)
}

/** Which torso layers ride the bust field, and how. Arms, skirts and legs never do. */
function classifyBustMode(
  role: RigRole,
  meta: Live2DPartMeta,
  bust: RigBustConfig | null
): BustMode {
  if (!bust || bust.amount <= 0) return BustMode.NONE;
  const b = meta.bounds;
  const x0 = Math.min(bust.left[0], bust.right[0]) - bust.radius[0];
  const x1 = Math.max(bust.left[0], bust.right[0]) + bust.radius[0];
  const y0 = Math.min(bust.left[1], bust.right[1]) - bust.radius[1];
  const y1 = Math.max(bust.left[1], bust.right[1]) + bust.radius[1];
  if (b.x > x1 || b.x + b.w < x0 || b.y > y1 || b.y + b.h < y0) return BustMode.NONE;
  switch (role) {
    case Role.BODY_INNER:
    case Role.BODY_GENERIC:
    case Role.JACKET_TORSO:
    case Role.STRAP:
      return BustMode.SOFT;
    case Role.CHEST_ACCESSORY: {
      const id = meta.id;
      return id.startsWith('bodice_') || id.startsWith('shoulder_lace_')
        ? BustMode.SOFT
        : BustMode.RIGID;
    }
    case Role.FALLBACK_BODY:
      return meta.group === 'body' ? BustMode.SOFT : BustMode.RIGID;
    default:
      return BustMode.NONE;
  }
}

/**
 * Normalized mesh breakpoints along one axis: the authored uniform grid, with every coarse cell
 * that overlaps [bandLo, bandHi] split down to ~fineStep. Keeps the original breakpoints, so
 * vertices outside the chest band are exactly where they were.
 */
function buildAxisBreaks(
  start: number,
  len: number,
  baseCount: number,
  bandLo: number,
  bandHi: number,
  fineStep: number
): number[] {
  const out: number[] = [0];
  const coarse = len / baseCount;
  for (let i = 0; i < baseCount; i++) {
    const a = start + i * coarse;
    const bEnd = a + coarse;
    const overlaps = fineStep > 0 && bEnd > bandLo && a < bandHi;
    const subdiv = overlaps ? Math.max(1, Math.ceil(coarse / fineStep)) : 1;
    for (let k = 1; k <= subdiv; k++) {
      out.push((i + k / subdiv) / baseCount);
    }
  }
  out[out.length - 1] = 1;
  return out;
}

/** Splits the cells of `breaks` (0-1 along an axis) that overlap [bandLo, bandHi] to `fineStep`. */
function refineAxisBreaks(
  breaks: number[],
  start: number,
  len: number,
  bandLo: number,
  bandHi: number,
  fineStep: number
): number[] {
  const out: number[] = [breaks[0]];
  for (let i = 1; i < breaks.length; i++) {
    const a = breaks[i - 1],
      b = breaks[i];
    const pa = start + a * len,
      pb = start + b * len;
    const subdiv = pb > bandLo && pa < bandHi ? Math.max(1, Math.ceil((pb - pa) / fineStep)) : 1;
    for (let k = 1; k <= subdiv; k++) out.push(a + ((b - a) * k) / subdiv);
  }
  return out;
}

function computeUnifiedAnchors(
  manifest: RigManifest,
  parts: LoadedPart[],
  partMap: Map<string, LoadedPart>,
  /** render.frontHairUnified: front hair pieces count as one layer. */
  unified: boolean
): UnifiedRigAnchors {
  const W = manifest.canvasWidth;
  const H = manifest.canvasHeight;

  const headBase0X = manifest.headPivot[0];
  const headBase0Y = manifest.headPivot[1];
  const neckBase0X = manifest.neckPivot[0];
  const neckBase0Y = manifest.neckPivot[1];

  const tailSpines = computeTailSpineSet(parts, partMap, W, H);
  const skirt = computeUnifiedSkirtBounds(parts, partMap);
  const backHairCore = partMap.get('hair_back_core') ?? partMap.get('back_hair');
  const sideHairL = partMap.get('hair_side_L');
  const sideHairR = partMap.get('hair_side_R');
  // A layer split into pieces (hair_bangs_L, hair_side_L_lower, ...) keeps the whole layer's
  // extent, so heights and widths measured along it do not change with the split. Only with
  // frontHairUnified: elsewhere such names are layers of their own.
  const extentOf = (id: string): { x: number; y: number; w: number; h: number } | null => {
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    for (const [pid, p] of partMap) {
      if (pid !== id && !(unified && pid.startsWith(id + '_'))) continue;
      const b = p.meta.bounds;
      x0 = Math.min(x0, b.x);
      y0 = Math.min(y0, b.y);
      x1 = Math.max(x1, b.x + b.w);
      y1 = Math.max(y1, b.y + b.h);
    }
    return x0 < x1 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
  };
  const bangsExt = extentOf('hair_bangs');
  const sideLExt = extentOf('hair_side_L');
  const sideRExt = extentOf('hair_side_R');
  const armL = resolveArmAnchor(parts, partMap, 'L');
  const armR = resolveArmAnchor(parts, partMap, 'R');
  const finL = resolveHeadFinAnchor(parts, partMap, 'L');
  const finR = resolveHeadFinAnchor(parts, partMap, 'R');
  const headdressBase = partMap.get('maid_headdress_base') ?? partMap.get('maid_headdress');
  const scleraL = partMap.get('eye_L_sclera');
  const scleraR = partMap.get('eye_R_sclera');
  let eyeGazeScaleX = 1.0;
  let eyeGazeScaleY = 1.0;
  let eyeBlinkScale = 1.0;
  if (scleraL || scleraR) {
    const avgW =
      scleraL && scleraR
        ? (scleraL.meta.bounds.w + scleraR.meta.bounds.w) * 0.5
        : (scleraL ?? scleraR)!.meta.bounds.w;
    const avgH =
      scleraL && scleraR
        ? (scleraL.meta.bounds.h + scleraR.meta.bounds.h) * 0.5
        : (scleraL ?? scleraR)!.meta.bounds.h;
    eyeGazeScaleX = Math.max(0.48, Math.min(1.0, avgW / 64));
    eyeGazeScaleY = Math.max(0.45, Math.min(1.0, avgH / 48));
    eyeBlinkScale = Math.max(0.55, Math.min(1.0, avgH / 48));
  }

  return {
    headBase0X,
    headBase0Y,
    neckBase0X,
    neckBase0Y,
    tailSpines,
    hasSkirtBounds: skirt.hasSkirtBounds,
    skirtX: skirt.skirtX,
    skirtY: skirt.skirtY,
    skirtW: skirt.skirtW,
    skirtH: skirt.skirtH,
    hairRoots: hairRootBand(
      bangsExt ?? undefined,
      backHairCore?.meta.bounds,
      (manifest.eyeLCenter[1] + manifest.eyeRCenter[1]) * 0.5
    ),
    hasBackHairBounds: Boolean(backHairCore),
    backHairTopY: backHairCore ? backHairCore.meta.bounds.y : 0,
    backHairH: backHairCore ? Math.max(1, backHairCore.meta.bounds.h) : 1,
    hasBangsBounds: Boolean(bangsExt),
    bangsTopY: bangsExt ? bangsExt.y : 0,
    bangsH: bangsExt ? Math.max(1, bangsExt.h) : 1,
    bangsCx: bangsExt ? bangsExt.x + bangsExt.w / 2 : 0,
    bangsHalfW: bangsExt ? Math.max(1, bangsExt.w / 2) : 1,
    hasSideHairL: Boolean(sideHairL),
    sideHairLRootX: sideHairL ? sideHairL.rootX : 0,
    sideHairLRootY: sideHairL ? sideHairL.rootY : 0,
    sideHairLTopY: sideLExt ? sideLExt.y : 0,
    sideHairLH: sideLExt ? Math.max(1, sideLExt.h) : 1,
    hasSideHairR: Boolean(sideHairR),
    sideHairRRootX: sideHairR ? sideHairR.rootX : 0,
    sideHairRRootY: sideHairR ? sideHairR.rootY : 0,
    sideHairRTopY: sideRExt ? sideRExt.y : 0,
    sideHairRH: sideRExt ? Math.max(1, sideRExt.h) : 1,
    hasArmL: Boolean(armL),
    armLRootX: armL ? armL.rootX : 0,
    armLRootY: armL ? armL.rootY : 0,
    armLTopY: armL ? armL.meta.bounds.y : 0,
    armLH: armL ? Math.max(1, armL.meta.bounds.h) : 1,
    hasArmR: Boolean(armR),
    armRRootX: armR ? armR.rootX : 0,
    armRRootY: armR ? armR.rootY : 0,
    armRTopY: armR ? armR.meta.bounds.y : 0,
    armRH: armR ? Math.max(1, armR.meta.bounds.h) : 1,
    hasHeadFinL: Boolean(finL),
    headFinLRootX: finL ? finL.rootX : 0,
    headFinLRootY: finL ? finL.rootY : 0,
    hasHeadFinR: Boolean(finR),
    headFinRRootX: finR ? finR.rootX : 0,
    headFinRRootY: finR ? finR.rootY : 0,
    hasHeaddressBase: Boolean(headdressBase),
    headdressRootX: headdressBase ? headdressBase.rootX : 0,
    headdressRootY: headdressBase ? headdressBase.rootY : 0,
    eyeGazeScaleX,
    eyeGazeScaleY,
    eyeBlinkScale,
  };
}

/** How far a full closed-mouth pucker presses the mouth corners down, in rig pixels. */
const CLOSED_PUCKER_CORNER_DROP_PX = 5.5;

/** Samples a part's vertex blend shapes on its current rest positions (at load, after a move). */
function sampleVertexBlends(part: LoadedPart): void {
  if (!part.vertexBlendSpecs) return;
  const n = part.basePositions.length;
  part.vertexBlends = part.vertexBlendSpecs.map((spec) => ({
    param: spec.param,
    keys: spec.keys,
    forms: spec.shapes.map((sh) => {
      const f = new Float32Array(n);
      addVertexShapeInto(sh, part.basePositions, f);
      return f;
    }),
  }));
  part.vertexOffset = new Float32Array(n);
}

export interface LoadRigOptions {
  resolveAssetUrl?: (src: string, part: Live2DPartMeta) => string;
  loadImage?: (url: string) => Promise<HTMLImageElement>;
}

export interface Live2DWebGLRendererOptions extends LoadRigOptions {
  onContextRestored?: () => void;
}

export class Live2DWebGLRenderer {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private manifest: RigManifest | null = null;
  private renderConfig: CharacterRenderConfig = DEFAULT_RENDER_CONFIG;
  private hasIndependentPupilsL = false;
  private hasIndependentPupilsR = false;
  private parts: LoadedPart[] = [];
  private partMap = new Map<string, LoadedPart>();
  private layers: LayerSets = NO_LAYERS;
  private readonly fringeFrame = new FringeFrame();
  private readonly tongue = new TongueFrame();
  private readonly fine = new MouthDetail();
  private lashThroughParts: LoadedPart[] = [];
  private browParts: LoadedPart[] = [];
  private head9AxisDeformers: LoadedHead9AxisDeformer[] = [];
  private head9AxisStates: Head9AxisDeformerState[] = [];
  private h9LocalSet = false;
  private h9LocalX = 0;
  private h9LocalY = 0;
  private h9MapOut = new Float32Array(2);
  private head9AxisDirty = false;
  private glues: LiveGlue[] = [];
  private armSwing: ArmSwingConfig = DEFAULT_ARM_SWING;
  private armOutLimit: [number, number] = [Infinity, Infinity];
  private anchors: UnifiedRigAnchors | null = null;
  private rigCache: CachedRigEntry[] = [];
  private disposed = false;
  private contextLost = false;
  private hasVisibleAnimatedProp = false;
  private onContextRestoredCallback: (() => void) | null = null;
  private loadVersion = 0;

  // Preallocated Zero-GC scratch buffers
  private faceWarpDx = new Float32Array(16);
  private faceWarpDy = new Float32Array(16);
  private backHairWarpDx = new Float32Array(16);
  private backHairWarpDy = new Float32Array(16);
  private skirtWarpDx = new Float32Array(16);
  private skirtWarpDy = new Float32Array(16);
  private warpOut = new Float32Array(2);
  /** Scratch point for helpers that hand back a position (float32, like the vertex buffers). */
  private readonly xy = new Float32Array(2);
  private tmpX = 0;
  private tmpY = 0;
  private lastParams = new Float32Array(PARAM_KEYS.length);
  private lastParamsValid = false;
  private lastTurnOn = false;
  private hitPixel = new Uint8Array(4);

  // Hoisted frame-constant kinematics (computed ONCE per frame — zero closures!)
  // Only rigs with a faceTurn block use this shoulder model.
  private neckJoin?: readonly [number, number];
  private readonly skull = new SkullSurface();
  private skullRole = Role.FACE_BASE as RigRole;
  private poseSpan = 0;
  /** Length scale for long hair hanging back down on a head tilt; 0 leaves the hair rigid. */
  private hangSpan = 0;
  private shoulderLift = 0;
  private shoulderSlope = 0;
  /** Whether the rig's head deformers run this frame: the viewer's switch, on a rig that has them. */
  private fTurnOn = false;
  /**
   * The head's turn and nod as the built-in parallax sees them (-1 to 1): scaled down, or to
   * nothing, by a rig whose deformers do the turning.
   */
  private fTurnX = 0;
  private fTurnY = 0;
  private fAx = 0;
  private fAy = 0;
  private fAzRad = 0;
  private fBx = 0;
  private fBy = 0;
  private fBzRad = 0;
  private fBreath = 0;
  private fBodyPivotX = 0;
  private fBodyPivotY = 0;
  private fNeckBase0X = 0;
  private fNeckBase0Y = 0;
  private fNeckCollarY = 0;
  private fNeckSpan = 24;
  private fHeadBase0X = 0;
  private fHeadBase0Y = 0;
  private fUpperSpan = 1;
  private fLiveNeckBaseX = 0;
  private fLiveNeckBaseY = 0;
  private fLiveBodyRollAtNeck = 0;
  /** Share of the body's lean the neck takes back, keeping the head upright. */
  private fNeckUpright = 0;
  /** Height of the head over the chest that a forward or back lean adds, in px. */
  private fNeckPitchY = 0;
  private fNeckRoll = 0;
  private fNeckFollowX = 0;
  /** The collar's top edge comes from the pack: below it the body, not the neck, moves it. */
  private fCollarPinned = false;
  /** Where the chest's breathing swell starts (the rig's own collar line). */
  private fChestTopY = 0;
  private fLiveHeadPivotX = 0;
  private fLiveHeadPivotY = 0;
  private fCosHeadRoll = 1;
  private fSinHeadRoll = 0;
  /** The head's tilt relative to the body (radians): the part long hanging hair takes back. */
  private fHeadOwnRoll = 0;
  private fOpenL = 1;
  private fOpenR = 1;
  private fSmileL = 0;
  private fSmileR = 0;
  /** Where each eye looks, -1 to 1: left x, left y, right x, right y. */
  private readonly look = [0, 0, 0, 0];
  private fStarry = 0;
  private fMouthOpen = 0;
  private fMouthForm = 0;
  private fMouthFunnel = 0;
  private fMouthPucker = 0;
  private fMouthX = 0;
  /** Whether any mouth cavity layer shows this frame. */
  private fCavityShown = false;
  /** ParamNoseSneer, 0 to 1. */
  private fSneer = 0;
  private fCheekPuff = 0;
  private fClosedFactorL = 0;
  private fClosedFactorR = 0;
  /** The part of fClosedFactor that comes from a smile, not a blink (render.lashBend). */
  private fSmileClosedL = 0;
  private fSmileClosedR = 0;
  private fLashBend = false;
  private fMouthLine = false;
  private fPoutBlend = 0;
  private fOpenAlpha = 0;
  private fClosedMouthAlpha = 1;
  private fMouthScaleX = 1;
  private fMouthScaleY = 1;
  private fMouthShiftX = 0;
  private fTailTravelActive = false;
  private fTimeSec = 0;
  private fBustActive = false;
  private fBustDX = 0;
  private fBustDY = 0;
  private fBustSquash = 0;
  private fBustLX = 0;
  private fBustLY = 0;
  private fBustRX = 0;
  private fBustRY = 0;
  private fBustInvRx = 1;
  private fBustInvRy = 1;
  private fBustRx = 1;
  private fBustRy = 1;

  // Uniform locations
  private uCanvasSize: WebGLUniformLocation | null = null;
  private uViewportSize: WebGLUniformLocation | null = null;
  private uZoom: WebGLUniformLocation | null = null;
  private uPan: WebGLUniformLocation | null = null;
  private uOffsetPx: WebGLUniformLocation | null = null;
  private uTex: WebGLUniformLocation | null = null;
  private uOpacity: WebGLUniformLocation | null = null;
  private uAlphaCutoff: WebGLUniformLocation | null = null;
  private uLedGlow: WebGLUniformLocation | null = null;
  private uCheekBlush: WebGLUniformLocation | null = null;
  private uSparkleBoost: WebGLUniformLocation | null = null;
  private uHeadAngles: WebGLUniformLocation | null = null;
  private uFaceAxis: WebGLUniformLocation | null = null;
  private uFaceOrigin: WebGLUniformLocation | null = null;
  private uNose: WebGLUniformLocation | null = null;
  private uNoseAxis: WebGLUniformLocation | null = null;
  private uFaceEdge: WebGLUniformLocation | null = null;
  private uFaceRows: WebGLUniformLocation | null = null;
  private readonly faceEdgeData = new Float32Array(48);
  private noseRest: { manifest: RigManifest; x: number; y: number } | null = null;
  private facePass = false;
  private uMode: WebGLUniformLocation | null = null;
  private uShadowCol: WebGLUniformLocation | null = null;
  private uVClip: WebGLUniformLocation | null = null;
  private cachedVClipX = NaN;
  private cachedVClipY = NaN;
  private vClipScratch = new Float32Array(2);
  private uClipMask: WebGLUniformLocation | null = null;
  private uUseClip: WebGLUniformLocation | null = null;
  // Screen-sized coverage of the part that clips the next draw (see drawClipMask).
  private clipFbo: WebGLFramebuffer | null = null;
  private clipTex: WebGLTexture | null = null;
  private clipW = 0;
  private clipH = 0;

  // WebGL2 state cache
  private readonly bodyShift = new BodyShift();
  private cachedProgram: WebGLProgram | null = null;
  private cachedVao: WebGLVertexArrayObject | null = null;
  private cachedTexUnit = -1;
  private cachedBoundTexture: WebGLTexture | null = null;
  private cachedArrayBuffer: WebGLBuffer | null = null;
  private cachedBlendEnabled: boolean | null = null;
  private cachedBlendSrc = -1;
  private cachedBlendDst = -1;
  private cachedStencilTest: boolean | null = null;
  private cachedColorMask: boolean | null = null;
  private cachedTexUniformBound = false;
  private cachedMode = -1;
  private cachedOpacity = NaN;
  private cachedAlphaCutoff = NaN;
  private cachedLedGlow = NaN;
  private cachedCheekBlush = NaN;
  private cachedSparkleBoost = NaN;
  private cachedOffsetX = NaN;
  private cachedOffsetY = NaN;
  private cachedCanvasW = NaN;
  private cachedCanvasH = NaN;
  private cachedViewportW = NaN;
  private cachedViewportH = NaN;
  private cachedZoom = NaN;
  private cachedPanX = NaN;
  private cachedPanY = NaN;

  /** Forgets the loaded character: its parts, its lists and what the last frame left behind. */
  private dropCharacter(): void {
    this.parts = [];
    this.partMap.clear();
    this.layers = NO_LAYERS;
    this.lashThroughParts = [];
    this.browParts = [];
    this.head9AxisDeformers = [];
    this.head9AxisStates = [];
    this.lastTurnOn = false;
    this.tongue
      .set(0)
      .plan(NO_LAYERS.cavity, NO_LAYERS.tongue, NO_LAYERS.tongueOut, ownAlpha, liveAlpha);
    this.fCavityShown = false;
    this.bodyShift.rest();
    this.lastParamsValid = false;
    this.anchors = null;
  }

  private readonly handleContextLost = (e: Event): void => {
    e.preventDefault();
    this.contextLost = true;
    this.loadVersion++;
    this.rigCache = [];
    this.dropCharacter();
    this.clipFbo = null;
    this.clipTex = null;
    this.clipW = 0;
    this.clipH = 0;
    this.resetGlStateCache();
  };

  private readonly handleContextRestored = (): void => {
    if (this.disposed) return;
    this.contextLost = false;
    this.initProgramAndUniforms();
    this.onContextRestoredCallback?.();
  };

  private readonly defaultResolveAssetUrl?: (src: string, part: Live2DPartMeta) => string;
  private readonly defaultLoadImage?: (url: string) => Promise<HTMLImageElement>;

  constructor(canvas: HTMLCanvasElement, options?: Live2DWebGLRendererOptions) {
    this.canvas = canvas;
    this.onContextRestoredCallback = options?.onContextRestored ?? null;
    this.defaultResolveAssetUrl = options?.resolveAssetUrl;
    this.defaultLoadImage = options?.loadImage;
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
      stencil: true,
      preserveDrawingBuffer: true,
    });
    if (!gl) throw new Error('WebGL2 is not supported in this browser.');
    this.gl = gl;
    this.program = createProgram(gl);
    this.bindUniformLocations();
    this.resetGlStateCache();

    canvas.addEventListener('webglcontextlost', this.handleContextLost);
    canvas.addEventListener('webglcontextrestored', this.handleContextRestored);
  }

  private initProgramAndUniforms(): void {
    this.program = createProgram(this.gl);
    this.bindUniformLocations();
    this.resetGlStateCache();
  }

  private bindUniformLocations(): void {
    const gl = this.gl;
    this.uCanvasSize = gl.getUniformLocation(this.program, 'u_canvasSize');
    this.uViewportSize = gl.getUniformLocation(this.program, 'u_viewportSize');
    this.uZoom = gl.getUniformLocation(this.program, 'u_zoom');
    this.uPan = gl.getUniformLocation(this.program, 'u_pan');
    this.uOffsetPx = gl.getUniformLocation(this.program, 'u_offsetPx');
    this.uTex = gl.getUniformLocation(this.program, 'u_tex');
    this.uOpacity = gl.getUniformLocation(this.program, 'u_opacity');
    this.uAlphaCutoff = gl.getUniformLocation(this.program, 'u_alphaCutoff');
    this.uLedGlow = gl.getUniformLocation(this.program, 'u_ledGlow');
    this.uCheekBlush = gl.getUniformLocation(this.program, 'u_cheekBlush');
    this.uSparkleBoost = gl.getUniformLocation(this.program, 'u_sparkleBoost');
    this.uHeadAngles = gl.getUniformLocation(this.program, 'u_headAngles');
    this.uFaceOrigin = gl.getUniformLocation(this.program, 'u_faceOrigin');
    this.uNose = gl.getUniformLocation(this.program, 'u_nose');
    this.uNoseAxis = gl.getUniformLocation(this.program, 'u_noseAxis');
    this.uFaceEdge = gl.getUniformLocation(this.program, 'u_faceEdge');
    this.uFaceRows = gl.getUniformLocation(this.program, 'u_faceRows');
    this.uFaceAxis = gl.getUniformLocation(this.program, 'u_faceAxis');
    this.uMode = gl.getUniformLocation(this.program, 'u_mode');
    this.uShadowCol = gl.getUniformLocation(this.program, 'u_shadowCol');
    gl.useProgram(this.program);
    gl.uniform3f(this.uShadowCol, ...FRINGE_SHADOW_COLOR);
    this.uVClip = gl.getUniformLocation(this.program, 'u_vClip');
    this.uClipMask = gl.getUniformLocation(this.program, 'u_clipMask');
    this.uUseClip = gl.getUniformLocation(this.program, 'u_useClip');
  }

  private resetGlStateCache(): void {
    this.cachedProgram = null;
    this.cachedVao = null;
    this.cachedTexUnit = -1;
    this.cachedBoundTexture = null;
    this.cachedArrayBuffer = null;
    this.cachedBlendEnabled = null;
    this.cachedBlendSrc = -1;
    this.cachedBlendDst = -1;
    this.cachedStencilTest = null;
    this.cachedColorMask = null;
    this.cachedTexUniformBound = false;
    this.cachedMode = -1;
    this.cachedVClipX = NaN;
    this.cachedVClipY = NaN;
    this.cachedOpacity = NaN;
    this.cachedAlphaCutoff = NaN;
    this.cachedLedGlow = NaN;
    this.cachedCheekBlush = NaN;
    this.cachedSparkleBoost = NaN;
    this.cachedOffsetX = NaN;
    this.cachedOffsetY = NaN;
    this.cachedCanvasW = NaN;
    this.cachedCanvasH = NaN;
    this.cachedViewportW = NaN;
    this.cachedViewportH = NaN;
    this.cachedZoom = NaN;
    this.cachedPanX = NaN;
    this.cachedPanY = NaN;
  }

  private getRigCacheKey(manifest: RigManifest): string {
    return `${manifest.packId}::${manifest.contentHash}`;
  }

  private releaseParts(parts: LoadedPart[]): void {
    const gl = this.gl;
    gl.bindVertexArray(null);
    for (const old of parts) {
      gl.deleteVertexArray(old.vao);
      gl.deleteVertexArray(old.wireVao);
      gl.deleteTexture(old.texture);
      gl.deleteBuffer(old.vertexBuffer);
      gl.deleteBuffer(old.uvBuffer);
      gl.deleteBuffer(old.indexBuffer);
      gl.deleteBuffer(old.wireIndexBuffer);
    }
  }

  private activateRigEntry(entry: CachedRigEntry, incomingManifest: RigManifest): void {
    const incomingMap = new Map<string, Live2DPartMeta>();
    for (const m of incomingManifest.parts) {
      incomingMap.set(m.id, m);
    }
    for (const p of entry.parts) {
      const m = incomingMap.get(p.meta.id);
      if (m) {
        p.meta.visible = m.visible;
        p.meta.opacity = m.opacity;
      }
      p.needsDeform = true;
      p.bufferDirty = true;
    }
    this.manifest = incomingManifest;
    this.renderConfig = entry.renderConfig;
    this.hasIndependentPupilsL = entry.hasIndependentPupilsL;
    this.hasIndependentPupilsR = entry.hasIndependentPupilsR;
    this.parts = entry.parts;
    this.partMap = entry.partMap;
    this.glues = entry.glues;
    this.armSwing = entry.armSwing;
    this.armOutLimit = entry.armOutLimit;
    this.layers = entry.layers;
    this.lashThroughParts = entry.lashThroughParts;
    this.browParts = entry.browParts;
    this.head9AxisDeformers = entry.head9AxisDeformers;
    this.head9AxisStates = entry.head9AxisDeformers.map((d) => d.state);
    this.anchors = entry.anchors;
    if (this.anchors) {
      this.anchors.tailSpines = computeTailSpineSet(
        this.parts,
        this.partMap,
        incomingManifest.canvasWidth,
        incomingManifest.canvasHeight
      );
      const skirt = computeUnifiedSkirtBounds(this.parts, this.partMap);
      this.anchors.hasSkirtBounds = skirt.hasSkirtBounds;
      this.anchors.skirtX = skirt.skirtX;
      this.anchors.skirtY = skirt.skirtY;
      this.anchors.skirtW = skirt.skirtW;
      this.anchors.skirtH = skirt.skirtH;
    }
    this.hasVisibleAnimatedProp = entry.parts.some(
      (p) => p.meta.visible && (p.role === Role.PROP_FLOAT || p.role === Role.PROP_HAND)
    );
    this.lastParamsValid = false;
    this.lastTurnOn = false;
    this.resetGlStateCache();
  }

  /** Editors call this after changing deformer keyforms in place, so the next frame redeforms. */
  public markHead9AxisDirty(): void {
    this.head9AxisDirty = true;
  }

  /** Live deformed vertex positions of a part (canvas px, x/y interleaved), or null. */
  public getPartDeformedPositions(partId: string): Float32Array | null {
    const part = this.partMap.get(partId);
    return part ? (part.deformedPositions as Float32Array) : null;
  }

  /** Rest vertex positions of a part (canvas px, x/y interleaved), or null. */
  public getPartBasePositions(partId: string): Float32Array | null {
    const part = this.partMap.get(partId);
    return part ? (part.basePositions as Float32Array) : null;
  }

  public async loadRig(
    manifest: RigManifest,
    renderConfig: CharacterRenderConfig = DEFAULT_RENDER_CONFIG,
    signal?: AbortSignal,
    loadOptions?: LoadRigOptions
  ): Promise<void> {
    if (this.contextLost || this.disposed || signal?.aborted) return;
    const gl = this.gl;
    const version = ++this.loadVersion;
    const cacheKey = this.getRigCacheKey(manifest);

    // 0ms zero-latency hot-swap when switching back to a recently cached character
    const cachedIdx = this.rigCache.findIndex((c) => c.key === cacheKey);
    if (cachedIdx >= 0) {
      const [entry] = this.rigCache.splice(cachedIdx, 1);
      entry.renderConfig = renderConfig;
      this.rigCache.unshift(entry);
      this.activateRigEntry(entry, manifest);
      return;
    }

    const sorted = [...manifest.parts].sort((a, b) => a.zIndex - b.zIndex);
    const resolveAssetUrl = loadOptions?.resolveAssetUrl ?? this.defaultResolveAssetUrl;
    const imageLoader = loadOptions?.loadImage ?? this.defaultLoadImage ?? loadImage;
    const images = await Promise.all(
      sorted.map((p) => imageLoader(resolveAssetUrl ? resolveAssetUrl(p.src, p) : p.src))
    );
    // A newer selection can still be fetching its manifest. In that window
    // loadVersion alone cannot tell that this image batch was cancelled.
    if (signal?.aborted || this.disposed || this.contextLost || version !== this.loadVersion)
      return;

    const recheckIdx = this.rigCache.findIndex((c) => c.key === cacheKey);
    if (recheckIdx >= 0) {
      const [entry] = this.rigCache.splice(recheckIdx, 1);
      entry.renderConfig = renderConfig;
      this.rigCache.unshift(entry);
      this.activateRigEntry(entry, manifest);
      return;
    }

    const newParts: LoadedPart[] = [];
    const armArtL: number[] = [],
      armArtR: number[] = [];
    const newPartMap = new Map<string, LoadedPart>();
    // The first layer of a role and side sways on the beat. Further layers of it (extra strands,
    // skirt panels, props) each get a phase of their own, so they do not all move as one.
    const leadLayers = new Set<string>();
    {
      const taken = new Set<string>();
      for (const meta of sorted) {
        const { role, side } = resolveRole(meta);
        const slot = `${role}/${side}`;
        if (!taken.has(slot)) leadLayers.add(meta.id);
        taken.add(slot);
      }
    }

    try {
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      for (let i = 0; i < sorted.length; i++) {
        const meta = sorted[i];
        const img = images[i];

        const resolved = resolveRole(meta);
        // The turned face outline is reshaped per row; give the face enough rows for the jaw.
        const faceMesh = resolved.role === Role.FACE_BASE && manifest.faceTurn ? 28 : 0;
        // A mouth outline that keeps its width needs a vertex every pixel across the line.
        const lineMesh =
          renderConfig.mouthLine === true &&
          (resolved.role === Role.MOUTH_CAVITY || resolved.role === Role.MOUTH_POUT);
        const baseCols = Math.max(
          2,
          meta.meshCols,
          faceMesh,
          lineMesh ? Math.round(meta.bounds.w) : 0
        );
        const baseRows = Math.max(
          2,
          meta.meshRows,
          faceMesh,
          lineMesh ? Math.round(meta.bounds.h) : 0
        );
        if ((baseCols + 1) * (baseRows + 1) > 65535) {
          throw new Error(`Mesh exceeds the WebGL index limit for "${meta.id}"`);
        }
        const bustMode = classifyBustMode(resolved.role, meta, manifest.bust);
        let uBreaks: number[] | null = null;
        let vBreaks: number[] | null = null;
        if (bustMode === BustMode.SOFT && manifest.bust) {
          // Local mesh refinement: the authored grid is too coarse for a ~50px soft-body bulge,
          // so densify only the cells inside the chest band (~5 cells per radius).
          const bc = manifest.bust;
          const fine = Math.max(4, Math.min(bc.radius[0], bc.radius[1]) / 5);
          const ub = buildAxisBreaks(
            meta.bounds.x,
            meta.bounds.w,
            baseCols,
            Math.min(bc.left[0], bc.right[0]) - bc.radius[0],
            Math.max(bc.left[0], bc.right[0]) + bc.radius[0],
            fine
          );
          const vb = buildAxisBreaks(
            meta.bounds.y,
            meta.bounds.h,
            baseRows,
            Math.min(bc.left[1], bc.right[1]) - bc.radius[1],
            Math.max(bc.left[1], bc.right[1]) + bc.radius[1],
            fine
          );
          const extra = meta.grip ? 2 : 0;
          if ((ub.length + extra) * (vb.length + extra) <= 65535) {
            uBreaks = ub;
            vBreaks = vb;
          }
        }
        const collarTop = renderConfig.collarTop;
        if (collarTop !== undefined && resolved.role === Role.BODY_INNER) {
          // Rows every 3px through the neck, so the skin bends smoothly between the jaw
          // and the collar, whose edge stays on the line it is pinned to.
          const cy = collarTop * manifest.canvasHeight;
          vBreaks = refineAxisBreaks(
            vBreaks ?? Array.from({ length: baseRows + 1 }, (_, i) => i / baseRows),
            meta.bounds.y,
            meta.bounds.h,
            cy - 48,
            cy + 8,
            3
          );
        }
        if (meta.grip) {
          const { x, y, w, h } = meta.bounds;
          uBreaks = gripAxisBreaks(uBreaks, baseCols, x, w, meta.pivot[0], meta.grip.at[0]);
          vBreaks = gripAxisBreaks(vBreaks, baseRows, y, h, meta.pivot[1], meta.grip.at[1]);
        }
        const cols = uBreaks ? uBreaks.length - 1 : baseCols;
        const rows = vBreaks ? vBreaks.length - 1 : baseRows;
        // A custom mesh replaces the grid unless one of the part's effects works on grid rows.
        const meshReason = meta.mesh
          ? gridOnlyReason({
              faceTurnFace: faceMesh > 0,
              mouthLine: lineMesh,
              softBust: bustMode === BustMode.SOFT && !!manifest.bust,
              collarNeck: collarTop !== undefined && resolved.role === Role.BODY_INNER,
              grip: !!meta.grip || sorted.some((q) => q.grip?.part === meta.id),
            })
          : null;
        if (meshReason)
          console.warn(`Part "${meta.id}" keeps its grid (${meshReason}); its mesh is not used.`);
        const customMesh = meta.mesh && !meshReason ? meta.mesh : null;
        const vertCount = customMesh ? customMesh.vertices.length / 2 : (cols + 1) * (rows + 1);
        if (vertCount > 65535)
          throw new Error(`Mesh exceeds the WebGL index limit for "${meta.id}"`);

        const tex = gl.createTexture()!;
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
        gl.generateMipmap(gl.TEXTURE_2D);

        const basePositions = new Float32Array(vertCount * 2);
        const deformedPositions = new Float32Array(vertCount * 2);
        const uvs = new Float32Array(vertCount * 2);

        let vi = 0;
        if (customMesh) {
          const mv = customMesh.vertices;
          for (; vi < mv.length; vi += 2) {
            basePositions[vi] = deformedPositions[vi] = mv[vi];
            basePositions[vi + 1] = deformedPositions[vi + 1] = mv[vi + 1];
            uvs[vi] = (mv[vi] - meta.bounds.x) / meta.bounds.w;
            uvs[vi + 1] = (mv[vi + 1] - meta.bounds.y) / meta.bounds.h;
          }
        }
        for (let r = 0; r <= rows && !customMesh; r++) {
          const v = vBreaks ? vBreaks[r] : r / rows;
          const py = meta.bounds.y + v * meta.bounds.h;
          for (let c = 0; c <= cols; c++) {
            const u = uBreaks ? uBreaks[c] : c / cols;
            const px = meta.bounds.x + u * meta.bounds.w;
            basePositions[vi] = px;
            basePositions[vi + 1] = py;
            deformedPositions[vi] = px;
            deformedPositions[vi + 1] = py;
            uvs[vi] = u;
            uvs[vi + 1] = v;
            vi += 2;
          }
        }

        let indices = new Uint16Array(customMesh ? 0 : rows * cols * 6);
        let wireIndices = new Uint16Array(customMesh ? 0 : rows * cols * 10);
        if (customMesh) {
          indices = Uint16Array.from(customMesh.triangles);
          const edges = new Set<number>();
          const wire: number[] = [];
          const t = customMesh.triangles;
          for (let k = 0; k < t.length; k += 3) {
            for (const [a, b] of [
              [t[k], t[k + 1]],
              [t[k + 1], t[k + 2]],
              [t[k + 2], t[k]],
            ]) {
              const key = Math.min(a, b) * 65536 + Math.max(a, b);
              if (!edges.has(key)) {
                edges.add(key);
                wire.push(a, b);
              }
            }
          }
          wireIndices = Uint16Array.from(wire);
        }
        let ii = 0;
        let wi = 0;
        for (let r = 0; r < rows && !customMesh; r++) {
          for (let c = 0; c < cols; c++) {
            const tl = r * (cols + 1) + c;
            const tr = tl + 1;
            const bl = tl + (cols + 1);
            const br = bl + 1;
            indices[ii++] = tl;
            indices[ii++] = bl;
            indices[ii++] = tr;
            indices[ii++] = tr;
            indices[ii++] = bl;
            indices[ii++] = br;
            wireIndices[wi++] = tl;
            wireIndices[wi++] = tr;
            wireIndices[wi++] = tr;
            wireIndices[wi++] = br;
            wireIndices[wi++] = br;
            wireIndices[wi++] = bl;
            wireIndices[wi++] = bl;
            wireIndices[wi++] = tl;
            wireIndices[wi++] = tr;
            wireIndices[wi++] = bl;
          }
        }

        // CRITICAL: Unbind any active VAO (e.g. previous character's last-drawn part such as ahoge)
        // before binding ELEMENT_ARRAY_BUFFER, otherwise WebGL2 writes the new indexBuffer/wireIndexBuffer
        // directly into the still-bound VAO and corrupts it when switching characters back!
        gl.bindVertexArray(null);
        this.cachedVao = null;

        const vertexBuffer = gl.createBuffer()!;
        gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, deformedPositions, gl.DYNAMIC_DRAW);

        const uvBuffer = gl.createBuffer()!;
        gl.bindBuffer(gl.ARRAY_BUFFER, uvBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, uvs, gl.STATIC_DRAW);

        const indexBuffer = gl.createBuffer()!;
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);

        const wireIndexBuffer = gl.createBuffer()!;
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, wireIndexBuffer);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, wireIndices, gl.STATIC_DRAW);

        // Pre-bind triangle VAO & wireframe VAO to eliminate per-draw attrib setup overhead
        const vao = gl.createVertexArray()!;
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, uvBuffer);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);

        const wireVao = gl.createVertexArray()!;
        gl.bindVertexArray(wireVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, uvBuffer);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, wireIndexBuffer);
        gl.bindVertexArray(null);

        const rootX = meta.pivot[0];
        const rootY = meta.pivot[1];
        const opacityBlends = (manifest.blends ?? []).flatMap((b) =>
          b.parts
            .filter((t) => t.part === meta.id)
            .map((t) => ({ param: b.param, keys: b.keys, values: t.opacity }))
        );
        if (manifest.armSwing?.keepInFrame && resolved.role === Role.ARM_LIMB) {
          // Edge pixels of the arm art (canvas px), for the keep-in-frame swing limit.
          const al = readAlpha(img);
          if (al) {
            const pts = resolved.side >= 0 ? armArtL : armArtR;
            const at = (x: number, y: number) =>
              x >= 0 && y >= 0 && x < al.w && y < al.h && al.data[y * al.w + x] > 24;
            for (let ty = 0; ty < al.h; ty++)
              for (let tx = 0; tx < al.w; tx++) {
                if (
                  !at(tx, ty) ||
                  (at(tx - 1, ty) && at(tx + 1, ty) && at(tx, ty - 1) && at(tx, ty + 1))
                )
                  continue;
                pts.push(
                  meta.bounds.x + ((tx + 0.5) / al.w) * meta.bounds.w,
                  meta.bounds.y + ((ty + 0.5) / al.h) * meta.bounds.h
                );
              }
          }
        }
        const vertexBlendSpecs = (manifest.blends ?? []).flatMap((b) =>
          b.parts
            .filter((t) => t.part === meta.id && t.shapes)
            .map((t) => {
              let shapes = t.shapes!;
              if (
                shapes.some((sh) => sh.offsets) &&
                (!customMesh || customMesh.hash !== t.meshHash)
              ) {
                console.warn(
                  `Blend "${b.id}" has raw vertex offsets for "${meta.id}", which is not drawn on that mesh; only its brushes apply.`
                );
                shapes = shapes.map((sh) => ({ brushes: sh.brushes }));
              }
              return { param: b.param, keys: b.keys, shapes };
            })
        );
        const loaded: LoadedPart = {
          meta: { ...meta },
          blendOpacity: opacityBlends.length ? opacityBlends : null,
          vertexBlendSpecs: vertexBlendSpecs.length ? vertexBlendSpecs : null,
          vertexBlends: null,
          vertexOffset: null,
          cavityTongue: resolved.role === Role.MOUTH_CAVITY && isCavityTongueName(meta.id),
          head9AxisDeformerChain: [],
          role: resolved.role,
          bustMode,
          bustAnchorX: meta.bounds.x + meta.bounds.w * 0.5,
          bustAnchorY: meta.bounds.y + meta.bounds.h * 0.75,
          sideSign: resolved.side,
          isBowHead: meta.id.startsWith('bow_head_'),
          isNeckSubPart: meta.id.includes('neck'),
          isIrisGlow: meta.id.includes('iris_glow'),
          isTailGlow: meta.id.includes('whale_tail_glow'),
          isSkirtPanel: meta.id.startsWith('skirt_panel_'),
          isSkirtRibbon: meta.id.startsWith('skirt_ribbon_'),
          isBackLayer: meta.id.endsWith('_back'),
          hashPhase: leadLayers.has(meta.id) ? 0 : hashIdToPhase(meta.id),
          rootX,
          rootY,
          texture: tex,
          vertexBuffer,
          uvBuffer,
          indexBuffer,
          wireIndexBuffer,
          vao,
          wireVao,
          indexCount: indices.length,
          triangles: indices,
          wireIndexCount: wireIndices.length,
          basePositions,
          deformedPositions,
          uvs,
          grid: { positions: deformedPositions, cols, rows, uBreaks, vBreaks, ...meta.bounds },
          alpha:
            faceMesh ||
            (renderConfig.lashBend === true && resolved.role === Role.EYE_SCLERA) ||
            (resolved.role === Role.BODY_INNER && (manifest.faceTurn?.shape?.neckHang ?? 0) > 0) ||
            (lineMesh && (meta.id === 'mouth_cavity' || resolved.role === Role.MOUTH_POUT)) ||
            (renderConfig.backHairGlobe !== undefined && resolved.role === Role.BACK_HAIR_WARP)
              ? readAlpha(img)
              : null,
          lineDist: null,
          globeW: null,
          strand: null,
          strandAt: null,
          liveOpacity: meta.opacity,
          liveLedGlow: 0,
          liveCheekBlush: 0,
          liveSparkleBoost: 0,
          needsDeform: true,
          glued: false,
          bufferDirty: true,
          lastMetaOpacity: meta.opacity,
        };
        sampleVertexBlends(loaded);
        newParts.push(loaded);
        newPartMap.set(meta.id, loaded);
      }
    } catch (err) {
      this.releaseParts(newParts);
      throw err;
    }

    gl.bindVertexArray(null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);

    if (renderConfig.mouthLine === true) measureMouthLines(newParts, newPartMap);

    // Nested deformer tree: every part bound to a deformer is moved by that deformer and
    // all of its ancestors.
    const head9AxisDeformers: LoadedHead9AxisDeformer[] = [];
    if (manifest.head9Axis?.deformers) {
      const indexById = new Map<string, number>();
      const parentIndex: number[] = [];
      for (const def of manifest.head9Axis.deformers) {
        indexById.set(def.id, head9AxisDeformers.length);
        parentIndex.push(def.parent !== undefined ? (indexById.get(def.parent) ?? -1) : -1);
        const n = head9AxisDeformerPointCount(def);
        const cubic = def.type !== 'rotation' && !def.lattice;
        head9AxisDeformers.push({
          state: createHead9AxisDeformerState(def, parentIndex[parentIndex.length - 1]),
          rotation: def.type === 'rotation',
          rot: new Float32Array([0, 1]),
          sampleDx: cubic ? new Float32Array(16) : null,
          sampleDy: cubic ? new Float32Array(16) : null,
          id: def.id,
          cols: def.lattice ? def.lattice[0] : 0,
          rows: def.lattice ? def.lattice[1] : 0,
          zeros: new Float32Array(n),
          bounds: def.bounds,
          invW: 1 / Math.max(1e-6, def.bounds.w),
          invH: 1 / Math.max(1e-6, def.bounds.h),
          gridSet: def,
          keyforms: compileKeyforms(def.keyforms ?? legacyPosesToKeyforms(def), n),
          blends: [],
          blendDx: new Float32Array(n),
          blendDy: new Float32Array(n),
          blendRot: new Float32Array([0, 1]),
          liveDx: new Float32Array(n),
          liveDy: new Float32Array(n),
          active: false,
        });
      }
      for (const blend of manifest.blends ?? []) {
        for (const t of blend.deformers) {
          const target = head9AxisDeformers[t.deformer];
          if (target) target.blends.push(compileKeyforms(t.keyforms, target.blendDx.length));
        }
      }
      manifest.head9Axis.deformers.forEach((def, di) => {
        for (const partId of def.parts) {
          const part = newPartMap.get(partId);
          if (!part) continue;
          const chain: number[] = [];
          for (let k = di; k >= 0 && chain.length < 32; k = parentIndex[k]) chain.push(k);
          part.head9AxisDeformerChain = chain;
        }
      });
    }

    const lashThroughParts = newParts.filter(
      (p) =>
        p.role === Role.EYE_LASHES_UPPER || p.role === Role.EYE_CREASE || p.role === Role.EYE_CLOSED
    );
    const browParts = newParts.filter((p) => p.role === Role.BROW);
    const layers: LayerSets = {
      fringe: newParts.filter((p) => p.role === Role.HAIR_BANGS),
      cavity: newParts.filter((p) => p.role === Role.MOUTH_CAVITY && !p.cavityTongue),
      pout: newParts.filter((p) => p.role === Role.MOUTH_POUT),
      faceBase: newParts.find((p) => p.role === Role.FACE_BASE) ?? null,
      tongue: newParts.filter((p) => p.role === Role.MOUTH_TONGUE || p.cavityTongue),
      tongueOut: newParts.filter((p) => p.role === Role.MOUTH_TONGUE_OUT),
      backHairCasters: newParts.filter(
        (p) => p.role === Role.FACE_BASE || p.role === Role.HAIR_SIDE || p.role === Role.HAIR_BANGS
      ),
      backHairUnder: newParts.filter(
        (p) =>
          p.role === Role.BACK_HAIR_WARP &&
          p.meta.globeLayer !== 'fill' &&
          p.meta.globeLayer !== 'line'
      ),
      backHairLast: newParts.filter((p) => p.role === Role.BACK_HAIR_WARP).pop() ?? null,
      strands: [],
    };
    const strandMap = buildStrands(
      new Map(newParts.flatMap((p) => (p.meta.strand ? [[p.meta.id, p.meta.strand] as const] : [])))
    );
    layers.strands.push(...strandMap.values());
    for (const p of newParts) {
      const strand = strandMap.get(p.meta.id);
      if (!strand) continue;
      p.strand = strand;
      p.strandAt = new Float32Array(p.basePositions.length / 2);
      for (let k = 0; k < p.strandAt.length; k++)
        p.strandAt[k] = strand.locate(p.basePositions[2 * k], p.basePositions[2 * k + 1]);
    }
    const hasIndependentPupilsL = newParts.some((p) => p.role === Role.EYE_PUPIL && p.sideSign > 0);
    const hasIndependentPupilsR = newParts.some((p) => p.role === Role.EYE_PUPIL && p.sideSign < 0);
    const anchors = computeUnifiedAnchors(
      manifest,
      newParts,
      newPartMap,
      renderConfig.frontHairUnified === true
    );
    const glues = (manifest.glue ?? [])
      .map((g) => buildGlue(g, newPartMap))
      .filter((g): g is LiveGlue => g !== null);
    const armSwing = manifest.armSwing ?? DEFAULT_ARM_SWING;
    const armOutLimit: [number, number] = [Infinity, Infinity];
    if (armSwing.keepInFrame) {
      // The swing reaches at most ~0.26 rad beyond `out` with breathing and cloth sway added.
      const maxA = armSwing.out + 0.3;
      if (anchors.hasArmL && armArtL.length)
        armOutLimit[0] = outwardSwingLimit(
          armArtL,
          [anchors.armLRootX, anchors.armLRootY],
          'L',
          manifest.canvasWidth,
          maxA
        );
      if (anchors.hasArmR && armArtR.length)
        armOutLimit[1] = outwardSwingLimit(
          armArtR,
          [anchors.armRRootX, anchors.armRRootY],
          'R',
          manifest.canvasWidth,
          maxA
        );
    }

    const newEntry: CachedRigEntry = {
      glues,
      armSwing,
      armOutLimit,
      key: cacheKey,
      manifest,
      renderConfig,
      parts: newParts,
      partMap: newPartMap,
      layers,
      lashThroughParts,
      browParts,
      head9AxisDeformers,
      hasIndependentPupilsL,
      hasIndependentPupilsR,
      anchors,
    };

    this.rigCache.unshift(newEntry);
    while (this.rigCache.length > MAX_RIG_CACHE) {
      const evicted = this.rigCache.pop()!;
      this.releaseParts(evicted.parts);
    }

    this.activateRigEntry(newEntry, manifest);
  }

  /**
   * Moves / resizes one loaded part in place (no texture reload): rebuilds its rest-pose grid from
   * the stored UVs and re-roots its pivot. Used for live placement of user-attached accessories.
   */
  /** Rest and deformed mesh vertices of a loaded part, in rig pixels (read-only views, updated by render()). */
  public getPartPositions(partId: string): { base: Float32Array; deformed: Float32Array } | null {
    const part = this.partMap.get(partId);
    return part ? { base: part.basePositions, deformed: part.deformedPositions } : null;
  }

  /** The part's triangles as drawn: vertex index triples into getPartPositions' arrays. */
  public getPartTriangles(partId: string): Uint16Array | null {
    return this.partMap.get(partId)?.triangles ?? null;
  }

  /** A part's opacity in the last rendered frame (after expressions, eye/mouth layer swaps, angle fades). */
  public getPartLiveOpacity(partId: string): number | null {
    const part = this.partMap.get(partId);
    return part ? (part.meta.visible ? part.liveOpacity : 0) : null;
  }

  public updatePartGeometry(
    partId: string,
    bounds: PartRect,
    pivot: readonly [number, number]
  ): boolean {
    const part = this.partMap.get(partId);
    if (!part) return false;
    part.meta.bounds = { x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h };
    part.grid = { ...part.grid, ...part.meta.bounds };
    part.meta.pivot = [pivot[0], pivot[1]];
    part.rootX = pivot[0];
    part.rootY = pivot[1];
    const base = part.basePositions;
    const uvs = part.uvs;
    for (let i = 0; i < base.length; i += 2) {
      base[i] = bounds.x + uvs[i] * bounds.w;
      base[i + 1] = bounds.y + uvs[i + 1] * bounds.h;
    }
    sampleVertexBlends(part);
    for (const g of this.glues) {
      if (g.a === part || g.b === part)
        g.pairs = gluePairs(g.a.basePositions, g.b.basePositions, g.spec.near, g.spec.within);
    }
    part.bustAnchorX = bounds.x + bounds.w * 0.5;
    part.bustAnchorY = bounds.y + bounds.h * 0.75;
    const bustMode = classifyBustMode(part.role, part.meta, this.manifest?.bust ?? null);
    part.bustMode = bustMode === BustMode.SOFT ? BustMode.RIGID : bustMode;
    part.needsDeform = true;
    part.bufferDirty = true;
    if (this.fMouthLine && (part.role === Role.MOUTH_CAVITY || part.role === Role.MOUTH_POUT)) {
      measureMouthLines(this.parts, this.partMap);
      for (const p of this.parts) if (p.lineDist) p.needsDeform = true;
    }
    this.lastParamsValid = false;
    return true;
  }

  public updatePartState(partStates: Record<string, { visible: boolean; opacity: number }>): void {
    let anyAnimProp = false;
    for (const p of this.parts) {
      const st = partStates[p.meta.id];
      if (st) {
        const toggled = p.meta.visible !== st.visible;
        const faded = p.meta.opacity !== st.opacity;
        if (toggled) {
          p.meta.visible = st.visible;
          if (st.visible) p.needsDeform = true;
          else this.lastParamsValid = false;
        }
        if (faded) {
          p.meta.opacity = st.opacity;
          p.needsDeform = true;
        }
        // The tongue and pout are planned from these layers' own state, so a change to one redoes the frame.
        if (
          (toggled || faded) &&
          (p.role === Role.MOUTH_TONGUE_OUT ||
            p.role === Role.MOUTH_CAVITY ||
            p.role === Role.MOUTH_POUT)
        ) {
          this.lastParamsValid = false;
        }
        if (toggled && this.anchors && this.manifest) {
          if (p.role === Role.WHALE_TAIL) {
            this.anchors.tailSpines = computeTailSpineSet(
              this.parts,
              this.partMap,
              this.manifest.canvasWidth,
              this.manifest.canvasHeight
            );
            this.lastParamsValid = false;
          } else if (p.role === Role.SKIRT_PLEATED || p.role === Role.CLOTH_SWAY) {
            const skirt = computeUnifiedSkirtBounds(this.parts, this.partMap);
            this.anchors.hasSkirtBounds = skirt.hasSkirtBounds;
            this.anchors.skirtX = skirt.skirtX;
            this.anchors.skirtY = skirt.skirtY;
            this.anchors.skirtW = skirt.skirtW;
            this.anchors.skirtH = skirt.skirtH;
            this.lastParamsValid = false;
          }
        }
      }
      if (p.meta.visible && (p.role === Role.PROP_FLOAT || p.role === Role.PROP_HAND)) {
        anyAnimProp = true;
      }
    }
    this.hasVisibleAnimatedProp = anyAnimProp;
  }

  private shouldDeformFrame(p: ParamValues): boolean {
    const lp = this.lastParams;
    let changed = !this.lastParamsValid;

    if (changed) {
      for (let i = 0; i < PARAM_KEYS.length; i++) lp[i] = paramOrRest(p, i);
      this.lastParamsValid = true;
    } else {
      const eps = 1e-5;
      for (let i = 0; i < PARAM_KEYS.length; i++) {
        const val = paramOrRest(p, i);
        if (Math.abs(val - lp[i]) > eps) {
          lp[i] = val;
          changed = true;
        }
      }
    }

    return (
      changed ||
      p.ParamEyeStarry > 0.001 ||
      Math.abs(p.ParamTailSway) > 0.002 ||
      this.hasVisibleAnimatedProp
    );
  }

  /** How far this eye's layers travel with the gaze: the rig's own figures, or the defaults for its kind of eye. */
  private gazeTravelFor(leftEye: boolean): Readonly<EyeGazeConfig> {
    return gazeTravel(
      this.renderConfig.eyeGaze,
      leftEye ? this.hasIndependentPupilsL : this.hasIndependentPupilsR
    );
  }

  private rotate2DInPlace(x: number, y: number, px: number, py: number, rad: number): void {
    const dx = x - px;
    const dy = y - py;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    this.tmpX = px + dx * c - dy * s;
    this.tmpY = py + dx * s + dy * c;
  }

  /**
   * Local bust mesh-deformation field, evaluated in rest-pose canvas space.
   *
   * Two elliptical soft-body regions (L/R) with a C1 (1 − d²)² falloff that reaches exactly zero
   * at the rim, so the deformed patch stays welded to the untouched torso. Each region:
   *  - translates by the physics offset, weighted toward the lower curve (the upper slope is
   *    tethered to the rib cage), and
   *  - squashes/stretches about its centre with ~constant area (sag = taller & narrower).
   * Every torso layer samples this same field, so shirt, jacket, straps and skin move as one.
   */
  private applyBustFieldInPlace(x: number, y: number): void {
    let sdx = 0;
    let sdy = 0;
    let wsum = 0;
    for (let side = 0; side < 2; side++) {
      const cx = side === 0 ? this.fBustLX : this.fBustRX;
      const cy = side === 0 ? this.fBustLY : this.fBustRY;
      const lx = (x - cx) * this.fBustInvRx;
      const ly = (y - cy) * this.fBustInvRy;
      const d2 = lx * lx + ly * ly;
      if (d2 >= 1) continue;
      const f = 1 - d2;
      const w = f * f;
      const tRaw = (ly + 1) / 1.6;
      const t = tRaw <= 0 ? 0 : tRaw >= 1 ? 1 : tRaw;
      const hang = 0.35 + 0.65 * t * t * (3 - 2 * t);
      const wh = w * hang;
      sdx += this.fBustDX * wh - lx * this.fBustRx * this.fBustSquash * 0.5 * wh;
      sdy += this.fBustDY * wh + ly * this.fBustRy * this.fBustSquash * wh;
      wsum += w;
    }
    if (wsum > 1) {
      sdx /= wsum;
      sdy /= wsum;
    }
    this.tmpX = x + sdx;
    this.tmpY = y + sdy;
  }

  private evalBodyPointInPlace(
    xIn: number,
    yIn: number,
    depthParallax: number,
    applyBreathLift: boolean
  ): void {
    const uwRaw = (this.fBodyPivotY - yIn) / this.fUpperSpan;
    const uw = uwRaw < 0 ? 0 : uwRaw > 1.05 ? 1.05 : uwRaw;
    let chest = 0;
    if (this.poseSpan) {
      const t = Math.min(1, Math.max(0, 1 - (yIn - this.fNeckBase0Y) / (4.6 * this.poseSpan)));
      chest = t * t * (3 - 2 * t);
    }
    // A body turn swings the torso under the neck; it does not carry the head sideways.
    let nx = xIn + this.fBx * 16 * uw * depthParallax * (1 - chest);
    let lift = this.fBy * 8.5 * uw;
    if (this.poseSpan) {
      const t = Math.min(1, uw / BODY_UPPER),
        upper = t * t * (3 - 2 * t);
      lift =
        this.poseSpan *
        upper *
        (BODY_BACK_RISE * Math.max(0, this.fBy) -
          BODY_BOW_SINK * Math.max(0, -this.fBy) -
          (BODY_ROLL_SINK * Math.abs(this.fBzRad) * 180) / Math.PI);
    }
    let ny = yIn - lift * depthParallax - (applyBreathLift ? this.fBreath * 7.2 * uw : 0);
    nx = this.fBodyPivotX + (nx - this.fBodyPivotX) * (1 - Math.abs(this.fBx) * 0.05 * uw);
    const torso = this.poseSpan ? this.renderConfig.torsoTurn : undefined;
    if (torso && chest > 0) {
      // The upper torso turns as a cylinder around the spine: the front of the chest moves
      // toward the turn, its outline at the shoulders holds, and layers standing in front
      // (collar, bow) move further by their depth. The collarbones tip: near side down.
      const half = 2.2 * this.poseSpan;
      const lat = Math.max(-1, Math.min(1, (xIn - this.fNeckBase0X) / half));
      // The neck rises from the spine, near the cylinder's axis: it stays, and the turn
      // starts at the collar.
      const c = Math.max(0, Math.min(1, (yIn - this.fNeckCollarY) / (0.5 * this.poseSpan)));
      const w = chest * c * c * (3 - 2 * c);
      const front = Math.sqrt(1 - lat * lat);
      nx += this.fBx * torso.front * this.poseSpan * front * w * depthParallax;
      ny -= this.fBx * torso.clavicle * this.poseSpan * lat * w;
    }
    if (this.poseSpan) {
      // Shared coordinates keep the collar, shoulder seams and arm roots together.
      const lateral = xIn - this.fNeckBase0X;
      nx += (chest * lateral * this.shoulderLift * 0.14) / this.poseSpan;
      ny += chest * (this.shoulderSlope * lateral - this.shoulderLift);
    }
    const uwRoll = 0.32 + 0.68 * uw;
    const rollTheta =
      this.fBzRad * 0.52 * (uwRoll < 1 ? uwRoll : 1) * (this.poseSpan ? BODY_ROLL_SWING : 1);
    this.rotate2DInPlace(nx, ny, this.fBodyPivotX, this.fBodyPivotY, rollTheta);
  }

  private applyHeadTransformInPlace(
    x: number,
    y: number,
    depthParallaxX: number,
    depthParallaxY: number,
    perspScale: number,
    facialFeature = false
  ): void {
    // Deformers act on the vertex after its own local motion (blink, mouth, gaze).
    // The first head transform of a vertex receives exactly that local, head-space position.
    if (!this.h9LocalSet) {
      this.h9LocalX = x;
      this.h9LocalY = y;
      this.h9LocalSet = true;
    }
    if (this.skull.active) {
      this.skull.project(x, y, this.skullRole, facialFeature);
      const dx = this.skull.x - this.fHeadBase0X;
      const dy = this.skull.y - this.fHeadBase0Y;
      this.tmpX = this.fLiveHeadPivotX + dx * this.fCosHeadRoll - dy * this.fSinHeadRoll;
      this.tmpY = this.fLiveHeadPivotY + dx * this.fSinHeadRoll + dy * this.fCosHeadRoll;
      return;
    }
    let rx = x - this.fHeadBase0X + this.fTurnX * 14.5 * depthParallaxX;
    let ry = y - this.fHeadBase0Y - this.fTurnY * 10.5 * depthParallaxY;
    const shrinkX = 1 - Math.abs(this.fTurnX) * perspScale;
    const rxNorm = rx / 180;
    const symCurveY = -(rxNorm * rxNorm) * this.fTurnY * 2.2 * depthParallaxX;
    rx *= shrinkX;
    ry += symCurveY;
    this.tmpX = this.fLiveHeadPivotX + rx * this.fCosHeadRoll - ry * this.fSinHeadRoll;
    this.tmpY = this.fLiveHeadPivotY + rx * this.fSinHeadRoll + ry * this.fCosHeadRoll;
  }

  private faceProfileCache: { part: LoadedPart; span: number; profile: FaceProfile | null } | null =
    null;
  private jawCache: { part: LoadedPart; ys: Float32Array } | null = null;

  /** Canvas y of the face's lower edge at canvas x (rest pose), NaN past the face. */
  private artTopCache = new WeakMap<LoadedPart, Float32Array>();

  /** Canvas y of the first opaque pixel of a part's art in the column at canvas x. */
  private artTopAt(part: LoadedPart, x: number): number {
    if (!part.alpha) return NaN;
    const { w, h, data } = part.alpha;
    let tops = this.artTopCache.get(part);
    if (!tops) {
      tops = new Float32Array(w).fill(NaN);
      for (let i = 0; i < w; i++) {
        for (let j = 0; j < h; j++)
          if (data[j * w + i] > 127) {
            tops[i] = j;
            break;
          }
      }
      this.artTopCache.set(part, tops);
    }
    const b = part.meta.bounds;
    const i = Math.floor(((x - b.x) / b.w) * w);
    if (i < 0 || i >= w) return NaN;
    return b.y + (tops[i] / h) * b.h;
  }

  private jawYAt(x: number): number {
    let c = this.jawCache;
    const part = this.partMap.get('face_base');
    if (!part?.alpha) return NaN;
    if (!c || c.part !== part) {
      const { w, h, data } = part.alpha;
      // Where each column's alpha falls through one half, to a fraction of a pixel, then
      // smoothed: whole-pixel steps would show as a sawtooth along the shadow's edge.
      let ys = new Float32Array(w).fill(NaN);
      for (let i = 0; i < w; i++) {
        for (let j = h - 1; j >= 0; j--) {
          const a0 = data[j * w + i];
          if (a0 > 127) {
            const a1 = j + 1 < h ? data[(j + 1) * w + i] : 0;
            ys[i] = j + 0.5 + (a0 - 127.5) / Math.max(1, a0 - a1);
            break;
          }
        }
      }
      for (let pass = 0; pass < 2; pass++) {
        const sm = new Float32Array(ys);
        for (let i = 1; i + 1 < w; i++) {
          if (ys[i - 1] === ys[i - 1] && ys[i + 1] === ys[i + 1]) {
            sm[i] = (ys[i - 1] + 2 * ys[i] + ys[i + 1]) / 4;
          }
        }
        ys = sm;
      }
      c = this.jawCache = { part, ys };
    }
    const b = part.meta.bounds,
      n = c.ys.length;
    const f = ((x - b.x) / b.w) * n - 0.5;
    const i0 = Math.floor(f);
    if (i0 < 0 || i0 + 1 >= n) return NaN;
    const t = f - i0;
    return b.y + ((c.ys[i0] * (1 - t) + c.ys[i0 + 1] * t) / part.alpha.h) * b.h;
  }

  private lidCache: {
    part: LoadedPart;
    top: Float32Array;
    bot: Float32Array;
    i0: number;
    i1: number;
  }[] = [];

  /**
   * The open (MOUTH_CAVITY) or rounded (MOUTH_POUT) mouth's own shape change for a rest point,
   * before the head transform, into tmpX/tmpY. u and v default to the point's place in b.
   */
  private mouthShapeInPlace(
    role: RigRole,
    b: PartRect,
    px: number,
    py: number,
    u = (px - b.x) / b.w,
    v = (py - b.y) / b.h
  ): void {
    const cx = b.x + b.w * 0.5;
    if (role === Role.MOUTH_POUT) {
      const fine = this.fine;
      // Pressed or shrugged lips make the pout narrower; lifted and dropped lips make it taller.
      const sx = Math.max(
        0.42,
        0.72 + this.fMouthFunnel * 0.4 - this.fMouthPucker * 0.2 - fine.weigh(0.14, 0.08, 0, 0)
      );
      const sy =
        (0.52 +
          this.fMouthOpen * 0.68 +
          this.fMouthFunnel * 0.16 -
          this.fMouthPucker * 0.14 +
          fine.weigh(0, 0, 0.1, 0.12)) *
        fine.pressed(0.3);
      const cy = b.y + b.h * 0.5;
      this.tmpX = cx + (px - cx) * sx + this.fMouthShiftX * 0.85;
      this.tmpY = cy + (py - cy) * sy + fine.lipShiftY(v, 3.0, 1.6, 1.8);
      return;
    }
    const topY = b.y + b.h * 0.24;
    const cornerLift = evalBezierPath1D(u, 1.0, 0.0, 0.0, 1.0) * (1 - v * 0.65);
    this.tmpX = cx + (px - cx) * Math.max(0.42, this.fMouthScaleX) + this.fMouthShiftX;
    const shaped =
      topY +
      (py - topY) * this.fMouthScaleY -
      this.fMouthForm * 4.2 * cornerLift -
      this.fMouthX * (u - 0.5) * 4.8;
    this.tmpY = shaped + this.fine.cavityShiftY(u, v);
  }

  /**
   * Moves a mouth vertex near the outline so it keeps its rest distance to the outline after
   * mouthShapeInPlace stretches the mouth: the outline itself moves and bends as before, but
   * a line drawn along it keeps its width however wide or flat the mouth gets. Reads and
   * writes tmpX/tmpY (the vertex's plain shape change).
   */
  private keepMouthLineInPlace(
    part: LoadedPart,
    i: number,
    role: RigRole,
    b: PartRect,
    px: number,
    py: number
  ): void {
    const ld = part.lineDist!;
    const k = (i >> 1) * 3;
    const d = ld[k],
      nx = ld[k + 1],
      ny = ld[k + 2];
    const ad = Math.abs(d);
    const w = ad < 1.5 ? 1 : Math.max(0, (3 - ad) / 1.5);
    if (w <= 0) return;
    const mx = this.tmpX,
      my = this.tmpY;
    // The nearest outline point, where it goes, and how the shape change stretches there.
    const qx = px - d * nx,
      qy = py - d * ny,
      e = 0.5;
    this.mouthShapeInPlace(role, b, qx, qy);
    const ox = this.tmpX,
      oy = this.tmpY;
    this.mouthShapeInPlace(role, b, qx + e, qy);
    const a = (this.tmpX - ox) / e,
      c = (this.tmpY - oy) / e;
    this.mouthShapeInPlace(role, b, qx, qy + e);
    const bb = (this.tmpX - ox) / e,
      dd = (this.tmpY - oy) / e;
    // Normals go by the inverse transpose.
    let tx = dd * nx - c * ny,
      ty = -bb * nx + a * ny;
    const tl = Math.hypot(tx, ty) || 1;
    tx /= tl;
    ty /= tl;
    this.tmpX = mx + w * (ox + d * tx - mx);
    this.tmpY = my + w * (oy + d * ty - my);
  }

  /**
   * Canvas y of an eye white's top (or bottom) edge at canvas x (rest pose), smoothed over a
   * few pixels and held at its end values past the white's sides; NaN without the white's
   * alpha.
   */
  private lidYAt(left: boolean, x: number, bottom = false): number {
    const c = this.lidEdges(left);
    if (!c) return NaN;
    const ys = bottom ? c.bot : c.top;
    const b = c.part.meta.bounds,
      n = ys.length;
    const f = Math.max(c.i0, Math.min(c.i1, ((x - b.x) / b.w) * n - 0.5));
    const k = Math.min(c.i1 - 1, Math.floor(f));
    const t = Math.max(0, Math.min(1, f - k));
    const yy = k < c.i0 ? ys[c.i0] : ys[k] * (1 - t) + ys[k + 1] * t;
    return b.y + (yy / c.part.alpha!.h) * b.h;
  }

  /** How far canvas x lies past the sides of the eye white's drawn part (0 inside). */
  private lidOutside(left: boolean, x: number): number {
    const c = this.lidEdges(left);
    if (!c) return 0;
    const b = c.part.meta.bounds,
      n = c.top.length;
    const xa = b.x + ((c.i0 + 0.5) / n) * b.w,
      xb = b.x + ((c.i1 + 0.5) / n) * b.w;
    return Math.max(0, xa - x, x - xb);
  }

  private lidEdges(left: boolean) {
    const part = this.partMap.get(left ? 'eye_L_sclera' : 'eye_R_sclera');
    if (!part?.alpha) return null;
    let c = this.lidCache.find((e) => e.part === part);
    if (!c) {
      const { w, h, data } = part.alpha;
      const top = new Float32Array(w).fill(NaN);
      const bot = new Float32Array(w).fill(NaN);
      let i0 = -1,
        i1 = -1;
      for (let i = 0; i < w; i++) {
        // Where the column's alpha crosses one half, to a fraction of a pixel.
        for (let j = 0; j < h; j++) {
          const a1 = data[j * w + i];
          if (a1 > 127) {
            const a0 = j > 0 ? data[(j - 1) * w + i] : 0;
            top[i] = j + 0.5 - (a1 - 127.5) / Math.max(1, a1 - a0);
            if (i0 < 0) i0 = i;
            i1 = i;
            break;
          }
        }
        for (let j = h - 1; j >= 0; j--) {
          const a0 = data[j * w + i];
          if (a0 > 127) {
            const a1 = j + 1 < h ? data[(j + 1) * w + i] : 0;
            bot[i] = j + 0.5 + (a0 - 127.5) / Math.max(1, a0 - a1);
            break;
          }
        }
      }
      if (i0 < 0) return null;
      // Box passes about 2.5 canvas px wide: the white's corners fall steeply, and a lash
      // that follows every column there buckles.
      const r = Math.max(1, Math.round((2.5 * w) / part.meta.bounds.w));
      const smooth = (ys: Float32Array) => {
        for (let i = i0 + 1; i <= i1; i++) if (ys[i] !== ys[i]) ys[i] = ys[i - 1];
        for (let pass = 0; pass < 2; pass++) {
          const sm = new Float32Array(ys);
          for (let i = i0; i <= i1; i++) {
            let sum = 0;
            for (let k = -r; k <= r; k++) sum += ys[Math.max(i0, Math.min(i1, i + k))];
            sm[i] = sum / (2 * r + 1);
          }
          ys.set(sm);
        }
      };
      smooth(top);
      smooth(bot);
      c = { part, top, bot, i0, i1 };
      this.lidCache = [...this.lidCache.filter((e) => this.parts.includes(e.part)), c];
    }
    return c;
  }

  /** Where face_base draws its rest point (x, y) this frame (the FACE_BASE deform). */
  private faceRestToLiveInPlace(x: number, y: number): void {
    const face = this.partMap.get('face_base');
    const b = face ? face.meta.bounds : { x: 0, y: 0, w: 1, h: 1 };
    const u = (x - b.x) / b.w,
      v = (y - b.y) / b.h;
    evalCubicWarpDeltaInto(u, v, this.faceWarpDx, this.faceWarpDy, this.warpOut);
    const chinLock = 1 - Math.pow(Math.max(0, (v - 0.58) / 0.42), 1.5) * 0.68;
    const role = this.skullRole;
    this.skullRole = Role.FACE_BASE;
    this.applyHeadTransformInPlace(
      x + this.warpOut[0],
      y + this.warpOut[1],
      0.42 * chinLock,
      0.36 * chinLock,
      0.055
    );
    this.skullRole = role;
  }

  private faceProfileFor(manifest: RigManifest): FaceProfile | null {
    if (!this.skull.active) return null;
    const part = this.parts.find((p) => p.role === Role.FACE_BASE && p.alpha && !p.meta.roleAs);
    if (!part?.alpha) return null;
    const c = this.faceProfileCache;
    if (c && c.part === part && c.span === this.poseSpan) return c.profile;
    // Traced at rest pose: the frame depends only on the manifest eye line and span.
    this.skull.prepare(manifest, this.poseSpan, 0, 0);
    const profile = this.skull.buildProfile(part.alpha, part.meta.bounds);
    this.skull.prepare(manifest, this.poseSpan, this.fTurnX, this.fTurnY);
    this.faceProfileCache = { part, span: this.poseSpan, profile };
    return profile;
  }

  /** Projects the painted nose tip the same way the nose part is deformed. */
  private setNoseUniforms(manifest: RigManifest): void {
    const gl = this.gl;
    if (this.noseRest?.manifest !== manifest) {
      const nose = manifest.parts.find((p) => p.id === 'nose');
      this.noseRest = nose
        ? { manifest, x: nose.bounds.x + nose.bounds.w / 2, y: nose.bounds.y + nose.bounds.h * 0.6 }
        : { manifest, x: NaN, y: NaN };
    }
    const rest = this.noseRest;
    if (!Number.isFinite(rest.x)) {
      gl.uniform3f(this.uNose, 0, 0, 0);
      return;
    }
    const role = this.skullRole;
    this.skullRole = Role.NOSE;
    this.applyHeadTransformInPlace(
      rest.x,
      rest.y + noseWrinkleLiftY(this.fSneer),
      0.88,
      0.78,
      0.04,
      true
    );
    this.skullRole = role;
    // The nose tip goes where the whole figure goes when the body shifts, and grows with it.
    const grown = this.bodyShift.project(this.tmpX, this.tmpY, this.xy);
    const angle = this.skull.eyeAngle + Math.atan2(this.fSinHeadRoll, this.fCosHeadRoll);
    gl.uniform3f(this.uNose, this.xy[0], this.xy[1], this.poseSpan * grown);
    gl.uniform2f(this.uNoseAxis, Math.cos(angle), Math.sin(angle));
  }

  private relaxHairInPlace(restY: number): void {
    if (!this.hangSpan) return;
    // Long lengths hang down; the portion attached to the skull stays rigid.
    const below = Math.max(0, restY - this.fNeckBase0Y);
    const hang = this.renderConfig.hairHang;
    if (hang === undefined) {
      const weight = Math.min(1, below / (2 * this.hangSpan));
      this.tmpX += below * this.fSinHeadRoll * weight * 0.58;
      this.tmpY += below * (1 - this.fCosHeadRoll) * weight * 0.58;
      return;
    }
    // Turn the hanging length back by the head's own tilt about the head pivot: shifting it
    // sideways alone leaves hair fanned out to the sides sweeping up and down like a board.
    // The body's own lean stays, so hair lying on the back goes with the torso. The bend is
    // spread over a long stretch, so a coarse hair mesh does not show it as a kink.
    const weight = Math.min(1, below / (4 * this.hangSpan));
    const w = weight * weight * (3 - 2 * weight) * hang;
    this.rotate2DInPlace(
      this.tmpX,
      this.tmpY,
      this.fLiveHeadPivotX,
      this.fLiveHeadPivotY,
      -this.fHeadOwnRoll * w
    );
  }

  /**
   * render.frontHairUnified: bangs and side locks as one head of hair. Every point moves by the
   * same function of its height (one sway, one depth), so where a side lock meets the bangs
   * both layers move together and nothing slides or doubles.
   */
  private frontHairInPlace(
    x: number,
    y: number,
    bx0: number,
    by0: number,
    anchors: UnifiedRigAnchors,
    p: ParamValues,
    /** strandGroup: canvas x of the piece's centre, whose turn the whole piece takes. */
    groupX = NaN
  ): void {
    // The roots ride the head; the swing builds through the middle of the hair to its ends. The
    // fringe is short and keeps to its own small swing; toward the side locks it hands over to
    // theirs by where a point lies, so overlapping layers stay together. The outer hair of a
    // lock swings a little wider than the hair against the face.
    const onL = bx0 > anchors.bangsCx ? anchors.hasSideHairL : !anchors.hasSideHairR;
    const lockTop = onL ? anchors.sideHairLTopY : anchors.sideHairRTopY;
    const lockH = onL ? anchors.sideHairLH : anchors.sideHairRH;
    const t = Math.max(0, Math.min(1, (by0 - lockTop) / lockH));
    const tf = anchors.hasBangsBounds
      ? Math.max(0, Math.min(1, (by0 - anchors.bangsTopY) / anchors.bangsH))
      : t;
    const off = anchors.hasBangsBounds ? Math.abs(bx0 - anchors.bangsCx) / anchors.bangsHalfW : 1.2;
    const e0 = Math.max(0, Math.min(1, (off - 0.45) / 0.75));
    const beside = e0 * e0 * (3 - 2 * e0);
    const rise = Math.min(1, t / 0.7);
    const wide = 1 + 0.3 * Math.max(0, Math.min(1, off - 1));
    const lockX =
      (p.ParamHairSide1 * 11 * rise * rise * (3 - 2 * rise) + p.ParamHairSide2 * 22 * t * t) * wide;
    const fringeX = p.ParamHairFront * 9 * Math.pow(tf, 1.6);
    const swayX = fringeX + (lockX - fringeX) * beside;
    const liftY = -Math.abs(p.ParamHairSide2) * 5 * t * t * beside;
    const hx = x + swayX,
      hy = y + liftY;
    const rootW = hairRootWeight(anchors.hairRoots, by0, t);
    if (!this.skull.active || !anchors.hasBangsBounds) {
      this.applyHairTransformInPlace(hx, hy, rootW, 0.82, 0.8, 0.05);
      this.relaxHairInPlace(by0);
      return;
    }
    // Straight strands on the arc-face turn. Above the fringe's tips each point moves by a
    // straight blend from the crown seat (roots pinned under the hat, rigging spec: the roots
    // on top of the head do not move) to the turn the column takes at the tips, so a straight
    // strand stays straight and only swings about its root; the tips carry the near side
    // spreading and the far side drawing in. Below the tips (the side locks' lengths) each
    // point follows the head surface where it lies, which meets the blend at the tips.
    const yRef = anchors.bangsTopY + 0.8 * anchors.bangsH;
    let k = 1;
    const pin = this.renderConfig.hairRootPin;
    if (pin) k = Math.max(0, (by0 - pin.at[1]) / Math.max(1, yRef - pin.at[1]));
    const fringe = groupX === groupX;
    // A fringe strand runs on straight to its tip; the long side locks turn to the cheek.
    if (by0 >= yRef && !fringe) {
      this.frontFieldInPlace(hx, hy, bx0, rootW, anchors);
    } else {
      this.frontFieldInPlace(hx, yRef, bx0, rootW, anchors);
      const refX = this.tmpX - hx,
        refY = this.tmpY - yRef;
      let rootX = refX,
        rootY = refY;
      if (pin) {
        this.crownSeatInPlace(hx, hy, pin);
        rootX = this.tmpX - hx;
        rootY = this.tmpY - hy;
      }
      this.tmpX = hx + rootX + (refX - rootX) * k;
      this.tmpY = hy + rootY + (refY - rootY) * k;
    }
    if (groupX === groupX && this.poseSpan) {
      // Strand groups lie on the curve of the head: the middle piece stands furthest forward
      // and leads the turn, the pieces either side lie further back and lag by their distance
      // from the middle. So the near-side piece opens away from the middle and the far-side
      // piece closes in under it (rigging spec: near side spreads, far side gathers). Nothing
      // at the roots, the full lag at the tips.
      const lag = Math.min(1, Math.abs(groupX - anchors.bangsCx) / anchors.bangsHalfW);
      this.tmpX -= STRAND_GROUP_LAG * this.poseSpan * this.fAx * lag * Math.min(1, k);
    }
    if (this.poseSpan) this.clearEyesInPlace(bx0, by0, beside, fringe ? Math.min(1, k) : 0, wide);
    this.relaxHairInPlace(by0);
  }

  /**
   * The front hair's turn at a point: the front of a dome over the fringe, the side of the
   * head toward the side locks, chosen by where the point lies (not by its layer), so where a
   * side lock overlaps the fringe both move alike.
   */
  private frontFieldInPlace(
    x: number,
    y: number,
    bx0: number,
    rootW: number,
    anchors: UnifiedRigAnchors
  ): void {
    const role = this.skullRole;
    this.skullRole = Role.HAIR_SIDE;
    this.applyHairTransformInPlace(x, y, rootW, 0.82, 0.8, 0.05);
    const sx = this.tmpX,
      sy = this.tmpY;
    this.skullRole = Role.HAIR_BANGS;
    this.applyHairTransformInPlace(x, y, rootW, 0.82, 0.8, 0.05);
    this.skullRole = role;
    const e = Math.max(
      0,
      Math.min(1, (Math.abs(bx0 - anchors.bangsCx) / anchors.bangsHalfW - 0.45) / 0.75)
    );
    const side = e * e * (3 - 2 * e);
    this.tmpX += (sx - this.tmpX) * side;
    this.tmpY += (sy - this.tmpY) * side;
  }

  /** render.hairRootPin: where a point riding rigidly with the crown seat goes (tmpX, tmpY). */
  private crownSeatInPlace(
    x: number,
    y: number,
    pin: NonNullable<CharacterRenderConfig['hairRootPin']>
  ): void {
    const role = this.skullRole;
    this.skull.anchorAt(pin.at[0], pin.at[1], 0, false);
    this.skullRole = HEAD_ANCHOR_ROLE[pin.kind];
    this.applyHeadTransformInPlace(x, y, 0, 0, 0);
    this.skull.clearAnchor();
    this.skullRole = role;
  }

  /**
   * Casts the live silhouettes of `casters` onto `receivers`, clipped to them, as a soft shadow:
   * a ring of taps `soft` px wide, each pixel darkened once however many casters and taps
   * cover it. `offset` gives each caster's offset (false: it casts nothing).
   */
  private drawCastShadow(
    receivers: readonly LoadedPart[],
    casters: readonly LoadedPart[],
    alpha: number,
    soft: number,
    color: readonly [number, number, number],
    offset: (caster: LoadedPart, out: [number, number]) => boolean
  ): void {
    const gl = this.gl;
    const off: [number, number] = [0, 0];
    this.setStencilTest(true);
    gl.uniform3f(this.uShadowCol, color[0], color[1], color[2]);
    const taps = soft > 0 ? BACK_SHADOW_TAPS : BACK_SHADOW_CENTER;
    for (let ti = 0; ti < taps.length; ti += 3) {
      const tx = taps[ti] * soft;
      const ty = taps[ti + 1] * soft;
      const ta = alpha * taps[ti + 2];
      gl.clear(gl.STENCIL_BUFFER_BIT);
      this.setColorMask(false);
      gl.stencilFunc(gl.ALWAYS, 1, 0xff);
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
      for (const receiver of receivers)
        if (receiver.meta.visible) this.drawPartMesh(receiver, 1, 0, 0, 0, 2);
      this.setColorMask(true);
      gl.stencilFunc(gl.EQUAL, 1, 0xff);
      // Each pixel takes the shadow once (the stencil steps past it), so overlapping casters
      // and the soft-edge taps do not stack into darker bands.
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR);
      for (const caster of casters) {
        const a = caster.meta.visible ? caster.liveOpacity : 0;
        if (a <= 0.002 || !offset(caster, off)) continue;
        this.drawPartMesh(caster, ta * a, 0, 0, 0, 3, off[0] + tx, off[1] + ty);
      }
    }
    gl.uniform3f(this.uShadowCol, ...FRINGE_SHADOW_COLOR);
    this.setStencilTest(false);
  }

  /**
   * Keeps front hair off the eyes. At rest the art decides how the hair frames them; when the
   * head turns the eyes travel further than the hair beside them, and a swinging lock adds to
   * it. So a lock level with an eye is eased outward by whatever it has gained on the eye's
   * outer corner, plus a little more on a turn, and fringe tips are lifted by whatever they
   * have dropped toward the lashes. Above and below the eye the push fades out along the strand.
   */
  private clearEyesInPlace(
    bx0: number,
    by0: number,
    beside: number,
    tips: number,
    wide: number
  ): void {
    const g = this.eyeGuard;
    if (!g.ready) this.readyEyeGuard();
    if (!g.ready) return;
    const side = bx0 > g.midX ? 0 : 1,
      out = side ? -1 : 1;
    const hx = this.tmpX,
      hy = this.tmpY,
      c = this.fCosHeadRoll,
      s = this.fSinHeadRoll;
    const relX = (hx - g.liveX[side]) * c + (hy - g.liveY[side]) * s;
    let px = 0,
      py = 0;
    if (beside > 0) {
      // The eye turning away narrows, so the same overlap would hide more of it: the overlap the
      // art has at rest shrinks with the eye, and opens further the more the head is turned.
      const turn = Math.min(1, Math.abs(this.fAx) * 1.3);
      const a = out * (bx0 - g.restX[side]);
      const want =
        (a < 0 ? a * g.width[side] * (1 - 0.75 * turn) : a * (1 - 0.45 * turn)) +
        EYE_CLEAR_TURN * this.poseSpan * turn;
      const gained = want - out * relX;
      const d = Math.abs(by0 - g.restY[side]) / this.poseSpan;
      const near = Math.max(0, Math.min(1, (1.15 - d) / 0.8));
      if (gained > 0)
        px = out * gained * near * near * (3 - 2 * near) * beside * (1 - (wide - 1) * 1.6);
    }
    if (tips > 0) {
      // How far the tip has come down on the lashes, passing smoothly from one eye to the other.
      const drop = (k: number) =>
        -(hx - g.liveX[k]) * s + (hy - g.liveY[k]) * c - (by0 - g.restY[k]);
      const m = Math.max(0, Math.min(1, (bx0 - g.restX[1]) / (g.restX[0] - g.restX[1])));
      const left = drop(1),
        dropped = left + (drop(0) - left) * m * m * (3 - 2 * m);
      if (dropped > 0) py = -dropped * tips * tips * (1 - beside);
    }
    this.tmpX = hx + px * c - py * s;
    this.tmpY = hy + px * s + py * c;
  }

  /** Where the outer corners of the two eyes are this frame (0: the eye on the right of the canvas). */
  private readonly eyeGuard = {
    ready: false,
    midX: 0,
    restX: [0, 0],
    restY: [0, 0],
    liveX: [0, 0],
    liveY: [0, 0],
    width: [1, 1],
  };

  private readyEyeGuard(): void {
    const g = this.eyeGuard,
      l = this.partMap.get('eye_L_lashes_upper')?.meta.bounds,
      r = this.partMap.get('eye_R_lashes_upper')?.meta.bounds;
    if (!l || !r) return;
    const keepX = this.tmpX,
      keepY = this.tmpY,
      role = this.skullRole;
    g.midX = (l.x + l.w + r.x) / 2;
    this.skullRole = Role.EYE_LASHES_UPPER;
    for (const [k, x, y, inner] of [
      [0, l.x + l.w, l.y + l.h * 0.6, l.x],
      [1, r.x, r.y + r.h * 0.6, r.x + r.w],
    ] as const) {
      this.applyHeadTransformInPlace(inner, y, 0.72, 0.68, 0.05, true);
      const ix = this.tmpX,
        iy = this.tmpY;
      this.applyHeadTransformInPlace(x, y, 0.72, 0.68, 0.05, true);
      g.width[k] = Math.min(
        1,
        Math.hypot(this.tmpX - ix, this.tmpY - iy) / Math.max(1, Math.abs(x - inner))
      );
      g.restX[k] = x;
      g.restY[k] = y;
      g.liveX[k] = this.tmpX;
      g.liveY[k] = this.tmpY;
    }
    this.skullRole = role;
    this.tmpX = keepX;
    this.tmpY = keepY;
    g.ready = true;
  }

  /** Sideways swing of the inner back hair at a rest height: none at the nape, most at its ends. */
  private innerBackSway(restY: number, p: ParamValues): number {
    if (!this.poseSpan) return 0;
    const t = Math.max(0, Math.min(1, (restY - this.fNeckBase0Y) / (2.5 * this.poseSpan)));
    return p.ParamHairBack1 * 6 * t * t * (3 - 2 * t) + p.ParamHairBack2 * 9 * t * t;
  }

  /** render.backHairGlobe weights for the back hair's vertices, traced once from its alpha. */
  private globeWeights(part: LoadedPart): Float32Array | null {
    const globe = this.renderConfig.backHairGlobe;
    if (!globe || !part.alpha) return null;
    if (part.globeW) return part.globeW;
    // Distance in from the outermost hair on each row, so the gaps between hanging strands
    // do not count as outline: every strand inside the mass turns as one sheet.
    const { w: aw, h: ah, data } = part.alpha;
    const b = part.meta.bounds;
    const left = new Float32Array(ah).fill(NaN),
      right = new Float32Array(ah).fill(NaN);
    for (let j = 0; j < ah; j++) {
      for (let i = 0; i < aw; i++)
        if (data[j * aw + i] > 127) {
          left[j] = i;
          break;
        }
      for (let i = aw - 1; i >= 0; i--)
        if (data[j * aw + i] > 127) {
          right[j] = i;
          break;
        }
    }
    // Smooth the edges down the rows: a strand tip ending must not step the weights.
    const span = Math.max(1, Math.round((ah * 24) / b.h));
    const edge = (arr: Float32Array, j: number): number => {
      let s = 0,
        n = 0;
      for (let k = Math.max(0, j - span); k <= Math.min(ah - 1, j + span); k++)
        if (arr[k] === arr[k]) {
          s += arr[k];
          n++;
        }
      return n ? s / n : NaN;
    };
    const verts = part.basePositions;
    const out = new Float32Array(verts.length / 2);
    for (let k = 0; k < out.length; k++) {
      const j = Math.max(0, Math.min(ah - 1, Math.round(((verts[k * 2 + 1] - b.y) / b.h) * ah)));
      const l = edge(left, j),
        r = edge(right, j);
      if (l !== l || r !== r) {
        out[k] = 0;
        continue;
      }
      const xi = ((verts[k * 2] - b.x) / b.w) * aw;
      const d = (Math.min(xi - l, r - xi) * b.w) / aw;
      const t = Math.max(0, Math.min(1, d / globe.rim));
      out[k] = t * t * (3 - 2 * t);
    }
    part.globeW = out;
    return out;
  }

  private applyHairTransformInPlace(
    x: number,
    y: number,
    rootWeight: number,
    depthX: number,
    depthY: number,
    perspective: number
  ): void {
    this.applyHeadTransformInPlace(
      x,
      y,
      depthX + (CROWN_DEPTH_X - depthX) * rootWeight,
      depthY + (CROWN_DEPTH_Y - depthY) * rootWeight,
      perspective + (CROWN_PERSPECTIVE - perspective) * rootWeight
    );
  }

  private applyNeckDeformInPlace(xIn: number, yIn: number): void {
    const neckT = Math.max(0, Math.min(1.4, (this.fNeckCollarY - yIn) / this.fNeckSpan));
    if (neckT <= 0.0001) {
      this.evalBodyPointInPlace(xIn, yIn, 1.0, true);
      return;
    }
    const clampedT = neckT < 1 ? neckT : 1;
    const smoothW = clampedT * clampedT * (3 - 2 * clampedT);
    const overTab = neckT > 1 ? neckT - 1 : 0;

    let lx = xIn - this.fNeckBase0X;
    let ly = yIn - this.fNeckBase0Y;
    lx *= 1 - overTab * (0.14 + Math.abs(this.fAx) * 0.16);
    const flareUp = this.manifest?.faceTurn?.shape?.neckFlareUp ?? 0;
    if (flareUp && this.fAy > 0) {
      // Looking up, the underside of the jaw shows: the top of the neck widens toward
      // the jaw instead of meeting it as a narrow column.
      const top = neckT < 1 ? neckT : 1;
      lx *= 1 + flareUp * this.fAy * top * top;
    }
    ly *= 1 + this.fAy * 0.14 * clampedT;
    lx += this.fNeckFollowX * smoothW;

    const localBend = this.fNeckRoll * smoothW + this.fAzRad * 0.36 * overTab;
    this.rotate2DInPlace(lx, ly, 0, 0, localBend);
    const bxLocal = this.tmpX;
    const byLocal = this.tmpY;

    this.rotate2DInPlace(
      bxLocal,
      byLocal,
      0,
      0,
      this.fLiveBodyRollAtNeck * (1 - this.fNeckUpright * smoothW)
    );
    this.tmpX += this.fLiveNeckBaseX;
    this.tmpY += this.fLiveNeckBaseY + this.fNeckPitchY * smoothW;
    if (this.skull.active && !this.neckJoin) {
      // Carry the hidden upper neck beneath the jaw, pinning the collar.
      const overlap = Math.max(0, Math.min(1, (this.fNeckCollarY - yIn) / (this.poseSpan * 0.72)));
      const bend =
        Math.abs(this.fAx) * 0.1 + Math.max(0, this.fAy) * 0.24 + Math.abs(this.fAzRad) * 0.09;
      this.tmpX += overlap * this.fAx * this.poseSpan * 0.115;
      this.tmpY -= overlap * bend * this.poseSpan;
    }
    if (this.fCollarPinned && smoothW < 1) {
      // Toward the collar the neck hands over to the body, so the collar's top edge moves
      // with the chest and only the skin between it and the jaw stretches.
      const nx = this.tmpX,
        ny = this.tmpY;
      this.evalBodyPointInPlace(xIn, yIn, 1.0, true);
      this.tmpX += (nx - this.tmpX) * smoothW;
      this.tmpY += (ny - this.tmpY) * smoothW;
    }
  }

  /**
   * Computes all frame-constant FK pivots, expression scalars, and shared 4x4 Bezier warp grids
   * ONCE per frame instead of 117x per frame — zero closures, zero allocations.
   */
  private prepareFrameKinematics(
    p: ParamValues,
    manifest: RigManifest,
    anchors: UnifiedRigAnchors,
    timeSec: number,
    turnOn: boolean
  ): void {
    const W = manifest.canvasWidth;
    const H = manifest.canvasHeight;

    this.fTurnOn = turnOn;
    this.fTimeSec = timeSec;
    this.fAx = p.ParamAngleX / 30;
    this.fAy = p.ParamAngleY / 30;
    // A rig whose deformers turn the head says how much of the built-in parallax to keep on top
    // of them (usually none).
    const parallax =
      turnOn && manifest.head9Axis && this.head9AxisDeformers.length > 0
        ? manifest.head9Axis.parallaxScale
        : 1;
    this.fTurnX = this.fAx * parallax;
    this.fTurnY = this.fAy * parallax;

    for (let di = 0; di < this.head9AxisDeformers.length; di++) {
      const def = this.head9AxisDeformers[di];
      def.active = turnOn && evalKeyformsInto(def.keyforms, p, def.liveDx, def.liveDy);
      if (def.rotation) {
        if (turnOn) evalKeyformsRotationInto(def.keyforms, p, def.rot);
        else {
          def.rot[0] = 0;
          def.rot[1] = 1;
        }
      }
      if (turnOn) {
        // Blend layers: weighted differences on top of the main keyforms.
        for (let bi = 0; bi < def.blends.length; bi++) {
          const b = def.blends[bi];
          if (evalKeyformsInto(b, p, def.blendDx, def.blendDy)) {
            for (let k = 0; k < def.liveDx.length; k++) {
              def.liveDx[k] += def.blendDx[k];
              def.liveDy[k] += def.blendDy[k];
            }
            def.active = true;
          }
          if (def.rotation) {
            evalKeyformsRotationInto(b, p, def.blendRot);
            def.rot[0] += def.blendRot[0];
            def.rot[1] += def.blendRot[1] - 1;
          }
        }
      }
      if (def.rotation && (def.rot[0] !== 0 || def.rot[1] !== 1)) def.active = true;
      // Nesting: parents come first, so each deformer reads its parent's final shape.
      let srcDx: ArrayLike<number> = def.liveDx;
      let srcDy: ArrayLike<number> = def.liveDy;
      if (def.sampleDx && def.sampleDy) {
        for (let k = 0; k < 16; k++) {
          evalCubicWarpDeltaInto(
            (k % 4) / 3,
            Math.floor(k / 4) / 3,
            def.liveDx,
            def.liveDy,
            this.warpOut
          );
          def.sampleDx[k] = this.warpOut[0];
          def.sampleDy[k] = this.warpOut[1];
        }
        srcDx = def.sampleDx;
        srcDy = def.sampleDy;
      }
      updateHead9AxisDeformerState(
        this.head9AxisStates,
        di,
        srcDx,
        srcDy,
        def.rot[0],
        def.rot[1],
        this.h9MapOut
      );
    }
    this.fAzRad = (p.ParamAngleZ * Math.PI) / 180;
    this.fBx = p.ParamBodyAngleX / 15;
    this.fBy = p.ParamBodyAngleY / 10;
    this.fBzRad = (p.ParamBodyAngleZ * Math.PI) / 180;
    this.fBreath = p.ParamBreath;

    this.fBodyPivotX = W * 0.5;
    this.fBodyPivotY = H * 0.88;
    this.fNeckBase0X = anchors.neckBase0X;
    this.fNeckBase0Y = anchors.neckBase0Y;
    const collarTop = this.renderConfig.collarTop;
    this.fCollarPinned = collarTop !== undefined;
    this.fLashBend = this.renderConfig.lashBend === true;
    this.fMouthLine = this.renderConfig.mouthLine === true;
    this.fChestTopY = anchors.neckBase0Y + 8;
    this.fNeckCollarY = collarTop !== undefined ? collarTop * H : this.fChestTopY;
    this.fHeadBase0X = anchors.headBase0X;
    this.fHeadBase0Y = anchors.headBase0Y;
    this.fNeckSpan = Math.max(24, this.fNeckCollarY - this.fHeadBase0Y);
    this.fUpperSpan = Math.max(1, this.fBodyPivotY - this.fHeadBase0Y);
    this.bodyShift.set(
      p.ParamBodyPosX,
      p.ParamBodyPosY,
      p.ParamBodyPosZ,
      W,
      H,
      this.fBodyPivotX,
      this.fBodyPivotY,
      this.fNeckBase0Y,
      this.fUpperSpan
    );

    const eyeSpan = Math.max(
      40,
      Math.min(
        120,
        Math.hypot(
          manifest.eyeLCenter[0] - manifest.eyeRCenter[0],
          manifest.eyeLCenter[1] - manifest.eyeRCenter[1]
        )
      )
    );
    this.poseSpan = manifest.faceTurn ? eyeSpan : 0;
    // Long hair hangs on every rig unless explicitly disabled via render.hairHang === 0.
    this.hangSpan = this.renderConfig.hairHang === 0 ? 0 : eyeSpan;
    // Leave room for tracking sources that already drive the body channels.
    this.neckJoin = manifest.faceTurn?.neckJoin;
    this.skull.prepare(manifest, this.poseSpan, this.fTurnX, this.fTurnY);
    this.skull.profile = this.faceProfileFor(manifest);
    this.shoulderLift =
      this.poseSpan *
      0.06 *
      this.fAy *
      (1 - 0.65 * Math.min(1, Math.abs(this.fBy))) *
      (this.renderConfig.shoulderLift ?? 1);
    // The face slides toward the turn on its own; the shoulders stay where they are.
    this.skull.pivotU = this.poseSpan ? 0.075 * this.fTurnX : 0;
    this.shoulderSlope = this.fAzRad * 0.135 * (1 - Math.min(1, Math.abs(this.fBzRad) * 4));

    // 1. Live Neck Base & Body Roll
    this.evalBodyPointInPlace(this.fNeckBase0X, this.fNeckBase0Y, 1.0, true);
    this.fLiveNeckBaseX = this.tmpX;
    this.fLiveNeckBaseY = this.tmpY;
    const neckBaseUWRaw = (this.fBodyPivotY - this.fNeckBase0Y) / this.fUpperSpan;
    const neckBaseUW = neckBaseUWRaw < 0 ? 0 : neckBaseUWRaw > 1.05 ? 1.05 : neckBaseUWRaw;
    const neckRollW = 0.32 + 0.68 * neckBaseUW;
    this.fLiveBodyRollAtNeck =
      this.fBzRad * 0.52 * (neckRollW < 1 ? neckRollW : 1) * (this.poseSpan ? BODY_ROLL_SWING : 1);
    // A leaning body carries the head along but does not tip it: the neck bends back
    // so the head stays upright, and only the head's own tilt rolls it.
    this.fNeckUpright = this.poseSpan ? 1 : 0;
    const bodyRollAtHead = this.fLiveBodyRollAtNeck * (1 - this.fNeckUpright);

    // 2. Live Head Joint at top of neck (0.00px disconnect!)
    this.fNeckRoll = this.fAzRad * 0.32;
    this.fNeckFollowX = this.fAx * (this.skull.active ? this.poseSpan * 0.035 : 6.5);
    this.skull.neckU = this.poseSpan ? this.fNeckFollowX / this.poseSpan : 0;
    const neckUp = manifest.faceTurn?.shape?.neckUp ?? 0;
    const neckLenScale =
      1 + this.fAy * (this.skull.active ? 0.08 : 0.14) + neckUp * Math.max(0, this.fAy);
    const neckVecX = this.fHeadBase0X - this.fNeckBase0X + this.fNeckFollowX;
    const neckVecY = (this.fHeadBase0Y - this.fNeckBase0Y) * neckLenScale;
    // Looking up lifts the shoulders and lengthens the neck; both raise the head's pivot.
    this.skull.neckV = this.poseSpan
      ? ((this.fHeadBase0Y - this.fNeckBase0Y) * (neckLenScale - 1) - this.shoulderLift) /
        this.poseSpan
      : 0;
    this.rotate2DInPlace(
      this.fLiveNeckBaseX + neckVecX,
      this.fLiveNeckBaseY + neckVecY,
      this.fLiveNeckBaseX,
      this.fLiveNeckBaseY,
      bodyRollAtHead + this.fNeckRoll
    );
    this.fNeckPitchY = this.poseSpan * BODY_PITCH_NECK * this.fBy;
    this.fLiveHeadPivotX = this.tmpX;
    this.fLiveHeadPivotY = this.tmpY + this.fNeckPitchY;
    const totalHeadRoll = bodyRollAtHead + this.fAzRad * (this.poseSpan ? 0.65 : 0.78);
    this.fCosHeadRoll = Math.cos(totalHeadRoll);
    this.fSinHeadRoll = Math.sin(totalHeadRoll);
    this.fHeadOwnRoll = totalHeadRoll - bodyRollAtHead;

    // 3. Shared expression scalars
    this.fOpenL = Math.max(0, Math.min(1.25, p.ParamEyeLOpen));
    this.fOpenR = Math.max(0, Math.min(1.25, p.ParamEyeROpen));
    this.fSmileL = Math.max(0, Math.min(1, p.ParamEyeLSmile));
    this.fSmileR = Math.max(0, Math.min(1, p.ParamEyeRSmile));
    // Each eye looks where both look, plus (left) or minus (right) the difference between them.
    this.look[0] = eyeGaze(p.ParamEyeBallX, p.ParamEyeBallDiffX, true);
    this.look[1] = eyeGaze(p.ParamEyeBallY, p.ParamEyeBallDiffY, true);
    this.look[2] = eyeGaze(p.ParamEyeBallX, p.ParamEyeBallDiffX, false);
    this.look[3] = eyeGaze(p.ParamEyeBallY, p.ParamEyeBallDiffY, false);
    this.fStarry = Math.max(0, Math.min(1, p.ParamEyeStarry));
    // A tongue on its way out parts the lips unless a dedicated mouth_tongue_out layer supports closed blep.
    const hasVisibleTongueOut = this.layers.tongueOut.some((part) => ownAlpha(part) > 0);
    this.tongue.set(p.ParamMouthTongueOut, hasVisibleTongueOut);
    this.fMouthOpen = Math.max(unit01(p.ParamMouthOpenY), this.tongue.mouthOpenFloor);
    this.fMouthForm = Math.max(-1, Math.min(1, p.ParamMouthForm));
    this.fMouthFunnel = Math.max(0, Math.min(1, p.ParamMouthFunnel));
    this.fMouthPucker = Math.max(0, Math.min(1, p.ParamMouthPucker));
    this.fMouthX = Math.max(-1, Math.min(1, p.ParamMouthX));
    this.fine.set(
      this.fMouthOpen,
      this.fMouthFunnel,
      this.fMouthPucker,
      p.ParamMouthPress,
      p.ParamMouthShrug,
      p.ParamMouthUpperUp,
      p.ParamMouthLowerDown
    );
    this.fSneer = unit01(p.ParamNoseSneer);
    this.fCheekPuff = Math.max(0, Math.min(1, p.ParamCheekPuff));

    this.fSmileClosedL =
      this.fSmileL > 0.76 && this.fOpenL < 0.45 ? (this.fSmileL - 0.76) / 0.24 : 0;
    this.fSmileClosedR =
      this.fSmileR > 0.76 && this.fOpenR < 0.45 ? (this.fSmileR - 0.76) / 0.24 : 0;
    this.fClosedFactorL = Math.max(
      this.fOpenL < 0.32 ? (0.32 - this.fOpenL) / 0.32 : 0,
      this.fSmileClosedL
    );
    this.fClosedFactorR = Math.max(
      this.fOpenR < 0.32 ? (0.32 - this.fOpenR) / 0.32 : 0,
      this.fSmileClosedR
    );

    const openT = smoothstep01(0.1, 0.16, this.fMouthOpen);
    this.fOpenAlpha = openT;
    this.fClosedMouthAlpha = 1 - openT;
    const poutDriver = Math.max(this.fMouthPucker, this.fMouthFunnel);
    const hasVisiblePout = this.layers.pout.some((part) => ownAlpha(part) > 0);
    // The pout gives way as the tongue comes out, and stays 0 when the rig has no visible mouth_pout layer.
    this.fPoutBlend = computePoutBlend(poutDriver, this.tongue.poutKeep, hasVisiblePout);
    this.fCavityShown = mouthCavityDrawn(
      this.layers.cavity,
      ownAlpha,
      this.fOpenAlpha,
      this.fPoutBlend
    );
    this.tongue.plan(
      this.layers.cavity,
      this.layers.tongue,
      this.layers.tongueOut,
      ownAlpha,
      liveAlpha
    );
    this.fMouthScaleX = computeMouthScaleX(
      this.fMouthForm,
      this.fMouthFunnel,
      this.fMouthPucker,
      this.fine.weigh(-0.14, -0.1, 0.08, 0.06),
      hasVisiblePout
    );
    this.fMouthScaleY = this.fine.heightScale;
    this.fMouthShiftX = this.fMouthX * 7.5;
    this.fTailTravelActive = Math.abs(p.ParamTailSway) > 0.002;

    // Bust field (amplitudes in px, scaled by the rig's own amount)
    const bust = manifest.bust;
    const bustX = p.ParamBustX || 0;
    const bustY = p.ParamBustY || 0;
    if (bust && bust.amount > 0 && Math.abs(bustX) + Math.abs(bustY) > 1e-4) {
      // Capped so the displacement gradient stays < 1 (no triangle fold-over).
      const amt = Math.min(1.5, bust.amount);
      this.fBustActive = true;
      this.fBustLX = bust.left[0];
      this.fBustLY = bust.left[1];
      this.fBustRX = bust.right[0];
      this.fBustRY = bust.right[1];
      this.fBustRx = bust.radius[0];
      this.fBustRy = bust.radius[1];
      this.fBustInvRx = 1 / bust.radius[0];
      this.fBustInvRy = 1 / bust.radius[1];
      this.fBustDX = bustX * bust.radius[0] * 0.2 * amt;
      this.fBustDY = bustY * bust.radius[1] * 0.26 * amt;
      this.fBustSquash = bustY * 0.09 * amt;
    } else {
      this.fBustActive = false;
    }

    // 4. Shared 4x4 Bezier Warp Grids (computed once per deformed frame)
    this.faceWarpDx.fill(0);
    this.faceWarpDy.fill(0);
    const puffX = this.fCheekPuff * 12.0;
    const jawDrop = this.fMouthOpen * 5.8 + this.fine.weigh(0, -2.2, 0, 2.4);
    // A wrinkled nose or a lifted upper lip draws the middle of the face up a little.
    const midFaceLift = 0 - this.fSneer * 2.0 - this.fine.weigh(0, 0, 1.1, 0);
    const turnCheek = this.skull.active ? 0 : this.fTurnX * 6.2;
    this.faceWarpDx[8] = -puffX + turnCheek * 0.65;
    this.faceWarpDx[9] = -puffX * 0.3 + turnCheek;
    this.faceWarpDx[10] = puffX * 0.3 + turnCheek;
    this.faceWarpDx[11] = puffX + turnCheek * 0.65;
    this.faceWarpDy[8] = this.fCheekPuff * 2.5;
    this.faceWarpDy[9] = this.faceWarpDy[10] = midFaceLift;
    this.faceWarpDy[11] = this.fCheekPuff * 2.5;
    this.faceWarpDx[12] = -puffX * 0.4 + turnCheek * 0.22;
    this.faceWarpDx[13] = turnCheek * 0.18;
    this.faceWarpDx[14] = turnCheek * 0.18;
    this.faceWarpDx[15] = puffX * 0.4 + turnCheek * 0.22;
    this.faceWarpDy[13] = jawDrop;
    this.faceWarpDy[14] = jawDrop;

    this.backHairWarpDx.fill(0);
    this.backHairWarpDy.fill(0);
    const s1 = p.ParamHairBack1 * 19;
    const s2 = p.ParamHairBack2 * 36;
    const breathSpread = this.fBreath * 5.2;
    for (let c = 0; c < 4; c++) {
      const side = (c - 1.5) / 1.5;
      this.backHairWarpDx[4 + c] = s1 * 0.5;
      this.backHairWarpDx[8 + c] = s1 * 0.95 + side * breathSpread * 0.5;
      this.backHairWarpDx[12 + c] = s2 + side * breathSpread;
      this.backHairWarpDy[8 + c] = -Math.abs(s1) * 0.14;
      this.backHairWarpDy[12 + c] = -Math.abs(s2) * 0.19;
    }

    for (const strand of this.layers.strands) {
      strand.update(
        [p.ParamHairBack1, p.ParamHairBack2],
        [p.ParamHairBackOut1 ?? 0, p.ParamHairBackOut2 ?? 0],
        this.innerBackSway(strand.spec.path[0][1], p),
        this.xy
      );
    }
    this.eyeGuard.ready = false;

    this.skirtWarpDx.fill(0);
    this.skirtWarpDy.fill(0);
    const sway1 = p.ParamSkirtSway * 16;
    const sway2 = p.ParamSkirtSway * 34;
    const flare = Math.abs(p.ParamSkirtSway) * 15 + this.fBreath * 4.0;
    for (let c = 0; c < 4; c++) {
      const side = (c - 1.5) / 1.5;
      this.skirtWarpDx[4 + c] = sway1 * 0.45 + side * flare * 0.25;
      this.skirtWarpDx[8 + c] = sway1 * 0.95 + side * flare * 0.65;
      this.skirtWarpDx[12 + c] = sway2 + side * flare;
      this.skirtWarpDy[8 + c] = -Math.abs(sway1) * 0.12 - side * p.ParamSkirtSway * 3.5;
      this.skirtWarpDy[12 + c] = -Math.abs(sway2) * 0.18 - side * p.ParamSkirtSway * 6.0;
    }
  }

  private readonly gripTarget = new Float32Array(2);
  private readonly gripSelf = new Float32Array(2);
  private readonly glueEntries: Array<Parameters<typeof applyGlues>[0][number]> = [];

  /**
   * Rig-declared grip bindings (`grip: { part, at }`): after every part has been deformed this
   * frame, pull each gripping part so its `at` point lands exactly where the same rest-pose point
   * of the target part now is (e.g. a hand holding up a skirt follows the skirt sway).
   */
  private applyGlue(params: ParamValues): void {
    if (this.glues.length === 0) return;
    const entries = this.glueEntries;
    entries.length = 0;
    for (const g of this.glues) {
      if (!g.a.meta.visible || !g.b.meta.visible || !g.pairs.length) continue;
      const strength = glueStrengthAt(g.spec.strength, params as unknown as Record<string, number>);
      if (!(strength > 0)) continue;
      entries.push({
        a: { rest: g.a.basePositions, live: g.a.deformedPositions },
        b: { rest: g.b.basePositions, live: g.b.deformedPositions },
        pairs: g.pairs,
        weight: g.spec.weight,
        strength,
      });
      g.a.bufferDirty = g.b.bufferDirty = true;
    }
    if (entries.length) applyGlues(entries);
  }

  /** Vertex pairs of a glue as found at rest ([iA, iB, ...]), or null if it is not loaded. */
  public getGluePairs(glueId: string): readonly number[] | null {
    return this.glues.find((g) => g.spec.id === glueId)?.pairs ?? null;
  }

  private applyGripBindings(): void {
    for (let i = 0; i < this.parts.length; i++) {
      const part = this.parts[i];
      const grip = part.meta.grip;
      if (!grip || !part.meta.visible) continue;
      const target = this.partMap.get(grip.part);
      if (!target || !target.meta.visible) continue;
      const [gx, gy] = grip.at;
      sampleGridInto(target.grid, gx, gy, this.gripTarget);
      sampleGridInto(part.grid, gx, gy, this.gripSelf);
      applyGripOffsetInPlace(
        part.deformedPositions,
        part.basePositions,
        part.rootX,
        part.rootY,
        gx,
        gy,
        this.gripTarget[0] - this.gripSelf[0],
        this.gripTarget[1] - this.gripSelf[1]
      );
      part.bufferDirty = true;
    }
  }

  private deformPart(part: LoadedPart, p: ParamValues, anchors: UnifiedRigAnchors): void {
    const role = part.role;
    const base = part.basePositions;
    // Blend shapes on the part's own vertices move its rest positions before any deformer.
    let restOffset: Float32Array | null = null;
    if (part.vertexBlends) {
      const off = part.vertexOffset!;
      let any = false;
      for (const vb of part.vertexBlends) {
        const [k0, k1, t] = blendSegment(
          vb.keys,
          (p as unknown as Record<string, number>)[vb.param]
        );
        if (k0 === 0 && k1 === 0) continue;
        if (!any) {
          off.fill(0);
          any = true;
        }
        const f0 = vb.forms[k0],
          f1 = vb.forms[k1],
          s0 = 1 - t;
        for (let i = 0; i < off.length; i++) off[i] += s0 * f0[i] + t * f1[i];
      }
      if (any) restOffset = off;
    }
    const dst = part.deformedPositions;
    const uvs = part.uvs;
    const b = part.meta.bounds;

    this.skullRole = role;
    const headAnchor = this.skull.active ? part.meta.headAnchor : undefined;
    if (headAnchor) {
      // Worn on the head and stiff: the whole part takes the head surface's motion at its seat.
      this.skull.anchorAt(headAnchor.at[0], headAnchor.at[1], 0, false);
      this.skullRole = HEAD_ANCHOR_ROLE[headAnchor.kind];
    }
    const ax = this.skull.active ? 0 : this.fAx;
    const axFlat = this.skull.active ? 0 : this.fTurnX;
    const ay = this.fAy;
    const bx = this.fBx;
    const bzRad = this.fBzRad;
    const breath = this.fBreath;
    const openL = this.fOpenL;
    const openR = this.fOpenR;
    const smileL = this.fSmileL;
    const smileR = this.fSmileR;
    const starry = this.fStarry;
    const mouthOpen = this.fMouthOpen;
    const mouthForm = this.fMouthForm;
    const mouthPucker = this.fMouthPucker;
    const mouthX = this.fMouthX;
    const fine = this.fine;
    const sneer = this.fSneer;
    // Used as angles, the sway values turn a hanging part's tip toward screen right when they
    // are positive; y runs down the canvas, so that is a negative rotation.
    const ribbonTurn = -p.ParamRibbonSway;
    const skirtTurn = -p.ParamSkirtSway;
    const cheekPuff = this.fCheekPuff;
    const timeSec = this.fTimeSec;

    let opacity = part.meta.opacity;
    let ledGlow = 0;
    let cheekBlush = 0;
    let sparkleBoost = 0;

    const isLeftPart = part.sideSign >= 0;
    const lookX = this.look[isLeftPart ? 0 : 2];
    const lookY = this.look[isLeftPart ? 1 : 3];
    const ownPupil = isLeftPart ? this.hasIndependentPupilsL : this.hasIndependentPupilsR;
    // With bent lashes a blink closes the eye by itself: only a smile swaps in the closed layer.
    const lashBends = this.fLashBend && this.lidEdges(isLeftPart) !== null;
    const eyeClosedF = lashBends
      ? isLeftPart
        ? this.fSmileClosedL
        : this.fSmileClosedR
      : isLeftPart
        ? this.fClosedFactorL
        : this.fClosedFactorR;

    if (role === Role.EYE_CLOSED) {
      opacity = closedEyeAlpha(part.meta.opacity, eyeClosedF);
    } else if (
      role === Role.EYE_SCLERA ||
      role === Role.EYE_IRIS ||
      role === Role.EYE_PUPIL ||
      role === Role.EYE_HIGHLIGHT_MAIN ||
      role === Role.EYE_HIGHLIGHT_SUB ||
      role === Role.EYE_LASHES_UPPER ||
      role === Role.EYE_LASHES_LOWER ||
      role === Role.EYE_GENERIC
    ) {
      const eyeOpenVal = isLeftPart ? openL : openR;
      // A bent upper lash is the shut eye; the lower lash still fades as the lids meet.
      const bentUpper = lashBends && role === Role.EYE_LASHES_UPPER;
      const closedF =
        lashBends && role === Role.EYE_LASHES_LOWER
          ? isLeftPart
            ? this.fClosedFactorL
            : this.fClosedFactorR
          : eyeClosedF;
      const closeFade =
        eyeOpenVal < 0.16 && !bentUpper ? Math.max(0, (eyeOpenVal - 0.04) / 0.12) : 1;
      opacity *= Math.max(0, 1 - closedF * 1.15) * closeFade;
    } else if (role === Role.EYE_STARRY) {
      const eyeOpenVal = isLeftPart ? openL : openR;
      opacity = starAlpha(part.meta.opacity, starry, eyeClosedF, eyeOpenVal);
    } else if (role === Role.EYE_CREASE) {
      opacity *= Math.max(0.28, 1 - eyeClosedF * 0.7);
    }

    if (role === Role.MOUTH_CLOSED) {
      opacity *= this.fClosedMouthAlpha;
    } else if (role === Role.MOUTH_POUT) {
      opacity *= this.fOpenAlpha * this.fPoutBlend;
    } else if (role === Role.MOUTH_TONGUE || part.cavityTongue) {
      // The inner tongue dims with pressed lips and hands over to the tongue-out layer.
      const clipped = part.meta.clipBy !== undefined && part.meta.clipBy !== '';
      opacity = this.tongue.innerAlpha(
        part.meta.opacity * fine.cavityAlpha,
        this.fOpenAlpha,
        this.fPoutBlend,
        clipped,
        this.fCavityShown
      );
    } else if (role === Role.MOUTH_CAVITY) {
      // The open lips stay solid when pressed; what shows between them dims.
      const dim = part.meta.id.startsWith('mouth_lip_open') ? 1 : fine.cavityAlpha;
      opacity *= this.fOpenAlpha * (1 - this.fPoutBlend) * dim;
    } else if (role === Role.MOUTH_TONGUE_OUT) {
      opacity = this.tongue.outLayerAlpha(
        part.meta.opacity,
        this.fOpenAlpha,
        this.tongue.hasOutLayer
      );
    } else if (role === Role.MOUTH_TEETH) {
      opacity *= this.fOpenAlpha * (1 - this.fPoutBlend) * fine.teethAlpha;
    } else if (role === Role.MOUTH_GENERIC) {
      opacity *= Math.max(0.15, this.fOpenAlpha) * fine.cavityAlpha;
    }

    // Gate cybernetic cat-ear LED glow on explicit part/rig ledGlow capability so organic animal ears never glow.
    if (role === Role.CAT_EAR && (part.meta.ledGlow ?? this.manifest?.capabilities.ledGlow)) {
      ledGlow = Math.max(0, (p.ParamCatEarGlow - 0.45) * 0.95);
    }
    if (role === Role.BUTTERFLY) {
      sparkleBoost = 0.25 + (smileL + smileR) * 0.2 + Math.abs(p.ParamCatEarBounce) * 0.35;
    }
    if (role === Role.FACE_BASE && !part.meta.roleAs) {
      // Avoid double-stacking shader cheek blush on rigs that already provide dedicated blush_L/R parts
      const hasDedicatedBlush = this.partMap.has('blush_L') || this.partMap.has('blush_R');
      cheekBlush = hasDedicatedBlush ? 0 : Math.max(0, p.ParamCheek);
    }
    if (role === Role.BLUSH) {
      opacity *= Math.max(0.15, Math.min(0.88, 0.2 + p.ParamCheek * 0.68));
    }
    if (
      role === Role.EYE_HIGHLIGHT_MAIN ||
      role === Role.EYE_HIGHLIGHT_SUB ||
      role === Role.EYE_STARRY
    ) {
      sparkleBoost = 0.7 + (smileL + smileR) * 0.35 + starry * 0.45;
    } else if (part.isIrisGlow) {
      sparkleBoost = 0.42 + (smileL + smileR) * 0.25 + starry * 0.35;
    } else if (part.isTailGlow) {
      sparkleBoost = 0.22 + Math.abs(p.ParamTailSway) * 0.25;
    }
    if (role === Role.NECK_SHADOW && !this.fCollarPinned) {
      opacity *= Math.max(0.35, Math.min(1.0, 0.72 - ay * 0.35));
    }
    if (part.meta.angleOpacity) {
      // With the head deformers switched off nothing turns the art, so the part stays as at rest.
      opacity *= angleFade(
        part.meta.angleOpacity,
        this.fTurnOn ? p.ParamAngleX : 0,
        this.fTurnOn ? p.ParamAngleY : 0
      );
    }

    const rootX = part.rootX;
    const rootY = part.rootY;
    const boxCx = b.x + b.w * 0.5;
    const boxCy = b.y + b.h * 0.5;
    const strandLag = part.hashPhase * 0.14;
    const tailSpine = selectTailSpine(anchors.tailSpines, part.sideSign);

    // Precompute unified shoulder/fin/headdress/hair parent anchors for zero-seam sub-parts
    const isLeftArm = part.sideSign >= 0;
    const armShX = isLeftArm
      ? anchors.hasArmL
        ? anchors.armLRootX
        : rootX
      : anchors.hasArmR
        ? anchors.armRRootX
        : rootX;
    const armShY = isLeftArm
      ? anchors.hasArmL
        ? anchors.armLRootY
        : rootY
      : anchors.hasArmR
        ? anchors.armRRootY
        : rootY;
    const armTopY = isLeftArm
      ? anchors.hasArmL
        ? anchors.armLTopY
        : b.y
      : anchors.hasArmR
        ? anchors.armRTopY
        : b.y;
    const armH = isLeftArm
      ? anchors.hasArmL
        ? anchors.armLH
        : Math.max(1, b.h)
      : anchors.hasArmR
        ? anchors.armRH
        : Math.max(1, b.h);

    const sideParentRootX = isLeftPart
      ? anchors.hasSideHairL
        ? anchors.sideHairLRootX
        : rootX
      : anchors.hasSideHairR
        ? anchors.sideHairRRootX
        : rootX;
    const sideParentRootY = isLeftPart
      ? anchors.hasSideHairL
        ? anchors.sideHairLRootY
        : rootY
      : anchors.hasSideHairR
        ? anchors.sideHairRRootY
        : rootY;
    const hasSideParent = isLeftPart ? anchors.hasSideHairL : anchors.hasSideHairR;
    const sideParentTopY = isLeftPart
      ? anchors.hasSideHairL
        ? anchors.sideHairLTopY
        : b.y
      : anchors.hasSideHairR
        ? anchors.sideHairRTopY
        : b.y;
    const sideParentH = isLeftPart
      ? anchors.hasSideHairL
        ? anchors.sideHairLH
        : Math.max(1, b.h)
      : anchors.hasSideHairR
        ? anchors.sideHairRH
        : Math.max(1, b.h);

    const finRootX =
      role === Role.HEAD_FIN
        ? isLeftPart
          ? anchors.hasHeadFinL
            ? anchors.headFinLRootX
            : rootX
          : anchors.hasHeadFinR
            ? anchors.headFinRRootX
            : rootX
        : rootX;
    const finRootY =
      role === Role.HEAD_FIN
        ? isLeftPart
          ? anchors.hasHeadFinL
            ? anchors.headFinLRootY
            : rootY
          : anchors.hasHeadFinR
            ? anchors.headFinRRootY
            : rootY
        : rootY;

    const hdRootX = !part.isBowHead && anchors.hasHeaddressBase ? anchors.headdressRootX : rootX;
    const hdRootY = !part.isBowHead && anchors.hasHeaddressBase ? anchors.headdressRootY : rootY;

    const bustSoft = this.fBustActive && part.bustMode === BustMode.SOFT;
    let bustRigidDx = 0;
    let bustRigidDy = 0;
    if (this.fBustActive && part.bustMode === BustMode.RIGID) {
      this.applyBustFieldInPlace(part.bustAnchorX, part.bustAnchorY);
      bustRigidDx = (this.tmpX - part.bustAnchorX) * 0.8;
      bustRigidDy = (this.tmpY - part.bustAnchorY) * 0.8;
    }

    const h9Chain = this.fTurnOn ? part.head9AxisDeformerChain : null;
    const h9ChainActive = h9Chain !== null && h9Chain.length > 0;

    for (let i = 0; i < base.length; i += 2) {
      const bx0 = restOffset ? base[i] + restOffset[i] : base[i];
      const by0 = restOffset ? base[i + 1] + restOffset[i + 1] : base[i + 1];
      const u = uvs[i];
      const v = uvs[i + 1];

      let x = bx0;
      let y = by0;
      if (bustSoft) {
        this.applyBustFieldInPlace(bx0, by0);
        x = this.tmpX;
        y = this.tmpY;
      } else {
        x += bustRigidDx;
        y += bustRigidDy;
      }
      const h9StartX = x;
      const h9StartY = y;
      this.h9LocalSet = false;

      switch (role) {
        case Role.BODY_INNER: {
          if (by0 < this.fNeckCollarY) {
            this.applyNeckDeformInPlace(x, y);
            x = this.tmpX;
            y = this.tmpY;
            const hang = this.fCollarPinned ? (this.manifest?.faceTurn?.shape?.neckHang ?? 0) : 0;
            const jawY = hang ? this.jawYAt(bx0) : NaN;
            const top = jawY === jawY ? this.artTopAt(part, bx0) : NaN;
            if (top === top) {
              // The neck runs up under the jaw. The top of each column keeps its offset
              // from the jaw above it and the column stretches evenly down to the collar,
              // so however far the head lifts no gap opens under the chin, and at rest
              // nothing moves.
              const nx = x,
                ny = y;
              this.faceRestToLiveInPlace(bx0, jawY);
              const target = this.tmpY + (top - jawY);
              this.applyNeckDeformInPlace(bx0, top);
              const t = Math.max(
                0,
                Math.min(1, (by0 - top) / Math.max(1, this.fNeckCollarY - top))
              );
              y = ny + (target - this.tmpY) * (1 - t) * hang;
              x = nx;
            }
            if (this.neckJoin) {
              const outer =
                Math.min(1, Math.abs(this.fAzRad) * 4) *
                Math.max(
                  0,
                  Math.min(1, (Math.abs(bx0 - this.fNeckBase0X) / this.poseSpan - 0.65) / 1.15)
                );
              this.evalBodyPointInPlace(bx0, by0, 1, true);
              x += (this.tmpX - x) * outer;
              y += (this.tmpY - y) * outer;
            }
          } else {
            const chestBell = Math.sin(
              Math.min(1, Math.max(0, (by0 - this.fChestTopY) / 240)) * Math.PI
            );
            x += (u - 0.5) * chestBell * breath * 4.8;
            this.evalBodyPointInPlace(x, y, 1.0, true);
            x = this.tmpX;
            y = this.tmpY;
          }
          break;
        }
        case Role.BODY_GENERIC: {
          if (part.isNeckSubPart && by0 < this.fNeckCollarY) {
            this.applyNeckDeformInPlace(x, y);
            x = this.tmpX;
            y = this.tmpY;
          } else {
            const chestBell = Math.sin(Math.min(1, Math.max(0, v)) * Math.PI);
            x += (u - 0.5) * chestBell * breath * 3.8;
            this.evalBodyPointInPlace(x, y, 1.0, true);
            x = this.tmpX;
            y = this.tmpY;
          }
          break;
        }
        case Role.JACKET_TORSO: {
          const lapelSpread = (u - 0.5) * (breath * 7.8 + Math.abs(bx) * 3.5) * (0.35 + v * 0.65);
          const hemFloat = p.ParamSkirtSway * 7.0 * v * Math.sqrt(v);
          x += lapelSpread + hemFloat;
          this.evalBodyPointInPlace(x, y, 1.1, true);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.SKIRT_PLEATED: {
          const su = anchors.hasSkirtBounds
            ? Math.max(0, Math.min(1, (bx0 - anchors.skirtX) / anchors.skirtW))
            : u;
          const sv = anchors.hasSkirtBounds
            ? Math.max(0, Math.min(1, (by0 - anchors.skirtY) / anchors.skirtH))
            : v;
          evalCubicWarpDeltaInto(su, sv, this.skirtWarpDx, this.skirtWarpDy, this.warpOut);
          x += this.warpOut[0];
          y += this.warpOut[1];
          this.evalBodyPointInPlace(x, y, 1.05, true);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.CLOTH_SWAY: {
          // Ride the EXACT unified 4x4 Bezier skirt cloth field so panels, gold trim,
          // petticoats, apron, frills, and whale badge stay 100% locked with zero sliding!
          if (anchors.hasSkirtBounds) {
            const su = Math.max(0, Math.min(1, (bx0 - anchors.skirtX) / anchors.skirtW));
            const sv = Math.max(0, Math.min(1, (by0 - anchors.skirtY) / anchors.skirtH));
            evalCubicWarpDeltaInto(su, sv, this.skirtWarpDx, this.skirtWarpDy, this.warpOut);
            const panelMult = part.isSkirtPanel ? 1 + strandLag * 0.35 : 1.0;
            x += this.warpOut[0] * panelMult;
            y += this.warpOut[1];
            if (part.isBackLayer) {
              const tailSpan = Math.max(1, b.y + b.h - (anchors.skirtY + anchors.skirtH));
              const extraV = Math.max(0, (by0 - (anchors.skirtY + anchors.skirtH)) / tailSpan);
              x += p.ParamSkirtSway * 14 * extraV;
              y -= Math.abs(p.ParamSkirtSway) * 3.5 * extraV;
            }
            if (part.isSkirtRibbon) {
              const tipPow = v * Math.sqrt(v);
              x += p.ParamRibbonSway * 10 * tipPow;
              y -= Math.abs(p.ParamRibbonSway) * 2.5 * tipPow;
            }
          } else {
            const midW = Math.sin(v * Math.PI * 0.85);
            const tipPow = v * Math.sqrt(v);
            x += p.ParamSkirtSway * (18 * midW + 26 * tipPow) + p.ParamRibbonSway * 8 * tipPow;
            y -= Math.abs(p.ParamSkirtSway) * 5.2 * tipPow;
          }
          const depthScale = part.isBackLayer ? 0.94 : 1.05;
          this.evalBodyPointInPlace(x, y, depthScale, true);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.STRAP: {
          const isLeft = part.sideSign >= 0;
          const tipPow = Math.pow(v, 1.55);
          x += p.ParamRibbonSway * 22 * tipPow + (isLeft ? 1 : -1) * breath * 2.2 * tipPow;
          y -= Math.abs(p.ParamRibbonSway) * 4.5 * tipPow;
          this.rotate2DInPlace(x, y, rootX, rootY, ribbonTurn * 0.05);
          this.evalBodyPointInPlace(this.tmpX, this.tmpY, 1.14, true);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.HIP_POUCH: {
          const pouchWeight = Math.min(1, v / 0.42);
          const ribbonExtra = Math.pow(Math.max(0, (v - 0.32) / 0.68), 1.45);
          x += p.ParamSkirtSway * 14 * pouchWeight + p.ParamRibbonSway * 32 * ribbonExtra;
          y -= Math.abs(p.ParamRibbonSway) * 5.5 * ribbonExtra;
          this.rotate2DInPlace(x, y, rootX, rootY, skirtTurn * 0.03 + ribbonTurn * 0.04);
          this.evalBodyPointInPlace(this.tmpX, this.tmpY, 1.12, true);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.WAIST_RIBBON: {
          const midW = Math.sin(v * Math.PI * 0.85);
          const tipPow = Math.pow(Math.max(0, (v - 0.16) / 0.84), 1.45);
          x +=
            (p.ParamSkirtSway * 16 * midW +
              p.ParamRibbonSway * 38 * tipPow +
              breath * 3.0 * tipPow) *
            (1 + strandLag * 0.25);
          y -= Math.abs(p.ParamRibbonSway) * 7.5 * tipPow;
          this.rotate2DInPlace(x, y, rootX, rootY, skirtTurn * 0.03 + ribbonTurn * 0.05);
          this.evalBodyPointInPlace(this.tmpX, this.tmpY, 1.09, true);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.RIBBON: {
          const tipPow = Math.pow(v, 1.35);
          x +=
            (Math.sin(v * Math.PI) * p.ParamSkirtSway * 10 + p.ParamRibbonSway * 34 * tipPow) *
            (1 + strandLag * 0.25);
          y -= Math.abs(p.ParamRibbonSway) * 6.5 * tipPow;
          this.rotate2DInPlace(x, y, rootX, rootY, ribbonTurn * 0.06);
          this.evalBodyPointInPlace(this.tmpX, this.tmpY, 0.96, true);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.WHALE_TAIL: {
          // Continuous 3-stage S-wave along the shared tail spine across base/mid_1/mid_2/fin_L/fin_R/glow
          // (exact continuity at every overlapping pixel — zero seam, zero glow drift!)
          const proj =
            (x - tailSpine.rootX) * tailSpine.dirX + (y - tailSpine.rootY) * tailSpine.dirY;
          const s = Math.max(0, Math.min(1, proj / tailSpine.maxProj));
          const wave1 = Math.sin(s * Math.PI * 1.15);
          const sTip = Math.pow(s, 1.55);
          const travelingWave = this.fTailTravelActive
            ? Math.sin(s * Math.PI * 1.75 - timeSec * 2.1) *
              (2.6 + Math.abs(p.ParamTailSway) * 5.5) *
              s
            : 0;
          const amp1 = (p.ParamTailSway * 22 + bx * 8.0) * wave1;
          const amp2 = (p.ParamTailSway * 40 - bx * 10.0) * sTip;
          const dispPerp = amp1 + amp2 + travelingWave;
          const dispSpine = -Math.abs(p.ParamTailSway) * 6.5 * sTip + (breath - 0.5) * 3.5 * s;

          x += tailSpine.perpX * dispPerp + tailSpine.dirX * dispSpine;
          y += tailSpine.perpY * dispPerp + tailSpine.dirY * dispSpine;
          const rotBase = bx * 0.06 - p.ParamTailSway * 0.14;
          this.rotate2DInPlace(
            x,
            y,
            tailSpine.rootX,
            tailSpine.rootY,
            rotBase * Math.min(1, s * 1.35)
          );
          this.evalBodyPointInPlace(this.tmpX, this.tmpY, 0.92, true);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.ARM_LIMB: {
          // All arm sub-parts (arm, puff, cuff, hand) share the exact shoulder pivot & armV!
          const armParam = isLeftArm ? p.ParamArmL : p.ParamArmR;
          const breathSwing = (breath - 0.5) * 0.048 * (isLeftArm ? -1 : 1);
          const physicsSwing = skirtTurn * 0.058;
          const sw = this.armSwing;
          const manualSwing = armParam * (armParam > 0 ? sw.out : sw.in) * (isLeftArm ? -1 : 1);
          const armV = Math.max(0, Math.min(1, (by0 - armTopY) / armH));
          const drape = part.meta.drape;
          // Loose sleeve cloth (drape weight) swings on its own and keeps hanging while the arm turns;
          // without a drape map the whole lower arm sways a little as before.
          const drapeW = drape
            ? sampleDrape(
                drape,
                (bx0 - part.meta.bounds.x) / part.meta.bounds.w,
                (by0 - part.meta.bounds.y) / part.meta.bounds.h
              )
            : 0;
          if (drape) {
            if (drapeW > 0) {
              const amp = drape.amp ?? 30;
              const idle =
                Math.sin(timeSec * 1.35 + part.hashPhase * 2.7) * 0.06 +
                Math.sin(timeSec * 0.83 + 1.3) * 0.04;
              const swing =
                (p.ParamRibbonSway * 0.8 + p.ParamSkirtSway * 0.35 + idle) * amp * drapeW;
              x += swing;
              y -= Math.abs(swing) * 0.16 * drapeW;
            }
          } else {
            x += p.ParamRibbonSway * 9.5 * Math.pow(armV, 1.65);
          }

          let armAngle = breathSwing + physicsSwing + manualSwing;
          if (sw.keepInFrame) {
            // Positive = outward; eased so the hand stops at the canvas edge instead of leaving it.
            const dir = isLeftArm ? -1 : 1;
            const outward = armAngle * dir;
            if (outward > 0)
              armAngle = easeOutward(outward, this.armOutLimit[isLeftArm ? 0 : 1]) * dir;
          }
          // Gravity: the hem takes only part of the arm's turn, so it keeps hanging down.
          const preX = x;
          const preY = y;
          this.rotate2DInPlace(x, y, armShX, armShY, armAngle * (1 - 0.6 * drapeW));
          const swungX = this.tmpX;
          const swungY = this.tmpY;
          const armLocalX = swungX - armShX;
          const armLocalY = swungY - armShY;

          this.evalBodyPointInPlace(armShX, armShY, 1.0, true);
          const liveShX = this.tmpX;
          const liveShY = this.tmpY;
          const shUwRaw = (this.fBodyPivotY - armShY) / this.fUpperSpan;
          const shUw = shUwRaw < 0 ? 0 : shUwRaw > 1.05 ? 1.05 : shUwRaw;
          const shRollW = 0.32 + 0.68 * shUw;
          const shRoll =
            bzRad * 0.52 * (shRollW < 1 ? shRollW : 1) * (this.poseSpan ? BODY_ROLL_SWING : 1);
          this.rotate2DInPlace(armLocalX, armLocalY, 0, 0, shRoll * (1 - 0.5 * drapeW));
          x = liveShX + this.tmpX;
          y = liveShY + this.tmpY;
          // An arm laid against the body (a hand on the chest, an arm hugging something) is in
          // contact with the torso: each point goes where the torso under it goes, instead of
          // hanging rigidly from the shoulder while the chest turns away beneath the hand.
          // The part touching the body does not turn about the shoulder either (that would slide
          // the hand across the chest); loose hem cloth keeps its own swing and half its hang.
          const follow = part.meta.followBody;
          if (follow) {
            const own = 1 - follow * (1 - drapeW);
            this.evalBodyPointInPlace(
              preX + (swungX - preX) * own,
              preY + (swungY - preY) * own,
              1.0,
              true
            );
            const k = follow * (1 - 0.5 * drapeW);
            x += (this.tmpX - x) * k;
            y += (this.tmpY - y) * k;
          }
          break;
        }
        case Role.LOWER_BODY: {
          this.evalBodyPointInPlace(x, y, 0.98, false);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.CHEST_ACCESSORY: {
          x += (u - 0.5) * breath * 2.8;
          const depthScale = part.isBackLayer ? 0.94 : 1.04;
          this.evalBodyPointInPlace(x, y, depthScale, true);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.NECK_SHADOW: {
          const jawY = this.fCollarPinned ? this.jawYAt(x) : NaN;
          if (jawY === jawY) {
            // The jaw's cast shadow on a collar-pinned neck: each column hangs from the
            // jaw point above it, so the shadow's edge stays parallel to the jawline as
            // the head turns and tilts, and the jaw never uncovers its top.
            const anchorY = jawY - 2;
            this.faceRestToLiveInPlace(x, anchorY);
            // Looking up, more of the neck shows under the jaw and the jaw's shadow on it
            // deepens with it (faceTurn.shape.jawShadowUp).
            const reach =
              1 + (this.manifest?.faceTurn?.shape?.jawShadowUp ?? 0) * Math.max(0, this.fAy);
            const below = (y - anchorY) * reach;
            x = this.tmpX - below * this.fSinHeadRoll;
            y = this.tmpY + below * this.fCosHeadRoll;
            break;
          }
          this.applyNeckDeformInPlace(x + ax * 4.5, y - ay * 4.5);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.TWINTAIL: {
          const sideSign = isLeftPart ? 1 : -1;
          const midW = Math.sin(v * Math.PI * 0.9);
          const tipW = Math.pow(v, 1.65);
          const asym = (isLeftPart ? 1.06 : 0.94) * (1 + strandLag * 0.25);
          const sway1 = (p.ParamHairBack1 * 22 + p.ParamHairSide1 * 10) * asym;
          const sway2 = (p.ParamHairBack2 * 48 + p.ParamHairSide2 * 18) * asym;
          const outwardBreath = sideSign * (breath * 5.5 + Math.abs(p.ParamHairBack2) * 8.0) * tipW;
          x += sway1 * midW + sway2 * tipW + outwardBreath;
          y -= Math.abs(sway2) * 0.14 * tipW;
          this.rotate2DInPlace(x, y, rootX, rootY, p.ParamHairBack1 * -0.11);
          const parallaxX = -0.34 + axFlat * sideSign * 0.08 + part.hashPhase * 0.03;
          if (part.meta.group === 'accessory') {
            // A ribbon tied to a hat or hair ornament: its knot rides with the crown, only the tails lag behind.
            const d = Math.hypot(bx0 - rootX, by0 - rootY) / 140;
            const knot = d < 1 ? (1 - d) * (1 - d) : 0;
            this.applyHairTransformInPlace(
              this.tmpX,
              this.tmpY,
              knot,
              parallaxX * 0.5,
              -0.11,
              0.045
            );
          } else {
            this.applyHeadTransformInPlace(this.tmpX, this.tmpY, parallaxX, -0.22, 0.045);
            if (this.hangSpan) {
              this.relaxHairInPlace(by0);
            } else {
              const drop = Math.max(0, by0 - rootY);
              this.tmpX += drop * this.fSinHeadRoll * v * 0.45;
              this.tmpY += drop * (1 - this.fCosHeadRoll) * v * 0.45;
            }
          }
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.BUTTERFLY: {
          const sideSign = isLeftPart ? 1 : -1;
          const flutter = ((smileL + smileR) * 0.5 * 0.1 + p.ParamCatEarBounce * 0.19) * sideSign;
          const wingStretch = 1 + p.ParamCatEarBounce * 0.06;
          x = rootX + (x - rootX) * wingStretch;
          y = rootY + (y - rootY) * (1 + Math.abs(p.ParamCatEarBounce) * 0.04);
          this.rotate2DInPlace(x, y, rootX, rootY, flutter);
          this.applyHeadTransformInPlace(this.tmpX, this.tmpY, -0.22, 0.06, 0.05);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.BACK_HAIR_WARP: {
          if (part.strand && part.strandAt) {
            part.strand.map(bx0, by0, part.strandAt[i >> 1], this.xy);
            x = this.xy[0];
            y = this.xy[1];
          } else if (this.layers.strands.length) {
            // The inner back hair between the strands: short, lying on the back, swinging least.
            x += this.innerBackSway(by0, p);
          } else {
            evalCubicWarpDeltaInto(u, v, this.backHairWarpDx, this.backHairWarpDy, this.warpOut);
            x += this.warpOut[0];
            y += this.warpOut[1];
            if (this.skull.active) {
              const free =
                1 -
                (1 - this.skull.strandWeight(bx0, by0)) *
                  Math.min(1, 4 * (Math.abs(p.ParamHairBack1) + Math.abs(p.ParamHairBack2)));
              x = bx0 + (x - bx0) * free;
              y = by0 + (y - by0) * free;
            }
          }
          this.applyHairTransformInPlace(
            x,
            y,
            hairRootWeight(anchors.hairRoots, by0, v),
            -0.45,
            -0.32,
            0.04
          );
          const layer = part.meta.globeLayer;
          const globeW = this.skull.active && !layer ? this.globeWeights(part) : null;
          if (this.skull.active && (part.strand || (layer && layer !== 'fill'))) {
            // Globe base and outline: the round outline stays on the head (it moves as the
            // side locks lying along it do); from the jaw down it hands over to the hanging
            // lengths' motion. The fill above them rolls with the back of the head.
            const below = Math.max(
              0,
              Math.min(
                1,
                (by0 - this.fNeckBase0Y + 0.6 * this.poseSpan) / (BACK_HAND_OVER * this.poseSpan)
              )
            );
            const w = below * below * (3 - 2 * below);
            const bx = this.tmpX,
              by = this.tmpY;
            const role = this.skullRole;
            this.skullRole = Role.HAIR_SIDE;
            this.applyHeadTransformInPlace(x, y, 0, 0, 0);
            this.skullRole = role;
            this.tmpX += (bx - this.tmpX) * w;
            this.tmpY += (by - this.tmpY) * w;
          }
          if (globeW) {
            // The globe: the outline keeps its place on the head; inside, the hair turns by
            // the back of the head's field and rolls out from behind.
            // Only the head is a globe: from the neck down the hanging lengths move as one sheet.
            const below = Math.max(
              0,
              Math.min(1, (by0 - this.fNeckBase0Y + 0.6 * this.poseSpan) / (1.2 * this.poseSpan))
            );
            const w = 1 - (1 - globeW[i >> 1]) * (1 - below * below * (3 - 2 * below));
            // The outline is the head's silhouette, shared with the side locks lying along it:
            // it moves as they do there, so front and back hair stay one outline.
            const bx = this.tmpX,
              by = this.tmpY;
            const role = this.skullRole;
            this.skullRole = Role.HAIR_SIDE;
            this.applyHeadTransformInPlace(x, y, 0, 0, 0);
            this.skullRole = role;
            const rx = this.tmpX,
              ry = this.tmpY;
            this.tmpX = rx + (bx - rx) * w;
            this.tmpY = ry + (by - ry) * w;
          }
          this.relaxHairInPlace(by0);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.HAIR_BACK_STRAND: {
          // Unified global vertical coordinate gv across hair_back_core + _upper + _lower + sheen!
          // Paired _upper/_lower strands share the exact same column phase -> zero horizontal tear!
          const gv = anchors.hasBackHairBounds
            ? Math.max(0, Math.min(1, (by0 - anchors.backHairTopY) / anchors.backHairH))
            : v;
          const midW = Math.sin(gv * Math.PI * 0.88);
          const tipW = Math.pow(gv, 1.6);
          const phaseScale = 1 + strandLag * 0.55;
          const sway1 = p.ParamHairBack1 * 18 * phaseScale;
          const sway2 = p.ParamHairBack2 * 36 * phaseScale;
          const sideSpread = ((bx0 - this.fHeadBase0X) / 220) * breath * 5.0 * tipW;
          x += sway1 * midW + sway2 * tipW + sideSpread;
          y -= Math.abs(sway2) * 0.15 * tipW;
          if (this.skull.active) {
            const free =
              1 -
              (1 - this.skull.strandWeight(bx0, by0)) *
                Math.min(1, 4 * (Math.abs(p.ParamHairBack1) + Math.abs(p.ParamHairBack2)));
            x = bx0 + (x - bx0) * free;
            y = by0 + (y - by0) * free;
          }
          this.applyHairTransformInPlace(
            x,
            y,
            hairRootWeight(anchors.hairRoots, by0, gv),
            -0.45,
            -0.32,
            0.04
          );
          this.relaxHairInPlace(by0);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.CAT_EAR:
        case Role.HEAD_FIN: {
          const sideSign = isLeftPart ? 1 : -1;
          const perk = ((smileL + smileR) * 0.5 * 0.12 + p.ParamCatEarBounce * 0.17) * sideSign;
          const squash = 1 + p.ParamCatEarBounce * 0.055;
          y = finRootY + (y - finRootY) * squash;
          const flex =
            this.skull.active && role === Role.CAT_EAR
              ? Math.max(0, Math.min(1, (finRootY - by0) / this.poseSpan))
              : 1;
          y = by0 + (y - by0) * flex;
          if (this.skull.active && role === Role.CAT_EAR) {
            // Pin the base, taper only the free tip of the receding ear. A headband ear is a
            // flat plate facing forward: turned away it narrows, turned toward the viewer it
            // keeps its width instead of swelling past it.
            const near = -this.fTurnX * sideSign * flex;
            x += (x - finRootX) * Math.min(0, near) * CAT_EAR_FAR_NARROW;
            y += (y - finRootY) * near * 0.085;
          }
          this.rotate2DInPlace(x, y, finRootX, finRootY, perk * flex);
          x = finRootX + (this.tmpX - finRootX) * (1 + axFlat * sideSign * 0.09);
          y = this.tmpY;
          // A headband ear is stiff: it moves as one piece with the hair it stands on, at
          // the crown just above its root, instead of shearing across the turning fringe.
          if (this.skull.active && role === Role.CAT_EAR)
            this.skull.anchorAt(finRootX, finRootY, CAT_EAR_SEAT);
          this.applyHeadTransformInPlace(x, y, -0.14, 0.1, 0.05);
          this.skull.clearAnchor();
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.MAID_HEADDRESS: {
          const edgeFlex = Math.pow(Math.abs(u - 0.5) * 2, 1.4);
          if (part.isBowHead) {
            const wingSide = part.sideSign !== 0 ? part.sideSign : u < 0.5 ? -1 : 1;
            x = rootX + (x - rootX) * (1 + p.ParamCatEarBounce * 0.045);
            y += p.ParamCatEarBounce * 2.6 * edgeFlex;
            this.rotate2DInPlace(x, y, rootX, rootY, p.ParamCatEarBounce * 0.08 * wingSide);
          } else {
            y += p.ParamCatEarBounce * 2.0 * edgeFlex - breath * 1.0 * (1 - v);
            this.rotate2DInPlace(x, y, hdRootX, hdRootY, p.ParamCatEarBounce * 0.025);
          }
          this.applyHeadTransformInPlace(
            this.tmpX,
            this.tmpY,
            CROWN_DEPTH_X,
            CROWN_DEPTH_Y,
            CROWN_PERSPECTIVE
          );
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.EAR: {
          const sideSign = isLeftPart ? 1 : -1;
          x = rootX + (x - rootX) * Math.max(0.62, 1 + axFlat * sideSign * 0.2);
          this.applyHeadTransformInPlace(x, y, -0.32, -0.18, 0.04);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.FACE_BASE: {
          evalCubicWarpDeltaInto(u, v, this.faceWarpDx, this.faceWarpDy, this.warpOut);
          x += this.warpOut[0];
          y += this.warpOut[1];
          const chinLock = 1 - Math.pow(Math.max(0, (v - 0.58) / 0.42), 1.5) * 0.68;
          this.applyHeadTransformInPlace(x, y, 0.42 * chinLock, 0.36 * chinLock, 0.055);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.FACE_EXTRA: {
          const fb = this.layers.faceBase?.meta.bounds;
          if (fb && fb.w > 0 && fb.h > 0) {
            const fu = Math.max(0, Math.min(1, (x - fb.x) / fb.w));
            const fv = Math.max(0, Math.min(1, (y - fb.y) / fb.h));
            evalCubicWarpDeltaInto(fu, fv, this.faceWarpDx, this.faceWarpDy, this.warpOut);
            x += this.warpOut[0];
            y += this.warpOut[1];
          }
          this.applyHeadTransformInPlace(x, y, 0.45, 0.38, 0.05);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.BLUSH: {
          x += (u - 0.5) * cheekPuff * 4.5;
          y -= sneer * 2.4; // the cheeks rise with a wrinkled nose
          this.applyHeadTransformInPlace(x, y, 0.58, 0.52, 0.052);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.NOSE: {
          wrinkleNoseInto(x, y, boxCx, boxCy, sneer, this.xy);
          this.applyHeadTransformInPlace(this.xy[0], this.xy[1], 0.88, 0.78, 0.04, true);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.GLASSES: {
          this.applyHeadTransformInPlace(x, y, 0.84, 0.76, 0.045, true);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.EYE_SCLERA: {
          const open = isLeftPart ? openL : openR;
          const smile = isLeftPart ? smileL : smileR;
          const eyeCy = b.y + b.h * 0.58;
          const lidScaleY = 0.05 + Math.max(0.04, open) * 0.95;
          y = eyeCy + (y - eyeCy) * lidScaleY;
          if (smile > 0.01 && v > 0.5) {
            const arch = evalBezierPath1D(u, 0, 1.0, 1.0, 0);
            y -= smile * 4.2 * arch * ((v - 0.5) / 0.5);
          }
          const sideSign = isLeftPart ? 1 : -1;
          x = boxCx + (x - boxCx) * (1 - Math.max(0, -axFlat * sideSign) * 0.1);
          this.applyHeadTransformInPlace(x, y, 0.72, 0.68, 0.05, true);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.EYE_IRIS: {
          const eg = this.gazeTravelFor(isLeftPart);
          const hasIndependentPupil = isLeftPart
            ? this.hasIndependentPupilsL
            : this.hasIndependentPupilsR;
          const open = isLeftPart ? openL : openR;
          const irisScaleY = lookY >= 0 ? eg.irisUpY : eg.irisDownY;
          const jellyX = hasIndependentPupil ? 0.9 : 1.2;
          const jellyY = hasIndependentPupil ? 0.8 : 1.0;
          const gazeX =
            lookX * eg.irisX * anchors.eyeGazeScaleX +
            p.ParamEyeJellyX * jellyX * Math.max(0.55, anchors.eyeGazeScaleX);
          const gazeY =
            -lookY * irisScaleY * anchors.eyeGazeScaleY +
            p.ParamEyeJellyY * jellyY * Math.max(0.55, anchors.eyeGazeScaleY);
          const pupilScale = open > 1.02 ? 1 - (open - 1.02) * 0.2 : 1.0;
          const jellySquashX = hasIndependentPupil
            ? 1 + p.ParamEyeJellyX * 0.032 - p.ParamEyeJellyY * 0.024
            : 1 + p.ParamEyeJellyX * 0.038 - p.ParamEyeJellyY * 0.028;
          const jellySquashY = hasIndependentPupil
            ? 1 - p.ParamEyeJellyX * 0.024 + p.ParamEyeJellyY * 0.036
            : 1 - p.ParamEyeJellyX * 0.028 + p.ParamEyeJellyY * 0.042;
          x = boxCx + (x - boxCx) * pupilScale * jellySquashX + gazeX;
          y = boxCy + (y - boxCy) * pupilScale * jellySquashY + gazeY;
          const sideSign = isLeftPart ? 1 : -1;
          x = boxCx + (x - boxCx) * (1 - Math.max(0, -axFlat * sideSign) * 0.09);
          this.applyHeadTransformInPlace(x, y, 0.74, 0.69, 0.05, true);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.EYE_PUPIL: {
          const eg = this.gazeTravelFor(isLeftPart);
          const open = isLeftPart ? openL : openR;
          const pupilScaleY = lookY >= 0 ? eg.pupilUpY : eg.pupilDownY;
          const gazeX =
            lookX * eg.pupilX * anchors.eyeGazeScaleX +
            p.ParamEyeJellyX * 1.5 * Math.max(0.55, anchors.eyeGazeScaleX);
          const gazeY =
            -lookY * pupilScaleY * anchors.eyeGazeScaleY +
            p.ParamEyeJellyY * 1.25 * Math.max(0.55, anchors.eyeGazeScaleY);
          const blinkScale = open > 1.02 ? 1 - (open - 1.02) * 0.24 : 1.0;
          const gazeForeshortenX = 1 - Math.abs(lookX) * 0.08;
          const gazeForeshortenY = 1 - Math.abs(lookY) * 0.06;
          const jellySquashX = 1 + p.ParamEyeJellyX * 0.042 - p.ParamEyeJellyY * 0.03;
          const jellySquashY = 1 - p.ParamEyeJellyX * 0.03 + p.ParamEyeJellyY * 0.046;
          x = boxCx + (x - boxCx) * blinkScale * gazeForeshortenX * jellySquashX + gazeX;
          y = boxCy + (y - boxCy) * blinkScale * gazeForeshortenY * jellySquashY + gazeY;
          const sideSign = isLeftPart ? 1 : -1;
          x = boxCx + (x - boxCx) * (1 - Math.max(0, -axFlat * sideSign) * 0.09);
          this.applyHeadTransformInPlace(x, y, 0.74, 0.69, 0.05, true);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.EYE_HIGHLIGHT_MAIN: {
          const eg = this.gazeTravelFor(isLeftPart);
          const open = isLeftPart ? openL : openR;
          const gazeX =
            lookX * eg.highlightMainX * anchors.eyeGazeScaleX +
            p.ParamEyeJellyX * 3.6 * Math.max(0.55, anchors.eyeGazeScaleX);
          const gazeY =
            -lookY * eg.highlightMainY * anchors.eyeGazeScaleY +
            p.ParamEyeJellyY * 3.0 * Math.max(0.55, anchors.eyeGazeScaleY);
          const blinkSquishY = 0.68 + Math.min(1, open) * 0.32;
          const blinkSpreadX = 1 + (1 - Math.min(1, open)) * 0.18;
          x = boxCx + (x - boxCx) * blinkSpreadX + gazeX;
          y = boxCy + (y - boxCy) * blinkSquishY + gazeY;
          const sideSign = isLeftPart ? 1 : -1;
          x = boxCx + (x - boxCx) * (1 - Math.max(0, -axFlat * sideSign) * 0.09);
          this.applyHeadTransformInPlace(x, y, 0.76, 0.7, 0.05, true);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.EYE_HIGHLIGHT_SUB: {
          const eg = this.gazeTravelFor(isLeftPart);
          x +=
            lookX * eg.highlightSubX * anchors.eyeGazeScaleX -
            p.ParamEyeJellyX * 1.8 * Math.max(0.55, anchors.eyeGazeScaleX);
          y +=
            -lookY * eg.highlightSubY * anchors.eyeGazeScaleY +
            p.ParamEyeJellyY * 2.2 * Math.max(0.55, anchors.eyeGazeScaleY);
          const sideSign = isLeftPart ? 1 : -1;
          x = boxCx + (x - boxCx) * (1 - Math.max(0, -axFlat * sideSign) * 0.09);
          this.applyHeadTransformInPlace(x, y, 0.75, 0.7, 0.05, true);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.EYE_STARRY: {
          // Partial starry values show a smaller opaque star rather than a faded one.
          const twinkle =
            (0.62 + 0.08 * Math.sin(timeSec * 5.2 + (isLeftPart ? 0.8 : 0))) *
            starScale(this.fStarry);
          const starRot = Math.sin(timeSec * 2.4 + (isLeftPart ? 0.5 : 0)) * 0.07;
          const gazeX =
            lookX * starTravelX(this.renderConfig.eyeGaze, ownPupil) * anchors.eyeGazeScaleX +
            p.ParamEyeJellyX * 3.0 * Math.max(0.55, anchors.eyeGazeScaleX);
          const gazeY =
            -lookY * starTravelY(this.renderConfig.eyeGaze, ownPupil) * anchors.eyeGazeScaleY +
            p.ParamEyeJellyY * 2.6 * Math.max(0.55, anchors.eyeGazeScaleY);
          x = boxCx + (x - boxCx) * twinkle;
          y = boxCy + (y - boxCy) * twinkle;
          this.rotate2DInPlace(x, y, boxCx, boxCy, starRot);
          x = this.tmpX + gazeX;
          y = this.tmpY + gazeY;
          const sideSign = isLeftPart ? 1 : -1;
          x = boxCx + (x - boxCx) * (1 - Math.max(0, -axFlat * sideSign) * 0.09);
          this.applyHeadTransformInPlace(x, y, 0.76, 0.7, 0.05, true);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.EYE_LASHES_UPPER: {
          const open = isLeftPart ? openL : openR;
          const smile = isLeftPart ? smileL : smileR;
          const closeAmt = Math.max(0, 1 - open);
          const wideAmt = Math.max(0, open - 1);
          const lid0 = this.fLashBend ? this.lidYAt(isLeftPart, x) : NaN;
          if (lid0 === lid0) {
            // Ride the eye white's top edge as EYE_SCLERA squashes it, column by column, so
            // the lash's arc flattens into the shut lid; the band thins as it closes, and the
            // strands hanging below the lid shorten most.
            const sc = this.partMap.get(isLeftPart ? 'eye_L_sclera' : 'eye_R_sclera')!.meta.bounds;
            const eyeCy = sc.y + sc.h * 0.58;
            const lidScaleY = 0.05 + Math.max(0.04, open) * 0.95;
            // Past the white's corners the lid does not move: the wing stays as drawn.
            const reach = Math.max(0, 1 - this.lidOutside(isLeftPart, x) / 10);
            const c = Math.min(1, closeAmt) * reach;
            const thin = y < lid0 ? 1 - 0.4 * c : 1 - 0.62 * c;
            // Near shut, reach on down over what is left of the white, so none shows under it.
            const whiteLeft = (this.lidYAt(isLeftPart, x, true) - lid0) * lidScaleY;
            const cover = whiteLeft * smoothstep01(0.6, 1, c);
            y = lid0 + ((lid0 - eyeCy) * (lidScaleY - 1) + cover) * reach + (y - lid0) * thin;
          } else {
            const dropCurve = evalBezierPath1D(u, 0.55, 1.12, 1.12, 0.55);
            y += (closeAmt * 18.0 * dropCurve - wideAmt * 4.5 * dropCurve) * anchors.eyeBlinkScale;
          }
          if (smile > 0.01) {
            const smileArc = evalBezierPath1D(u, 0.15, -0.45, -0.45, 0.15);
            y += smile * 3.2 * smileArc;
          }
          const wingWeight = isLeftPart ? Math.pow(u, 2.2) : Math.pow(1 - u, 2.2);
          y += p.ParamLashWiggle * 3.0 * wingWeight;
          x += p.ParamLashWiggle * 1.1 * wingWeight * (isLeftPart ? 1 : -1);
          const sideSign = isLeftPart ? 1 : -1;
          x = boxCx + (x - boxCx) * (1 - Math.max(0, -axFlat * sideSign) * 0.1);
          this.applyHeadTransformInPlace(x, y, 0.73, 0.69, 0.05, true);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.EYE_LASHES_LOWER: {
          const smile = isLeftPart ? smileL : smileR;
          const arch = evalBezierPath1D(u, 0.1, 1.0, 1.0, 0.1);
          const bot0 = this.fLashBend ? this.lidYAt(isLeftPart, x, true) : NaN;
          if (bot0 === bot0) {
            // Move with the eye white's bottom edge exactly as EYE_SCLERA squashes and lifts
            // it, so no band of skin opens between the white and the lower lid when the eye
            // narrows or smiles.
            const open = isLeftPart ? openL : openR;
            const sc = this.partMap.get(isLeftPart ? 'eye_L_sclera' : 'eye_R_sclera')!.meta.bounds;
            const eyeCy = sc.y + sc.h * 0.58;
            const lidScaleY = 0.05 + Math.max(0.04, open) * 0.95;
            let dy = (bot0 - eyeCy) * (lidScaleY - 1);
            const vs = (bot0 - sc.y) / sc.h;
            if (smile > 0.01 && vs > 0.5) {
              const us = Math.max(0, Math.min(1, (x - sc.x) / sc.w));
              dy -= smile * 4.2 * evalBezierPath1D(us, 0, 1.0, 1.0, 0) * ((vs - 0.5) / 0.5);
            }
            const reach = Math.max(0, 1 - this.lidOutside(isLeftPart, x) / 10);
            y += dy * reach - smile * 4.2 * arch * (1 - reach);
          } else {
            y -= smile * 4.2 * arch;
          }
          const sideSign = isLeftPart ? 1 : -1;
          x = boxCx + (x - boxCx) * (1 - Math.max(0, -axFlat * sideSign) * 0.1);
          this.applyHeadTransformInPlace(x, y, 0.72, 0.68, 0.05, true);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.EYE_CREASE: {
          const open = isLeftPart ? openL : openR;
          const smile = isLeftPart ? smileL : smileR;
          const closeAmt = Math.max(0, 1 - open);
          const wideAmt = Math.max(0, open - 1);
          const curve = evalBezierPath1D(u, 0.5, 1.08, 1.08, 0.5);
          y +=
            (closeAmt * 11.0 * curve - wideAmt * 5.0 * curve) * anchors.eyeBlinkScale -
            smile * 1.8 * curve;
          const sideSign = isLeftPart ? 1 : -1;
          x = boxCx + (x - boxCx) * (1 - Math.max(0, -axFlat * sideSign) * 0.1);
          this.applyHeadTransformInPlace(x, y, 0.74, 0.7, 0.05, true);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.EYE_CLOSED: {
          const smile = isLeftPart ? smileL : smileR;
          const arch = evalBezierPath1D(u, 0.1, 1.1, 1.1, 0.1);
          y += (0.55 - smile) * 6.0 * arch;
          const sideSign = isLeftPart ? 1 : -1;
          x = boxCx + (x - boxCx) * (1 - Math.max(0, -axFlat * sideSign) * 0.1);
          this.applyHeadTransformInPlace(x, y, 0.73, 0.69, 0.05, true);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.EYE_GENERIC: {
          const open = isLeftPart ? openL : openR;
          const lidScaleY = 0.25 + Math.max(0.05, open) * 0.75;
          y = boxCy + (y - boxCy) * lidScaleY;
          const sideSign = isLeftPart ? 1 : -1;
          x = boxCx + (x - boxCx) * (1 - Math.max(0, -axFlat * sideSign) * 0.1);
          this.applyHeadTransformInPlace(x, y, 0.73, 0.69, 0.05, true);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.BROW: {
          const browY = isLeftPart ? p.ParamBrowLY : p.ParamBrowRY;
          const browAngle = isLeftPart ? p.ParamBrowLAngle : p.ParamBrowRAngle;
          const browForm = isLeftPart ? p.ParamBrowLForm : p.ParamBrowRForm;
          const archCurve = evalBezierPath1D(u, -0.3, 1.0, 1.0, -0.3);
          y -= browForm * 3.8 * archCurve;
          const angleRad = browAngle * 0.22 * (isLeftPart ? -1 : 1);
          this.rotate2DInPlace(x, y, boxCx, boxCy, angleRad);
          x = this.tmpX;
          y = this.tmpY - browY * 10.5;
          this.applyHeadTransformInPlace(x, y, 0.76, 0.74, 0.05, true);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.MOUTH_CLOSED: {
          const cornerCurve = evalBezierPath1D(u, 1.0, -0.15, -0.15, 1.0);
          const widthFactor = Math.max(
            0.45,
            0.92 + mouthForm * 0.22 - mouthPucker * 0.36 + fine.weigh(-0.14, -0.1, 0.06, 0)
          );
          x = boxCx + (x - boxCx) * widthFactor + this.fMouthShiftX;
          // Pressed lips thin the line and take most of the smile out of it.
          if (fine.press > 0) y = boxCy + (y - boxCy) * fine.pressed(0.42);
          y -= mouthForm * 5.0 * cornerCurve * fine.pressed(0.35);
          // Pursed lips: a closed pucker presses the corners down, so the short line flattens
          // into a small pout instead of reading as a shrunken smile.
          if (mouthPucker > 0) {
            y += mouthPucker * CLOSED_PUCKER_CORNER_DROP_PX * cornerCurve;
          }
          y -= mouthX * (u - 0.5) * 6.0;
          // A shrug arches the middle of the line up; a lifted or dropped lip takes its edge along.
          if (fine.shrug > 0) y -= fine.shrug * 4.4 * evalBezierPath1D(u, -0.35, 1.0, 1.0, -0.35);
          if (fine.upperUp > 0 || fine.lowerDown > 0) y += fine.lipShiftY(v, 0, 1.8, 1.8);
          this.applyHeadTransformInPlace(x, y, 0.76, 0.7, 0.05, true);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.MOUTH_POUT: {
          this.mouthShapeInPlace(Role.MOUTH_POUT, b, x, y, u, v);
          if (part.lineDist && this.fMouthLine) this.keepMouthLineInPlace(part, i, role, b, x, y);
          x = this.tmpX;
          y = this.tmpY;
          this.applyHeadTransformInPlace(x, y, 0.77, 0.71, 0.05, true);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.MOUTH_CAVITY: {
          this.mouthShapeInPlace(role, b, x, y, u, v);
          if (part.lineDist && this.fMouthLine) this.keepMouthLineInPlace(part, i, role, b, x, y);
          x = this.tmpX;
          y = this.tmpY;
          // An old rig's tongue inside the cavity stretches out with it when there is no tongue-out layer.
          if (part.cavityTongue && this.tongue.stretch > 0) {
            this.tongue.stretchInto(x, y, v, b, this.fMouthShiftX, mouthX, this.xy);
            x = this.xy[0];
            y = this.xy[1];
          }
          this.applyHeadTransformInPlace(x, y, 0.76, 0.7, 0.05, true);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.MOUTH_TEETH: {
          const topY = b.y + b.h * 0.22;
          const teethScaleY = (0.55 + mouthOpen * 0.45 + fine.upperUp * 0.18) * fine.pressed(0.26);
          x =
            boxCx +
            (x - boxCx) * Math.max(0.55, this.fMouthScaleX * 0.94) +
            this.fMouthShiftX * 0.96;
          y =
            topY +
            (y - topY) * teethScaleY -
            mouthForm * 1.5 -
            mouthX * (u - 0.5) * 3.6 -
            fine.weigh(0, 2.2, 2.2, 0);
          this.applyHeadTransformInPlace(x, y, 0.76, 0.7, 0.05, true);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.MOUTH_TONGUE: {
          this.tongue.deformInnerInto(
            x,
            y,
            u,
            v,
            b,
            this.fMouthScaleX,
            this.fMouthShiftX,
            mouthOpen,
            mouthPucker,
            mouthX,
            this.xy
          );
          this.applyHeadTransformInPlace(this.xy[0], this.xy[1], 0.76, 0.7, 0.05, true);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.MOUTH_TONGUE_OUT: {
          this.tongue.deformOutLayerInto(
            x,
            y,
            u,
            v,
            b,
            this.fMouthScaleX,
            this.fMouthShiftX,
            mouthX,
            this.xy
          );
          this.applyHeadTransformInPlace(this.xy[0], this.xy[1], 0.77, 0.71, 0.05, true);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.MOUTH_GENERIC: {
          const genericScaleY =
            (0.4 + mouthOpen * 0.65 + fine.weigh(0, 0, 0.1, 0.12)) * fine.pressed(0.3);
          x = boxCx + (x - boxCx) * Math.max(0.5, this.fMouthScaleX) + this.fMouthShiftX;
          y = boxCy + (y - boxCy) * genericScaleY + fine.lipShiftY(v, 2.4, 1.4, 1.6);
          this.applyHeadTransformInPlace(x, y, 0.76, 0.7, 0.05, true);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.HAIR_SIDE: {
          if (this.renderConfig.frontHairUnified) {
            this.frontHairInPlace(
              x,
              y,
              bx0,
              by0,
              anchors,
              p,
              part.meta.strandGroup ? b.x + b.w / 2 : NaN
            );
            x = this.tmpX;
            y = this.tmpY;
            break;
          }
          // Sub-segments (_mid / _tip) share parent hair_side_L/R root & continuous gv -> zero seam!
          const gv = Math.max(0, Math.min(1, (by0 - sideParentTopY) / sideParentH));
          const midW = Math.sin(gv * Math.PI * 0.85);
          const tipW = Math.pow(gv, 1.75);
          const asym = (isLeftPart ? 1.05 : 0.95) * (1 + strandLag * 0.35);
          const swayX = (p.ParamHairSide1 * 15 * midW + p.ParamHairSide2 * 30 * tipW) * asym;
          const liftY = -Math.abs(p.ParamHairSide2) * 6.0 * tipW;
          const free = this.skull.active ? this.skull.strandWeight(bx0, by0) : 1;
          x += swayX * free;
          y += liftY * free;
          this.rotate2DInPlace(
            x,
            y,
            sideParentRootX,
            sideParentRootY,
            -p.ParamHairSide1 * 0.05 * free
          );
          const sideSign = isLeftPart ? 1 : -1;
          const parallaxX = 0.76 + axFlat * sideSign * 0.12;
          const rootWeight = hairRootWeight(anchors.hairRoots, by0, hasSideParent ? gv : 0);
          this.applyHairTransformInPlace(this.tmpX, this.tmpY, rootWeight, parallaxX, 0.76, 0.05);
          this.relaxHairInPlace(by0);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.HAIR_BANGS: {
          if (this.renderConfig.frontHairUnified) {
            this.frontHairInPlace(
              x,
              y,
              bx0,
              by0,
              anchors,
              p,
              part.meta.strandGroup ? b.x + b.w / 2 : NaN
            );
            x = this.tmpX;
            y = this.tmpY;
            break;
          }
          const gv = anchors.hasBangsBounds
            ? Math.max(0, Math.min(1, (by0 - anchors.bangsTopY) / anchors.bangsH))
            : v;
          const tipW = Math.pow(Math.max(0, (gv - 0.18) / 0.82), 1.65);
          const phaseScale = 1 + strandLag * 0.4;
          x +=
            p.ParamHairFront *
            15 *
            tipW *
            phaseScale *
            (this.skull.active ? this.skull.strandWeight(bx0, by0) : 1);
          y -= Math.abs(p.ParamHairFront) * 2.8 * tipW;
          this.applyHairTransformInPlace(
            x,
            y,
            hairRootWeight(anchors.hairRoots, by0, gv),
            0.88,
            0.82,
            0.05
          );
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.AHOGE: {
          const tipFlex = 1 - v;
          y = rootY + (y - rootY) * (1 + p.ParamCatEarBounce * 0.085);
          x += p.ParamAhoge * 11 * tipFlex * tipFlex;
          this.rotate2DInPlace(x, y, rootX, rootY, p.ParamAhoge * 0.36);
          this.applyHeadTransformInPlace(this.tmpX, this.tmpY, 0.72, 0.88, 0.04);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.PROP_HEAD: {
          // Head-mounted props (e.g. defensive-coding iron basin helmet) follow head tilt & bounce cleanly
          y -= p.ParamCatEarBounce * 5.2;
          this.rotate2DInPlace(x, y, rootX, rootY, p.ParamAhoge * 0.045);
          this.applyHeadTransformInPlace(this.tmpX, this.tmpY, 0.92, 0.94, 0.06);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.PROP_HAND: {
          // Held props follow their side's arm sway, breathing bob, and body-turn parallax (1.0 like ARM_LIMB)
          const isRightHand = part.sideSign !== 0 ? part.sideSign < 0 : rootX < this.fHeadBase0X;
          const armSwing = isRightHand ? p.ParamArmR : p.ParamArmL;
          const bob = Math.sin(timeSec * 2.2 + part.hashPhase * 3.1) * 3.4 - this.fBreath * 3.2;
          const sway =
            Math.cos(timeSec * 1.5 + part.hashPhase * 2.4) * 2.2 + p.ParamRibbonSway * 5.0;
          this.rotate2DInPlace(
            x,
            y,
            rootX,
            rootY,
            armSwing * 0.14 + Math.sin(timeSec * 1.8 + part.hashPhase * 3.0) * 0.028
          );
          this.evalBodyPointInPlace(
            this.tmpX + sway + armSwing * 10,
            this.tmpY + bob - Math.abs(armSwing) * 4,
            1.0,
            true
          );
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.PROP_FLOAT: {
          // Floating meme badges & plushie (Server Busy, DeepThink, Blue Whale plushie)
          const bob = Math.sin(timeSec * 2.4 + part.hashPhase * 4.2) * 5.2;
          const drift = Math.cos(timeSec * 1.6 + part.hashPhase * 2.8) * 2.4;
          const tilt = Math.sin(timeSec * 1.9 + part.hashPhase * 3.5) * 0.042 + this.fAzRad * 0.25;
          this.rotate2DInPlace(x, y, rootX, rootY, tilt);
          x = this.tmpX + drift + this.fAx * 0.26;
          y = this.tmpY + bob + this.fAy * 0.16;
          break;
        }
        case Role.FALLBACK_HEAD: {
          this.applyHeadTransformInPlace(x, y, 0.35, 0.35, 0.05);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
        case Role.FALLBACK_BODY:
        default: {
          this.evalBodyPointInPlace(x, y, 1.0, true);
          x = this.tmpX;
          y = this.tmpY;
          break;
        }
      }

      if (
        this.neckJoin &&
        (role === Role.BODY_INNER || role === Role.NECK_SHADOW || role === Role.FACE_BASE)
      ) {
        const [jx, jy] = this.neckJoin;
        const d = Math.hypot((bx0 - jx) * 0.76, by0 - jy) / this.poseSpan;
        if (d < 1.22) {
          // Same projected patch on both sides of an illustrated jaw/neck seam.
          const t = Math.min(1, Math.max(0, (1.22 - d) / 0.88));
          const w = t * t * (3 - 2 * t);
          this.skull.project(bx0, by0, Role.FACE_BASE, false);
          const dx = this.skull.x - this.fHeadBase0X,
            dy = this.skull.y - this.fHeadBase0Y;
          const hx = this.fLiveHeadPivotX + dx * this.fCosHeadRoll - dy * this.fSinHeadRoll;
          const hy = this.fLiveHeadPivotY + dx * this.fSinHeadRoll + dy * this.fCosHeadRoll;
          this.evalBodyPointInPlace(bx0, by0, 1, true);
          const gain = Math.min(
            1,
            6 * (Math.abs(this.fAx) + Math.abs(this.fAy) + Math.abs(this.fAzRad))
          );
          const blend = w * gain;
          x += (hx * 0.68 + this.tmpX * 0.32 - x) * blend;
          y += (hy * 0.68 + this.tmpY * 0.32 - y) * blend;
          if (role === Role.BODY_INNER) {
            // Carry the hidden neck edge under the jaw at either pitch extreme.
            y -= blend * this.poseSpan * (0.095 * Math.abs(this.fAy) + 0.03 * Math.abs(this.fAx));
          }
        }
      }

      if (h9ChainActive) {
        // The part's own deformer already carries every ancestor (nested).
        // Local position = rest + the vertex's own motion before the head transform.
        const lx = this.h9LocalSet ? bx0 + this.h9LocalX - h9StartX : bx0;
        const ly = this.h9LocalSet ? by0 + this.h9LocalY - h9StartY : by0;
        mapHead9AxisPointInto(this.head9AxisStates, h9Chain![0], lx, ly, this.h9MapOut);
        const h9dx = this.h9MapOut[0] - lx;
        const h9dy = this.h9MapOut[1] - ly;
        // The deformers work in the unrolled head's frame; the offset rolls with the head.
        const cosRoll = this.fCosHeadRoll;
        const sinRoll = this.fSinHeadRoll;
        x += cosRoll * h9dx - sinRoll * h9dy;
        y += sinRoll * h9dx + cosRoll * h9dy;
      }
      if (this.bodyShift.active) {
        // Things floating beside her follow the body only part of the way.
        this.bodyShift.project(x, y, this.xy, role === Role.PROP_FLOAT ? 0.45 : 1);
        x = this.xy[0];
        y = this.xy[1];
      }
      dst[i] = x;
      dst[i + 1] = y;
    }

    if (headAnchor) this.skull.clearAnchor();

    if (part.blendOpacity) {
      for (const b of part.blendOpacity) {
        opacity += evalBlendScalar(
          b.keys,
          b.values,
          (p as unknown as Record<string, number>)[b.param]
        );
      }
      opacity = opacity < 0 ? 0 : opacity > 1 ? 1 : opacity;
    }
    part.liveOpacity = opacity;
    part.liveLedGlow = ledGlow;
    part.liveCheekBlush = cheekBlush;
    part.liveSparkleBoost = sparkleBoost;
    part.needsDeform = false;
    part.bufferDirty = true;
    part.lastMetaOpacity = part.meta.opacity;
  }

  /** Draws a clipping part's coverage into the clip texture and binds it for the next draw. */
  private drawClipMask(maskPart: LoadedPart, w: number, h: number, invert = false): void {
    const gl = this.gl;
    if (!this.clipFbo || !this.clipTex || this.clipW !== w || this.clipH !== h) {
      if (!this.clipTex) this.clipTex = gl.createTexture();
      if (!this.clipFbo) this.clipFbo = gl.createFramebuffer();
      gl.activeTexture(gl.TEXTURE1);
      this.cachedTexUnit = 1;
      gl.bindTexture(gl.TEXTURE_2D, this.clipTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.clipFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.clipTex, 0);
      this.clipW = w;
      this.clipH = h;
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.clipFbo);
    }
    this.setStencilTest(false);
    this.setColorMask(true);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.drawPartMesh(maskPart, 1, 0, 0, 0, 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE1);
    this.cachedTexUnit = 1;
    gl.bindTexture(gl.TEXTURE_2D, this.clipTex);
    gl.uniform1i(this.uUseClip, invert ? 2 : 1);
  }

  /** Unbinds the clip texture, so the next mask can be drawn into it. */
  private endClip(): void {
    const gl = this.gl;
    gl.uniform1i(this.uUseClip, 0);
    gl.activeTexture(gl.TEXTURE1);
    this.cachedTexUnit = 1;
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  private setStencilTest(enabled: boolean): void {
    if (this.cachedStencilTest !== enabled) {
      if (enabled) this.gl.enable(this.gl.STENCIL_TEST);
      else this.gl.disable(this.gl.STENCIL_TEST);
      this.cachedStencilTest = enabled;
    }
  }

  private setColorMask(writeColor: boolean): void {
    if (this.cachedColorMask !== writeColor) {
      this.gl.colorMask(writeColor, writeColor, writeColor, writeColor);
      this.cachedColorMask = writeColor;
    }
  }

  private setBlend(enabled: boolean, src: number, dst: number): void {
    if (this.cachedBlendEnabled !== enabled) {
      if (enabled) this.gl.enable(this.gl.BLEND);
      else this.gl.disable(this.gl.BLEND);
      this.cachedBlendEnabled = enabled;
    }
    if (enabled && (this.cachedBlendSrc !== src || this.cachedBlendDst !== dst)) {
      this.gl.blendFunc(src, dst);
      this.cachedBlendSrc = src;
      this.cachedBlendDst = dst;
    }
  }

  private drawPartMesh(
    part: LoadedPart,
    opacity: number,
    ledGlow: number,
    cheekBlush: number,
    sparkleBoost: number,
    mode: DrawMode,
    offsetX = 0,
    offsetY = 0
  ): void {
    const gl = this.gl;

    if (mode === 0 && part.role === Role.FACE_BASE && this.skull.active && this.manifest) {
      const { eyeLCenter: l, eyeRCenter: r } = this.manifest;
      const b = part.meta.bounds,
        unit = this.poseSpan;
      gl.uniform2f(this.uHeadAngles, this.fTurnX, this.fTurnY);
      gl.uniform3f(this.uFaceAxis, b.w / unit, b.h / unit, this.skull.eyeAngle);
      gl.uniform2f(
        this.uFaceOrigin,
        (b.x - (l[0] + r[0]) / 2) / unit,
        (b.y - (l[1] + r[1]) / 2) / unit
      );
      this.setNoseUniforms(this.manifest);
      const prof = this.skull.profile;
      if (prof) {
        for (let i = 0; i < 24; i++) {
          this.skull.edgesAtInPlace(prof.top + ((prof.bot - prof.top) * i) / 23);
          this.faceEdgeData[i * 2] = this.skull.edgeL;
          this.faceEdgeData[i * 2 + 1] = this.skull.edgeR;
        }
        gl.uniform2fv(this.uFaceEdge, this.faceEdgeData);
        gl.uniform3f(this.uFaceRows, prof.top, prof.bot, 1);
      } else {
        gl.uniform3f(this.uFaceRows, 0, 1, 0);
      }
      this.facePass = true;
    } else if (this.facePass) {
      gl.uniform2f(this.uHeadAngles, 0, 0);
      this.facePass = false;
    }
    if (part.bufferDirty) {
      if (this.cachedArrayBuffer !== part.vertexBuffer) {
        gl.bindBuffer(gl.ARRAY_BUFFER, part.vertexBuffer);
        this.cachedArrayBuffer = part.vertexBuffer;
      }
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, part.deformedPositions);
      part.bufferDirty = false;
    }

    const targetVao = mode === 1 ? part.wireVao : part.vao;
    if (this.cachedVao !== targetVao) {
      gl.bindVertexArray(targetVao);
      this.cachedVao = targetVao;
    }

    if (mode !== 1) {
      if (this.cachedTexUnit !== 0) {
        gl.activeTexture(gl.TEXTURE0);
        this.cachedTexUnit = 0;
      }
      if (this.cachedBoundTexture !== part.texture) {
        gl.bindTexture(gl.TEXTURE_2D, part.texture);
        this.cachedBoundTexture = part.texture;
      }
      if (!this.cachedTexUniformBound) {
        gl.uniform1i(this.uTex, 0);
        this.cachedTexUniformBound = true;
      }
    }

    if (this.cachedOffsetX !== offsetX || this.cachedOffsetY !== offsetY) {
      gl.uniform2f(this.uOffsetPx, offsetX, offsetY);
      this.cachedOffsetX = offsetX;
      this.cachedOffsetY = offsetY;
    }
    if (this.cachedOpacity !== opacity) {
      gl.uniform1f(this.uOpacity, opacity);
      this.cachedOpacity = opacity;
    }
    const alphaCutoff = (mode === 2 || mode === 4) && part.role === Role.MOUTH_CAVITY ? 0.12 : 0.32;
    if (this.cachedAlphaCutoff !== alphaCutoff) {
      gl.uniform1f(this.uAlphaCutoff, alphaCutoff);
      this.cachedAlphaCutoff = alphaCutoff;
    }
    if (this.cachedLedGlow !== ledGlow) {
      gl.uniform1f(this.uLedGlow, ledGlow);
      this.cachedLedGlow = ledGlow;
    }
    if (this.cachedCheekBlush !== cheekBlush) {
      gl.uniform1f(this.uCheekBlush, cheekBlush);
      this.cachedCheekBlush = cheekBlush;
    }
    if (this.cachedSparkleBoost !== sparkleBoost) {
      gl.uniform1f(this.uSparkleBoost, sparkleBoost);
      this.cachedSparkleBoost = sparkleBoost;
    }
    if (this.cachedMode !== mode) {
      gl.uniform1i(this.uMode, mode);
      this.cachedMode = mode;
    }
    let vClipX = -1;
    let vClipY = 0;
    if (mode === 0 && part.role === Role.MOUTH_TONGUE_OUT) {
      this.tongue.outLayerCutInto(part.meta.bounds.h, this.vClipScratch);
      vClipX = this.vClipScratch[0];
      vClipY = this.vClipScratch[1];
    }
    if (this.cachedVClipX !== vClipX || this.cachedVClipY !== vClipY) {
      gl.uniform2f(this.uVClip, vClipX, vClipY);
      this.cachedVClipX = vClipX;
      this.cachedVClipY = vClipY;
    }

    if (mode === 1) {
      gl.drawElements(gl.LINES, part.wireIndexCount, gl.UNSIGNED_SHORT, 0);
    } else {
      gl.drawElements(gl.TRIANGLES, part.indexCount, gl.UNSIGNED_SHORT, 0);
    }
  }

  public render(
    params: ParamValues,
    options: RenderOptions,
    sizeOverride?: { width: number; height: number }
  ): void {
    if (this.contextLost) return;
    const gl = this.gl;
    const manifest = this.manifest;
    const anchors = this.anchors;
    if (!manifest || !anchors || this.parts.length === 0) return;

    const dpr = Math.min(
      this.canvas.ownerDocument.defaultView?.devicePixelRatio || window.devicePixelRatio || 1,
      2
    );
    const displayW =
      sizeOverride && Number.isFinite(sizeOverride.width) && sizeOverride.width > 0
        ? Math.max(1, Math.round(sizeOverride.width))
        : Math.max(1, Math.floor(this.canvas.clientWidth * dpr));
    const displayH =
      sizeOverride && Number.isFinite(sizeOverride.height) && sizeOverride.height > 0
        ? Math.max(1, Math.round(sizeOverride.height))
        : Math.max(1, Math.floor(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== displayW || this.canvas.height !== displayH) {
      this.canvas.width = displayW;
      this.canvas.height = displayH;
    }

    this.setStencilTest(false);
    this.setColorMask(true);
    gl.viewport(0, 0, displayW, displayH);
    gl.clearStencil(0);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);

    if (this.cachedProgram !== this.program) {
      gl.useProgram(this.program);
      this.cachedProgram = this.program;
      this.cachedTexUniformBound = false;
      gl.uniform1i(this.uClipMask, 1);
      gl.uniform1i(this.uUseClip, 0);
    }

    if (
      this.cachedCanvasW !== manifest.canvasWidth ||
      this.cachedCanvasH !== manifest.canvasHeight
    ) {
      gl.uniform2f(this.uCanvasSize, manifest.canvasWidth, manifest.canvasHeight);
      this.cachedCanvasW = manifest.canvasWidth;
      this.cachedCanvasH = manifest.canvasHeight;
    }
    if (this.cachedViewportW !== displayW || this.cachedViewportH !== displayH) {
      gl.uniform2f(this.uViewportSize, displayW, displayH);
      this.cachedViewportW = displayW;
      this.cachedViewportH = displayH;
    }
    if (this.cachedZoom !== options.zoom) {
      gl.uniform1f(this.uZoom, options.zoom);
      this.cachedZoom = options.zoom;
    }
    if (this.cachedPanX !== options.panX || this.cachedPanY !== options.panY) {
      gl.uniform2f(this.uPan, options.panX, options.panY);
      this.cachedPanX = options.panX;
      this.cachedPanY = options.panY;
    }

    this.setBlend(true, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    const timeSec = options.timeSec ?? performance.now() / 1000;
    const turnOn = headTurnOn(options.head9AxisEnabled, manifest.capabilities);
    const turnSwitched = turnOn !== this.lastTurnOn;
    this.lastTurnOn = turnOn;
    const frameChanged = this.shouldDeformFrame(params) || turnSwitched || this.head9AxisDirty;
    this.head9AxisDirty = false;

    let anyDirty = frameChanged;
    if (!anyDirty) {
      for (let i = 0; i < this.parts.length; i++) {
        const part = this.parts[i];
        if (part.meta.visible && part.needsDeform) {
          anyDirty = true;
          break;
        }
      }
    }

    // Glued parts are deformed together, so the seam is always computed from fresh positions.
    let glueDirty = false;
    if (this.glues.length) {
      glueDirty = frameChanged;
      for (const g of this.glues) {
        if (g.a.needsDeform || g.b.needsDeform || g.a.meta.grip || g.b.meta.grip) glueDirty = true;
      }
      if (glueDirty) anyDirty = true;
    }

    if (anyDirty) {
      this.prepareFrameKinematics(params, manifest, anchors, timeSec, turnOn);
      for (let i = 0; i < this.parts.length; i++) {
        const part = this.parts[i];
        if (!part.meta.visible) continue;
        if (frameChanged || part.needsDeform || part.meta.grip || (glueDirty && part.glued)) {
          this.deformPart(part, params, anchors);
        }
      }
      this.applyGripBindings();
      if (glueDirty) this.applyGlue(params);
    }

    const layers = this.layers;
    const tongue = this.tongue.plan(
      layers.cavity,
      layers.tongue,
      layers.tongueOut,
      ownAlpha,
      liveAlpha
    );
    const tongueOverLip = tongue.overLipPass ? layers.cavity[tongue.overLipAfter] : null;

    const axNorm = params.ParamAngleX / 30;
    // The key light is fixed in the scene and the head turns under it. A caster standing d px
    // in front of a surface facing n throws its shadow d / (n . l) along the light, away from
    // it: turned away from the light the shadow lengthens and softens, turned toward it it
    // tucks in under the caster. Head angles as the arc-face turn draws them.
    const light = this.renderConfig.light;
    let castX = 0,
      castY = 0,
      castSoft = 1;
    if (light) {
      const yaw = (params.ParamAngleX / 30) * TURN_RAD + (params.ParamBodyAngleX * Math.PI) / 180;
      const pitch = (params.ParamAngleY / 30) * 0.295 + (params.ParamBodyAngleY * Math.PI) / 180;
      const [lx, ly, lz] = light.dir;
      const ndl = Math.max(
        0.2,
        Math.sin(yaw) * Math.cos(pitch) * lx -
          Math.sin(pitch) * ly +
          Math.cos(yaw) * Math.cos(pitch) * lz
      );
      castX = -lx / ndl;
      castY = -ly / ndl;
      castSoft = lz / ndl;
    }
    const mainFringe = this.renderConfig.frontHairUnified ? isMainFringePiece : isMainFringe;
    const fringe = this.fringeFrame.scan(layers.fringe, liveAlpha, mainFringe);
    const fringeLast = fringe.overPassAfter >= 0 ? layers.fringe[fringe.overPassAfter] : null;

    for (const part of this.parts) {
      if (!isDrawn(liveAlpha(part))) continue;
      // A mask-only part is drawn only into other parts' clip masks.
      if (part.meta.maskOnly) continue;

      // The tongue-out layer is cut along its own root line (u_vClip), never by a clip part.
      const clipBy = part.role === Role.MOUTH_TONGUE_OUT ? undefined : part.meta.clipBy;
      const invertClip = part.meta.clipInvert === true;
      const clipMask = clipBy ? this.partMap.get(clipBy) : undefined;
      const maskShown = !!clipMask && clipMask.meta.visible && clipMask.liveOpacity > 0.01;
      // Inverted with no mask showing: nothing is cut away, so the part is drawn whole.
      if (clipBy && (maskShown || !invertClip)) {
        if (clipMask && maskShown) {
          const maskPart = clipMask;
          if (!this.skull.active) {
            this.setStencilTest(true);
            gl.clear(gl.STENCIL_BUFFER_BIT);
            this.setColorMask(false);
            gl.stencilFunc(gl.ALWAYS, 1, 0xff);
            gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
            this.drawPartMesh(maskPart, 1, 0, 0, 0, 2);

            this.setColorMask(true);
            gl.stencilFunc(invertClip ? gl.NOTEQUAL : gl.EQUAL, 1, 0xff);
            gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
            this.drawPartMesh(
              part,
              part.liveOpacity,
              part.liveLedGlow,
              part.liveCheekBlush,
              part.liveSparkleBoost,
              0
            );
            this.setStencilTest(false);
          } else {
            // The mask's coverage goes into a screen-sized texture and the clipped part is
            // multiplied by it, so it ends exactly as softly as the mask does (an iris at
            // the corner of the eye white has no stair steps along the cut).
            this.drawClipMask(maskPart, displayW, displayH, invertClip);
            // A collar-pinned neck's jaw shadow multiplies what it falls on, so it only
            // darkens the skin, and the collar when the chin dips onto it.
            // Parts that ask for it (blend: 'multiply') are drawn the same way.
            const multiply =
              (part.role === Role.NECK_SHADOW && this.fCollarPinned) ||
              part.meta.blend === 'multiply';
            if (multiply) this.setBlend(true, gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA);
            this.drawPartMesh(
              part,
              part.liveOpacity,
              part.liveLedGlow,
              part.liveCheekBlush,
              part.liveSparkleBoost,
              0
            );
            if (multiply) this.setBlend(true, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
            this.endClip();
          }
        }
      } else {
        this.drawPartMesh(
          part,
          part.liveOpacity,
          part.liveLedGlow,
          part.liveCheekBlush,
          part.liveSparkleBoost,
          0
        );
      }

      // A rig with no tongue-out layer: once the last mouth layer is down, the stretched tongue
      // is drawn once more over the lower lip, as a stand-in shape in its own colour.
      if (part === tongueOverLip) {
        for (const inner of layers.tongue) {
          if (!inner.meta.visible) continue;
          const alpha = tongue.overLipAlpha(inner.meta.opacity, this.fOpenAlpha);
          if (isDrawn(alpha)) this.drawPartMesh(inner, alpha, 0, 0, 0, 5);
        }
      }

      // The head's shadow on the back hair: drawn right after the back hair and only inside
      // it, from the live face, side locks and bangs, so it moves with the front hair.
      const backShadow = this.renderConfig.backHairShadow;
      if (backShadow && part === layers.backHairLast && layers.backHairCasters.length) {
        const depth = light ? backShadow.depth : undefined;
        this.drawCastShadow(
          layers.backHairUnder,
          layers.backHairCasters,
          backShadow.alpha,
          depth ? backShadow.soft * castSoft : backShadow.soft,
          BACK_HAIR_SHADOW_COLOR,
          (caster, out) => {
            if (!depth) {
              out[0] = backShadow.offsetX;
              out[1] = backShadow.offsetY;
              return true;
            }
            const d =
              caster.role === Role.FACE_BASE
                ? depth.face
                : caster.role === Role.HAIR_BANGS
                  ? depth.bangs
                  : depth.side;
            out[0] = castX * d;
            out[1] = castY * d;
            return true;
          }
        );
      }

      // The head's shadow on the neck and collar, from the same light: drawn right after the
      // body and only on it, so the jaw and the side locks shade the neck as the head turns.
      const neckShadow = light ? this.renderConfig.neckShadow : undefined;
      if (neckShadow && part.role === Role.BODY_INNER && layers.backHairCasters.length) {
        this.drawCastShadow(
          [part],
          layers.backHairCasters,
          neckShadow.alpha,
          neckShadow.soft * castSoft,
          FRINGE_SHADOW_COLOR,
          (caster, out) => {
            const d =
              caster.role === Role.FACE_BASE
                ? neckShadow.depth.face
                : caster.role === Role.HAIR_SIDE
                  ? neckShadow.depth.side
                  : -1;
            if (d < 0) return false;
            out[0] = castX * d;
            out[1] = castY * d;
            return true;
          }
        );
      }

      // The fringe's shadow on the forehead: drawn right after the face and only inside it.
      if (part.role === Role.FACE_BASE && fringe.active) {
        this.setStencilTest(true);
        gl.clear(gl.STENCIL_BUFFER_BIT);
        this.setColorMask(false);
        gl.stencilFunc(gl.ALWAYS, 1, 0xff);
        gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
        this.drawPartMesh(part, 1, 0, 0, 0, 2);

        this.setColorMask(true);
        gl.stencilFunc(gl.EQUAL, 1, 0xff);
        gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
        const shadow = this.renderConfig.bangsShadow;
        // Leaning in brings the fringe nearer, so its shadow falls a little further.
        const reach = 1 + this.bodyShift.lean * 0.13;
        const lit = light && shadow.depth !== undefined;
        const shadowX = (lit ? castX * shadow.depth! : -axNorm * 4.5) * reach;
        const shadowY = (lit ? castY * shadow.depth! : shadow.offsetY) * reach;
        for (const caster of layers.fringe) {
          if (!drivesFringeEffects(liveAlpha(caster))) continue;
          // One layer casting alone keeps overlapping strands from doubling the shadow.
          if (fringe.mainCastsAlone && !mainFringe(caster)) continue;
          this.drawPartMesh(
            caster,
            fringeShadowAlpha(shadow.alpha, caster.liveOpacity),
            0,
            0,
            0,
            3,
            shadowX,
            shadowY
          );
        }
        this.setStencilTest(false);
      }

      // Brows and lashes showing faintly through the fringe: once, after its last drawn layer.
      if (part === fringeLast) {
        this.setStencilTest(true);
        gl.clear(gl.STENCIL_BUFFER_BIT);
        this.setColorMask(false);
        gl.stencilFunc(gl.ALWAYS, 1, 0xff);
        gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
        for (const strand of layers.fringe) {
          if (drivesFringeEffects(liveAlpha(strand))) this.drawPartMesh(strand, 1, 0, 0, 0, 2);
        }

        this.setColorMask(true);
        gl.stencilFunc(gl.EQUAL, 1, 0xff);
        gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);

        for (let li = 0; li < this.lashThroughParts.length; li++) {
          const tp = this.lashThroughParts[li];
          if (tp.meta.visible && tp.liveOpacity > 0.02) {
            this.drawPartMesh(tp, tp.liveOpacity * 0.28, 0, 0, 0, 0);
          }
        }

        for (let bi = 0; bi < this.browParts.length; bi++) {
          const bp = this.browParts[bi];
          if (bp.meta.visible && bp.liveOpacity > 0.02) {
            this.drawPartMesh(bp, bp.liveOpacity * 0.68, 0, 0, 0, 0);
          }
        }

        this.setStencilTest(false);
      }
    }

    if (options.showMeshWireframe) {
      this.setBlend(true, gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      for (const part of this.parts) {
        if (!part.meta.visible || part.liveOpacity <= 0.05) continue;
        this.drawPartMesh(part, 0.45, 0, 0, 0, 1);
      }
    }

    // Leave no dangling VAO bound after frame completion
    gl.bindVertexArray(null);
    this.cachedVao = null;
  }

  public isOpaqueAtClientPoint(clientX: number, clientY: number, alphaThreshold = 12): boolean {
    if (this.disposed || this.gl.isContextLost()) return false;
    const rect = this.canvas.getBoundingClientRect();
    const coords = resolveCanvasPixelCoords(
      clientX,
      clientY,
      rect,
      this.canvas.width,
      this.canvas.height
    );
    if (!coords) return false;
    this.hitPixel[3] = 0;
    this.gl.readPixels(
      coords.glX,
      coords.glY,
      1,
      1,
      this.gl.RGBA,
      this.gl.UNSIGNED_BYTE,
      this.hitPixel
    );
    return this.hitPixel[3] >= alphaThreshold;
  }

  /** Midpoint of the eyes at rest, in client pixels, in the view last drawn. */
  public faceClientPoint(): { x: number; y: number } | null {
    const m = this.manifest;
    if (!m || this.disposed) return null;
    const r = this.canvas.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    // Same fit, zoom and pan as the vertex shader.
    const modelAspect = m.canvasWidth / m.canvasHeight;
    const viewAspect = r.width / r.height;
    const sx = viewAspect > modelAspect ? modelAspect / viewAspect : 1;
    const sy = viewAspect > modelAspect ? 1 : viewAspect / modelAspect;
    const zoom = Number.isFinite(this.cachedZoom) ? this.cachedZoom : 1;
    const panX = Number.isFinite(this.cachedPanX) ? this.cachedPanX : 0;
    const panY = Number.isFinite(this.cachedPanY) ? this.cachedPanY : 0;
    const ex = (m.eyeLCenter[0] + m.eyeRCenter[0]) / 2;
    const ey = (m.eyeLCenter[1] + m.eyeRCenter[1]) / 2;
    const clipX = ((ex / m.canvasWidth) * 2 - 1) * sx * zoom + panX;
    const clipY = -((ey / m.canvasHeight) * 2 - 1) * sy * zoom + panY;
    return { x: r.left + ((clipX + 1) / 2) * r.width, y: r.top + ((1 - clipY) / 2) * r.height };
  }

  public getManifest() {
    return this.manifest;
  }

  public captureSnapshot(): string {
    return this.canvas.toDataURL('image/png');
  }

  public dispose(): void {
    this.loadVersion++;
    this.disposed = true;
    this.canvas.removeEventListener('webglcontextlost', this.handleContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.handleContextRestored);
    const gl = this.gl;

    if (!this.contextLost) {
      for (const entry of this.rigCache) {
        this.releaseParts(entry.parts);
      }
      gl.bindVertexArray(null);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
      gl.deleteProgram(this.program);
      if (this.clipFbo) gl.deleteFramebuffer(this.clipFbo);
      if (this.clipTex) gl.deleteTexture(this.clipTex);
    }
    this.clipFbo = null;
    this.clipTex = null;
    this.rigCache = [];
    this.dropCharacter();
    this.manifest = null;
    this.resetGlStateCache();
  }
}
