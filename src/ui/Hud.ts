// In-game HUD (SPEC 9.1 / 9.2): course name + progress bar, timer (+ PB), checkpoint split, speed
// with arc gauge, boost bar, 3-segment mini-turbo gauge, countdown, popups (9.3), WRONG WAY, FINISH
// block, debug text. DOM writes are skipped when nothing changed.
import { HUD_FX } from '../config/hud';
import { RACE } from '../config/race';
import { deltaClass, fmtDelta, fmtKmh, fmtTime } from './format';
import { Popups, type PopupKind } from './Popups';

function el(parent: HTMLElement, cls: string, html = ''): HTMLDivElement {
  const d = document.createElement('div');
  d.className = cls;
  d.innerHTML = html;
  parent.appendChild(d);
  return d;
}

const MT_NAMES = ['', 'MINI', 'SUPER', 'ULTRA'];
const SPEED_GAUGE_MAX = 270; // km/h

export class Hud {
  private root: HTMLDivElement;
  private course: HTMLDivElement;
  private progress: HTMLDivElement;
  private progressFill: HTMLDivElement;
  private progressCar: HTMLDivElement;
  private progressGhost: HTMLDivElement;
  private ghost: HTMLDivElement;
  private progressTicks: HTMLDivElement;
  private timer: HTMLDivElement;
  private pb: HTMLDivElement;
  private split: HTMLDivElement;
  private splitLeft = 0;
  readonly popups: Popups;
  private speedBox: HTMLDivElement;
  private speedNum: HTMLDivElement;
  private speedArc: HTMLDivElement;
  private boostBar: HTMLDivElement;
  private boostFill: HTMLDivElement;
  private mt: HTMLDivElement;
  private mtSegs: HTMLDivElement[] = [];
  private mtName: HTMLDivElement;
  private center: HTMLDivElement;
  private wrong: HTMLDivElement;
  private finish: HTMLDivElement;
  private debug: HTMLDivElement;
  private last = new Map<HTMLElement, string>();
  private styles = new WeakMap<HTMLElement, Record<string, string>>();
  private mtLevel = 0;

  constructor(ui: HTMLElement) {
    this.root = el(ui, 'hud');
    const tl = el(this.root, 'hud-tl');
    this.course = el(tl, 'hud-course');
    this.progress = el(tl, 'hud-progress');
    this.progressFill = el(this.progress, 'hud-progress-fill');
    this.progressTicks = el(this.progress, 'hud-progress-ticks');
    this.progressGhost = el(this.progress, 'hud-progress-ghost hidden');
    this.progressCar = el(this.progress, 'hud-progress-car');

    const top = el(this.root, 'hud-top');
    this.timer = el(top, 'hud-timer mono');
    this.pb = el(top, 'hud-pb mono hidden');
    this.split = el(this.root, 'hud-split mono hidden');
    this.ghost = el(this.root, 'hud-ghost mono hidden');
    this.popups = new Popups(this.root);

    this.speedBox = el(this.root, 'hud-speed');
    this.speedArc = el(this.speedBox, 'hud-speed-arc');
    this.speedNum = el(this.speedBox, 'hud-speed-num mono');
    el(this.speedBox, 'hud-speed-unit', 'km/h');
    this.boostBar = el(this.speedBox, 'hud-boost');
    this.boostFill = el(this.boostBar, 'hud-boost-fill');

    this.mt = el(this.root, 'hud-mt hidden');
    el(this.mt, 'hud-mt-label', 'MT');
    const segs = el(this.mt, 'hud-mt-segs');
    for (let i = 1; i <= 3; i++) {
      const seg = el(segs, `hud-mt-seg lv${i}`);
      this.mtSegs.push(el(seg, 'hud-mt-fill'));
    }
    this.mtName = el(this.mt, 'hud-mt-name');

    this.center = el(this.root, 'hud-center hidden');
    this.wrong = el(this.root, 'hud-wrong hidden', 'WRONG WAY');
    this.finish = el(this.root, 'hud-finish hidden');
    this.debug = el(this.root, 'hud-debug mono hidden');
  }

  private set(e: HTMLElement, html: string): void {
    if (this.last.get(e) !== html) {
      e.innerHTML = html;
      this.last.set(e, html);
    }
  }

  private style(e: HTMLElement, prop: 'width' | 'left' | 'background', v: string): void {
    let c = this.styles.get(e);
    if (!c) this.styles.set(e, (c = {}));
    if (c[prop] === v) return; // read-back of e.style is normalised by the browser, so cache instead
    c[prop] = v;
    e.style[prop] = v;
  }

  /** Race HUD on / off (TITLE / COURSE_SELECT hide it; the debug text stays). */
  setVisible(on: boolean): void {
    this.root.classList.toggle('hud-off', !on);
  }

  /** Course name and checkpoint ticks (fractions of the goal distance). */
  setCourse(name: string, cpFractions: readonly number[]): void {
    this.set(this.course, name);
    this.set(
      this.progressTicks,
      cpFractions.map((f) => `<i style="left:${(f * 100).toFixed(2)}%"></i>`).join(''),
    );
  }

  setProgress(frac: number): void {
    const p = `${(Math.min(1, Math.max(0, frac)) * 100).toFixed(1)}%`;
    this.style(this.progressFill, 'width', p);
    this.style(this.progressCar, 'left', p);
  }

  /** Ghost marker on the progress bar (null hides it). */
  setGhostProgress(frac: number | null): void {
    this.progressGhost.classList.toggle('hidden', frac === null);
    if (frac !== null) this.style(this.progressGhost, 'left', `${(Math.min(1, Math.max(0, frac)) * 100).toFixed(1)}%`);
  }

