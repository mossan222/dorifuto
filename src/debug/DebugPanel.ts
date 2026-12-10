// ?debug=1 parameter panel (lil-gui, loaded on demand). Edits the live config objects in place.
import { DRIFT_FINISH_CONFIG, RANK_CONFIG, SCORE_CONFIG } from '../config/ranks';
import { TUNING, type Tuning } from '../config/tuning';

type Range = [number, number, number]; // min, max, step

const GROUPS: { title: string; open?: boolean; keys: [keyof Tuning, Range][] }[] = [
  {
    title: 'サイドブレーキ / スライド',
    open: true,
    keys: [
      ['HANDBRAKE_YAW_RATE', [60, 400, 5]],
      ['HANDBRAKE_YAW_SPEED', [1, 20, 0.5]],
      ['HANDBRAKE_YAW_RESPONSE', [2, 30, 0.5]],
      ['LAT_HANDBRAKE', [0, 4, 0.05]],
      ['SLIDE_DECEL', [0, 15, 0.25]],
      ['SLIDE_BRAKE_DECEL', [0, 25, 0.25]],
      ['HANDBRAKE_DECEL', [0, 15, 0.25]],
      ['HANDBRAKE_DECEL_LOW', [0, 20, 0.5]],
      ['HANDBRAKE_YAW_GAIN', [0.5, 3, 0.05]],
      ['MAX_SLIP_HANDBRAKE', [30, 90, 1]],
    ],
  },
  {
    title: 'ドリフト',
    keys: [
      ['LAT_DRIFT', [0, 6, 0.05]],
      ['DRIFT_STEER_GAIN', [0.5, 3, 0.05]],
      ['DRIFT_ALIGN', [0, 6, 0.1]],
      ['DRIFT_ENTER_SLIP', [2, 40, 1]],
      ['DRIFT_ENTER_SPEED', [1, 20, 0.5]],
      ['DRIFT_HANDBRAKE_SPEED', [1, 20, 0.5]],
      ['DRIFT_EXIT_SLIP', [1, 20, 0.5]],
      ['DRIFT_EXIT_TIME', [0, 1, 0.01]],
      ['DRIFT_EXIT_SPEED', [0.5, 10, 0.25]],
      ['GRIP_RECOVERY_TIME', [0.05, 2, 0.05]],
      ['DRIFT_MOMENTUM_TRANSFER', [0, 1, 0.01]],
      ['MAX_SLIP', [20, 90, 1]],
      ['YAW_RESPONSE_DRIFT', [1, 20, 0.5]],
    ],
  },
  {
    title: '走行 / グリップ',
    keys: [
      ['MAX_SPEED_FWD', [5, 60, 1]],
      ['ENGINE_ACCEL', [2, 40, 0.5]],
      ['BRAKE_DECEL_HIGH', [2, 40, 0.5]],
      ['BRAKE_DECEL_LOW', [1, 30, 0.5]],
      ['BRAKE_ASSIST_SPEED', [0.5, 15, 0.25]],
      ['ROLL_DRAG', [0, 3, 0.05]],
      ['STEER_MAX_LOW', [5, 50, 0.5]],
      ['STEER_MAX_HIGH', [2, 40, 0.5]],
      ['YAW_RESPONSE_GRIP', [1, 30, 0.5]],
      ['LAT_GRIP', [1, 40, 0.5]],
      ['LAT_GRIP_LOWSPEED', [1, 60, 0.5]],
    ],
  },
  {
    title: '衝突',
    keys: [
      ['COLLISION_RESTITUTION', [0, 1, 0.01]],
      ['COLLISION_FRICTION', [0, 1, 0.01]],
      ['CONTACT_SPEED', [0, 10, 0.1]],
    ],
  },
];

export async function createDebugPanel(): Promise<void> {
  const { default: GUI } = await import('lil-gui');
  const gui = new GUI({ title: 'DEBUG (?debug=1)', width: 300 });
  for (const g of GROUPS) {
    const f = gui.addFolder(g.title);
    for (const [key, [min, max, step]] of g.keys) f.add(TUNING, key, min, max, step);
    if (!g.open) f.close();
  }

  const df = gui.addFolder('ドリフト・フィニッシュ');
  df.add(DRIFT_FINISH_CONFIG, 'windowSec', 0, 5, 0.05);
  df.add(DRIFT_FINISH_CONFIG, 'minAngleDeg', 0, 90, 1);
  df.add(DRIFT_FINISH_CONFIG, 'minDurationSec', 0, 2, 0.05);
  df.add(RANK_CONFIG, 'noDriftCap', ['GOD', 'S', 'A', 'B', 'C']);
  df.add(SCORE_CONFIG, 'finishBase', 0, 5000, 50);
  df.add(SCORE_CONFIG, 'finishAngleMax', 0, 5000, 50);
  df.add(SCORE_CONFIG, 'finishSpeedMax', 0, 5000, 50);
  df.add(SCORE_CONFIG, 'finishMult', 1, 3, 0.05);

  gui.add({ dump: () => console.log(JSON.stringify(TUNING, null, 2)) }, 'dump').name('TUNING を console に出力');
}
