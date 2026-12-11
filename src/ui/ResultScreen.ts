// Result panel (SPEC 9.4, Phase 2 scope): time, NEW RECORD / difference to the previous PB, the split
// table (CP1…, GOAL with PB differences) and the RETRY [R] / NEXT [Enter] buttons (also tappable,
// SPEC 3.8). Medals, theoretical best and stats are Phase 4.
import { deltaClass, fmtDelta, fmtTime } from './format';

export interface ResultSplit {
  label: string; // CP1 … / GOAL
  timeS: number;
  /** Difference to the previous PB split (null = no PB). */
  deltaS: number | null;
}

export interface ResultView {
  courseName: string;
  timeS: number;
  dnf: boolean;
  newRecord: boolean;
  /** Difference to the previous best (null = first clear / DNF). */
  deltaS: number | null;
  bestS: number | null;
  /** Splits of this run (empty for a DNF). */
  splits: readonly ResultSplit[];
}

export interface ResultActions {
  retry(): void;
  next(): void;
}

function actionButton(parent: HTMLElement, html: string, onTap: () => void): void {
  const b = document.createElement('div'); // not a <button>: no focus, so Space / Enter never "click" it
  b.className = 'result-btn';
  b.setAttribute('role', 'button');
  b.innerHTML = html;
  b.addEventListener('click', (e) => {
    e.preventDefault();
    onTap();
  });
  parent.appendChild(b);
}

export class ResultScreen {
  private root: HTMLDivElement;
  private body: HTMLDivElement;

  constructor(ui: HTMLElement, actions: ResultActions) {
    this.root = document.createElement('div');
    this.root.className = 'result hidden';
    this.body = document.createElement('div');
    this.root.appendChild(this.body);
    const bar = document.createElement('div');
    bar.className = 'result-actions';
    actionButton(bar, '↺ リトライ <small>[R]</small>', actions.retry);
    actionButton(bar, '次のコース ▶ <small>[Enter]</small>', actions.next);
    this.root.appendChild(bar);
    ui.appendChild(this.root);
  }

  show(r: ResultView): void {
    const time = r.dnf ? 'DNF' : fmtTime(r.timeS);
    const delta =
      r.deltaS === null ? '' : `<span class="result-delta ${deltaClass(r.deltaS)}">(${fmtDelta(r.deltaS)})</span>`;
    const rec = r.newRecord ? '<span class="result-rec">NEW RECORD!</span>' : '';
    const best = r.bestS === null ? '' : `<div class="result-best mono">BEST ${fmtTime(r.bestS)}</div>`;
    const rows = r.splits
      .map((s) => {
        const d = s.deltaS === null ? '' : `<span class="${deltaClass(s.deltaS)}">${fmtDelta(s.deltaS)}</span>`;
        return `<tr><td>${s.label}</td><td class="mono">${fmtTime(s.timeS)}</td><td class="mono">${d}</td></tr>`;
      })
      .join('');
    const table = rows
      ? `<table class="result-splits"><tr><th>SPLITS</th><th>TIME</th><th>PB差</th></tr>${rows}</table>`
      : '';
    this.body.innerHTML = `
      <div class="result-course">${r.courseName}</div>
      <div class="result-time mono">${time}</div>
      <div class="result-line">${rec}${delta}</div>
      ${best}
      ${table}`;
    this.root.classList.remove('hidden');
  }

  hide(): void {
    this.root.classList.add('hidden');
  }
}
