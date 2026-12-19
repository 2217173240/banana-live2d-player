/**
 * Public tracking entry point for `banana-live2d-player/tracking`.
 * Lazily loads `@mediapipe/tasks-vision` in WebcamFaceTracker.
 */

export {
  DEFAULT_MEDIAPIPE_MODEL_PATH,
  DEFAULT_MEDIAPIPE_WASM_PATH,
  WebcamFaceTracker,
  computeMonotonicVideoTimestampMs,
  isVideoFrameReady,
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
  WEBCAM_FPS_LIMIT_OPTIONS,
  createWebcamFramePacer,
  normalizeWebcamFpsLimit,
  shouldPaceWebcamFrame,
  type WebcamFramePacer,
} from '../engine/webcamFramePacing.ts';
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
  type WebcamFpsLimit,
} from '../types/live2d.ts';
