import assert from 'node:assert/strict';
import { it as test } from 'vitest';
import {
  AudioLipSyncAnalyzer,
  applyAudioLipSyncToParams,
  createAudioLipSyncFrame,
} from '../src/engine/audioLipSync.ts';
import {
  createDefaultParams,
  DEFAULT_FACE_TRACKING_CONFIG,
  mergeTrackingConfig,
} from '../src/types/live2d.ts';

function createFakeStream() {
  const listeners = new Map();
  let stopped = false;
  const track = {
    stop() {
      stopped = true;
    },
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    emitEnded() {
      listeners.get('ended')?.();
    },
    get stopped() {
      return stopped;
    },
  };
  return {
    track,
    stream: {
      getTracks: () => [track],
      getAudioTracks: () => [track],
    },
  };
}

function createMockAudioContextHarness(behavior = {}) {
  const instances = [];

  class MockAudioContext {
    constructor() {
      this.state = behavior.initialState ?? 'suspended';
      this.resumeCalls = 0;
      this.closeCalls = 0;
      this.connectedSources = 0;
      this.disconnectedSources = 0;
      this.disconnectedAnalysers = 0;
      behavior.trace?.push('ctx:new');
      instances.push(this);
    }

    resume() {
      this.resumeCalls += 1;
      behavior.trace?.push('ctx:resume');
      if (behavior.onResume) {
        return behavior.onResume(this, this.resumeCalls);
      }
      if (behavior.hangResume) {
        return new Promise(() => {});
      }
      if (behavior.keepSuspendedOnResume) {
        return Promise.resolve();
      }
      this.state = 'running';
      return Promise.resolve();
    }

    close() {
      this.closeCalls += 1;
      this.state = 'closed';
      behavior.trace?.push('ctx:close');
      return Promise.resolve();
    }

    createMediaStreamSource() {
      return {
        connect: () => {
          this.connectedSources += 1;
        },
        disconnect: () => {
          this.disconnectedSources += 1;
        },
      };
    }

    createAnalyser() {
      return {
        fftSize: 256,
        frequencyBinCount: 128,
        disconnect: () => {
          this.disconnectedAnalysers += 1;
        },
        getByteTimeDomainData(buf) {
          if (behavior.fillSamples) {
            behavior.fillSamples(buf);
          } else {
            buf.fill(128);
          }
        },
      };
    }
  }

  return { MockAudioContext, instances };
}

test('AudioLipSyncAnalyzer rejects static DC offset on idle USB mics and responds to real speech oscillation', async () => {
  let mode = 'dc_bias';
  const { MockAudioContext } = createMockAudioContextHarness({
    initialState: 'running',
    fillSamples(buf) {
      if (mode === 'dc_bias') {
        // Constant +36 offset (~0.28 DC bias) with zero voice oscillation
        buf.fill(164);
      } else {
        // 150 Hz voice oscillation riding on the same DC offset
        for (let i = 0; i < buf.length; i++) {
          buf[i] = Math.round(164 + Math.sin((i / buf.length) * Math.PI * 6) * 42);
        }
      }
    },
  });

  const fake = createFakeStream();
  const analyzer = new AudioLipSyncAnalyzer({
    audioContextCtor: MockAudioContext,
    getUserMedia: async () => fake.stream,
  });
  await analyzer.start();

  for (let i = 0; i < 15; i++) {
    assert.equal(analyzer.getMouthOpen({ dtSec: 1 / 60 }), 0);
  }

  mode = 'voice';
  let peak = 0;
  for (let i = 0; i < 12; i++) {
    peak = Math.max(peak, analyzer.getMouthOpen({ dtSec: 1 / 60 }));
  }
  assert.ok(
    peak > 0.55,
    `expected voice oscillation over DC bias to open mouth (>0.55), got ${peak}`
  );
  analyzer.stop();
});

