// Game events (SPEC 1.5). Typed synchronous pub/sub: subscribers must stay light (heavy work goes
// into their next update). No Three.js dependency.

export type BoostEventSource = 'mt1' | 'mt2' | 'mt3' | 'gate' | 'nearMiss' | 'land' | 'pin' | 'razor' | 'boso';
export type DamageEventCause = 'sedan' | 'van' | 'truck' | 'bosozoku';

export interface GameEvents {
  countdown: { n: 3 | 2 | 1 | 0 }; // 0 = GO
  driftStart: { dir: -1 | 1 };
  driftLevel: { level: 1 | 2 | 3 };
  driftEnd: { reason: 'release' | 'cancel'; level: number };
  boost: { source: BoostEventSource; dv: number };
  nearMiss: { tier: 'near' | 'close' | 'boso'; combo: number; side: -1 | 1; carId: number };
  damage: { hp: number; amount: number; cause: DamageEventCause; x: number; y: number; z: number }; // v1.1
  crash: { cause: DamageEventCause; side: -1 | 1 }; // v1.1
  courseOut: { kind: 'edge' | 'jump' | 'breach' | 'gap'; side: -1 | 1 }; // v1.1 ('gap': v1.3)
  takeoff: { vy: number }; // v1.1
  land: { sev: number; clean: boolean; catch?: boolean }; // v1.1 (catch: v1.3 edge catch)
  gap: { phase: 'approach' | 'takeoff' | 'clear' | 'catch'; index: number; margin?: number }; // v1.3 (SPEC 13; clear: landing s − gapEnd)
  wallPin: { phase: 'start' | 'award' | 'fail'; tier?: 'near' | 'razor'; side: -1 | 1; inOut?: 'in' | 'out'; len?: number; combo?: number }; // v1.1 (combo: award, shared with nearMiss)
  bosozoku: { phase: 'spawn' | 'spotted'; pattern: 'snake' | 'trio' }; // v1.1
  contact: { kind: 'traffic' | 'wall'; sev: number; x: number; y: number; z: number; carId?: number };
  scrape: { on: boolean; side: number };
  checkpoint: { index: number; time: number; delta: number | null };
  goal: { time: number; delta: number | null; newRecord: boolean; dnf: boolean };
  wrongWay: { on: boolean };
  retry: Record<string, never>;
}

export type GameEventName = keyof GameEvents;
export type Listener<K extends GameEventName> = (e: GameEvents[K]) => void;
export type AnyListener = <K extends GameEventName>(name: K, e: GameEvents[K]) => void;

export class EventBus {
  private listeners = new Map<GameEventName, Listener<GameEventName>[]>();
  private any: AnyListener[] = [];

  /** @returns an unsubscribe function */
  on<K extends GameEventName>(name: K, fn: Listener<K>): () => void {
    let list = this.listeners.get(name);
    if (!list) {
      list = [];
      this.listeners.set(name, list);
    }
    list.push(fn as Listener<GameEventName>);
    return () => this.off(name, fn);
  }

  off<K extends GameEventName>(name: K, fn: Listener<K>): void {
    const list = this.listeners.get(name);
    if (!list) return;
    const i = list.indexOf(fn as Listener<GameEventName>);
    if (i >= 0) list.splice(i, 1);
  }

  /** Every event (debug log). */
  onAny(fn: AnyListener): () => void {
    this.any.push(fn);
    return () => {
      const i = this.any.indexOf(fn);
      if (i >= 0) this.any.splice(i, 1);
    };
  }

  emit<K extends GameEventName>(name: K, e: GameEvents[K]): void {
    const list = this.listeners.get(name);
    if (list) for (let i = 0; i < list.length; i++) (list[i] as Listener<K>)(e);
    for (let i = 0; i < this.any.length; i++) this.any[i](name, e);
  }
}
