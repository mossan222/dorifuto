// Race flow parameters (SPEC 1.2 / 2.10 / 5.2 / 6.10 / 9.5).

export const RACE = {
  COUNT_STEP: 0.45, // s per countdown number (3 · 2 · 1 · GO)
  FINISH_TIME: 1.2, // s in FINISH before RESULT
  WRONG_WAY_SPEED: 2, // m/s along the track (−: backwards)
  WRONG_WAY_TIME: 1.0, // s going backwards before WRONG WAY shows
  NEW_RECORD_SLOW_SCALE: 0.4, // timeScale during the NEW RECORD slow-mo
  NEW_RECORD_SLOW_TIME: 0.5, // s (real) at that scale
  NEW_RECORD_SLOW_EASE: 0.3, // s (real) back to 1.0
  // WRECKED slow-mo (SPEC 6.10, v1.1): crash 0.3 for 0.7 s, course-out 0.5 for 0.5 s, then 0.3 s back to 1.0
  CRASH_SLOW_SCALE: 0.3,
  CRASH_SLOW_TIME: 0.7,
  COURSE_OUT_SLOW_SCALE: 0.5,
  COURSE_OUT_SLOW_TIME: 0.5,
  WRECK_SLOW_EASE: 0.3,
  BOT_WRECK_RETRY: 2.0, // s (real): ?bot=1 retries by itself after a crash / course-out (SPEC 11.6)
  CP_DELTA_SHOW: 2.5, // s a checkpoint split stays on screen
  DNF_WARN_TIME: 3, // s before the time limit the timer blinks red
  PREWARM_DELAY: 1.0, // s (real) in TITLE / COURSE_SELECT / RESULT before the next unbuilt course is built (SPEC 10.4)
  DEMO_RESTART_MARGIN: 80, // m before the end of a sprint course the title demo starts over (SPEC 9.5)
};
