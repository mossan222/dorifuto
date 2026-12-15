// Colour palette (SPEC 6.4). Bright, low-poly, pop.

export const PALETTE = {
  skyTop: '#4fa6ec',
  skyHorizon: '#dff1ff', // also the fog colour
  skySunGlow: '#fff3d9',
  ground: '#b3aea6', // paved plaza / lots between buildings
  groundStreet: '#8d8a86',
  groundSidewalk: '#c9c3b8',
  groundParking: '#a19d97',
  groundPark: '#9fc48a',
  groundParkDark: '#86b375',
  sea: '#3f8fc9',
  quay: '#c4bfb5',
  towerTints: ['#d7e3ee', '#c9d6e6', '#e6e1d8', '#bfcad6', '#dcd4e8', '#cfe0dc'],
  towerGlass: '#5d7fa6',
  towerBand: '#eef3f8',

  asphalt: '#3d414b',
  lineWhite: '#f4f4ee',
  sidewalk: '#ddd3c3',
  sidewalkAlt: '#cdc1ae',
  curb: '#ebe6dc',

  buildings: ['#f2a65a', '#7fc8f8', '#ffd166', '#ef8a8a', '#a0d995', '#c3b1e1', '#f4efe4'],
  window: '#35557a',
  windowGlint: '#9fd0ff',
  roofUnit: '#b9bec6',

  trunk: '#8b5a3c',
  leaf: '#5cbf6a',
  leafDark: '#3fa35a',

  lampPole: '#5b6470',
  lampHead: '#fff3b0',
  guardrail: '#eef1f4',
  guardPost: '#9aa3ad',
  cone: '#ff7a1a',
  coneStripe: '#ffffff',
  coneBase: '#2b2f36',

  carPaint: '#ff4d3d',
  // v1.5 skins (config/skins.ts): REQUIEM (hearse) / TOUGE PANDA; the locked preview silhouette
  skinHearsePaint: '#0d0e12',
  skinHearseCurtain: '#3b3444',
  skinChrome: '#dfe5ec',
  skinPandaWhite: '#f3f3ef',
  skinPandaBlack: '#15161a',
  skinSilhouette: '#08090c',
  // first-person interiors (docs/SPEC_COCKPIT_AND_INTRO_CAM.md 2.8): dash, meter faces / lighting
  cockpitDash: '#22252b',
  cockpitDial: '#0b0c10',
  cockpitMeterWhite: '#f2f4f8',
  cockpitMeterLilac: '#c9b8ff',
  cockpitMeterLcd: '#9cff6a',
  cockpitNeedleRed: '#ff3b30',
  // traffic (SPEC 4.1): bright, high contrast on the dark asphalt; no red (the player's colour)
  trafficPaints: ['#ffffff', '#ffd23f', '#5cc8ff', '#ff9f43', '#5fe3b0', '#c7a6ff'],
  truckCargo: '#fbfaf4',
  truckChassis: '#1e2126',
  blinker: '#ffb31a',
  trafficTail: '#ff2020',
  trafficShadow: '#05070a',
  parkedPaints: ['#5c7cfa', '#f4f4f4', '#ffd166', '#4cc9a0', '#9aa3ad'],
  carTrim: '#2b2f36',
  glass: '#1c2736',
  rim: '#d3d9e0',
  tire: '#1d1f23',
  headlight: '#fff6cf',
  taillight: '#9e1015',
  taillightOn: '#ff2a2a',
  reverseLight: '#f2f2f2',
  exhaustPipe: '#aab2bc',

  // elevated highway (SPEC 8.5)
  deckParapet: '#c9c6bf',
  deckSide: '#b4b0a8',
  deckBottom: '#8f8b84',
  deckRail: '#dfe4ea',
  rampTop: '#55595f',
  gantry: '#5b6470',
  signPanel: '#1f6f43', // highway sign green
  signText: '#ffffff',
  curveSign: '#ffd21f', // curve arrow board (yellow) …
  curveSignArrow: '#1d1f23', // … with black chevrons
  checkerDark: '#1d1f23',
  checkerLight: '#f4f4ee',
  pillar: '#bdb8ae',

  // mini-turbo stages / boost / deltas (SPEC 5.3 / 6.6 / 9.2)
  sparkDust: '#c8c2b8',
  mt1: '#3fa9ff',
  mt2: '#ff9a1f',
  mt3: '#c04bff',
  boost: '#33e6ff',
  deltaGood: '#3ddc84',
  deltaBad: '#ff4d4d',

  sun: '#fff1d6',
  hemiSky: '#e3f3ff',
  hemiGround: '#c8b693',
} as const;
