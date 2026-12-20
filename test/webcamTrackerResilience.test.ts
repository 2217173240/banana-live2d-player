import { describe, expect, it, vi } from 'vitest';
import {
  WebcamFaceTracker,
  createDefaultTrackingConfig,
  type TrackingTelemetry,
} from '../src/tracking.ts';

function createIdentityMatrix(): Float32Array {
  return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -40, 1]);
}

function createTurnedMatrix(): Float32Array {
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

function createDetectionResult(matrix: Float32Array | number[] | null = createTurnedMatrix()) {
  return {
    faceLandmarks: matrix ? [[{ x: 0.5, y: 0.5, z: 0 }]] : [],
    faceBlendshapes: [{ categories: [] }],
    facialTransformationMatrixes: matrix ? [{ rows: 4, columns: 4, data: matrix }] : [],
  };
}

interface FakeDocument {
  hidden: boolean;
  addEventListener: (type: string, fn: () => void) => void;
  removeEventListener: (type: string, fn: () => void) => void;
  dispatch: (type: string) => void;
  listenerCount: (type: string) => number;
}

function createFakeDocument(hidden = false): FakeDocument {
  const listeners = new Map<string, Set<() => void>>();
  return {
    hidden,
    addEventListener(type, fn) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type) {
      for (const fn of Array.from(listeners.get(type) ?? [])) fn();
    },
    listenerCount(type) {
      return listeners.get(type)?.size ?? 0;
    },
  };
}

interface FakeRvfcVideo {
  readyState: number;
  videoWidth: number;
  videoHeight: number;
  currentTime: number;
  paused: boolean;
  srcObject: unknown;
  ownerDocument: FakeDocument;
  playCalls: number;
  playImpl?: () => Promise<void>;
  play: () => Promise<void>;
  requestVideoFrameCallback: (cb: VideoFrameRequestCallback) => number;
  cancelVideoFrameCallback: (id: number) => void;
  emitFrame: () => void;
  pendingCount: () => number;
}

function createRvfcVideo(doc = createFakeDocument(false)): FakeRvfcVideo {
  let nextId = 1;
  const pending = new Map<number, VideoFrameRequestCallback>();
  const video: FakeRvfcVideo = {
    readyState: 4,
    videoWidth: 640,
    videoHeight: 480,
    currentTime: 0,
    paused: false,
    srcObject: null,
    ownerDocument: doc,
    playCalls: 0,
    async play() {
      video.playCalls += 1;
      video.paused = false;
      if (video.playImpl) await video.playImpl();
    },
    requestVideoFrameCallback(cb) {
      const id = nextId++;
      pending.set(id, cb);
      return id;
    },
    cancelVideoFrameCallback(id) {
      pending.delete(id);
    },
    emitFrame() {
      const entries = Array.from(pending.entries());
      pending.clear();
      for (const [, cb] of entries) {
        cb(performance.now(), {
          presentedFrames: 1,
          mediaTime: video.currentTime,
        } as VideoFrameCallbackMetadata);
      }
    },
    pendingCount() {
      return pending.size;
    },
  };
  return video;
}

function createTimeCamera() {
  const tracker = new WebcamFaceTracker();
  const video = { currentTime: 100, readyState: 4, videoWidth: 640, videoHeight: 480 };
  const config = createDefaultTrackingConfig({ mode: 'webcam', mirror: true });
  const raw = tracker as unknown as Record<string, unknown>;
  raw.running = true;
  raw.video = video;
  function step(time: number, matrix: Float32Array | number[] | null = createTurnedMatrix()) {
    video.currentTime = time;
    raw.landmarker = {
      detectForVideo: () => createDetectionResult(matrix),
    };
    return tracker.step(config, { petEyeCompensation: true });
  }
  return { tracker, raw, video, config, step };
}

