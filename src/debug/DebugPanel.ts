// ?debug=1 parameter panel (lil-gui, loaded on demand). Edits the live config objects in place,
// so changes apply on the next physics step (SPEC 9.6, Phase 1 groups + traffic contact).
import { BOOST, BOOST_SOURCES, MINI_TURBO, type BoostSourceId } from '../config/boost';
import { TUNING } from '../config/tuning';

type Range = [number, number, number]; // min, max, step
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

export async function createDebugPanel(): Promise<void> {
  const { default: GUI } = await import('lil-gui');
  const gui = new GUI({ title: 'DEBUG (?debug=1)', width: 300 });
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

  gui
    .add({ dump: () => console.log(JSON.stringify({ TUNING, MINI_TURBO, BOOST, BOOST_SOURCES }, null, 2)) }, 'dump')
    .name('設定を JSON で console に出力');
}