  /** Live difference to the ghost: `GHOST −0.32` coloured like a split (null hides it, SPEC 9.2). */
  setGhostDelta(deltaS: number | null): void {
    this.ghost.classList.toggle('hidden', deltaS === null);
    if (deltaS !== null) this.set(this.ghost, `<span>GHOST</span> <b class="${deltaClass(deltaS)}">${fmtDelta(deltaS)}</b>`);
  }

  setTimer(elapsed: number, warn: boolean): void {
    this.set(this.timer, fmtTime(elapsed));
    this.timer.classList.toggle('warn', warn);
  }

  /** Session / saved best (null hides the line). */
  setPB(bestS: number | null): void {
    this.pb.classList.toggle('hidden', bestS === null);
    if (bestS !== null) this.set(this.pb, `PB ${fmtTime(bestS)}`);
  }

  setSpeed(mps: number, boosting: boolean): void {
    this.set(this.speedNum, fmtKmh(mps));
    const deg = Math.min(1, (Math.abs(mps) * 3.6) / SPEED_GAUGE_MAX) * 270;
    this.style(
      this.speedArc,
      'background',
      `conic-gradient(from 225deg, var(--arc) 0deg ${deg.toFixed(0)}deg, rgba(255,255,255,0.14) ${deg.toFixed(0)}deg 270deg, transparent 270deg)`,
    );
    this.speedBox.classList.toggle('boost', boosting);
    this.speedBox.classList.toggle('fast', Math.abs(mps) >= HUD_FX.SPEED_GLOW_FROM);
  }

  /** Boost fired: the boost gauge and the speedometer flash (SPEC 9.2). */
  flashBoost(): void {
    for (const e of [this.boostBar, this.speedBox]) {
      e.classList.remove('flash');
      void e.offsetWidth; // restart the animation
      e.classList.add('flash');
    }
  }

  /** Boost remaining as a fraction of BOOST_MAX_TIME; fading blinks. */
  setBoost(frac: number, fading: boolean): void {
    this.style(this.boostFill, 'width', `${(Math.min(1, Math.max(0, frac)) * 100).toFixed(1)}%`);
    this.boostBar.classList.toggle('fading', fading);
    this.boostBar.classList.toggle('on', frac > 0);
  }

  /** Mini-turbo gauge: visible while drifting; fills per segment; flashes on a level up. */
  setMiniTurbo(visible: boolean, fills: readonly [number, number, number], level: number): void {
    this.mt.classList.toggle('hidden', !visible);
    if (!visible) {
      this.mtLevel = 0;
      return;
    }
    for (let i = 0; i < 3; i++) this.style(this.mtSegs[i], 'width', `${(fills[i] * 100).toFixed(0)}%`);
    this.set(this.mtName, MT_NAMES[level]);
    this.mtName.className = `hud-mt-name lv${level}`;
    if (level > this.mtLevel) {
      this.mt.classList.remove('flash');
      void this.mt.offsetWidth; // restart the animation
      this.mt.classList.add('flash');
    }
    this.mtLevel = level;
  }

  /**
   * Checkpoint split for RACE.CP_DELTA_SHOW s (SPEC 9.2 / 5.3): `CP2 −0.24` coloured by the delta,
   * or the crossing time (`CP1 0:12.34`) when there is no PB.
   */
  showSplit(label: string, timeS: number, deltaS: number | null): void {
    const body =
      deltaS === null
        ? `<span>${label}</span> ${fmtTime(timeS)}`
        : `<span>${label}</span> <b class="${deltaClass(deltaS)}">${fmtDelta(deltaS)}</b>`;
    this.split.innerHTML = body;
    this.last.set(this.split, body);
    this.split.classList.remove('hidden', 'pop');
    void this.split.offsetWidth; // restart the pop-in animation
    this.split.classList.add('pop');
    this.splitLeft = RACE.CP_DELTA_SHOW;
  }

  popup(text: string, kind: PopupKind): void {
    this.popups.push(text, kind);
  }

  /** Timed HUD parts (split, popups). realDt: wall-clock seconds. */
  tick(realDt: number): void {
    if (this.splitLeft > 0) {
      this.splitLeft -= realDt;
      if (this.splitLeft <= 0) this.split.classList.add('hidden');
    }
    this.popups.update(realDt);
  }

  /** Clear the timed parts (retry). */
  clearTransient(): void {
    this.splitLeft = 0;
    this.split.classList.add('hidden');
    this.popups.clear();
  }

  setWrongWay(on: boolean): void {
    this.wrong.classList.toggle('hidden', !on);
  }

  showCenter(text: string | null): void {
    this.center.classList.toggle('hidden', text === null);
    if (text !== null) this.set(this.center, text);
  }

  /** FINISH! + time + PB difference (null = no previous best). */
  showFinish(timeS: number, deltaS: number | null, newRecord: boolean, dnf: boolean): void {
    const time = dnf ? 'DNF' : fmtTime(timeS);
    const delta = deltaS === null || dnf ? '' : `<div class="hud-finish-delta ${deltaClass(deltaS)}">${fmtDelta(deltaS)}</div>`;
    const rec = newRecord ? '<div class="hud-finish-rec">NEW RECORD!</div>' : '';
    this.set(this.finish, `<div class="hud-finish-title">${dnf ? 'TIME UP' : 'FINISH!'}</div><div class="hud-finish-time mono">${time}</div>${delta}${rec}`);
    this.finish.classList.remove('hidden');
  }

  hideFinish(): void {
    this.finish.classList.add('hidden');
  }

  setDebug(text: string | null): void {
    this.debug.classList.toggle('hidden', text === null);
    if (text !== null) this.set(this.debug, text);
  }
}
