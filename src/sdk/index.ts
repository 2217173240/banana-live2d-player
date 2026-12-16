/**
 * Public core entry point for `banana-live2d-player`.
 * Zero runtime npm dependencies — pure WebGL2 renderer, physics, rig parser, and core types.
 */

export { loadRigFromUrl, resolveRigAssetUrl, type LoadRigUrlOptions } from './loader.ts';
export {
  CuteRigPlayer,
  createDefaultPhysicsConfig,
  createDefaultRenderOptions,
  createPlayer,
  type CuteRigPlayerOptions,
  type PlayerRendererLike,
  type PlayerViewOptions,
} from './player.ts';
export {
  Live2DWebGLRenderer,
  type Live2DWebGLRendererOptions,
  type LoadRigOptions,
} from '../engine/webglRenderer.ts';
export { Live2DPhysicsEngine } from '../engine/physics.ts';
export { parseRigManifest, deriveRigCapabilities } from '../characters/parseRig.ts';
export {
  Role,
  ROLE_NAMES,
  isRigRole,
  resolveRole,
  roleFromName,
  movesWithHead,
  isEyeRole,
  isMouthRole,
  followsGaze,
  type RigRole,
  type PartSide,
} from '../engine/rigRoles.ts';
export { resolveCanvasPixelCoords, type CanvasRectLike } from '../engine/canvasCoords.ts';
export { computeMouthScaleX, computePoutBlend, MouthDetail } from '../engine/fineMouth.ts';
export { TongueFrame, TONGUE_OPENS_MOUTH, TONGUE_STARTS } from '../engine/tongue.ts';
export {
  computeTailSpineSet,
  computeUnifiedSkirtBounds,
  resolveArmAnchor,
  resolveHeadFinAnchor,
  selectTailSpine,
  type AnchorPartLike,
  type TailSpineMetrics,
  type TailSpineSet,
  type UnifiedSkirtBounds,
} from '../engine/rigAnchors.ts';
export {
  EXPRESSION_PRESETS,
  PARAM_DEFINITIONS,
  VOWEL_PRESETS,
  createDefaultParams,
  haveParamsChanged,
  type CharacterId,
  type CharacterRenderConfig,
  type ExpressionPreset,
  type Live2DPartMeta,
  type ParamDefinition,
  type ParamGroupId,
  type ParamId,
  type ParamValues,
  type PartAngleFade,
  type PartDrape,
  type PartGrip,
  type PartRect,
  type PhysicsConfig,
  type PhysicsExternalForce,
  type RenderOptions,
  type RigCapabilities,
  type RigManifest,
  type VowelPreset,
} from '../types/live2d.ts';
export type {
  BackHairShadow,
  EyeGazeConfig,
  FaceTurnShape,
  HairPhysicsTuning,
  HeadTurnConfig,
  RigBustConfig,
  SceneLight,
} from '../characters/types.ts';
