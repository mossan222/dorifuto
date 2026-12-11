// Course jumps (SPEC 11.2). Only the values the course rules (SPEC 2.8-7) need so far; the airborne
// physics parameters are added with TASKS 5-6.

export const JUMP = {
  JUMP_RAMP_LENGTH: 24, // m: default ramp length before the lip
  JUMP_LIP_HEIGHT: 0.9, // m
  JUMP_ANGLE: 12, // deg: launch angle
  JUMP_DROP_MAX: 3, // m: step-down of the landing deck
  JUMP_CLEAR_AFTER: 110, // m after the lip that must stay straight / free (landing zone)
  JUMP_GATE_LEAD: 40, // m: gates at least this far before a lip (or after the landing zone)
};
