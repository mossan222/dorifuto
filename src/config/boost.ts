// Mini-turbo charge and boost parameters (SPEC 3.6 / 3.7). Mutable for the debug panel.

export type BoostSourceId = 'mt1' | 'mt2' | 'mt3' | 'gate' | 'nearNear' | 'nearClose' | 'land' | 'pin' | 'razor' | 'boso';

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
  /** v1.5 (SPEC_DRIFT_AND_SKINS 2.2): a wall hit while drifting drains the charge (the drift goes on). */
  WALL_DRAIN_MIN_SEV: number;
  WALL_DRAIN_BASE: number;
  WALL_DRAIN_PER_SEV: number;
  WALL_DRAIN_MAX: number;
  WALL_DRAIN_COOLDOWN: number;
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
  WALL_DRAIN_MIN_SEV: 0.15, // lighter kisses drain nothing (the scrape ×0.5 still applies)
  WALL_DRAIN_BASE: 0.3, // drain of one hit = BASE + PER_SEV · sev …
  WALL_DRAIN_PER_SEV: 0.9,
  WALL_DRAIN_MAX: 1.2, // … at most this
  WALL_DRAIN_COOLDOWN: 0.4, // s: hits within this window drain only the largest one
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
  land: { label: 'NICE LANDING!', dv: 3.0, duration: 0.8, capBonus: 0.1, accel: 14 }, // v1.1 (SPEC 11.2)
  pin: { label: 'NEAR PIN!', dv: 2.0, duration: 0.8, capBonus: 0.08, accel: 10 }, // v1.1 (SPEC 11.5)
  razor: { label: 'RAZOR PIN!!', dv: 3.5, duration: 1.2, capBonus: 0.12, accel: 14 }, // v1.1 (SPEC 11.5)
  boso: { label: 'BOSOZOKU NEAR MISS!!', dv: 7.0, duration: 2.5, capBonus: 0.3, accel: 26 }, // v1.1 (SPEC 11.4)
};

export const MT_SOURCES: readonly BoostSourceId[] = ['mt1', 'mt2', 'mt3'];

/** Near-miss detection (SPEC 4.4). */
export interface NearMissConfig {
  NEAR_MISS_GAP: number;
  NEAR_MISS_CLOSE_GAP: number;
  NEAR_MISS_LONG_MARGIN: number;
  NEAR_MISS_MIN_SPEED: number;
  NEAR_MISS_MIN_REL: number;
  NEAR_MISS_COMBO_WINDOW: number;
  NEAR_MISS_COMBO_STEP: number;
  NEAR_MISS_COMBO_MAX_MULT: number;
  NEAR_MISS_DRIFT_CHARGE: number;
  NEAR_MISS_REARM: number;
  /** |Δs| of the cars tracked for near misses (m). */
  NEAR_MISS_RANGE: number;
}

export const NEAR_MISS: NearMissConfig = {
  NEAR_MISS_GAP: 1.2, // m: lateral gap for a near miss
  NEAR_MISS_CLOSE_GAP: 0.5, // m: … for a close call
  NEAR_MISS_LONG_MARGIN: 1.0, // m added to the half lengths (overlap zone)
  NEAR_MISS_MIN_SPEED: 25, // m/s player speed
  NEAR_MISS_MIN_REL: 6, // m/s closing speed along the track
  NEAR_MISS_COMBO_WINDOW: 2.5, // s
  NEAR_MISS_COMBO_STEP: 0.25,
  NEAR_MISS_COMBO_MAX_MULT: 2.0,
  NEAR_MISS_DRIFT_CHARGE: 0.4, // mini-turbo charge added while drifting
  NEAR_MISS_REARM: 8, // m ahead of the zone before a passed car can count again
  NEAR_MISS_RANGE: 40, // m
};

/** Wall near-pin (SPEC 11.5): running a curve's guard rail closely without touching it. */
export interface WallPinConfig {
  PIN_GAP: number;
  PIN_HYST: number;
  PIN_RAZOR_GAP: number;
  PIN_REARM_GAP: number;
  PIN_MIN_SPEED: number;
  PIN_MAX_RADIUS: number;
  PIN_MIN_LEN: number;
  PIN_LEN_FULL: number;
  PIN_LEN_BONUS: number;
  PIN_DRIFT_CHARGE: number;
}

export const WALL_PIN: WallPinConfig = {
  PIN_GAP: 0.6, // m: clearance to the wall that starts a pin
  PIN_HYST: 0.2, // m: the pin ends above PIN_GAP + this
  PIN_RAZOR_GAP: 0.2, // m: minimum clearance for RAZOR PIN!!
  PIN_REARM_GAP: 1.5, // m: after a pin, back to idle above this clearance
  PIN_MIN_SPEED: 30, // m/s
  PIN_MAX_RADIUS: 180, // m: curves only (|κ| ≥ 1 / this)
  PIN_MIN_LEN: 15, // m along the track for an award
  PIN_LEN_FULL: 60, // m beyond PIN_MIN_LEN for the full length bonus
  PIN_LEN_BONUS: 0.5, // lenMult = 1 + this·clamp01((len − MIN) / FULL)
  PIN_DRIFT_CHARGE: 0.3, // mini-turbo charge while drifting (× lenMult)
};

/** Acceleration gate pads (SPEC 5.1). */
export const GATE = {
  LENGTH: 6, // m along the track (GATE_LENGTH)
  WIDTH_MARGIN: 0.4, // m: pad width = lanes × LANE_WIDTH − this
};

/** Gate drawing (render/builders/GateView.ts). */
export const GATE_VIEW = {
  PAD_Y: 0.04, // m above the road (+ polygonOffset)
  PAD_SEGMENTS: 6, // strips along the pad (follows curves)
  CHEVRONS: 3, // arrows along the pad
  SCROLL_SPEED: 1.6, // texture repeats per second (arrows flow forward)
  PAD_OPACITY: 0.85,
  ARCH_MARGIN: 0.5, // m beyond the pad edge to the posts
  ARCH_POST_HEIGHT: 4.2, // m: straight part of the posts (the round top adds the half width)
  ARCH_TUBE: 0.16, // m: neon tube radius
  PULSE_HZ: 1.4, // idle glow pulse
  PULSE_DEPTH: 0.25, // 0..1 brightness dip of the pulse
  FLASH_TIME: 0.5, // s of white flash when the gate fires
  HIT_DIM: 0.45, // brightness of a used gate (rest of the run)
};
