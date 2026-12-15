// Crash and landing effects (SPEC 11.1 / 11.2): a 60-spark burst at the contact point and 16 dark debris
// boxes that fly, tumble and come to rest on the road; landing sparks from the four wheels. v1.1 course-out
// (SPEC 11.3): the breach burst (80 sparks + 8 parapet pieces) and CourseOutFall, the visual fall of the
// car off the deck. One InstancedMesh for the debris, game time, cleared on retry.
import * as THREE from 'three';
import { CONTACT_SPARKS, LAND_SPARKS, WRECK_FX } from '../../config/fx';
import { TUNING } from '../../config/tuning';
import type { RenderPose } from '../CarView';
import type { Particles } from './Particles';

const C0 = new THREE.Color(CONTACT_SPARKS.COLOR_START);
const C1 = new THREE.Color(CONTACT_SPARKS.COLOR_END);
const DARK = new THREE.Color(WRECK_FX.DEBRIS_COLOR);
const GREY = new THREE.Color(WRECK_FX.BREACH_DEBRIS_COLOR);
// landing sparks (13.10): over-bright colours (additive, not tone-mapped)
const L0 = new THREE.Color(LAND_SPARKS.COLOR_START).multiplyScalar(LAND_SPARKS.BRIGHT);
const L1 = new THREE.Color(LAND_SPARKS.COLOR_END).multiplyScalar(LAND_SPARKS.BRIGHT);
const LG = new THREE.Color(LAND_SPARKS.GAP_COLOR).multiplyScalar(LAND_SPARKS.BRIGHT);

/** Kind of landing for the spark amount (13.10). */
export type LandKind = 'plain' | 'nice' | 'gap';

/** Sparks of one landing: wheel sparks (BASE + SEV·sev) plus the NICE / gap ring burst. */
export function landSparkCount(sev: number, kind: LandKind, c = LAND_SPARKS): { wheels: number; burst: number } {
  const wheels = Math.round(c.BASE + c.SEV * Math.max(0, Math.min(1, sev)));
  const burst = kind === 'gap' ? c.GAP_BURST : kind === 'nice' ? c.NICE_BURST : 0;
  return { wheels, burst };
}
const rand = (a: number, b: number) => a + (b - a) * Math.random();
const tmpM = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpE = new THREE.Euler();
const tmpP = new THREE.Vector3();
const tmpS = new THREE.Vector3();
const WHEEL_X = [1, -1, 1, -1];
const WHEEL_Z = [1, 1, -1, -1];

export class WreckFx {
  readonly mesh: THREE.InstancedMesh;
  private readonly n = WRECK_FX.DEBRIS;
  private readonly pos = new Float32Array(WRECK_FX.DEBRIS * 3);
  private readonly vel = new Float32Array(WRECK_FX.DEBRIS * 3);
  private readonly rot = new Float32Array(WRECK_FX.DEBRIS * 3);
  private readonly spin = new Float32Array(WRECK_FX.DEBRIS * 3);
  private readonly size = new Float32Array(WRECK_FX.DEBRIS);
  private ground = 0;
  private age = -1;
  /** Debris pieces in use (the rest stay at scale 0). */
  private active = 0;
  /** Pending burst (x, y, z, vx, vz, breach 0/1) for the next update. */
  private pending: number[] | null = null;
  private pendingLand = -1;
  private pendingKind: LandKind = 'plain';

