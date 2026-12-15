// One round of a room race on this client (SPEC 16.4–16.10), the Game's MpRace:
//   - the shared clock (server time − startAt) for READY / PLAYING (16.5)
//   - state frames after each fixed step (FrameSender, 15 Hz, 16.6)
//   - the receive buffers of the other racers (RemoteInterpolator, 16.7) and the live order (16.8)
//   - the own result once (16.9), the end of the race (all connected racers done or the time limit +
//     grace) and, after the own FINISH / WRECKED effects, onOver
//   - a hidden tab: back within MP_HIDDEN_RETIRE resumes (the clock catches up), longer retires (16.5)
//   - the HUD data (16.8: own rank, the list, the progress markers, toasts for the others' ends) and the
//     summary of the race for MP_RESULT (16.9); the own connection gone MP_LOCAL_OFFLINE_RETIRE after the
//     own end → a provisional end with the local result only (16.10)
// No Three.js / DOM: drawing goes through RemoteViews / MpHudSink (the online glue provides them).
import { MP } from '../../config/mp';
import type { MpLocalOutcome, MpRace } from '../../core/Game';
import type { RaceSim } from '../../gameplay/RaceSim';
import { FrameSender, simOutcome } from './FrameSender';
import { HiddenRetire, raceTime } from './RaceClock';
import { createRemotePose, RemoteInterpolator, type RemotePose } from './RemoteInterpolator';
import type { Room } from './Room';
import { createFrameState, decodeFrame, type MpOutcome } from './StateCodec';
import { finalResults, raceOver, standings, type RoomResult, type Standing, type StandingInput, type StandingStatus } from './Standings';

/** One remote car as the views draw it. */
export interface RemoteDraw {
  uid: string;
  slot: number;
  name: string;
  rank: number;
  /** v1.5: the racer's skinId as synced (unvalidated; the view falls back to the default). */
  skinId?: string;
  /** Still in the room and connected (false → hide at once, SPEC 16.10). */
  connected: boolean;
  pose: RemotePose;
}

export interface RemoteViews {
  update(remotes: readonly RemoteDraw[], realDt: number): void;
  dispose(): void;
}

/** One racer as the HUD lists it (SPEC 16.8). */
export interface MpHudRow {
  uid: string;
  slot: number;
  name: string;
  me: boolean;
  rank: number;
  status: StandingStatus;
  timeMs: number | null;
  sU: number;
  /** 0–1 along the course (progress bar marker). */
  frac: number;
}

/** A remote racer's end, for a toast (`KAZE FINISHED 0:48.20` / `drift_king CRASHED`). */
export interface MpToast {
  name: string;
  slot: number;
  outcome: StandingStatus;
  timeMs: number | null;
}

export interface MpHudSink {
  /** Every frame: the order (own row included, `me`). */
  update(rows: readonly MpHudRow[], realDt: number): void;
  toast(t: MpToast): void;
  dispose(): void;
}

/** One line of the room result (SPEC 16.9). */
export interface MpResultRow {
  uid: string;
  slot: number;
  name: string;
  me: boolean;
  rank: number;
  outcome: Exclude<StandingStatus, 'running'>;
  timeMs: number | null;
  /** Distance from the start (m) at the end. */
  dist: number;
}

export interface MpRaceSummary {
  round: number;
  rows: MpResultRow[];
  /** The own connection was lost: only the local result (SPEC 16.10). */
  provisional: boolean;
}

export interface MpSessionDeps {
  room: Room;
  /** The local sim (the Game's current one). */
  sim(): RaceSim;
  /** Brake lamp input of the local car. */
  brake(): boolean;
  /** The own run was retired (Game.mpRetired). */
  retired(): boolean;
  /** Retire the own run now (Game.mpRetire). */
  retire(): void;
  /** The course time limit (s). */
  timeLimit: number;
  /** s of the start line (progress / distances). */
  startS: number;
  views: RemoteViews | null;
  hud?: MpHudSink | null;
  /** The race is over and the own end has been shown: move on (results); provisional = own connection lost. */
  onOver(session: MpSession, provisional: boolean): void;
  /** Esc while spectating. */
  onLeave(): void;
  log?: (msg: string) => void;
}

