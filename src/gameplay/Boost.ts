// Boost state (SPEC 3.7). Pure TS. Sources combine by max (cap bonus) and a capped remaining time,
// so stacking never runs away. mods() feeds stepCar with the envelope applied.
import { BOOST, BOOST_SOURCES, type BoostConfig, type BoostSource, type BoostSourceId } from '../config/boost';
import { TUNING, type Tuning } from '../config/tuning';
import { addSpeed, type CarState, type PhysicsMods } from '../physics/CarPhysics';

export class Boost {
  remaining = 0;
  capBonus = 0;
  accel = 0;
  /** Last applied source (HUD / FX), null before the first boost of a run. */
  source: BoostSourceId | null = null;
  /** Last source applied on this step (cleared by beginStep), for events. */
  fired: BoostSourceId | null = null;
  /** Every source applied on this step, in order (valid up to firedCount). */
  readonly firedList: BoostSourceId[] = [];
  firedCount = 0;

  constructor(
    private cfg: BoostConfig = BOOST,
    private sources: Record<BoostSourceId, BoostSource> = BOOST_SOURCES,
    private tuning: Tuning = TUNING,
  ) {}

  get active(): boolean {
    return this.remaining > 0;
  }

  /** 1 while boosting, fading linearly to 0 over the last BOOST_FADE seconds. */
  get env(): number {
    const r = this.remaining;
    return r >= this.cfg.BOOST_FADE ? 1 : r > 0 ? r / this.cfg.BOOST_FADE : 0;
  }

  /** alongVelocity: kick along the velocity instead of the nose (mini turbo released in the air, SPEC 11.2). */
  apply(id: BoostSourceId, car: CarState, mult = 1, alongVelocity = false): void {
    const src = this.sources[id];
    addSpeed(car, src.dv * mult, this.tuning, alongVelocity);
    if (!this.active || src.capBonus >= this.capBonus) {
      this.capBonus = src.capBonus;
      this.accel = src.accel;
    }
    this.remaining = Math.min(this.cfg.BOOST_MAX_TIME, Math.max(this.remaining, src.duration * mult));
    this.source = id;
    this.fired = id;
    this.firedList[this.firedCount++] = id;
  }

  /** Near-miss reward: extends an active boost, otherwise starts a small one (SPEC 3.7 / 4.6). */
  nearMiss(tier: 'near' | 'close', mult: number, car: CarState): void {
    const id: BoostSourceId = tier === 'near' ? 'nearNear' : 'nearClose';
    if (this.active) {
      const ext = tier === 'near' ? this.cfg.EXTEND_NEAR : this.cfg.EXTEND_CLOSE;
      this.remaining = Math.min(this.cfg.BOOST_MAX_TIME, this.remaining + ext * mult);
      addSpeed(car, this.sources[id].dv * mult, this.tuning);
      this.fired = id;
      this.firedList[this.firedCount++] = id;
    } else {
      this.apply(id, car, mult);
    }
  }

  /** Call once per fixed step after all sources of the step were applied. */
  update(dt: number): void {
    this.remaining = Math.max(0, this.remaining - dt);
  }

  /** Clear the per-step event flag (call at the start of a step). */
  beginStep(): void {
    this.fired = null;
    this.firedCount = 0;
  }

  mods(out: PhysicsMods): PhysicsMods {
    const e = this.env;
    out.capBonus = this.capBonus * e;
    out.boostAccel = this.accel * e;
    return out;
  }

  reset(): void {
    this.remaining = 0;
    this.capBonus = 0;
    this.accel = 0;
    this.source = null;
    this.fired = null;
    this.firedCount = 0;
  }
}
