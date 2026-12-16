// ?debug=1 parameter panel (lil-gui, loaded on demand). Edits the live config objects in place,
// so changes apply on the next physics step / frame (SPEC 9.6, TASKS 4-8): every Phase 1–4 group
// (走行 … オーディオ) and the tools — s teleport, traffic stop, contacts off, JSON dump of the configs.
// v1.1 (TASKS 5-16): 耐久・コースアウト / ジャンプ / 暴走族 / ニアピン groups and the tools ダメージ無効・
// コースアウト無効・強制クラッシュ・暴走族を今すぐ出す.
import type GUIType from 'lil-gui';
import { AUDIO, ENGINE, LOOPS, SFX } from '../config/audio';
import { AUTOPILOT } from '../config/autopilot';
import { BOOST, BOOST_SOURCES, GATE, MINI_TURBO, NEAR_MISS, WALL_PIN, type BoostSourceId } from '../config/boost';
import { BOSOZOKU } from '../config/bosozoku';
import { CAMERA } from '../config/camera';
import { DAMAGE } from '../config/damage';
import { GAP, GAP_VIEW, JUMP, JUMP_VIEW } from '../config/jump';
import { AFTERFIRE, CONTACT_SPARKS, DRIFT_SPARKS, PARTICLES, SHAKE, SKID, SMOKE, SPEED_LINES } from '../config/fx';
import { TRAFFIC } from '../config/traffic';
import { TUNING } from '../config/tuning';
import type { Game } from '../core/Game';
import { BUILD_TIME, VERSION_LABEL } from '../pwa/version';

type Range = [number, number, number]; // min, max, step

/** The course-out tunables of TUNING (SPEC 11.3), edited through this view so they show in their own group. */
const WALL_BREACH = {
  get WALL_BREACH_IMPACT() {
    return TUNING.WALL_BREACH_IMPACT;
  },
  set WALL_BREACH_IMPACT(v: number) {
    TUNING.WALL_BREACH_IMPACT = v;
  },
  get WALL_BREACH_MIN_SPEED() {
    return TUNING.WALL_BREACH_MIN_SPEED;
  },
  set WALL_BREACH_MIN_SPEED(v: number) {
    TUNING.WALL_BREACH_MIN_SPEED = v;
  },
  get WALL_BREACH_DRIFT_IMPACT() {
    return TUNING.WALL_BREACH_DRIFT_IMPACT;
  },
  set WALL_BREACH_DRIFT_IMPACT(v: number) {
    TUNING.WALL_BREACH_DRIFT_IMPACT = v;
  },
  get WALL_BREACH_DRIFT_MIN_SPEED() {
    return TUNING.WALL_BREACH_DRIFT_MIN_SPEED;
  },
  set WALL_BREACH_DRIFT_MIN_SPEED(v: number) {
    TUNING.WALL_BREACH_DRIFT_MIN_SPEED = v;
  },
  get WALL_BREACH_ENABLED() {
    return TUNING.WALL_BREACH_ENABLED;
  },
  set WALL_BREACH_ENABLED(v: boolean) {
    TUNING.WALL_BREACH_ENABLED = v;
  },
};
/** v1.5 wall × drift (SPEC_DRIFT_AND_SKINS 2): ON = the old cancel rule, OFF = drain (default). */
const WALL_DRIFT = {
  get WALL_DRIFT_CANCEL_ENABLED() {
    return TUNING.WALL_DRIFT_CANCEL_ENABLED;
  },
  set WALL_DRIFT_CANCEL_ENABLED(v: boolean) {
    TUNING.WALL_DRIFT_CANCEL_ENABLED = v;
  },
};
type Group = { title: string; open?: boolean; target: object; keys: [string, Range][] };

