// Centre popups (SPEC 9.3): NEAR MISS! / CLOSE CALL!! ×n, MINI / SUPER / ULTRA TURBO, BOOST!.
// At most POPUP_MAX stacked slightly above the centre; each lives POPUP_TIME (pop in, hold, float up
// while fading — the CSS animation does the motion, this class only adds / removes nodes).
import { HUD_FX } from '../config/hud';

export type PopupKind = 'near' | 'close' | 'mt1' | 'mt2' | 'mt3' | 'gate' | 'land' | 'damage';

interface Item {
  el: HTMLDivElement;
  age: number;
}

export class Popups {
  private root: HTMLDivElement;
  private items: Item[] = [];

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'popups';
    parent.appendChild(this.root);
  }

  push(text: string, kind: PopupKind): void {
    while (this.items.length >= HUD_FX.POPUP_MAX) this.items.shift()!.el.remove();
    const el = document.createElement('div');
    el.className = `popup popup-${kind}`;
    el.style.animationDuration = `${HUD_FX.POPUP_TIME}s`;
    el.textContent = text;
    this.root.appendChild(el);
    this.items.push({ el, age: 0 });
  }

  /** realDt: seconds of wall-clock time. */
  update(realDt: number): void {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      it.age += realDt;
      if (it.age >= HUD_FX.POPUP_TIME) {
        it.el.remove();
        this.items.splice(i, 1);
      }
    }
  }

  clear(): void {
    for (const it of this.items) it.el.remove();
    this.items.length = 0;
  }
}
