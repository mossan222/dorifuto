// In-memory Backend (SPEC 15.1 / 16.13): Vitest and `?online=mock` (ranking UI and room races without
// Firebase; the data lives in the tab). Several clients can share one MemoryDb (players in a test, the mock
// bots). Rules are a plain function (`LB_RULES` mirrors database.rules.json for /v1/players and /v1/lb).
// The virtual server of ?online=mock (SPEC 16.13): write latency + jitter (a client's writes stay in
// order), lost writes on the paths `lossFilter` picks (state frames), and a per-client clock error.
import { fail, ok, splitPath, type Backend, type FailReason, type OnlineStatus, type QueryOpts, type Result } from './Backend';

type Json = unknown;
type Tree = Record<string, Json>;

/** The shared data of all MemoryBackend clients. */
export class MemoryDb {
  root: Tree = {};
  /** Every client's change check (a write by one client reaches the others' subscriptions). */
  readonly listeners = new Set<() => void>();

  changed(): void {
    for (const l of [...this.listeners]) l();
  }
}

export interface RuleCtx {
  path: string;
  /** Value at `path` after the write (server timestamps resolved), null = delete. */
  newValue: Json;
  oldValue: Json;
  uid: string;
  now: number;
  /** The data before the write (RTDB `root` / `data`). */
  root: Tree;
  /** The data after the whole write (RTDB `newData`; a multi-path update applied in full). */
  newRoot: Tree;
}

/** true = allowed. */
export type MemoryRule = (c: RuleCtx) => boolean;

export interface MemoryBackendOptions {
  uid?: string;
  db?: MemoryDb;
  /** `.info/connected` after init (false = never connects: the service times out → offline). */
  connected?: boolean;
  /** Consumed one per init() call: a failure reason, or 'hang' (never resolves). */
  initFail?: Array<FailReason | 'hang'>;
  latencyMs?: number;
  /** ± ms added to each write's latency (uniform). */
  jitterMs?: number;
  /** Share of writes (set) silently lost on the paths `lossFilter` accepts (default: state frames). */
  lossRate?: number;
  lossFilter?: (path: string) => boolean;
  /** Error of this client's server-time estimate (ms): serverNow() = true time + skew. */
  clockSkew?: number;
  /** Random source of jitter / loss (default Math.random). */
  rand?: () => number;
  now?: () => number;
  rules?: MemoryRule;
  /** Read rules (path → allowed); absent = every read allowed. get / queryOrdered / subscribe check it. */
  readRules?: (path: string) => boolean;
}

const isTs = (v: Json): boolean =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && Object.keys(v).length === 1 && (v as Tree)['.sv'] === 'timestamp';

function resolveTs(v: Json, now: number): Json {
  if (isTs(v)) return now;
  if (typeof v !== 'object' || v === null) return v;
  const out: Tree = {};
  for (const [k, x] of Object.entries(v as Tree)) {
    const r = resolveTs(x, now);
    if (r !== null && r !== undefined) out[k] = r;
  }
  return Object.keys(out).length ? out : null;
}

const clone = <T>(v: T): T => (v === undefined || v === null ? v : (JSON.parse(JSON.stringify(v)) as T));

function readAt(root: Tree, parts: string[]): Json {
  let cur: Json = root;
  for (const p of parts) {
    if (typeof cur !== 'object' || cur === null) return null;
    cur = (cur as Tree)[p];
    if (cur === undefined) return null;
  }
  return cur ?? null;
}

function writeAt(root: Tree, parts: string[], v: Json): void {
  if (parts.length === 0) return;
  const chain: Tree[] = [root];
  let cur = root;
  for (const p of parts.slice(0, -1)) {
    let next = cur[p];
    if (typeof next !== 'object' || next === null) {
      if (v === null) return; // deleting below a missing node
      next = {};
      cur[p] = next;
    }
    cur = next as Tree;
    chain.push(cur);
  }
  const last = parts[parts.length - 1];
  if (v === null || v === undefined) delete cur[last];
  else cur[last] = v;
  // prune empty parents (RTDB has no empty objects)
  for (let i = chain.length - 1; i > 0; i--) {
    if (Object.keys(chain[i]).length === 0) delete chain[i - 1][parts[i - 1]];
    else break;
  }
}

export class MemoryBackend implements Backend {
  readonly db: MemoryDb;
  uid: string;
  private connected: boolean;
  private initialized = false;
  private manualOffline = false;
  private readonly opts: MemoryBackendOptions;
  private readonly statusCbs = new Set<(s: OnlineStatus) => void>();
  private readonly subs = new Set<{ path: string; cb: (v: Json) => void; last: string }>();
  private readonly disconnectOps = new Map<string, 'remove' | { set: unknown }>();
  /** Time the previous delayed write lands (a client's writes never overtake each other). */
  private lastLand = 0;
  /** Calls per method (tests). */
  readonly calls: Record<string, number> = {};

