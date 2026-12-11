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
  MIN_RADIUS: 60, // m (SPEC 2.8)
  MAX_GRADE: 0.08, // (SPEC 2.8)
  MAX_EDGE_SLOPE: 0.08, // inward wall slope limit (SPEC 2.8)
  DECK_DS: 2.0, // m: deck mesh ring spacing (SPEC 8.5)
  CHUNK_LENGTH: 200, // m: render chunk
  LAP_CLOSURE_TOL: 0.01, // m: lap path end must meet its start (SPEC 2.2)
};
