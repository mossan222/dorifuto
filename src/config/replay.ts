// Replay (docs/SPEC_REPLAY_AND_PHOTO.md 2.8): playback speeds, seeking, the end tails, the divergence check,
// the replay cameras (TV / CINEMA / HELI / AUTO), the common camera guard and the pose-mode estimation.

export const REPLAY = {
  FORMAT_VERSION: 1, // HDAR input tape
  SPEEDS: [0.25, 0.5, 1, 2] as readonly number[],
  SPEED_DEFAULT: 2, // index into SPEEDS (1x)
  SEEK_STEP: 5, // s: ← / →
  SEEK_FINE: 1, // s: Shift + ← / →
  FRAME_STEP: 1 / 30, // s: , / . while paused
  BAR_HIDE: 3, // s after the last operation (playing only)
  FF_BUDGET_MS: 4, // ms of silent re-simulation per frame while catching up after a seek
  FINISH_TAIL: 2.0, // s of finish cruise after the goal / DNF
  WRECK_TAIL: 2.5, // s of slide after a crash / course-out
  DIVERGE_TOL: 0.5, // m: re-simulated car vs the position record of the same run → position mode
  STORAGE_PREFIX: 'hda.v1.replay.', // + mode + '.' + courseId (PB tapes only)
  CAM_TOAST: 1.2, // s: camera name shown on a switch
  DOUBLE_TAP: 0.3, // s: left / right third double tap → ∓SEEK_STEP
  CAM: {
    TRACKSIDE: {
      SPACING: 70, // m between station candidates
      /** Candidate heights over the road, tried in order (pole camera). */
      HEIGHTS_CITY: [4.5, 3, 6] as readonly number[],
      HEIGHTS_TOUGE: [3, 5, 8] as readonly number[],
      WALL_INSET: 0.1, // m inside the guard's wall margin
      STRAIGHT_KAPPA: 1 / 2000, // 1/m: flatter counts as straight (stations alternate sides)
      STILL: 0.05, // m: the guard may move a station at most this much
      MIN_COVER: 30, // m: shorter covered ranges are dropped
      RANGE_BEFORE: 20, // m before the start (sprint) where cars are seen
      RANGE_AFTER: 80, // m after the goal (the run-out)
      COVER: 60, // m: a station looks after the car this far before / after it
      COVER_STEP: 5, // m: sight line checks along its range
      APPARENT: [0.12, 0.18] as readonly [number, number], // car height share of the screen
      CAR_SIZE: 4.2, // m: what has to fill APPARENT
      FOV: [12, 45] as readonly [number, number], // deg
      LOOK_HEIGHT: 0.6, // m over the car origin
    },
    CINEMA: {
      SIDE: 4.5, // m beside the car (track frame)
      HEIGHT: 0.7, // m over the road
      AHEAD: 1.5, // m ahead of the car
      SWAY_DEG: 25, // ± sway of the angle round the car
      SWAY_PERIOD: 9, // s per back-and-forth
      LAG: 0.35, // s: smoothing of the track-frame offset
      FOV: 40,
      LOOK_HEIGHT: 0.5,
      SWITCH_ROOM: 0.7, // × SIDE: less room than this on the side → the other side (if roomier)
      SWITCH_MARGIN: 1, // m more room needed on the other side
      MIN_OVER_CAR: 0.25, // m: never under the car's origin height
    },
    HELI: {
      HEIGHT: 28, // m over the car
      BACK: 18, // m behind (along the track)
      LEAD: 6, // m: look point ahead of the car
      MIN_PITCH: 35, // deg: never flatter than this
      FOV: 35,
      LAG: 0.5, // s
      FOG_MIN_SCALE: 0.35, // the shot shrinks in fog, not below this share
      D_SHARE: 0.5, // × the car's lateral offset (centred a little toward the middle)
      LOOK_HEIGHT: 0.5, // m over the car origin
      GUARD_LOOK: 1, // m over the car origin: the guard's target
    },
    AUTO: {
      SHOT: [3.5, 7] as readonly [number, number], // s per shot
      ORDER: ['tv', 'cinema', 'heli', 'chase'] as readonly string[],
      MIN_SHOWN: 1.5, // s: an event cuts only after the current shot ran this long
    },
  },
  /** Common camera guard (2.6.3): replay cameras, the photo orbit, the TV station planning. */
  GUARD: {
    WALL_MARGIN: 0.8, // m inside the wall line (low cameras)
    LOW_H: 2.5, // m over the road: below this the camera counts as low (parapet / car height)
    CITY_CORRIDOR: 14, // m from the centre line: buildings start at CORRIDOR_HALF (16) − 2
    TOUGE_OUTSIDE: 3.5, // m beyond the wall line (the tree corridor is 4 m)
    TREE_TOP: 14, // m: tallest tree over the ground
    TREE_CLEAR: 2, // m over TREE_TOP: higher cameras may leave the corridor
    CEIL_MARGIN: 0.6, // m under an upper deck's underside
    POLE_R: 1.8, // m: gantry poles / lamp posts as cylinders
    BEAM_HALF: 1.2, // m: gantry beam half depth along the road (+ margin)
    LAMP_ARM: 2.5, // m: lamp arm reach over the road
    CAR_CLEAR: 2.5, // m from a traffic car (low cameras only)
    CAR_LIFT: 2.6, // m over the road next to a traffic car
    CUT_JUMP: 3, // m in one frame: treated as a hard cut
    FOG_SHARE: 0.45, // × fogFar: the car stays this close to HELI / TV
    MIN_CLEAR: 1.2, // m over the road / ground (replay cameras)
    PULL_STEPS: 24, // bisection steps of the orbit pull-in
    OBSTACLE_RANGE: 80, // m along the track: obstacles farther than this are not checked
    /** Obstacle boxes (gantries / lamps): reach below the road, over the top, beam depth, lamp head. */
    GANTRY_INSET: 0.4, // m: poles stand this far outside the wall line
    POLE_BELOW: 2, // m: gantry poles reach under the road (sloped ground)
    LAMP_BELOW: 3, // m: lamp posts reach under the road
    TOP_MARGIN: 0.6, // m over a gantry / lamp top
    BEAM_DEPTH: 2.4, // m: gantry beam (signs) below its top
    LAMP_HEAD: 1.2, // m: lamp arm below its top
    LAMP_ARM_R: 0.6, // × POLE_R: lamp arm radius
    LAMP_END_GAP: 2, // m: no lamps this close to the track ends
    DECK_SLACK: 0.5, // m: an upper deck counts as over the target above this
    PUSH_OUT: 0.05, // m beyond an obstacle's radius after a push
    SIGHT_STEP: 2, // m between sight-line samples
    SIGHT_GROUND: 0.3, // m: a sight line under this over the ground is blocked
    SIGHT_DECK: 0.2, // m: deck slab margin of the sight line
  },
  /** Position mode (2.5): estimating steer / slip / boost from positions. */
  KINEMATICS: {
    STEER_TAU: 0.12, // s: low-pass of the estimated steer
    COUNTER_K: 1.6, // counter-steer per rad of slip while drifting
    BOOST_FADE: 0.4, // s: boost envelope decay after the flag drops
    BRAKE_DECEL: 4, // m/s²: deceleration that lights the brake lamps without the flag
    JUMP_RESET: 0.25, // s: a larger time jump (seek) resets the filters
    SLIP_MIN_V: 0.5, // m/s: no slip angle below this speed
    STEER_MIN_V: 1, // m/s: no steer estimate below this speed
    THROTTLE_MIN_V: 1, // m/s: moving without the brake flag counts as on the throttle (sound)
  },
};

export type ReplayCamKind = 'auto' | 'chase' | 'cockpit' | 'tv' | 'cinema' | 'heli';
export const REPLAY_CAMS: readonly ReplayCamKind[] = ['auto', 'chase', 'cockpit', 'tv', 'cinema', 'heli'];
export const REPLAY_CAM_LABEL: Record<ReplayCamKind, string> = {
  auto: 'AUTO',
  chase: 'CHASE',
  cockpit: 'COCKPIT',
  tv: 'TV',
  cinema: 'CINEMA',
  heli: 'HELI',
};

export type ReplayHudMode = 'replay' | 'game' | 'none';
