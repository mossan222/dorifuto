// Online multiplayer (SPEC 16). Times in ms unless noted (s where the name says so / the game clock uses s).

export const MP = {
  /** Room / frame protocol; a room with another value refuses to join (SPEC 16.3). */
  MP_PROTOCOL: 1,
  MP_MAX_PLAYERS: 4,
  /** Connected players needed for START (?debug=1: 1, SPEC 16.4). */
  MP_MIN_PLAYERS: 2,
  ROOM_CODE_RETRIES: 10,
  /** Room lifetime from createdAt (SPEC 16.3). */
  ROOM_TTL: 2 * 60 * 60 * 1000,
  /** START → GO (SPEC 16.4). */
  MP_START_DELAY: 5000,
  /** Remote cars / list / name tags, by slot (blue, yellow, green, purple; the own car stays red, SPEC 16.3). */
  MP_SLOT_COLORS: ['#3d8bff', '#ffd23d', '#3ddc84', '#b06bff'] as readonly string[],

  // ---- clock (SPEC 16.5) ----
  /** Fixed steps per frame at most while catching up (24 = 0.2 s). */
  MP_MAX_STEPS_PER_FRAME: 24,
  /** s hidden (tab) before the run is retired. */
  MP_HIDDEN_RETIRE: 5,
  /** s late at GO (course still loading, tab hidden) from which the clock jumps instead of catching up (SPEC 16.4). */
  MP_LATE_START: 0.25,

  // ---- frames (SPEC 16.6) ----
  /** Fixed steps per state frame (8 = 15 Hz, 6 = 20 Hz). */
  MP_SEND_EVERY: 8,
  /** s of frames after the own FINISH / WRECKED. */
  MP_SEND_AFTER_END: 3,

  // ---- remote cars (SPEC 16.7) ----
  MP_BUFFER: 8,
  /** s behind the newest game time the remotes are drawn at. */
  MP_INTERP_DELAY: 0.12,
  /** s of extrapolation past the newest frame, then the car stops (⏳). */
  MP_EXTRAP_MAX: 0.25,
  /** s without a frame before a remote is hidden. */
  MP_STALE_HIDE: 5,
  /** m: a new frame further than this from the drawn pose snaps instead of interpolating. */
  MP_SNAP_DIST: 15,
  /** s: time constant over which the drawn pose absorbs the jump a late frame causes (no pop). */
  MP_SMOOTH: 0.1,
  /** m/s²: cap of the acceleration used to extrapolate (from the last two frames). */
  MP_EXTRAP_ACCEL_MAX: 30,
  /** m from the own car within which remotes fade to MP_NEAR_OPACITY. */
  MP_FADE_NEAR: 6,
  MP_OPACITY: 0.85,
  MP_NEAR_OPACITY: 0.3,
  /** s to fade a waiting (⏳) remote to half its opacity. */
  MP_WAIT_FADE: 0.3,
  /** s after the last frame of a goal before the car fades out; the fade itself. */
  MP_GOAL_HIDE: 3,
  MP_GOAL_FADE: 0.5,
  /** s a course-out remote sinks before it disappears; m it sinks. */
  MP_FALL_TIME: 0.5,
  MP_FALL_DEPTH: 6,
  /** Name tags: m over the car, max distance (m), scale at that distance. */
  MP_TAG_HEIGHT: 2.2,
  MP_TAG_MAX_DIST: 300,
  MP_TAG_MIN_SCALE: 0.55,

  // ---- end of the race (SPEC 16.9 / 16.10) ----
  /** s after the time limit the race ends for everyone (missing results → dnf). */
  MP_RESULT_GRACE: 10,
  /** s after all ready players of a rematch before the host starts. */
  MP_REMATCH_AUTOSTART: 3,
  /** s the own connection may be lost before the result counts as provisional. */
  MP_LOCAL_OFFLINE_RETIRE: 15,
  /** s after the own FINISH / WRECKED before the room result shows (the end of the solo effects). */
  MP_END_SHOW_DELAY: 2.5,
  /** s the Esc retire confirmation stays armed while PLAYING (SPEC 16.2). */
  MP_RETIRE_CONFIRM: 2.5,

  // ---- HUD (SPEC 16.8) ----
  /** s a toast (KAZE FINISHED 0:48.20 / drift_king CRASHED) stays. */
  MP_TOAST_TIME: 1.5,
  /** Redraws per s of the mini list / markers (the order itself is computed every frame). */
  MP_LIST_HZ: 6,

  // ---- quick match / public rooms (SPEC 16.15) ----
  /** ms between the host's index refreshes while waiting in a public lobby. */
  LOBBY_HEARTBEAT: 20_000,
  /** ms without a refresh after which an index is stale (= the 60000 of the rules). */
  LOBBY_STALE: 60_000,
  /** Index entries read per search; rooms tried per search. */
  QM_FETCH: 20,
  QM_MAX_TRIES: 5,
  /** ms: random wait (0 … this) before the second search (two players pressing at once). */
  QM_CREATE_JITTER: 1500,
  /** ms between the searches of a lone host of a public room. */
  QM_RESCAN: 15_000,
  /** ms: public room auto start once ≥ 2 connected and everyone READY; with 4 players. */
  PUBLIC_AUTOSTART: 10_000,
  PUBLIC_AUTOSTART_FULL: 5_000,

  // ---- ?online=mock (SPEC 16.13) ----
  MOCK_LATENCY: 80,
  MOCK_JITTER: 40,
  /** Share of state frames lost. */
  MOCK_LOSS: 0.02,
  /** ± ms of each mock client's server-clock error. */
  MOCK_CLOCK_SKEW: 60,
  /** ms between the bot joins after the room is created (&mockbots=N). */
  MOCK_BOT_JOIN_GAP: 1200,
  /** &mockjoin=N: ms after the own public room is created before the first bot comes; between the next ones. */
  MOCK_JOIN_DELAY: 10_000,
  MOCK_JOIN_GAP: 3000,
  /** &mockrooms=N: the most public rooms made up on the virtual server; ms age of the stale one. */
  MOCK_ROOMS_MAX: 6,
  MOCK_STALE_AGE: 90_000,
};
