// In-game HUD (SPEC 9.1 / 9.2): course name + progress bar, timer (+ PB), checkpoint split, speed
// with arc gauge, boost bar, 3-segment mini-turbo gauge, countdown, popups (9.3), WRONG WAY, FINISH
// block, debug text; v1.1: HP gauge + red vignette, crash flash, CRASH! / COURSE OUT! banner; v1.3: the gap
// recommended-speed marker on the speedometer and GAP 50m AHEAD (SPEC 9.2). DOM writes
// are skipped when nothing changed.
import { HUD_FX } from '../config/hud';
import { MODE } from '../config/mode';
import { RACE } from '../config/race';
import type { GameMode } from '../gameplay/GameMode';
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
const SPEED_GAUGE_MAX = HUD_FX.SPEED_GAUGE_MAX; // km/h

export class Hud {
  private root: HTMLDivElement;
  private course: HTMLDivElement;
  private modeBadge: HTMLDivElement;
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
  private hp: HTMLDivElement;
  private hpSegs: HTMLDivElement[] = [];
  private hpShown = -1;
  private vignette: HTMLDivElement;
  private flashEl: HTMLDivElement;
  /** v1.6 cockpit view: mini-turbo level-up pulse on the screen edges. */
  private pulseEl: HTMLDivElement;
  private wreck: HTMLDivElement;
  /** v1.1 wall near-pin gauge (SPEC 9.2) and the bosozoku warning (SPEC 11.4). */
  private pin: HTMLDivElement;
  private pinFill: HTMLDivElement;
  private pinLen: HTMLDivElement;
  private boso: HTMLDivElement;
  private bosoLeft = 0;
  /** v1.3 gap (SPEC 9.2): recommended-speed tick on the speedometer, GAP …m AHEAD. */
  private gapTick: HTMLDivElement;
  private gapAhead: HTMLDivElement;
  private gapAheadLeft = 0;
  private gapState = '';
  /** v1.3 room race (SPEC 16.2): small line under the timer (観戦中 …). */
  private note: HTMLDivElement;
  /** v1.3 room race (SPEC 16.8): the order panel (top right, where the ghost difference is in solo) and the
   * other racers' markers on the progress bar. */
  readonly mpLayer: HTMLDivElement;
  /** v1.7 (docs/SPEC_WEATHER_AND_REAR_VIEW.md 2.3): the REAR panel / mirror frame under the progress bar, and
   * the layer of the screen-edge warnings (ui/RearRadarHud.ts fills them). */
  readonly rearSlot: HTMLDivElement;
  readonly rearEdges: HTMLDivElement;
  private readonly progressMarks: HTMLDivElement;
  private marks: HTMLDivElement[] = [];
  private last = new Map<HTMLElement, string>();
  private styles = new WeakMap<HTMLElement, Record<string, string>>();
  private mtLevel = 0;

  /** WRECKED banner's ▶ リプレイ button (Game wires it). */
  onWreckReplay: (() => void) | null = null;

  constructor(ui: HTMLElement) {
    this.root = el(ui, 'hud');
    this.vignette = el(this.root, 'hud-vignette hidden');
    this.flashEl = el(this.root, 'hud-flash hidden');
    this.pulseEl = el(this.root, 'hud-cockpit-pulse');
    const tl = el(this.root, 'hud-tl');
    const head = el(tl, 'hud-course-row');
    this.course = el(head, 'hud-course');
    this.modeBadge = el(head, 'mode-badge');
    this.progress = el(tl, 'hud-progress');
    this.progressFill = el(this.progress, 'hud-progress-fill');
    this.progressTicks = el(this.progress, 'hud-progress-ticks');
    this.progressGhost = el(this.progress, 'hud-progress-ghost hidden');
    this.progressMarks = el(this.progress, 'hud-progress-marks');
    this.progressCar = el(this.progress, 'hud-progress-car');
    this.rearSlot = el(tl, 'hud-rear-slot hidden');
    this.rearEdges = el(this.root, 'hud-rear-edges hidden');

    const top = el(this.root, 'hud-top');
    this.timer = el(top, 'hud-timer mono');
    this.pb = el(top, 'hud-pb mono hidden');
    this.note = el(top, 'hud-note hidden');
    this.split = el(this.root, 'hud-split mono hidden');
    this.ghost = el(this.root, 'hud-ghost mono hidden');
    this.mpLayer = el(this.root, 'hud-mp hidden');
    this.popups = new Popups(this.root);

    this.speedBox = el(this.root, 'hud-speed');
    this.hp = el(this.speedBox, 'hud-hp');
    el(this.hp, 'hud-hp-label', 'HP');
    this.speedArc = el(this.speedBox, 'hud-speed-arc');
    this.gapTick = el(this.speedBox, 'hud-speed-gap hidden');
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
    this.wreck = el(this.root, 'hud-wreck hidden');
    this.pin = el(this.root, 'hud-pin hidden');
    const gauge = el(this.pin, 'hud-pin-gauge');
    this.pinFill = el(gauge, 'hud-pin-fill');
    this.pinLen = el(this.pin, 'hud-pin-len mono');
    this.boso = el(this.root, 'hud-boso hidden', '⚠ BOSOZOKU!');
    this.gapAhead = el(this.root, 'hud-gap hidden');
    this.debug = el(this.root, 'hud-debug mono hidden');
  }

