// Result panel (SPEC 9.4): time, NEW RECORD / difference to the previous PB, medal, the split table
// (CP1…, GOAL with PB differences), theoretical best, run statistics and the RETRY [R] / NEXT [Enter] /
// GHOST [G] / TITLE [Esc] buttons (also tappable, SPEC 3.8).
import type { GameMode } from '../gameplay/GameMode';
import type { RunStats } from '../gameplay/RunSession';
import type { ResultOnlineView } from '../online/ranking/Ranking';
import { SHARE } from '../config/share';
import { actionButton, el, medalBadge, modeBadge } from './dom';
import { deltaClass, fmtDelta, fmtKmh, fmtTime } from './format';
import { renderShareImage, type ShareImageInput } from './ShareImage';
import { buildShareText, lineShareUrl, nativeShareText, xIntentUrl } from './shareText';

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
  /** Medal of this run (null = none / DNF) and whether it beats the saved one. */
  medal: 'gold' | 'silver' | 'bronze' | null;
  newMedal?: boolean;
  /** Sum of the best sectors (null until every sector has a time). */
  theoreticalBestS: number | null;
  stats: RunStats | null;
  /** Mode the run was played in (SPEC 12): badge next to the course name. */
  mode?: GameMode;
}

export interface ResultActions {
  retry(): void;
  next(): void;
  ghost(): void;
  title(): void;
  /** v1.8 ▶ リプレイ [Y]. */
  replay?(): void;
  /** Copy of the current 3D frame for the share image (null = none). */
  capture?(): HTMLCanvasElement | null;
}

/**
 * The statistics lines of SPEC 9.4 (plain text, unit-tested): two lines, plus the v1.1 line — jumps (when
 * the run had any), near-pins, the bosozoku near misses (when they showed up) and the HP left (SURVIVAL).
 */
export function statsLines(s: RunStats): string[] {
  const [b, o, p] = s.mtCount;
  const lines = [
    `最高速 ${fmtKmh(s.maxSpeed)} km/h ／ ドリフト ${s.driftCount} 回 ／ ミニターボ 青${b}・橙${o}・紫${p}`,
    `ニアミス ${s.nearMissCount}（最大コンボ ×${s.maxCombo}）／ ゲート ${s.gatesHit}/${s.gatesTotal} ／ 接触 一般車 ${s.contactsTraffic}・壁 ${s.contactsWall}`,
  ];
  const t = s.thrill;
  if (t) {
    const parts: string[] = [];
    if (t.jumps > 0) {
      // v1.3 (SPEC 9.4): + GAP n・最長 97 m when the run cleared a gap
      const gap = t.gapClears ? `・GAP ${t.gapClears}・最長 ${Math.round(t.maxJumpDist ?? 0)} m` : '';
      parts.push(`ジャンプ ${t.jumps}（NICE LANDING ${t.cleanLandings}${gap}）`);
    }
    parts.push(`ニアピン ${t.wallPins}（RAZOR ${t.razorPins}）`);
    if (t.bosozokuMet) parts.push(`暴走族 ×${t.bosozokuNearMiss}`);
    if (t.hp !== null) parts.push(`残り HP ${t.hp}`);
    lines.push(parts.join(' ／ ').replace(/） ／/g, '）／')); // SPEC 9.4: no space after a closing bracket
  }
  return lines;
}

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The RESULT ONLINE line (SPEC 15.7), as markup (the reason text is escaped). */
export function onlineLineHtml(v: ResultOnlineView): string {
  switch (v.kind) {
    case 'sending':
      return '送信中…';
    case 'ranked': {
      const rank = v.rank === null ? '' : `#${v.rank}`;
      if (v.improved) return `${rank}${rank ? ' / ' : ''}<b class="result-online-new">自己ベスト更新!</b>`;
      const best = v.bestMs === null ? '' : `ベスト ${fmtTime(v.bestMs / 1000)}`;
      return rank ? `${rank}${best ? `（${best}）` : ''}` : best || '—';
    }
    case 'offline':
      return v.queued ? 'オフライン — 接続時に送信します' : 'オフライン';
    case 'ineligible':
      return `ランキング対象外（${esc(v.reason)}）`;
    case 'noName':
      // a tappable button (no [L] key on phones): opens the name dialog; the run is sent after it
      return '<span class="result-btn result-online-reg" role="button">✎ 名前を登録して送信</span>';
    case 'error':
      return 'オンラインに接続できません';
  }
}

