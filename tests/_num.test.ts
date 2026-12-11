import { appendFileSync, writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { COURSES } from '../src/courses';
import { Track } from '../src/physics/track/Track';
import { footprintHalf } from '../src/physics/track/Stacking';
import { buildPath } from '../src/physics/track/PathBuilder';
const OUT = 'C:/Users/qyou9/AppData/Local/Temp/claude/s/538966501240/scratchpad/num.txt';
const log = (s: string) => appendFileSync(OUT, s + '\n');
it('num', () => {
  writeFileSync(OUT, '');
  for (const c of COURSES) {
    const t = Track.fromSource(c);
    const b = buildPath(c.origin, c.path, c.type);
    const n = t.x.length; let mg = 0, mgAt = 0;
    for (let k = 0; k < n; k++) if (Math.abs(t.grade[k]) > mg) { mg = Math.abs(t.grade[k]); mgAt = k; }
    let minSep = Infinity, sepInfo = '', cross = '', crossMin = Infinity;
    for (let i = 0; i < n; i += 2) for (let j = i + 2; j < n; j += 2) {
      let arc = j - i; if (t.closed) arc = Math.min(arc, n - arc);
      const h = Math.hypot(t.x[i] - t.x[j], t.z[i] - t.z[j]); const dy = Math.abs(t.y[i] - t.y[j]);
      if (arc >= 550 && dy < 10 && h < minSep) { minSep = h; sepInfo = `${i}/${j}`; }
      if (arc >= 100 && h < footprintHalf(t, i) + footprintHalf(t, j) && h < crossMin) { crossMin = h; cross = `${i}/${j} h ${h.toFixed(1)} dy ${dy.toFixed(1)}`; }
    }
    log(`${c.id} L ${t.length.toFixed(1)} turtle ${b.length.toFixed(1)} maxGrade ${mg.toFixed(4)} @${mgAt} minSep(not stacked) ${minSep.toFixed(1)} ${sepInfo} crossing ${cross}`);
  }
});
