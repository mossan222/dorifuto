// Course registry. `?course=N` is 1-based.
import { bayside } from './bayside';
import { midtown } from './midtown';
import { moonridge } from './moonridge';
import { skyline } from './skyline';
import type { CourseDef } from './CourseTypes';

export const COURSES: readonly CourseDef[] = [bayside, midtown, skyline, moonridge];

/** 1-based course number (falls back to the first course). */
export function getCourse(n: number): CourseDef {
  return COURSES[Math.min(COURSES.length, Math.max(1, Math.floor(n) || 1)) - 1];
}

export function getCourseById(id: string): CourseDef | undefined {
  return COURSES.find((c) => c.id === id);
}
