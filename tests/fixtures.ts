// Shared test geometry (not a test file).
import type { PathSeg } from '../src/physics/track/PathBuilder';
import type { TrackSource } from '../src/physics/track/Track';

// SPEC 8.3 (midtown, Phase 4): point-symmetric half lap, repeated twice
export const MIDTOWN_HALF: PathSeg[] = [
  { kind: 'straight', length: 180 },
  { kind: 'arc', radius: 120, angle: -30 },
  { kind: 'arc', radius: 120, angle: 30 },
  { kind: 'straight', length: 100, rise: 5 },
  { kind: 'arc', radius: 90, angle: 90 },
  { kind: 'straight', length: 80 },
  { kind: 'arc', radius: 70, angle: 60 },
  { kind: 'arc', radius: 150, angle: -30 },
  { kind: 'arc', radius: 110, angle: 60, rise: -5 },
];

export const MIDTOWN_SOURCE: TrackSource = {
  origin: { x: 0, y: 16, z: 0, heading: 0 },
  path: [...MIDTOWN_HALF, ...MIDTOWN_HALF],
  type: 'lap',
  lanes: 3,
};

/** A plain straight sprint track along +Z. */
export function straightSource(length = 600, lanes: 3 | 4 = 3): TrackSource {
  return { origin: { x: 0, y: 10, z: 0, heading: 0 }, path: [{ kind: 'straight', length }], type: 'sprint', lanes };
}