test('AudioLipSyncAnalyzer produces consistent dt-invariant attack and smooth syllable-hold release across 60Hz and 144Hz', async () => {
  async function simulateAtFps(fps) {
    let speaking = true;
    const { MockAudioContext } = createMockAudioContextHarness({
      initialState: 'running',
      fillSamples(buf) {
        if (!speaking) {
          buf.fill(128);
          return;
        }
        for (let i = 0; i < buf.length; i++) {
          buf[i] = Math.round(128 + Math.sin((i / buf.length) * Math.PI * 8) * 38);
        }
      },
    });
    const fake = createFakeStream();
    const analyzer = new AudioLipSyncAnalyzer({
      audioContextCtor: MockAudioContext,
      getUserMedia: async () => fake.stream,
    });
    await analyzer.start();
    const dt = 1 / fps;
    const stepsFor = (sec) => Math.round(sec * fps);

    // 100ms speech attack
    let at100ms = 0;
    for (let i = 0; i < stepsFor(0.1); i++) {
      at100ms = analyzer.getMouthOpen({ dtSec: dt, smoothing: 0.35, sensitivity: 1.0 });
    }
    // 25ms brief pause between syllables (hold prevents snapping to 0)
    speaking = false;
    let afterBriefDip = at100ms;
    for (let i = 0; i < stepsFor(0.025); i++) {
      afterBriefDip = analyzer.getMouthOpen({ dtSec: dt, smoothing: 0.35, sensitivity: 1.0 });
    }
    // 450ms silence closes smoothly near 0
    let afterSilence = afterBriefDip;
    for (let i = 0; i < stepsFor(0.45); i++) {
      afterSilence = analyzer.getMouthOpen({ dtSec: dt, smoothing: 0.35, sensitivity: 1.0 });
    }
    analyzer.stop();
    return { at100ms, afterBriefDip, afterSilence };
  }

  const r60 = await simulateAtFps(60);
  const r144 = await simulateAtFps(144);
  assert.ok(r60.at100ms > 0.45 && r144.at100ms > 0.45);
  assert.ok(
    Math.abs(r60.at100ms - r144.at100ms) < 0.06,
    `expected 60Hz (${r60.at100ms.toFixed(3)}) and 144Hz (${r144.at100ms.toFixed(3)}) attack to match within 0.06`
  );
  assert.ok(
    r60.afterBriefDip > r60.at100ms * 0.55,
    'brief inter-syllable dip should hold smoothly without snapping shut'
  );
  assert.ok(
    r60.afterSilence < 0.05 && r144.afterSilence < 0.05,
    'sustained silence should close mouth cleanly'
  );
});

// Analyzer fed with a tone whose RMS level (0..1) the test sets.
async function createLevelAnalyzer() {
  const input = { rms: 0 };
  const { MockAudioContext } = createMockAudioContextHarness({
    initialState: 'running',
    fillSamples(buf) {
      const amp = input.rms * Math.SQRT2 * 128;
      for (let i = 0; i < buf.length; i++)
        buf[i] = Math.round(128 + Math.sin((i / buf.length) * Math.PI * 14) * amp);
    },
  });
  const analyzer = new AudioLipSyncAnalyzer({
    audioContextCtor: MockAudioContext,
    getUserMedia: async () => createFakeStream().stream,
  });
  await analyzer.start();
  const run = (rms, sec) => {
    input.rms = rms;
    let peak = 0,
      last = 0;
    for (let i = 0; i < Math.round(sec * 60); i++) {
      last = analyzer.getMouthOpen({ dtSec: 1 / 60 });
      peak = Math.max(peak, last);
    }
    return { peak, last };
  };
  return { analyzer, run };
}

test('AudioLipSyncAnalyzer opens the mouth gradually as the voice gets louder', async () => {
  let prev = 0;
  for (let rms = 0.02; rms <= 0.2; rms += 0.002) {
    const { analyzer, run } = await createLevelAnalyzer();
    run(0, 2);
    const { last } = run(rms, 1);
    analyzer.stop();
    assert.ok(
      last >= prev - 0.01,
      `mouth closed as level rose to ${rms.toFixed(3)}: ${prev} -> ${last}`
    );
    assert.ok(last - prev < 0.06, `mouth jumped at level ${rms.toFixed(3)}: ${prev} -> ${last}`);
    prev = last;
  }
  assert.ok(prev > 0.9);
});

