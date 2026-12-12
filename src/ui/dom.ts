// Small DOM helpers shared by the menu screens (title / course select / pause / settings / result).
import { MODE } from '../config/mode';
import type { GameMode } from '../gameplay/GameMode';

export function el<K extends keyof HTMLElementTagNameMap = 'div'>(
  parent: HTMLElement,
  cls: string,
  html = '',
  tag: K = 'div' as K,
): HTMLElementTagNameMap[K] {
  const d = document.createElement(tag);
  d.className = cls;
  d.innerHTML = html;
  parent.appendChild(d);
  return d;
}

/**
 * Tappable menu button. Not a <button>: it never takes focus, so Space / Enter never "click" it and
 * the keyboard stays with the game's own key handling.
 */
export function actionButton(parent: HTMLElement, html: string, onTap: () => void, cls = 'result-btn'): HTMLDivElement {
  const b = el(parent, cls, html);
  b.setAttribute('role', 'button');
  b.addEventListener('click', (e) => {
    e.preventDefault();
    onTap();
  });
  return b;
}

/** Game mode badge (`TIME ATTACK` / `SURVIVAL`, SPEC 12). */
export function modeBadge(mode: GameMode): string {
  return `<span class="mode-badge mode-${mode}">${MODE.LABEL[mode]}</span>`;
}

export const MEDAL_LABEL = { gold: 'GOLD', silver: 'SILVER', bronze: 'BRONZE' } as const;

/** Medal badge (`● GOLD`), empty string for none. */
export function medalBadge(medal: 'gold' | 'silver' | 'bronze' | null, withLabel = true): string {
  if (!medal) return '';
  return `<span class="medal medal-${medal}">●${withLabel ? ` ${MEDAL_LABEL[medal]}` : ''}</span>`;
}
