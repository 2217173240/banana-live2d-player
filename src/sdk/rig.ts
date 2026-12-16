/**
 * Public rig validation, schema, and deformer math entry point for `banana-live2d-player/rig`.
 * Zero runtime npm dependencies.
 */

export { checkRig, type RigCheckOptions, type RigCheckResult } from '../characters/rigCheck.ts';
export {
  PHYSICS_MAX_NODES,
  RIG_FORMAT,
  RigValidationError,
  deriveRigCapabilities,
  isBustTorsoPartId,
  parseRigManifest,
  resolveRigBust,
  unknownPartKeys,
  type RemoteRigRebindConfig,
  type RigIssue,
  type UnknownPartKey,
} from '../characters/parseRig.ts';
export {
  HEAD_9_AXIS_POSE_KEYS,
  createHead9AxisDeformerState,
  evalLatticeDeltaInto,
  interpolateHead9AxisGridNInto,
  interpolateHead9AxisRotation,
  mapHead9AxisPointInto,
  updateHead9AxisDeformerState,
  type Head9AxisDeformer,
  type Head9AxisDeformerState,
  type Head9AxisGridPose,
  type Head9AxisGridSet,
  type Head9AxisPoseKey,
  type Head9AxisRect,
  type HeadTurnConfig,
} from '../engine/head9Axis.ts';
export {
  ROLE_INFO,
  checkPartRoles,
  declaredRole,
  roleInfo,
  sideSign,
  wantsHeadDeformer,
  type RoleCarrier,
  type RoleFamily,
  type RoleIssue,
} from '../engine/rigRoles.ts';
export {
  compileKeyforms,
  evalKeyformsInto,
  keyformCount,
  keyformDefaultIndices,
  type KeyformDetail,
  type KeyformPose,
  type RigKeyforms,
} from '../engine/keyforms.ts';
export { mirrorKeyforms, mirrorParam, mirrorPose } from '../engine/keyformMirror.ts';
export { controlMatrix, expandPose, fitPose } from '../engine/controlGrid.ts';
export {
  brushWeight,
  evalBlendScalar,
  type RigBlend,
  type VertexOffsets,
} from '../engine/blends.ts';
export { applyGlues, gluePairs, glueStrengthAt, type RigGlue } from '../engine/glue.ts';
export type { AngleFadeAxis, PartAngleFade } from '../engine/angleFade.ts';
export { evalCubicWarpDelta, type Vec2 } from '../engine/bezierWarp.ts';
export { HAIR_KEYFORM_MAX_V, type HairDome } from '../engine/hairKeyforms.ts';
export type { PhysicsChainSpec, PhysicsIntensity } from '../engine/physicsChains.ts';
