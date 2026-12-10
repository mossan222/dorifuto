import { Game } from './core/Game';
import { preloadCityAssets } from './render/builders/CityModels';
import './ui/styles.css';

const params = new URLSearchParams(location.search);
const stageParam = Number(params.get('stage'));
const stageIndex = Number.isFinite(stageParam) && stageParam >= 1 ? stageParam - 1 : 0;

const debug = params.get('debug') === '1';
const ui = document.getElementById('ui')!;

// City GLBs are preloaded before the first stage is built (failures fall back to procedural meshes).
const loading = document.createElement('div');
loading.className = 'loading';
loading.innerHTML = '<div class="loading-label">LOADING</div><div class="loading-bar"><i></i></div>';
ui.appendChild(loading);
const bar = loading.querySelector('i')!;

preloadCityAssets((loaded, total) => {
  bar.style.width = `${total ? (loaded / total) * 100 : 100}%`;
}).then(() => {
  loading.remove();
  const game = new Game(document.getElementById('app')!, ui, { stageIndex, debug });
  if (debug) {
    (window as unknown as { __game: Game }).__game = game; // console / automated checks
    void import('./debug/DebugPanel').then((m) => m.createDebugPanel());
  }
  game.start();
});
