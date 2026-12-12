// E2E with the debug gap on bayside's final straight (TASKS 6-5, SPEC 13.6): the bot clears a temporary
// 40 m gap at s 2360 (?debug=1&jumpgap=2360) on 10 random seeds with ≥ GAP_BOT_MARGIN to spare, takes off
// straight, and is never held up by traffic in the closed window.
import { describe, expect, it } from 'vitest';
import { GAP } from '../src/config/jump';
import { getCourseById } from '../src/courses';
import type { CourseDef } from '../src/courses/CourseTypes';
import { RaceSim } from '../src/gameplay/RaceSim';
import { wrapPi } from '../src/physics/math2d';
import { runBot } from './bot';

const bayside = getCourseById('bayside')!;
const withGap: CourseDef = { ...bayside, id: 'bayside-gap', jumps: [{ s: 2360, kind: 'gap', gap: 40 }] };

describe('E2E bayside + debug gap (TASKS 6-5)', () => {
  it('10 seeds: goal, no course-out, landing margin ≥ GAP_BOT_MARGIN, take-off |τ| ≤ 1°', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const sim = new RaceSim(withGap, undefined, { trafficSeed: seed });
      let margin = NaN;
      let tau = NaN;
      let vTake = NaN;
      runBot(sim, true, 110, () => {
        const a = sim.air;
        if (a.tookOff) {
          tau = Math.abs(wrapPi(Math.atan2(sim.car.vx, sim.car.vz) - sim.tracker.frame.psi));
          vTake = Math.hypot(sim.car.vx, sim.car.vz);
        }
        if (a.gapPhase === 'clear') margin = a.gapMargin;
        // no active traffic inside the closed window
        for (const c of sim.traffic.cars) if (c.active) expect(c.s < 2160 || c.s > 2550, `seed ${seed}`).toBe(true);
      });
      expect(sim.run.outcome, `seed ${seed}`).toBe('goal');
      expect(sim.run.gapClears, `seed ${seed}`).toBe(1);
      expect(margin, `seed ${seed} margin (v ${vTake.toFixed(1)})`).toBeGreaterThanOrEqual(GAP.GAP_BOT_MARGIN);
      expect(tau * (180 / Math.PI), `seed ${seed}`).toBeLessThanOrEqual(1);
      expect(sim.run.damageTaken, `seed ${seed}`).toBe(0);
    }
  }, 120000);
});
