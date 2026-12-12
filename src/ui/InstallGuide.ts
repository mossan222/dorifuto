// iOS "add to home screen" guide (SPEC 14.7): ① share (□↑) → ②「ホーム画面に追加」→ ③「追加」.
// Other iOS browsers get "open in Safari". While open it swallows the keyboard (Esc / Enter close it).
import { actionButton, el } from './dom';

const SHARE_ICON =
  '<svg class="guide-share" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12M7.5 7.5 12 3l4.5 4.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M8 10H6v10h12V10h-2" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>';

export class InstallGuide {
  private root: HTMLDivElement;
  private body: HTMLDivElement;
  private onKey = (e: KeyboardEvent) => {
    // capture on document: the game's window listener never sees the key
    e.stopPropagation();
    e.preventDefault();
    if (e.code === 'Escape' || e.code === 'Enter' || e.code === 'Space' || e.code === 'NumpadEnter') this.close();
  };

  constructor(ui: HTMLElement) {
    this.root = el(ui, 'menu-screen install-guide hidden');
    const box = el(this.root, 'menu-box guide-box');
    el(box, 'menu-title', 'INSTALL');
    this.body = el(box, 'guide-body');
    const bar = el(box, 'result-actions');
    actionButton(bar, '閉じる <small>[Esc]</small>', () => this.close());
    // a tap on the dim background closes too (taps never fall through to the title)
    this.root.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.target === this.root) this.close();
    });
  }

  get isOpen(): boolean {
    return !this.root.classList.contains('hidden');
  }

  open(mode: 'ios-guide' | 'ios-safari-only'): void {
    this.body.innerHTML =
      mode === 'ios-guide'
        ? `<div class="guide-lead">ホーム画面に追加すると、全画面のアプリとして遊べます</div>
<ol class="guide-steps">
<li><span class="guide-num">1</span><span>画面下（iPad は右上）の<b>共有ボタン</b> ${SHARE_ICON} をタップ</span></li>
<li><span class="guide-num">2</span><span>メニューから<b>「ホーム画面に追加」</b>を選ぶ</span></li>
<li><span class="guide-num">3</span><span>右上の<b>「追加」</b>をタップ</span></li>
</ol>`
        : `<div class="guide-lead"><b>Safari で開いてから</b>ホーム画面に追加してください</div>
<div class="guide-note">この画面のアドレスをコピーして Safari に貼り付けて開き、共有ボタン ${SHARE_ICON} →「ホーム画面に追加」</div>`;
    if (!this.isOpen) document.addEventListener('keydown', this.onKey, true);
    this.root.classList.remove('hidden');
  }

  close(): void {
    if (!this.isOpen) return;
    document.removeEventListener('keydown', this.onKey, true);
    this.root.classList.add('hidden');
  }
}
