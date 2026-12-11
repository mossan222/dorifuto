// Durability (SPEC 11.1): real traffic contacts (BoxHit) take HP by severity and car type, with an
// invulnerability window so one collision chain costs at most one hit. HP 0 = crash. Pure TS.
import { DAMAGE } from '../config/damage';

export type DamageCause = 'sedan' | 'van' | 'truck' | 'bosozoku';

/** One real contact of the step, as Damage needs it. */
export interface DamageContact {
  sev: number;
  type: DamageCause;
  /** Lateral track offset of the other car (crash side). */
  d: number;
  /** Contact point (world, events). */
  x: number;
  z: number;
}

export class Damage {
  hp: number;
  /** s left without damage. */
  invuln = 0;
  /** ?nodamage=1 / debug: never take damage (and fire no event). */
  disabled = false;
  /** Damage taken on the last update (0 = none) and its contact. */
  amount = 0;
  cause: DamageCause = 'sedan';
  x = 0;
  z = 0;
  /** The last update took the HP to 0. */
  crashed = false;
  /** Crash spin side: sign(d_player − d_other), +1 when equal. */
  crashSide: -1 | 1 = 1;

  constructor(private cfg = DAMAGE) {
    this.hp = cfg.HP_MAX;
  }

  /** HP cost of one contact (SPEC 11.1): bosozoku always, others only above DAMAGE_SEV. */
  cost(sev: number, type: DamageCause): number {
    const c = this.cfg;
    if (type === 'bosozoku') return c.BOSO_DAMAGE;
    if (sev < c.DAMAGE_SEV) return 0;
    return type === 'truck' ? c.DAMAGE_TRUCK : c.DAMAGE_CAR;
  }

  /**
   * Step 10 (SPEC 1.4): apply this step's real contacts. Returns true when the HP reached 0 on this
   * step (crash; fires once — later calls with hp 0 do nothing).
   */
  update(hits: readonly DamageContact[], count: number, playerD: number, dt: number): boolean {
    this.invuln = Math.max(0, this.invuln - dt);
    this.amount = 0;
    this.crashed = false;
    if (this.disabled || this.hp <= 0) return false;
    for (let i = 0; i < count; i++) {
      if (this.invuln > 0) break;
      const h = hits[i];
      const dmg = this.cost(h.sev, h.type);
      if (dmg <= 0) continue;
      this.hp = Math.max(0, this.hp - dmg);
      this.invuln = this.cfg.DAMAGE_IFRAME;
      this.amount = dmg;
      this.cause = h.type;
      this.x = h.x;
      this.z = h.z;
      if (this.hp === 0) {
        const side = playerD - h.d;
        this.crashSide = side < 0 ? -1 : 1;
        this.crashed = true;
      }
    }
    return this.crashed;
  }

  reset(): void {
    this.hp = this.cfg.HP_MAX;
    this.invuln = 0;
    this.amount = 0;
    this.crashed = false;
    this.crashSide = 1;
  }
}
