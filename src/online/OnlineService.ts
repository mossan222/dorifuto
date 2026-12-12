// Connection manager of the online layer (SPEC 15.1–15.3). The backend is loaded lazily (dynamic import
// of FirebaseBackend), signs in once, and every operation goes through run(): connect if needed, time
// out after ONLINE_OP_TIMEOUT, and never reject — callers (states / ui) only ever see a Result.
//   status: disabled | idle | connecting | online | offline | error
//   - disabled: no backend (env missing, ?online=0)
//   - idle: enabled, not connected yet / disconnected on purpose after RANK_IDLE_DISCONNECT
//   - offline: no network, `.info/connected` not true within ONLINE_CONNECT_TIMEOUT, SDK import failed
//   - error: sign-in failed (retried after ONLINE_RETRY_BACKOFF), quota, …
import { ONLINE, RANK } from '../config/online';
import { fail, withTimeout, type Backend, type OnlineStatus, type Result } from './backend/Backend';

export type ServiceStatus = 'disabled' | 'idle' | 'connecting' | 'online' | 'offline' | 'error';

export interface OnlineServiceOptions {
  /** Loads the backend (dynamic import); null = online disabled. A rejection counts as offline. */
  load: (() => Promise<Backend>) | null;
  /** navigator.onLine (default: true). */
  isNetworkOnline?: () => boolean;
  /** Debug log (exceptions swallowed by the service). */
  log?: (msg: string, e?: unknown) => void;
}

export class OnlineService {
  private _status: ServiceStatus;
  uid: string | null = null;
  private backend: Backend | null = null;
  private readonly load: (() => Promise<Backend>) | null;
  private readonly netOnline: () => boolean;
  private readonly log: (msg: string, e?: unknown) => void;
  private readonly listeners = new Set<(s: ServiceStatus) => void>();
  private connecting: Promise<boolean> | null = null;
  private waiters = new Set<(on: boolean) => void>();
  private retryN = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private keepAliveN = 0;
  /** Disconnected on purpose (idle): backend 'offline' events are expected. */
  private idled = false;

  constructor(opts: OnlineServiceOptions) {
    this.load = opts.load;
    this.netOnline = opts.isNetworkOnline ?? (() => true);
    this.log = opts.log ?? (() => {});
    this._status = opts.load ? 'idle' : 'disabled';
  }

  get status(): ServiceStatus {
    return this._status;
  }

  get enabled(): boolean {
    return this._status !== 'disabled';
  }