test('AudioLipSyncAnalyzer keeps following a quiet voice but learns a steady hum as noise', async () => {
  const voice = await createLevelAnalyzer();
  const syllables = (sec) => {
    let peak = 0;
    for (let t = 0; t < sec; t += 0.25) {
      peak = Math.max(peak, voice.run(0.04, 0.18).peak);
      voice.run(0.008, 0.07);
    }
    return peak;
  };
  syllables(2);
  const early = syllables(2);
  syllables(20);
  const late = syllables(2);
  voice.analyzer.stop();
  assert.ok(early > 0.04, `quiet voice should open the mouth, got ${early}`);
  assert.ok(late > early * 0.9, `quiet voice faded from ${early} to ${late}`);

  const vowel = await createLevelAnalyzer();
  assert.ok(vowel.run(0.04, 2.5).last > 0.02, 'a held quiet vowel should keep the mouth open');
  vowel.analyzer.stop();

  const hum = await createLevelAnalyzer();
  assert.equal(hum.run(0.035, 15).last, 0);
  hum.analyzer.stop();
});

test('AudioLipSyncAnalyzer lipSpeed caps open/close velocity consistently across 60Hz and 144Hz', async () => {
  async function runPulse(fps, lipSpeed) {
    let speaking = false;
    const { MockAudioContext } = createMockAudioContextHarness({
      initialState: 'running',
      fillSamples(buf) {
        if (!speaking) {
          buf.fill(128);
          return;
        }
        for (let i = 0; i < buf.length; i++) {
          buf[i] = Math.round(128 + Math.sin((i / buf.length) * Math.PI * 10) * 60);
        }
      },
    });
    const analyzer = new AudioLipSyncAnalyzer({
      audioContextCtor: MockAudioContext,
      getUserMedia: async () => createFakeStream().stream,
    });
    await analyzer.start();
    const dt = 1 / fps;
    const vals = [];
    for (let step = 0; step < Math.round(0.64 * fps); step++) {
      const t = step * dt;
      speaking = t % 0.16 < 0.09;
      vals.push(analyzer.getMouthOpen({ dtSec: dt, smoothing: 0.35, sensitivity: 1.15, lipSpeed }));
    }
    analyzer.stop();
    let tv = 0;
    let maxVel = 0;
    for (let i = 1; i < vals.length; i++) {
      const d = Math.abs(vals[i] - vals[i - 1]);
      tv += d;
      maxVel = Math.max(maxVel, d / dt);
    }
    return { tv, maxVel, peak: Math.max(...vals) };
  }

  const fast60 = await runPulse(60, 1.0);
  const def60 = await runPulse(60, 0.75);
  const def144 = await runPulse(144, 0.75);
  const slow60 = await runPulse(60, 0.35);

  assert.ok(def60.peak > 0.45, `default lipSpeed should still open naturally, got ${def60.peak}`);
  assert.ok(slow60.maxVel < def60.maxVel * 0.55);
  assert.ok(slow60.tv < fast60.tv * 0.55);
  assert.ok(Math.abs(def60.tv - def144.tv) < 0.12);

  const frame = createAudioLipSyncFrame();
  const working = createDefaultParams();
  frame.open = 0.6;
  frame.form = 0.4;
  frame.funnel = 0.2;
  frame.pucker = 0.1;
  frame.activity = 0.8;
  applyAudioLipSyncToParams(working, frame);
  assert.equal(working.ParamMouthOpenY, 0.6);
  assert.equal(working.ParamMouthFunnel, 0.2);
  assert.equal(working.ParamMouthPucker, 0.1);
});

test('FaceTrackingConfig.micLipSpeed defaults to 0.75 and clamps to [0.3, 1.5]', () => {
  assert.equal(DEFAULT_FACE_TRACKING_CONFIG.micLipSpeed, 0.75);
  assert.equal(
    mergeTrackingConfig(DEFAULT_FACE_TRACKING_CONFIG, { micLipSpeed: 0.1 }).micLipSpeed,
    0.3
  );
  assert.equal(
    mergeTrackingConfig(DEFAULT_FACE_TRACKING_CONFIG, { micLipSpeed: 4.0 }).micLipSpeed,
    1.5
  );
  assert.equal(
    mergeTrackingConfig(DEFAULT_FACE_TRACKING_CONFIG, { micLipSpeed: NaN }).micLipSpeed,
    0.75
  );
  assert.equal(
    mergeTrackingConfig(DEFAULT_FACE_TRACKING_CONFIG, { micLipSpeed: 0.45 }).micLipSpeed,
    0.45
  );
});

