// Mini-turbo charge and boost parameters (SPEC 3.6 / 3.7). Mutable for the debug panel.

export type BoostSourceId = 'mt1' | 'mt2' | 'mt3' | 'gate' | 'nearNear' | 'nearClose';

export interface BoostSource {
  label: string; // popup text
  dv: number; // m/s instant kick
  duration: number; // s
  capBonus: number; // speed cap ×(1 + capBonus)
  accel: number; // m/s² boost acceleration
}

export interface MiniTurboConfig {
  CHARGE_RATE_BASE: number;
  CHARGE_RATE_ANGLE: number;
  CHARGE_ANGLE_FROM: number;
  CHARGE_ANGLE_TO: number;
  CHARGE_SPEED_FROM: number;
  CHARGE_SPEED_TO: number;
  CHARGE_SCRAPE_MULT: number;
  LV1_THRESHOLD: number;
  LV2_THRESHOLD: number;
  LV3_THRESHOLD: number;
}

export const MINI_TURBO: MiniTurboConfig = {
  CHARGE_RATE_BASE: 0.6, // per s
  CHARGE_RATE_ANGLE: 0.9, // per s at full drift angle
  CHARGE_ANGLE_FROM: 12, // deg
  CHARGE_ANGLE_TO: 32, // deg
  CHARGE_SPEED_FROM: 15, // m/s
  CHARGE_SPEED_TO: 40, // m/s
  CHARGE_SCRAPE_MULT: 0.5,
  LV1_THRESHOLD: 1.0,
  LV2_THRESHOLD: 2.1,
  LV3_THRESHOLD: 3.4,
};

export interface BoostConfig {
  BOOST_MAX_TIME: number;
  BOOST_FADE: number;
  EXTEND_NEAR: number;
  EXTEND_CLOSE: number;
}

export const BOOST: BoostConfig = {
  BOOST_MAX_TIME: 3.0, // s: remaining never exceeds this
  BOOST_FADE: 0.35, // s: linear fade-out of the envelope
  EXTEND_NEAR: 0.35, // s: near-miss extension while a boost is active
  EXTEND_CLOSE: 0.6, // s
};

export const BOOST_SOURCES: Record<BoostSourceId, BoostSource> = {
  mt1: { label: 'MINI TURBO', dv: 2.5, duration: 0.7, capBonus: 0.08, accel: 12 },
  mt2: { label: 'SUPER TURBO', dv: 4.0, duration: 1.2, capBonus: 0.14, accel: 16 },
  mt3: { label: 'ULTRA TURBO', dv: 6.0, duration: 1.8, capBonus: 0.2, accel: 20 },
  gate: { label: 'BOOST!', dv: 6.0, duration: 1.5, capBonus: 0.28, accel: 24 },
  nearNear: { label: 'NEAR MISS!', dv: 1.5, duration: 0.6, capBonus: 0.06, accel: 8 },
  nearClose: { label: 'CLOSE CALL!!', dv: 2.5, duration: 0.9, capBonus: 0.1, accel: 10 },
};

export const MT_SOURCES: readonly BoostSourceId[] = ['mt1', 'mt2', 'mt3'];
