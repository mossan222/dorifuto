// Wires the PWA pieces to the game (SPEC 14.5–14.8): version labels, the install button / iOS guide,
// SW registration and the update toast (shown on menu screens only). Called once from main.ts.
import { PWA } from '../config/pwa';
import type { Game } from '../core/Game';
import { InstallGuide } from '../ui/InstallGuide';
import { UpdateToast } from '../ui/UpdateToast';
import { installLabel, shouldAutoGuide, type InstallController } from './install';
import { applyUpdate, checkForUpdate, registerSW } from './registerSW';
import { UpdateFlow, updateScreenOf } from './UpdateFlow';
import { VERSION_LABEL } from './version';

function readNum(key: string): number {
  try {
    return Number(localStorage.getItem(key)) || 0;
  } catch {
    return 0;
  }
}

function write(key: string, v: string): void {
  try {
    localStorage.setItem(key, v);
  } catch {
    /* ignore */
  }
}

export function setupPwa(game: Game, ui: HTMLElement, install: InstallController): void {
  game.titleScreen.setVersion(VERSION_LABEL);
  game.settingsMenu.setVersion(VERSION_LABEL);

  // ---- install (SPEC 14.7) ----
  const guide = new InstallGuide(ui);
  const onInstall = () => {
    const m = install.mode;
    if (m === 'prompt') void install.prompt();
    else if (m === 'ios-guide' || m === 'ios-safari-only') guide.open(m);
  };
  const refreshInstall = () => {
    const label = installLabel(install.mode);
    game.titleScreen.setInstall(label, onInstall);
    game.settingsMenu.setInstall(label, onInstall);
  };
  install.onChange(refreshInstall);
  refreshInstall();
  install.lockLandscape();

  // ---- update (SPEC 14.5 / 14.6) ----
  const flow = new UpdateFlow();
  let reg: ServiceWorkerRegistration | null = null;
  const render = () => toast.render(flow.view, flow.nextVersion);
  const toast = new UpdateToast(ui, {
    update: () => {
      if (flow.apply()) {
        render();
        applyUpdate(reg);
      }
    },
    later: () => {
      flow.later();
      render();
    },
    collapse: () => {
      flow.collapse();
      render();
    },
  });
  void registerSW({
    onWaiting: (v) => {
      flow.waiting(v);
      render();
    },
  }).then((r) => {
    reg = r;
    flow.checkDue(performance.now()); // registerSW already checked once
  });

  const onState = (st: string) => {
    flow.setScreen(updateScreenOf(st));
    render();
    if (st === 'title' || st === 'courseSelect') {
      if (reg && flow.checkDue(performance.now())) checkForUpdate(reg);
    }
    if (st === 'title') {
      const views = readNum(PWA.TITLE_VIEWS_KEY) + 1;
      write(PWA.TITLE_VIEWS_KEY, String(views));
      let shown = false;
      try {
        shown = localStorage.getItem(PWA.GUIDE_SHOWN_KEY) === '1';
      } catch {
        shown = true; // no storage: never auto-open
      }
      if (shouldAutoGuide(install.mode, views, shown)) {
        write(PWA.GUIDE_SHOWN_KEY, '1');
        guide.open('ios-guide');
      }
    } else if (st === 'ready' || st === 'playing') {
      guide.close(); // never over a run
    }
  };
  game.fsm.onEnter = onState;
  if (game.fsm.current) onState(game.fsm.current);
}