describe('WebcamFaceTracker resilience, calibration, and lifecycle', () => {
  it('discardCachedFrame drops stale frames during active tracking and camera startup', () => {
    for (const started of [false, true]) {
      const { tracker, raw, video, step } = createTimeCamera();
      raw.running = started;
      if (started) expect(step(100).telemetry.faceDetected).toBe(true);

      video.currentTime = 101;
      tracker.discardCachedFrame();
      raw.running = true;

      video.readyState = 0;
      step(101);
      video.readyState = 4;

      const frozen = step(101);
      expect(frozen.params).toBeNull();
      expect(frozen.telemetry.active).toBe(false);
      expect(frozen.telemetry.faceDetected).toBe(false);

      expect(step(102).telemetry.faceDetected).toBe(true);
    }
  });

  it('calibrateOnNextPose confirms only the latest request on a fresh valid matrix and clears filters', () => {
    const { tracker, video, step } = createTimeCamera();
    const confirmations: number[] = [];

    expect(step(100).telemetry.headYaw).not.toBe(0);
    tracker.discardCachedFrame();
    tracker.calibrateOnNextPose(() => {
      throw new Error('superseded calibration should not fire');
    });

    video.currentTime = 101;
    tracker.calibrateOnNextPose((tel) => confirmations.push(Math.abs(tel.headYaw)));

    // Frame 101 was already decoded when calibration was requested; frame 102 has no face;
    // frame 103 has a non-finite matrix; frame 103.5 has a short matrix.
    step(101);
    step(102, null);
    const invalid = createTurnedMatrix();
    invalid[0] = Number.NaN;
    step(103, invalid);
    step(103.5, [1, 0, 0, 0]);
    expect(confirmations).toEqual([]);

    const calibrated = step(104);
    expect(Math.abs(calibrated.params?.ParamAngleX ?? Number.NaN)).toBe(0);
    expect(Math.abs(calibrated.telemetry.headYaw)).toBe(0);
    expect(confirmations).toEqual([0]);

    // Duplicate frame returns calibrated cached telemetry without re-confirming.
    expect(Math.abs(step(104).telemetry.headYaw)).toBe(0);
    expect(confirmations).toEqual([0]);

    // Subsequent identity pose is now offset relative to the turned neutral baseline.
    expect(step(105, createIdentityMatrix()).telemetry.headYaw).not.toBe(0);
  });

  it('discardCachedFrame and calibrateOnNextPose work on rVFC streams even when currentTime stays frozen', async () => {
    const tracker = new WebcamFaceTracker();
    const video = createRvfcVideo();
    const config = createDefaultTrackingConfig({ mode: 'webcam', mirror: true });
    let nextMatrix: Float32Array | null = createTurnedMatrix();
    const raw = tracker as unknown as Record<string, unknown>;
    raw.stream = { getTracks: () => [{ stop() {} }] };
    raw.landmarker = {
      detectForVideo: () => createDetectionResult(nextMatrix),
    };

    await tracker.attachVideo(video as unknown as HTMLVideoElement);
    raw.running = true;

    // Frame 1 with currentTime permanently frozen at 0.
    video.emitFrame();
    const initial = tracker.step(config);
    expect(initial.telemetry.faceDetected).toBe(true);
    expect(initial.telemetry.headYaw).not.toBe(0);

    // Discard current rVFC frame and request calibration.
    tracker.discardCachedFrame();
    const stale = tracker.step(config);
    expect(stale.params).toBeNull();
    expect(stale.telemetry.active).toBe(false);

    const confirmations: TrackingTelemetry[] = [];
    tracker.calibrateOnNextPose((tel) => confirmations.push(tel));

    // Frame 2 with NaN matrix clears discard gate but must NOT confirm calibration.
    const bad = createTurnedMatrix();
    bad[5] = Number.POSITIVE_INFINITY;
    nextMatrix = bad;
    video.emitFrame();
    tracker.step(config);
    expect(confirmations).toEqual([]);

    // Frame 3 with valid turned matrix (still currentTime === 0!) calibrates cleanly and clears filters.
    nextMatrix = createTurnedMatrix();
    video.emitFrame();
    const calibrated = tracker.step(config);
    expect(video.currentTime).toBe(0);
    expect(Math.abs(calibrated.params?.ParamAngleX ?? Number.NaN)).toBe(0);
    expect(Math.abs(calibrated.telemetry.headYaw)).toBe(0);
    expect(confirmations).toHaveLength(1);
    expect(Math.abs(confirmations[0].headYaw)).toBe(0);

    // Frame 4 with identity matrix moves relative to the new neutral baseline.
    nextMatrix = createIdentityMatrix();
    video.emitFrame();
    expect(tracker.step(config).telemetry.headYaw).not.toBe(0);

    tracker.stop();
  });

  it('stop drops pending calibration and accepts a restarted timeline from 0', () => {
    const { tracker, raw, video, step } = createTimeCamera();
    step(100);
    tracker.discardCachedFrame();
    tracker.calibrateOnNextPose(() => {
      throw new Error('stale calibration should be dropped on stop()');
    });
    tracker.stop();

    raw.video = video;
    raw.running = true;
    expect(step(0).telemetry.faceDetected).toBe(true);
    expect(step(101).telemetry.faceDetected).toBe(true);
  });

  it('resumes paused video on visibilitychange and cleans up listeners and landmarker on dispose()', async () => {
    const doc = createFakeDocument(false);
    const video = createRvfcVideo(doc);
    const closeSpy = vi.fn();
    const trackStopSpy = vi.fn();
    const tracker = new WebcamFaceTracker();
    const raw = tracker as unknown as Record<string, unknown>;
    raw.stream = { getTracks: () => [{ stop: trackStopSpy }] };
    raw.landmarker = { close: closeSpy, detectForVideo: () => createDetectionResult() };

    await tracker.attachVideo(video as unknown as HTMLVideoElement);
    raw.running = true;
    expect(doc.listenerCount('visibilitychange')).toBe(1);
    expect(video.playCalls).toBe(1);

    // Hidden transition does not call play().
    video.paused = true;
    doc.hidden = true;
    doc.dispatch('visibilitychange');
    expect(video.playCalls).toBe(1);

    // Returning to foreground resumes a paused video.
    doc.hidden = false;
    doc.dispatch('visibilitychange');
    expect(video.playCalls).toBe(2);
    expect(video.paused).toBe(false);

    // Already-playing video is not replayed.
    doc.dispatch('visibilitychange');
    expect(video.playCalls).toBe(2);

    // Rejected play() on foreground resume is caught without throwing.
    video.paused = true;
    video.playImpl = () => Promise.reject(new Error('autoplay blocked'));
    doc.dispatch('visibilitychange');
    expect(video.playCalls).toBe(3);
    await Promise.resolve();

    // dispose() releases landmarker, stops stream tracks, cancels rVFC, and removes visibilitychange.
    tracker.dispose();
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(trackStopSpy).toHaveBeenCalledTimes(1);
    expect(video.pendingCount()).toBe(0);
    expect(doc.listenerCount('visibilitychange')).toBe(0);
    expect(raw.landmarker).toBeNull();
    expect(tracker.isRunning()).toBe(false);

    // Subsequent visibility events no longer touch the detached video.
    video.paused = true;
    doc.dispatch('visibilitychange');
    expect(video.playCalls).toBe(3);
  });

  it('starts getUserMedia and landmarker initialization concurrently and cleans up on mid-flight stop()', async () => {
    const tracker = new WebcamFaceTracker();
    const video = createRvfcVideo();
    const events: string[] = [];

    let resolveCamera!: (stream: MediaStream) => void;
    let resolveLandmarker!: () => void;
    const trackStopSpy = vi.fn();

    const prevMediaDevices = navigator.mediaDevices;
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: () => {
          events.push('getUserMedia:start');
          return new Promise<MediaStream>((resolve) => {
            resolveCamera = resolve;
          });
        },
      },
    });

    const raw = tracker as unknown as Record<string, unknown>;
    raw.initLandmarker = (session: number) => {
      events.push(`initLandmarker:start:${session}`);
      return new Promise<void>((resolve) => {
        resolveLandmarker = () => {
          events.push('initLandmarker:done');
          resolve();
        };
      });
    };

    try {
      const startPromise = tracker.start(video as unknown as HTMLVideoElement);
      // Both camera acquisition and landmarker initialization have started before either resolves!
      expect(events).toEqual(['getUserMedia:start', 'initLandmarker:start:1']);

      // Cancelling mid-flight via stop() stops late-arriving camera tracks cleanly.
      tracker.stop();
      resolveCamera({
        getTracks: () => [{ stop: trackStopSpy }],
        getVideoTracks: () => [{ stop: trackStopSpy, addEventListener() {} }],
      } as unknown as MediaStream);
      resolveLandmarker();
      await startPromise;

      expect(trackStopSpy).toHaveBeenCalledTimes(1);
      expect(tracker.isRunning()).toBe(false);
    } finally {
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: prevMediaDevices,
      });
    }
  });
});