const GROUPS: Group[] = [
  {
    title: '走行',
    target: TUNING,
    keys: [
      ['MAX_SPEED_FWD', [5, 80, 1]],
      ['MAX_SPEED_ABS', [5, 100, 1]],
      ['ENGINE_ACCEL', [2, 40, 0.5]],
      ['OVERSPEED_DECEL', [0, 20, 0.5]],
      ['BRAKE_DECEL_HIGH', [2, 40, 0.5]],
      ['BRAKE_DECEL_LOW', [1, 30, 0.5]],
      ['BRAKE_ASSIST_SPEED', [0.5, 15, 0.25]],
      ['ROLL_DRAG', [0, 3, 0.05]],
      ['AIR_DRAG', [0, 0.003, 0.0001]],
    ],
  },
  {
    title: 'グリップ',
    target: TUNING,
    keys: [
      ['STEER_MAX_LOW', [5, 50, 0.5]],
      ['STEER_MAX_HIGH', [2, 40, 0.5]],
      ['GRIP_LAT_ACCEL', [4, 40, 0.5]],
      ['YAW_RESPONSE_GRIP', [1, 30, 0.5]],
      ['LAT_GRIP', [1, 40, 0.5]],
      ['LAT_GRIP_LOWSPEED', [1, 60, 0.5]],
      ['MAX_SLIP', [10, 90, 1]],
    ],
  },
  {
    title: 'ドリフト',
    open: true,
    target: TUNING,
    keys: [
      ['DRIFT_ALAT_WIDE', [0, 40, 0.5]],
      ['DRIFT_ALAT_TIGHT', [0, 40, 0.5]],
      ['DRIFT_SLIP_WIDE', [0, 60, 1]],
      ['DRIFT_SLIP_TIGHT', [0, 60, 1]],
      ['DRIFT_YAW_RESPONSE', [1, 30, 0.5]],
      ['DRIFT_THRUST_SCALE', [0, 1.5, 0.05]],
      ['DRIFT_DRAG', [0, 6, 0.1]],
      ['DRIFT_MIN_SPEED', [0, 40, 0.5]],
      ['DRIFT_EXIT_SPEED', [0, 30, 0.5]],
      ['DRIFT_INPUT_BUFFER', [0, 0.5, 0.01]],
      ['DRIFT_STEER_DEADZONE', [0, 1, 0.05]],
      ['LAT_DRIFT_EXIT', [0, 20, 0.5]],
      ['GRIP_RECOVERY_TIME', [0.05, 2, 0.05]],
      ['DRIFT_EXIT_ALIGN', [0, 30, 0.5]],
      ['DRIFT_EXIT_STEER_SCALE', [0, 1, 0.05]],
      ['DRIFT_EXIT_THRUST_HEADING', [0, 1, 0.05]],
    ],
  },
  {
    title: 'ミニターボ',
    target: MINI_TURBO,
    keys: [
      ['CHARGE_RATE_BASE', [0, 3, 0.05]],
      ['CHARGE_RATE_ANGLE', [0, 3, 0.05]],
      ['CHARGE_ANGLE_FROM', [0, 60, 1]],
      ['CHARGE_ANGLE_TO', [1, 60, 1]],
      ['CHARGE_SPEED_FROM', [0, 60, 1]],
      ['CHARGE_SPEED_TO', [1, 80, 1]],
      ['CHARGE_SCRAPE_MULT', [0, 1, 0.05]],
      ['LV1_THRESHOLD', [0.1, 6, 0.05]],
      ['LV2_THRESHOLD', [0.1, 6, 0.05]],
      ['LV3_THRESHOLD', [0.1, 8, 0.05]],
      ['WALL_DRAIN_MIN_SEV', [0, 1, 0.01]],
      ['WALL_DRAIN_BASE', [0, 3, 0.05]],
      ['WALL_DRAIN_PER_SEV', [0, 3, 0.05]],
      ['WALL_DRAIN_MAX', [0, 4, 0.05]],
      ['WALL_DRAIN_COOLDOWN', [0, 2, 0.05]],
    ],
  },
  {
    title: 'ブースト',
    target: BOOST,
    keys: [
      ['BOOST_MAX_TIME', [0.5, 6, 0.1]],
      ['BOOST_FADE', [0, 1.5, 0.05]],
      ['EXTEND_NEAR', [0, 2, 0.05]],
      ['EXTEND_CLOSE', [0, 2, 0.05]],
    ],
  },
  {
    title: '壁・接触',
    target: TUNING,
    keys: [
      ['WALL_RESTITUTION', [0, 1, 0.01]],
      ['WALL_FRICTION', [0, 1, 0.01]],
      ['WALL_ALIGN', [0, 1, 0.01]],
      ['WALL_FULL_IMPACT', [1, 40, 0.5]],
      ['WALL_DRIFT_CANCEL_SEV', [0, 1, 0.01]],
      ['WALL_SCRAPE_MIN_SPEED', [0, 20, 0.5]],
      ['CONTACT_SPEED', [0, 10, 0.1]],
      ['TRAFFIC_RESTITUTION', [0, 1, 0.01]],
      ['TRAFFIC_SHARE', [0, 1, 0.01]],
      ['TRAFFIC_BUMP_MAX_DV', [0, 30, 0.5]],
      ['TRAFFIC_BUMP_TAU', [0.05, 3, 0.05]],
      ['TRAFFIC_RETURN_TAU', [0.1, 6, 0.1]],
      ['TRAFFIC_BUMP_MAX_LAT', [0, 3, 0.1]],
      ['TRAFFIC_FRICTION', [0, 1, 0.01]],
      ['TRAFFIC_FULL_IMPACT', [1, 40, 0.5]],
      ['TRAFFIC_SIDE_KICK', [0, 10, 0.1]],
      ['TRAFFIC_YAW_KICK', [0, 3, 0.05]],
      ['TRAFFIC_IGNORE_TIME', [0, 2, 0.05]],
      ['TRAFFIC_DRIFT_CANCEL_SEV', [0, 1, 0.01]],
    ],
  },
];

