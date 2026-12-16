// Share image of a result (1200×630 PNG): the 3D frame behind the same dark panel as the result screen,
// the time as the largest text, NEW RECORD / delta / medal, up to 3 highlights, date, player name, site URL.
import { MODE } from '../config/mode';
import { SHARE } from '../config/share';
import { MEDAL_LABEL } from './dom';
import { deltaClass, fmtDelta, fmtTime } from './format';
import { fmtShareDate, shareHighlights, type ShareResult } from './shareText';

export interface ShareImageInput extends ShareResult {
  /** Difference to the previous best (null = first clear / DNF). */
  deltaS: number | null;
  date: Date;
}

// same colours / fonts as styles.css (.result, --good / --bad / --gold / --boost, .medal-*, .mode-badge)
const SANS = "'Segoe UI', 'Hiragino Sans', 'Yu Gothic UI', system-ui, sans-serif";
const MONO = "'Consolas', 'SFMono-Regular', 'Menlo', monospace";
const COLOR = {
  text: '#ffffff',
  good: '#3ddc84',
  bad: '#ff4d4d',
  gold: '#ffd400',
  boost: '#33e6ff',
  medal: { gold: '#ffd400', silver: '#d6dde6', bronze: '#d9894a' },
  badge: { timeattack: 'rgba(40, 150, 230, 0.85)', survival: 'rgba(220, 60, 50, 0.85)' },
  bg: '#101622',
} as const;

const font = (size: number, weight = 700, family = SANS, italic = false) =>
  `${italic ? 'italic ' : ''}${weight} ${Math.round(size)}px ${family}`;

/** Sets `ctx.font` to the largest size ≤ size (≥ MIN_FIT × size) at which `text` fits `maxW`. */
function fitFont(ctx: CanvasRenderingContext2D, text: string, size: number, maxW: number, make: (s: number) => string): number {
  ctx.font = make(size);
  const w = ctx.measureText(text).width;
  if (w <= maxW) return w;
  const s = Math.max(size * SHARE.IMAGE.MIN_FIT, (size * maxW) / w);
  ctx.font = make(s);
  return Math.min(maxW, ctx.measureText(text).width);
}

