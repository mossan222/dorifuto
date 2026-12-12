// Procedural sound parameters (SPEC 7). Gains are linear, times in seconds, frequencies in Hz.

export const AUDIO = {
  MASTER_VOLUME: 0.8, // user setting `volume` (SPEC 5.6) multiplies this
  COMP_THRESHOLD: -18, // dB
  COMP_RATIO: 4,
  BUS_ENGINE: 0.9,
  BUS_SFX: 1.0,
  BUS_UI: 0.8,
  PARAM_TAU: 0.03, // setTargetAtTime time constant of the loop parameters
  RETRY_TAU: 0.01, // loops fade out on retry (≈ 30 ms to silence)
  MAX_VOICES: 24, // one-shots playing at once (oldest stopped beyond)
  MERGE_WINDOW: 0.08, // same SE within this → played once
  NOISE_SECONDS: 2,
  // FINISH slow-mo (SPEC 7.2 note): engine pitch × timeScale^0.5 and a master lowpass
  SLOW_LOWPASS: 2000,
  OPEN_LOWPASS: 20000,
};

/** Engine (SPEC 7.2): virtual 6-speed gearbox. */
export const ENGINE = {
  SHIFT: [0, 13, 22, 31, 40, 49, 75], // m/s gear boundaries
  RPM_LOW: 0.42, // rpm = RPM_LOW + RPM_SPAN·(v − lo)/(hi − lo)
  RPM_SPAN: 0.58,
  READY_RPM: 0.3, // READY revs: READY_RPM + READY_THROTTLE·throttle
  READY_THROTTLE: 0.6,
  F0_BASE: 40, // f0 = F0_BASE + F0_RPM·rpm
  F0_RPM: 150,
  DETUNE: 7, // cent (square layer)
  SHAPER_K: 2, // soft clip
  CUTOFF_BASE: 600, // cutoff = BASE + THROTTLE·throttle·rpm + BOOST·boostEnv
  CUTOFF_THROTTLE: 2600,
  CUTOFF_BOOST: 800,
  FILTER_Q: 0.8,
  GAIN_BASE: 0.07, // gain = BASE + THROTTLE·throttle + BOOST·boostEnv
  GAIN_THROTTLE: 0.07,
  GAIN_BOOST: 0.03,
  SHIFT_DIP: 0.6, // gain × this …
  SHIFT_DIP_TIME: 0.06, // … for this long after an upshift
};

/** Loops (SPEC 7.2). */
export const LOOPS = {
  TURBO_F: 1600, // + TURBO_F_BOOST·boostEnv
  TURBO_F_BOOST: 1400,
  TURBO_GAIN: 0.035, // × boostEnv
  WIND_CUTOFF: 300, // + WIND_CUTOFF_V·v
  WIND_CUTOFF_V: 40,
  WIND_GAIN: 0.015, // + WIND_GAIN_V·clamp01((v − WIND_FROM)/WIND_RANGE)
  WIND_GAIN_V: 0.07,
  WIND_FROM: 25,
  WIND_RANGE: 40,
  // v1.3 (SPEC 13.7): long flights — after WIND_AIR_FROM s in the air the wind swells over WIND_AIR_RAMP s
  WIND_AIR_FROM: 0.8, // s
  WIND_AIR_RAMP: 0.5, // s
  WIND_AIR_GAIN: 0.09, // added gain at full swell
  WIND_AIR_CUTOFF: 1400, // Hz added to the cutoff at full swell
  SQUEAL_F: 1100, // × (1 + SQUEAL_F_LEVEL·level)
  SQUEAL_F_LEVEL: 0.08,
  SQUEAL_Q: 2.2,
  SQUEAL_GAIN: 0.12, // + SQUEAL_GAIN_K·k (k = drift angle 0..1)
  SQUEAL_GAIN_K: 0.1,
  SQUEAL_ATTACK: 0.04,
  SQUEAL_RELEASE: 0.09,
  CHARGE_F: [220, 330, 440, 587], // × (1 + CHARGE_F_PROGRESS·progress)
  CHARGE_F_PROGRESS: 0.5,
  CHARGE_GAIN: 0.025,
  SCRAPE_F: 2800,
  SCRAPE_Q: 5,
  SCRAPE_GAIN: 0.05, // + SCRAPE_GAIN_V·clamp01(v / SCRAPE_V)
  SCRAPE_GAIN_V: 0.12,
  SCRAPE_V: 50,
  // v1.1 wall near-pin hiss (SPEC 7.2): bandpass noise, gain PIN_GAIN·(1 − g/PIN_GAP), panned to the wall
  PIN_F: 4000,
  PIN_Q: 8,
  PIN_GAIN: 0.08,
  PIN_PAN: 0.7,
  // v1.1 bosozoku exhaust (SPEC 7.2): sawtooth + lowpass noise, gain ∝ 1/(1 + Δs/BOSO_FALLOFF), panned
  BOSO_F: 70,
  BOSO_NOISE_F: 400,
  BOSO_SAW_GAIN: 0.05,
  BOSO_NOISE_GAIN: 0.09,
  BOSO_FALLOFF: 30, // m
  BOSO_RANGE: 500, // m: silent beyond
  BOSO_PAN_DIST: 5, // m lateral offset for a full pan
  BOSO_PAN: 0.8,
};