test('AudioLipSyncAnalyzer bridges 45ms plosive valleys and caps velocity on a 5.5s synthetic multi-syllable utterance', async () => {
  // Purely mathematical 5.5s synthetic utterance (no recorded audio):
  // [0.00..0.45] ambient DC+hiss -> [0.45..2.05] 4 vowel syllables w/ 45ms plosive dips
  // -> [2.05..2.17] voiceless /s/ -> [2.17..2.60] breath pause
  // -> [2.60..4.50] rapid 6.5 syl/s phrase -> [4.50..5.50] trailing silence
  function synthEnvelopeAt(tSec) {
    if (tSec < 0.45 || tSec >= 4.5) return 0.003;
    if (tSec >= 2.05 && tSec < 2.17) return 0.07; // voiceless sibilant
    if (tSec >= 2.17 && tSec < 2.6) return 0.003; // mid-phrase breath
    if (tSec < 2.05) {
      const local = (tSec - 0.45) % 0.4;
      return local < 0.355 ? 0.36 * Math.sin((local / 0.355) * Math.PI) : 0.01;
    }
    const local = (tSec - 2.6) % 0.155;
    return local < 0.11 ? 0.42 * Math.sin((local / 0.11) * Math.PI) : 0.01;
  }

  async function runSyntheticSpeech(fps, lipSpeed) {
    let tSec = 0;
    const { MockAudioContext } = createMockAudioContextHarness({
      initialState: 'running',
      fillSamples(buf) {
        const amp = synthEnvelopeAt(tSec);
        const f0 = 148 + 18 * Math.sin(tSec * 2.3);
        for (let i = 0; i < buf.length; i++) {
          const st = tSec + i / 48000;
          const wave =
            0.03 + // slight USB mic DC bias
            amp *
              (0.65 * Math.sin(2 * Math.PI * f0 * st) + 0.35 * Math.sin(2 * Math.PI * f0 * 2 * st));
          buf[i] = Math.max(0, Math.min(255, Math.round(128 + wave * 128)));
        }
      },
    });
    const analyzer = new AudioLipSyncAnalyzer({
      audioContextCtor: MockAudioContext,
      getUserMedia: async () => createFakeStream().stream,
    });
    await analyzer.start();
    const dt = 1 / fps;
    const total = Math.round(5.5 * fps);
    const trace = [];
    for (let k = 0; k < total; k++) {
      tSec = k * dt;
      trace.push(
        analyzer.getMouthOpen({ dtSec: dt, smoothing: 0.35, sensitivity: 1.15, lipSpeed })
      );
    }
    analyzer.stop();
    let tv = 0;
    let maxVel = 0;
    for (let i = 1; i < trace.length; i++) {
      const d = Math.abs(trace[i] - trace[i - 1]);
      tv += d;
      maxVel = Math.max(maxVel, d / dt);
    }
    const plosiveValleyIdx = Math.round(0.83 * fps); // middle of 45ms plosive dip
    const breathEndIdx = Math.round(2.58 * fps);
    const trailEndIdx = Math.round(5.45 * fps);
    return {
      tv,
      maxVel,
      peak: Math.max(...trace),
      plosiveValley: trace[plosiveValleyIdx],
      breathEnd: trace[breathEndIdx],
      trailEnd: trace[trailEndIdx],
    };
  }

  const fast60 = await runSyntheticSpeech(60, 1.0);
  const def60 = await runSyntheticSpeech(60, 0.75);
  const def144 = await runSyntheticSpeech(144, 0.75);
  const slow60 = await runSyntheticSpeech(60, 0.35);

  assert.ok(def60.peak > 0.45, `natural peak expected, got ${def60.peak}`);
  assert.ok(
    def60.plosiveValley > 0.08,
    `45ms plosive valley should bridge smoothly, got ${def60.plosiveValley}`
  );
  assert.ok(
    def60.breathEnd < 0.05,
    `mid-phrase breath should close cleanly, got ${def60.breathEnd}`
  );
  assert.equal(
    def60.trailEnd,
    0,
    `trailing silence should settle to exact 0, got ${def60.trailEnd}`
  );
  assert.ok(slow60.maxVel < fast60.maxVel * 0.55, `slow lipSpeed should cap velocity`);
  assert.ok(slow60.tv < fast60.tv * 0.55, `slow lipSpeed should reduce jitter`);
  assert.ok(
    Math.abs(def60.tv - def144.tv) < 0.25,
    `60Hz (${def60.tv.toFixed(2)}) and 144Hz (${def144.tv.toFixed(2)}) should match`
  );
});