  private set(e: HTMLElement, html: string): void {
    if (this.last.get(e) !== html) {
      e.innerHTML = html;
      this.last.set(e, html);
    }
  }

  private style(e: HTMLElement, prop: 'width' | 'left' | 'background' | 'height', v: string): void {
    let c = this.styles.get(e);
    if (!c) this.styles.set(e, (c = {}));
    if (c[prop] === v) return; // read-back of e.style is normalised by the browser, so cache instead
    c[prop] = v;
    e.style[prop] = v;
  }

  /** Photo mode: everything but the debug text steps aside (docs/SPEC_REPLAY_AND_PHOTO.md 3). */
  setPhoto(on: boolean): void {
    this.root.classList.toggle('hud-photo', on);
  }

  /**
   * Replay (docs/SPEC_REPLAY_AND_PHOTO.md 2): the race HUD reads the replayed run; the countdown / finish /
   * wreck banners and the note stay out and the MT gauge moves up over the replay bar.
   */
  setReplaying(on: boolean): void {
    this.root.classList.toggle('hud-replay', on);
  }

  /** Race HUD shown (not hidden by setVisible). */
  get visible(): boolean {
    return !this.root.classList.contains('hud-off');
  }

  /** Race HUD on / off (TITLE / COURSE_SELECT hide it; the debug text stays). */
  setVisible(on: boolean): void {
    this.root.classList.toggle('hud-off', !on);
  }

