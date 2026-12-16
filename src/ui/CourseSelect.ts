// Course select (SPEC 9.5): one card per course (name, difficulty, length, PB, medal, plays),
// ← → / Enter, or tap a card (tap the selected card again to start). Mode tabs on top (SPEC 12):
// TIME ATTACK / SURVIVAL (HP), ↑ ↓ / M or tap; the cards show the records of the selected mode.
// v1.7 (docs/SPEC_WEATHER_AND_REAR_VIEW.md 3.6): weather tabs under the mode tabs (T or tap), shared by every
// course; the demo run behind previews it at once and each card shows its icon.
import { MODE } from '../config/mode';
import { WEATHER_ICON, WEATHER_TAB_LABEL, WEATHERS, type Weather } from '../config/weather';
import { GAME_MODES, type GameMode } from '../gameplay/GameMode';
import { actionButton, el, medalBadge } from './dom';
import { fmtTime } from './format';

export interface CourseCard {
  name: string;
  subtitle: string;
  difficulty: 1 | 2 | 3;
  /** e.g. `SPRINT 2.5 km` / `LAP 1.8 km`. */
  info: string;
  bestS: number | null;
  medal: 'gold' | 'silver' | 'bronze' | null;
  plays: number;
  /** Medal target times (s). */
  medals: { gold: number; silver: number; bronze: number };
  /** v1.8: the PB run can be replayed (▶ PB). */
  replay?: boolean;
}

export interface CourseSelectActions {
  /** A card was tapped. */
  pick(index: number): void;
  back(): void;
  settings(): void;
  /** v1.5: open the garage (skins). */
  garage(): void;
  /** A mode tab was tapped. */
  mode(mode: GameMode): void;
  /** v1.7: a weather tab was tapped. */
  weather?(w: Weather): void;
  /** v1.8: ▶ PB on a card (replay of that course's PB). */
  replay?(index: number): void;
}

export class CourseSelect {
  private root: HTMLDivElement;
  private cards: HTMLDivElement;
  private cardEls: HTMLDivElement[] = [];
  private tabs = new Map<GameMode, HTMLDivElement>();
  private weatherTabs = new Map<Weather, HTMLDivElement>();
  private weather: Weather = 'clear';
  private rankBtn: HTMLDivElement;
  /** Online ranking (SPEC 15.7): 🏆 on each card / [L]; null = online off (no buttons). */
  private onRanking: ((index: number) => void) | null = null;
  /** Fullscreen toggle slot (ui/FullscreenUi.ts): top right, out of the card / button flow. */
  readonly fsSlot: HTMLDivElement;
  selected = 0;

  constructor(
    ui: HTMLElement,
    private actions: CourseSelectActions,
  ) {
    this.root = el(ui, 'select-screen hidden');
    el(this.root, 'select-title', 'COURSE SELECT');
    this.fsSlot = el(this.root, 'fs-corner'); // not first / last child: the centring margins stay put
    const tabs = el(this.root, 'select-modes');
    for (const m of GAME_MODES) {
      this.tabs.set(m, actionButton(tabs, MODE.TAB_LABEL[m], () => this.actions.mode(m), `select-mode mode-${m}`));
    }
    const wtabs = el(this.root, 'select-weathers');
    for (const w of WEATHERS) {
      this.weatherTabs.set(w, actionButton(wtabs, WEATHER_TAB_LABEL[w], () => this.actions.weather?.(w), `select-weather weather-${w}`));
    }
    this.cards = el(this.root, 'select-cards');
    const bar = el(this.root, 'result-actions');
    actionButton(bar, '◀ タイトル <small>[Esc]</small>', () => this.actions.back());
    actionButton(bar, '⚙ 設定 <small>[O]</small>', () => this.actions.settings());
    actionButton(bar, '🚗 ガレージ <small>[C]</small>', () => this.actions.garage());
    this.rankBtn = actionButton(bar, '🏆 ランキング <small>[L]</small>', () => this.onRanking?.(this.selected), 'result-btn hidden');
    el(this.root, 'select-help', '← → で選択　↑ ↓ / M でモード切替　T で天候　Y で PB リプレイ　Enter / Space でスタート');
  }

  /** Show the ranking buttons (online on) or hide them (null). */
  setRanking(onTap: ((index: number) => void) | null): void {
    this.onRanking = onTap;
    this.rankBtn.classList.toggle('hidden', onTap === null);
  }

  show(cards: readonly CourseCard[], selected: number, mode: GameMode, weather: Weather = this.weather): void {
    for (const [m, tab] of this.tabs) tab.classList.toggle('sel', m === mode);
    this.setWeather(weather);
    this.cards.innerHTML = '';
    this.cardEls = cards.map((c, i) => {
      const card = el(this.cards, 'select-card');
      const stars = '★'.repeat(c.difficulty) + '<i>' + '★'.repeat(3 - c.difficulty) + '</i>';
      const pb = c.bestS === null ? '<span class="dim">—</span>' : fmtTime(c.bestS);
      const m = c.medals;
      card.innerHTML = `
        <div class="select-num mono">${i + 1}</div>
        <div class="select-name">${c.name}</div>
        <div class="select-subtitle">${c.subtitle}</div>
        <div class="select-stars">${stars}</div>
        <div class="select-info">${c.info}</div>
        <div class="select-pb"><span class="dim">PB</span> <b class="mono">${pb}</b> ${medalBadge(c.medal, false)}</div>
        <div class="select-medals mono"><span class="medal-gold">●</span>${fmtTime(m.gold)} <span class="medal-silver">●</span>${fmtTime(m.silver)} <span class="medal-bronze">●</span>${fmtTime(m.bronze)}</div>
        <div class="select-plays dim">PLAYS ${c.plays}</div>
        <div class="select-weather-icon">${WEATHER_ICON[weather]}</div>`;
      if (this.onRanking) {
        const trophy = actionButton(card, '🏆', () => this.onRanking?.(i), 'select-trophy');
        trophy.title = 'ランキング [L]';
        trophy.addEventListener('click', (e) => e.stopPropagation()); // not a card pick
      }
      if (c.replay && this.actions.replay) {
        const play = actionButton(card, '▶ PB', () => this.actions.replay?.(i), 'select-replay');
        play.title = 'PB のリプレイ [Y]';
        play.addEventListener('click', (e) => e.stopPropagation()); // not a card pick
      }
      card.addEventListener('click', (e) => {
        e.preventDefault();
        this.actions.pick(i);
      });
      return card;
    });
    this.select(selected);
    this.root.classList.remove('hidden');
  }

  /** v1.7: the selected weather tab and the cards' icons (no rebuild). */
  setWeather(w: Weather): void {
    this.weather = w;
    for (const [k, tab] of this.weatherTabs) tab.classList.toggle('sel', k === w);
    for (const icon of this.cards.querySelectorAll('.select-weather-icon')) icon.textContent = WEATHER_ICON[w];
  }

  select(i: number): void {
    const n = this.cardEls.length;
    if (n === 0) return;
    this.selected = ((i % n) + n) % n;
    this.cardEls.forEach((c, k) => c.classList.toggle('sel', k === this.selected));
  }

  hide(): void {
    this.root.classList.add('hidden');
  }
}
