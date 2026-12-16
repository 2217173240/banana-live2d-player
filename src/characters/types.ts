import type { ArmSwingConfig } from '../engine/armFrame.ts';
import type { RigGlue } from '../engine/glue.ts';
import type { Creator } from './creator';
import type { ExpressionPreset, Live2DPartMeta, VowelPreset } from '../types/live2d';
import type { HeadTurnConfig } from '../engine/head9Axis';
import type { PhysicsChainSpec } from '../engine/physicsChains';
import type { RigBlend } from '../engine/blends';

declare const CHARACTER_ID_BRAND: unique symbol;

/** Branded character identifier created exclusively by the pack registry boundary. */
export type CharacterId = string & { readonly [CHARACTER_ID_BRAND]: true };

export type PackLocale = 'zh-CN' | 'zh-TW' | 'en' | 'ja' | 'ko';

export interface CharacterPackCopy {
  name: string;
  studioTitle: string;
  tagline: string;
  featureHint: string;
  keywords: string;
}

export interface EyeGazeConfig {
  irisX: number;
  irisUpY: number;
  irisDownY: number;
  pupilX: number;
  pupilUpY: number;
  pupilDownY: number;
  highlightMainX: number;
  highlightMainY: number;
  highlightSubX: number;
  highlightSubY: number;
}

export interface CharacterRenderConfig {
  bangsShadow: {
    alpha: number;
    offsetY: number;
    /**
     * How far the fringe stands in front of the forehead, canvas px. With render.light the
     * shadow is cast from the light each frame instead of using offsetY.
     */
    depth?: number;
  };
  /** The scene's key light, for shadows cast live (render.bangsShadow.depth, backHairShadow.depth). */
  light?: SceneLight;
  eyeGaze?: EyeGazeConfig;
  /**
   * Canvas y (0-1, like the rig's neckPivot) of the collar's top edge under the chin, for a
   * rig whose neck pivot sits inside a high collar. The neck bends only above it; the
   * collar below moves with the body.
   */
  collarTop?: number;
  /**
   * How much the chest and shoulders rise and sink with the head's up/down angle
   * (ParamAngleY), as a multiplier of the default (1). 0 keeps the body still while the head
   * nods, as in the official Cubism tutorials; the neck then shows its own stretch.
   */
  shoulderLift?: number;
  /**
   * Upper lashes ride the eye white's closing lid and thin out, so the shut eye is the lash
   * itself; the closed-eye layer is then only used for smile-closed eyes. Lower lashes ride
   * the white's bottom edge the same way, so none of the face shows under a narrowed eye.
   */
  lashBend?: boolean;
  /**
   * Mouth outlines keep their drawn width as the mouth stretches: the open mouth's layers and
   * the rounded mouth get a vertex every pixel, and those near the outline keep their rest
   * distance to it, so A, I, E, O and U all show the same line.
   */
  mouthLine?: boolean;
  /**
   * Per-character hair physics tuning on top of the user's physics settings. Both default to 1.
   * `damping` scales the hair chains' damping (bangs, side, back, ahoge): higher settles faster.
   * `impulse` scales how hard head and body motion flings the hair.
   */
  hairPhysics?: HairPhysicsTuning;
  /**
   * Bangs and side locks move as one head of hair: the same depth on head turns and the same
   * sway at the same height, so a side lock never slides against the bangs next to it.
   */
  frontHairUnified?: boolean;
  /**
   * How much of a head tilt (ParamAngleZ) long hair below the neck takes back as it hangs, 0 to
   * 1. The default 0.58 suits hair to the shoulder blades; hair to the waist or knees swings out
   * like a board at that, and wants 0.85 or more.
   */
  hairHang?: number;
  /**
   * Arc-face turn: the roots of the bangs and side locks stay on the crown (rigging spec: the
   * roots on top of the head do not move). Points above at[1] take the head surface's motion
   * at `at` (as hair of `kind` has it there, like a hat's headAnchor); below, the pin fades
   * out over `band` px and the strands turn by their own field.
   */
  hairRootPin?: {
    at: readonly [number, number];
    kind: 'bangs' | 'side' | 'back' | 'headwear';
    band: number;
  };
  /**
   * Arc-face turn, the back of the head as a globe (rigging spec §5.3): the back hair's
   * outline stays put while the hair inside it turns, so hair hidden at rest rolls out from
   * behind the head instead of the whole layer sliding. `rim` px: how far in from the outline
   * the turn reaches full strength. Applies above the neck; hanging lengths are unchanged.
   */
  backHairGlobe?: { rim: number };
  /**
   * With render.light: the jaw (face) and side locks cast a soft shadow on the body layer, so
   * the neck and collar are shaded under the head and the shadow moves as it turns and nods.
   * depth: how far in front of the neck each caster stands, canvas px.
   */
  neckShadow?: { alpha: number; soft: number; depth: { face: number; side: number } };
  /**
   * Arc-face rigs, BodyAngleX: the upper torso turns as a cylinder. The front of the chest
   * (collar, bow) travels `front` eye spans toward the turn at full BodyAngleX while the
   * shoulders' outline holds, so the near side widens and the far side narrows; the near
   * collarbone drops and the far one rises by `clavicle` spans at the shoulder.
   */
  torsoTurn?: { front: number; clavicle: number };
  /**
   * The face, side locks and bangs cast a soft shadow on the back hair, drawn live so it
   * follows the front hair as it sways (for back hair art without a painted-in shadow).
   * Offsets in canvas px; `soft` spreads the edge over that many px.
   */
  backHairShadow?: BackHairShadow;
}

