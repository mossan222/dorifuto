// Colour palette (SPEC 6.4). Bright, low-poly, pop.

export const PALETTE = {
  skyTop: '#4fa6ec',
  skyHorizon: '#dff1ff', // also the fog colour
  skySunGlow: '#fff3d9',
  ground: '#b3aea6', // paved plaza / lots between buildings

  asphalt: '#3d414b',
  lineWhite: '#f4f4ee',
  guidePaint: '#ffc21a', // drift guide chevrons / dashed line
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
  parkedPaints: ['#5c7cfa', '#f4f4f4', '#ffd166', '#4cc9a0', '#9aa3ad'],
  carTrim: '#2b2f36',
  glass: '#1c2736',
  rim: '#d3d9e0',
  tire: '#1d1f23',
  headlight: '#fff6cf',
  taillight: '#9e1015',
  taillightOn: '#ff2a2a',
  reverseLight: '#f2f2f2',

  sun: '#fff1d6',
  hemiSky: '#e3f3ff',
  hemiGround: '#c8b693',
} as const;