/** Per-source boost values (dv / duration / capBonus / accel). */
const SOURCE_RANGES: [keyof (typeof BOOST_SOURCES)['mt1'], Range][] = [
  ['dv', [0, 15, 0.1]],
  ['duration', [0, 4, 0.05]],
  ['capBonus', [0, 0.6, 0.01]],
  ['accel', [0, 40, 0.5]],
];

/** Groups whose ranges are derived from the current values (addAuto). */
const AUTO_GROUPS: { title: string; parts: [string, object][] }[] = [
  { title: 'トラフィック', parts: [['TRAFFIC', TRAFFIC]] },
  { title: 'ニアミス・ゲート', parts: [['NEAR_MISS', NEAR_MISS], ['GATE', GATE]] },
  { title: 'カメラ・FOV', parts: [['CAMERA', CAMERA]] },
  {
    title: '演出',
    parts: [
      ['SHAKE', SHAKE],
      ['SPEED_LINES', SPEED_LINES],
      ['AFTERFIRE', AFTERFIRE],
      ['DRIFT_SPARKS', DRIFT_SPARKS],
      ['CONTACT_SPARKS', CONTACT_SPARKS],
      ['PARTICLES', PARTICLES],
      ['SMOKE', SMOKE],
      ['SKID', SKID],
    ],
  },
  { title: 'オーディオ', parts: [['AUDIO', AUDIO], ['ENGINE', ENGINE], ['LOOPS', LOOPS], ['SFX', SFX]] },
  { title: '自動走行', parts: [['AUTOPILOT', AUTOPILOT]] },
  { title: '耐久・コースアウト', parts: [['DAMAGE', DAMAGE], ['WALL_BREACH', WALL_BREACH], ['WALL_DRIFT', WALL_DRIFT]] },
  { title: 'ジャンプ', parts: [['JUMP', JUMP], ['JUMP_VIEW', JUMP_VIEW]] },
  { title: 'ギャップ', parts: [['GAP', GAP], ['GAP_VIEW', GAP_VIEW]] }, // v1.3 (SPEC 13.4; geometry applies on the next course load)
  { title: 'ニアピン', parts: [['WALL_PIN', WALL_PIN]] },
  { title: '暴走族', parts: [['BOSOZOKU', BOSOZOKU]] },
];

/** Slider range for a value without a hand-picked one: [0, 3·|v|] (negative values: symmetric). */
export function autoRange(v: number): Range {
  const a = Math.abs(v);
  if (a === 0) return [0, 1, 0.01];
  const max = a * 3;
  const step = 10 ** (Math.floor(Math.log10(a)) - 2);
  return [v < 0 ? -max : 0, max, step];
}