export interface BackHairShadow {
  alpha: number;
  offsetX: number;
  offsetY: number;
  soft: number;
  /**
   * How far in front of the back hair each kind of caster stands, canvas px. With render.light
   * the shadow is cast from the light each frame: offset and softness follow the head's turn.
   */
  depth?: { face: number; side: number; bangs: number };
}

/** A directional light: unit vector toward the light, x right, y down, z toward the viewer. */
export interface SceneLight {
  dir: readonly [number, number, number];
}

export interface HairPhysicsTuning {
  damping: number;
  impulse: number;
}

export interface CharacterAvatarConfig {
  candidates: readonly string[];
  badgeStyle: 'icon' | 'portrait';
}

export type PropAttachAnchor =
  | 'head'
  | 'head_float'
  | 'hand_R'
  | 'hand_L'
  | 'shoulder_R'
  | 'shoulder_L';

export interface CharacterPropSpec {
  readonly id: string;
  readonly icon: string;
  readonly attach: PropAttachAnchor;
  readonly label: Partial<Record<PackLocale, string>> & {
    readonly 'zh-CN': string;
    readonly en: string;
  };
  readonly keywords: string;
}

export interface CharacterRemoteSource extends RemoteSourceMirrors {
  readonly repoSpec: string;
  readonly repoUrl: string;
  readonly author: string;
  readonly assetBaseUrl: string;
  readonly fallbackAssetBaseUrl?: string;
}

/** What a remote package adds when it has a second host to fall back on, or was asked for by a ref that can move. */
type RemoteSourceMirrors = Readonly<{
  /** rig.json on the fallback host, so that a fallback load takes the rig and its images from one place. */
  fallbackRigUrl?: string;
  /** Whether the package was asked for by a ref that can move (a branch), not by a tag or a commit. */
  isFloatingRef?: boolean;
  /** That moving ref, e.g. "main". Part URLs that name it are pointed at the commit that was fetched. */
  floatingSourceRef?: string;
  /** The repository's root on the main host at the fetched commit; assetBaseUrl is a folder under it. */
  repoBaseUrl?: string;
  /** The same root on the fallback host. */
  fallbackRepoBaseUrl?: string;
}>;

export interface CharacterPack {
  readonly schema: 1;
  readonly creator?: Creator;
  readonly id: CharacterId;
  readonly order: number;
  readonly disabled?: boolean;
  /** Optional picker collection (e.g. `ai-girls`); packs without one are top-bar capsules. */
  readonly collection?: string;
  readonly accent: string;
  readonly assetBase: string;
  readonly rigUrl: string;
  readonly avatar: CharacterAvatarConfig;
  readonly render: CharacterRenderConfig;
  readonly props: readonly CharacterPropSpec[];
  readonly license: string;
  readonly i18n: Partial<Record<PackLocale, CharacterPackCopy>> & {
    readonly 'zh-CN': CharacterPackCopy;
    readonly en: CharacterPackCopy;
  };
  readonly remoteSource?: CharacterRemoteSource;
}

/** Capabilities derived purely from a loaded rig's parts — never hardcoded per character. */
export interface RigCapabilities {
  readonly ledGlow: boolean;
  readonly whaleTail: boolean;
  readonly headFins: boolean;
  readonly catEars: boolean;
  readonly starryEyes: boolean;
  /** Torso layers carry a chest region that the local bust mesh-deform field can drive. */
  readonly bust: boolean;
  /** The rig has head deformers, or parts that fade with the head's angle: the head-turn switch applies to it. */
  readonly head9Axis: boolean;
}

/**
 * Resolved bust (chest) region in canvas pixels for the local mesh-deformation field.
 * `left` / `right` follow the character's own sides (same convention as eyeLCenter / eyeRCenter).
 */
