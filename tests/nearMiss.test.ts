// Near miss (SPEC 4.4, TASKS 2-6): gap tiers, touch / low speed voids, overtaken back, re-arm,
// combo multiplier, drift charge, and the RaceSim integration on a straight.
import { describe, expect, it } from 'vitest';
import { BOOST, BOOST_SOURCES, MINI_TURBO, NEAR_MISS } from '../src/config/boost';
import { TUNING } from '../src/config/tuning';
import { Boost } from '../src/gameplay/Boost';
import { MiniTurbo } from '../src/gameplay/MiniTurbo';
import { NearMiss, type NearMissCar, type NearMissPlayer } from '../src/gameplay/NearMiss';
import { createCarState } from '../src/physics/CarPhysics';

const SEDAN = { length: 4.4, width: 1.8 };
const ED = TUNING.CAR_WIDTH / 2; // straight ahead: e_d = half width

function player(over: Partial<NearMissPlayer> = {}): NearMissPlayer {
  return { speed: 45, vTrack: 45, psiRel: 0, drifting: false, ...over };
}

/** dd for a given lateral gap to a sedan. */
const ddFor = (gap: number, side = 1) => side * (gap + ED + SEDAN.width / 2);

interface Ctx {
  nm: NearMiss;
  boost: Boost;
  mt: MiniTurbo;
  car: ReturnType<typeof createCarState>;
  t: number;
  events: { tier: string; combo: number; mult: number; side: number; carId: number }[];
}

function ctx(count = 4): Ctx {
  return { nm: new NearMiss(count), boost: new Boost(), mt: new MiniTurbo(), car: createCarState(), t: 0, events: [] };
}

/** Sweep car `index` from ds0 to ds1 (Δs per step 0.5 m, 1/120 s) at lateral offset dd(ds). */
function sweep(
  c: Ctx,
  ds0: number,
  ds1: number,
  dd: number | ((ds: number) => number),
  opts: { index?: number; p?: NearMissPlayer; vLong?: number; touchAt?: number } = {},
): void {
  const index = opts.index ?? 0;
  const step = ds1 < ds0 ? -0.5 : 0.5;
  const car: NearMissCar = { index, id: 100 + index, ds: ds0, dd: 0, ...SEDAN, vLong: opts.vLong ?? 24 };
  for (let ds = ds0; step < 0 ? ds >= ds1 : ds <= ds1; ds += step) {
    car.ds = ds;
    car.dd = typeof dd === 'number' ? dd : dd(ds);
    if (opts.touchAt !== undefined && Math.abs(ds - opts.touchAt) < 0.25) c.nm.markTouched(index);
    c.t += 1 / 120;
    const n = c.nm.update(opts.p ?? player(), [car], 1, c.t, c.boost, c.mt, c.car);
    for (let k = 0; k < n; k++) c.events.push({ ...c.nm.events[k] });
    c.boost.update(1 / 120);
  }
}

