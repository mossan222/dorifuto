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

/** v1.3 gap jumps (SPEC 13.4): a missing piece of the elevated road between the lip and the far deck. */
export const GAP = {
  GAP_RAMP_LENGTH: 40, // m: gap-type defaults (overridable per jump)
  GAP_LIP_HEIGHT: 1.5, // m
  GAP_ANGLE: 14, // deg
  GAP_DROP: 2.0, // m: the far deck sits this much lower
  GAP_MIN: 25, // m (SPEC 2.8-10 (a))
  GAP_MAX: 70, // m
  GAP_DESIGN_SPEED: 47, // m/s: full-throttle cruise; must clear gap + GAP_LAND_MARGIN at this take-off speed (13.10: tight)
  GAP_LAND_MARGIN: 5, // m
  GAP_LAND_FLAT: 120, // m of lowered landing deck from the far edge (then back to 0 at JUMP_DROP_RECOVER_GRADE)
  GAP_CLEAR_AFTER: 150, // m after the lip that stay straight (SPEC 2.8-10 (b))
  GAP_EDGE_CATCH: 0.6, // m below the far deck still caught at the edge
  GAP_CATCH_LOSS: 0.25, // speed share lost by an edge catch
  GAP_RESPAWN_AFTER: 30, // m after the far edge: untimed runs are put back there
  GAP_RESPAWN_SPEED: 30, // m/s
  GAP_TRAFFIC_BEFORE: 200, // m: traffic / bosozoku closed window [lip − this, gapEnd + GAP_TRAFFIC_AFTER]
  GAP_TRAFFIC_AFTER: 150, // m
  GAP_TRAFFIC_FADE: 0.3, // s: traffic scales 1 → 0 / 0 → 1 at the window edges (visual)
  GAP_WARN_AT: [400, 200], // m before the lip: signs, HUD warning
  GAP_CAM_PULLBACK: 2.5, // m extra follow distance in a gap flight
  GAP_CAM_RISE: 1.2, // m extra camera height
  GAP_CAM_FOV: 5, // deg
  GAP_CAM_IN: 0.3, // s to blend in at the take-off
  GAP_CAM_OUT: 0.4, // s to blend back after the landing
  GAP_BOT_MARGIN: 3, // m landing margin the bot must keep (SPEC 13.6 / 13.10)
  GAP_BOT_MARGIN_MAX: 12, // m: 13.10 — the bot's margin stays below this (the gap is tight, not easy)
  GAP_SPEED_ROUND: 5, // km/h: vRec / vMin are shown rounded up to this
};

/** Jump visuals (render only). */
export const JUMP_VIEW = {
  PITCH_RATE: 6, // 1/s body pitch follow in the air (and back to 0 after landing)
  LAND_SINK: 0.14, // m body sink at landSev 1
  LAND_SINK_TIME: 0.15, // s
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

/** v1.3 gap visuals (SPEC 13.7 / 13.5, render only). */
export const GAP_VIEW = {
  ZEBRA_LENGTH: 6, // m of yellow-black band on the ramp before the lip
  STRIPE: 1.2, // m per caution-stripe repeat (zebra, far edge face)
  CAP_COLOR: '#8f8b84', // concrete cross-section at both deck ends
  REBAR_COLOR: '#2e2c2a', // dark rebar dots on the cut face
  REBAR_STEP: 0.45, // m between dots across
  REBAR_SIZE: 0.12, // m
  REBAR_DEPTHS: [0.3, 1.1], // m below the deck top: two rows
  ABUT_DEPTH: 3, // m: abutment under each deck end (along the track)
  ABUT_CLEAR: 6, // m: no pillar / lamp this close to a gap end (the abutment stands there)
  BEACON_HZ: 2, // red rotating beacons on the parapet ends at the lip
  BEACON_SIZE: 1.3, // m glow quad
  BEACON_Y: 0.35, // m above the parapet top
  BEACON_COLOR: '#ff2a1a',
  BEACON_MIN: 0.25, // opacity floor of the pulse
  LIGHT_LENGTH: 30, // m of landing guide lights from the far edge
  LIGHT_ROWS: 6, // rows (every LIGHT_LENGTH / LIGHT_ROWS m)
  LIGHT_SPACING: 1.5, // m between LEDs across
  LIGHT_HZ: 6, // chase steps per second (near → far)
  LIGHT_COLOR: '#3dff6a',
  LANDING_PAINT_AT: 40, // m past the far edge: `LANDING ▲` paint centre
  PAINT_HALF: 6, // m half length of the road paint
  SIGN_COLOR: '#ffb000', // amber advance signs
  CLOSURE_SIGN_LEAD: 60, // m: the 本線通行止め sign stands this far before the traffic window entry (the exit ramp)
};
