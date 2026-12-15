// Garage (SPEC_DRIFT_AND_SKINS 3.8): skin select over the course-select demo run. A compact bottom panel
// (title, a horizontally scrolling card row, one info line, buttons) so the demo car above stays visible
// and phones in landscape (360–430 px high) never clip it. The focused skin is previewed on the demo car
// at once (a locked one as a dark silhouette). Keys: ← → focus, Enter / Space equip, Esc / C close.
// Tap a card to focus it, tap it again to equip. Also the unlock toast (start-up / goal).
import { SKIN_UI, type SkinId } from '../config/skins';
import type { Input } from '../core/Input';
import { actionButton, el } from './dom';
import { fmtTime } from './format';

export interface GarageItem {
  id: SkinId;
  name: string;
  description: string;
  locked: boolean;
  /** Unlock condition, e.g. `BAYSIDE HIGHWAY / TIME ATTACK 0:55.00 以下` (null = from the start). */
  condition: string | null;
  /** Own PB toward the condition, e.g. `PB 0:56.31（あと 1.31 秒）` (null = no condition). */
  progress: string | null;
}

export interface GarageActions {
  /** The focused skin changed (preview it on the demo car). */
  preview(id: SkinId, locked: boolean): void;
  /** Equip an unlocked skin. */
  equip(id: SkinId): void;
  /** The garage closed. */
  closed(): void;
}

/** Unlock condition text of a PB rule. */
export function unlockConditionText(courseName: string, modeLabel: string, maxMs: number): string {
  return `${courseName} / ${modeLabel} ${fmtTime(maxMs / 1000)} 以下`;
}

/** The player's PB against a target: `PB —` without one, else the PB and the time still to find. */
export function unlockProgressText(bestMs: number | null, maxMs: number): string {
  if (bestMs === null) return 'PB —';
  const pb = `PB ${fmtTime(bestMs / 1000)}`;
  return bestMs <= maxMs ? `${pb}（達成）` : `${pb}（あと ${((bestMs - maxMs) / 1000).toFixed(2)} 秒）`;
}

export class GarageScreen {
  private root: HTMLDivElement;
  private cards: HTMLDivElement;
  private info: HTMLDivElement;
  private equipBtn: HTMLDivElement;
  private cardEls: HTMLDivElement[] = [];
  private items: GarageItem[] = [];
  private selectedId: SkinId = 'default';
  private cur = 0;
  private toastEl: HTMLDivElement;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  open = false;

  constructor(
    ui: HTMLElement,
    private actions: GarageActions,
  ) {
    this.root = el(ui, 'garage-screen hidden');
    const box = el(this.root, 'garage-box');
    el(box, 'garage-title', 'GARAGE');
    this.cards = el(box, 'garage-cards');
    this.info = el(box, 'garage-info');
    const bar = el(box, 'result-actions garage-actions');
    this.equipBtn = actionButton(bar, '装備する <small>[Enter]</small>', () => this.equip(this.cur));
    actionButton(bar, '戻る <small>[Esc]</small>', () => this.close());
    this.toastEl = el(ui, 'skin-toast hidden');
  }

  /** Open with these skins, the equipped one focused. */
  show(items: readonly GarageItem[], selected: SkinId): void {
    this.items = [...items];
    this.selectedId = selected;
    this.cards.innerHTML = '';
    this.cardEls = this.items.map((it, i) => {
      const card = el(this.cards, `garage-card${it.locked ? ' locked' : ''}`);
      card.innerHTML = `
        <div class="garage-card-name">${it.locked ? '🔒 ' : ''}${it.name}</div>
        <div class="garage-card-sub"></div>`;
      card.addEventListener('click', (e) => {
        e.preventDefault();
        if (i === this.cur) this.equip(i);
        else this.focus(i);
      });
      return card;
    });
    this.open = true;
    this.root.classList.remove('hidden');
    this.focus(Math.max(0, this.items.findIndex((it) => it.id === selected)));
  }

  close(): void {
    if (!this.open) return;
    this.open = false;
    this.root.classList.add('hidden');
    this.actions.closed();
  }

  /** Keyboard while open (the caller then drops this frame's key presses). */
  handle(input: Input): void {
    if (input.wasPressed('Escape') || input.wasPressed('KeyC')) {
      this.close();
      return;
    }
    if (input.wasPressed('ArrowLeft') || input.wasPressed('KeyA')) this.focus(this.cur - 1);
    if (input.wasPressed('ArrowRight') || input.wasPressed('KeyD')) this.focus(this.cur + 1);
    if (input.wasPressed('Enter') || input.wasPressed('NumpadEnter') || input.wasPressed('Space')) this.equip(this.cur);
  }

  /** The unlock toast (a few seconds, top centre). */
  toast(names: readonly string[]): void {
    if (!names.length) return;
    this.toastEl.innerHTML = `🔓 NEW SKIN — <b>${names.join(' / ')}</b><br><small>コース選択の「ガレージ」で装備できます</small>`;
    this.toastEl.classList.remove('hidden');
    if (this.toastTimer !== null) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toastTimer = null;
      this.toastEl.classList.add('hidden');
    }, SKIN_UI.TOAST_MS);
  }

  private focus(i: number): void {
    const n = this.items.length;
    if (!n) return;
    this.cur = ((i % n) + n) % n;
    const it = this.items[this.cur];
    this.cardEls.forEach((c, k) => {
      c.classList.toggle('sel', k === this.cur);
      const eq = this.items[k].id === this.selectedId;
      c.classList.toggle('equipped', eq);
      const sub = c.querySelector('.garage-card-sub');
      if (sub) sub.textContent = this.items[k].locked ? 'LOCKED' : eq ? 'EQUIPPED' : 'UNLOCKED';
    });
    this.cardEls[this.cur].scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    const cond = it.condition ? `<div class="garage-cond">🔒 解禁条件: ${it.condition}　<span class="mono">${it.progress ?? ''}</span></div>` : '';
    this.info.innerHTML = `<div class="garage-desc"><b>${it.name}</b>　${it.description}</div>${it.locked ? cond : ''}`;
    this.equipBtn.classList.toggle('disabled', it.locked || it.id === this.selectedId);
    this.actions.preview(it.id, it.locked);
  }

  private equip(i: number): void {
    const it = this.items[i];
    if (!it || it.locked) return;
    this.selectedId = it.id;
    this.actions.equip(it.id);
    this.focus(i);
  }
}
