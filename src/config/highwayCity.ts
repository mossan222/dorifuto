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
};
