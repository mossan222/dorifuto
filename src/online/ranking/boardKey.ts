// Ranking boards (SPEC 15.5 / 15.6): boardKey = "<courseId>_v<courseVersion>" (a course version bump makes
// a new board), and the board config /v1/config/boards/{boardKey} = { minMs, maxMs, enabled } computed from
// the course data (scripts/gen-online-config.mjs writes it; ranking.test.ts checks it against SPEC 15.6).
import { RANK } from '../../config/online';
import type { CourseDef } from '../../courses/CourseTypes';
import { segLength } from '../../physics/track/PathBuilder';

export function boardKey(courseId: string, courseVersion: number): string {
  return `${courseId}_v${courseVersion}`;
}

export function parseBoardKey(key: string): { courseId: string; courseVersion: number } | null {
  const m = /^(.+)_v(\d+)$/.exec(key);
  return m ? { courseId: m[1], courseVersion: Number(m[2]) } : null;
}

export function courseBoardKey(c: CourseDef): string {
  return boardKey(c.id, c.version);
}

/** Nominal path length (sum of the path segments, m). */
export function pathLength(c: CourseDef): number {
  return c.path.reduce((a, seg) => a + segLength(seg), 0);
}

/** Goal position (s): lap = start + one lap, sprint = goalS (same as RaceSim.goalSU on the nominal length). */
export function goalS(c: CourseDef): number {
  const len = pathLength(c);
  return c.type === 'lap' ? c.startS + len : (c.goalS ?? len);
}

/** Timed distance start → goal (m). */
export function measuredDistance(c: CourseDef): number {
  return goalS(c) - c.startS;
}

/** Sector distances (m): start → CP1, …, last CP → goal (same order as the splits). */
export function sectorDistances(c: CourseDef): number[] {
  const marks = [c.startS, ...c.checkpoints, goalS(c)];
  return marks.slice(1).map((s, i) => s - marks[i]);
}

export interface BoardConfig {
  minMs: number;
  maxMs: number;
  enabled: boolean;
}

/** minMs = floor(distance / RANK_MAX_AVG_SPEED · 1000), maxMs = timeLimit · 1000 (SPEC 15.6). */
export function boardConfig(c: CourseDef): BoardConfig {
  return {
    minMs: Math.floor((measuredDistance(c) / RANK.RANK_MAX_AVG_SPEED) * 1000),
    maxMs: Math.round(c.timeLimit * 1000),
    enabled: true,
  };
}

/** `/v1/config/boards` for the given courses. */
export function boardConfigs(courses: readonly CourseDef[]): Record<string, BoardConfig> {
  const out: Record<string, BoardConfig> = {};
  for (const c of courses) out[courseBoardKey(c)] = boardConfig(c);
  return out;
}