/** Every number / boolean of obj (nested objects as sub-folders, arrays skipped). */
function addAuto(folder: GUIType, obj: Record<string, unknown>): void {
  for (const [key, v] of Object.entries(obj)) {
    if (typeof v === 'number') {
      const [min, max, step] = autoRange(v);
      folder.add(obj as Record<string, number>, key, min, max, step);
    } else if (typeof v === 'boolean') folder.add(obj as Record<string, boolean>, key);
    else if (v && typeof v === 'object' && !Array.isArray(v)) {
      const sub = folder.addFolder(key);
      addAuto(sub, v as Record<string, unknown>);
      sub.close();
    }
  }
}

/** Every tunable config (JSON dump). */
function allConfigs(): Record<string, unknown> {
  const out: Record<string, unknown> = { TUNING, MINI_TURBO, BOOST, BOOST_SOURCES };
  for (const g of AUTO_GROUPS) for (const [name, obj] of g.parts) out[name] = obj;
  return out;
}

export async function createDebugPanel(game: Game): Promise<void> {
  const { default: GUI } = await import('lil-gui');
  const gui = new GUI({ title: 'DEBUG (?debug=1)', width: 300 });
  // app version, bottom left (SPEC 14.8)
  const ver = document.createElement('div');
  ver.className = 'debug-version mono';
  ver.textContent = BUILD_TIME === 'dev' ? VERSION_LABEL : `${VERSION_LABEL} ${BUILD_TIME}`;
  document.getElementById('ui')?.appendChild(ver);

  // tools (SPEC 9.6)
  const tools = gui.addFolder('ツール');
  const st = { s: 0, ...game.debugState };
  tools
    .add(st, 's', 0, 3000, 1)
    .name('s へテレポート')
    .onFinishChange((v: number) => game.debugTeleport(v));
  tools
    .add(st, 'trafficFrozen')
    .name('一般車停止')
    .onChange(() => game.setDebugFlags(st));
  tools
    .add(st, 'contactsOff')
    .name('接触無効（一般車）')
    .onChange(() => game.setDebugFlags(st));
  tools
    .add(st, 'noDamage')
    .name('ダメージ無効')
    .onChange(() => game.setDebugFlags(st));
  tools
    .add(st, 'noCourseOut')
    .name('コースアウト無効')
    .onChange(() => game.setDebugFlags(st));
  tools.add({ crash: () => game.debugCrash() }, 'crash').name('強制クラッシュ（PLAYING 中）');
  tools.add({ boso: () => game.debugSpawnBosozoku() }, 'boso').name('暴走族を今すぐ出す（300 m 先）');
  tools.add({ intro: () => game.debugReplayIntro() }, 'intro').name('スタート演出を再生（フル版）');
  tools
    .add({ dump: () => console.log(JSON.stringify(allConfigs(), null, 2)) }, 'dump')
    .name('TUNING ほか全設定を JSON 出力');

  for (const g of GROUPS) {
    const f = gui.addFolder(g.title);
    for (const [key, [min, max, step]] of g.keys) f.add(g.target as Record<string, number>, key, min, max, step);
    if (g.title === 'ブースト') {
      for (const id of Object.keys(BOOST_SOURCES) as BoostSourceId[]) {
        const sf = f.addFolder(id);
        for (const [key, [min, max, step]] of SOURCE_RANGES) sf.add(BOOST_SOURCES[id], key, min, max, step);
        sf.close();
      }
    }
    if (!g.open) f.close();
  }
  for (const g of AUTO_GROUPS) {
    const f = gui.addFolder(g.title);
    for (const [name, obj] of g.parts) {
      const sub = g.parts.length > 1 ? f.addFolder(name) : f;
      addAuto(sub, obj as Record<string, unknown>);
      if (sub !== f) sub.close();
    }
    f.close();
  }
  // SPEC 15.6: a changed value makes the rest of the session unranked (the tools mark themselves in Game)
  gui.onChange((e) => {
    if (!tools.controllers.includes(e.controller)) game.tuningDirty = true;
  });
}
