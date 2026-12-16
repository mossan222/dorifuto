// Replay (docs/SPEC_REPLAY_AND_PHOTO.md 2): REPLAY is suspended over RESULT / WRECKED / COURSE_SELECT
// (StateMachine.suspend: the state underneath keeps everything, nothing is entered again on the way back,
// so nothing is saved or sent twice). The game draws `session.viewSim` instead of its own sim for the time
// being: the live re-simulation (a RaceSim of its own) or the pose sim the position playback writes into.
// This class owns the session, the replay cameras and the bar; Game calls in from its frame loop.
import { REPLAY, REPLAY_CAM_LABEL, REPLAY_CAMS, type ReplayCamKind, type ReplayHudMode } from '../config/replay';
import { ReplayCamera } from '../camera/ReplayCamera';
import type { Shot } from '../camera/replayShots';
import { COURSES } from '../courses';
import { applyKinematics, createKinSample } from '../gameplay/GhostKinematics';
import { isOnlineOrigin, ReplaySession, type ReplaySource } from '../gameplay/ReplaySession';
import type { DriveInput } from '../physics/CarPhysics';
import type { RenderPose } from '../render/CarView';
import { ReplayBar } from '../ui/ReplayBar';
import { replayNote, type WatermarkSubject } from '../ui/watermark';
import { ReturnHook } from './ReplayReturn';
import type { Game, StateName } from './Game';
import type { RaceSim } from '../gameplay/RaceSim';

const HUD_LABEL: Record<ReplayHudMode, string> = { replay: 'UI', game: 'HUD', none: 'OFF' };
const HUD_NEXT: Record<ReplayHudMode, ReplayHudMode> = { replay: 'game', game: 'none', none: 'replay' };

/** States a replay can be opened over. */
const FROM: readonly StateName[] = ['result', 'wrecked', 'courseSelect'];

export class ReplayController {
  readonly bar: ReplayBar;
  readonly cam = new ReplayCamera();
  session: ReplaySession | null = null;
  private camKind: ReplayCamKind = 'auto';
  private hudMode: ReplayHudMode = 'replay';
  private savedSim: RaceSim | null = null;
  private savedHud = true;
  private under: StateName | null = null;
  private readonly kin = createKinSample();
  private kinOk = false;
  private readonly poseDrive: DriveInput = { throttle: 0, brake: 0, steer: 0, drift: false };
  private fellBackShown = false;
  /** v1.9: reopen the ranking after close() (a replay opened from a ranking row). */
  private readonly back = new ReturnHook();

  constructor(
    private readonly g: Game,
    ui: HTMLElement,
  ) {
    this.bar = new ReplayBar(ui, {
      exit: () => this.close(),
      togglePause: () => this.session?.togglePause(),
      drag: (f) => this.session?.drag(f * this.session.duration),
      release: () => this.session?.endDrag(),
      seekBy: (dt) => this.session?.seekBy(dt),
      speed: () => this.cycleSpeed(),
      camera: () => this.cycleCam(1),
      hud: () => this.setHud(HUD_NEXT[this.hudMode]),
      photo: () => this.g.openPhoto(),
    });
    // AUTO camera hints from the replayed run
    const ev = g.events;
    const hint = (kind: 'drift' | 'jump' | 'contact') => {
      if (!this.session || this.g.fsm.current !== 'replay') return;
      const p = this.g.pose;
      const tr = this.g.sim.tracker;
      this.cam.hint(kind, { x: p.x, y: p.y, z: p.z, s: tr.s, d: tr.d, heading: p.heading }, this.g.renderer.fogFar);
    };
    ev.on('driftStart', () => hint('drift'));
    ev.on('takeoff', () => hint('jump'));
    ev.on('crash', () => hint('contact'));
  }

  get active(): boolean {
    return this.session !== null;
  }

  /** Playback rate for the frame's sim time (0 while paused / previewing / catching up). */
  get rate(): number {
    const s = this.session;
    if (!s || s.preview !== null) return 0;
    return s.rate;
  }

  /** The replay can be opened now (solo, over RESULT / WRECKED / COURSE_SELECT). */
  canOpen(): boolean {
    const g = this.g;
    const st = g.fsm.current;
    return !this.session && !g.mpRace && st !== null && FROM.includes(st) && g.fsm.underneath === null;
  }

  /** Watermark subject of the run on screen (photo mode over a replay). */
  get subject(): WatermarkSubject {
    const s = this.session;
    if (!s) return { origin: 'pause', timeMs: null };
    const src = s.src;
    return { origin: src.origin, timeMs: src.timeMs, outcome: src.outcome, name: src.name, rank: src.rank };
  }

