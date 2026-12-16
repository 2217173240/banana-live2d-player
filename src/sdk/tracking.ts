/**
 * Public tracking entry point for `banana-live2d-player/tracking`.
 * Optional peer dependency: `@mediapipe/tasks-vision` (lazily loaded by WebcamFaceTracker).
 */

export {
  DEFAULT_MEDIAPIPE_MODEL_PATH,
  DEFAULT_MEDIAPIPE_WASM_PATH,
  WebcamFaceTracker,
  mapWebcamBodyPosition,
  mapWebcamHeadAngles,
  matrixToEulerDeg,
  matrixToTranslation,
  type WebcamFaceTrackerOptions,
  type WebcamHeadAngles,
} from '../engine/faceTracker.ts';
export * from '../engine/gyroTracker.ts';
export * from '../engine/iphoneTracker.ts';
export * from '../engine/arkitMouthCheek.ts';
export * from '../engine/trackingMouth.ts';
export * from '../engine/petFaceCompensation.ts';
export * from '../engine/trackingSourceState.ts';
export {
  DEFAULT_FACE_TRACKING_CONFIG,
  createDefaultTrackingConfig,
  mergeTrackingConfig,
  type FaceTrackingConfig,
  type IPhoneBridgeStatus,
  type PhysicsExternalForce,
  type SharedStudioControl,
  type TrackingMode,
  type TrackingSource,
  type TrackingTelemetry,
} from '../types/live2d.ts';