  /**
   * Game mode (SPEC 12): the badge next to the course name; TIME ATTACK hides the HP gauge and the red
   * vignette.
   */
  setMode(mode: GameMode): void {
    this.modeBadge.className = `mode-badge mode-${mode}`;
    this.set(this.modeBadge, MODE.LABEL[mode]);
    this.root.classList.toggle('no-hp', mode === 'timeattack');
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

  /** Room race markers on the progress bar (SPEC 16.8: slot colours), null clears them. */
  setProgressMarkers(list: ReadonlyArray<{ frac: number; color: string }> | null): void {
    const n = list?.length ?? 0;
    while (this.marks.length < n) this.marks.push(el(this.progressMarks, 'hud-progress-mark'));
    this.marks.forEach((m, i) => {
      const it = list?.[i];
      m.classList.toggle('hidden', !it);
      if (!it) return;
      this.style(m, 'left', `${(Math.min(1, Math.max(0, it.frac)) * 100).toFixed(1)}%`);
      this.style(m, 'background', it.color);
    });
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

  popup(text: string, kind: PopupKind, sub?: string): void {
    this.popups.push(text, kind, sub);
  }

  /** Timed HUD parts (split, popups). realDt: wall-clock seconds. */
  tick(realDt: number): void {
    if (this.splitLeft > 0) {
      this.splitLeft -= realDt;
      if (this.splitLeft <= 0) this.split.classList.add('hidden');
    }
    this.popups.update(realDt);
    if (this.bosoLeft > 0) {
      this.bosoLeft -= realDt;
      if (this.bosoLeft <= 0) this.boso.classList.add('hidden');
    }
    if (this.gapAheadLeft > 0) {
      this.gapAheadLeft -= realDt;
      if (this.gapAheadLeft <= 0) this.gapAhead.classList.add('hidden');
    }
  }

  /**
   * Wall near-pin gauge on the wall side (SPEC 9.2 v1.1): fill = closeness (1 − gap / gapMax), colour
   * green at gapMax → red at razorGap, and the metres run. off: hidden.
   */
  setWallPin(on: boolean, side: -1 | 1, gap: number, gapMax: number, razorGap: number, lenM: number): void {
    this.pin.classList.toggle('hidden', !on);
    if (!on) return;
    this.pin.classList.toggle('left', side < 0);
    const close = Math.max(0, Math.min(1, 1 - gap / gapMax));
    const t = Math.max(0, Math.min(1, (gap - razorGap) / (gapMax - razorGap)));
    this.style(this.pinFill, 'height', `${(close * 100).toFixed(0)}%`);
    this.style(this.pinFill, 'background', `hsl(${(120 * t).toFixed(0)}, 90%, 55%)`);
    this.set(this.pinLen, `PIN ${Math.round(lenM)}m`);
  }

  /** ⚠ BOSOZOKU! for BOSO_WARN_TIME (SPEC 9.2 v1.1). */
  showBosozoku(): void {
    this.bosoLeft = HUD_FX.BOSO_WARN_TIME;
    this.boso.classList.remove('hidden');
  }

  /**
   * v1.3 gap marker (SPEC 9.2): from GAP_WARN_AT[0] to the lip, a tick on the speedometer arc at the
   * recommended speed and the outer glow — green at ≥ vRec, orange at ≥ vMin, red below. null hides it.
   */
  setGapMarker(m: { vRecKmh: number; state: 'ok' | 'min' | 'low' } | null): void {
    const state = m ? m.state : '';
    this.gapTick.classList.toggle('hidden', m === null);
    if (m) {
      const deg = Math.min(1, m.vRecKmh / SPEED_GAUGE_MAX) * 270 - 135; // 0 = straight up
      const t = `rotate(${deg.toFixed(1)}deg)`;
      if (this.gapTick.style.transform !== t) this.gapTick.style.transform = t;
    }
    if (state === this.gapState) return;
    this.speedBox.classList.remove('gap-ok', 'gap-min', 'gap-low');
    if (state) this.speedBox.classList.add(`gap-${state}`);
    this.gapState = state;
  }

  /** `GAP 50m AHEAD` for GAP_WARN_TIME (SPEC 9.2 v1.3). */
  showGapAhead(gapM: number): void {
    this.set(this.gapAhead, `GAP ${Math.round(gapM)}m AHEAD`);
    this.gapAheadLeft = HUD_FX.GAP_WARN_TIME;
    this.gapAhead.classList.remove('hidden');
  }

  /** Clear the timed parts (retry). */
  clearTransient(): void {
    this.gapAheadLeft = 0;
    this.gapAhead.classList.add('hidden');
    this.setGapMarker(null);
    this.bosoLeft = 0;
    this.boso.classList.add('hidden');
    this.pin.classList.add('hidden');
    this.splitLeft = 0;
    this.split.classList.add('hidden');
    this.popups.clear();
    this.showWrecked(null);
    this.flashEl.classList.add('hidden');
    this.flashEl.classList.remove('on');
    this.hpShown = -1;
    for (const s of this.hpSegs) s.classList.remove('lost-anim');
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

  /**
   * HP gauge (SPEC 9.2): one segment per HP. A lost segment blinks red and fades out; at HP 1 the last one
   * pulses red-orange and the red vignette pulses at the screen corners.
   */
  setHp(hp: number, max: number): void {
    if (hp === this.hpShown) return;
    while (this.hpSegs.length < max) this.hpSegs.push(el(this.hp, 'hud-hp-seg'));
    for (let i = 0; i < this.hpSegs.length; i++) {
      const seg = this.hpSegs[i];
      const lost = i >= hp;
      const justLost = lost && this.hpShown > i;
      seg.classList.toggle('hidden', i >= max);
      seg.classList.toggle('lost', lost && !justLost);
      seg.classList.toggle('lost-anim', justLost);
      seg.classList.toggle('last', !lost && hp === 1);
    }
    this.vignette.classList.toggle('hidden', hp !== 1);
    this.hpShown = hp;
  }

  /** White full-screen flash (crash, SPEC 11.1). */
  flash(seconds: number): void {
    const f = this.flashEl;
    f.style.animationDuration = `${seconds}s`;
    f.classList.remove('hidden');
    f.classList.remove('on');
    void f.offsetWidth; // restart the animation
    f.classList.add('on');
  }

  /** Cockpit view (docs/SPEC_COCKPIT_AND_INTRO_CAM.md 2.9): the screen edges glow in the new MT colour. */
  cockpitPulse(level: number, seconds: number): void {
    const f = this.pulseEl;
    f.className = 'hud-cockpit-pulse';
    f.style.animationDuration = `${seconds}s`;
    void f.offsetWidth; // restart the animation
    f.className = `hud-cockpit-pulse lv${Math.max(1, Math.min(3, level))} on`;
  }

  /** WRECKED banner (SPEC 9.2): CRASH! (red) / COURSE OUT! (orange) + the retry hint. null hides it. */
  showWrecked(kind: 'crash' | 'courseOut' | 'retired' | null, hint = '[R] / タップでリトライ', replay = false): void {
    this.wreck.classList.toggle('hidden', kind === null);
    if (kind === null) return;
    const title = kind === 'crash' ? 'CRASH!' : kind === 'courseOut' ? 'COURSE OUT!' : 'RETIRED';
    this.wreck.className = `hud-wreck ${kind}`;
    this.wreck.innerHTML = `<div class="hud-wreck-title">${title}</div><div class="hud-wreck-hint">${hint}</div>`;
    if (replay) {
      const b = el(this.wreck, 'hud-wreck-replay no-wreck-tap', '▶ リプレイ [Y]');
      b.addEventListener('click', () => this.onWreckReplay?.());
    }
  }

  /** Small note under the timer (room race: 観戦中 / 棄権の確認), null to hide. */
  setNote(text: string | null): void {
    this.note.classList.toggle('hidden', text === null);
    if (text !== null) this.set(this.note, text);
  }

  setDebug(text: string | null): void {
    this.debug.classList.toggle('hidden', text === null);
    if (text !== null) this.set(this.debug, text);
  }
}
