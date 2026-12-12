// Update toast (SPEC 14.6): bottom right on menu screens. 「新しいバージョンがあります（v0.2.1）
// [更新して再起動] [あとで]」; shrinks to a small badge after PWA.TOAST_COLLAPSE_MS. Tapping the badge updates.
import { PWA } from '../config/pwa';
import type { UpdateView } from '../pwa/UpdateFlow';
import { actionButton, el } from './dom';

export interface UpdateToastHandlers {
  update(): void;
  later(): void;
  /** The toast timed out (shrink to the badge). */
  collapse(): void;
}

export class UpdateToast {
  private toast: HTMLDivElement;
  private msg: HTMLDivElement;
  private badge: HTMLDivElement;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(ui: HTMLElement, private h: UpdateToastHandlers) {
    this.toast = el(ui, 'update-toast hidden');
    this.msg = el(this.toast, 'update-msg');
    const bar = el(this.toast, 'update-actions');
    actionButton(bar, '更新して再起動', () => h.update(), 'update-btn primary');
    actionButton(bar, 'あとで', () => h.later(), 'update-btn');
    this.badge = actionButton(ui, '⟳ 更新', () => h.update(), 'update-badge hidden');
    this.badge.title = '新しいバージョンに更新して再起動';
  }

  render(view: UpdateView, version: string | null): void {
    this.msg.textContent = `新しいバージョンがあります${version ? `（${version}）` : ''}`;
    this.toast.classList.toggle('hidden', view !== 'toast');
    this.badge.classList.toggle('hidden', view !== 'badge');
    if (view === 'toast' && this.timer === null) {
      this.timer = setTimeout(() => {
        this.timer = null;
        this.h.collapse();
      }, PWA.TOAST_COLLAPSE_MS);
    } else if (view !== 'toast' && this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
