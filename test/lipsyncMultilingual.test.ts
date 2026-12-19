import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  analyzeAudioBuffer,
  buildVisemeTimeline,
  findSegmentByChar,
  hasAudibleEnergy,
  sampleAudioFrame,
  type VisemeTimeline,
} from '../src/lipsync.ts';

function nonRestVisemes(tl: VisemeTimeline) {
  return tl.segments.filter((s) => s.viseme !== 'REST').map((s) => s.viseme);
}

function makeAudioBufferFromFrameRms(rmsPerFrame: number[], hopMs = 10, sampleRate = 16000) {
  const hopSamples = Math.max(1, Math.round((sampleRate * hopMs) / 1000));
  const data = new Float32Array(rmsPerFrame.length * hopSamples);
  for (let f = 0; f < rmsPerFrame.length; f++) {
    const amp = rmsPerFrame[f] * Math.SQRT2;
    const base = f * hopSamples;
    for (let i = 0; i < hopSamples; i++) {
      data[base + i] = amp * Math.sin((2 * Math.PI * 300 * (base + i)) / sampleRate);
    }
  }
  return {
    duration: data.length / sampleRate,
    length: data.length,
    numberOfChannels: 1,
    sampleRate,
    getChannelData: () => data,
  } as unknown as AudioBuffer;
}

test('Japanese kana rows map や/ゆ/よ/わ/を and rare/voiced kana to true AIUEO columns', async () => {
  const cases: Array<[string, string[]]> = [
    ['や', ['A']],
    ['ゆ', ['U']],
    ['よ', ['O']],
    ['ヤ', ['A']],
    ['ユ', ['U']],
    ['ヨ', ['O']],
    ['わ', ['A']],
    ['を', ['O']],
    ['ゐ', ['I']],
    ['ゑ', ['E']],
    ['ゔ', ['U']],
    ['ヴ', ['U']],
    ['ヷ', ['A']],
    ['ヸ', ['I']],
    ['ヹ', ['E']],
    ['ヺ', ['O']],
  ];
  for (const [kana, expected] of cases) {
    const tl = await buildVisemeTimeline(kana, 1);
    assert.deepEqual(nonRestVisemes(tl), expected, `expected ${kana} -> ${expected.join(',')}`);
    assert.ok(tl.totalMs > 0);
  }
});

test('Korean Hangul syllables (NFC/NFD) and compatibility Jamo decompose into accurate AIUEO visemes', async () => {
  const hello = await buildVisemeTimeline('안녕하세요', 1);
  assert.ok(hello.totalMs > 700);
  assert.deepEqual(nonRestVisemes(hello), ['A', 'I', 'O', 'A', 'E', 'I', 'O']);

  const helloNfd = await buildVisemeTimeline('안녕하세요'.normalize('NFD'), 1);
  assert.deepEqual(nonRestVisemes(helloNfd), nonRestVisemes(hello));
  assert.equal(findSegmentByChar(helloNfd, 3)?.viseme, 'I');

  for (const bilabial of ['마', '바', '빠', '파']) {
    const tl = await buildVisemeTimeline(bilabial, 1);
    assert.equal(tl.segments[0]?.viseme, 'REST');
    assert.equal(tl.segments[1]?.viseme, 'A');
  }

  assert.deepEqual(nonRestVisemes(await buildVisemeTimeline('ㅠㅠ', 1)), ['I', 'U', 'I', 'U']);
  assert.ok(nonRestVisemes(await buildVisemeTimeline('ㅋㅋㅋ', 1)).length > 0);
});

test('analyzeAudioBuffer detects tightly trimmed 0%-silence utterances and hasAudibleEnergy gates silence', () => {
  const steadyLoud = Array.from({ length: 40 }, () => 0.18);
  const loudAnalysis = analyzeAudioBuffer(makeAudioBufferFromFrameRms(steadyLoud), 10);
  assert.equal(loudAnalysis.islands.length, 1);
  assert.ok(loudAnalysis.energy[20] > 0.9);
  assert.equal(hasAudibleEnergy(loudAnalysis), true);

  const wideDynamic = [...Array(40).fill(0.04), ...Array(10).fill(0.35)];
  const wideAnalysis = analyzeAudioBuffer(makeAudioBufferFromFrameRms(wideDynamic), 10);
  assert.equal(wideAnalysis.islands.length, 1);
  assert.equal(sampleAudioFrame(wideAnalysis, 200).voiced, true);
  assert.ok(sampleAudioFrame(wideAnalysis, 200).energy > 0.15);

  const silentAnalysis = analyzeAudioBuffer(makeAudioBufferFromFrameRms(Array(60).fill(0.001)), 10);
  assert.equal(silentAnalysis.islands.length, 0);
  assert.equal(hasAudibleEnergy(silentAnalysis), false);
});
