import { Game } from './core/Game';
import './ui/styles.css';

const params = new URLSearchParams(location.search);
const stageParam = Number(params.get('stage'));
const stageIndex = Number.isFinite(stageParam) && stageParam >= 1 ? stageParam - 1 : 0;

const debug = params.get('debug') === '1';
const game = new Game(document.getElementById('app')!, document.getElementById('ui')!, {
  stageIndex,
  debug,
});
if (debug) (window as unknown as { __game: Game }).__game = game; // console / automated checks
game.start();
