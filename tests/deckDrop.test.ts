// Step-down jump deck (SPEC 11.2 段差, TASKS 5-15): after setDeckJumps the deck rings follow
// JumpProfile.deckOffset (−drop for JUMP_DROP_FLAT after the lip, then back at the recover grade), the
// swept strips are split at the lip, and a course without a drop is left untouched. v1.3 (TASKS 6-8): no
// course data has a kicker any more (gaps replaced them), so the old v1 kickers are passed in here.
import { describe, expect, it } from 'vitest';
import { JUMP } from '../src/config/jump';
import { getCourseById } from '../src/courses';
import type { JumpDef } from '../src/courses/CourseTypes';
import { courseTrack } from '../src/gameplay/RaceSim';
import { deckLift, ringAt, ringRuns, setDeckJumps } from '../src/render/builders/HighwayDeck';
import { createTrackPoint } from '../src/physics/track/Track';

describe('HighwayDeck step-down (drop)', () => {
  const skyline = getCourseById('skyline')!;
  const track = courseTrack(skyline);
  const kicker: JumpDef[] = [{ s: 2685, drop: 1.5 }]; // skyline v1 step-down jump
  const lip = kicker[0].s;
  const drop = kicker[0].drop!;
  const y = (s: number) => track.sampleAt(s, createTrackPoint()).y;

  it('lowers the deck from the lip (goal gantry / checker included) and recovers at 5 %', () => {
    setDeckJumps(track, kicker);
    expect(ringAt(track, lip - 0.01).y).toBeCloseTo(y(lip - 0.01), 9);
    expect(ringAt(track, lip).y).toBeCloseTo(y(lip) - drop, 9);
    expect(ringAt(track, skyline.goalS!).y).toBeCloseTo(y(skyline.goalS!) - drop, 9);
    const back = lip + JUMP.JUMP_DROP_FLAT + drop / JUMP.JUMP_DROP_RECOVER_GRADE;
    expect(deckLift(track, lip + JUMP.JUMP_DROP_FLAT + 15)).toBeCloseTo(-drop / 2, 9);
    expect(deckLift(track, back + 1)).toBe(0);
  });

  it('splits the swept strips at the lip (no slanted face across the step)', () => {
    setDeckJumps(track, kicker);
    const runs = ringRuns(track, 2600, 2800, []);
    expect(runs.length).toBe(2);
    expect(runs[0][runs[0].length - 1].s).toBeLessThan(lip);
    expect(runs[0][runs[0].length - 1].s).toBeGreaterThan(lip - 0.01);
    expect(runs[1][0].s).toBe(lip);
  });

  it('no drop: the deck stays on the track height (midtown kicker, no jumps)', () => {
    const midtown = getCourseById('midtown')!;
    const mt = courseTrack(midtown);
    const fenced: JumpDef[] = [{ s: 930, fence: true }]; // midtown v1 fenced kicker
    setDeckJumps(mt, fenced);
    expect(deckLift(mt, fenced[0].s + 10)).toBe(0);
    expect(ringRuns(mt, 800, 1000, []).length).toBe(1);
    setDeckJumps(track, undefined);
    expect(deckLift(track, lip + 10)).toBe(0);
  });
});
