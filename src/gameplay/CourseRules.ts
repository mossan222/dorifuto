// Course validity rules (SPEC 2.8), as a pure function so that tests can feed both the real courses
// (no violation) and broken data (each rule fires). Pure TS.
import { GAP, JUMP } from '../config/jump';
import { HAZARD_RULES, trackConfigFor, type TrackConfig } from '../config/track';
import type { CourseDef, JumpDef } from '../courses/CourseTypes';
import { flight, jumpSpec } from '../physics/track/JumpProfile';
import { buildPath, segLength } from '../physics/track/PathBuilder';
import { footprintHalf } from '../physics/track/Stacking';
import { createTrackPoint, Track } from '../physics/track/Track';

/** A hairpin: one arc or a run of same-direction arcs (no straight between) — SPEC 2.8-9 / 11.5. */
export interface HairpinInfo {
  /** Path segment indices [first, last]. */
  seg0: number;
  seg1: number;
  /** Turtle arc length of the start / end (≈ spline s, SPEC 2.2). */
  sStart: number;
  sEnd: number;
  /** Smallest radius (m) and total signed angle (deg, + = right). */
  minRadius: number;
  angle: number;
}

/**
 * Hairpins of a course: same-direction arc runs with min R ≤ HAIRPIN_MAX_RADIUS turning ≥ HAIRPIN_MIN_ANGLE.
 * The default cfg applies the course's own overrides (SPEC_TOUGE_COURSE 1.4).
 */
export function findHairpins(course: Pick<CourseDef, 'path' | 'track'>, cfg: TrackConfig = trackConfigFor(course)): HairpinInfo[] {
  const out: HairpinInfo[] = [];
  const path = course.path;
  let s = 0;
  let i = 0;
  while (i < path.length) {
    const seg = path[i];
    if (seg.kind !== 'arc' || seg.angle === 0) {
      s += segLength(seg);
      i++;
      continue;
    }
    const dir = Math.sign(seg.angle);
    const s0 = s;
    let j = i;
    let minR = Infinity;
    let angle = 0;
    while (j < path.length) {
      const a = path[j];
      if (a.kind !== 'arc' || Math.sign(a.angle) !== dir) break;
      minR = Math.min(minR, a.radius);
      angle += a.angle;
      s += segLength(a);
      j++;
    }
    if (minR <= cfg.HAIRPIN_MAX_RADIUS && Math.abs(angle) >= cfg.HAIRPIN_MIN_ANGLE) {
      out.push({ seg0: i, seg1: j - 1, sStart: s0, sEnd: s, minRadius: minR, angle });
    }
    i = j;
  }
  return out;
}

const pt = createTrackPoint();

/** s ∈ [lo, hi] (closed tracks: wrapped). */
function inRange(track: Track, s: number, lo: number, hi: number): boolean {
  if (!track.closed) return s >= lo && s <= hi;
  if (hi - lo >= track.length) return true;
  return track.wrapS(s - lo) <= hi - lo;
}

function overlaps(track: Track, a0: number, a1: number, b0: number, b1: number): boolean {
  return inRange(track, a0, b0, b1) || inRange(track, b0, a0, a1);
}

/** Largest |kappa| over [lo, hi]. */
function maxKappa(track: Track, lo: number, hi: number): number {
  let k = 0;
  for (let s = lo; s <= hi + 1e-9; s += track.ds) k = Math.max(k, Math.abs(track.sampleAt(s, pt).kappa));
  return k;
}

/** Track range a jump keeps straight and free (SPEC 2.8-7; gap jumps: 2.8-10 (b)). */
export function jumpZone(j: JumpDef): [number, number] {
  if (j.kind === 'gap') return [j.s - (j.rampLength ?? GAP.GAP_RAMP_LENGTH) - 20, j.s + GAP.GAP_CLEAR_AFTER];
  return [j.s - (j.rampLength ?? JUMP.JUMP_RAMP_LENGTH) - 20, j.s + JUMP.JUMP_CLEAR_AFTER];
}

/** Track range a jump lowers the deck over (lip → back to 0), null without a drop. */
function dropZone(j: JumpDef): [number, number] | null {
  const spec = jumpSpec(j);
  if (spec.drop <= 0) return null;
  const flat = spec.kind === 'gap' ? spec.gap + GAP.GAP_LAND_FLAT : JUMP.JUMP_DROP_FLAT;
  return [spec.s, spec.s + flat + spec.drop / JUMP.JUMP_DROP_RECOVER_GRADE];
}