  constructor(opts: MemoryBackendOptions = {}) {
    this.opts = opts;
    this.db = opts.db ?? new MemoryDb();
    this.uid = opts.uid ?? 'mock-' + Math.random().toString(36).slice(2, 10);
    this.connected = opts.connected ?? true;
    this.db.listeners.add(() => this.notify());
  }

  /** The server's clock (timestamps, rules). */
  private now(): number {
    return (this.opts.now ?? Date.now)();
  }

  private count(name: string): void {
    this.calls[name] = (this.calls[name] ?? 0) + 1;
  }

  private delay(): Promise<void> {
    const base = this.opts.latencyMs ?? 0;
    const jitter = this.opts.jitterMs ?? 0;
    if (base <= 0 && jitter <= 0) return Promise.resolve();
    const rand = this.opts.rand ?? Math.random;
    const t = Date.now();
    const land = Math.max(this.lastLand, t + Math.max(0, base + (rand() * 2 - 1) * jitter));
    this.lastLand = land;
    return new Promise((r) => setTimeout(r, land - t));
  }

  private lost(path: string): boolean {
    const rate = this.opts.lossRate ?? 0;
    if (rate <= 0) return false;
    const f = this.opts.lossFilter ?? ((p: string) => /\/state\/[^/]+$/.test(p));
    return f(path) && (this.opts.rand ?? Math.random)() < rate;
  }

  private get live(): boolean {
    return this.initialized && this.connected && !this.manualOffline;
  }

  private emitStatus(): void {
    const s: OnlineStatus = this.live ? 'online' : 'offline';
    for (const cb of [...this.statusCbs]) cb(s);
    if (this.live) this.notify(); // what changed while away
  }

  /** Test / mock hook: the network goes away or comes back (`.info/connected`). */
  setConnected(on: boolean): void {
    if (this.connected === on) return;
    const wasLive = this.live;
    this.connected = on;
    if (wasLive && !this.live) this.runDisconnectOps();
    this.emitStatus();
  }

  async init(): Promise<Result<{ uid: string }>> {
    this.count('init');
    const f = this.opts.initFail?.shift();
    if (f === 'hang') return new Promise(() => {});
    await this.delay();
    if (f) return fail(f);
    this.initialized = true;
    this.emitStatus();
    return ok({ uid: this.uid });
  }

  onStatus(cb: (s: OnlineStatus) => void): () => void {
    this.statusCbs.add(cb);
    queueMicrotask(() => {
      if (this.statusCbs.has(cb)) cb(this.live ? 'online' : 'offline'); // like .info/connected: the current value first
    });
    return () => this.statusCbs.delete(cb);
  }

  serverNow(): number {
    return this.now() + (this.opts.clockSkew ?? 0);
  }

  /** Rules of a write of `writes` (path → value, null = delete), each checked against the result of all. */
  private allowedAll(writes: ReadonlyArray<[string, Json]>, now: number): boolean {
    const rules = this.opts.rules;
    if (!rules) return true;
    const newRoot = clone(this.db.root);
    for (const [path, v] of writes) writeAt(newRoot, splitPath(path), clone(v));
    return writes.every(([path, v]) =>
      rules({ path, newValue: v, oldValue: readAt(this.db.root, splitPath(path)), uid: this.uid, now, root: this.db.root, newRoot }),
    );
  }

  private allowed(path: string, newValue: Json, now: number): boolean {
    return this.allowedAll([[path, newValue]], now);
  }

  private commit(path: string, v: Json): void {
    writeAt(this.db.root, splitPath(path), clone(v));
    this.db.changed();
  }

  /** Deliver changed values to this client's subscriptions (not while it is offline). */
  private notify(): void {
    if (!this.live) return;
    for (const s of [...this.subs]) {
      const v = readAt(this.db.root, splitPath(s.path));
      const j = JSON.stringify(v ?? null);
      if (j !== s.last) {
        s.last = j;
        s.cb(clone(v));
      }
    }
  }

  private readable(path: string): boolean {
    return this.opts.readRules ? this.opts.readRules(path) : true;
  }

  async get<T>(path: string): Promise<Result<T | null>> {
    this.count('get');
    await this.delay();
    if (!this.live) return fail('offline');
    if (!this.readable(path)) return fail('denied');
    return ok(clone(readAt(this.db.root, splitPath(path))) as T | null);
  }

