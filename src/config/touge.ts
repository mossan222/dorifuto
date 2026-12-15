// Touge (mountain pass) scenery parameters (SPEC_TOUGE_COURSE 3.x). Rendering only: physics never reads
// these. Distances in m, angles in degrees, colours as hex strings.

/** Road furniture: lines, guard rail (valley side), retaining wall (mountain side), reflectors, lamps. */
export const TOUGE_ROAD = {
  ASPHALT_COLOR: '#ffffff', // multiplies the asphalt texture
  ASPHALT_EMISSIVE: '#1a1c22', // night: the road stays readable outside the headlight pool
  EDGE_LINE_W: 0.15, // white solid outer lines
  CENTER_LINE_W: 0.15, // orange solid centre line (no overtaking line)
  CENTER_LINE_COLOR: '#ffb000',
  EDGE_LINE_COLOR: '#f4f4ee',
  LINE_Y: 0.01,
  SKIRT_DEPTH: 3.0, // side face below the wall line (hides terrain seams)
  SKIRT_COLOR: '#4a4740',
  // valley side: W-beam guard rail
  RAIL_OFFSET: 0.15, // outside the wall line
  RAIL_BOTTOM: 0.45,
  RAIL_TOP: 0.75,
  RAIL_COLOR: '#d9dde2',
  POST_SPACING: 4,
  POST_W: 0.12,
  POST_COLOR: '#9aa3ad',
  // mountain side: concrete retaining wall + gutter strip
  WALL_HEIGHT: 0.8,
  WALL_WIDTH: 0.3,
  WALL_COLOR: '#8f8c86',
  GUTTER_W: 0.45,
  GUTTER_COLOR: '#2c2e33',
  // reflectors (delineators) on the rail / wall top
  DELINEATOR_SPACING: 10,
  DELINEATOR_SIZE: 0.14,
  DELINEATOR_LEFT: '#f2f6ff',
  DELINEATOR_RIGHT: '#ffb347',
  // curve arrow boards on posts (outside of R < CHEVRON_MAX_R)
  CHEVRON_MAX_R: 160,
  CHEVRON_SPACING: 12,
  CHEVRON_SPACING_TIGHT: 8,
  CHEVRON_TIGHT_R: 80,
  CHEVRON_SIZE: 0.8,
  CHEVRON_Y: 1.5, // board centre above the road
  CHEVRON_OFFSET: 0.55, // outside the wall line
  // curve mirrors (outside of each hairpin + the extra stations below)
  MIRROR_HEIGHT: 2.6,
  MIRROR_RADIUS: 0.45,
  MIRROR_OFFSET: 1.0,
  MIRROR_POST: '#ff7a1a',
  MIRROR_FACE: '#24324f',
  MIRROR_RIM: '#ff8c2a',
  MIRROR_EXTRA_ANGLE: 100, // deg: non-hairpin corners turning at least this get a mirror at their exit
  // sodium lamp at each hairpin + an orange light pool on the road (additive decal)
  LAMP_HEIGHT: 7.5,
  LAMP_OFFSET: 1.2,
  LAMP_POLE: '#5b6470',
  LAMP_HEAD: '#ffb25a',
  POOL_RADIUS: 15,
  POOL_COLOR: '#ff9d3a',
  POOL_OPACITY: 0.55,
  GANTRY_COLOR: '#4c535d',
};