  /**
   * Open a replay. Another course than the one on screen: its course select comes up first (the replay
   * ends there, SPEC 2.1). False when it cannot play. `onClosed` (v1.9): runs after close() brought the
   * state underneath back (not when a state change ends the replay).
   */
  open(src: ReplaySource, opts: { onClosed?: () => void } = {}): boolean {
    const g = this.g;
    if (!this.canOpen() || (!src.tape && !src.record)) return false;
    if (src.course.id !== g.course.id) {
      const i = COURSES.findIndex((c) => c.id === src.course.id);
      if (i < 0) return false;
      g.loadCourse(i, 'courseSelect');
    }
    const session = new ReplaySession(src);
    this.session = session;
    this.under = g.fsm.current;
    this.savedSim = g.sim;
    this.savedHud = g.hud.visible;
    this.fellBackShown = false;
    this.back.arm(opts.onClosed ?? null);
    g.fsm.suspend('replay');
    return true;
  }

  /** REPLAY entered (ReplayState.enter). */
  enter(): void {
    const g = this.g;
    const s = this.session;
    if (!s) return;
    const src = s.src;
    if (this.under === 'result') g.resultScreen.setSuspended(true);
    if (this.under === 'courseSelect') g.courseSelect.hide();
    g.input.releaseTouch();
    g.hud.setMode(src.mode);
    g.hud.setReplaying(true);
    this.cam.setCourse(src.course, s.sim.track, g.courseView?.groundAt ?? null);
    this.cam.setKind(this.camKind);
    g.director.forced = this.cam.meshView;
    if (isOnlineOrigin(src.origin)) g.replaySkin(src.skin ?? 'default'); // another player's car
    this.setHud(this.hudMode);
    g.replaySwap(s.viewSim);
    this.syncPose(true);
    g.replayJump();
    const span = g.sim.goal - src.course.startS;
    const cps = src.course.checkpoints.map((c) => (c - src.course.startS) / span);
    const end = s.tapeSteps > 0 && s.totalSteps > 0 ? s.tapeSteps / s.totalSteps : null;
    this.bar.show(src.course.name, this.note(), cps, end);
    this.bar.update(this.view(), 0);
  }

  /** What is shown: 今の走り / PB 1:02.34 / 👑 1ST 名前 1:01.23 / 🏁 3位 名前 1:02.34 (+ the position-record note). */
  private note(): string {
    const s = this.session!;
    const src = s.src;
    return replayNote({ origin: src.origin, timeMs: src.timeMs, outcome: src.outcome, name: src.name, rank: src.rank }, s.mode === 'pose');
  }

  /** Leave the replay (Esc / ✕): back to the state underneath (then the ranking, v1.9). */
  close(): void {
    if (!this.session) return;
    if (this.g.photo.open) this.g.photo.exit();
    const cb = this.back.take();
    this.g.fsm.resume();
    cb?.();
  }

  /** REPLAY left (ReplayState.exit — by close() or any state change). */
  exit(): void {
    const g = this.g;
    const s = this.session;
    if (!s) return;
    this.session = null;
    this.bar.hide();
    if (g.photo.open) g.photo.exit();
    g.director.forced = null;
    g.director.markExternal();
    g.hud.setReplaying(false);
    g.hud.setVisible(this.savedHud);
    g.hud.setMode(g.mode);
    g.resultScreen.setSuspended(false);
    g.audio?.engine.setMuted(false);
    this.back.drop(); // left by a state change: the ranking stays closed
    if (isOnlineOrigin(s.src.origin)) g.replaySkin(null);
    if (this.savedSim) g.replaySwap(this.savedSim);
    this.savedSim = null;
    g.replayJump();
    // back over COURSE_SELECT (a state change instead: its own exit hides the cards again right after)
    if (this.under === 'courseSelect') g.courseSelect.show(g.courseCards(), g.courseSelect.selected, g.mode);
    this.under = null;
  }

  /** One fixed step at the playback rate (ReplayState.fixedUpdate). */
  fixedStep(): void {
    const s = this.session;
    if (!s) return;
    if (s.stepLive()) {
      if (this.g.sim === s.sim) this.g.replayStepped(s.lastDrive);
    }
  }