  constructor(private particles: Particles) {
    const geo = new THREE.BoxGeometry(1, 0.5, 1);
    const mat = new THREE.MeshLambertMaterial({ color: '#ffffff' });
    this.mesh = new THREE.InstancedMesh(geo, mat, WRECK_FX.DEBRIS);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(WRECK_FX.DEBRIS * 3), 3);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.visible = false;
  }

  /** Crash at world (x, y = road, z) with the car velocity: sparks + debris on the next update. */
  crash(x: number, y: number, z: number, vx: number, vz: number): void {
    this.pending = [x, y, z, vx, vz, 0];
  }

  /** Breach through the rail (SPEC 11.3): 80 sparks + 8 grey parapet pieces on the next update. */
  breach(x: number, y: number, z: number, vx: number, vz: number): void {
    this.pending = [x, y, z, vx, vz, 1];
  }

  /** Landing with severity 0..1: sparks from the four wheels on the next update (clean: NICE LANDING burst). */
  land(sev: number, clean = false): void {
    this.pendingLand = sev;
    if (clean && this.pendingKind === 'plain') this.pendingKind = 'nice';
  }

  /** The landing of this step cleared a gap (13.10): the biggest burst. */
  gapLand(): void {
    this.pendingKind = 'gap';
    if (this.pendingLand < 0) this.pendingLand = 0.5;
  }

  reset(): void {
    this.pending = null;
    this.pendingLand = -1;
    this.pendingKind = 'plain';
    this.age = -1;
    this.mesh.visible = false;
  }

  /** Landing sparks (13.10): bright, thick sparks from the four wheels, plus a radial ring burst (NICE / gap). */
  private landBurst(pose: RenderPose, vx: number, vz: number, sev: number, kind: LandKind): void {
    const L = LAND_SPARKS;
    const { wheels, burst } = landSparkCount(sev, kind);
    const per = Math.ceil(wheels / 4);
    const sin = Math.sin(pose.heading);
    const cos = Math.cos(pose.heading);
    const hx = TUNING.CAR_WIDTH / 2 - 0.15;
    const hz = TUNING.WHEELBASE / 2;
    const y = pose.y + 0.05;
    for (let w = 0; w < 4; w++) {
      const lx = WHEEL_X[w] * hx;
      const lz = WHEEL_Z[w] * hz;
      const px = pose.x + lx * cos + lz * sin;
      const pz = pose.z - lx * sin + lz * cos;
      for (let i = 0; i < per; i++) {
        const a = rand(0, Math.PI * 2);
        const sp = rand(0.3, 1) * L.SPEED;
        this.particles.emit(px, y, pz, vx * L.CAR_VEL + Math.cos(a) * sp, rand(L.UP_MIN, L.UP_MAX), vz * L.CAR_VEL + Math.sin(a) * sp, rand(L.LIFE_MIN, L.LIFE_MAX), CONTACT_SPARKS.GRAVITY, L0, L1, L.WIDTH, L.LENGTH);
      }
    }
    if (burst === 0) return;
    const gap = kind === 'gap';
    const speed = gap ? L.GAP_SPEED : L.NICE_SPEED;
    const up = gap ? L.GAP_UP_MAX : L.NICE_UP_MAX;
    for (let i = 0; i < burst; i++) {
      const a = (i / burst) * Math.PI * 2 + rand(-0.05, 0.05);
      const sp = rand(0.55, 1) * speed;
      const c0 = gap && i % 2 === 0 ? LG : L0;
      this.particles.emit(pose.x, y, pose.z, vx * L.CAR_VEL + Math.cos(a) * sp, rand(L.UP_MIN, up), vz * L.CAR_VEL + Math.sin(a) * sp, rand(L.BURST_LIFE_MIN, L.BURST_LIFE_MAX), CONTACT_SPARKS.GRAVITY, c0, L1, L.WIDTH, L.LENGTH);
    }
  }

  update(pose: RenderPose, vx: number, vz: number, dt: number): void {
    const c = WRECK_FX;
    if (this.pending) {
      const [x, y, z, cvx, cvz, br] = this.pending;
      this.pending = null;
      const breach = br === 1;
      const sparks = breach ? c.BREACH_SPARKS : c.SPARKS;
      this.active = breach ? Math.min(c.BREACH_DEBRIS, this.n) : this.n;
      for (let i = 0; i < sparks; i++) {
        const a = rand(0, Math.PI * 2);
        const sp = rand(0.3, 1) * c.SPARK_SPEED;
        this.particles.emit(x, y + c.SPARK_Y, z, cvx * 0.4 + Math.cos(a) * sp, rand(1, 6), cvz * 0.4 + Math.sin(a) * sp, rand(0.25, 0.6), CONTACT_SPARKS.GRAVITY, C0, C1);
      }
      this.ground = y;
      for (let i = 0; i < this.n; i++) this.mesh.setColorAt(i, breach ? GREY : DARK);
      this.mesh.instanceColor!.needsUpdate = true;
      for (let i = 0; i < this.n; i++) {
        const a = rand(0, Math.PI * 2);
        const sp = rand(0.2, 1) * c.DEBRIS_SPEED;
        const k = i * 3;
        this.pos[k] = x;
        this.pos[k + 1] = y + 0.6;
        this.pos[k + 2] = z;
        this.vel[k] = cvx * c.DEBRIS_CAR_VEL + Math.cos(a) * sp;
        this.vel[k + 1] = rand(c.DEBRIS_UP_MIN, c.DEBRIS_UP_MAX);
        this.vel[k + 2] = cvz * c.DEBRIS_CAR_VEL + Math.sin(a) * sp;
        for (let j = 0; j < 3; j++) {
          this.rot[k + j] = rand(0, Math.PI * 2);
          this.spin[k + j] = rand(-c.DEBRIS_SPIN, c.DEBRIS_SPIN);
        }
        this.size[i] = i >= this.active ? 0 : breach ? rand(c.BREACH_DEBRIS_SIZE[0], c.BREACH_DEBRIS_SIZE[1]) : rand(c.DEBRIS_SIZE_MIN, c.DEBRIS_SIZE_MAX);
      }
      this.age = 0;
    }
    if (this.pendingLand >= 0) {
      this.landBurst(pose, vx, vz, this.pendingLand, this.pendingKind);
      this.pendingLand = -1;
      this.pendingKind = 'plain';
    }
    if (this.age < 0) return;
    this.age += dt;
    if (this.age > c.DEBRIS_LIFE) {
      this.age = -1;
      this.mesh.visible = false;
      return;
    }
    for (let i = 0; i < this.n; i++) {
      const k = i * 3;
      const half = this.size[i] * 0.25;
      const resting = this.pos[k + 1] <= this.ground + half && this.vel[k + 1] <= 0;
      if (!resting) {
        this.vel[k + 1] -= c.DEBRIS_GRAVITY * dt;
        this.pos[k] += this.vel[k] * dt;
        this.pos[k + 1] += this.vel[k + 1] * dt;
        this.pos[k + 2] += this.vel[k + 2] * dt;
        for (let j = 0; j < 3; j++) this.rot[k + j] += this.spin[k + j] * dt;
        if (this.pos[k + 1] < this.ground + half) this.pos[k + 1] = this.ground + half;
      }
      tmpP.set(this.pos[k], this.pos[k + 1], this.pos[k + 2]);
      tmpQ.setFromEuler(tmpE.set(this.rot[k], this.rot[k + 1], this.rot[k + 2]));
      tmpS.setScalar(this.size[i]);
      this.mesh.setMatrixAt(i, tmpM.compose(tmpP, tmpQ, tmpS));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.visible = true;
  }
}