/** Cut-and-fill terrain around the road (SPEC_TOUGE_COURSE 3.2). */
export const TOUGE_TERRAIN = {
  EXAGGERATION: 1.6, // base plane slope × this
  NOISE_AMP: 8, // m
  NOISE_WAVELENGTH: 300, // m
  CUT_SLOPE: 1.5, // rise per m beyond the wall line on the cut side (≈ 56°)
  FILL_SLOPE: 1.2, // fall per m on the fill side
  EDGE_MARGIN: 0.6, // m beyond the wall line still at road height
  ROAD_SINK: 0.8, // m: terrain under the road surface (the road mesh covers it)
  CLEAR_MARGIN: 5, // m beyond EDGE_MARGIN still ROAD_SINK under the road (the cut slope starts one CELL further out)
  INFLUENCE: 60, // m: road samples constrain the ground this far
  SAMPLE_STEP: 2, // m between the constraining road samples
  // sight lines (playability)
  HAIRPIN_INNER_CLEAR: 1.0, // m over the hairpin's lowest point, inside the hairpin
  HAIRPIN_OUTER_BAND: 15, // m outside the outer wall …
  HAIRPIN_OUTER_CLEAR: 1.5, // … stays at most this above the road
  HAZARD_DROP: 3, // m: the open (no rail) side of a hazard falls away at least this …
  HAZARD_RAVINE: 20, // m: … then at FILL_SLOPE this far beyond the wall line, climbing back at CUT_SLOPE after it
  HAZARD_TAPER: 40, // m: the ravine fades out this far past the section ends
  // mountain / valley side
  SIDE_PROBE: 12, // m beyond the wall line, compared on the base surface
  SIDE_MIN_RUN: 40, // m: shorter side flips are smoothed out
  // mesh
  CELL: 6, // m grid
  TILE_CELLS: 32, // 192 m tiles
  NEAR: 220, // m: tiles within this of the road are built
  FAR_CELL: 30, // m: coarse outer mesh
  FAR_MARGIN: 700, // m around the near grid
  FAR_SINK: 1.0, // m: the coarse mesh hides under the near tiles
  // vertex colours
  GRASS: '#2f4a2a',
  GRASS_DARK: '#223a22',
  CUT_FACE: '#77746c', // concrete-framed cut slope
  CUT_FRAME: '#5d5b55',
  ROCK: '#5a5048',
  STEEP: 1.0, // slope (rise/run) above which the cut face colour is used
};

/** Roadside trees / rocks (SPEC_TOUGE_COURSE 3.3, InstancedMesh). */
export const TOUGE_PROPS = {
  TREE_COUNT: 3500,
  ROCK_COUNT: 300,
  MAX_DIST: 120, // m from the road centre line
  CORRIDOR: 4, // m beyond the wall line kept clear
  MIN_SPACING: 3.5, // m between props
  MAX_SLOPE: 50, // deg: steeper ground (cut faces) stays bare
  TRIES: 6, // candidates per wanted prop
  PINE_VALLEY_SHARE: 0.55, // share of pines on the valley side (cedars elsewhere)
  GROUP_SIZE: 384, // m: one InstancedMesh per kind per group cell (draw calls ≈ visible cells × kinds)
};

/** Night sky / far landscape (SPEC_TOUGE_COURSE 3.3). */
export const NIGHT_SKY = {
  STAR_COUNT: 1500,
  STAR_RADIUS: 900,
  STAR_SIZE: 1.6, // px
  STAR_COLOR: '#cfd8ff',
  MOON_DISTANCE: 850,
  MOON_RADIUS: 22,
  MOON_COLOR: '#fff6dc',
  MOON_HALO: 120,
  MOON_HALO_COLOR: '#6f86c8',
  RIDGE_RADIUS: 950,
  RIDGE_SEGMENTS: 96,
  RIDGE_HEIGHT: [30, 150] as readonly [number, number], // m above the camera horizon
  RIDGE_COLOR: '#070b16',
  CITY_COUNT: 2500,
  CITY_DIST: [450, 900] as readonly [number, number], // m from the course centre, downhill side (camera far 1200)
  CITY_SPREAD: 110, // deg of arc
  CITY_SIZE: 2.2, // px
  CITY_COLORS: ['#ffcf7a', '#ffb35c', '#fff1c4', '#ff9f4a', '#cfe3ff'] as readonly string[],
};

/** Pseudo headlights (SPEC_TOUGE_COURSE 3.5): an additive light pool on the road ahead of the car. */
export const HEADLIGHT = {
  NEAR: 4, // m ahead of the car
  FAR: 34,
  HALF_W_NEAR: 1.6,
  HALF_W_FAR: 5,
  ROWS: 12, // fine enough to follow crests / dips and the bank
  COLS: 8,
  LIFT: 0.05, // m above the road
  EDGE_FADE: 0.8, // m beyond the wall line over which the pool fades out (nothing lit hangs over a slope)
  COLOR: '#fff0cc',
  INTENSITY: 0.42,
  PEAK: 0.3, // 0..1 along the pool where it is brightest
};