/** SPEC 2.8-10: gap jumps (13章). */
function validateGap(course: CourseDef, t: Track, j: JumpDef, fail: (rule: string, msg: string) => void): void {
  const spec = jumpSpec(j);
  const name = `gap jump at s ${j.s}`;
  const fmt = (x: number) => x.toFixed(1);
  const gapEnd = spec.s + spec.gap;
  const goal = course.type === 'lap' ? 0 : (course.goalS ?? t.length);
  // (a) length: GAP_MIN … min(GAP_MAX, flight(GAP_DESIGN_SPEED) − GAP_LAND_MARGIN)
  const maxGap = Math.min(GAP.GAP_MAX, flight(spec, GAP.GAP_DESIGN_SPEED).distance - GAP.GAP_LAND_MARGIN);
  if (!(spec.gap >= GAP.GAP_MIN && spec.gap <= maxGap)) fail('10a', `${name}: gap ${spec.gap} outside [${GAP.GAP_MIN}, ${fmt(maxGap)}]`);
  // (b) straight from 20 m before the ramp to GAP_CLEAR_AFTER past the lip
  const [lo, hi] = jumpZone(j);
  if (!t.closed && (lo < 0 || hi > t.length)) fail('10b', `${name}: zone outside the course`);
  else if (maxKappa(t, lo, hi) > 1 / 1000) fail('10b', `${name}: zone [${fmt(lo)}, ${fmt(hi)}] is not straight`);
  // (c) no fence; drop ≤ JUMP_DROP_MAX; the lowered landing deck keeps clear of CPs / other jumps (and of
  // the line on a lap — a sprint goal may sit on the landing deck)
  if (j.fence) fail('10c', `${name}: fence over a gap`);
  if (spec.drop < 0 || spec.drop > JUMP.JUMP_DROP_MAX) fail('10c', `${name}: drop ${spec.drop}`);
  const dz = dropZone(j);
  if (dz) {
    const lowered: [number, number] = [gapEnd, dz[1]];
    for (const cp of course.checkpoints) if (inRange(t, cp, lowered[0], lowered[1])) fail('10c', `${name}: checkpoint ${cp} on the lowered deck`);
    if (course.type === 'lap' && inRange(t, 0, lowered[0], lowered[1])) fail('10c', `${name}: the line on the lowered deck`);
    for (const o of course.jumps ?? []) {
      if (o === j) continue;
      const oz = jumpZone(o);
      if (overlaps(t, lowered[0], lowered[1], o.s - (o.rampLength ?? jumpSpec(o).rampLength), oz[1])) fail('10c', `${name}: lowered deck overlaps the jump at ${o.s}`);
    }
  }
  // (d) nothing timed / special from the ramp start to 20 m past the far edge; gates also ≥ JUMP_GATE_LEAD before the lip
  const d0 = spec.s - spec.rampLength;
  const d1 = gapEnd + 20;
  for (const cp of course.checkpoints) if (inRange(t, cp, d0, d1)) fail('10d', `${name}: checkpoint ${cp} at the gap`);
  if (inRange(t, goal, d0, d1)) fail('10d', `${name}: goal at the gap`);
  if (inRange(t, course.startS, d0, d1)) fail('10d', `${name}: start at the gap`);
  for (const g of course.gates) {
    if (inRange(t, g.s, Math.min(d0, spec.s - JUMP.JUMP_GATE_LEAD), d1)) fail('10d', `${name}: gate at ${g.s} too close`);
  }
  for (const x of course.extraLanes ?? []) if (overlaps(t, d0, d1, x.sStart, x.sEnd)) fail('10d', `${name}: overlaps a merge lane`);
  for (const hz of course.hazards ?? []) if (overlaps(t, d0, d1, hz.sStart, hz.sEnd)) fail('10d', `${name}: overlaps a hazard`);
  // (e) the traffic closed window keeps off the start and the bosozoku meeting range
  const w0 = spec.s - GAP.GAP_TRAFFIC_BEFORE;
  const w1 = gapEnd + GAP.GAP_TRAFFIC_AFTER;
  if (overlaps(t, w0, w1, course.startS - 50, course.startS + 50)) fail('10e', `${name}: closed window [${fmt(w0)}, ${fmt(w1)}] reaches the start`);
  const br = course.bosozoku?.sRange;
  if (br && overlaps(t, w0, w1, br[0], br[1])) fail('10e', `${name}: closed window [${fmt(w0)}, ${fmt(w1)}] overlaps the bosozoku range`);
}

