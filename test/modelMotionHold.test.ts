import { describe, expect, it } from 'vitest';
import { ModelMotionPlayer, parseModelMotions } from '../src/engine/modelMotions.ts';
import { createDefaultParams } from '../src/types/live2d.ts';

const hold = (id: string, param: string, group?: string) => ({
  id,
  name: id,
  kind: 'hold',
  group,
  durationSec: 0.4,
  keyframes: [{ params: { [param]: 0 } }, { params: { [param]: 1 } }],
});
const [heart, sign, wave] = parseModelMotions({
  motions: [
    hold('heart', 'ParamPose', 'hands'),
    hold('sign', 'ParamPoseB', 'hands'),
    {
      ...hold('wave', 'ParamPose'),
      kind: 'click',
      keyframes: [{ params: { ParamPose: 0 } }, { params: { ParamPose: 0 } }],
    },
  ],
});
const run = (player: ModelMotionPlayer, sec: number) => {
  let p = createDefaultParams();
  let both = false;
  for (let i = 0; i < Math.round(sec * 60); i++) {
    p = createDefaultParams();
    p.ParamAngleX = 12;
    player.sample(p, 1 / 60, true);
    both ||= p.ParamPose > 0.01 && p.ParamPoseB > 0.01;
  }
  return { p, both };
};

describe('hold motions', () => {
  it('reads names in other languages and drops what is not text', () => {
    const [m, plain] = parseModelMotions({
      motions: [
        { ...hold('a', 'ParamPose'), names: { en: 'Heart', ja: '', ko: 3 } },
        hold('b', 'ParamPose'),
      ],
    });
    expect(m.names).toEqual({ en: 'Heart' });
    expect('names' in plain).toBe(false);
  });
  it('reads the kind and the group', () => {
    expect([heart.kind, heart.group, wave.kind, wave.group]).toEqual([
      'hold',
      'hands',
      'click',
      undefined,
    ]);
  });
  it('stays at the last keyframe until switched off, leaving other parameters alone', () => {
    const player = new ModelMotionPlayer();
    player.setHeld([heart]);
    expect(run(player, 30).p.ParamPose).toBeCloseTo(1);
    expect(run(player, 0.1).p.ParamAngleX).toBe(12);
    player.setHeld([]);
    expect(run(player, 1).p.ParamPose).toBe(0);
  });
  it('takes over a held motion that was read again', () => {
    const player = new ModelMotionPlayer();
    player.setHeld([heart]);
    run(player, 1);
    const [lower] = parseModelMotions({
      motions: [
        {
          ...hold('heart', 'ParamPose', 'hands'),
          keyframes: [{ params: { ParamPose: 0 } }, { params: { ParamPose: 0.5 } }],
        },
      ],
    });
    player.setHeld([lower]);
    expect(run(player, 0.1).p.ParamPose).toBeCloseTo(0.5);
  });
  it('lets one pose of a group go before the next one comes', () => {
    const player = new ModelMotionPlayer();
    player.setHeld([heart]);
    run(player, 1);
    player.setHeld([heart, sign]);
    const { p, both } = run(player, 2);
    expect(both).toBe(false);
    expect([p.ParamPose, p.ParamPoseB]).toEqual([0, 1]);
  });
  it('comes back after a click motion that used the same parameter', () => {
    const player = new ModelMotionPlayer();
    player.setHeld([heart]);
    run(player, 1);
    player.play(wave);
    expect(run(player, 0.3).p.ParamPose).toBeCloseTo(0);
    expect(run(player, 2).p.ParamPose).toBeCloseTo(1);
  });
});
