// LOBBY (SPEC 16.2): 公開／非公開 badge (the host toggles it: V / tap), the room code (large) and a share
// button, the players (slot colour, name, READY, host 👑, connection), the host's settings (course ←→,
// mode M, bosozoku B — guests only see them), READY [Space], START [Enter] (host) and 退出 [Esc]. The
// selected course's demo runs behind it. Buttons go through the handlers (= the keys of the state).
import { MP } from '../config/mp';
import { actionButton, el, modeBadge } from './dom';
import type { GameMode } from '../gameplay/GameMode';

export interface LobbyHandlers {
  ready(): void;
  start(): void;
  leave(): void;
  share(): void;
  course(delta: -1 | 1): void;
  mode(): void;
  bosozoku(): void;
  visibility(): void;
}

export interface LobbyPlayerView {
  slot: number;
  name: string;
  ready: boolean;
  host: boolean;
  connected: boolean;
  me: boolean;
}

export interface LobbyView {
  code: string;
  visibility: 'public' | 'private';
  isHost: boolean;
  players: LobbyPlayerView[];
  courseName: string;
  mode: GameMode;
  bosozoku: 'auto' | 'off';
  myReady: boolean;
  /** Why START is not possible (null = it is; guests: null). */
  startBlock: string | null;
  status: string | null;
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export class LobbyScreen {
  private readonly root: HTMLDivElement;
  private readonly badge: HTMLDivElement;
  private readonly codeEl: HTMLDivElement;
  private readonly rows: HTMLDivElement[] = [];
  private readonly courseEl: HTMLDivElement;
  private readonly modeEl: HTMLDivElement;
  private readonly bosoEl: HTMLDivElement;
  private readonly prevBtn: HTMLDivElement;
  private readonly nextBtn: HTMLDivElement;
  private readonly readyBtn: HTMLDivElement;
  private readonly startBtn: HTMLDivElement;
  private readonly statusEl: HTMLDivElement;
  private readonly helpEl: HTMLDivElement;
  private last = '';

  constructor(ui: HTMLElement, h: LobbyHandlers) {
    this.root = el(ui, 'lobby hidden');
    const box = el(this.root, 'lobby-box');
    const head = el(box, 'lobby-head');
    this.badge = actionButton(head, '', () => h.visibility(), 'lobby-badge');
    el(head, 'lobby-room-label', 'ROOM');
    this.codeEl = el(head, 'lobby-code mono');
    actionButton(head, '共有', () => h.share(), 'result-btn lobby-share');
    const list = el(box, 'lobby-players');
    for (let i = 0; i < MP.MP_MAX_PLAYERS; i++) this.rows.push(el(list, 'lobby-player'));
    const set = el(box, 'lobby-settings');
    const courseRow = el(set, 'lobby-row');
    el(courseRow, 'lobby-row-label', 'コース');
    this.prevBtn = actionButton(courseRow, '◀', () => h.course(-1), 'result-btn lobby-arrow');
    this.courseEl = el(courseRow, 'lobby-course');
    this.nextBtn = actionButton(courseRow, '▶', () => h.course(1), 'result-btn lobby-arrow');
    const modeRow = el(set, 'lobby-row');
    el(modeRow, 'lobby-row-label', 'モード <small>[M]</small>');
    this.modeEl = actionButton(modeRow, '', () => h.mode(), 'lobby-value');
    const bosoRow = el(set, 'lobby-row');
    el(bosoRow, 'lobby-row-label', '暴走族 <small>[B]</small>');
    this.bosoEl = actionButton(bosoRow, '', () => h.bosozoku(), 'lobby-value');
    const bar = el(box, 'result-actions lobby-actions');
    this.readyBtn = actionButton(bar, '', () => h.ready(), 'result-btn lobby-ready');
    this.startBtn = actionButton(bar, 'START <small>[Enter]</small>', () => h.start(), 'result-btn lobby-start');
    actionButton(bar, '退出 <small>[Esc]</small>', () => h.leave());
    this.statusEl = el(box, 'lobby-status');
    this.helpEl = el(box, 'lobby-help');
    // v1.7 (docs/SPEC_WEATHER_AND_REAR_VIEW.md 3.8): the weather is not synced
    el(box, 'lobby-help lobby-weather-note', '天候は各自の設定で表示されます');
    this.root.addEventListener('pointerdown', (e) => e.stopPropagation());
  }

  get open(): boolean {
    return !this.root.classList.contains('hidden');
  }

  show(): void {
    this.root.classList.remove('hidden');
  }

  hide(): void {
    this.root.classList.add('hidden');
  }

  render(v: LobbyView): void {
    const key = JSON.stringify(v);
    if (key === this.last) return;
    this.last = key;
    this.badge.textContent = v.visibility === 'public' ? '公開' : '非公開';
    this.badge.className = `lobby-badge ${v.visibility}${v.isHost ? ' host' : ''}`;
    this.codeEl.textContent = v.code;
    this.rows.forEach((row, i) => {
      const p = v.players.find((x) => x.slot === i);
      const color = MP.MP_SLOT_COLORS[i];
      if (!p) {
        row.className = 'lobby-player empty';
        row.innerHTML = `<span class="lobby-chip" style="background:${color}"></span><span class="lobby-pname">募集中…</span>`;
        return;
      }
      row.className = `lobby-player${p.me ? ' me' : ''}${p.connected ? '' : ' off'}`;
      const state = !p.connected ? '📶 切断' : p.host ? 'HOST' : p.ready ? 'READY' : '準備中';
      row.innerHTML =
        `<span class="lobby-chip" style="background:${color}"></span>` +
        `<span class="lobby-pname">${p.host ? '👑 ' : ''}${esc(p.name)}${p.me ? ' <small>(YOU)</small>' : ''}</span>` +
        `<span class="lobby-pstate${p.ready || p.host ? ' ok' : ''}">${state}</span>`;
    });
    this.courseEl.textContent = v.courseName;
    this.modeEl.innerHTML = modeBadge(v.mode);
    this.bosoEl.textContent = v.bosozoku === 'auto' ? 'あり（抽選）' : 'なし';
    for (const b of [this.prevBtn, this.nextBtn]) b.classList.toggle('hidden', !v.isHost);
    this.modeEl.classList.toggle('locked', !v.isHost);
    this.bosoEl.classList.toggle('locked', !v.isHost);
    this.readyBtn.classList.toggle('hidden', v.isHost);
    this.readyBtn.innerHTML = v.myReady ? '✓ READY <small>[Space]</small>' : 'READY <small>[Space]</small>';
    this.readyBtn.classList.toggle('on', v.myReady);
    this.startBtn.classList.toggle('hidden', !v.isHost);
    this.startBtn.classList.toggle('disabled', v.startBlock !== null);
    this.statusEl.textContent = v.status ?? v.startBlock ?? (v.isHost ? '' : v.myReady ? 'ホストの開始を待っています' : 'READY を押してください');
    this.helpEl.textContent = v.isHost ? '←→ コース　M モード　B 暴走族　V 公開／非公開　Enter START　Esc 退出' : 'Space READY　Esc 退出';
  }
}
