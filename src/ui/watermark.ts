// Photo watermark (docs/SPEC_REPLAY_AND_PHOTO.md 3.5): logo + `COURSE · time` in the bottom right corner.
// watermarkLayout is pure (unit-tested for every aspect ratio); drawWatermark paints it on a 2D canvas.
import { PHOTO } from '../config/photo';
import { fmtTime } from './format';
import { drawLogo } from './ShareImage';

export interface WatermarkRect {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Logo line sizes (px) and the info line size. */
  small: number;
  big: number;
  info: number;
}

export type WatermarkConfig = typeof PHOTO.WATERMARK;


/**
 * Where the watermark goes on a w×h image (bottom right, margin = short side × MARGIN). `info`: whether the
 * second line is drawn. Never wider than MAX_W × w, never smaller than LOGO_MIN (unless the image is).
 */
export function watermarkLayout(w: number, h: number, info: boolean, cfg: WatermarkConfig = PHOTO.WATERMARK): WatermarkRect {
  const short = Math.max(1, Math.min(w, h));
  const margin = Math.round(short * cfg.MARGIN);
  let logo = Math.max(cfg.LOGO_MIN, short * cfg.LOGO);
  const fit = (w * cfg.MAX_W) / (cfg.LOGO_EM_W * cfg.BIG_SHARE);
  logo = Math.min(logo, fit, Math.max(1, (h - 2 * margin) / (1 + (info ? cfg.LINE : 0))));
  const big = logo * cfg.BIG_SHARE;
  const small = logo * (1 - cfg.BIG_SHARE);
  const infoSize = info ? logo * cfg.LINE * cfg.INFO_FONT : 0;
  const bw = Math.min(w - 2 * margin, cfg.LOGO_EM_W * big);
  const bh = logo + (info ? logo * cfg.LINE : 0);
  return { x: w - margin - bw, y: h - margin - bh, w: bw, h: bh, small, big, info: infoSize };
}

/** Paint the watermark (call after the photo was copied onto the canvas). */
export function drawWatermark(ctx: CanvasRenderingContext2D, w: number, h: number, infoText: string | null, cfg: WatermarkConfig = PHOTO.WATERMARK): void {
  const r = watermarkLayout(w, h, infoText !== null, cfg);
  ctx.save();
  ctx.globalAlpha = cfg.OPACITY;
  drawLogo(ctx, r.x, r.y, r.small, r.big);
  if (infoText) {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.7)';
    ctx.shadowBlur = Math.max(2, r.info * cfg.SHADOW_BLUR);
    ctx.shadowOffsetY = 1;
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'left';
    ctx.font = `700 ${Math.round(r.info)}px 'Segoe UI', 'Hiragino Sans', 'Yu Gothic UI', system-ui, sans-serif`;
    let text = infoText;
    while (text.length > 4 && ctx.measureText(text).width > r.w) text = text.slice(0, -2) + '…';
    ctx.fillText(text, r.x, r.y + r.h - r.info * cfg.INFO_BASE);
  }
  ctx.restore();
}

export interface WatermarkSubject {
  /** What is on screen: a replay of the last run / the PB / the online #1 / a ranking row (v1.9), or a paused run. */
  origin: 'last' | 'pb' | 'top' | 'rank' | 'pause';
  timeMs: number | null;
  outcome?: 'goal' | 'dnf' | 'crash' | 'courseOut';
  /** The online #1's / the ranking row's player name. */
  name?: string;
  /** v1.9: the ranking row's rank (origin 'rank'). */
  rank?: number;
}

/** v1.9: a ranking row other than the #1 (rank 1 reads like the 👑 #1). */
const rankedRow = (w: Pick<WatermarkSubject, 'origin' | 'rank'>): boolean => w.origin === 'rank' && w.rank !== undefined && w.rank !== 1;

/** Second line of the watermark: `BAYSIDE HIGHWAY  ·  1:02.345` (DNF / CRASH / COURSE OUT, 👑 name time). */
export function watermarkInfo(courseName: string, w: WatermarkSubject): string {
  if (w.origin === 'pause') return courseName;
  let tail: string | null;
  if (w.outcome === 'dnf') tail = 'DNF';
  else if (w.outcome === 'crash') tail = 'CRASH';
  else if (w.outcome === 'courseOut') tail = 'COURSE OUT';
  else tail = w.timeMs === null ? null : fmtTime(w.timeMs / 1000);
  if (rankedRow(w)) tail = `#${w.rank} ${w.name ?? ''} ${tail ?? ''}`.trim();
  else if (w.origin === 'top' || w.origin === 'rank') tail = `👑 ${w.name ?? ''} ${tail ?? ''}`.trim();
  return tail ? `${courseName}  ·  ${tail}` : courseName;
}

/**
 * The REPLAY bar's note (docs/SPEC_REPLAY_AND_PHOTO.md 2.5, v1.9): 今の走り / PB 1:02.34 / 👑 1ST 名前 1:01.23 /
 * 🏁 3位 名前 1:02.34 (a ranking row; rank 1 reads like the #1), + the position-record note in pose mode.
 */
export function replayNote(w: WatermarkSubject & { origin: Exclude<WatermarkSubject['origin'], 'pause'> }, pose: boolean): string {
  const t = w.timeMs === null ? '' : ` ${w.outcome === 'dnf' ? 'DNF' : fmtTime(w.timeMs / 1000)}`;
  let what: string;
  if (w.origin === 'last') what = '今の走り';
  else if (w.origin === 'pb') what = `PB${t}`;
  else if (rankedRow(w)) what = `🏁 ${w.rank}位 ${w.name ?? ''}${t}`;
  else what = `👑 1ST ${w.name ?? ''}${t}`;
  if (w.origin === 'last' && w.outcome !== 'goal') what += w.outcome === 'dnf' ? ' DNF' : w.outcome === 'crash' ? ' CRASH' : ' COURSE OUT';
  if (pose) what += '　位置記録モード（一般車なし）';
  return what;
}
