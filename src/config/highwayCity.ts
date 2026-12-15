// Elevated highway visuals and the city around it (SPEC 8.5). Rendering only (physics never reads these).

export const DECK = {
  PARAPET_HEIGHT: 1.0, // m above the road surface
  PARAPET_WIDTH: 0.35, // m top width (outside the wall line)
  RAIL_BOTTOM: 1.0, // m
  RAIL_TOP: 1.15, // m
  RAIL_WIDTH: 0.12, // m
  THICKNESS: 1.4, // m: road surface → deck underside
  LINE_Y: 0.01, // m above the surface (+ polygonOffset)
  LANE_LINE_W: 0.15, // m: white dashed lane boundary
  LANE_DASH: 8, // m
  LANE_GAP: 12, // m
  EDGE_LINE_W: 0.2, // m: solid outer edge line
  MERGE_LINE_W: 0.3, // m: thick dashed line to the merge lane
  MERGE_DASH: 6,
  MERGE_GAP: 6,
  CHECKER_LENGTH: 2, // m along the track
  CHECKER_TILE: 1, // m per checker square
  GANTRY_HEIGHT: 7.0, // m: beam top above the road
  GANTRY_POLE: 0.35, // m square poles
  GANTRY_BEAM: 0.45, // m beam depth / height
  PANEL_W: 6.0, // m
  PANEL_H: 1.5, // m
  RAMP_LENGTH: 120, // m: decorative merge ramp before sStart
  RAMP_OFFSET: 10, // m: extra lateral offset of the ramp foot
  RAMP_THICKNESS: 1.0, // m
  END_WALL_HEIGHT: 1.2, // m: barrier across a sprint deck end
  // curve arrow boards on the outer parapet (SPEC 8.5 / 6.9)
  CHEVRON_MAX_R: 160, // m: boards where the radius is below this
  CHEVRON_SPACING: 12, // m
  CHEVRON_SPACING_TIGHT: 8, // m where R < CHEVRON_TIGHT_R (SPEC 11.5)
  CHEVRON_TIGHT_R: 80, // m
  CHEVRON_SIZE: 0.8, // m square
  CHEVRON_Y: 1.65, // m: board centre above the road (on top of the parapet rail)
  // checkpoint gantry panel glow when passed
  CP_GLOW_TIME: 0.3, // s
  CP_GLOW_BRIGHTNESS: 2.6, // panel colour multiplier at the start of the glow
};

export const HIGHWAY_CITY = {
  GROUND_STREET_HALF: 12, // m: ground-level street under the deck
  SIDEWALK: 4, // m each side
  SIDEWALK_HEIGHT: 0.15, // m
  CORRIDOR_HALF: 16, // m: buildings stay this far from the centre line
  ROW_GAP: 0.5, // m: front row → back row
  BUILDING_GAP: 0.3, // m between neighbours along the street
  PLAZA_CHANCE: 0.1,
  BACK_ROW_CHANCE: 0.85, // share of front-row lots that get a tower behind
  SKYLINE_COUNT: 260,
  SKYLINE_MARGIN: 400, // m beyond the course bounds
  SKYLINE_MIN_DIST: 70, // m from the centre line
  SKYLINE_TRIES: 12, // placement attempts per skyline building
  PILLAR_SPACING: 32, // m
  PILLAR_WIDTH: 2.4, // m: procedural pillar (fallback / beam)
  CROSSBEAM_HEIGHT: 1.2, // m: cap beam under the deck
  LAMP_SPACING: 36, // m, alternating sides (left at 36k, right at 36k + 18)
  LAMP_HEIGHT: 6.5, // m
  GROUND_MARGIN: 700, // m: ground plane beyond the course bounds
  FLOOR_HEIGHT: 3.2, // m: facade texture floor height (procedural fallback buildings)
  // middle-distance rows (Kenney front / back models) behind the street front
  MID_ROW_D: [60, 92] as readonly number[], // m: near face of each row from the centre line
  MID_ROW_CHANCE: 0.85, // lot filled (else a gap / side street)
  MID_ROW_GAP: [0.5, 5] as readonly [number, number], // m between neighbours along the row
  MID_ROW_SKIP: [14, 30] as readonly [number, number], // m: side street when a lot is left empty
  // waterfront: sea beyond the course side with the fewest centre-line samples near it
  SEA_OFFSET: 130, // m: quay line beyond the course bounds
  SEA_PROBE: 250, // m: samples this close to a bounds edge count against that side
  SEA_WIDTH: 700, // m: quay → far shore
  SEA_SPAN: 1600, // m: sea extends this far beyond the bounds along the quay
  QUAY_MARGIN: 12, // m: buildings keep off the quay line
  QUAY_HEIGHT: 1.2, // m: quay wall above the water
};