  /** Keys, the pose clock, catch-up, the view sim (ReplayState.update). */
  update(realDt: number, simDt: number): void {
    const s = this.session;
    if (!s) return;
    const g = this.g;
    const inp = g.input;
    if (!g.photo.open) {
      if (inp.wasPressed('Escape')) {
        this.close();
        return;
      }
      if (inp.anyPressed()) this.bar.poke();
      const shift = inp.isHeld('ShiftLeft') || inp.isHeld('ShiftRight');
      const step = shift ? REPLAY.SEEK_FINE : REPLAY.SEEK_STEP;
      if (inp.wasPressed('Space') || inp.wasPressed('KeyK')) s.togglePause();
      if (inp.wasPressed('ArrowLeft')) s.seekBy(-step);
      if (inp.wasPressed('ArrowRight')) s.seekBy(step);
      if (inp.wasPressed('Comma')) s.frameStep(-1);
      if (inp.wasPressed('Period')) s.frameStep(1);
      if (inp.wasPressed('ArrowUp')) s.changeSpeed(1);
      if (inp.wasPressed('ArrowDown')) s.changeSpeed(-1);
      if (inp.wasPressed('Home')) s.seek(0);
      if (inp.wasPressed('End')) s.seek(s.duration);
      if (inp.wasPressed('KeyC')) this.cycleCam(shift ? -1 : 1);
      for (let i = 0; i < REPLAY_CAMS.length; i++) {
        if (inp.wasPressed(`Digit${i + 1}`)) this.setCam(REPLAY_CAMS[i]);
      }
      if (inp.wasPressed('KeyH')) this.setHud(HUD_NEXT[this.hudMode]);
      if (inp.wasPressed('KeyX')) g.openPhoto();
    }
    s.advancePose(simDt);
    if (s.target !== null) s.catchUp();
    if (s.fellBack && !this.fellBackShown) {
      this.fellBackShown = true;
      this.bar.setNote(this.note());
      this.bar.flashToast('位置記録モードに切替');
    }
    let jump = s.consumeJump();
    if (g.sim !== s.viewSim) {
      g.replaySwap(s.viewSim);
      jump = true;
    }
    this.syncPose(jump);
    if (jump) {
      g.replayJump();
      this.cam.reset();
    }
    g.audio?.engine.setMuted(s.paused || s.preview !== null || g.photo.open);
    this.bar.update(this.view(), realDt);
  }

  /** Pose playback: write the position record's state at the shown time into the pose sim. */
  private syncPose(jump: boolean): void {
    const s = this.session!;
    this.kinOk = false;
    if (!s.showingPose) return;
    const k = s.poseSample(this.kin);
    if (!k) return;
    applyKinematics(s.viewSim, k, s.time, this.poseDrive, s.src.course.timeLimit, jump);
    this.kinOk = true;
    this.g.replayPosed(this.poseDrive);
  }

  /** Pose playback: the recorded draw height (jumps) over the computed one. */
  adjustPose(pose: RenderPose): void {
    if (this.kinOk && this.session?.showingPose) pose.y = this.kin.y;
  }

  /** The replay camera's shot this frame (null: the director's chase / cockpit stays). */
  shot(realDt: number, simDt: number): Shot | null {
    const g = this.g;
    const p = g.pose;
    const tr = g.sim.tracker;
    return this.cam.update({ x: p.x, y: p.y, z: p.z, s: tr.s, d: tr.d, heading: p.heading }, simDt, realDt, g.renderer.fogFar);
  }

  private view() {
    const s = this.session!;
    return {
      time: s.time,
      duration: s.duration,
      paused: s.paused,
      speed: s.speedLabel,
      camera: REPLAY_CAM_LABEL[this.camKind],
      hud: HUD_LABEL[this.hudMode],
      seeking: s.target !== null,
    };
  }

  private cycleSpeed(): void {
    const s = this.session;
    if (!s) return;
    s.setSpeedIndex((s.speedIndex + 1) % REPLAY.SPEEDS.length);
  }

  private cycleCam(dir: 1 | -1): void {
    const n = REPLAY_CAMS.length;
    const i = REPLAY_CAMS.indexOf(this.camKind);
    this.setCam(REPLAY_CAMS[(i + dir + n) % n]);
  }

  private setCam(k: ReplayCamKind): void {
    this.camKind = k;
    this.cam.setKind(k);
    this.g.director.forced = this.cam.meshView;
    this.bar.flashToast(`🎥 ${REPLAY_CAM_LABEL[k]}`);
  }

  /** HUD mode: REPLAY UI only / + the game HUD / nothing (SPEC 2.7.1). */
  private setHud(m: ReplayHudMode): void {
    this.hudMode = m;
    this.g.hud.setVisible(m === 'game');
    this.bar.setClean(m === 'none');
  }
}