/**
 * The visual fall of a car that left the course (SPEC 11.3): it keeps flowing outward with its plane
 * velocity (decaying with FALL_FLOW_TAU), falls with FALL_GRAVITY, rolls outward and dives nose down.
 * Below the ground or after FALL_HIDE_TIME it is hidden (the caller puts the dust there). Game time.
 */
export class CourseOutFall {
  active = false;
  /** The car is hidden (fell out of sight). */
  hidden = false;
  /** Set on the update that hid the car (dust burst), cleared on the next. */
  justHidden = false;
  t = 0;
  /** Offsets added to the frozen car pose. */
  dx = 0;
  dy = 0;
  dz = 0;
  roll = 0;
  pitch = 0;
  private vx = 0;
  private vz = 0;
  private vy = 0;
  private side: -1 | 1 = 1;
  /** deg/s outward roll (0 for a gap fall: straight down, nose first — SPEC 13.7). */
  private rollRate: number = WRECK_FX.FALL_ROLL_RATE;

  /** Start at the course-out: plane velocity (vx, vz), vertical speed vy (airborne), outward side. */
  begin(vx: number, vz: number, vy: number, side: -1 | 1, rollRate: number = WRECK_FX.FALL_ROLL_RATE): void {
    this.rollRate = rollRate;
    this.active = true;
    this.hidden = this.justHidden = false;
    this.t = 0;
    this.dx = this.dy = this.dz = this.roll = this.pitch = 0;
    this.vx = vx;
    this.vz = vz;
    this.vy = vy;
    this.side = side;
  }

  /**
   * @param baseY world y of the frozen pose (the car is below the ground when baseY + dy < groundY).
   * @param groundY ground height under the falling car: 0 = the city ground; touge: the terrain
   *   (SPEC_TOUGE_COURSE 3.6), hidden once it sinks FALL_GROUND_SINK into the hillside.
   */
  update(dt: number, baseY: number, groundY: number | null = null): void {
    this.justHidden = false;
    if (!this.active || this.hidden || dt <= 0) return;
    const c = WRECK_FX;
    this.t += dt;
    const k = Math.exp(-dt / c.FALL_FLOW_TAU);
    this.vx *= k;
    this.vz *= k;
    this.vy -= c.FALL_GRAVITY * dt;
    this.dx += this.vx * dt;
    this.dz += this.vz * dt;
    this.dy += this.vy * dt;
    this.roll += this.side * this.rollRate * (Math.PI / 180) * dt;
    this.pitch += c.FALL_PITCH_RATE * (Math.PI / 180) * dt;
    const floor = groundY === null ? 0 : groundY - c.FALL_GROUND_SINK;
    if (baseY + this.dy < floor || this.t >= c.FALL_HIDE_TIME) {
      this.hidden = true;
      this.justHidden = true;
    }
  }

  reset(): void {
    this.active = this.hidden = this.justHidden = false;
    this.t = 0;
    this.dx = this.dy = this.dz = this.roll = this.pitch = 0;
  }
}