/**
 * Check a course against SPEC 2.8 rules 1–10. Returns one message per violation (empty = valid),
 * each prefixed with its rule number (e.g. `2.8-5b`). The default cfg is TRACK with the course's own
 * overrides (`CourseDef.track`, SPEC_TOUGE_COURSE 1.4).
 */
export function validateCourse(course: CourseDef, cfg: TrackConfig = trackConfigFor(course)): string[] {
  const v: string[] = [];
  const fail = (rule: string, msg: string) => v.push(`2.8-${rule}: ${msg}`);
  let built: ReturnType<typeof buildPath>;
  try {
    built = buildPath(course.origin, course.path, course.type, cfg);
  } catch (e) {
    fail('4', (e as Error).message);
    return v;
  }
  const t = new Track(built.points, built.closed, course.lanes, course.extraLanes ?? [], cfg, built.tangents);
  const L = t.length;
  const count = t.x.length;
  const goal = course.type === 'lap' ? L : (course.goalS ?? L);
  const fmt = (x: number) => x.toFixed(1);

  // 1. curvature
  let maxK = 0;
  let maxKAt = 0;
  for (let k = 0; k < count; k++) {
    if (Math.abs(t.kappa[k]) > maxK) {
      maxK = Math.abs(t.kappa[k]);
      maxKAt = k * t.ds;
    }
  }
  if (1 / maxK < cfg.MIN_RADIUS) fail('1', `min radius ${fmt(1 / maxK)} m < ${cfg.MIN_RADIUS} at s ${fmt(maxKAt)}`);

  // 2. grade
  for (let k = 0; k < count; k++) {
    if (Math.abs(t.grade[k]) > cfg.MAX_GRADE + 1e-9) {
      fail('2', `grade ${t.grade[k].toFixed(4)} > ${cfg.MAX_GRADE} at s ${fmt(k * t.ds)}`);
      break;
    }
  }

  // 3. walls never move inward faster than MAX_EDGE_SLOPE
  const step = 0.5;
  outer3: for (let s = 0; s + step <= L; s += step) {
    const inR = (t.wallRight(s) - t.wallRight(s + step)) / step;
    const inL = (t.wallLeft(s + step) - t.wallLeft(s)) / step;
    if (inR > cfg.MAX_EDGE_SLOPE + 1e-9 || inL > cfg.MAX_EDGE_SLOPE + 1e-9) {
      fail('3', `wall moves inward too fast at s ${fmt(s)}`);
      break outer3;
    }
  }
  for (const x of course.extraLanes ?? []) {
    if (!(x.sStart < x.sTaper && x.sTaper < x.sEnd)) fail('3', `extra lane order ${x.sStart}/${x.sTaper}/${x.sEnd}`);
  }

  // 4. lap closes / sprint run-off
  if (course.type === 'lap') {
    if (course.goalS !== undefined) fail('4', 'lap course with goalS');
  } else if (course.goalS === undefined) fail('4', 'sprint course without goalS');
  else if (goal + 200 > L) fail('4', `run-off ${fmt(L - goal)} m < 200`);

  // 5. separation (a) and grade-separated crossings (b, c)
  const stride = 2;
  const half = new Float64Array(count);
  for (let k = 0; k < count; k++) half[k] = footprintHalf(t, k * t.ds, cfg);
  let worstSep: string | null = null;
  let worstCross: string | null = null;
  let crossMin = Infinity;
  for (let i = 0; i < count; i += stride) {
    for (let j = i + stride; j < count; j += stride) {
      let arc = (j - i) * t.ds;
      if (t.closed) arc = Math.min(arc, L - arc);
      if (arc < cfg.CROSS_MIN_ARC) continue;
      const h = Math.hypot(t.x[i] - t.x[j], t.z[i] - t.z[j]);
      const dy = Math.abs(t.y[i] - t.y[j]);
      if (h < half[i] + half[j] && dy < cfg.CROSS_CLEARANCE && dy < crossMin) {
        crossMin = dy;
        worstCross = `decks overlap at s ${fmt(i * t.ds)} / ${fmt(j * t.ds)} with only ${dy.toFixed(2)} m clearance (< ${cfg.CROSS_CLEARANCE})`;
      }
      if (arc >= cfg.SEPARATION_ARC && h < cfg.SEPARATION_DIST && dy < cfg.CROSS_CLEARANCE && !worstSep) {
        worstSep = `s ${fmt(i * t.ds)} / ${fmt(j * t.ds)} are ${fmt(h)} m apart (< ${cfg.SEPARATION_DIST}) and not grade-separated (Δy ${dy.toFixed(2)})`;
      }
    }
  }
  if (worstSep) fail('5a', worstSep);
  if (worstCross) fail('5b', worstCross);
  const gantries: [string, number][] = [['START', course.startS], ...course.checkpoints.map((s, i): [string, number] => [`CP${i + 1}`, s])];
  if (course.type === 'sprint') gantries.push(['GOAL', goal]);
  for (const [name, gs] of gantries) {
    t.sampleAt(gs, pt);
    for (let k = 0; k < count; k++) {
      if (Math.abs(t.deltaS(k * t.ds, gs)) < cfg.CROSS_MIN_ARC || t.y[k] <= pt.y) continue;
      if (Math.hypot(t.x[k] - pt.x, t.z[k] - pt.z) < cfg.CROSS_GANTRY_CLEAR + half[k]) {
        fail('5c', `${name} gantry at s ${fmt(gs)} is under the deck at s ${fmt(k * t.ds)}`);
        break;
      }
    }
  }

  // 6. checkpoints / start / gates / traffic lanes / medals
  if (!(course.startS >= 0 && course.startS < goal)) fail('6', `startS ${course.startS} outside [0, goal)`);
  if (!Number.isInteger(course.startLane) || course.startLane < 0 || course.startLane >= course.lanes) {
    fail('6', `startLane ${course.startLane}`);
  }
  let prev = course.startS;
  for (const cp of course.checkpoints) {
    if (!(cp > prev)) fail('6', `checkpoint ${cp} not after ${prev}`);
    prev = cp;
  }
  if (!(prev < goal)) fail('6', `last checkpoint ${prev} not before the goal ${fmt(goal)}`);
  for (const g of course.gates) {
    const span = g.lanes ?? 1;
    if (!Number.isInteger(g.lane) || g.lane < 0 || g.lane + span - 1 >= course.lanes) fail('6', `gate lane ${g.lane}`);
    if (g.s < 0 || g.s > L) fail('6', `gate s ${g.s} outside the course`);
  }
  const gs = course.gates.map((g) => g.s).sort((a, b) => a - b);
  for (let i = 1; i < gs.length; i++) if (gs[i] - gs[i - 1] < 150) fail('6', `gates ${gs[i - 1]} / ${gs[i]} < 150 m apart`);
  if (course.type === 'lap' && gs.length > 1 && gs[0] + L - gs[gs.length - 1] < 150) fail('6', 'gates < 150 m apart across the line');
  for (const st of course.traffic.streams) if (st.lane < 0 || st.lane >= course.lanes) fail('6', `traffic lane ${st.lane}`);
  const m = course.medals;
  if (!(m.gold < m.silver && m.silver < m.bronze && m.bronze <= course.timeLimit)) fail('6', 'medal times out of order');

  // 9. hairpins (before 7 / 8: hazards keep clear of hairpin exits)
  const hairpins = findHairpins(course, cfg);
  for (const hp of hairpins) {
    if (hp.minRadius < cfg.HAIRPIN_MIN_DATA_RADIUS) {
      fail('9', `hairpin at s ${fmt(hp.sStart)}: R${hp.minRadius} < ${cfg.HAIRPIN_MIN_DATA_RADIUS}`);
    }
    // the HAIRPIN_LEAD metres before it: straights or gentle arcs only
    let need = cfg.HAIRPIN_LEAD;
    let k = hp.seg0 - 1;
    while (need > 1e-6) {
      if (k < 0) {
        if (course.type !== 'lap') {
          fail('9', `hairpin at s ${fmt(hp.sStart)}: less than ${cfg.HAIRPIN_LEAD} m of lead`);
          break;
        }
        k = course.path.length - 1;
      }
      const seg = course.path[k];
      if (seg.kind === 'arc' && seg.radius < cfg.HAIRPIN_LEAD_MIN_RADIUS) {
        fail('9', `hairpin at s ${fmt(hp.sStart)}: R${seg.radius} arc within ${cfg.HAIRPIN_LEAD} m before it`);
        break;
      }
      need -= segLength(seg);
      k--;
    }
  }

  // 7. jumps (kicker); 10. gap jumps (v1.3)
  const jumps = course.jumps ?? [];
  const hazards = course.hazards ?? [];
  for (const j of jumps) {
    if (j.kind === 'gap') {
      validateGap(course, t, j, fail);
      continue;
    }
    const [lo, hi] = jumpZone(j);
    const name = `jump at s ${j.s}`;
    if (!t.closed && (lo < 0 || hi > L)) fail('7', `${name}: zone outside the course`);
    if (maxKappa(t, lo, hi) > 1 / 1000) fail('7', `${name}: zone [${fmt(lo)}, ${fmt(hi)}] is not straight`);
    for (const x of course.extraLanes ?? []) if (overlaps(t, lo, hi, x.sStart, x.sEnd)) fail('7', `${name}: overlaps a merge lane`);
    for (const hz of hazards) if (overlaps(t, lo, hi, hz.sStart, hz.sEnd)) fail('7', `${name}: overlaps a hazard`);
    if (overlaps(t, lo, hi, course.startS - 50, course.startS + 50)) fail('7', `${name}: overlaps the start`);
    for (const g of course.gates) {
      if (inRange(t, g.s, j.s - JUMP.JUMP_GATE_LEAD, j.s + JUMP.JUMP_CLEAR_AFTER)) fail('7', `${name}: gate at ${g.s} too close`);
    }
    const drop = j.drop ?? 0;
    if (drop < 0 || drop > JUMP.JUMP_DROP_MAX) fail('7', `${name}: drop ${drop}`);
    if (course.type === 'lap' && drop !== 0) fail('7', `${name}: drop on a lap course`);
  }

  // 8. hazards
  if (hazards.length > HAZARD_RULES.MAX_COUNT) fail('8', `${hazards.length} hazards > ${HAZARD_RULES.MAX_COUNT}`);
  for (const hz of hazards) {
    const name = `hazard ${hz.sStart}–${hz.sEnd}`;
    const len = hz.sEnd - hz.sStart;
    if (len < HAZARD_RULES.MIN_LENGTH || len > HAZARD_RULES.MAX_LENGTH) fail('8', `${name}: length ${len}`);
    if (maxKappa(t, hz.sStart - HAZARD_RULES.LEAD, hz.sEnd) > 1 / HAZARD_RULES.MIN_RADIUS) fail('8', `${name}: radius < ${HAZARD_RULES.MIN_RADIUS}`);
    let kSum = 0;
    let n = 0;
    for (let s = hz.sStart; s <= hz.sEnd; s += t.ds, n++) kSum += t.sampleAt(s, pt).kappa;
    const kAvg = n ? kSum / n : 0;
    if (Math.abs(kAvg) > 1 / 1000) {
      const outside = kAvg < 0 ? 'left' : 'right';
      if (hz.side !== outside) fail('8', `${name}: on the inside of the curve (must be ${outside})`);
    }
    for (const x of course.extraLanes ?? []) if (overlaps(t, hz.sStart, hz.sEnd, x.sStart, x.sEnd)) fail('8', `${name}: overlaps a merge lane`);
    for (const j of jumps) {
      const [lo, hi] = jumpZone(j);
      if (overlaps(t, hz.sStart, hz.sEnd, lo, hi)) fail('8', `${name}: overlaps a jump`);
    }
    const c = HAZARD_RULES.CLEAR;
    for (const g of course.gates) if (overlaps(t, hz.sStart, hz.sEnd, g.s - c, g.s + c)) fail('8', `${name}: gate at ${g.s} within ${c} m`);
    if (overlaps(t, hz.sStart, hz.sEnd, course.startS - c, course.startS + c)) fail('8', `${name}: near the start`);
    if (course.type === 'sprint' && overlaps(t, hz.sStart, hz.sEnd, goal - c, goal + c)) fail('8', `${name}: near the goal`);
    for (const hp of hairpins) {
      const after = t.closed ? t.wrapS(hz.sStart - hp.sEnd) : hz.sStart - hp.sEnd;
      if (after >= 0 && after < HAZARD_RULES.AFTER_HAIRPIN) fail('8', `${name}: ${fmt(after)} m after a hairpin`);
    }
  }
  return v;
}
