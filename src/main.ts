import { Game } from './core/Game';
import { COURSES } from './courses';
import { parseGameMode } from './gameplay/GameMode';
import { onlineMode } from './online/env';
import { InstallController } from './pwa/install';
import { setupPwa } from './pwa/setup';
import { preloadCityAssets } from './render/builders/CityModels';
import { setupFullscreen } from './ui/FullscreenUi';
import { parseRearView } from './gameplay/RearRadar';
import { parseWeather } from './render/weather/weatherEnv';
import './ui/styles.css';

// URL parameters (SPEC 9.6): ?course=N (1-based, ?stage=N is an alias), ?debug=1, ?bot=1, ?city=0,
// ?traffic=0, ?seed=N (fixed traffic layout; default: random per start / retry), ?touch=1 / 0 (force the
// touch UI on / off; default: auto-detect, SPEC 3.8), ?ghost=0 (hide the ghost, SPEC 5.5). Without ?course=N
// (or ?stage=N) the game starts at the title screen (SPEC 1.2 / 9.5). ?nodamage=1: no damage / crash (SPEC 9.6).
// ?mode=timeattack | survival: game mode for this session (SPEC 12; not saved — default: the last mode
// chosen on the course select).
// v1.6 (docs/SPEC_COCKPIT_AND_INTRO_CAM.md 2.10): ?view=chase | cockpit start view, ?intro=0 no start intro
// (this session only, not saved).
// Debug only (?debug=1): ?jump=S adds a temporary jump with its lip at s = S to the started course
// (TASKS 5-7 visual check, never saved in the course data; ?jumpfence=1 keeps its parapets).
// ?jumpgap=S (&gap=L, default 40 m) adds a temporary gap jump (SPEC 13) with its lip at s = S (TASKS 6-6).
// ?bosozoku=0 | 1 | snake | trio: the rare bosozoku off / always (any or the given pattern); default: the
// course's natural chance (SPEC 11.4).
// ?hazard=S adds a temporary 80 m hazard section from s = S (TASKS 5-8 / 5-9; ?hazardside=left, default right).
// PWA (SPEC 14): ?sw=0 unregisters the Service Worker; ?source=pwa marks a start from the installed app.
// Online (SPEC 15.2): ?online=0 off, ?online=mock in-tab mock backend (no Firebase needed); otherwise on
// when every VITE_FIREBASE_* is set (and VITE_ONLINE is not 0).
// The install controller starts first so that an early beforeinstallprompt is kept.
const install = new InstallController();
const params = new URLSearchParams(location.search);
const online = onlineMode(import.meta.env, params);
const courseRaw = params.get('course') ?? params.get('stage');
const courseParam = Number(courseRaw);
const directCourse = courseRaw !== null && Number.isFinite(courseParam) && courseParam >= 1;
const courseNumber = directCourse ? Math.floor(courseParam) : 1;
const debug = params.get('debug') === '1';
const bot = params.get('bot') === '1';
const noCity = params.get('city') === '0';
const traffic = params.get('traffic') !== '0';
const seedParam = params.get('seed');
const trafficSeed = seedParam !== null && seedParam.trim() !== '' && Number.isFinite(Number(seedParam)) ? Math.floor(Number(seedParam)) : null;
const touchParam = params.get('touch');
const touch = touchParam === '1' ? true : touchParam === '0' ? false : null;
const mobile = matchMedia('(pointer: coarse)').matches;
const ghost = params.get('ghost') !== '0';
const noDamage = params.get('nodamage') === '1';
const mode = parseGameMode(params.get('mode'));
const viewParam = params.get('view');
const view = viewParam === 'cockpit' || viewParam === 'chase' ? viewParam : null;
const intro = params.get('intro') !== '0';
// v1.7 (docs/SPEC_WEATHER_AND_REAR_VIEW.md 3.6): ?weather=clear|rain|fog, ?rear=off|radar|mirror (session only)
const weather = parseWeather(params.get('weather'));
const rear = parseRearView(params.get('rear'));
const bosoParam = params.get('bosozoku');
const bosozoku = bosoParam === '0' ? 'off' : bosoParam === '1' || bosoParam === 'snake' || bosoParam === 'trio' ? 'on' : 'auto';
const bosozokuPattern = bosoParam === 'snake' || bosoParam === 'trio' ? bosoParam : undefined;
const jumpParam = Number(params.get('jump'));
if (debug && params.get('jump') !== null && Number.isFinite(jumpParam)) {
  const c = COURSES[(courseNumber - 1) % COURSES.length];
  c.jumps = [...(c.jumps ?? []), { s: jumpParam, fence: params.get('jumpfence') === '1' }];
}
const gapParam = Number(params.get('jumpgap'));
if (debug && params.get('jumpgap') !== null && Number.isFinite(gapParam)) {
  const c = COURSES[(courseNumber - 1) % COURSES.length];
  const len = Number(params.get('gap'));
  c.jumps = [...(c.jumps ?? []), { s: gapParam, kind: 'gap', gap: Number.isFinite(len) && len > 0 ? len : 40 }];
}
const hazardParam = Number(params.get('hazard'));
if (debug && params.get('hazard') !== null && Number.isFinite(hazardParam)) {
  const c = COURSES[(courseNumber - 1) % COURSES.length];
  const side = params.get('hazardside') === 'left' ? 'left' : 'right';
  c.hazards = [...(c.hazards ?? []), { sStart: hazardParam, sEnd: hazardParam + 80, side }];
}
const ui = document.getElementById('ui')!;

// City GLBs are preloaded before the first course is built (failures fall back to procedural meshes).
const loading = document.createElement('div');
loading.className = 'loading';
loading.innerHTML = '<div class="loading-label">LOADING</div><div class="loading-bar"><i></i></div>';
ui.appendChild(loading);
const bar = loading.querySelector('i')!;

// online ranking (SPEC 15): only when enabled, as its own chunk. Its backend chunk (Firebase SDK) is
// downloaded and evaluated in parallel with the city assets, so nothing heavy is parsed during the title.
const onlineSetup =
  online !== 'off'
    ? import('./online/setup').then(async (m) => {
        await m.prefetchBackend(online);
        return m;
      })
    : null;
onlineSetup?.catch(() => {}); // reported below

// until the warm-up is done only the loading bar shows (the title UI would sit frozen over a blank canvas)
ui.classList.add('is-booting');
preloadCityAssets((loaded, total) => {
  bar.style.width = `${total ? (loaded / total) * 100 : 100}%`;
}).then(async () => {
  const game = new Game(document.getElementById('app')!, ui, { courseNumber, debug, bot, noCity, traffic, trafficSeed, touch, mobile, ghost, title: !directCourse, noDamage, mode, bosozoku, bosozokuPattern, standalone: install.standalone, view, intro, weather, rear });
  setupPwa(game, ui, install);
  setupFullscreen(game, ui);
  // all courses, shaders, textures and the first frame, behind the loading screen
  await game.warmup().catch((e: unknown) => console.warn('[render] warm-up failed', e));
  if (online !== 'off' && onlineSetup) {
    try {
      (await onlineSetup).setupOnline(game, ui, { mode: online, params, debug });
    } catch (e) {
      console.warn('[online] setup failed', e);
    }
  }
  if (debug) {
    (window as unknown as { __game: Game }).__game = game; // console / automated checks
    void import('./debug/DebugPanel').then((m) => m.createDebugPanel(game));
  }
  loading.remove();
  ui.classList.remove('is-booting');
  game.start();
});