interface Remote {
  uid: string;
  slot: number;
  name: string;
  interp: RemoteInterpolator;
  pose: RemotePose;
}

export class MpSession implements MpRace {
  readonly round: number;
  readonly startAt: number;
  readonly sender = new FrameSender();
  /** uids racing this round (connected at the countdown). */
  readonly racers: readonly string[];
  readonly remotes = new Map<string, Remote>();
  /** Live order (SPEC 16.8), refreshed every frame. */
  order: Standing[] = [];
  localOutcome: MpOutcome = 'running';
  /** Received frames (debug rate). */
  received = 0;
  private endedAtMs: number | null = null;
  private over = false;
  private overNotified = false;
  private markedRacing = false;
  private readonly hidden = new HiddenRetire();
  private hideTimer: ReturnType<typeof setTimeout> | null = null;
  private unsub: (() => void) | null = null;
  private readonly tmpFrame = createFrameState();
  private readonly draws: RemoteDraw[] = [];
  private readonly rows: MpHudRow[] = [];
  /** Remote ends already toasted / seen disconnected. */
  private readonly toasted = new Set<string>();
  private disposed = false;

  constructor(private readonly deps: MpSessionDeps) {
    const room = deps.room;
    this.round = room.meta.round;
    this.startAt = room.meta.startAt ?? room.b.serverNow() + MP.MP_START_DELAY;
    this.racers = room.connectedUids();
    for (const p of room.playerList()) {
      if (p.uid === room.uid || !this.racers.includes(p.uid)) continue;
      this.remotes.set(p.uid, { uid: p.uid, slot: p.slot, name: p.name, interp: new RemoteInterpolator(), pose: createRemotePose() });
    }
    room.clearState(); // a frame of the previous round must not show up
    this.unsub = room.subscribeStates((m) => this.onFrames(m));
  }

  private get room(): Room {
    return this.deps.room;
  }

  raceTime(): number {
    return raceTime(this.room.b.serverNow(), this.startAt);
  }

  private onFrames(m: Record<string, unknown>): void {
    if (this.disposed) return;
    const now = this.raceTime();
    for (const [uid, raw] of Object.entries(m)) {
      const r = this.remotes.get(uid);
      if (!r) continue;
      const f = decodeFrame(raw, this.tmpFrame);
      // a frame from the future is a leftover of an earlier round
      if (!f || f.t > now + 1) continue;
      if (r.interp.push(f, now)) this.received++;
    }
  }

  afterStep(): void {
    if (this.disposed) return;
    const sim = this.deps.sim();
    const f = this.sender.step(sim, this.deps.brake(), simOutcome(sim, this.deps.retired()), this.raceTime());
    if (f) this.room.sendState(f);
  }

  localEnd(outcome: MpLocalOutcome): void {
    if (this.localOutcome !== 'running') return;
    this.localOutcome = outcome;
    this.endedAtMs = performance.now();
    const sim = this.deps.sim();
    const timeMs = outcome === 'goal' ? Math.round(sim.timing.finishTime * 1000) : null;
    void this.room.submitResult(this.round, { outcome, timeMs, sU: sim.tracker.sU }).then((r) => {
      if (!r.ok) this.deps.log?.(`result not sent: ${r.reason}`);
    });
  }

