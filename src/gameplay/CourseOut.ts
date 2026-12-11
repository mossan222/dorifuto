// Course-out (SPEC 11.3, step 7 of SPEC 1.4): off the deck edge of a hazard section, over the parapets
// of a no-fence jump, or through the rail (breach). Pure TS, deterministic.
import type { WallHit } from '../physics/WallCollision';
import type { Track } from '../physics/track/Track';

export type CourseOutKind = 'edge' | 'jump' | 'breach';

/** The car's state for the check (after collideWalls of this step). */
export interface CourseOutInput {
  s: number;
  /** Lateral offset of the car centre. */
  d: number;
  airborne: boolean;
  /** Flying over the parapets (no-fence jump above PARAPET_CLEAR): the side walls were off. */
  overWall: boolean;
}

export class CourseOut {
  /** lil-gui「コースアウト無効」: hazards keep their wall, no jump / breach course-out. */
  disabled = false;
  /** Result of the last check. */
  out = false;
  kind: CourseOutKind = 'edge';
  side: -1 | 1 = 1;

  constructor(private readonly track: Track) {}

  /** Step 7: true when the car left the course on this step (kind / side set). */
  check(c: CourseOutInput, wall: WallHit): boolean {
    this.out = false;
    if (this.disabled) return false;
    const t = this.track;
    if (wall.breach) return this.set('breach', wall.side < 0 ? -1 : 1);
    const side: -1 | 1 = c.d < 0 ? -1 : 1;
    const beyond = side > 0 ? c.d > t.wallRight(c.s) : c.d < t.wallLeft(c.s);
    if (!beyond) return false;
    if (c.overWall) return this.set('jump', side);
    if (!c.airborne && !t.hasWall(c.s, side)) return this.set('edge', side);
    return false;
  }

  private set(kind: CourseOutKind, side: -1 | 1): boolean {
    this.out = true;
    this.kind = kind;
    this.side = side;
    return true;
  }

  reset(): void {
    this.out = false;
    this.kind = 'edge';
    this.side = 1;
  }
}