export interface RigBustConfig {
  readonly left: readonly [number, number];
  readonly right: readonly [number, number];
  /** Elliptical influence radius [rx, ry] in pixels; the field falls to exactly zero at the rim. */
  readonly radius: readonly [number, number];
  /** Per-rig motion multiplier (flat chest ≈ 0.4, full ≈ 1.0). */
  readonly amount: number;
  /** True when the rig author placed the anchors; false when estimated from face landmarks. */
  readonly explicit: boolean;
}

/** Per-character shaping of the procedural head turn (rig.json faceTurn.shape). */
export interface FaceTurnShape {
  /** Widens the far eye about its own center on a full turn, as a fraction of its width. */
  readonly farEye?: number;
  /** Lean of the face's horizontal lines on a level turn, looking up and looking down. */
  readonly tiltLevel?: number;
  readonly tiltUp?: number;
  readonly tiltDown?: number;
  /** Looking up, lowers what lies above the eye line in proportion to its height: the forehead foreshortens. */
  readonly foreheadUp?: number;
  /** Looking down, raises what lies below the eye line in proportion to its depth: the lower face foreshortens. */
  readonly lowerDown?: number;
  /** Multiplies how much the eye line and brows bow (n looking up, U looking down). */
  readonly bow?: number;
  /** Bends the mouth into an n looking up and a U looking down, in spans at its corners. */
  readonly mouthBow?: number;
  /** Looking up, extra neck length between the collar and the jaw, as a fraction of the neck. */
  readonly neckUp?: number;
  /** Looking up, how much further the jaw's shadow reaches down the neck (1 = twice as far). */
  readonly jawShadowUp?: number;
  /** On a full turn, moves the near-side side hair back out by this many spans, off the near cheek. */
  readonly sideHairNear?: number;
  /** Extra nod at full AngleY, in radians, rotating each point about an axis behind the face by its depth. */
  readonly pitchExtra?: number;
  /** pitchExtra looking down, when it differs from looking up. */
  readonly pitchExtraDown?: number;
  /** Looking down, raises the mouth toward the nose by this many spans. */
  readonly mouthDown?: number;
  /** Looking up, widens the top of the neck toward the jaw (1 = twice as wide at the head). */
  readonly neckFlareUp?: number;
  /** 0–1: how firmly the hidden top of the neck hangs from the jaw on a collar-pinned rig. */
  readonly neckHang?: number;
  /** Each eye's lids arch into an n looking up (corners drop), flatten looking down. 0 = off. */
  readonly eyeArch?: number;
  /** Looking down the upper lid comes down over the eye (half closed). 0 = off. */
  readonly eyeLidDown?: number;
}

/** Normalized schema-2 RigManifest with guaranteed pixel-space anchors and part pivots. */
export interface ParsedRigManifest {
  readonly faceTurn?: {
    readonly chinHeight: number;
    readonly neckJoin?: readonly [number, number];
    /** Per-character shaping of the procedural head turn; omitted fields keep the defaults. */
    readonly shape?: FaceTurnShape;
  };
  readonly schema: 2;
  readonly packId: CharacterId;
  readonly contentHash: string;
  readonly modelName: string;
  readonly version: string;
  readonly canvasWidth: number;
  readonly canvasHeight: number;
  readonly headPivot: readonly [number, number];
  readonly neckPivot: readonly [number, number];
  readonly eyeLCenter: readonly [number, number];
  readonly eyeRCenter: readonly [number, number];
  readonly mouthCenter: readonly [number, number];
  readonly parts: Live2DPartMeta[];
  readonly bust: RigBustConfig | null;
  readonly head9Axis: HeadTurnConfig | null;
  /** Pendulum chains from rig.json `physics.chains`, or null for the engine's built-in chains. */
  readonly physics: readonly PhysicsChainSpec[] | null;
  /** Physics step rate from rig.json physics.fps, or null for the default 60. */
  readonly physicsFps: number | null;
  /** The character's own expressions (rig.json `expressions`), or null for the shared presets. */
  readonly expressions: readonly ExpressionPreset[] | null;
  /** The character's own mouth shapes REST/A/I/U/E/O (rig.json `visemes`), or null for the shared ones. */
  readonly visemes: readonly VowelPreset[] | null;
  /** Blend layers from rig.json `blends` (empty when none). */
  readonly blends: readonly RigBlend[];
  /** Seams kept closed between parts (applied after every part is deformed). */
  readonly glue: readonly RigGlue[];
  /** Arm swing amplitudes and the keep-in-frame limit (rig.json "armSwing"), or null for the defaults. */
  readonly armSwing: ArmSwingConfig | null;
  readonly capabilities: RigCapabilities;
}

export type { HeadTurnConfig } from '../engine/head9Axis';