export class ResultScreen {
  private root: HTMLDivElement;
  /** Course / time / NEW RECORD / medal: above the share buttons, so they show without scrolling. */
  private body: HTMLDivElement;
  /** BEST, splits, statistics (below the share buttons). */
  private detail: HTMLDivElement;
  private shareNote!: HTMLDivElement;
  private noteTimer = 0;
  private readonly capture: (() => HTMLCanvasElement | null) | undefined;
  /** The run being shown (with rank / name as they arrive) and its share image. */
  private share: ShareImageInput | null = null;
  private shareBg: HTMLCanvasElement | null = null;
  private shareBlob: Blob | null = null;
  private shareSeq = 0;
  private playerName: string | null = null;
  /** ONLINE line (SPEC 15.7 / 9.4), outside the body so it survives show(). */
  private onlineEl: HTMLDivElement;
  private rankBtn: HTMLDivElement;
  private onRanking: (() => void) | null = null;
  private onRegister: (() => void) | null = null;
  private replayBtn: HTMLDivElement;

  constructor(ui: HTMLElement, actions: ResultActions) {
    this.root = document.createElement('div');
    this.root.className = 'result result-main hidden';
    this.capture = actions.capture;
    this.body = document.createElement('div');
    this.body.className = 'result-head';
    this.root.appendChild(this.body);
    this.buildShareRow();
    this.detail = document.createElement('div');
    this.detail.className = 'result-detail';
    this.root.appendChild(this.detail);
    this.onlineEl = document.createElement('div');
    this.onlineEl.className = 'result-online hidden';
    this.root.appendChild(this.onlineEl);
    this.onlineEl.addEventListener('click', (e) => {
      if (!(e.target as HTMLElement).closest('.result-online-reg')) return;
      e.preventDefault();
      this.onRegister?.();
    });
    const bar = document.createElement('div');
    bar.className = 'result-actions';
    actionButton(bar, '↺ リトライ <small>[R]</small>', actions.retry);
    actionButton(bar, '次のコース ▶ <small>[Enter]</small>', actions.next);
    actionButton(bar, 'ゴースト <small>[G]</small>', actions.ghost);
    actionButton(bar, 'タイトル <small>[Esc]</small>', actions.title);
    this.rankBtn = actionButton(bar, '🏆 ランキング <small>[L]</small>', () => this.onRanking?.(), 'result-btn hidden');
    this.replayBtn = actionButton(bar, '▶ リプレイ <small>[Y]</small>', () => actions.replay?.(), 'result-btn result-replay hidden');
    this.root.appendChild(bar);
    ui.appendChild(this.root);
  }

  /** v1.8: the ▶ リプレイ button (the run can be replayed). */
  setReplay(on: boolean): void {
    this.replayBtn.classList.toggle('hidden', !on);
  }

  /** v1.8: a replay over RESULT hides the panel without forgetting it (no show() again on the way back). */
  setSuspended(on: boolean): void {
    this.root.classList.toggle('result-suspended', on);
  }

  /** The [L] ランキング button (online on) or none (null). */
  setRanking(onTap: (() => void) | null): void {
    this.onRanking = onTap;
    this.rankBtn.classList.toggle('hidden', onTap === null);
  }

  /** Tap on the `名前を登録して送信` button of the noName ONLINE line. */
  setRegister(onTap: (() => void) | null): void {
    this.onRegister = onTap;
  }

  /** ONLINE line: `ONLINE  #23 / 自己ベスト更新!` (html: trusted markup only), or null to hide it. */
  setOnline(html: string | null, cls = ''): void {
    this.onlineEl.className = `result-online ${cls}`;
    this.onlineEl.classList.toggle('hidden', html === null);
    this.onlineEl.innerHTML = html === null ? '' : `<span class="result-online-tag">ONLINE</span> ${html}`;
  }

  show(r: ResultView): void {
    const time = r.dnf ? 'DNF' : fmtTime(r.timeS);
    const delta =
      r.deltaS === null ? '' : `<span class="result-delta ${deltaClass(r.deltaS)}">(${fmtDelta(r.deltaS)})</span>`;
    const rec = r.newRecord ? '<span class="result-rec">NEW RECORD!</span>' : '';
    const medal = r.medal
      ? `<div class="result-medal">${medalBadge(r.medal)}${r.newMedal ? ' <small>NEW</small>' : ''}</div>`
      : '';
    const best = r.bestS === null ? '' : `<span>BEST ${fmtTime(r.bestS)}</span>`;
    const theo = r.theoreticalBestS === null ? '' : `<span>理論ベスト ${fmtTime(r.theoreticalBestS)}</span>`;
    const bestLine = best || theo ? `<div class="result-best mono">${best}${theo}</div>` : '';
    const rows = r.splits
      .map((s) => {
        const d = s.deltaS === null ? '' : `<span class="${deltaClass(s.deltaS)}">${fmtDelta(s.deltaS)}</span>`;
        return `<tr><td>${s.label}</td><td class="mono">${fmtTime(s.timeS)}</td><td class="mono">${d}</td></tr>`;
      })
      .join('');
    const table = rows
      ? `<table class="result-splits"><tr><th>SPLITS</th><th>TIME</th><th>PB差</th></tr>${rows}</table>`
      : '';
    const stats = r.stats
      ? `<div class="result-stats">${statsLines(r.stats)
          .map((l) => `<div>${l}</div>`)
          .join('')}</div>`
      : '';
    this.body.innerHTML = `
      <div class="result-course">${r.courseName}${r.mode ? ` ${modeBadge(r.mode)}` : ''}</div>
      <div class="result-time mono">${time}</div>
      <div class="result-line">${rec}${delta}</div>
      ${medal}`;
    this.detail.innerHTML = `
      ${bestLine}
      ${table}
      ${stats}`;
    this.root.classList.remove('hidden');
    this.root.scrollTop = 0; // an overflowing box always opens at the time, not where it was last scrolled
    this.showNote(null);
    this.share = {
      courseName: r.courseName,
      mode: r.mode,
      timeS: r.timeS,
      dnf: r.dnf,
      newRecord: r.newRecord,
      deltaS: r.deltaS,
      medal: r.medal,
      stats: r.stats,
      rank: null,
      playerName: this.playerName,
      date: new Date(),
    };
    this.shareBg = this.capture?.() ?? null;
    this.prepareShareImage();
  }