  async set(path: string, v: unknown): Promise<Result<void>> {
    this.count('set');
    await this.delay();
    if (!this.live) return fail('offline');
    if (this.lost(path)) return ok(undefined);
    const now = this.now();
    const value = resolveTs(clone(v), now);
    if (!this.allowed(path, value, now)) return fail('denied');
    this.commit(path, value);
    return ok(undefined);
  }

  async update(path: string, v: Record<string, unknown>): Promise<Result<void>> {
    this.count('update');
    await this.delay();
    if (!this.live) return fail('offline');
    const now = this.now();
    if (Object.keys(v).some((k) => k.includes('/'))) {
      // multi-path update: every key is a write of its own, all or nothing (rules see the whole result)
      const base = splitPath(path);
      const writes: Array<[string, Json]> = Object.entries(v).map(([k, x]) => ['/' + [...base, ...splitPath(k)].join('/'), resolveTs(clone(x), now) ?? null]);
      if (!this.allowedAll(writes, now)) return fail('denied');
      for (const [p, x] of writes) writeAt(this.db.root, splitPath(p), clone(x));
      this.db.changed();
      return ok(undefined);
    }
    const parts = splitPath(path);
    const cur = readAt(this.db.root, parts);
    const merged: Tree = typeof cur === 'object' && cur !== null ? clone(cur as Tree) : {};
    for (const [k, x] of Object.entries(v)) {
      const r = resolveTs(clone(x), now);
      if (r === null || r === undefined) delete merged[k];
      else merged[k] = r;
    }
    const value = Object.keys(merged).length ? merged : null;
    if (!this.allowed(path, value, now)) return fail('denied');
    this.commit(path, value);
    return ok(undefined);
  }

  async remove(path: string): Promise<Result<void>> {
    this.count('remove');
    await this.delay();
    if (!this.live) return fail('offline');
    if (!this.allowed(path, null, this.now())) return fail('denied');
    this.commit(path, null);
    return ok(undefined);
  }

  async transaction<T>(path: string, fn: (cur: T | null) => T | undefined): Promise<Result<{ committed: boolean; value: T | null }>> {
    this.count('transaction');
    await this.delay();
    if (!this.live) return fail('offline');
    const cur = clone(readAt(this.db.root, splitPath(path))) as T | null;
    const next = fn(cur);
    if (next === undefined) return ok({ committed: false, value: cur });
    const now = this.now();
    const value = resolveTs(clone(next), now);
    if (!this.allowed(path, value, now)) return fail('denied');
    this.commit(path, value);
    return ok({ committed: true, value: clone(value) as T | null });
  }