  visibility(hidden: boolean): void {
    const now = Date.now();
    if (hidden) {
      this.hidden.hide(now);
      if (this.localOutcome !== 'running') return;
      if (this.hideTimer !== null) clearTimeout(this.hideTimer);
      // background timers are throttled, not stopped: decide when it fires (or on return)
      this.hideTimer = setTimeout(() => {
        this.hideTimer = null;
        if (this.hidden.check(Date.now())) this.deps.retire();
      }, MP.MP_HIDDEN_RETIRE * 1000 + 50);
      return;
    }
    if (this.hideTimer !== null) clearTimeout(this.hideTimer);
    this.hideTimer = null;
    if (this.hidden.show(now) === 'retired') this.deps.retire();
  }

  leave(): void {
    this.deps.onLeave();
  }

  /** Live order: own sim, then each remote from its result / interpolated pose (SPEC 16.8). */
  private computeOrder(): void {
    const room = this.room;
    const res = room.results[String(this.round)] ?? {};
    const sim = this.deps.sim();
    const list: StandingInput[] = [];
    const me = room.uid;
    const own = res[me];
    list.push({
      uid: me,
      slot: room.mySlot,
      status: this.localOutcome,
      timeMs: own?.timeMs ?? (this.localOutcome === 'goal' ? Math.round(sim.timing.finishTime * 1000) : null),
      sU: own?.sU ?? sim.tracker.sU,
    });
    for (const r of this.remotes.values()) {
      const done = res[r.uid];
      const p = room.players[r.uid];
      const connected = p !== undefined && p.connected !== false;
      if (done) list.push({ uid: r.uid, slot: r.slot, status: done.outcome, timeMs: done.timeMs, sU: done.sU });
      else if (!connected) list.push({ uid: r.uid, slot: r.slot, status: 'disconnected', timeMs: null, sU: r.pose.sU });
      else list.push({ uid: r.uid, slot: r.slot, status: r.pose.outcome, timeMs: null, sU: r.pose.sU });
    }
    this.order = standings(list);
  }

  rankOf(uid: string): number {
    return this.order.find((s) => s.uid === uid)?.rank ?? 0;
  }

  /**
   * v1.7 rear radar (docs/SPEC_WEATHER_AND_REAR_VIEW.md 2.2): the remotes still racing, connected and shown
   * (read only; nothing is sent).
   */
  forEachRacing(fn: (slot: number, sU: number, d: number) => void): void {
    for (const r of this.remotes.values()) {
      const p = this.room.players[r.uid];
      if (!p || p.connected === false || !r.pose.visible || r.pose.outcome !== 'running') continue;
      fn(r.slot, r.pose.sU, r.pose.d);
    }
  }

  frame(realDt: number): void {
    if (this.disposed) return;
    const room = this.room;
    const now = this.raceTime();
    if (!this.markedRacing && now >= 0 && room.isHost) {
      this.markedRacing = true;
      void room.markRacing();
    }
    const tr = now - MP.MP_INTERP_DELAY;
    for (const r of this.remotes.values()) r.interp.sample(tr, now, r.pose);
    this.computeOrder();
    const views = this.deps.views;
    if (views) {
      this.draws.length = 0;
      for (const r of this.remotes.values()) {
        const p = room.players[r.uid];
        this.draws.push({ uid: r.uid, slot: r.slot, name: r.name, rank: this.rankOf(r.uid), skinId: p?.skinId, connected: p !== undefined && p.connected !== false, pose: r.pose });
      }
      views.update(this.draws, realDt);
    }
    this.updateHud(realDt);
    if (!this.over) {
      this.over = raceOver({
        racers: this.racers.map((uid) => ({ uid, connected: room.players[uid] !== undefined && room.players[uid].connected !== false })),
        results: room.results[String(this.round)] ?? {},
        startAt: this.startAt,
        timeLimit: this.deps.timeLimit,
        grace: MP.MP_RESULT_GRACE,
        now: room.b.serverNow(),
      });
    }
    // the own FINISH / WRECKED effects first (SPEC 16.9)
    const shown = this.endedAtMs !== null && performance.now() - this.endedAtMs >= MP.MP_END_SHOW_DELAY * 1000;
    if (!this.overNotified && shown && (this.over || this.provisional)) {
      this.overNotified = true;
      this.deps.onOver(this, !this.over || this.provisional);
    }
  }

