// Track / course geometry parameters (SPEC 2.4).

export interface TrackConfig {
  LANE_WIDTH: number;
  SHOULDER_WIDTH: number;
  CONTROL_SPACING: number;
  SPLINE_SUBDIV: number;
  SAMPLE_DS: number;
  BANK_GAIN: number;
  BANK_MAX: number;
  PROJECT_BACK: number;
  PROJECT_FWD: number;
  MIN_RADIUS: number;
  HAIRPIN_MAX_RADIUS: number;
  HAIRPIN_MIN_ANGLE: number;
  HAIRPIN_MIN_DATA_RADIUS: number;
  HAIRPIN_LEAD: number;
  HAIRPIN_LEAD_MIN_RADIUS: number;
  SEPARATION_ARC: number;
  SEPARATION_DIST: number;
  CROSS_MIN_ARC: number;
  CROSS_CLEARANCE: number;
  CROSS_LATERAL_MARGIN: number;
  CROSS_GANTRY_CLEAR: number;
  MAX_GRADE: number;
  MAX_EDGE_SLOPE: number;
  DECK_DS: number;
  CHUNK_LENGTH: number;
  LAP_CLOSURE_TOL: number;
}

export const TRACK: TrackConfig = {
  LANE_WIDTH: 3.6, // m
  SHOULDER_WIDTH: 1.4, // m: outermost lane edge → guard rail (both sides)
  CONTROL_SPACING: 20, // m: path → control points (SPEC 2.2)
  SPLINE_SUBDIV: 32, // arc-length table subdivisions per spline segment
  SAMPLE_DS: 1.0, // m: resampled track spacing
  BANK_GAIN: 7.0, // rad·m: R=100 → 4°
  BANK_MAX: 6, // deg
  PROJECT_BACK: 15, // m: projection search window behind the hint
  PROJECT_FWD: 40, // m: … and ahead
  MIN_RADIUS: 50, // m (SPEC 2.8-1; v1.1: 60 → 50)
  // hairpins (SPEC 2.8-9 / 11.5): an arc — or a run of same-direction arcs with no straight in
  // between (e.g. a 360° JCT loop) — with min R ≤ HAIRPIN_MAX_RADIUS turning ≥ HAIRPIN_MIN_ANGLE in total
  HAIRPIN_MAX_RADIUS: 75, // m
  HAIRPIN_MIN_ANGLE: 150, // deg
  HAIRPIN_MIN_DATA_RADIUS: 55, // m: smallest hairpin radius in the data (10% over MIN_RADIUS)
  HAIRPIN_LEAD: 100, // m before a hairpin: straight or gentle (R ≥ HAIRPIN_LEAD_MIN_RADIUS)
  HAIRPIN_LEAD_MIN_RADIUS: 150, // m
  // separation of distant track parts (SPEC 2.8-5)
  SEPARATION_ARC: 550, // m: parts this far apart along the track …
  SEPARATION_DIST: 100, // m: … are this far apart horizontally, or grade-separated (CROSS_CLEARANCE)
  // grade-separated crossings (SPEC 2.8-5b, v1.2): deck footprints that overlap in plan view
  CROSS_MIN_ARC: 100, // m: parts closer along the track are the same deck
  CROSS_CLEARANCE: 10, // m: road surface → road surface (centre lines) where footprints overlap
  CROSS_LATERAL_MARGIN: 3, // m: footprint half width = wall line + this (parapets + air)
  CROSS_GANTRY_CLEAR: 30, // m: no START / GOAL / CP gantry under another deck within this (plan view)
  MAX_GRADE: 0.08, // (SPEC 2.8)
  MAX_EDGE_SLOPE: 0.08, // inward wall slope limit (SPEC 2.8)
  DECK_DS: 2.0, // m: deck mesh ring spacing (SPEC 8.5)
  CHUNK_LENGTH: 200, // m: render chunk
  LAP_CLOSURE_TOL: 0.01, // m: lap path end must meet its start (SPEC 2.2)
};

/**
 * Track config of a course (SPEC_TOUGE_COURSE 1.4): TRACK with the course's own overrides (`CourseDef.track`,
 * e.g. the touge shoulder / hairpin rules). Without overrides this is TRACK itself, so the other courses keep
 * exactly the same geometry and rules.
 */
export function trackConfigFor(src: { track?: Partial<TrackConfig> }): TrackConfig {
  return src.track ? { ...TRACK, ...src.track } : TRACK;
}

/** Hazard sections without guard rail (SPEC 2.8-8 / 11.3): placement limits. */
export const HAZARD_RULES = {
  MIN_LENGTH: 40, // m
  MAX_LENGTH: 120, // m
  MAX_COUNT: 2, // per course
  MIN_RADIUS: 80, // m over [sStart − LEAD, sEnd]
  LEAD: 50, // m
  CLEAR: 50, // m from start / goal / jumps / gates / merges
  AFTER_HAIRPIN: 100, // m after the end of a hairpin
};
