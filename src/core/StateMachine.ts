// Minimal generic finite state machine, with one level of suspend / resume (PAUSED overlays a state
// without leaving it: the suspended state gets neither exit nor a second enter).

export interface State<C, K extends string> {
  readonly name: K;
  enter?(ctx: C, from: K | null): void;
  exit?(ctx: C, to: K): void;
  fixedUpdate?(ctx: C, dt: number): void;
  update?(ctx: C, realDt: number, simDt: number): void;
}

export class StateMachine<C, K extends string> {
  private states = new Map<K, State<C, K>>();
  private cur: State<C, K> | null = null;
  private suspended: State<C, K> | null = null;
  /** Called after every change / suspend / resume with the state now current (UI hooks, e.g. the PWA update toast). */
  onEnter: ((name: K) => void) | null = null;

  constructor(private ctx: C) {}

  add(state: State<C, K>): this {
    this.states.set(state.name, state);
    return this;
  }

  get current(): K | null {
    return this.cur ? this.cur.name : null;
  }

  /** The state under a suspend (null when none). */
  get underneath(): K | null {
    return this.suspended ? this.suspended.name : null;
  }

  private get(name: K): State<C, K> {
    const s = this.states.get(name);
    if (!s) throw new Error(`Unknown state: ${name}`);
    return s;
  }

  change(name: K): void {
    const next = this.get(name);
    const prev = this.cur;
    if (prev) prev.exit?.(this.ctx, name);
    // leaving a suspend for another state: the suspended one exits too
    if (this.suspended) {
      const s = this.suspended;
      this.suspended = null;
      s.exit?.(this.ctx, name);
    }
    if (import.meta.env?.DEV) console.debug(`[fsm] ${prev ? prev.name : '-'} → ${name}`);
    this.cur = next;
    next.enter?.(this.ctx, prev ? prev.name : null);
    this.onEnter?.(name);
  }

  /** Enter `name` on top of the current state, which keeps its own state (no exit). */
  suspend(name: K): void {
    if (this.suspended || !this.cur) return;
    const next = this.get(name);
    const prev = this.cur;
    this.suspended = prev;
    this.cur = next;
    next.enter?.(this.ctx, prev.name);
    this.onEnter?.(name);
  }

  /** Leave the overlay and continue the suspended state (no enter). */
  resume(): void {
    const s = this.suspended;
    if (!s || !this.cur) return;
    this.cur.exit?.(this.ctx, s.name);
    this.suspended = null;
    this.cur = s;
    this.onEnter?.(s.name);
  }

  fixedUpdate(dt: number): void {
    this.cur?.fixedUpdate?.(this.ctx, dt);
  }

  update(realDt: number, simDt: number): void {
    this.cur?.update?.(this.ctx, realDt, simDt);
  }
}
