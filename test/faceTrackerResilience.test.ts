import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  DeviceGyroTracker,
  WebcamFaceTracker,
  computeMonotonicVideoTimestampMs,
  createDefaultTrackingConfig,
  isVideoFrameReady,
} from '../src/tracking.ts';

function createIdentityMatrix() {
  return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -40, 1]);
}

function createTurnedMatrix() {
  const rad = Math.PI / 180;
  const x = -15 * rad;
  const y = -20 * rad;
  const cx = Math.cos(x);
  const sx = Math.sin(x);
  const cy = Math.cos(y);
  const sy = Math.sin(y);
  return new Float32Array([
    cy,
    0,
    -sy,
    0,
    sy * sx,
    cx,
    cy * sx,
    0,
    sy * cx,
    -sx,
    cy * cx,
    0,
    0,
    0,
    -40,
    1,
  ]);
}

function setTrackerInternals(
  tracker: WebcamFaceTracker,
  fields: { running: boolean; video: unknown; landmarker: unknown }
): void {
  const raw = tracker as unknown as Record<string, unknown>;
  raw.running = fields.running;
  raw.video = fields.video;
  raw.landmarker = fields.landmarker;
}

test('isVideoFrameReady rejects unready or zero-dimension video elements', () => {
  assert.equal(isVideoFrameReady(null), false);
  assert.equal(isVideoFrameReady({ readyState: 1, videoWidth: 640, videoHeight: 480 }), false);
  assert.equal(isVideoFrameReady({ readyState: 4, videoWidth: 0, videoHeight: 480 }), false);
  assert.equal(isVideoFrameReady({ readyState: 4, videoWidth: 640, videoHeight: 0 }), false);
  assert.equal(
    isVideoFrameReady({ readyState: 4, videoWidth: Number.NaN, videoHeight: 480 }),
    false
  );
  assert.equal(isVideoFrameReady({ readyState: 2, videoWidth: 640, videoHeight: 480 }), true);
});

test('computeMonotonicVideoTimestampMs enforces strictly increasing non-negative integer timestamps', () => {
  assert.equal(computeMonotonicVideoTimestampMs(0, -1), 0);
  assert.equal(computeMonotonicVideoTimestampMs(-5, -1), 0);
  assert.equal(computeMonotonicVideoTimestampMs(100.9, -1), 100);
  assert.equal(computeMonotonicVideoTimestampMs(100.9, 100), 101);
  assert.equal(computeMonotonicVideoTimestampMs(95.2, 101), 102);
  assert.equal(computeMonotonicVideoTimestampMs(Number.NaN, 102), 103);
  assert.equal(computeMonotonicVideoTimestampMs(150.7, 103), 150);
  assert.equal(computeMonotonicVideoTimestampMs(100, 100.7), 101);
  assert.equal(computeMonotonicVideoTimestampMs(42.9, Number.NaN), 42);
});

test('WebcamFaceTracker skips zero-dimension frames without invoking detectForVideo', () => {
  const tracker = new WebcamFaceTracker();
  const cfg = createDefaultTrackingConfig({ mode: 'webcam', mirror: true });
  let detectCalls = 0;
  let videoWidth = 0;
  let videoHeight = 0;

  setTrackerInternals(tracker, {
    running: true,
    video: {
      readyState: 4,
      get videoWidth() {
        return videoWidth;
      },
      get videoHeight() {
        return videoHeight;
      },
      currentTime: 1.0,
    },
    landmarker: {
      detectForVideo: () => {
        detectCalls++;
        return {
          faceLandmarks: [[{ x: 0.5, y: 0.5, z: 0 }]],
          faceBlendshapes: [{ categories: [] }],
          facialTransformationMatrixes: [{ rows: 4, columns: 4, data: createIdentityMatrix() }],
        };
      },
    },
  });

  const skipped = tracker.step(cfg);
  assert.equal(detectCalls, 0);
  assert.equal(skipped.params, null);
  assert.equal(skipped.telemetry.faceDetected, false);

  videoWidth = 640;
  videoHeight = 480;
  const ready = tracker.step(cfg);
  assert.equal(detectCalls, 1);
  assert.equal(ready.telemetry.faceDetected, true);
});

test('WebcamFaceTracker enforces monotonic integer timestamps across coarse clocks and restarts', () => {
  const tracker = new WebcamFaceTracker();
  const cfg = createDefaultTrackingConfig({ mode: 'webcam', mirror: true });
  const seenTimestamps: number[] = [];
  let fakeNow = 1000.9;
  const prevNow = performance.now;
  performance.now = () => fakeNow;
  try {
    let videoTime = 0.1;
    const video = {
      readyState: 4,
      videoWidth: 640,
      videoHeight: 480,
      get currentTime() {
        return videoTime;
      },
    };
    const landmarker = {
      detectForVideo: (_v: unknown, ts: number) => {
        seenTimestamps.push(ts);
        return {
          faceLandmarks: [[{ x: 0.5, y: 0.5, z: 0 }]],
          faceBlendshapes: [{ categories: [] }],
          facialTransformationMatrixes: [{ rows: 4, columns: 4, data: createIdentityMatrix() }],
        };
      },
    };

    setTrackerInternals(tracker, { running: true, video, landmarker });
    tracker.step(cfg);

    videoTime = 0.2;
    fakeNow = 1000.95;
    tracker.step(cfg);

    videoTime = 0.3;
    fakeNow = 999.1;
    tracker.step(cfg);

    tracker.stop();
    setTrackerInternals(tracker, { running: true, video, landmarker });
    videoTime = 0.4;
    fakeNow = 1000.0;
    tracker.step(cfg);

    assert.deepEqual(seenTimestamps, [1000, 1001, 1002, 1003]);
  } finally {
    performance.now = prevNow;
  }
});

