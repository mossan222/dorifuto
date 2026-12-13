// Landing sparks (SPEC 11.2 / 13.10): every landing throws bright, thick sparks from the four wheels; a clean
// landing (NICE LANDING!) adds a ring burst, a gap landing a bigger and faster one. Three.js math only.
import { describe, expect, it } from 'vitest';
import { LAND_SPARKS, PARTICLES } from '../src/config/fx';
import type { RenderPose } from '../src/render/CarView';
import { Particles } from '../src/render/fx/Particles';
import { landSparkCount, WreckFx } from '../src/render/fx/WreckFx';

const pose: RenderPose = { x: 0, z: 0, heading: 0, y: 5, pitch: 0, bank: 0 };

function burst(fn: (w: WreckFx) => void): Particles {
  const p = new Particles();
  const w = new WreckFx(p);
  fn(w);
  w.update(pose, 0, 40, 1 / 60);
  return p;
}

describe('landing sparks (SPEC 13.10)', () => {
  it('counts: wheels grow with landSev, NICE adds a ring, a gap the biggest ring', () => {
    expect(landSparkCount(0, 'plain')).toEqual({ wheels: LAND_SPARKS.BASE, burst: 0 });
    expect(landSparkCount(1, 'plain').wheels).toBe(LAND_SPARKS.BASE + LAND_SPARKS.SEV);
    expect(landSparkCount(0.5, 'nice').burst).toBe(LAND_SPARKS.NICE_BURST);
    expect(landSparkCount(0.5, 'gap').burst).toBeGreaterThan(landSparkCount(0.5, 'nice').burst);
    // v1.3 was 20 + 40·sev in all: at least twice as many now
    expect(landSparkCount(0.5, 'plain').wheels).toBeGreaterThanOrEqual(2 * (20 + 40 * 0.5));
  });

  it('a plain landing emits the wheel sparks; NICE more; a gap clear (land + gap event in one step) the most', () => {
    const plain = burst((w) => w.land(0.5)).count;
    const nice = burst((w) => w.land(0.5, true)).count;
    const gap = burst((w) => {
      w.land(0.5, true);
      w.gapLand();
    }).count;
    expect(plain).toBeGreaterThanOrEqual(landSparkCount(0.5, 'plain').wheels);
    expect(nice).toBeGreaterThanOrEqual(plain + LAND_SPARKS.NICE_BURST);
    expect(gap).toBeGreaterThanOrEqual(plain + LAND_SPARKS.GAP_BURST);
    expect(gap).toBeLessThanOrEqual(PARTICLES.POOL);
  });

  it('the gap ring flies out faster than the NICE ring; sparks are bright (colour > 1, not tone-mapped)', () => {
    const spread = (p: Particles) => {
      const m = p.mesh;
      let far = 0;
      const e = m.instanceMatrix.array as Float32Array;
      for (let i = 0; i < m.count; i++) far = Math.max(far, Math.hypot(e[i * 16 + 12], e[i * 16 + 14] - 40 / 60));
      return far;
    };
    const step = (p: Particles) => {
      for (let i = 0; i < 12; i++) p.update(1 / 60);
      return p;
    };
    const nice = step(burst((w) => w.land(0.5, true)));
    const gap = step(burst((w) => w.gapLand()));
    expect(spread(gap)).toBeGreaterThan(spread(nice));
    const rgb = gap.mesh.instanceColor!.array as Float32Array;
    let max = 0;
    for (let i = 0; i < gap.count * 3; i++) max = Math.max(max, rgb[i]);
    expect(max).toBeGreaterThan(1.5);
  });

  it('retry drops a pending landing', () => {
    const p = new Particles();
    const w = new WreckFx(p);
    w.land(1, true);
    w.gapLand();
    w.reset();
    w.update(pose, 0, 0, 1 / 60);
    expect(p.count).toBe(0);
  });
});
