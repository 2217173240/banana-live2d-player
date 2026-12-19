/**
 * Dedicated opt-in MediaPipe webcam tracking entry point for `banana-live2d-player/tracking/webcam`.
 * Lazily loads `@mediapipe/tasks-vision` when `WebcamFaceTracker.start()` is called.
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
export {
  WEBCAM_FPS_LIMIT_OPTIONS,
  createWebcamFramePacer,
  normalizeWebcamFpsLimit,
  shouldPaceWebcamFrame,
  type WebcamFramePacer,
} from '../engine/webcamFramePacing.ts';
export type { WebcamFpsLimit } from '../types/live2d.ts';