/** Far skyline silhouettes (InstancedMesh, SPEC 8.5). */
export const SILHOUETTE = {
  COUNT: 520,
  TRIES: 10,
  MIN_DIST: 300, // m from every centre-line sample
  MAX_DIST: 1050, // m: beyond this the camera far plane (1200 m) clips them anyway
  GAP: 6, // m between towers
  CLUSTERS: 4, // downtown clusters (taller, denser)
  CLUSTER_RADIUS: 320, // m
  CLUSTER_SHARE: 0.45, // share of towers drawn around a cluster centre
  /** Size classes (one InstancedMesh each): footprint w × d, nominal height h (m). */
  PROTOTYPES: [
    { w: 26, d: 26, h: 70 },
    { w: 34, d: 24, h: 95 },
    { w: 30, d: 30, h: 125 },
    { w: 40, d: 28, h: 150 },
    { w: 24, d: 24, h: 180 },
    { w: 36, d: 36, h: 220 },
  ] as readonly { w: number; d: number; h: number }[],
  /** Selection weights of the prototypes outside / inside a cluster. */
  WEIGHTS: [5, 5, 4, 2, 1, 0.5] as readonly number[],
  CLUSTER_WEIGHTS: [1, 2, 3, 4, 3, 2] as readonly number[],
  SCALE_JITTER: 0.12, // ± per-instance size variation
  BAY: 4, // m: window bay width (texture repeat)
  FLOOR: 4, // m: floor height (texture repeat)
  HAZE_NEAR: 150, // m: own aerial-perspective fade (starts with the scene fog, which ends at 650 m)
  HAZE_FAR: 1150, // m: fully horizon-coloured before the far plane
  HAZE_MAX: 1.0,
};

/** Ground plane city-block texture (one repeat covers 3 × 3 blocks). */
export const GROUND_BLOCKS = {
  BLOCK: 90, // m per block incl. half the street on each side
  STREET: 14, // m
  SIDEWALK: 3, // m
};

/** Hazard section visuals (render/builders/HazardView.ts, SPEC 11.3 / 8.5 v1.1). */
export const HAZARD_VIEW = {
  POLE_SPACING: 5, // m: red / white delineators along the open edge
  POLE_HEIGHT: 1.0, // m
  POLE_RADIUS: 0.06, // m
  POLE_INSET: 0.25, // m inside the deck edge
  ZEBRA_WIDTH: 1.1, // m of red / white zebra on the shoulder, from the edge inward
  ZEBRA_REPEAT: 3, // m along the track per texture repeat
  SIGN_AT: [150, 60], // m before the section: `⚠ ガードレールなし`, then `DANGER` with the arrow
  SIGN_W: 2.6, // m
  SIGN_H: 0.65, // m
  SIGN_Y: 2.4, // m: panel centre above the parapet top
  POST_W: 0.14, // m square post
  BLINK_HZ: 2, // amber blinking
  BLINK_DIM: 0.35, // brightness in the off phase
  END_CAP: 0.05, // m: grey cap closing the cut parapet ends
};

/** Hairpin decoration (render/builders/HairpinSigns.ts, SPEC 11.5). */
export const HAIRPIN_VIEW = {
  SIGN_AT: 200, // m before the hairpin: overhead `HAIRPIN` + advisory speed
  SIGN_HEIGHT: 6.2, // m: panel centre above the road
  // touge (no deck above): higher, so passing under it the panel stays above the car view / top HUD
  SIGN_HEIGHT_TOUGE: 8.2, // m
  SIGN_W: 7, // m
  SIGN_H: 1.8, // m
  SPEED_STEP: 5, // km/h: advisory speed rounded to this
  BOARDS_AT: [150, 100, 50], // m before: braking boards on the outside
  // SPEC_TOUGE_COURSE 1.5 (switchbacks): nothing inside the previous hairpin — signs / boards not before its end + PREV_CLEAR;
  // the overhead sign moves up to there while it still leaves MIN_SIGN_LEAD before the hairpin, else it is left out
  PREV_CLEAR: 10, // m
  MIN_SIGN_LEAD: 40, // m
  BOARD_W: 1.2, // m
  BOARD_H: 0.9, // m
  BOARD_Y: 1.6, // m: board centre above the parapet top
  BOARD_POST: 0.12, // m
  CURB_WIDTH: 0.6, // m: red / white curb on the inner shoulder, from the lane edge outward
  CURB_BLOCK: 2, // m per red / white block
};
