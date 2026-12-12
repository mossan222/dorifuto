// Room race HUD (SPEC 16.8, v1.3): top right (the ghost difference's place — no ghost in a room race) a
// large `2nd / 4` and the mini list of everyone (colour, name, `+42m` / goal `−1.20`, state icon 🏁 💥 ⬇ 📶),
// the others' markers on the progress bar in their slot colours, and toasts for the others' ends
// (`KAZE FINISHED 0:48.20` / `drift_king CRASHED`, MP_TOAST_TIME). The own car / row is red like the car.
import { MP } from '../config/mp';
import type { MpHudRow, MpHudSink, MpToast } from '../online/mp/MpSession';
import type { StandingStatus } from '../online/mp/Standings';
import { el } from './dom';
import { fmtDelta, fmtTime } from './format';
import type { Hud } from './Hud';

export const OWN_COLOR = '#ff4d3d';

export const STATUS_ICON: Record<StandingStatus, string> = {
  running: '',
  goal: '🏁',
  crash: '💥',
  courseOut: '⬇',
  retired: '🏳',
  dnf: '⏱',
  disconnected: '📶',
};

const TOAST_TEXT: Record<StandingStatus, string> = {
  running: '',
  goal: 'FINISHED',
  crash: 'CRASHED',
  courseOut: 'COURSE OUT',
  retired: 'RETIRED',
  dnf: 'TIME UP',
  disconnected: '切断',
};

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export function ordinal(n: number): string {
  const t = n % 100;
  if (t >= 11 && t <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
}

export const slotColor = (slot: number, me: boolean): string => (me ? OWN_COLOR : MP.MP_SLOT_COLORS[slot % MP.MP_SLOT_COLORS.length]);

/** The gap column of a row relative to the own one (SPEC 16.8). */
export function gapText(r: MpHudRow, me: MpHudRow | undefined): string {
  if (r.me) return '';
  if (r.status === 'goal' && r.timeMs !== null) {
    return me?.status === 'goal' && me.timeMs !== null ? fmtDelta((r.timeMs - me.timeMs) / 1000) : fmtTime(r.timeMs / 1000);
  }
  if (r.status !== 'running' || !me) return '';
  const d = Math.round(r.sU - me.sU);
  return `${d >= 0 ? '+' : '−'}${Math.abs(d)}m`;
}

interface Toast {
  el: HTMLDivElement;
  left: number;
}

export class MpHud implements MpHudSink {
  private readonly root: HTMLDivElement;
  private readonly rankEl: HTMLDivElement;
  private readonly listEl: HTMLDivElement;
  private readonly toastEl: HTMLDivElement;
  private readonly toasts: Toast[] = [];
  private listTimer = 0;
  private lastRank = '';
  private lastList = '';
  private readonly marks: Array<{ frac: number; color: string }> = [];

  constructor(private readonly hud: Hud) {
    const layer = hud.mpLayer;
    layer.replaceChildren();
    layer.classList.remove('hidden');
    this.root = el(layer, 'mp-hud');
    this.rankEl = el(this.root, 'mp-rank mono');
    this.listEl = el(this.root, 'mp-list');
    this.toastEl = el(layer, 'mp-toasts');
  }

  update(rows: readonly MpHudRow[], realDt: number): void {
    const me = rows.find((r) => r.me);
    const rank = me ? `${ordinal(me.rank)}<small> / ${rows.length}</small>` : '';
    if (rank !== this.lastRank) {
      this.rankEl.innerHTML = rank;
      this.lastRank = rank;
    }
    for (let i = this.toasts.length - 1; i >= 0; i--) {
      const t = this.toasts[i];
      t.left -= realDt;
      if (t.left <= 0) {
        t.el.remove();
        this.toasts.splice(i, 1);
      }
    }
    this.listTimer -= realDt;
    if (this.listTimer > 0) return;
    this.listTimer = 1 / MP.MP_LIST_HZ;
    const html = rows
      .map((r) => {
        const icon = STATUS_ICON[r.status];
        return (
          `<div class="mp-row${r.me ? ' me' : ''}${r.status === 'disconnected' ? ' off' : ''}">` +
          `<span class="mp-pos">${r.rank}</span><span class="lobby-chip" style="background:${slotColor(r.slot, r.me)}"></span>` +
          `<span class="mp-name">${esc(r.name)}</span><span class="mp-gap mono">${gapText(r, me)}</span><span class="mp-icon">${icon}</span></div>`
        );
      })
      .join('');
    if (html !== this.lastList) {
      this.listEl.innerHTML = html;
      this.lastList = html;
    }
    this.marks.length = 0;
    for (const r of rows) if (!r.me && r.status !== 'disconnected') this.marks.push({ frac: r.frac, color: slotColor(r.slot, false) });
    this.hud.setProgressMarkers(this.marks);
  }

  toast(t: MpToast): void {
    const time = t.outcome === 'goal' && t.timeMs !== null ? ` ${fmtTime(t.timeMs / 1000)}` : '';
    const d = el(this.toastEl, `mp-toast ${t.outcome}`);
    d.innerHTML = `<span class="lobby-chip" style="background:${slotColor(t.slot, false)}"></span>${esc(t.name)} <b>${TOAST_TEXT[t.outcome]}</b>${time}`;
    this.toasts.push({ el: d, left: MP.MP_TOAST_TIME });
    while (this.toasts.length > 3) this.toasts.shift()!.el.remove();
  }

  dispose(): void {
    this.hud.mpLayer.replaceChildren();
    this.hud.mpLayer.classList.add('hidden');
    this.hud.setProgressMarkers(null);
  }
}
