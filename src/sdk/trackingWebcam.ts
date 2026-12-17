/**
 * Dedicated opt-in MediaPipe webcam tracking entry point for `banana-live2d-player/tracking/webcam`.
 * Lazily loads `@mediapipe/tasks-vision` when `WebcamFaceTracker.start()` is called.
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
