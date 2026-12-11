import { Game } from './core/Game';
import { preloadCityAssets } from './render/builders/CityModels';
import './ui/styles.css';

// URL parameters (SPEC 9.6): ?course=N (1-based, ?stage=N is an alias), ?debug=1, ?bot=1, ?city=0,
// ?traffic=0, ?seed=N (fixed traffic layout; default: random per start / retry), ?touch=1 / 0 (force the
// touch UI on / off; default: auto-detect, SPEC 3.8), ?ghost=0 (hide the ghost, SPEC 5.5). Without ?course=N
// (or ?stage=N) the game starts at the title screen (SPEC 1.2 / 9.5).
const params = new URLSearchParams(location.search);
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
const ui = document.getElementById('ui')!;

// City GLBs are preloaded before the first course is built (failures fall back to procedural meshes).
const loading = document.createElement('div');
loading.className = 'loading';
loading.innerHTML = '<div class="loading-label">LOADING</div><div class="loading-bar"><i></i></div>';
ui.appendChild(loading);
const bar = loading.querySelector('i')!;

preloadCityAssets((loaded, total) => {
  bar.style.width = `${total ? (loaded / total) * 100 : 100}%`;
}).then(() => {
  loading.remove();
  const game = new Game(document.getElementById('app')!, ui, { courseNumber, debug, bot, noCity, traffic, trafficSeed, touch, mobile, ghost, title: !directCourse });
  if (debug) {
    (window as unknown as { __game: Game }).__game = game; // console / automated checks
    void import('./debug/DebugPanel').then((m) => m.createDebugPanel(game));
  }
  game.start();
});
