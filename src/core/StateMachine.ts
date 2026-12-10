// Minimal generic finite state machine.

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

  constructor(private ctx: C) {}

  add(state: State<C, K>): this {
    this.states.set(state.name, state);
    return this;
  }

  get current(): K | null {
    return this.cur ? this.cur.name : null;
  }

  change(name: K): void {
    const next = this.states.get(name);
    if (!next) throw new Error(`Unknown state: ${name}`);
    const prev = this.cur;
    if (prev) prev.exit?.(this.ctx, name);
    if (import.meta.env?.DEV) console.debug(`[fsm] ${prev ? prev.name : '-'} → ${name}`);
    this.cur = next;
    next.enter?.(this.ctx, prev ? prev.name : null);
  }

  fixedUpdate(dt: number): void {
    this.cur?.fixedUpdate?.(this.ctx, dt);
  }

  update(realDt: number, simDt: number): void {
    this.cur?.update?.(this.ctx, realDt, simDt);
  }
}
