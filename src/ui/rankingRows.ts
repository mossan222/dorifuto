// Ranking list rows (SPEC 15.7, v1.9 docs/SPEC_RANKING_REPLAYS.md 4.1): rank | skin chip | name | time | date | ▶.
// Pure string building (unit-tested); RankingPanel puts the HTML in the list and wires one click handler.
import { getSkin, type SkinId } from '../config/skins';
import { fmtTime } from './format';

const HTML_ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => HTML_ESC[c]);

const two = (n: number) => String(n).padStart(2, '0');
/** `12/10` */
export function fmtDay(at: number): string {
  const d = new Date(at);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}
/** `12:03` */
export function fmtClock(at: number): string {
  const d = new Date(at);
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** ▶ of a row: playable / grey (old record, offline without cache) / loading / failed (flashes back). */
export type PlayState = 'play' | 'off' | 'busy' | 'err';

export interface PlayCtx {
  /** The list is the offline (cached) view. */
  offline: boolean;
  /** The run is in the memory cache (playable offline). */
  cached: boolean;
  /** The own row whose run is on this device (no server read needed). */
  local: boolean;
  busy: boolean;
  failed: boolean;
}

export function rowPlayState(row: { hasRun: boolean }, c: PlayCtx): PlayState {
  if (c.busy) return 'busy';
  if (c.failed) return 'err';
  if (c.local) return 'play';
  if (!row.hasRun) return 'off';
  return c.offline && !c.cached ? 'off' : 'play';
}

/** CSS background of a skin chip (two-tone skins split diagonally); '' = no chip (old record). */
export function skinChipBg(skin: SkinId | null): string {
  if (skin === null) return '';
  const c = getSkin(skin).colors;
  return c.paint2 ? `linear-gradient(135deg, ${c.paint} 50%, ${c.paint2} 50%)` : c.paint;
}

export interface RowView {
  rank: string;
  name: string;
  timeMs: number;
  at: number | null;
  me: boolean;
  skin: SkinId | null;
  /** The row's own focus ring (keyboard). */
  focus?: boolean;
}

const PLAY_TEXT: Record<PlayState, string> = { play: '▶', off: '·', busy: '<span class="ranking-spin"></span>', err: '!' };

/** The ▶ cell's inner HTML / class / aria for a state (also used to repaint one button). */
export function playCell(state: PlayState): { cls: string; html: string; disabled: boolean } {
  return { cls: `rp-btn rp-${state}`, html: PLAY_TEXT[state], disabled: state !== 'play' };
}

/** One row; `i` = index into the panel's rows (-1: the own row outside the top, never playable here). */
export function rankRowHtml(i: number, r: RowView, state: PlayState): string {
  const bg = skinChipBg(r.skin);
  const chip = bg ? `<span class="sk" style="background:${bg}" title="${escapeHtml(getSkin(r.skin).name)}"></span>` : '<span class="sk none"></span>';
  const p = playCell(state);
  const label = state === 'play' ? `${escapeHtml(r.name)} の走りを再生` : 'リプレイなし';
  return (
    `<div class="ranking-row${r.me ? ' me' : ''}${r.focus ? ' focus' : ''}" data-row="${i}">` +
    `<span class="rk mono">${r.me ? '▶' : ''}${r.rank}</span>${chip}` +
    `<span class="nm">${escapeHtml(r.name)}${r.me ? '<small>（YOU）</small>' : ''}</span>` +
    `<span class="tm mono">${fmtTime(r.timeMs / 1000)}</span>` +
    `<span class="dt mono">${r.at === null ? '' : fmtDay(r.at)}</span>` +
    `<span class="${p.cls}" data-i="${i}" role="button" aria-label="${label}" aria-disabled="${p.disabled}">${p.html}</span>` +
    `</div>`
  );
}

/** What the state line says after a failed ▶ (null: nothing, e.g. the panel moved on). */
export function watchFailText(reason: string, name: string): string {
  if (reason === 'none' || reason === 'stale') return 'この記録のリプレイはありません';
  if (reason === 'broken') return 'リプレイデータを読み込めませんでした';
  if (reason === 'offline' || reason === 'timeout' || reason === 'disabled') return 'オフライン — リプレイを取得できません';
  return `${name} の走りを取得できませんでした `;
}

/** The failure greys the row for good (no run behind it). */
export const watchFailIsFinal = (reason: string): boolean => reason === 'none' || reason === 'stale' || reason === 'broken';
