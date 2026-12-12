// Course jumps (SPEC 11.2): ramp shape, the airborne model, landing and the jump visuals. Mutable for
// the debug panel.

export const JUMP = {
  JUMP_RAMP_LENGTH: 24, // m: default ramp length before the lip
  JUMP_LIP_HEIGHT: 0.9, // m
  JUMP_ANGLE: 12, // deg: launch angle
  JUMP_GRAVITY: 18, // m/s² (heavier than real, arcade)
  JUMP_MIN_SPEED: 10, // m/s along the track needed to take off
  JUMP_DROP_MAX: 3, // m: step-down of the landing deck
  JUMP_DROP_FLAT: 120, // m of lowered deck after the lip
  JUMP_DROP_RECOVER_GRADE: 0.05, // then back to 0 at this grade
  JUMP_CLEAR_AFTER: 110, // m after the lip that must stay straight / free (landing zone)
  JUMP_GATE_LEAD: 40, // m: gates at least this far before a lip (or after the landing zone)
  AIR_YAW_MAX: 0.35, // rad/s: steering in the air only trims the attitude
  AIR_YAW_RESPONSE: 4, // 1/s
  PARAPET_CLEAR: 1.15, // m: above this the parapets no longer stop the car (fence: false)
  /** Roof height per traffic type: flying higher clears the car (SPEC 11.2). */
  TRAFFIC_HEIGHT: { sedan: 1.4, van: 1.9, truck: 3.2, bosozoku: 1.3 } as Record<string, number>,
  GATE_MAX_H: 0.5, // m: gates do not fire above this
  LAND_FULL_VY: 16, // m/s sink speed for landSev = 1
  LAND_CLEAN_SLIP: 8, // deg: body vs travel direction for a clean landing
  LAND_CLEAN_TRACK: 10, // deg: travel direction vs track
  LAND_ROUGH_LOSS: 0.15, // speed share lost by a rough landing (at 30° past LAND_CLEAN_SLIP)
  LAND_ROUGH_RANGE: 30, // deg over which the loss ramps up
  JUMP_PITCH_GAIN: 0.7, // body pitch in the air = −atan2(vy, v)·this
  JUMP_CAM_Y_RATE: 4, // 1/s camera height follow while airborne
  V_REF_LANDING: 46, // m/s: the landing zone strip is drawn around the landing point at this speed
  LANDING_ZONE_HALF: 25, // m
};

/** Jump visuals (render only). */
export const JUMP_VIEW = {
  PITCH_RATE: 6, // 1/s body pitch follow in the air (and back to 0 after landing)
  LAND_SINK: 0.14, // m body sink at landSev 1
  LAND_SINK_TIME: 0.15, // s
  LAND_SPARKS_BASE: 20, // particles per landing (+ LAND_SPARKS_SEV·landSev)
  LAND_SPARKS_SEV: 40,
  CAM_FOV: 3, // deg added to the FOV while airborne
  PAINT_AT: [200, 100], // m before the lip: JUMP road paint + overhead sign
  SIGN_HEIGHT: 6.2, // m: sign panel centre above the road
  SIGN_W: 7, // m
  SIGN_H: 1.8,
  LIP_LINE: 0.35, // m: white line at the lip
  CHEVRON_REPEAT: 6, // m per chevron along the ramp
  ZONE_OPACITY: 0.35,
  ZONE_COLOR: '#3ddc84',
  RAMP_SEGMENTS: 8,
  STEP_STRIPE: 1.2, // m per caution-stripe repeat on a step-down face
};