/** One-shots (SPEC 7.2). */
export const SFX = {
  LEVEL_NOTES: [0, 1047, 1319, 1568], // driftLevel 1..3 (triangle) + octave sine at LEVEL_OCTAVE
  LEVEL_TIME: 0.11,
  LEVEL_GAIN: 0.12,
  LEVEL_OCTAVE: 0.3,
  BURST_NOISE_F: [5000, 500], // lowpass sweep
  BURST_NOISE_TIME: 0.45,
  BURST_NOISE_GAIN: 0.28, // + BURST_NOISE_GAIN_LV·level
  BURST_NOISE_GAIN_LV: 0.06,
  BURST_THUMP_F: [110, 45],
  BURST_THUMP_TIME: 0.22,
  BURST_THUMP_GAIN: 0.5,
  BURST_POP_TIMES: [0, 0.07, 0.14],
  BURST_POP_TIME: 0.025,
  BURST_POP_F: 900,
  BURST_POP_Q: 1.2,
  BURST_POP_GAIN: 0.35,
  GATE_WHOOSH_F: [400, 3200],
  GATE_WHOOSH_TIME: 0.35,
  GATE_WHOOSH_GAIN: 0.25,
  SPARKLE_F: [2093, 2637],
  SPARKLE_TIME: 0.25,
  SPARKLE_GAIN: 0.08,
  NEAR_WHOOSH_F: [2600, 700],
  NEAR_WHOOSH_TIME: 0.3,
  NEAR_WHOOSH_GAIN: 0.3,
  NEAR_PAN: 0.8, // side·NEAR_PAN → 0
  NEAR_DING_F: 1568, // × 2^((combo − 1)/12), at most +NEAR_DING_MAX_SEMI
  NEAR_DING_MAX_SEMI: 7,
  NEAR_DING_TIME: 0.12,
  NEAR_DING_GAIN: 0.12,
  CP_FAST: [880, 1320],
  CP_SLOW: [660, 440],
  CP_NONE: [880],
  CP_NOTE_TIME: 0.09,
  CP_GAIN: 0.15,
  COUNT_F: 440,
  COUNT_TIME: 0.1,
  GO_F: 880,
  GO_TIME: 0.3,
  COUNT_GAIN: 0.12,
  TRAFFIC_NOISE_F: 500,
  TRAFFIC_NOISE_TIME: 0.15,
  TRAFFIC_NOISE_GAIN: 0.5, // × (0.4 + 0.6·sev)
  TRAFFIC_METAL_F: [190, 283],
  TRAFFIC_METAL_TIME: 0.09,
  TRAFFIC_METAL_GAIN: 0.12, // × sev
  WALL_NOISE_F: 350,
  WALL_NOISE_TIME: 0.12,
  WALL_NOISE_GAIN: 0.4, // × sev
  CANCEL_F: 1500, // highpass
  CANCEL_TIME: 0.12,
  CANCEL_GAIN: 0.1,
  GOAL_NOTES: [523.25, 659.25, 783.99, 1046.5], // C5 E5 G5 C6
  GOAL_NOTE_TIME: 0.09,
  GOAL_CHORD_TIME: 0.8,
  GOAL_GAIN: 0.1,
  WRONG_F: 110,
  WRONG_TIME: 0.2,
  WRONG_GAP: 0.3, // second beep starts after this
  WRONG_GAIN: 0.1,
};

