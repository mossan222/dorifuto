// MP race clock (SPEC 16.5). Pure TS. In a room race the fixed steps follow the wall clock shared by
// everyone (server time − startAt) instead of the clamped frame time of the solo loop, so the traffic
// (a function of game time, SPEC 4.2) is at the same place on every screen:
//   tTarget = (serverNow − startAt) / 1000
//   steps   = clamp(round((tTarget − t) / dt), 0, MP_MAX_STEPS_PER_FRAME)
// A longer lag is made up over the next frames. The steps themselves are unchanged (determinism).
import { MP } from '../../config/mp';

/** Race time (s since GO; negative before GO). */
export function raceTime(serverNow: number, startAt: number): number {
  return (serverNow - startAt) / 1000;
}

/** Fixed steps to run this frame to bring the sim time `t` to `tTarget`. */
export function mpSteps(t: number, tTarget: number, dt: number, max: number = MP.MP_MAX_STEPS_PER_FRAME): number {
  const n = Math.round((tTarget - t) / dt);
  return n <= 0 ? 0 : n > max ? max : n;
}

/** Draw interpolation α after the steps of a frame (the solo α: share of a step the clock is ahead). */
export function mpAlpha(t: number, tTarget: number, dt: number): number {
  const a = 0.5 + (tTarget - t) / dt;
  return a <= 0 ? 0 : a >= 1 ? 1 : a;
}

/**
 * timeScale of the race loop: 1 while the own run is on (TimeFx slow-mo / pause have no effect), the
 * effect's value once the own outcome is decided (FINISH / WRECKED may use the solo slow-mo).
 */
export function mpTimeScale(ownRunOver: boolean, fxScale: number): number {
  return ownRunOver ? fxScale : 1;
}

/** 3 · 2 · 1 before GO, 0 = GO (or later); null before the countdown starts. */
export function countdownAt(tRace: number, step: number): 3 | 2 | 1 | 0 | null {
  if (tRace >= 0) return 0;
  const left = Math.ceil(-tRace / step - 1e-9);
  if (left > 3) return null;
  return Math.max(1, left) as 3 | 2 | 1;
}

/**
 * Hidden-tab watch (SPEC 16.5): hidden for MP_HIDDEN_RETIRE (s) → retired. Times in ms (any clock that
 * keeps running while the tab is hidden, e.g. Date.now()).
 */
export class HiddenRetire {
  private hiddenAt: number | null = null;
  retired = false;

  constructor(private readonly limitS: number = MP.MP_HIDDEN_RETIRE) {}

  get hidden(): boolean {
    return this.hiddenAt !== null;
  }

  hide(now: number): void {
    if (this.hiddenAt === null) this.hiddenAt = now;
  }

  /** The tab is back: 'retired' if it was away too long, else 'resume' (the clock catches up). */
  show(now: number): 'resume' | 'retired' {
    this.check(now);
    this.hiddenAt = null;
    return this.retired ? 'retired' : 'resume';
  }

  /** While hidden (a timer): true once the limit is reached (latches). */
  check(now: number): boolean {
    if (!this.retired && this.hiddenAt !== null && now - this.hiddenAt >= this.limitS * 1000) this.retired = true;
    return this.retired;
  }

  /** ms left until the retire (Infinity when visible). */
  msLeft(now: number): number {
    return this.hiddenAt === null ? Number.POSITIVE_INFINITY : Math.max(0, this.hiddenAt + this.limitS * 1000 - now);
  }

  reset(): void {
    this.hiddenAt = null;
    this.retired = false;
  }
}
