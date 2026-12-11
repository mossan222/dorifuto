// Result panel, Phase 1 MVP (SPEC 9.4): time, difference to the session best, [R] / [Enter].
import { deltaClass, fmtDelta, fmtTime } from './format';

export interface ResultView {
  courseName: string;
  timeS: number;
  dnf: boolean;
  newRecord: boolean;
  /** Difference to the previous best (null = first clear / DNF). */
  deltaS: number | null;
  bestS: number | null;
}

export class ResultScreen {
  private root: HTMLDivElement;

  constructor(ui: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'result hidden';
    ui.appendChild(this.root);
  }

  show(r: ResultView): void {
    const time = r.dnf ? 'DNF' : fmtTime(r.timeS);
    const delta =
      r.deltaS === null ? '' : `<span class="result-delta ${deltaClass(r.deltaS)}">(${fmtDelta(r.deltaS)})</span>`;
    const rec = r.newRecord ? '<span class="result-rec">NEW RECORD!</span>' : '';
    const best = r.bestS === null ? '' : `<div class="result-best mono">BEST ${fmtTime(r.bestS)}</div>`;
    this.root.innerHTML = `
      <div class="result-course">${r.courseName}</div>
      <div class="result-time mono">${time}</div>
      <div class="result-line">${rec}${delta}</div>
      ${best}
      <div class="result-keys">[R] リトライ　　[Enter] 次のコース</div>`;
    this.root.classList.remove('hidden');
  }

  hide(): void {
    this.root.classList.add('hidden');
  }
}