/** v1.1 one-shots (SPEC 7.2): damage, crash, take-off / landing. */
export const SFX_V11 = {
  DAMAGE_CONTACT_MULT: 1.3, // traffic contact SE ×this
  DAMAGE_BEEP_F: [880, 660], // square, each DAMAGE_BEEP_TIME
  DAMAGE_BEEP_TIME: 0.09,
  DAMAGE_BEEP_GAIN: 0.1,
  CRASH_NOISE_F: [1200, 200], // lowpass sweep
  CRASH_NOISE_TIME: 0.9,
  CRASH_NOISE_GAIN: 0.6,
  CRASH_METAL_F: [150, 223, 310], // square
  CRASH_METAL_T: [0, 0.06, 0.14],
  CRASH_METAL_TIME: 0.12,
  CRASH_METAL_GAIN: 0.12,
  CRASH_GLASS_F: 5000, // highpass noise
  CRASH_GLASS_TIME: 0.25,
  CRASH_GLASS_GAIN: 0.15,
  CRASH_SILENCE_TAU: 0.07, // s: engine / loops fade (≈ 0.2 s to silence)
  TAKEOFF_F: [500, 1800], // bandpass noise sweep
  TAKEOFF_TIME: 0.3,
  TAKEOFF_GAIN: 0.15,
  AIR_RPM: 0.15, // engine rpm added while airborne (free spin)
  LAND_THUMP_F: [90, 40], // sine
  LAND_THUMP_TIME: 0.2,
  LAND_THUMP_GAIN: 0.3, // + LAND_THUMP_GAIN_SEV·sev
  LAND_THUMP_GAIN_SEV: 0.4,
  LAND_NOISE_F: 600, // lowpass
  LAND_NOISE_TIME: 0.1,
  LAND_NOISE_GAIN: 0.25,
  LAND_THUMP_DROP_SEV: 30, // Hz: the thump starts this much lower per sev (heavier, SPEC 13.7)
  LAND_SUB_F: [55, 28], // sine sub-thump for hard landings (sev ≥ LAND_SUB_FROM)
  LAND_SUB_FROM: 0.4,
  LAND_SUB_TIME: 0.35,
  LAND_SUB_GAIN: 0.35, // × sev
  GAP_FALL_WIND_F: [1800, 400], // v1.3 gap fall: bandpass wind sweep
  GAP_FALL_WIND_TIME: 1.3,
  GAP_FALL_WIND_GAIN: 0.2,
  GAP_FALL_THUD_DELAY: 1.4, // s: the distant crash comes a little later than an edge fall
  PIN_KIN_F: [2637, 3136], // wall near-pin award: sine pair
  PIN_KIN_TIME: 0.15,
  PIN_KIN_GAIN: 0.1,
  COURSE_OUT_WHISTLE_F: [1400, 300], // sine, falling
  COURSE_OUT_WHISTLE_TIME: 1.0,
  COURSE_OUT_WHISTLE_GAIN: 0.1,
  COURSE_OUT_THUD_F: 300, // lowpass noise: the distant crash
  COURSE_OUT_THUD_TIME: 0.4,
  COURSE_OUT_THUD_GAIN: 0.25,
  COURSE_OUT_THUD_DELAY: 1.1,
  // bosozoku (SPEC 7.2): horn melody and the warning chime
  BOSO_HORN_F: 523, // Hz base note (square)
  BOSO_HORN_STEPS: [0, 1, 2, 3, 4], // semitones; played upward or downward (alternating per horn)
  BOSO_HORN_NOTE: 0.12, // s each
  BOSO_HORN_GAIN: 0.08, // × distance falloff
  BOSO_HORN_GAP: [3, 5] as [number, number], // s between horns (deterministic from the horn index)
  BOSO_HORN_RANGE: 200, // m: only this close
  BOSO_WARN_F: [1319, 1047], // triangle, ×2
  BOSO_WARN_NOTE: 0.14,
  BOSO_WARN_REPEAT: 2,
  BOSO_WARN_GAIN: 0.12,
};