test('WebcamFaceTracker catches detectForVideo exceptions and handles empty inner landmark lists', () => {
  const tracker = new WebcamFaceTracker();
  const cfg = createDefaultTrackingConfig({ mode: 'webcam', mirror: true });
  let shouldThrow = true;
  let videoTime = 1.0;

  setTrackerInternals(tracker, {
    running: true,
    video: {
      readyState: 4,
      videoWidth: 640,
      videoHeight: 480,
      get currentTime() {
        return videoTime;
      },
    },
    landmarker: {
      detectForVideo: () => {
        if (shouldThrow) throw new Error('Transient MediaPipe GPU error');
        return {
          faceLandmarks: [[]],
          faceBlendshapes: [],
          facialTransformationMatrixes: [],
        };
      },
    },
  });

  const errTick = tracker.step(cfg);
  assert.equal(errTick.params, null);
  assert.equal(errTick.telemetry.faceDetected, false);

  shouldThrow = false;
  videoTime = 1.1;
  const emptyFresh = tracker.step(cfg);
  assert.equal(emptyFresh.params, null);
  assert.equal(emptyFresh.telemetry.faceDetected, false);

  const emptyDup = tracker.step(cfg);
  assert.equal(emptyDup.params, null);
  assert.equal(emptyDup.telemetry.faceDetected, false);
});

test('WebcamFaceTracker keeps duplicate-frame telemetry consistent on wide eyes and face loss', () => {
  const tracker = new WebcamFaceTracker();
  const cfg = createDefaultTrackingConfig({ mode: 'webcam', mirror: true });
  let videoTime = 1.0;
  let facePresent = true;

  setTrackerInternals(tracker, {
    running: true,
    video: {
      readyState: 4,
      videoWidth: 640,
      videoHeight: 480,
      get currentTime() {
        return videoTime;
      },
    },
    landmarker: {
      detectForVideo: () => {
        if (!facePresent) {
          return { faceLandmarks: [], faceBlendshapes: [], facialTransformationMatrixes: [] };
        }
        return {
          faceLandmarks: [[{ x: 0.5, y: 0.5, z: 0 }]],
          faceBlendshapes: [
            {
              categories: [
                { categoryName: 'eyeBlinkLeft', score: 0.05 },
                { categoryName: 'eyeBlinkRight', score: 0.08 },
                { categoryName: 'eyeWideLeft', score: 0.9 },
                { categoryName: 'eyeWideRight', score: 0.9 },
              ],
            },
          ],
          facialTransformationMatrixes: [{ rows: 4, columns: 4, data: createTurnedMatrix() }],
        };
      },
    },
  });

  const fresh = tracker.step(cfg);
  const dup = tracker.step(cfg);
  assert.equal(fresh.telemetry.eyeBlinkL, 0.05);
  assert.equal(dup.telemetry.eyeBlinkL, 0.05);
  assert.equal(dup.telemetry.eyeBlinkR, 0.08);
  assert.ok(dup.telemetry.eyeBlinkL >= 0 && dup.telemetry.eyeBlinkR >= 0);

  facePresent = false;
  videoTime = 1.1;
  const lostFresh = tracker.step(cfg);
  const lostDup = tracker.step(cfg);
  assert.equal(lostFresh.params, null);
  assert.equal(lostFresh.telemetry.faceDetected, false);
  assert.equal(lostDup.params, null);
  assert.equal(lostDup.telemetry.faceDetected, false);
  assert.equal(lostDup.telemetry.headYaw, 0);
});

test('DeviceGyroTracker cancels pending iOS permission prompts on stop() and concurrent start()', async () => {
  const prevWindow = globalThis.window;
  let resolveFirst: ((v: 'granted' | 'denied') => void) | undefined;
  let callCount = 0;

  const mockWindow = {
    isSecureContext: true,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    setTimeout: () => 1,
    clearTimeout: () => undefined,
    DeviceOrientationEvent: {
      requestPermission: () => {
        callCount++;
        if (callCount === 1) {
          return new Promise<'granted' | 'denied'>((resolve) => {
            resolveFirst = resolve;
          });
        }
        return Promise.resolve<'granted' | 'denied'>('granted');
      },
    },
  };

  Object.defineProperty(globalThis, 'window', {
    value: mockWindow,
    configurable: true,
    writable: true,
  });

  try {
    const tracker = new DeviceGyroTracker();
    const firstStart = tracker.start();
    tracker.stop();
    if (resolveFirst) resolveFirst('granted');
    const firstRes = await firstStart;
    assert.deepEqual(firstRes, { ok: false, reason: 'cancelled' });
    assert.equal(tracker.isRunning(), false);

    const secondRes = await tracker.start();
    assert.deepEqual(secondRes, { ok: true });
    assert.equal(tracker.isRunning(), true);
    tracker.stop();
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      Object.defineProperty(globalThis, 'window', {
        value: prevWindow,
        configurable: true,
        writable: true,
      });
    }
  }
});