describe('NearMiss (SPEC 4.4)', () => {
  it('gap 0.8 m → near, 0.4 m → close, 2 m → none', () => {
    for (const [gap, tier] of [
      [0.8, 'near'],
      [0.4, 'close'],
      [2.0, null],
    ] as const) {
      const c = ctx();
      sweep(c, 30, -30, ddFor(gap));
      if (tier === null) expect(c.events).toEqual([]);
      else {
        expect(c.events.length).toBe(1);
        expect(c.events[0].tier).toBe(tier);
        expect(c.events[0].combo).toBe(1);
        expect(c.events[0].side).toBe(1);
        expect(c.events[0].carId).toBe(100);
      }
    }
  });

  it('the minimum gap over the overlap decides; the side follows the car', () => {
    const c = ctx();
    // passes at 3 m, swerves to 0.3 m only while alongside, on the left
    sweep(c, 30, -30, (ds) => ddFor(Math.abs(ds) < 2 ? 0.3 : 3, -1));
    expect(c.events.map((e) => [e.tier, e.side])).toEqual([['close', -1]]);
  });

  it('a touched car gives nothing', () => {
    const c = ctx();
    sweep(c, 30, -30, ddFor(0.4), { touchAt: 0 });
    expect(c.events).toEqual([]);
  });

  it('too slow (player speed or closing speed) gives nothing', () => {
    const slow = ctx();
    sweep(slow, 30, -30, ddFor(0.4), { p: player({ speed: 22, vTrack: 22 }), vLong: 10 });
    expect(slow.events).toEqual([]);
    const crawl = ctx();
    sweep(crawl, 30, -30, ddFor(0.4), { p: player({ speed: 28, vTrack: 28 }), vLong: 24 }); // rel 4 m/s
    expect(crawl.events).toEqual([]);
  });

  it('overtaken back (falls back ahead from the overlap): no judgement; a car behind never counts', () => {
    const c = ctx();
    sweep(c, 30, 1, ddFor(0.4)); // into the overlap …
    sweep(c, 1, 30, ddFor(0.4)); // … and it pulls away again
    expect(c.events).toEqual([]);
    const behind = ctx();
    sweep(behind, -30, 30, ddFor(0.4)); // first seen behind, overtakes the player
    sweep(behind, 30, 20, ddFor(5)); // stays ahead, far away
    expect(behind.events).toEqual([]);
  });

  it('re-arms only once the car is NEAR_MISS_REARM ahead of the zone again', () => {
    const zone = (TUNING.CAR_LENGTH + SEDAN.length) / 2 + NEAR_MISS.NEAR_MISS_LONG_MARGIN;
    const c = ctx();
    sweep(c, 30, -10, ddFor(0.8));
    expect(c.events.length).toBe(1);
    // the car comes back alongside but not far enough ahead: no second near miss
    sweep(c, -10, zone + NEAR_MISS.NEAR_MISS_REARM - 1, ddFor(0.8));
    sweep(c, zone + NEAR_MISS.NEAR_MISS_REARM - 1, -10, ddFor(0.8));
    expect(c.events.length).toBe(1);
    // far enough ahead → re-armed
    sweep(c, -10, zone + NEAR_MISS.NEAR_MISS_REARM + 1, ddFor(0.8));
    sweep(c, zone + NEAR_MISS.NEAR_MISS_REARM + 1, -10, ddFor(0.8));
    expect(c.events.length).toBe(2);
  });

  it('combo: consecutive near misses within the window raise the multiplier (capped)', () => {
    const c = ctx(8);
    for (let i = 0; i < 6; i++) sweep(c, 30, -30, ddFor(0.8), { index: i });
    expect(c.events.map((e) => e.combo)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(c.events.map((e) => e.mult)).toEqual([1, 1.25, 1.5, 1.75, 2, 2]);
    // a pause longer than the window resets the combo
    c.t += NEAR_MISS.NEAR_MISS_COMBO_WINDOW + 0.1;
    sweep(c, 30, -30, ddFor(0.8), { index: 6 });
    expect(c.events[6].combo).toBe(1);
    expect(c.nm.combo).toBe(1);
  });

  it('rewards: a boost starts (or extends) and drifting adds mini-turbo charge', () => {
    const c = ctx();
    sweep(c, 30, 3, ddFor(0.4)); // still alongside: nothing yet
    expect(c.boost.active).toBe(false);
    sweep(c, 3, -10, ddFor(0.4));
    expect(c.boost.source).toBe('nearClose');
    expect(c.boost.remaining).toBeGreaterThan(BOOST_SOURCES.nearClose.duration - 0.2);
    expect(c.mt.charge).toBe(0); // not drifting

    const d = ctx();
    d.boost.apply('mt2', d.car); // active boost → extended instead of restarted
    const before = d.boost.remaining;
    const t0 = d.t;
    const charge0 = 0.5;
    d.mt.addCharge(charge0);
    const p = player({ drifting: true });
    sweep(d, 30, -10, ddFor(0.8), { p });
    expect(d.mt.charge).toBeCloseTo(charge0 + NEAR_MISS.NEAR_MISS_DRIFT_CHARGE, 9);
    expect(d.boost.source).toBe('mt2');
    // extension +EXTEND_NEAR minus the time that passed during the sweep
    const elapsed = d.t - t0;
    expect(d.boost.remaining).toBeCloseTo(Math.max(0, before - elapsed) + BOOST.EXTEND_NEAR, 1);
    expect(MINI_TURBO.LV1_THRESHOLD).toBeGreaterThan(charge0 + NEAR_MISS.NEAR_MISS_DRIFT_CHARGE); // level unchanged
  });

  it('a wide drift angle widens e_d: the same lateral offset becomes a near miss', () => {
    const dd = ddFor(1.6); // 1.6 m gap when straight: no near miss
    const straight = ctx();
    sweep(straight, 30, -30, dd);
    expect(straight.events).toEqual([]);
    const angled = ctx();
    sweep(angled, 30, -30, dd, { p: player({ psiRel: 0.4, drifting: true }) });
    expect(angled.events.length).toBe(1);
  });

  it('reset forgets the states and the combo', () => {
    const c = ctx();
    sweep(c, 30, 1, ddFor(0.8));
    c.nm.reset();
    sweep(c, 1, -30, ddFor(0.8)); // first seen alongside → not judged
    expect(c.events).toEqual([]);
    expect(c.nm.combo).toBe(0);
  });
});
