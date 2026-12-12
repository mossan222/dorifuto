// Update flow (SPEC 14.6): a pure state machine. Inputs: "a new SW is waiting", the screen the game is on,
// the user's buttons. Output: what the update UI shows (nothing / toast / badge). No DOM here.
import { PWA } from '../config/pwa';

export type UpdatePhase = 'idle' | 'available' | 'deferred' | 'applying';
export type UpdateView = 'none' | 'toast' | 'badge';
/** `menu`: the toast may show (TITLE / COURSE_SELECT / RESULT / LOBBY); `busy`: hold it (driving, paused, match). */
export type UpdateScreen = 'menu' | 'busy';

const MENU_STATES = new Set(['title', 'courseSelect', 'result', 'lobby']);

/** Screen class of a game state; anything during an online match is `busy`. */
export function updateScreenOf(state: string | null, inMatch = false): UpdateScreen {
  return !inMatch && state !== null && MENU_STATES.has(state) ? 'menu' : 'busy';
}

export class UpdateFlow {
  phase: UpdatePhase = 'idle';
  /** New version label (from the waiting SW), shown in the toast. */
  nextVersion: string | null = null;
  private screen: UpdateScreen = 'busy';
  /** The toast shrank to the badge (timeout) without a choice. */
  private collapsed = false;
  private lastCheck = Number.NEGATIVE_INFINITY;

  constructor(private readonly checkInterval: number = PWA.UPDATE_CHECK_INTERVAL_MS) {}

  /** A new SW finished installing and waits. */
  waiting(version: string | null = null): void {
    if (version) this.nextVersion = version;
    if (this.phase === 'idle') {
      this.phase = 'available';
      this.collapsed = false;
    }
  }

  setScreen(s: UpdateScreen): void {
    this.screen = s;
  }

  /** The toast timed out: keep it as the badge (still `available`). */
  collapse(): void {
    if (this.phase === 'available') this.collapsed = true;
  }

  /** [あとで]: no toast again this session, the badge stays. */
  later(): void {
    if (this.phase === 'available') this.phase = 'deferred';
  }

  /** [更新して再起動] (toast or badge). True when the caller should tell the SW to skip waiting. */
  apply(): boolean {
    if (this.phase !== 'available' && this.phase !== 'deferred') return false;
    this.phase = 'applying';
    return true;
  }

  get view(): UpdateView {
    if (this.screen !== 'menu') return 'none';
    if (this.phase === 'available') return this.collapsed ? 'badge' : 'toast';
    if (this.phase === 'deferred') return 'badge';
    return 'none';
  }

  /** registration.update() due (start-up, then on TITLE / COURSE_SELECT at most every interval). */
  checkDue(now: number): boolean {
    if (now - this.lastCheck < this.checkInterval) return false;
    this.lastCheck = now;
    return true;
  }
}
