// v1.7 rear approach radar (docs/SPEC_WEATHER_AND_REAR_VIEW.md 2.2). Pure TS. Everything is compared along
// the road — Δs (wrapped on a closed course) and Δd — never by world distance, so a car on the other leg
// of a hairpin (right behind in the world, hundreds of metres back along the road) never shows.
// Ghosts are shown as positions only (they cannot hit you: never a warning colour); traffic / bosozoku only
// when closing in or alongside (a car just overtaken that drops back stays off the panel).
// The output array and the blip objects are reused frame to frame.
import { REAR, REAR_VIEWS, type RearViewSetting } from '../config/rearView';

export type RadarKind = 'remote' | 'ghost' | 'topGhost' | 'traffic' | 'bosozoku';
export type RadarLevel = 'ghost' | 'info' | 'caution' | 'danger';

export interface RadarSubject {
  kind: RadarKind;
  /** Unique per kind (traffic index, remote slot, 0 for a ghost). */
  id: number;
  sU: number;
  d: number;
  /** Remote: the slot colour. */
  color?: string;
}

export interface RadarSelf {
  sU: number;
  d: number;
}

export interface RadarCourse {
  length: number;
  closed: boolean;
}

export interface RadarBlip {
  id: number;
  kind: RadarKind;
  /** −1 left, 0 right behind, +1 right. */
  side: -1 | 0 | 1;
  /** Δs (m, negative = behind). */
  ds: number;
  /** Δd (m, + = right). */
  dd: number;
  /** Closing speed (m/s, + = coming closer), smoothed. */
  closing: number;
  level: RadarLevel;
  color: string | undefined;
}

type RadarConfig = typeof REAR;

const RANK: Record<RadarLevel, number> = { ghost: 0, info: 1, caution: 2, danger: 3 };
const KINDS: readonly RadarKind[] = ['remote', 'ghost', 'topGhost', 'traffic', 'bosozoku'];

interface Track {
  ds: number;
  closing: number;
  level: RadarLevel;
  hold: number;
  seen: boolean;
  fresh: boolean;
}

/** Δs from a to b along the road; a closed course wraps it into (−L/2, L/2]. */
export function alongDelta(other: number, self: number, course: RadarCourse): number {
  let ds = other - self;
  if (course.closed && course.length > 0) {
    const L = course.length;
    ds = ((ds % L) + L) % L;
    if (ds > L / 2) ds -= L;
  }
  return ds;
}

export class RearRadar {
  /** Blips of the last update, nearest first (at most MAX_BLIPS). */
  readonly blips: RadarBlip[] = [];
  private readonly pool: RadarBlip[] = [];
  private readonly state = new Map<number, Track>();

  constructor(private readonly cfg: RadarConfig = REAR) {
    for (let i = 0; i < cfg.MAX_BLIPS; i++) {
      this.pool.push({ id: 0, kind: 'traffic', side: 0, ds: 0, dd: 0, closing: 0, level: 'info', color: undefined });
    }
  }

  reset(): void {
    this.state.clear();
    this.blips.length = 0;
  }

  /** Raw level of a target before the hysteresis. */
  private rawLevel(ds: number, dd: number, closing: number): RadarLevel {
    const c = this.cfg;
    const alongside = ds > -c.ALONGSIDE_BACK && Math.abs(dd) >= c.SIDE_MIN_D;
    const ttc = closing > 0.01 ? -ds / closing : Infinity;
    if (alongside || (ds > -c.DANGER_DS && closing > c.DANGER_CLOSING) || ttc < c.DANGER_TTC) return 'danger';
    if ((ds > -c.CAUTION_DS && closing > c.CAUTION_CLOSING) || ttc < c.CAUTION_TTC) return 'caution';
    return 'info';
  }

  /**
   * @param n how many of `subjects` are valid this frame
   * @param active false (countdown, wrecked, finished, replay): no blips and the history is dropped
   */
  update(self: RadarSelf, course: RadarCourse, subjects: readonly RadarSubject[], n: number, dt: number, active: boolean): readonly RadarBlip[] {
    const c = this.cfg;
    this.blips.length = 0;
    if (!active) {
      this.state.clear();
      return this.blips;
    }
    for (const t of this.state.values()) t.seen = false;
    const k = dt > 0 ? 1 - Math.exp(-dt / c.CLOSING_TAU) : 0;
    let used = 0;
    for (let i = 0; i < n; i++) {
      const s = subjects[i];
      const ds = alongDelta(s.sU, self.sU, course);
      if (ds < -c.RANGE || ds > c.ALONGSIDE_FRONT) continue;
      const dd = s.d - self.d;
      const key = KINDS.indexOf(s.kind) * 1_000_000 + s.id;
      let t = this.state.get(key);
      if (!t) {
        t = { ds, closing: 0, level: 'info', hold: 0, seen: true, fresh: true };
        this.state.set(key, t);
      }
      t.seen = true;
      if (t.fresh) t.fresh = false;
      else if (dt > 0) t.closing += ((ds - t.ds) / dt - t.closing) * k;
      t.ds = ds;
      const ghost = s.kind === 'ghost' || s.kind === 'topGhost';
      if (ghost) t.level = 'ghost';
      else {
        const raw = this.rawLevel(ds, dd, t.closing);
        if (t.level === 'ghost' || RANK[raw] >= RANK[t.level]) {
          t.level = raw;
          t.hold = 0;
        } else {
          t.hold += dt;
          if (t.hold >= c.LEVEL_HOLD) {
            t.level = raw;
            t.hold = 0;
          }
        }
      }
      // traffic / bosozoku: only while closing in or alongside
      if ((s.kind === 'traffic' || s.kind === 'bosozoku') && RANK[t.level] < RANK.caution) continue;
      // keep the nearest MAX_BLIPS (insertion into the sorted list)
      const dist = Math.abs(ds);
      let pos = used;
      while (pos > 0 && Math.abs(this.blips[pos - 1].ds) > dist) pos--;
      if (pos >= c.MAX_BLIPS) continue;
      let b: RadarBlip;
      if (used < c.MAX_BLIPS) {
        b = this.pool[used];
        this.blips.push(b);
        used++;
      } else b = this.blips[used - 1]; // drop the farthest
      for (let j = this.blips.length - 1; j > pos; j--) this.blips[j] = this.blips[j - 1];
      this.blips[pos] = b;
      b.id = s.id;
      b.kind = s.kind;
      b.ds = ds;
      b.dd = dd;
      b.side = Math.abs(dd) < c.SIDE_MIN_D ? 0 : dd > 0 ? 1 : -1;
      b.closing = t.closing;
      b.level = t.level;
      b.color = s.color;
    }
    for (const [key, t] of this.state) if (!t.seen) this.state.delete(key);
    return this.blips;
  }

  /** Highest warning level on each side (edge warnings): [left, right]; side 0 counts for both. */
  edgeLevels(): [RadarLevel | null, RadarLevel | null] {
    let l: RadarLevel | null = null;
    let r: RadarLevel | null = null;
    for (const b of this.blips) {
      if (b.level !== 'caution' && b.level !== 'danger') continue;
      if (b.side === 0 && b.level !== 'danger') continue;
      if (b.side <= 0 && (l === null || RANK[b.level] > RANK[l])) l = b.level;
      if (b.side >= 0 && (r === null || RANK[b.level] > RANK[r])) r = b.level;
    }
    return [l, r];
  }
}

/** ?rear= (null = not given / unknown). */
export function parseRearView(v: string | null): RearViewSetting | null {
  return (REAR_VIEWS as readonly unknown[]).includes(v) ? (v as RearViewSetting) : null;
}
