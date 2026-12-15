// v1.7 rear approach radar HUD (docs/SPEC_WEATHER_AND_REAR_VIEW.md 2.3): the REAR panel under the course progress
// bar (top left) and thin warnings on the screen edges while something is alongside or closing in fast.
// Blips: remote = slot colour dot, PB ghost = cyan hollow diamond (#1 ghost: gold rim; never a warning
// colour), traffic = grey, bosozoku = magenta; caution = yellow ring, danger = red ring + the panel frame
// blinks. Written at most HUD_HZ times a second, and only when a value changed (transform / className).
// Each blip is a panel-sized box moved by translate(x %, y %) — percentages of the panel itself — so no
// layout is read. In mirror mode the panel is hidden (the mirror takes the slot) but the edges stay.
import { REAR } from '../config/rearView';
import type { RadarBlip, RadarLevel } from '../gameplay/RearRadar';

export interface RadarHudState {
  blips: readonly RadarBlip[];
  edges: readonly [RadarLevel | null, RadarLevel | null];
}

function div(parent: HTMLElement, cls: string): HTMLDivElement {
  const d = document.createElement('div');
  d.className = cls;
  parent.appendChild(d);
  return d;
}

/** Panel position of a blip as fractions (0..1, x from the left, y from the top). Pure: tested. */
export function blipPosition(ds: number, dd: number, cfg = REAR): { x: number; y: number; scale: number } {
  const back = Math.min(1, Math.max(0, -ds / cfg.RANGE)); // 0 at the own car … 1 at RANGE behind
  const y = 1 - back * 0.86 - 0.07;
  const half = 0.5 * (1 - cfg.TAPER * back);
  const x = 0.5 + Math.max(-1, Math.min(1, dd / cfg.LAT_RANGE)) * half * 0.9;
  return { x, y, scale: 1 - 0.5 * back };
}

export class RearRadarHud {
  private readonly panel: HTMLDivElement;
  private readonly boxes: HTMLDivElement[] = [];
  private readonly dots: HTMLDivElement[] = [];
  private readonly edgeL: HTMLDivElement;
  private readonly edgeR: HTMLDivElement;
  private readonly last = new WeakMap<HTMLElement, Record<string, string>>();
  private timer = 0;
  private shown = false;
  private panelOn = true;

  constructor(
    private readonly slot: HTMLElement,
    private readonly edges: HTMLElement,
  ) {
    this.panel = div(slot, 'rear-panel idle');
    div(this.panel, 'rear-lane l');
    div(this.panel, 'rear-lane r');
    div(this.panel, 'rear-label').textContent = 'REAR';
    div(this.panel, 'rear-self');
    for (let i = 0; i < REAR.MAX_BLIPS; i++) {
      const box = div(this.panel, 'rear-box hidden');
      this.boxes.push(box);
      this.dots.push(div(box, 'rear-dot'));
    }
    this.edgeL = div(edges, 'rear-edge left hidden');
    this.edgeR = div(edges, 'rear-edge right hidden');
    this.edgeL.textContent = '‹';
    this.edgeR.textContent = '›';
  }

  private put(e: HTMLElement, key: 'class' | 'transform' | 'color', v: string): void {
    let rec = this.last.get(e);
    if (!rec) this.last.set(e, (rec = {}));
    if (rec[key] === v) return;
    rec[key] = v;
    if (key === 'class') e.className = v;
    else if (key === 'transform') e.style.transform = v;
    else e.style.setProperty('--blip', v);
  }

  /**
   * show: the radar is on (cockpit view, setting on, racing); panel: the REAR panel itself (false while the
   * mirror takes the slot — the edge warnings still show).
   */
  setVisible(show: boolean, panel = true): void {
    if (show !== this.shown || panel !== this.panelOn) {
      this.shown = show;
      this.panelOn = panel;
      this.slot.classList.toggle('hidden', !show);
      this.edges.classList.toggle('hidden', !show);
      this.panel.classList.toggle('hidden', !panel);
      if (!show) this.timer = 0;
    }
  }

  /** realDt s; time: a clock for the blink. */
  update(s: RadarHudState, realDt: number, time: number): void {
    if (!this.shown) return;
    this.timer -= realDt;
    if (this.timer > 0) return;
    this.timer = 1 / REAR.HUD_HZ;
    const blink = Math.floor(time * REAR.BLINK_HZ * 2) % 2 === 0;
    let danger = false;
    for (let i = 0; i < this.boxes.length; i++) {
      const b = s.blips[i];
      const box = this.boxes[i];
      if (!b) {
        this.put(box, 'class', 'rear-box hidden');
        continue;
      }
      if (b.level === 'danger') danger = true;
      const p = blipPosition(b.ds, b.dd);
      this.put(box, 'class', `rear-box kind-${b.kind} lv-${b.level}`);
      this.put(box, 'transform', `translate(${(p.x * 100).toFixed(1)}%, ${(p.y * 100).toFixed(1)}%)`);
      this.put(this.dots[i], 'transform', `scale(${p.scale.toFixed(2)})`);
      this.put(this.dots[i], 'color', b.color ?? '');
    }
    this.put(this.panel, 'class', `rear-panel${s.blips.length ? '' : ' idle'}${danger ? (blink ? ' danger on' : ' danger') : ''}${this.panelOn ? '' : ' hidden'}`);
    const edge = (e: HTMLElement, side: string, lv: RadarLevel | null) =>
      this.put(e, 'class', lv === null ? `rear-edge ${side} hidden` : `rear-edge ${side} lv-${lv}${lv === 'danger' && !blink ? ' dim' : ''}`);
    edge(this.edgeL, 'left', s.edges[0]);
    edge(this.edgeR, 'right', s.edges[1]);
  }
}