  /** Player name for the share text / image (null = none registered). */
  setPlayerName(name: string | null): void {
    this.playerName = name;
    this.setShareInfo({ playerName: name });
  }

  /** Online rank of the shown run (`24` / `1000+`, null = unknown): redraws the share image when it changes. */
  setShareRank(rank: string | null): void {
    this.setShareInfo({ rank });
  }

  private setShareInfo(info: { rank?: string | null; playerName?: string | null }): void {
    if (!this.share || this.root.classList.contains('hidden')) return;
    const next = { ...this.share, ...info };
    if (next.rank === this.share.rank && next.playerName === this.share.playerName) return;
    this.share = next;
    this.prepareShareImage();
  }

  private buildShareRow(): void {
    const row = el(this.root, 'result-share');
    actionButton(row, '<b>X</b> で共有', () => this.shareX(), 'result-btn share-btn share-x');
    actionButton(row, 'LINE', () => this.shareLine(), 'result-btn share-btn share-line');
    if (typeof navigator.share === 'function') actionButton(row, '共有…', () => this.shareNative(), 'result-btn share-btn');
    actionButton(row, '画像を保存', () => this.saveImage(true), 'result-btn share-btn');
    this.shareNote = el(this.root, 'result-share-note hidden');
  }

  /** Builds the share image ahead of the tap, so sharing needs no await (keeps the user activation). */
  private prepareShareImage(): void {
    const data = this.share;
    if (!data) return;
    const seq = ++this.shareSeq;
    this.shareBlob = null;
    renderShareImage(data, this.shareBg)
      .then((b) => {
        if (seq === this.shareSeq) this.shareBlob = b;
      })
      .catch(() => {});
  }

  private shareText(): string {
    return this.share ? buildShareText(this.share) : '';
  }

  private shareFile(): File | null {
    return this.shareBlob ? new File([this.shareBlob], SHARE.FILE_NAME, { type: 'image/png' }) : null;
  }

  /** The device share sheet takes the image file. */
  private canShareFile(file: File | null): file is File {
    try {
      return file !== null && typeof navigator.share === 'function' && navigator.canShare?.({ files: [file] }) === true;
    } catch {
      return false;
    }
  }

  private shareX(): void {
    const text = this.shareText();
    if (!text) return;
    const file = this.shareFile();
    // phones: image + text through the share sheet (X is picked there)
    if (matchMedia('(pointer: coarse)').matches && this.canShareFile(file)) {
      navigator.share({ files: [file], text: nativeShareText(text) }).catch(() => {});
      return;
    }
    // PC: save the image to attach, then open the X compose window
    this.saveImage(false);
    window.open(xIntentUrl(text), '_blank', 'noopener');
  }

  private shareLine(): void {
    const text = this.shareText();
    if (text) window.open(lineShareUrl(text), '_blank', 'noopener');
  }

  private shareNative(): void {
    const text = this.shareText();
    if (!text) return;
    const file = this.shareFile();
    const data: ShareData = this.canShareFile(file)
      ? { files: [file], text: nativeShareText(text) }
      : { text: nativeShareText(text, '', []), url: SHARE.SITE_URL };
    navigator.share(data).catch(() => {});
  }

  /** Downloads the share image; `alone`: the save button itself (the note then does not mention the post). */
  private saveImage(alone: boolean): void {
    const blob = this.shareBlob;
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = SHARE.FILE_NAME;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), SHARE.SAVED_NOTE_MS);
    this.showNote(alone ? SHARE.SAVED_NOTE_ALONE : SHARE.SAVED_NOTE);
  }

  private showNote(text: string | null): void {
    clearTimeout(this.noteTimer);
    this.shareNote.textContent = text ?? '';
    this.shareNote.classList.toggle('hidden', text === null);
    if (text !== null) this.noteTimer = window.setTimeout(() => this.showNote(null), SHARE.SAVED_NOTE_MS);
  }

  hide(): void {
    this.root.classList.add('hidden');
  }
}