  /** Status listener (called on every change); returns the unsubscribe. */
  onStatus(cb: (s: ServiceStatus) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private setStatus(s: ServiceStatus): void {
    if (this._status === s || this._status === 'disabled') return;
    this._status = s;
    for (const cb of [...this.listeners]) {
      try {
        cb(s);
      } catch (e) {
        this.log('status listener', e);
      }
    }
  }

  /** Connect (load → sign in → `.info/connected`); true when online. Never rejects. */
  connect(): Promise<boolean> {
    if (!this.enabled) return Promise.resolve(false);
    if (this._status === 'online') {
      this.touch();
      return Promise.resolve(true);
    }
    if (this._status === 'error' && this.retryTimer !== null) return Promise.resolve(false); // backing off
    // signed in but the connection dropped: the SDK reconnects by itself (status → online), don't wait
    if (this._status === 'offline' && this.uid !== null && !this.idled && this.netOnline()) return Promise.resolve(false);
    if (!this.connecting) {
      this.connecting = this.doConnect()
        .catch((e: unknown) => {
          this.log('connect', e);
          this.setStatus('error');
          return false;
        })
        .finally(() => {
          this.connecting = null;
        });
    }
    return this.connecting;
  }

  /** User asked to retry (ranking [再試行]): skip a pending backoff. */
  retryNow(): Promise<boolean> {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    return this.connect();
  }

  private async doConnect(): Promise<boolean> {
    if (!this.netOnline()) {
      this.setStatus('offline');
      return false;
    }
    this.setStatus('connecting');
    if (!this.backend) {
      try {
        this.backend = await this.load!();
      } catch (e) {
        this.log('backend load failed', e);
        this.setStatus('offline'); // e.g. the SDK chunk is not cached yet: retried on the next operation
        return false;
      }
    }
    const b = this.backend;
    if (this.uid === null) {
      const r = await withTimeout(Promise.resolve().then(() => b.init()), ONLINE.ONLINE_CONNECT_TIMEOUT);
      if (!r.ok) {
        this.log(`sign-in failed: ${r.reason}`);
        if (r.reason === 'timeout' || r.reason === 'offline') this.setStatus('offline');
        else {
          this.setStatus('error');
          this.scheduleRetry();
        }
        return false;
      }
      this.uid = r.value.uid;
      this.retryN = 0;
      b.onStatus((s) => this.onBackendStatus(s));
    }
    if (this.idled) {
      this.idled = false;
      b.goOnline();
    }
    const on = await this.waitOnline(ONLINE.ONLINE_CONNECT_TIMEOUT);
    if (on) this.touch();
    return on;
  }

  private waitOnline(ms: number): Promise<boolean> {
    if (this._status === 'online') return Promise.resolve(true);
    return new Promise((resolve) => {
      const done = (on: boolean) => {
        clearTimeout(timer);
        this.waiters.delete(done);
        if (!on && this._status === 'connecting') this.setStatus('offline');
        resolve(on);
      };
      const timer = setTimeout(() => done(false), ms);
      this.waiters.add(done);
    });
  }

  private onBackendStatus(s: OnlineStatus): void {
    if (this.idled) return;
    if (s === 'online') {
      if (!this.netOnline()) return;
      this.setStatus('online');
      for (const w of [...this.waiters]) w(true);
      this.touch();
    } else if (this._status === 'online') {
      this.setStatus('offline'); // while connecting, the first `false` of .info/connected is expected
    }
  }

  private scheduleRetry(): void {
    const steps = ONLINE.ONLINE_RETRY_BACKOFF;
    const delay = steps[Math.min(this.retryN, steps.length - 1)];
    this.retryN++;
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.connect();
    }, delay);
  }

  /** window online / offline events. */
  networkChanged(on: boolean): void {
    if (!this.enabled) return;
    if (!on) {
      if (this._status === 'online' || this._status === 'connecting') this.setStatus('offline');
    } else if (this._status === 'offline') {
      void this.connect();
    }
  }

  /**
   * One backend operation: connects first, times out after ONLINE_OP_TIMEOUT, catches everything.
   * Resolves 'offline' / 'error' when it cannot connect.
   */
  async run<T>(op: (b: Backend) => Promise<Result<T>>): Promise<Result<T>> {
    if (!this.enabled) return fail('disabled');
    const on = await this.connect();
    const b = this.backend;
    if (!on || !b) return fail(this._status === 'error' ? 'error' : 'offline');
    let r: Result<T>;
    try {
      r = await withTimeout(op(b), ONLINE.ONLINE_OP_TIMEOUT);
    } catch (e) {
      this.log('operation threw', e);
      r = fail('error');
    }
    this.touch();
    return r;
  }

  /**
   * The backend itself, once signed in (rooms, SPEC 16: subscriptions and onDisconnect need it; the room
   * code times its own operations out). null before the first successful connect.
   */
  signedInBackend(): Backend | null {
    return this.uid !== null ? this.backend : null;
  }

  /** Server time (falls back to the local clock before the backend loads). */
  serverNow(): number {
    return this.backend ? this.backend.serverNow() : Date.now();
  }

  /** Restart the idle-disconnect timer (SPEC 15.3). */
  private touch(): void {
    if (this.idleTimer !== null) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    if (this.keepAliveN > 0) return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.keepAliveN > 0 || this._status !== 'online' || !this.backend) return;
      this.idled = true;
      this.backend.goOffline();
      this.setStatus('idle');
    }, RANK.RANK_IDLE_DISCONNECT);
  }

  /** Keep the connection (rooms, SPEC 15.3); call the returned function to release. */
  keepAlive(): () => void {
    this.keepAliveN++;
    if (this.idleTimer !== null) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.keepAliveN--;
      this.touch();
    };
  }
}