/** Draws `bg` scaled to cover the image (centred). */
function drawCover(ctx: CanvasRenderingContext2D, bg: CanvasImageSource & { width: number; height: number }, W: number, H: number): void {
  const s = Math.max(W / bg.width, H / bg.height);
  const w = bg.width * s;
  const h = bg.height * s;
  ctx.drawImage(bg, (W - w) / 2, (H - h) / 2, w, h);
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** A row of coloured text pieces, centred on cx (each piece fitted as one line when too wide). */
function drawRow(
  ctx: CanvasRenderingContext2D,
  pieces: { text: string; color: string; font: (s: number) => string }[],
  cx: number,
  y: number,
  size: number,
  gap: number,
  maxW: number,
): void {
  if (!pieces.length) return;
  const widths = pieces.map((p) => {
    ctx.font = p.font(size);
    return ctx.measureText(p.text).width;
  });
  const total = widths.reduce((a, b) => a + b, 0) + gap * (pieces.length - 1);
  const k = Math.max(SHARE.IMAGE.MIN_FIT, Math.min(1, maxW / total));
  let x = cx - (total * k) / 2;
  ctx.textAlign = 'left';
  pieces.forEach((p, i) => {
    ctx.font = p.font(size * k);
    ctx.fillStyle = p.color;
    ctx.fillText(p.text, x, y);
    x += (widths[i] + gap) * k;
  });
}

/**
 * The `HIGHWAY` + `DRIFT ATTACK` logo (title screen style), top-left at (x, y): small / big line sizes (px).
 * Shared with the photo watermark (v1.8). Leaves ctx.textAlign 'left' and the glow shadow set.
 */
export function drawLogo(ctx: CanvasRenderingContext2D, x: number, y: number, small: number, big: number): void {
  ctx.shadowColor = 'rgba(0, 0, 0, 0.6)';
  ctx.shadowBlur = Math.max(2, small * 0.25);
  ctx.shadowOffsetY = Math.max(1, small / 12);
  ctx.textAlign = 'left';
  ctx.fillStyle = COLOR.text;
  ctx.font = font(small, 900, SANS, true);
  ctx.fillText('HIGHWAY', x, y + small);
  ctx.fillStyle = COLOR.boost;
  ctx.shadowColor = 'rgba(51, 230, 255, 0.55)';
  ctx.shadowBlur = Math.max(4, big * 0.4);
  ctx.shadowOffsetY = 0;
  ctx.font = font(big, 900, SANS, true);
  ctx.fillText('DRIFT ATTACK', x, y + small + big * 0.95);
}

/** Draws the share image on a W×H canvas context. `bg`: the 3D frame (null = plain dark background). */
export function drawShareImage(
  ctx: CanvasRenderingContext2D,
  r: ShareImageInput,
  bg: (CanvasImageSource & { width: number; height: number }) | null,
): void {
  const I = SHARE.IMAGE;
  const { W, H } = I;
  const cx = W / 2;
  ctx.save();
  ctx.fillStyle = COLOR.bg;
  ctx.fillRect(0, 0, W, H);
  if (bg && bg.width > 0 && bg.height > 0) drawCover(ctx, bg, W, H);
  // veil: darker at the top (logo) and bottom (URL), like the title screen gradient
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, 'rgba(6, 10, 20, 0.75)');
  g.addColorStop(0.3, `rgba(6, 10, 20, ${I.VEIL})`);
  g.addColorStop(0.75, `rgba(6, 10, 20, ${I.VEIL})`);
  g.addColorStop(1, 'rgba(6, 10, 20, 0.8)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.textBaseline = 'alphabetic';

  // logo (title screen style)
  drawLogo(ctx, I.LOGO.X, I.LOGO.Y, I.LOGO.SMALL, I.LOGO.BIG);

  // date / player (top right)
  ctx.shadowColor = 'rgba(0, 0, 0, 0.6)';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 2;
  ctx.textAlign = 'right';
  ctx.fillStyle = COLOR.text;
  const name = r.playerName || SHARE.DEFAULT_PLAYER;
  fitFont(ctx, name, I.META.SIZE + 4, I.META.MAX_W, (s) => font(s, 800));
  ctx.fillText(name, I.META.RIGHT, I.META.Y);
  ctx.globalAlpha = 0.8;
  ctx.font = font(I.META.SIZE, 600, MONO);
  ctx.fillText(fmtShareDate(r.date), I.META.RIGHT, I.META.Y + I.META.SIZE + 10);
  ctx.globalAlpha = 1;

  // panel
  ctx.shadowColor = 'rgba(0, 0, 0, 0.4)';
  ctx.shadowBlur = 40;
  ctx.shadowOffsetY = 10;
  roundRect(ctx, I.PANEL.X, I.PANEL.Y, I.PANEL.W, I.PANEL.H, I.PANEL.R);
  ctx.fillStyle = I.PANEL.FILL;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;

  // course name + mode badge
  ctx.fillStyle = COLOR.text;
  ctx.globalAlpha = 0.9;
  const courseW = fitFont(ctx, r.courseName, I.COURSE.SIZE, I.COURSE.MAX_W, (s) => font(s, 700));
  ctx.globalAlpha = 1;
  const B = I.BADGE;
  let badgeW = 0;
  const label = r.mode ? MODE.LABEL[r.mode] : '';
  const courseFont = ctx.font;
  if (label) {
    ctx.font = font(B.SIZE, 900);
    badgeW = ctx.measureText(label).width + B.PAD_X * 2;
  }
  const rowW = courseW + (label ? B.GAP + badgeW : 0);
  const x0 = cx - rowW / 2;
  ctx.textAlign = 'left';
  ctx.font = courseFont;
  ctx.globalAlpha = 0.9;
  ctx.fillText(r.courseName, x0, I.COURSE.Y);
  ctx.globalAlpha = 1;
  if (label && r.mode) {
    const bx = x0 + courseW + B.GAP;
    const by = I.COURSE.Y - B.H + 5;
    roundRect(ctx, bx, by, badgeW, B.H, 5);
    ctx.fillStyle = COLOR.badge[r.mode];
    ctx.fill();
    ctx.fillStyle = COLOR.text;
    ctx.font = font(B.SIZE, 900);
    ctx.fillText(label, bx + B.PAD_X, by + B.H / 2 + B.SIZE * 0.36);
  }

  // time (the largest text)
  const time = r.dnf ? 'DNF' : fmtTime(r.timeS);
  ctx.textAlign = 'center';
  ctx.fillStyle = r.dnf ? COLOR.bad : COLOR.text;
  fitFont(ctx, time, I.TIME.SIZE, I.TIME.MAX_W, (s) => font(s, 800, MONO));
  ctx.fillText(time, cx, I.TIME.Y);

  // NEW RECORD! (delta) ● GOLD
  const line: { text: string; color: string; font: (s: number) => string }[] = [];
  if (r.newRecord) line.push({ text: 'NEW RECORD!', color: COLOR.gold, font: (s) => font(s, 900, SANS, true) });
  if (r.deltaS !== null) {
    const c = deltaClass(r.deltaS);
    line.push({ text: `(${fmtDelta(r.deltaS)})`, color: c === 'good' ? COLOR.good : c === 'bad' ? COLOR.bad : COLOR.text, font: (s) => font(s * 0.9, 700, MONO) });
  }
  if (r.medal && !r.dnf) line.push({ text: `● ${MEDAL_LABEL[r.medal]}`, color: COLOR.medal[r.medal], font: (s) => font(s * 0.9, 800) });
  drawRow(ctx, line, cx, I.LINE.Y, I.LINE.SIZE, I.LINE.GAP, I.LINE.MAX_W);

  // highlights (the medal is already on the line above)
  const hl = shareHighlights({ ...r, medal: null }, 3);
  if (hl.length) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.fillRect(I.PANEL.X + 60, I.DIVIDER_Y, I.PANEL.W - 120, 1.5);
    drawRow(
      ctx,
      hl.map((t) => ({ text: t, color: COLOR.text, font: (s: number) => font(s, 700) })),
      cx,
      I.STATS.Y,
      I.STATS.SIZE,
      I.STATS.GAP,
      I.STATS.MAX_W,
    );
  }

  // site URL (bottom right)
  ctx.shadowColor = 'rgba(0, 0, 0, 0.6)';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 2;
  ctx.textAlign = 'right';
  ctx.fillStyle = COLOR.text;
  ctx.globalAlpha = 0.9;
  ctx.font = font(I.URL.SIZE, 700);
  ctx.fillText(`▶ ${SHARE.SITE_LABEL}`, I.URL.RIGHT, I.URL.Y);
  ctx.restore();
}

/** Renders the share image to a PNG blob (null when the canvas is unavailable). */
export function renderShareImage(r: ShareImageInput, bg: (CanvasImageSource & { width: number; height: number }) | null): Promise<Blob | null> {
  const c = document.createElement('canvas');
  c.width = SHARE.IMAGE.W;
  c.height = SHARE.IMAGE.H;
  const ctx = c.getContext('2d');
  if (!ctx) return Promise.resolve(null);
  drawShareImage(ctx, r, bg);
  return new Promise((res) => c.toBlob((b) => res(b), 'image/png'));
}
