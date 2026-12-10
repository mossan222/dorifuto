// In-game HUD (timer, speed, drift angle, DRIFT READY badge, countdown, hint, debug text).

function el(parent: HTMLElement, cls: string, html = ''): HTMLDivElement {
  const d = document.createElement('div');
  d.className = cls;
  d.innerHTML = html;
  parent.appendChild(d);
  return d;
}

export class Hud {
  private root: HTMLDivElement;
  private stage: HTMLDivElement;
  private timer: HTMLDivElement;
  private speed: HTMLDivElement;
  private drift: HTMLDivElement;
  private center: HTMLDivElement;
  private hint: HTMLDivElement;
  private ready: HTMLDivElement;
  private debug: HTMLDivElement;
  private last = new Map<HTMLElement, string>();

  constructor(ui: HTMLElement) {
    this.root = el(ui, 'hud');
    const top = el(this.root, 'hud-top');
    this.stage = el(top, 'hud-stage');
    this.timer = el(top, 'hud-timer mono');
    this.speed = el(this.root, 'hud-speed mono');
    this.drift = el(this.root, 'hud-drift mono');
    this.center = el(this.root, 'hud-center hidden');
    this.hint = el(this.root, 'hud-hint hidden', '枠に半分以上入れて停車！');
    this.ready = el(this.root, 'hud-ready hidden', 'DRIFT READY!');
    this.debug = el(this.root, 'hud-debug mono hidden');
  }

  private set(e: HTMLElement, html: string): void {
    if (this.last.get(e) !== html) {
      e.innerHTML = html;
      this.last.set(e, html);
    }
  }

  setStage(index: number, name: string): void {
    this.set(this.stage, `STAGE ${index + 1}　${name}`);
  }

  setTimer(elapsed: number, limit: number): void {
    this.set(this.timer, `${elapsed.toFixed(2).padStart(5, '0')} <small>/ ${limit.toFixed(2)}</small>`);
    this.timer.classList.toggle('warn', limit - elapsed <= 3 && elapsed < limit);
  }

  setSpeed(mps: number): void {
    this.set(this.speed, `${Math.round(Math.abs(mps) * 3.6)}<small>km/h</small>`);
  }

  setDrift(slipDeg: number, drifting: boolean, driftTime: number): void {
    this.set(
      this.drift,
      `∠ ${Math.round(Math.abs(slipDeg))}°<small>DRIFT ${driftTime.toFixed(1)}s</small>`,
    );
    this.drift.classList.toggle('on', drifting);
  }

  showCenter(text: string | null, fail = false): void {
    this.center.classList.toggle('hidden', text === null);
    this.center.classList.toggle('fail', fail);
    if (text !== null) this.set(this.center, text);
  }

  showHint(on: boolean): void {
    this.hint.classList.toggle('hidden', !on);
  }

  /** Drift-finish condition met: stopping in the spot now unlocks S / GOD (SPEC 3.9). */
  setDriftReady(on: boolean): void {
    this.ready.classList.toggle('hidden', !on);
  }

  setDebug(text: string | null): void {
    this.debug.classList.toggle('hidden', text === null);
    if (text !== null) this.set(this.debug, text);
  }
}