  /** The own connection has been gone MP_LOCAL_OFFLINE_RETIRE (SPEC 16.10). */
  get provisional(): boolean {
    const since = this.room.offlineSince;
    return since !== null && Date.now() - since >= MP.MP_LOCAL_OFFLINE_RETIRE * 1000;
  }

  private progress(sU: number): number {
    const span = this.deps.sim().goal - this.deps.startS;
    return span > 0 ? Math.min(1, Math.max(0, (sU - this.deps.startS) / span)) : 0;
  }

  private nameOf(uid: string): string {
    return this.remotes.get(uid)?.name ?? this.room.players[uid]?.name ?? '???';
  }

  /** HUD rows (SPEC 16.8) and the toasts of the others' ends / drops. */
  private updateHud(realDt: number): void {
    const hud = this.deps.hud;
    if (!hud) return;
    const room = this.room;
    this.rows.length = 0;
    for (const o of this.order) {
      this.rows.push({ uid: o.uid, slot: o.slot, name: this.nameOf(o.uid), me: o.uid === room.uid, rank: o.rank, status: o.status, timeMs: o.timeMs, sU: o.sU, frac: this.progress(o.sU) });
      if (o.uid === room.uid || this.toasted.has(o.uid)) continue;
      if (o.status !== 'running') {
        this.toasted.add(o.uid);
        hud.toast({ name: this.nameOf(o.uid), slot: o.slot, outcome: o.status, timeMs: o.timeMs });
      }
    }
    hud.update(this.rows, realDt);
  }

  /** The race as MP_RESULT shows it (SPEC 16.9): the final results of every racer, ranked. */
  summary(provisional = false): MpRaceSummary {
    const room = this.room;
    const sim = this.deps.sim();
    const own: RoomResult =
      room.results[String(this.round)]?.[room.uid] ??
      ({ outcome: this.localOutcome === 'running' ? 'dnf' : this.localOutcome, timeMs: this.localOutcome === 'goal' ? Math.round(sim.timing.finishTime * 1000) : null, sU: sim.tracker.sU } as RoomResult);
    let res: Record<string, RoomResult>;
    if (provisional) res = { [room.uid]: own };
    else {
      res = finalResults({
        racers: this.racers.map((uid) => ({ uid, connected: room.players[uid] !== undefined && room.players[uid].connected !== false })),
        results: room.results[String(this.round)] ?? {},
        startAt: this.startAt,
        timeLimit: this.deps.timeLimit,
        grace: MP.MP_RESULT_GRACE,
        now: room.b.serverNow(),
      });
      res[room.uid] = own;
    }
    const slotOf = (uid: string) => (uid === room.uid ? room.mySlot : (this.remotes.get(uid)?.slot ?? room.players[uid]?.slot ?? 9));
    const list: StandingInput[] = Object.entries(res).map(([uid, r]) => ({ uid, slot: slotOf(uid), status: r.outcome, timeMs: r.timeMs, sU: r.sU }));
    const rows = standings(list).map((st) => ({
      uid: st.uid,
      slot: st.slot,
      name: this.nameOf(st.uid),
      me: st.uid === room.uid,
      rank: st.rank,
      outcome: st.status as MpResultRow['outcome'],
      timeMs: st.timeMs,
      dist: Math.max(0, st.sU - this.deps.startS),
    }));
    return { round: this.round, rows, provisional };
  }

  /** Race over for everyone (the end condition, not yet the own effects). */
  get isOver(): boolean {
    return this.over;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unsub?.();
    this.unsub = null;
    if (this.hideTimer !== null) clearTimeout(this.hideTimer);
    this.deps.views?.dispose();
    this.deps.hud?.dispose();
  }
}