  async queryOrdered<T>(path: string, child: string, opt: QueryOpts): Promise<Result<Array<[string, T]>>> {
    this.count('queryOrdered');
    await this.delay();
    if (!this.live) return fail('offline');
    if (!this.readable(path)) return fail('denied');
    const node = readAt(this.db.root, splitPath(path));
    if (typeof node !== 'object' || node === null) return ok([]);
    const key = (v: Json): number => {
      const x = typeof v === 'object' && v !== null ? (v as Tree)[child] : undefined;
      return typeof x === 'number' ? x : Number.NEGATIVE_INFINITY; // RTDB: missing child sorts first
    };
    let rows = Object.entries(node as Tree).sort((a, b) => key(a[1]) - key(b[1]) || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    if (opt.startAt !== undefined) rows = rows.filter(([, v]) => key(v) >= opt.startAt!);
    if (opt.endBefore !== undefined) rows = rows.filter(([, v]) => key(v) < opt.endBefore!);
    if (opt.limitFirst !== undefined) rows = rows.slice(0, opt.limitFirst);
    if (opt.limitLast !== undefined) rows = rows.slice(Math.max(0, rows.length - opt.limitLast));
    return ok(rows.map(([k, v]) => [k, clone(v) as T]));
  }

  subscribe<T>(path: string, cb: (v: T | null) => void): () => void {
    if (!this.readable(path)) return () => {}; // like a cancelled listener: nothing arrives
    const v = readAt(this.db.root, splitPath(path));
    const s = { path, cb: cb as (v: Json) => void, last: JSON.stringify(v ?? null) };
    this.subs.add(s);
    queueMicrotask(() => {
      if (!this.subs.has(s)) return;
      const cur = readAt(this.db.root, splitPath(path)); // the value now (a write may have come in between)
      s.last = JSON.stringify(cur ?? null);
      cb(clone(cur) as T | null);
    });
    return () => this.subs.delete(s);
  }

  async onDisconnect(path: string, op: 'remove' | { set: unknown }): Promise<Result<void>> {
    this.count('onDisconnect');
    if (!this.live) return fail('offline');
    this.disconnectOps.set(path, op);
    return ok(undefined);
  }

  async cancelDisconnect(path: string): Promise<Result<void>> {
    this.count('cancelDisconnect');
    this.disconnectOps.delete(path);
    return ok(undefined);
  }

  /** Armed onDisconnect ops (tests). */
  get armedDisconnects(): ReadonlyMap<string, 'remove' | { set: unknown }> {
    return this.disconnectOps;
  }

  private runDisconnectOps(): void {
    for (const [path, op] of this.disconnectOps) {
      writeAt(this.db.root, splitPath(path), op === 'remove' ? null : resolveTs(clone(op.set), this.now()));
    }
    this.disconnectOps.clear();
    this.db.changed();
  }

  goOffline(): void {
    this.count('goOffline');
    if (this.manualOffline) return;
    const wasLive = this.live;
    this.manualOffline = true;
    if (wasLive) this.runDisconnectOps();
    this.emitStatus();
  }

  goOnline(): void {
    this.count('goOnline');
    if (!this.manualOffline) return;
    this.manualOffline = false;
    this.emitStatus();
  }
}

const isObj = (v: Json): v is Tree => typeof v === 'object' && v !== null && !Array.isArray(v);
const nameOk = (v: Json): boolean => typeof v === 'string' && v.length >= 1 && v.length <= 24;

/** /v1/ghosts/$board/$mode (SPEC 15.11, v1.4): the own ranked time only, faster than the stored one (or own). */
function ghostRule(p: string[], newValue: Json, oldValue: Json, uid: string, now: number, root: Tree): boolean {
  if (p.length !== 4) return false;
  const [, , board, mode] = p;
  if (mode !== 'timeattack' && mode !== 'survival') return false;
  if (!isObj(newValue)) return false;
  const e = newValue;
  if (e.uid !== uid) return false;
  const v1 = root.v1 as Tree | undefined;
  const b = ((v1?.config as Tree | undefined)?.boards as Tree | undefined)?.[board] as Tree | undefined;
  if (!b || b.enabled !== true) return false;
  const own = (((v1?.lb as Tree | undefined)?.[board] as Tree | undefined)?.[mode] as Tree | undefined)?.[uid] as Tree | undefined;
  if (!own || own.timeMs !== e.timeMs) return false;
  const old = isObj(oldValue) ? oldValue : null;
  if (old && !((e.timeMs as number) < (old.timeMs as number) || old.uid === uid)) return false;
  if (!Object.keys(e).every((k) => ['uid', 'name', 'timeMs', 'at', 'data'].includes(k))) return false;
  if (!nameOk(e.name) || typeof e.timeMs !== 'number' || e.at !== now) return false;
  return typeof e.data === 'string' && e.data.length >= 16 && e.data.length <= 32000;
}

const SKIN_RE = /^[a-z0-9]{1,16}$/;
const RUN_KEYS = ['timeMs', 'at', 'fmt', 'data', 'skin', 'tape'];

const lbNode = (root: Tree, board: string, mode: string, uid: string): Tree | null => {
  const v = readAt(root, ['v1', 'lb', board, mode, uid]);
  return isObj(v) ? v : null;
};

/**
 * /v1/runs/$board/$mode/$uid (v1.9, docs/SPEC_RANKING_REPLAYS.md 2.3): own uid only; delete always; a write
 * must carry the own lb timeMs (after the whole write) and be faster than the stored one or RESEND_MIN
 * after it. A write below the node is checked as the node after the write.
 */
function runRule(p: string[], uid: string, now: number, root: Tree, newRoot: Tree): boolean {
  if (p.length < 5) return false;
  const [, , board, mode, id] = p;
  if (id !== uid || (mode !== 'timeattack' && mode !== 'survival')) return false;
  if (!boardEnabled(root, board)) return false;
  const nv = readAt(newRoot, p.slice(0, 5));
  if (nv === null) return true;
  if (!isObj(nv)) return false;
  const lb = lbNode(newRoot, board, mode, uid);
  if (!lb || lb.timeMs !== nv.timeMs) return false;
  const old = readAt(root, p.slice(0, 5));
  if (isObj(old) && !((nv.timeMs as number) < (old.timeMs as number) || now - (old.at as number) >= 60_000)) return false;
  if (!Object.keys(nv).every((k) => RUN_KEYS.includes(k))) return false;
  if (!['timeMs', 'at', 'fmt', 'data'].every((k) => k in nv)) return false;
  const t = nv.timeMs;
  if (typeof t !== 'number' || t % 1 !== 0 || nv.at !== now || nv.fmt !== 'HDAZ1') return false;
  if (typeof nv.data !== 'string' || nv.data.length < 16 || nv.data.length > 32000) return false;
  if (nv.skin !== undefined && !(typeof nv.skin === 'string' && SKIN_RE.test(nv.skin))) return false;
  if (nv.tape !== undefined && !(typeof nv.tape === 'string' && nv.tape.length >= 16 && nv.tape.length <= 16000)) return false;
  return true;
}

function boardEnabled(root: Tree, board: string): boolean {
  const b = readAt(root, ['v1', 'config', 'boards', board]);
  return isObj(b) && b.enabled === true;
}

/**
 * Reads of database.rules.json (v1.9): /v1/runs only one entry at a time (`.read` on $uid only, never a
 * whole board or mode). Other paths are not checked here (allowed).
 */
export const LB_READ_RULES = (path: string): boolean => {
  const p = splitPath(path);
  if (p[0] === 'v1' && p[1] === 'runs') return p.length >= 5;
  return p.length > 0 && !(p.length === 1 && p[0] === 'v1');
};

/**
 * database.rules.json (SPEC 15.8) for /v1/config, /v1/players, /v1/lb, /v1/ghosts (v1.4) and /v1/runs
 * (v1.9), as a MemoryRule. Other paths (rooms, 16 章) are allowed.
 */
export const LB_RULES: MemoryRule = ({ path, newValue: nv, oldValue: ov, uid, now, root, newRoot }) => {
  const p = splitPath(path);
  if (p[0] !== 'v1') return false;
  if (p[1] === 'config') return false;
  if (p[1] === 'ghosts') return ghostRule(p, nv, ov, uid, now, root);
  if (p[1] === 'runs') return runRule(p, uid, now, root, newRoot);
  // a write below an lb entry (multi-path update of rp / sk): checked as the whole entry after the write
  const deep = p[1] === 'lb' && p.length > 5;
  const newValue = deep ? readAt(newRoot, p.slice(0, 5)) : nv;
  const oldValue = deep ? readAt(root, p.slice(0, 5)) : ov;
  if (p[1] === 'players') {
    if (p.length !== 3 || p[2] !== uid) return false;
    if (newValue === null) return true;
    if (!isObj(newValue)) return false;
    return Object.keys(newValue).every((k) => k === 'name' || k === 'updatedAt') && nameOk(newValue.name) && newValue.updatedAt === now;
  }
  if (p[1] === 'lb') {
    if (p.length < 5) return false;
    const [, , board, mode, id] = p;
    if (id !== uid || !isObj(newValue)) return false;
    const cfg = (root.v1 as Tree | undefined)?.config as Tree | undefined;
    const b = (cfg?.boards as Tree | undefined)?.[board] as Tree | undefined;
    if (!b || b.enabled !== true) return false;
    if (mode !== 'timeattack' && mode !== 'survival') return false;
    const e = newValue;
    const allowed = ['name', 'timeMs', 'splitsMs', 'at', 'appVersion', 'input', 'mp', 'rp', 'sk'];
    if (!Object.keys(e).every((k) => allowed.includes(k))) return false;
    if (!('name' in e && 'timeMs' in e && 'at' in e && 'appVersion' in e)) return false;
    if (!nameOk(e.name)) return false;
    const t = e.timeMs;
    if (typeof t !== 'number' || t % 1 !== 0 || t < (b.minMs as number) || t > (b.maxMs as number)) return false;
    if (e.splitsMs !== undefined) {
      if (!isObj(e.splitsMs) && !Array.isArray(e.splitsMs)) return false;
      for (const v of Object.values(e.splitsMs as Tree)) if (typeof v !== 'number' || v <= 0 || v > t) return false;
    }
    const old = isObj(oldValue) ? oldValue : null;
    if (!(e.at === now || (old !== null && e.at === old.at))) return false;
    if (typeof e.appVersion !== 'string' || e.appVersion.length > 24) return false;
    if (e.input !== undefined && e.input !== 'kb' && e.input !== 'touch' && e.input !== 'pad') return false;
    if (e.mp !== undefined && typeof e.mp !== 'boolean') return false;
    if (e.rp !== undefined && e.rp !== t) return false;
    if (e.sk !== undefined && !(typeof e.sk === 'string' && SKIN_RE.test(e.sk))) return false;
    if (!old) return true;
    const ot = old.timeMs as number;
    if (t < ot && now - (old.at as number) >= 15_000) return true;
    return t === ot && e.at === old.at;
  }
  return true;
};
