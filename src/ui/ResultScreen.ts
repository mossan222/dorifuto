// Result panel: rank, drift finish / NO DRIFT banner, millimetre deviations, time, score breakdown.
import { RANK_COLOR, RANK_LABEL } from '../config/ranks';
import type { RunSession } from '../gameplay/RunSession';
import type { StageDef } from '../stages/StageTypes';
import { fmtInt, fmtMm, fmtSignedMm } from './format';

export class ResultScreen {
  private root: HTMLDivElement;

  constructor(ui: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'result hidden';
    ui.appendChild(this.root);
  }

  hide(): void {
    this.root.classList.add('hidden');
  }

  show(run: RunSession, stage: StageDef): void {
    const keys = `<div class="result-keys">[R] リトライ　[Enter] 次のステージ</div>`;
    if (run.failReason || !run.judge || !run.rank || !run.score) {
      this.root.innerHTML = `
        <div class="result-rank" style="color:#ff5a4e">${run.failReason ?? 'FAILED'}</div>
        <div class="result-sub">${stage.name}</div>
        <div class="result-total"><span>SCORE</span><span class="mono">0</span></div>
        ${keys}`;
      this.root.classList.remove('hidden');
      return;
    }
    const j = run.judge;
    const s = run.score;
    const f = run.finish;
    const c = j.cornerErrMm.map((v) => v.toFixed(1));
    const finish = f?.ok
      ? `<div class="result-finish ok">DRIFT FINISH ×${s.driftMult.toFixed(2)}　最大 ${Math.round(f.maxDeg)}° / 進入 ${Math.round(f.entrySpeed * 3.6)} km/h</div>`
      : `<div class="result-finish no">NO DRIFT（ドリフト駐車でS/GOD解放！）</div>`;
    this.root.innerHTML = `
      <div class="result-rank" style="color:${RANK_COLOR[run.rank]}">${RANK_LABEL[run.rank]}</div>
      <div class="result-sub">RANK ${run.rank}　/　${stage.name}</div>
      ${finish}
      <table class="mono">
        <tr><td>位置ズレ</td><td class="big">${fmtMm(j.posErrMm)}</td></tr>
        <tr><td></td><td class="dim">前後 ${fmtSignedMm(j.dLongMm)} / 左右 ${fmtSignedMm(j.dLatMm)}</td></tr>
        <tr><td>角度ズレ</td><td class="big">${j.angleErrDeg.toFixed(2)}°</td></tr>
        <tr><td>4隅ズレ</td><td class="dim">FL ${c[0]}　FR ${c[1]}　RL ${c[2]}　RR ${c[3]} mm</td></tr>
        <tr><td>収まり率</td><td>${(j.insideRatio * 100).toFixed(1)} %</td></tr>
        <tr><td>タイム</td><td>${run.elapsed.toFixed(2)} s <span class="dim">(PAR ${stage.parTime.toFixed(2)})</span></td></tr>
      </table>
      <hr />
      <table class="mono">
        <tr><td>精度</td><td>${fmtInt(s.posScore)} + ${fmtInt(s.angScore)}</td></tr>
        <tr><td>タイム</td><td>${fmtInt(s.timeScore)}</td></tr>
        <tr><td>ドリフト</td><td>${fmtInt(s.driftBonus)}</td></tr>
        ${j.lineTouch && run.rank !== 'MISS' ? `<tr><td>白線踏み</td><td>×${s.insideFactor.toFixed(3)}</td></tr>` : ''}
        ${s.driftFinish && run.rank !== 'MISS' ? `<tr><td>ドリフト駐車</td><td>×${s.driftMult.toFixed(2)}</td></tr>` : ''}
        ${s.godBonus ? `<tr><td>GOD BONUS</td><td>+${fmtInt(s.godBonus)}</td></tr>` : ''}
        ${s.penalty ? `<tr><td>接触</td><td>-${fmtInt(s.penalty)}</td></tr>` : ''}
      </table>
      <hr />
      <div class="result-total"><span>SCORE</span><span class="mono">${fmtInt(s.total)}</span></div>
      ${keys}`;
    this.root.classList.remove('hidden');
  }
}
