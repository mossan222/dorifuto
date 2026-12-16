// Main loop: rAF + fixed timestep + interpolation (SPEC 1.1), instant retry (SPEC 1.3),
// course loading and the TITLE → COURSE_SELECT → READY → PLAYING (⇄ PAUSED) → FINISH → RESULT flow
// (SPEC 1.2), PLAYING → WRECKED on a crash / course-out (v1.1, SPEC 11.6), settings (SPEC 5.6).
// v1.3 room races (SPEC 16): the online layer hands in an MpRace; READY / PLAYING / FINISH / WRECKED are
// reused with the fixed steps of PLAYING following the shared clock (16.5), no pause / retry / ghost.
// v1.6 (docs/SPEC_COCKPIT_AND_INTRO_CAM.md): the camera goes through CameraDirector — chase / cockpit view
// (V, the touch VIEW button, saved) and the start intro during READY (full / short on retry / room race).
// v1.7 (docs/SPEC_WEATHER_AND_REAR_VIEW.md): weather (clear / rain / fog: visual and sound only, all courses,
// course select tab T + settings) and the cockpit rear view (approach radar by default, optional mirror).
import * as THREE from 'three';
import { AudioFocus, bindAudioFocus } from '../audio/AudioFocus';
import { GameAudio, type AudioFrame } from '../audio/GameAudio';
import { bosoHornGap } from '../audio/Sfx';
import { LOOPS, SFX_V11 } from '../config/audio';
import { CameraDirector, type CameraPhase, type DirectorFrame } from '../camera/CameraDirector';
import { ReplayCamera } from '../camera/ReplayCamera';
import type { CameraRig, SurfaceFn } from '../camera/CameraRig';
import { trackSurfaceAt, type IntroEnv, type IntroKind } from '../camera/introPath';
import { COCKPIT } from '../config/cockpit';
import { AP_CRUISE_FINISH } from '../config/autopilot';
import { BOOST, BOOST_SOURCES, MINI_TURBO, WALL_PIN } from '../config/boost';
import { DAMAGE } from '../config/damage';
import { WRECK_FX } from '../config/fx';
import { GAP } from '../config/jump';
import { GHOST } from '../config/ghost';
import { MIRROR, type RearViewSetting } from '../config/rearView';
import { RAIN, type Weather, type WeatherLook } from '../config/weather';
import { RACE } from '../config/race';
import { MODE } from '../config/mode';
import { getSkin, SKINS, type SkinId } from '../config/skins';
import { MP } from '../config/mp';
import { TOP_GHOST } from '../config/online';
import { DISPLAY, TOUCH } from '../config/touch';
import { FIXED_DT, MAX_FRAME_DT, TUNING } from '../config/tuning';
import { COURSES } from '../courses';
import type { CourseDef } from '../courses/CourseTypes';
import { autopilot, type AutopilotTrafficCar } from '../gameplay/Autopilot';
import type { BosozokuMode, BosozokuPattern } from '../gameplay/Bosozoku';
import { modeHasDamage, type GameMode } from '../gameplay/GameMode';
import { evaluateSkinUnlocks } from '../gameplay/SkinUnlock';
import { RearRadar, type RadarSubject } from '../gameplay/RearRadar';
import type { TrafficPose } from '../gameplay/Traffic';
import { RaceSim, randomTrafficSeed } from '../gameplay/RaceSim';
import type { RunStats } from '../gameplay/RunSession';
import { createGhostSample, GhostPlayer, GhostRecorder, ghostFlags, type GhostSample } from '../gameplay/Ghost';
import { medalFor, splitDelta, toMs } from '../gameplay/Timing';
import { mpAlpha, mpSteps } from '../online/mp/RaceClock';
import { carSpeed, forwardSpeed, type DriveInput } from '../physics/CarPhysics';
import { segLength } from '../physics/track/PathBuilder';
import { clamp, DEG, lerp, lerpAngle, wrapPi } from '../physics/math2d';
import { createTrackFrame, createTrackPoint } from '../physics/track/Track';
import type { CarLights } from '../render/car/CarMesh';
import { CarView, type RenderPose } from '../render/CarView';
import { getCourseView, type CourseView } from '../render/CourseBuilder';
import { GhostView } from '../render/GhostView';
import { NameTags, nearFade } from '../render/NameTags';
import type { ScrapeInfo } from '../render/fx/ContactSparks';
import { FxLayer } from '../render/fx/FxLayer';
import { HeadlightPool } from '../render/fx/HeadlightPool';
import { RainStreaks } from '../render/fx/RainStreaks';
import { MirrorFallback } from '../render/mirrorFallback';
import { RearMirror } from '../render/RearMirror';
import { composeWeather, nextWeather } from '../render/weather/weatherEnv';
import { wiperTurns } from '../render/weather/wiper';
import { ViewFade } from '../render/fx/ViewFade';
import { Renderer } from '../render/Renderer';
import { SaveStore, type CameraViewSetting, type CourseBest, type Medal, type RunOutcome, type Settings } from '../save/SaveStore';
import { TrafficView } from '../render/TrafficView';
import { CourseSelectState } from '../states/CourseSelectState';
import { FinishState } from '../states/FinishState';
import { PausedState } from '../states/PausedState';
import { PlayingState } from '../states/PlayingState';
import { ReadyState } from '../states/ReadyState';
import { ResultState } from '../states/ResultState';
import { TitleState } from '../states/TitleState';
import { WreckedState } from '../states/WreckedState';
import { ReplayState } from '../states/ReplayState';
import { decodeTape, encodeTape, TapeRecorder, type ReplayTape, type TapeOutcome } from '../gameplay/ReplayTape';
import type { ReplaySource } from '../gameplay/ReplaySession';
import { PhotoMode } from './PhotoMode';
import { ReplayController } from './ReplayController';
import { CourseSelect, type CourseCard } from '../ui/CourseSelect';
import { GarageScreen, unlockConditionText, unlockProgressText, type GarageItem } from '../ui/GarageScreen';
import { Hud } from '../ui/Hud';
import { PauseMenu } from '../ui/PauseMenu';
import { RearRadarHud } from '../ui/RearRadarHud';
import { ResultScreen, type ResultSplit } from '../ui/ResultScreen';
import { SettingsMenu, type SettingsPatch } from '../ui/SettingsMenu';
import { TitleScreen } from '../ui/TitleScreen';
import { TouchControls } from '../ui/TouchControls';
import { EventBus, type BoostEventSource } from './EventBus';
import { FixedStep } from './FixedStep';
import { Input } from './Input';
import { StateMachine } from './StateMachine';
import { applySettings } from './settingsApply';
import { TimeFx } from './TimeFx';

/** Debug tools (SPEC 9.6). noCourseOut: lil-gui「コースアウト無効」(SPEC 11.3). */
export interface DebugFlags {
  trafficFrozen: boolean;
  contactsOff: boolean;
  noDamage: boolean;
  noCourseOut: boolean;
}

export type StateName =
  | 'title'
  | 'courseSelect'
  | 'ready'
  | 'playing'
  | 'paused'
  | 'finish'
  | 'result'
  | 'wrecked'
  // v1.8 (docs/SPEC_REPLAY_AND_PHOTO.md 2.3): suspended over RESULT / WRECKED / COURSE_SELECT
  | 'replay'
  // v1.3 (SPEC 16.2): registered by the online layer
  | 'onlineMenu'
  | 'lobby'
  | 'mpResult';

export interface GameOptions {
  /** 1-based course number. */
  courseNumber: number;
  debug: boolean;
  /** Drive with the autopilot (?bot=1). */
  bot: boolean;
  /** Build the course without the city (?city=0, draw-call checks). */
  noCity: boolean;
  /** Fixed traffic seed (?seed=N, reproducible layout); null = a random layout on every start / retry. */
  trafficSeed: number | null;
  /** Spawn traffic (?traffic=0 turns it off). */
  traffic: boolean;
  /** Touch UI: true / false forced by ?touch=1 / ?touch=0, null = auto-detect (SPEC 3.8). */
  touch: boolean | null;
  /** Coarse-pointer (mobile) device: lower devicePixelRatio cap. */
  mobile: boolean;
  /** Ghost display allowed (?ghost=0 hides it; recording continues, SPEC 5.5). */
  ghost: boolean;
  /** Start at the title screen (no ?course=N: SPEC 9.6). */
  title: boolean;
  /** ?nodamage=1: no damage / crash (SPEC 9.6). */
  noDamage?: boolean;
  /** ?mode=timeattack|survival (SPEC 12): overrides the saved mode for this session (not saved). */
  mode?: GameMode | null;
  /** v1.1 ?bosozoku=0|1|snake|trio (SPEC 11.4): 'auto' (default) / 'on' / 'off', optional forced pattern. */
  bosozoku?: BosozokuMode;
  bosozokuPattern?: BosozokuPattern;
  /** Running as an installed app (SPEC 14.7): Esc on TITLE does nothing (no back button to leave). */
  standalone?: boolean;
  /** v1.6 ?view=chase|cockpit: start view for this session (not saved); null = the saved setting. */
  view?: CameraViewSetting | null;
  /** v1.6 ?intro=0: no start intro this session (not saved). */
  intro?: boolean;
  /** v1.7 ?weather= / ?rear=: this session only (not saved); null = the saved setting. */
  weather?: Weather | null;
  rear?: RearViewSetting | null;
}

/** Outcome of the last run (FINISH / RESULT). */
export interface RunResult {
  timeS: number;
  dnf: boolean;
  newRecord: boolean;
  deltaS: number | null;
  bestS: number | null;
  splits: ResultSplit[];
  /** Medal of this run (SPEC 5.4) and the theoretical best after it (SPEC 5.3), for the result screen. */
  medal: Medal | null;
  newMedal: boolean;
  theoreticalBestS: number | null;
  /** Statistics of the run (null for a DNF). */
  stats: RunStats | null;
  /** Mode the run was played in (SPEC 12). */
  mode: GameMode;
}

/** A modal that takes the keyboard while open (online ranking, name dialog; SPEC 15). */
export interface Overlay {
  readonly open: boolean;
  handle(input: Input): void;
}

/** Online hooks (set by online/setup.ts; null = online off, SPEC 15.3). */
export interface OnlineHooks {
  /** COURSE_SELECT 🏆 / L, RESULT L. */
  openRanking(courseIndex: number, mode: GameMode): void;
  /** RESULT entered (the ONLINE line, SPEC 15.6). */
  resultShown(): void;
  /** TITLE → ONLINE_MENU (SPEC 16.2); absent while room races are not available. */
  openOnlineMenu?(): void;
  /** v1.4 (SPEC 15.11): the online #1's ghost of course × mode (null: none, own, offline). Never rejects. */
  topGhost?(course: CourseDef, mode: GameMode): Promise<TopGhostRun | null>;
}

/** The online #1's ghost raced in a solo run (SPEC 15.11). */
export interface TopGhostRun {
  name: string;
  player: GhostPlayer;
}

/** How a room race is run (SPEC 16.4: everyone uses the host's values). */
export interface MpPlan {
  courseIndex: number;
  mode: GameMode;
  trafficSeed: number;
  bosozoku: 'auto' | 'off';
}

/** Own outcome of a room race. */
export type MpLocalOutcome = 'goal' | 'dnf' | 'crash' | 'courseOut' | 'retired';

/** A room race in progress (SPEC 16; provided by the online layer, null in solo play). */
export interface MpRace {
  /** Shared race clock: s since GO by server time (negative before GO). */
  raceTime(): number;
  /** After every fixed step of the race (state frames, SPEC 16.6). */
  afterStep(): void;
  /** Every rendered frame, after the camera moved (remote cars, name tags, the end of the race). */
  frame(realDt: number): void;
  /** The own run ended. */
  localEnd(outcome: MpLocalOutcome): void;
  /** The tab was hidden / shown (SPEC 16.5: hidden too long → retired). */
  visibility(hidden: boolean): void;
  /** Esc while spectating (FINISH / WRECKED): leave the room. */
  leave(): void;
  /** v1.7 rear radar: every remote still racing (slot, sU, d). */
  forEachRacing?(fn: (slot: number, sU: number, d: number) => void): void;
}

/** The last finished run (goal / DNF), for the online ranking (SPEC 15.6). */
export interface LastRun {
  courseIndex: number;
  mode: GameMode;
  outcome: RunOutcome;
  timeMs: number;
  /** CP splits and the goal (ms). */
  splitsMs: number[];
  input: 'kb' | 'touch';
  /** v1.9: the skin it was driven with (ranking `sk`). */
  skin: SkinId;
}

/** v1.9: a ranking row's run to replay (docs/SPEC_RANKING_REPLAYS.md 3.4). */
export interface RankRun {
  rank: number;
  name: string;
  timeMs: number;
  /** Positions (HDAZ from the server, or the own PB ghost). */
  player: GhostPlayer | null;
  /** The own PB tape (live replay with traffic); null for other players. */
  tape: ReplayTape | null;
  skin: SkinId | null;
}

interface PrevPose {
  x: number;
  z: number;
  heading: number;
  s: number;
  d: number;
  /** Jump lift over the track height (SPEC 11.2): flight height h, or the ramp / dropped deck. */
  lift: number;
}

const tmpPoint = createTrackPoint();
const EVENT_LOG_LINES = 6;
const camFrame = createTrackFrame();
const introFrame = createTrackFrame();
const aheadPoint = createTrackPoint();

export class Game {
  readonly input = new Input();
  readonly timeFx = new TimeFx();
  readonly events = new EventBus();
  readonly renderer: Renderer;
  /** v1.6: chase / cockpit view and the start intro (the chase rig is `director.chase`). */
  readonly director: CameraDirector;
  /** Snapshot crossfade of the view switches (overlay pass). */
  readonly viewFade = new ViewFade();
  readonly carView: CarView;
  readonly trafficView = new TrafficView();
  /** SPEC_TOUGE_COURSE 3.5: pseudo headlight pool on the road (night environment only). */
  private readonly headlights = new HeadlightPool();
  readonly ghostView = new GhostView();
  /** v1.4 (SPEC 15.11): the online #1's ghost (gold) and its `👑 1ST name` tag. */
  readonly topGhostView = new GhostView(GHOST.TOP_COLOR);
  private readonly topTags: NameTags;
  private topGhostOn = true;
  private runTopGhost: TopGhostRun | null = null;
  private topGhostSeq = 0;
  private readonly topDraw: GhostSample = createGhostSample();
  /** v1.4 (SPEC 7.1): suspends the sound in the background / while paused (null without Web Audio). */
  readonly audioFocus: AudioFocus | null = null;
  readonly fx: FxLayer;
  /** Procedural sound (null without Web Audio). */
  readonly audio: GameAudio | null;
  readonly hud: Hud;
  readonly resultScreen: ResultScreen;
  readonly titleScreen: TitleScreen;
  readonly courseSelect: CourseSelect;
  /** v1.5 skin select over the course-select demo (SPEC_DRIFT_AND_SKINS 3.8). */
  readonly garage: GarageScreen;
  readonly pauseMenu: PauseMenu;
  readonly settingsMenu: SettingsMenu;
  readonly touchUi: TouchControls;
  /** v1.8 replay (docs/SPEC_REPLAY_AND_PHOTO.md 2) and photo mode (3). */
  readonly replay: ReplayController;
  readonly photo: PhotoMode;
  /** The last solo run (goal / DNF / crash / course-out) for ▶ リプレイ; null in room races. */
  lastReplay: ReplaySource | null = null;
  readonly fsm: StateMachine<Game, StateName>;
  readonly debug: boolean;
  readonly bot: boolean;
  readonly standalone: boolean;
  readonly noCity: boolean;
  readonly trafficOn: boolean;
  readonly fixedTrafficSeed: number | null;
  /** Modals checked before the settings each frame (first open one takes the keys). */
  readonly overlays: Overlay[] = [];
  online: OnlineHooks | null = null;
  lastRun: LastRun | null = null;
  /** v1.3 room race (SPEC 16): null in solo play. */
  mpRace: MpRace | null = null;
  private mpPlan: MpPlan | null = null;
  /** The own room race was given up (Esc confirm / hidden tab). */
  mpRetired = false;
  /** SPEC 15.6: a lil-gui value was changed / a debug tool was used this session (runs unranked). */
  tuningDirty = false;
  debugToolsUsed = false;
  private readonly bosoMode: BosozokuMode;
  private readonly bosoPattern: BosozokuPattern | undefined;
  /** ?view / ?intro (this session only, never saved; a V press drops the view override). */
  private viewOverride: CameraViewSetting | null;
  private readonly introOverride: boolean | null;
  /** Intro of the next READY: full (course start) or short (retry of the same course). */
  private nextIntro: IntroKind = 'full';
  private readonly introObstacles: { x: number; z: number }[] = [];
  private readonly introEnvObj: IntroEnv;
  /** v1.7 weather (saved setting, or ?weather= this session) and its look. */
  private weather: Weather = 'clear';
  private weatherOverride: Weather | null;
  private readonly rain: RainStreaks;
  private wiperT = 0;
  /** v1.7 cockpit rear view: setting (or ?rear=), the radar, its HUD, the optional mirror and its fallback. */
  private rearView: RearViewSetting = 'radar';
  private rearOverride: RearViewSetting | null;
  private readonly radar = new RearRadar();
  private readonly radarHud: RearRadarHud;
  private readonly radarSubjects: RadarSubject[] = [];
  private readonly mirror: RearMirror;
  private readonly mirrorFallback = new MirrorFallback();
  private mirrorHide: THREE.Object3D[] = [];
  private readonly mirrorEye = new THREE.Vector3();
  private mirrorWasOn = false;
  private readonly radarFrame = createTrackFrame();

  courseIndex = 0;
  course: CourseDef = COURSES[0];
  sim!: RaceSim;
  courseView: CourseView | null = null;
  /** Input actually fed to the car (keyboard or autopilot). */
  readonly autoInput: DriveInput = { throttle: 0, brake: 0, steer: 0, drift: false };
  /** Saved PBs (localStorage, SPEC 5.6). */
  readonly save = new SaveStore();
  /** Game mode (SPEC 12): damage rules and which records / ghost the run uses. */
  mode: GameMode = this.save.getMode();
  /** PB of the current course as of the start of this run (the reference of the split deltas). */
  private runBest: CourseBest = { bestMs: null, bestSplitsMs: null };
  /** Current PB of the course (updated on a new record, HUD). */
  private pbMs: number | null = null;
  result: RunResult = {
    timeS: 0,
    dnf: false,
    newRecord: false,
    deltaS: null,
    bestS: null,
    splits: [],
    medal: null,
    newMedal: false,
    theoreticalBestS: null,
    stats: null,
    mode: this.mode,
  };
  /** Ghost (SPEC 5.5): recorder of the current run, PB ghost per course, the one this run races. */
  private readonly ghostRec = new GhostRecorder();
  private readonly ghosts = new Map<string, GhostPlayer | null>();
  private runGhost: GhostPlayer | null = null;
  private readonly ghostSample: GhostSample = createGhostSample();
  private readonly ghostDraw: GhostSample = createGhostSample();
  private readonly ghostAllowed: boolean;
  private showGhost: boolean;
  /** v1.8 input tape of the current run; a debug tool mid-run (teleport, crash, gang…) taints it. */
  private readonly tapeRec = new TapeRecorder();
  private tapeTainted = false;
  /** v1.8 photo mode: the weather of the shot (not saved), null = the normal weather. */
  private photoWeather: Weather | null = null;
  private ghostHudTimer = 0;
  private readonly botCars: AutopilotTrafficCar[] = [];

  private sims = new Map<string, RaceSim>();
  private warmTimer = 0;
  /** Debug tools (SPEC 9.6), applied to every course's sim. */
  private readonly debugFlags: DebugFlags = { trafficFrozen: false, contactsOff: false, noDamage: false, noCourseOut: false };
  private prev: PrevPose = { x: 0, z: 0, heading: 0, s: 0, d: 0, lift: 0 };
  private readonly airView = { airborne: false, vy: 0 };
  private readonly trafficLift = (s: number, v: number) => this.sim.jumps.visualLift(s, v);
  /** Draw pose of the car this frame (read by the replay / photo cameras). */
  readonly pose: RenderPose = { x: 0, z: 0, heading: 0, y: 0, pitch: 0, bank: 0 };
  private lightState: CarLights = { brake: false, reverse: false, boost: false };
  private readonly scrapeInfo: ScrapeInfo = { on: false, nx: 0, nz: 0 };
  /** v1.1 bosozoku horn schedule (SPEC 7.2): index and sim time of the next horn. */
  private bosoHornN = 0;
  private bosoHornNext = 0;
  private readonly bosoPose: TrafficPose = { active: false, s: 0, d: 0, heading: 0, x: 0, z: 0, signal: 0 };
  private readonly audioFrame: AudioFrame = {
    speed: 0,
    boostEnv: 0,
    drifting: false,
    driftK: 0,
    mtLevel: 0,
    chargeProgress: 0,
    scraping: false,
    throttle: 0,
    revving: true,
    timeScale: 1,
    airborne: false,
    pinK: 0,
    pinSide: 1,
  };
  private lastDrive: DriveInput | null = null;
  private readonly clock = new FixedStep();
  private lastNow = 0;
  private visualTime = 0;
  private readonly surface: SurfaceFn;
  /** v1.6 per-frame camera input (reused). */
  private readonly dirFrame: DirectorFrame;
  private readonly cockpitMt: { drifting: boolean; fills: [number, number, number]; level: number } = { drifting: false, fills: [0, 0, 0], level: 0 };
  // debug stats
  private fpsFrames = 0;
  private fpsSteps = 0;
  private fpsTimer = 0;
  private fps = 0;
  private stepsPerSec = 0;
  private eventLog: string[] = [];

  constructor(container: HTMLElement, ui: HTMLElement, opts: GameOptions) {
    this.debug = opts.debug;
    this.standalone = opts.standalone ?? false;
    this.bot = opts.bot;
    this.noCity = opts.noCity;
    this.trafficOn = opts.traffic;
    this.fixedTrafficSeed = opts.trafficSeed;
    this.bosoMode = opts.bosozoku ?? 'auto';
    this.bosoPattern = opts.bosozokuPattern;
    this.viewOverride = opts.view ?? null;
    this.introOverride = opts.intro === false ? false : null;
    this.weatherOverride = opts.weather ?? null;
    this.rearOverride = opts.rear ?? null;
    this.debugFlags.noDamage = opts.noDamage ?? false;
    if (opts.mode) this.mode = opts.mode;
    this.ghostAllowed = opts.ghost;
    this.showGhost = this.save.getSettings().showGhost;
    this.topGhostOn = this.save.getSettings().topGhost;
    this.renderer = new Renderer(container, {
      maxPixelRatio: opts.mobile ? DISPLAY.PIXEL_RATIO_MAX_MOBILE : DISPLAY.PIXEL_RATIO_MAX,
    });
    this.carView = new CarView(opts.debug, getSkin(this.save.getSkins().selected));
    this.director = new CameraDirector(this.renderer.camera, {
      setMeshMode: (v) => this.carView.setViewMode(v),
      capture: (sec) => this.viewFade.capture(this.renderer.gl, this.renderer.scene, this.renderer.camera, sec),
    });
    this.renderer.scene.add(this.carView.root);
    this.renderer.scene.add(this.trafficView.root);
    this.renderer.scene.add(this.ghostView.root);
    this.renderer.scene.add(this.topGhostView.root);
    this.fx = new FxLayer(this.events, this.carView.model);
    this.renderer.scene.add(this.fx.root);
    this.renderer.scene.add(this.headlights.mesh); // visible through the warm-up (compiled), then per environment
    this.rain = new RainStreaks(opts.mobile ? RAIN.COUNT_MOBILE : RAIN.COUNT);
    this.renderer.scene.add(this.rain.mesh); // visible through the warm-up (compiled), then per weather
    this.mirror = new RearMirror(opts.mobile ? MIRROR.EVERY : MIRROR.EVERY_DESKTOP);
    this.renderer.overlays.push(this.fx.speedLines, this.mirror, this.viewFade);
    this.renderer.prePass = (gl) => this.mirrorPass(gl);
    window.addEventListener('resize', () => this.layoutMirror());
    this.director.subscribe(this.events);
    this.audio = GameAudio.tryCreate(this.events);
    if (this.audio) {
      // v1.4 (SPEC 7.1): tab switch / home screen / app switch → silent and suspended, in every state
      const eng = this.audio.engine;
      this.audioFocus = new AudioFocus({ silence: (on) => eng.setBackground(on), suspend: () => eng.suspend(), resume: () => eng.resume() });
      bindAudioFocus(this.audioFocus);
    }
    this.hud = new Hud(ui);
    this.radarHud = new RearRadarHud(this.hud.rearSlot, this.hud.rearEdges);
    this.topTags = new NameTags(ui);
    // on-screen buttons go through Input, so the states see them exactly like R / Enter
    const press = (code: string) => this.input.pressVirtual(code);
    this.resultScreen = new ResultScreen(ui, {
      retry: () => press('KeyR'),
      next: () => press('Enter'),
      ghost: () => press('KeyG'),
      title: () => press('Escape'),
      replay: () => press('KeyY'),
      capture: () => this.renderer.snapshot(),
    });
    this.titleScreen = new TitleScreen(ui, () => press('Enter'));
    this.courseSelect = new CourseSelect(ui, {
      pick: (i) => {
        if (i === this.courseSelect.selected) press('Enter');
        else this.courseSelect.select(i);
      },
      back: () => press('Escape'),
      settings: () => press('KeyO'),
      garage: () => press('KeyC'),
      mode: (m) => this.setMode(m),
      weather: (w) => this.pickWeather(w),
      replay: (i) => this.openPbReplay(i),
    });
    this.garage = new GarageScreen(ui, {
      preview: (id, locked) => this.carView.setSkin(getSkin(id), locked),
      equip: (id) => {
        if (this.save.setSelectedSkin(id)) this.carView.setSkin(getSkin(id));
      },
      closed: () => {
        this.carView.setSkin(getSkin(this.skinId));
        if (this.fsm.current === 'courseSelect') this.courseSelect.show(this.courseCards(), this.courseSelect.selected, this.mode);
      },
    });
    this.hud.setMode(this.mode);
    this.pauseMenu = new PauseMenu(ui, press);
    this.settingsMenu = new SettingsMenu(ui, (p) => this.changeSettings(p));
    this.touchUi = new TouchControls(ui, this.input, {
      forced: opts.touch,
      autoAccel: this.save.getAutoAccel(TOUCH.AUTO_ACCEL_DEFAULT),
      onAutoAccelChange: (on) => this.save.setAutoAccel(on),
    });
    this.hud.onWreckReplay = () => press('KeyY');
    this.replay = new ReplayController(this, ui);
    this.photo = new PhotoMode(this, ui);
    this.surface = (x, z) => this.surfaceY(x, z);
    this.dirFrame = {
      phase: 'menu',
      pose: this.pose,
      car: null as unknown as DirectorFrame['car'],
      realDt: 0,
      fx: { boostEnv: 0, scraping: false, airborne: false, gap: false },
      surface: null,
      ground: null,
      body: this.carView.model.body,
      style: 'sport',
      bodyPitch: 0,
      bodyRoll: 0,
      airPitch: 0,
      roadPsi: null,
      aspect: 1,
      viewportH: 0,
    };
    this.introEnvObj = {
      x: 0,
      y: 0,
      z: 0,
      heading: 0,
      s0: 0,
      d0: 0,
      project: (x, z) => this.track.project(x, z, this.introEnvObj.s0, introFrame),
      wallLeft: (s) => this.track.wallLeft(s),
      wallRight: (s) => this.track.wallRight(s),
      surface: this.surface,
      ground: null,
      obstacles: this.introObstacles,
    };
    if (opts.debug) this.logEvents();
    this.subscribeHud();

    this.fsm = new StateMachine<Game, StateName>(this)
      .add(TitleState)
      .add(CourseSelectState)
      .add(ReadyState)
      .add(PlayingState)
      .add(PausedState)
      .add(FinishState)
      .add(ResultState)
      .add(WreckedState)
      .add(ReplayState);
    this.applySettings(this.save.getSettings());
    // leaving the tab pauses a run (SPEC 1.2); a room race goes on and may retire (SPEC 16.5)
    document.addEventListener('visibilitychange', () => {
      if (this.mpRace) {
        this.mpRace.visibility(document.hidden);
        return;
      }
      const st = this.fsm.current;
      if (document.hidden && (st === 'ready' || st === 'playing')) this.fsm.suspend('paused');
    });
    this.loadCourse(opts.courseNumber - 1, opts.title ? 'title' : 'ready');
    // v1.5: players whose saved PBs already meet a skin condition get it now (toast once)
    this.checkSkinUnlocks();
  }

  /** The chase camera rig (under the director). */
  get cameraRig(): CameraRig {
    return this.director.chase;
  }

  /** The equipped skin (v1.5; synced to room races). */
  get skinId(): SkinId {
    return this.save.getSkins().selected;
  }

  /**
   * v1.5 (SPEC_DRIFT_AND_SKINS 3.5): unlock every skin whose condition the saved PBs (current course
   * versions) meet, save it and toast the new ones. At start-up and after a new record.
   */
  checkSkinUnlocks(): SkinId[] {
    const added = this.save.unlockSkins(evaluateSkinUnlocks((id, mode) => this.bestMsOf(id, mode), this.save.getSkins().unlocked));
    if (added.length) this.garage.toast(added.map((id) => getSkin(id).name));
    return added;
  }

  private bestMsOf(courseId: string, mode: GameMode): number | null {
    const c = COURSES.find((x) => x.id === courseId);
    return c ? this.save.getBest(c.id, c.version, mode).bestMs : null;
  }

  /** COURSE_SELECT [C]: the garage over the demo run (the course cards hide meanwhile). */
  openGarage(): void {
    const s = this.save.getSkins();
    const items: GarageItem[] = SKINS.map((k) => {
      const r = k.unlock;
      const course = r ? COURSES.find((c) => c.id === r.courseId) : undefined;
      return {
        id: k.id,
        name: k.name,
        description: k.description,
        locked: !s.unlocked.includes(k.id),
        condition: r ? unlockConditionText(course?.name ?? r.courseId, MODE.LABEL[r.mode], r.maxMs) : null,
        progress: r ? unlockProgressText(this.bestMsOf(r.courseId, r.mode), r.maxMs) : null,
      };
    });
    this.courseSelect.hide();
    this.garage.show(items, s.selected);
  }

  get car() {
    return this.sim.car;
  }

  get track() {
    return this.sim.track;
  }

  /** The input that drives the car this step (keyboard / touch or the autopilot). */
  get driveInput(): DriveInput {
    return this.lastDrive ?? this.input.drive;
  }

  loadCourse(index: number, next: StateName = 'ready'): void {
    this.setCourse(index);
    this.retry(next, 'full');
  }

  /**
   * Show course `index` behind a menu without a state change (the LOBBY demo follows the host's choice,
   * SPEC 16.2). `restart`: also when it is already the current course (back to the start).
   */
  showCourse(index: number, restart = false): void {
    if (index === this.courseIndex && !restart) return;
    if (index !== this.courseIndex) this.setCourse(index);
    this.resetRun();
    this.events.emit('retry', {});
  }

  private setCourse(index: number): void {
    this.courseIndex = ((index % COURSES.length) + COURSES.length) % COURSES.length;
    this.course = COURSES[this.courseIndex];
    const sim = this.simFor(this.course);
    this.sim = sim;
    sim.trafficFrozen = this.debugFlags.trafficFrozen;
    sim.contactsOff = this.debugFlags.contactsOff;
    sim.damage.disabled = this.debugFlags.noDamage;
    sim.courseOut.disabled = this.debugFlags.noCourseOut;
    sim.mode = this.mode;
    if (this.courseView) this.renderer.scene.remove(this.courseView.group);
    this.courseView = getCourseView(this.course, sim.track, { noCity: this.noCity });
    this.renderer.scene.add(this.courseView.group);
    // SPEC_TOUGE_COURSE 3.5: day / night, v1.7 × the weather (uniforms only: no shader recompile on the switch)
    this.applyWeather();
    this.mirrorHide = [this.carView.root, this.headlights.mesh, this.rain.mesh, this.fx.root, ...this.courseView.mirrorHide];
    const span = sim.goal - this.course.startS;
    this.hud.setCourse(
      this.course.name,
      this.course.checkpoints.map((s) => (s - this.course.startS) / span),
    );
  }

  /** The course's RaceSim (built once, cached). */
  private simFor(course: CourseDef): RaceSim {
    let sim = this.sims.get(course.id);
    if (!sim) {
      sim = new RaceSim(course, undefined, {
        traffic: this.trafficOn,
        trafficSeed: this.fixedTrafficSeed ?? undefined,
        bosozoku: this.bosoMode,
        bosozokuPattern: this.bosoPattern,
      });
      this.sims.set(course.id, sim);
    }
    return sim;
  }

  /**
   * Build the next unbuilt course (sim + view, both cached) while a menu is up, so starting any course
   * later costs nothing (SPEC 10.4: the city bake takes several hundred ms). One course per
   * PREWARM_DELAY, never during a run.
   */
  private prewarm(realDt: number): void {
    const st = this.fsm.current;
    if (st !== 'title' && st !== 'courseSelect' && st !== 'result' && st !== 'onlineMenu' && st !== 'lobby') {
      this.warmTimer = 0;
      return;
    }
    this.warmTimer += realDt;
    if (this.warmTimer < RACE.PREWARM_DELAY) return;
    this.warmTimer = 0;
    const c = COURSES.find((k) => !this.sims.has(k.id));
    if (!c) return;
    getCourseView(c, this.simFor(c).track, { noCity: this.noCity });
  }

  nextCourse(): void {
    this.loadCourse(this.courseIndex + 1);
  }

  /** COURSE_SELECT → READY on course `index` (0-based). */
  startCourse(index: number): void {
    if (index === this.courseIndex) this.retry('ready', 'full');
    else this.loadCourse(index, 'ready');
  }

  /** Back to the title (PAUSED Q / RESULT Esc): the run is dropped and the demo starts on this course. */
  toTitle(): void {
    this.retry('title');
  }

  /** TITLE / COURSE_SELECT hide the race HUD (the debug text stays). */
  setMenuMode(on: boolean): void {
    this.hud.setVisible(!on);
  }

  /** Esc / P (or the touch pause button) this frame. */
  pauseRequested(): boolean {
    return this.input.wasPressed('Escape') || this.input.wasPressed('KeyP');
  }

  /** One fixed step of the title demo: autopilot at race pace with traffic avoidance, untimed (SPEC 9.5). */
  demoStep(): void {
    this.stepRace(this.autoDrive(), false);
    const t = this.track;
    if (!t.closed && this.sim.tracker.s > t.length - RACE.DEMO_RESTART_MARGIN) {
      this.resetRun();
      this.events.emit('retry', {});
    }
  }

  /** Course select cards from the course data and the saved records. */
  courseCards(): CourseCard[] {
    return COURSES.map((c) => {
      const rec = this.save.getCourseRecord(c.id, c.version, this.mode);
      const pathLen = c.path.reduce((a, seg) => a + segLength(seg), 0);
      const dist = c.type === 'lap' ? pathLen : (c.goalS ?? pathLen) - c.startS;
      return {
        name: c.name,
        subtitle: c.subtitle,
        difficulty: c.difficulty,
        info: `${c.type === 'lap' ? 'LAP' : 'SPRINT'} ${(dist / 1000).toFixed(2)} km ・ ${c.lanes} 車線`,
        bestS: rec.bestMs === null ? null : rec.bestMs / 1000,
        medal: rec.medal,
        plays: rec.plays,
        medals: c.medals,
        replay: rec.bestMs !== null && (this.save.getReplay(c.id, c.version, this.mode) !== null || this.save.getGhost(c.id, c.version, this.mode) !== null),
      };
    });
  }

  /**
   * Switch the game mode (course select, SPEC 12): saved as the last mode; the cards show that mode's
   * records and the next run uses its rules, PB and ghost.
   */
  setMode(mode: GameMode): void {
    if (mode === this.mode) return;
    this.mode = mode;
    this.save.setMode(mode);
    this.sim.mode = mode;
    this.hud.setMode(mode);
    if (this.fsm.current === 'courseSelect') this.courseSelect.show(this.courseCards(), this.courseSelect.selected, mode);
  }

  /** Current debug flags (the panel starts from them). */
  get debugState(): DebugFlags {
    return { ...this.debugFlags };
  }

  /** Debug: traffic stop / player ↔ traffic contacts off / no damage / no course-out (SPEC 9.6). */
  setDebugFlags(f: DebugFlags): void {
    if (f.trafficFrozen || f.contactsOff || f.noDamage || f.noCourseOut) this.debugToolsUsed = true;
    this.tapeTainted = true; // changed mid-run: the tape's flags no longer tell the whole run
    this.debugFlags.trafficFrozen = f.trafficFrozen;
    this.debugFlags.contactsOff = f.contactsOff;
    this.debugFlags.noDamage = f.noDamage;
    this.debugFlags.noCourseOut = f.noCourseOut;
    this.sim.trafficFrozen = f.trafficFrozen;
    this.sim.contactsOff = f.contactsOff;
    this.sim.damage.disabled = f.noDamage;
    this.sim.courseOut.disabled = f.noCourseOut;
  }

  /** Debug (TASKS 5-2): crash the car now while PLAYING → WRECKED. */
  debugCrash(): void {
    if (this.fsm.current !== 'playing') return;
    const sim = this.sim;
    if (!sim.crash('sedan', 1)) return;
    this.tapeTainted = true;
    this.events.emit('crash', { cause: sim.crashCause, side: sim.crashSide });
    this.wreckRun();
  }

  /**
   * The run ended by a crash / course-out (SPEC 11.6): count the play (no PB / splits / ghost / medal),
   * start the slow-mo and enter WRECKED.
   */
  wreckRun(): void {
    const run = this.sim.run;
    const c = this.course;
    const outcome = run.outcome === 'courseOut' ? 'courseOut' : 'crash';
    this.save.recordRun(c.id, c.version, this.mode, { outcome });
    this.keepLastReplay(outcome, run.elapsed * 1000);
    this.ghostView.hide();
    this.hud.setGhostDelta(null);
    this.hud.setGhostProgress(null);
    this.hud.setWrongWay(false);
    if (outcome === 'crash') this.timeFx.slowMo(RACE.CRASH_SLOW_SCALE, RACE.CRASH_SLOW_TIME, RACE.WRECK_SLOW_EASE);
    else this.timeFx.slowMo(RACE.COURSE_OUT_SLOW_SCALE, RACE.COURSE_OUT_SLOW_TIME, RACE.WRECK_SLOW_EASE);
    this.mpRace?.localEnd(outcome);
    this.fsm.change('wrecked');
  }

  /**
   * Debug (SPEC 9.6 暴走族を今すぐ出す): the gang appears BOSOZOKU.DEBUG_AHEAD m ahead now (READY / PLAYING),
   * with the spawn event (horn) — the warning follows when it comes within range.
   */
  debugSpawnBosozoku(): void {
    const st = this.fsm.current;
    if (st !== 'playing' && st !== 'ready') return;
    const plan = this.sim.spawnBosozokuNow();
    if (!plan) return;
    this.debugToolsUsed = true;
    this.tapeTainted = true;
    this.trafficView.setSim(this.sim.traffic);
    this.bosoHornN = 0;
    this.bosoHornNext = 0;
    this.events.emit('bosozoku', { phase: 'spawn', pattern: plan.pattern });
  }

  /** Debug: move the car to s (clamped / wrapped to the course) and snap the camera (SPEC 9.6). */
  debugTeleport(s: number): void {
    if (this.fsm.current === 'replay') return;
    this.debugToolsUsed = true;
    this.tapeTainted = true;
    const sim = this.sim;
    sim.teleport(s);
    const c = sim.car;
    this.prev.x = c.x;
    this.prev.z = c.z;
    this.prev.heading = c.heading;
    this.prev.s = sim.tracker.s;
    this.prev.d = sim.tracker.d;
    this.prev.lift = this.lift();
    this.computePose(0);
    this.director.snap(this.pose, this.surface, this.courseView?.groundAt ?? null);
    this.fx.reset();
  }

  /** Debug (v1.6): restart the run on this course with the full start intro (solo only). */
  debugReplayIntro(): void {
    if (this.mpRace) return;
    const st = this.fsm.current;
    if (st === 'title' || st === 'courseSelect' || st === 'onlineMenu' || st === 'lobby' || st === 'mpResult') return;
    this.retry('ready', 'full');
  }

  /** Debug line (SPEC 9.6 v1.1): wall near-pin state, the bosozoku of this run, course-out. */
  private thrillDebugLine(): string {
    const sim = this.sim;
    const w = sim.wallPin;
    const pin = w.active ? `ACT ${w.side < 0 ? 'L' : 'R'} gap ${w.gap.toFixed(2)} min ${w.minGap.toFixed(2)} len ${w.len.toFixed(0)}` : `- gap ${Number.isFinite(w.gap) ? w.gap.toFixed(2) : '∞'}`;
    const b = sim.bosozoku;
    const boso = b
      ? `${b.pattern} band ${b.band}-${b.band + 1} v ${b.v.toFixed(1)} meet ${b.sMeet.toFixed(0)}${sim.bosoDebug ? ' (debug)' : ''} spotted ${sim.run.bosozokuSpotted ? 1 : 0} nm ${sim.run.bosozokuNearMiss}`
      : 'none';
    return `pin ${pin} (${sim.run.wallPins}/${sim.run.razorPins})  boso ${boso}  courseOut ${sim.courseOut.disabled ? 'off' : 'on'}`;
  }

  /** Open the settings modal (TITLE / COURSE_SELECT / PAUSED, SPEC 5.6). */
  openSettings(): void {
    // v1.7: the weather is not changed during a run (READY / PLAYING / PAUSED): course select only
    const st = this.fsm.current;
    this.settingsMenu.show(this.save.getSettings(), st === 'paused' || st === 'ready' || st === 'playing');
  }

  /** v1.7 course select: next weather (T). */
  cycleWeather(): void {
    this.pickWeather(nextWeather(this.weather));
  }

  /** v1.7 course select tab / T: saved for every course, previewed on the demo at once. */
  pickWeather(w: Weather): void {
    this.weatherOverride = null;
    this.changeSettings({ weather: w });
  }

  /** v1.7: the course environment × the weather on the renderer, the course scenery, rain, windshield, lights. */
  private applyWeather(): void {
    if (!this.course) return;
    const { env, look } = composeWeather(this.course.scenery.env, this.photoWeather ?? this.weather);
    this.renderer.setEnvironment(env);
    this.renderer.setWeatherLook(look);
    this.courseView?.setWeather(look);
    this.rain.setWeather(look);
    this.headlights.setWeather(look.headlightMul, look.headlightFarMul);
    this.carView.cockpit.windshield.setWeather(look);
    this.courseSelect.setWeather(this.weather);
  }

  /** The weather on screen (photo mode: the shot's). */
  get currentWeather(): Weather {
    return this.photoWeather ?? this.weather;
  }

  /** v1.8 photo mode: the weather of the shot (uniforms only, not saved); null = back to the normal one. */
  setPhotoWeather(w: Weather | null): void {
    const next = w === this.weather ? null : w;
    if (next === this.photoWeather) return;
    this.photoWeather = next;
    this.applyWeather();
  }

  /** Current weather look (debug / tests). */
  get weatherLook(): WeatherLook {
    return this.renderer.look;
  }

  private changeSettings(p: SettingsPatch): void {
    this.save.setSettings(p);
    this.applySettings(this.save.getSettings());
  }

  /** Apply the saved settings at once (SPEC 5.6, TASKS 4-9; the route: core/settingsApply.ts). */
  applySettings(s: Settings): void {
    const eng = this.audio?.engine;
    applySettings(s, {
      setVolume: eng ? (v) => eng.setVolume(v) : undefined,
      camera: this.director,
      speedLines: this.fx.speedLines,
      setShowGhost: (on) => {
        if (this.showGhost === on) return;
        this.showGhost = on;
        if (!on) this.hideGhost();
      },
      setTopGhost: (on) => {
        if (this.topGhostOn === on) return;
        this.topGhostOn = on;
        this.refreshTopGhost();
      },
      setCameraView: (v) => {
        this.director.view = this.viewOverride ?? v;
        this.touchUi.setView(this.director.view);
      },
      setIntroCam: (on) => {
        this.director.introEnabled = this.introOverride ?? on;
      },
      setWeather: (w) => {
        const next = this.weatherOverride ?? w;
        if (next === this.weather && this.renderer.look.weather === next) return;
        this.weather = next;
        this.applyWeather();
      },
      setRearView: (v) => {
        const next = this.rearOverride ?? v;
        if (next === this.rearView) return;
        this.rearView = next;
        this.mirrorFallback.reset(); // chosen again: the mirror gets another chance
      },
    });
  }

  /** V / VIEW / pause menu: switch chase ⇄ cockpit, saved at once (docs/SPEC_COCKPIT_AND_INTRO_CAM.md 2.10). */
  toggleView(): void {
    const next: CameraViewSetting = this.director.view === 'cockpit' ? 'chase' : 'cockpit';
    this.viewOverride = null;
    this.changeSettings({ cameraView: next });
  }

  /** READY starts: the intro for this grid (READY calls it; nothing when it is off or a room race already started). */
  beginIntro(): void {
    const mp = this.mpRace;
    const kind: IntroKind = mp ? 'mp' : this.nextIntro;
    this.nextIntro = 'short';
    if (mp && mp.raceTime() >= 0) return; // late arrival: straight to the chosen view
    const sim = this.sim;
    const env = this.introEnvObj;
    env.x = this.pose.x;
    env.y = this.pose.y;
    env.z = this.pose.z;
    env.heading = this.pose.heading;
    env.s0 = sim.tracker.s;
    env.d0 = sim.tracker.d;
    env.ground = this.courseView?.groundAt ?? null;
    const obs = this.introObstacles;
    obs.length = 0;
    const tr = sim.traffic;
    for (let i = 0; i < tr.count; i++) {
      if (!tr.isActive(i)) continue;
      tr.poseAt(i, sim.tw, this.bosoPose);
      if (this.bosoPose.active) obs.push({ x: this.bosoPose.x, z: this.bosoPose.z });
    }
    this.director.beginIntro(kind, env);
  }

  /** Seconds into the intro (READY: the countdown clock; room race: READY → GO on the shared clock). */
  setIntroClock(t: number): void {
    this.director.setIntroClock(t);
  }

  /**
   * Room race remote car at (x, z): hidden while the intro looks at the shared grid (it would overlap the
   * own car) and in the cockpit view when it is right at the camera.
   */
  hideRemoteNear(x: number, z: number): boolean {
    const d = this.director;
    if (d.hideGridRemotes && Math.hypot(x - this.car.x, z - this.car.z) < MP.MP_FADE_NEAR) return true;
    if (!d.cockpitShown) return false;
    const c = this.renderer.camera.position;
    return Math.hypot(x - c.x, z - c.z) < COCKPIT.NEAR_HIDE;
  }

  /** Camera phase of the current state (PAUSED: the state underneath). */
  private cameraPhase(): CameraPhase {
    let st = this.fsm.current;
    if (st === 'paused') st = this.fsm.underneath ?? st;
    if (st === 'ready' || st === 'playing' || st === 'finish' || st === 'wrecked') return st;
    if (st === 'replay') return 'playing';
    return 'menu';
  }

  /**
   * (Re)load the online #1's ghost for the current course × mode (SPEC 15.11): solo runs only, setting on,
   * online hooked up. A late answer for an older course / mode / run is dropped.
   */
  refreshTopGhost(): void {
    const seq = ++this.topGhostSeq;
    this.runTopGhost = null;
    this.topGhostView.hide();
    this.topTags.hide('top');
    const hook = this.online?.topGhost;
    if (!hook || !this.topGhostOn || !this.ghostAllowed || this.mpPlan || this.mpRace) return;
    hook(this.course, this.mode)
      .then((g) => {
        if (seq === this.topGhostSeq) this.runTopGhost = g;
      })
      .catch(() => {});
  }

  /** The saved PB ghost (HDAG base64) of course × mode, for the #1 upload (SPEC 15.11). */
  pbGhostData(course: CourseDef, mode: GameMode): string | null {
    return this.save.getGhost(course.id, course.version, mode);
  }

  /**
   * v1.9: the skin of the saved PB of course × mode — the run that just ended when it is that PB, else the
   * PB tape's skin, else the equipped one (an old PB without tape).
   */
  pbSkin(course: CourseDef, mode: GameMode): SkinId {
    const best = this.save.getBest(course.id, course.version, mode).bestMs;
    const last = this.lastRun;
    if (last && COURSES[last.courseIndex]?.id === course.id && last.mode === mode && last.timeMs === best) return last.skin;
    const t = this.save.getReplay(course.id, course.version, mode);
    const tape = t ? decodeTape(t, { courseId: course.id, courseVersion: course.version, mode }) : null;
    return tape ? tape.skin : this.skinId;
  }

  /**
   * v1.9: the own saved PB of course × mode when it is the ranked time `timeMs` (the own ranking row plays
   * from this device: tape if saved, positions always); null when this device has no such run.
   */
  localRankRun(index: number, mode: GameMode, timeMs: number): Pick<RankRun, 'player' | 'tape' | 'skin'> | null {
    const c = COURSES[index];
    if (!c || this.save.getBest(c.id, c.version, mode).bestMs !== timeMs) return null;
    const meta = { courseId: c.id, courseVersion: c.version };
    const g = this.save.getGhost(c.id, c.version, mode);
    const t = this.save.getReplay(c.id, c.version, mode);
    const player = g ? GhostPlayer.decode(g, meta) : null;
    const tape = t ? decodeTape(t, { ...meta, mode }) : null;
    if (!player && !tape) return null;
    return { player, tape, skin: tape ? tape.skin : this.pbSkin(c, mode) };
  }

  private hideGhost(): void {
    this.ghostView.hide();
    this.hud.setGhostDelta(null);
    this.hud.setGhostProgress(null);
  }

  /**
   * Instant retry (SPEC 1.3): reset everything in place and enter `next` (READY) within this frame.
   * `intro`: the start intro of that READY — short for a retry of the same course, full for a course start.
   */
  retry(next: StateName = 'ready', intro: IntroKind = 'short'): void {
    this.nextIntro = intro;
    this.resetRun();
    this.bosoHornN = 0;
    this.bosoHornNext = 0;
    this.events.emit('retry', {});
    const b = this.sim.bosozoku;
    if (b && next === 'ready') this.events.emit('bosozoku', { phase: 'spawn', pattern: b.pattern });
    this.fsm.change(next);
  }

  /** SPEC 1.3 items 1–10 without the state change (retry, title demo restart). */
  private resetRun(): void {
    const sim = this.sim;
    sim.restoreTraffic(); // a debug gang (暴走族を今すぐ出す) lasts one run
    const plan = this.mpPlan;
    if (plan) {
      // room race (SPEC 16.4): the host's seed and bosozoku setting, the same on every screen
      sim.setTrafficPlan(plan.trafficSeed, plan.bosozoku);
    } else {
      // normal play: a new random traffic layout per run (?seed=N keeps one fixed layout)
      const seed = this.fixedTrafficSeed ?? (this.trafficOn ? randomTrafficSeed() : sim.trafficSeed);
      sim.setTrafficPlan(seed, this.bosoMode, this.bosoPattern);
    }
    this.trafficView.setSim(sim.traffic);
    sim.mode = this.mode;
    this.radar.reset();
    this.runBest = this.save.getBest(this.course.id, this.course.version, this.mode);
    this.pbMs = this.runBest.bestMs;
    sim.timing.setReference(this.runBest.bestSplitsMs);
    this.runGhost = this.courseGhost();
    this.refreshTopGhost();
    this.ghostRec.clear();
    this.tapeRec.clear();
    this.tapeTainted = false;
    this.ghostView.hide();
    this.hud.setGhostDelta(null);
    this.hud.setGhostProgress(null);
    sim.reset();
    const c = sim.car;
    const tr = sim.tracker;
    this.prev.x = c.x;
    this.prev.z = c.z;
    this.prev.heading = c.heading;
    this.prev.s = tr.s;
    this.prev.d = tr.d;
    this.prev.lift = this.lift();
    this.input.resetAnalog();
    this.touchUi.release();
    this.timeFx.reset();
    this.clock.reset();
    this.lastDrive = null;
    this.computePose(0);
    this.director.snap(this.pose, this.surface, this.courseView?.groundAt ?? null);
    this.viewFade.stop();
    this.carView.reset(0);
    this.courseView?.reset();
    this.carView.sync(this.pose, c, this.lights(), 0);
    this.trafficView.update(sim.traffic, 0, tr.sU, this.trafficLift);
    this.renderer.follow(this.pose.x, this.pose.y, this.pose.z, this.pose.heading);
    this.hud.showCenter(null);
    this.hud.hideFinish();
    this.hud.setWrongWay(false);
    this.hud.clearTransient();
    this.resultScreen.hide();
    this.updateHud();
  }

  /** PB ghost of the current course × mode (decoded once; null if none / stale / broken). */
  private courseGhost(): GhostPlayer | null {
    const c = this.course;
    const key = `${this.mode}.${c.id}`;
    if (!this.ghosts.has(key)) {
      const data = this.save.getGhost(c.id, c.version, this.mode);
      this.ghosts.set(key, data ? GhostPlayer.decode(data, { courseId: c.id, courseVersion: c.version }) : null);
    }
    return this.ghosts.get(key) ?? null;
  }

  /** The car's state as a ghost sample (draw height, flags). */
  private captureGhost(): GhostSample {
    const g = this.ghostSample;
    const sim = this.sim;
    const c = sim.car;
    const f = sim.tracker.frame;
    g.x = c.x;
    g.z = c.z;
    g.y = f.y - sim.tracker.d * Math.sin(f.bank) + this.lift(); // jumps included (SPEC 5.5)
    g.heading = c.heading;
    g.sU = sim.tracker.sU;
    const brake = (this.lastDrive?.brake ?? 0) > 0 && !c.reverseEngaged;
    g.flags = ghostFlags(c.drifting, brake, sim.miniTurbo.level, sim.boost.active, sim.air.airborne);
    return g;
  }

  /** PLAYING starts: the ghost recording begins with the grid pose (t = 0). */
  beginGhostRecording(): void {
    this.ghostRec.clear();
    this.ghostRec.step(this.captureGhost());
    // v1.8 input tape (solo runs): everything the re-simulation needs from the grid
    this.tapeRec.clear();
    if (this.mpRace) return;
    const sim = this.sim;
    const f = this.debugFlags;
    this.tapeRec.begin({
      courseId: this.course.id,
      courseVersion: this.course.version,
      mode: this.mode,
      driver: this.bot ? 'bot' : 'human',
      trafficSeed: sim.trafficSeed,
      bosoMode: this.bosoMode,
      bosoPattern: this.bosoPattern ?? null,
      flags: { trafficFrozen: f.trafficFrozen, contactsOff: f.contactsOff, noDamage: f.noDamage, noCourseOut: f.noCourseOut, traffic: this.trafficOn },
      skin: this.skinId,
      ramp0: this.input.ramp,
      carSteer0: sim.car.steer,
    });
  }

  /** v1.8: the run that just ended, for ▶ リプレイ (tape unless tainted, positions always). */
  private keepLastReplay(outcome: TapeOutcome, timeMs: number): void {
    const c = this.course;
    const tape = this.tapeRec.finish(outcome, timeMs, this.car.x, this.car.z);
    this.ghostRec.finish(this.captureGhost());
    if (this.mpRace) {
      this.lastReplay = null;
      return;
    }
    const record = this.ghostRec.toPlayer({ courseId: c.id, courseVersion: c.version });
    this.lastReplay = {
      origin: 'last',
      course: c,
      mode: this.mode,
      tape: this.tapeTainted ? null : tape,
      record,
      timeMs: outcome === 'crash' || outcome === 'courseOut' ? null : Math.round(timeMs),
      outcome,
    };
  }

  /** One fixed step of the race with the given input (states call this). */
  stepRace(inp: DriveInput, timed: boolean): void {
    this.lastDrive = inp;
    this.sim.step(inp, FIXED_DT, timed);
    if (timed) {
      this.ghostRec.step(this.captureGhost());
      this.tapeRec.push(this.bot ? 0 : this.input.intent);
    }
    if (this.sim.wrongWayChanged) this.hud.setWrongWay(this.sim.run.wrongWay);
    this.emitStepEvents();
    this.mpRace?.afterStep();
  }

  /** Turn the per-step results of RaceSim into EventBus events (SPEC 1.5). */
  private emitStepEvents(): void {
    const sim = this.sim;
    const bus = this.events;
    const car = sim.car;
    if (sim.driftStarted) bus.emit('driftStart', { dir: sim.driftStarted });
    const up = sim.miniTurbo.levelUp;
    if (up) bus.emit('driftLevel', { level: up });
    if (sim.driftEnded !== 'none') bus.emit('driftEnd', { reason: sim.driftEnded, level: sim.driftEndLevel });
    const nm = sim.nearMiss;
    for (let i = 0; i < nm.eventCount; i++) {
      const e = nm.events[i];
      bus.emit('nearMiss', { tier: e.tier, combo: e.combo, side: e.side, carId: e.carId });
    }
    const bst = sim.boost;
    for (let i = 0; i < bst.firedCount; i++) {
      const b = bst.firedList[i];
      const source: BoostEventSource = b === 'nearNear' || b === 'nearClose' ? 'nearMiss' : b;
      bus.emit('boost', { source, dv: BOOST_SOURCES[b].dv });
    }
    if (sim.gateFired >= 0) this.courseView?.gates.flash(sim.gateFired);
    if (sim.wallContact) {
      bus.emit('contact', { kind: 'wall', sev: sim.wallHit.sev, x: car.x, y: sim.tracker.frame.y, z: car.z });
    }
    for (let i = 0; i < sim.trafficHitCount; i++) {
      const h = sim.trafficHits[i];
      bus.emit('contact', { kind: 'traffic', sev: h.sev, x: h.x, y: sim.tracker.frame.y, z: h.z, carId: h.carId });
    }
    if (sim.damageAmount > 0) {
      const d = sim.damage;
      bus.emit('damage', { hp: d.hp, amount: d.amount, cause: d.cause, x: d.x, y: sim.tracker.frame.y, z: d.z });
    }
    if (sim.crashedNow) bus.emit('crash', { cause: sim.crashCause, side: sim.crashSide });
    if (sim.courseOutNow) bus.emit('courseOut', { kind: sim.courseOutKind, side: sim.courseOutSide });
    if (sim.bosoSpottedNow && sim.bosozoku) bus.emit('bosozoku', { phase: 'spotted', pattern: sim.bosozoku.pattern });
    const pin = sim.wallPin;
    if (pin.phase === 'start' || pin.phase === 'fail') bus.emit('wallPin', { phase: pin.phase, side: pin.side });
    else if (pin.phase === 'award') {
      bus.emit('wallPin', { phase: 'award', tier: pin.tier, side: pin.side, inOut: pin.inOut, len: pin.len, combo: pin.combo });
    }
    const air = sim.air;
    if (air.tookOff) bus.emit('takeoff', { vy: air.vy });
    if (air.landed) bus.emit('land', air.caught ? { sev: air.landSev, clean: false, catch: true } : { sev: air.landSev, clean: air.clean });
    if (sim.gapApproach >= 0) bus.emit('gap', { phase: 'approach', index: sim.gapApproach });
    if (air.gapPhase === 'takeoff' || air.gapPhase === 'catch') bus.emit('gap', { phase: air.gapPhase, index: air.gapIndex });
    else if (air.gapPhase === 'clear') bus.emit('gap', { phase: 'clear', index: air.gapIndex, margin: air.gapMargin });
    if (sim.scrapeChanged) bus.emit('scrape', { on: sim.scraping, side: sim.wallHit.side });
    if (sim.wrongWayChanged) bus.emit('wrongWay', { on: sim.run.wrongWay });
    const tm = sim.timing;
    for (let i = 0; i < tm.eventCount; i++) {
      const e = tm.events[i];
      if (e.kind === 'checkpoint') bus.emit('checkpoint', { index: e.index, time: e.time, delta: e.delta });
    }
  }

  /** HUD reactions to game events: checkpoint splits and popups (SPEC 9.2 / 9.3). */
  private subscribeHud(): void {
    const hud = this.hud;
    const bus = this.events;
    bus.on('checkpoint', (e) => {
      hud.showSplit(`CP${e.index + 1}`, e.time, e.delta);
      this.courseView?.checkpointGlow(e.index);
    });
    bus.on('nearMiss', (e) => {
      if (e.tier === 'boso') {
        hud.popup(e.combo >= 2 ? `BOSOZOKU NEAR MISS!! ×${e.combo}` : 'BOSOZOKU NEAR MISS!!', 'boso');
        return;
      }
      const text = e.tier === 'close' ? 'CLOSE CALL!!' : 'NEAR MISS!';
      hud.popup(e.combo >= 2 ? `${text} ×${e.combo}` : text, e.tier);
    });
    bus.on('bosozoku', (e) => {
      if (e.phase === 'spotted') hud.showBosozoku();
    });
    bus.on('damage', (e) => {
      if (e.hp === 1) hud.popup('DAMAGE!', 'damage');
    });
    // v1.3 gap jumps (SPEC 9.2 / 9.3): NICE LANDING still comes from the boost source
    bus.on('gap', (e) => {
      if (e.phase === 'approach') {
        const g = this.sim.jumps.gapSpec(e.index);
        if (g) hud.showGapAhead(g.gap);
      } else if (e.phase === 'clear') hud.popup(`GAP CLEAR! +${Math.max(0, Math.round(e.margin ?? 0))}m`, 'gapClear');
      else if (e.phase === 'catch') hud.popup('EDGE CATCH!', 'gapCatch');
    });
    bus.on('crash', () => hud.flash(WRECK_FX.FLASH_TIME));
    // v1.6 cockpit view: the screen edges glow in the new mini-turbo colour (sparks are out of sight)
    bus.on('driftLevel', (e) => {
      if (this.director.cockpitShown) hud.cockpitPulse(e.level, COCKPIT.PULSE_TIME);
    });
    bus.on('courseOut', (e) => this.beginFall(e.kind, e.side));
    bus.on('takeoff', () => {
      const j = this.sim.jumps.jumps[this.sim.air.jump];
      if (j) this.carView.takeoff(j.angle);
    });
    bus.on('land', (e) => this.carView.land(e.sev));
    bus.on('wallPin', (e) => {
      if (e.phase !== 'award') return;
      const razor = e.tier === 'razor';
      const combo = (e.combo ?? 1) >= 2 ? ` ×${e.combo}` : '';
      hud.popup(`${razor ? 'RAZOR PIN!!' : 'NEAR PIN!'} ${Math.round(e.len ?? 0)}m${combo}`, razor ? 'razor' : 'pin', e.inOut === 'out' ? 'OUT' : 'IN');
    });
    bus.on('boost', (e) => {
      hud.flashBoost();
      // near miss / near-pin / bosozoku: their own popups say it
      if (e.source === 'nearMiss' || e.source === 'pin' || e.source === 'razor' || e.source === 'boso') return;
      const id = e.source;
      hud.popup(BOOST_SOURCES[id].label, id);
    });
  }

  /**
   * Course-out (SPEC 11.3): the car falls off visually from its frozen pose, the camera stops and watches
   * it; a breach throws sparks and parapet pieces first.
   */
  private beginFall(kind: 'edge' | 'jump' | 'breach' | 'gap', side: -1 | 1): void {
    const sim = this.sim;
    const c = sim.car;
    // v1.3 gap: no outward roll, nose down only (SPEC 13.7)
    this.fx.fall.begin(c.vx, c.vz, sim.air.airborne ? sim.air.vy : 0, side, kind === 'gap' ? 0 : WRECK_FX.FALL_ROLL_RATE);
    if (kind === 'breach') {
      const psi = sim.tracker.frame.psi;
      const e = TUNING.CAR_WIDTH / 2;
      // +d (right) = (−cos ψ, sin ψ)
      this.fx.wreck.breach(this.pose.x - Math.cos(psi) * side * e, this.pose.y, this.pose.z + Math.sin(psi) * side * e, c.vx, c.vz);
    }
    this.director.freeze();
  }

  /** ?debug=1: log every event to the console and the debug overlay. */
  private logEvents(): void {
    this.events.onAny((name, e) => {
      const t = this.sim ? this.sim.t.toFixed(2) : '0.00';
      const body = JSON.stringify(e, (_k, v: unknown) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v));
      console.debug(`[event] ${name}`, e);
      this.eventLog.push(`${t} ${name} ${body === '{}' ? '' : body}`);
      if (this.eventLog.length > EVENT_LOG_LINES) this.eventLog.shift();
    });
  }

  /** Autopilot input for the current state (FINISH / RESULT cruise, or the ?bot=1 race pace with traffic avoidance). */
  autoDrive(cruise?: number): DriveInput {
    const s = this.sim;
    const cars = cruise === undefined ? s.autopilotCars(this.botCars) : null;
    return autopilot(s.car, s.tracker.frame, s.track, cars, this.autoInput, cruise, undefined, undefined, s.tracker.sU, s.jumps);
  }

  finishCruise(): DriveInput {
    return this.autoDrive(AP_CRUISE_FINISH);
  }

  /** Goal (or time limit) reached: stop the clock, compare with the session best, enter FINISH. */
  finishRun(dnf: boolean): void {
    const run = this.sim.run;
    const timeS = dnf ? this.course.timeLimit : this.sim.timing.finishTime;
    run.finished = true;
    run.dnf = dnf;
    run.outcome = dnf ? 'dnf' : 'goal';
    run.finishTime = timeS;
    const prev = this.runBest;
    const ms = toMs(timeS);
    const splitsS = this.sim.timing.splits;
    // NEW RECORD: time_ms < best_ms; saved only then (SPEC 5.2 / 5.6). DNF only counts a play.
    const c = this.course;
    const medal = dnf ? null : medalFor(timeS, c.medals);
    const saved = this.save.recordRun(c.id, c.version, this.mode, dnf ? { outcome: 'dnf' } : { outcome: 'goal', timeMs: ms, splitsMs: splitsS.map(toMs), medal });
    const newRecord = saved.newRecord;
    // v1.8: the run for ▶ リプレイ (finishes the ghost recording with the final pose, as a PB did before)
    this.keepLastReplay(dnf ? 'dnf' : 'goal', dnf ? timeS * 1000 : ms);
    if (newRecord) {
      this.pbMs = ms;
      // the PB ghost (SPEC 5.5): saved now, raced from the next run on
      const meta = { courseId: c.id, courseVersion: c.version };
      const data = this.ghostRec.encode(meta);
      this.save.setGhost(c.id, this.mode, data);
      this.ghosts.set(`${this.mode}.${c.id}`, GhostPlayer.decode(data, meta));
      // v1.8: and its input tape (a tainted / tuned run keeps only the ghost: position replay)
      const tape = this.lastReplay?.tape ?? null;
      this.save.setReplay(c.id, this.mode, tape && !this.tuningDirty ? encodeTape(tape) : null);
      this.checkSkinUnlocks(); // v1.5: a new PB may meet a skin condition
    }
    this.resultScreen.setReplay(this.lastReplay !== null);
    this.lastRun = {
      courseIndex: this.courseIndex,
      mode: this.mode,
      outcome: run.outcome,
      timeMs: ms,
      splitsMs: dnf ? [] : splitsS.map(toMs),
      input: this.touchUi.enabled ? 'touch' : 'kb',
      skin: this.skinId,
    };
    const n = this.course.checkpoints.length;
    this.result = {
      timeS,
      dnf,
      newRecord,
      deltaS: !dnf && prev.bestMs !== null ? (ms - prev.bestMs) / 1000 : null,
      bestS: this.pbMs === null ? null : this.pbMs / 1000,
      splits: dnf
        ? []
        : splitsS.map((t, i) => ({
            label: i < n ? `CP${i + 1}` : 'GOAL',
            timeS: t,
            deltaS: splitDelta(t, prev.bestSplitsMs?.[i]),
          })),
      medal,
      newMedal: saved.newMedal,
      stats: dnf ? null : run.stats(this.sim.gates.count, modeHasDamage(this.mode)),
      theoreticalBestS: saved.theoreticalBestMs === null ? null : saved.theoreticalBestMs / 1000,
      mode: this.mode,
    };
    this.ghostView.hide();
    this.hud.setGhostDelta(null);
    this.hud.setGhostProgress(null);
    this.events.emit('goal', { time: timeS, delta: this.result.deltaS, newRecord, dnf });
    if (newRecord && prev.bestMs !== null) {
      this.timeFx.slowMo(RACE.NEW_RECORD_SLOW_SCALE, RACE.NEW_RECORD_SLOW_TIME, RACE.NEW_RECORD_SLOW_EASE);
    }
    this.hud.setWrongWay(false);
    this.mpRace?.localEnd(dnf ? 'dnf' : 'goal');
    this.fsm.change('finish');
  }

  // ---------------------------------------------------------------- room races (SPEC 16)

  /**
   * Start a room race (SPEC 16.4): the 1.3 initialization with the room's course, mode, seed and
   * bosozoku, then READY (its countdown follows the shared clock). The mode is the room's for this race
   * only (records go to that mode, the saved last mode is kept).
   */
  startMpRace(race: MpRace, plan: MpPlan): void {
    this.mpRace = race;
    this.mpPlan = plan;
    this.mpRetired = false;
    this.mode = plan.mode;
    this.hud.setMode(plan.mode);
    this.settingsMenu.close();
    if (plan.courseIndex !== this.courseIndex) this.loadCourse(plan.courseIndex, 'ready');
    else this.retry('ready');
  }

  /** The room race is over for this client (back to the lobby / leaving): solo rules again. */
  endMpRace(): void {
    this.mpRace = null;
    this.mpPlan = null;
    this.mpRetired = false;
    this.mode = this.save.getMode();
    this.sim.mode = this.mode;
    this.hud.setMode(this.mode);
    this.hud.setNote(null);
    this.timeFx.reset();
  }

  /** GO came late (SPEC 16.4): the clock jumps to the race time, the car stays on the grid. */
  mpLateStart(t: number): void {
    if (t <= MP.MP_LATE_START) return;
    this.sim.startClockAt(t);
  }

  /** Give the room race up (Esc confirmed / tab hidden too long, SPEC 16.5): retired, spectate. */
  mpRetire(): void {
    const st = this.fsm.current;
    if (!this.mpRace || this.mpRetired || (st !== 'ready' && st !== 'playing')) return;
    this.mpRetired = true;
    this.mpRace.localEnd('retired');
    this.hideGhost();
    this.hud.setWrongWay(false);
    this.fsm.change('wrecked');
  }

  /** Brake / reverse lamp state from the input that drives the car. */
  private lights(): CarLights {
    const d = this.lastDrive ?? this.input.drive;
    this.lightState.reverse = this.car.reverseEngaged && forwardSpeed(this.car) < -0.05;
    this.lightState.brake = d.brake > 0 && !this.car.reverseEngaged;
    this.lightState.boost = this.sim.boost.active;
    return this.lightState;
  }

  /** Wall scraping for the contact sparks: direction from the car toward the wall (track normal). */
  private scrape(): ScrapeInfo {
    const info = this.scrapeInfo;
    const side = this.sim.wallHit.side;
    info.on = this.sim.scraping && side !== 0;
    if (info.on) {
      // +d (right) = (−cos ψ, sin ψ) (Track.toWorld)
      const psi = this.sim.tracker.frame.psi;
      info.nx = -Math.cos(psi) * side;
      info.nz = Math.sin(psi) * side;
    }
    return info;
  }

  /** Road surface height under (x, z) for the camera clearance (null when off the deck). */
  private surfaceY(x: number, z: number): number | null {
    // touge terrain (SPEC_TOUGE_COURSE 3.6); the same rule checks the intro path (camera/introPath.ts)
    return trackSurfaceAt(this.track, x, z, this.sim.tracker.s, this.courseView?.groundAt ?? null, camFrame);
  }

  /** SPEC_TOUGE_COURSE 3.5: the pseudo headlight pool follows the car body at night (hidden when the car is). */
  private updateHeadlights(): void {
    const on = this.renderer.env.headlights && this.carView.root.visible && !this.sim.air.airborne;
    this.headlights.mesh.visible = on;
    if (on) this.headlights.update(this.pose, this.track, this.sim.tracker.s, this.courseView?.groundAt ?? null);
  }

  /** Current jump lift over the track height: flight height in the air, else ramp + dropped deck. */
  private lift(): number {
    const sim = this.sim;
    return sim.air.airborne ? sim.air.h : sim.jumps.surface(sim.tracker.s);
  }

  /** Course-out fall (SPEC 11.3): offsets on the frozen pose, the car hidden once it is out of sight. */
  private applyFall(simDt: number): void {
    const f = this.fx.fall;
    this.carView.root.visible = !f.hidden;
    if (!f.active) return;
    f.update(simDt, this.pose.y, this.courseView?.groundAt?.(this.pose.x + f.dx, this.pose.z + f.dz) ?? null);
    this.pose.x += f.dx;
    this.pose.y += f.dy;
    this.pose.z += f.dz;
    this.pose.bank += f.roll;
    this.pose.pitch += f.pitch;
    this.carView.root.visible = !f.hidden;
  }

  /** Interpolated draw pose: x/z/heading lerped, y / pitch / bank from the interpolated (s, d). */
  private computePose(alpha: number): void {
    const c = this.car;
    const t = this.track;
    const tr = this.sim.tracker;
    const p = this.prev;
    this.pose.x = lerp(p.x, c.x, alpha);
    this.pose.z = lerp(p.z, c.z, alpha);
    this.pose.heading = lerpAngle(p.heading, c.heading, alpha);
    const s = t.wrapS(p.s + alpha * t.deltaS(tr.s, p.s));
    const d = lerp(p.d, tr.d, alpha);
    t.sampleAt(s, tmpPoint);
    this.pose.y = tmpPoint.y - d * Math.sin(tmpPoint.bank) + lerp(p.lift, this.lift(), alpha);
    this.pose.pitch = -Math.atan(tmpPoint.grade + (this.sim.air.airborne ? 0 : this.sim.jumps.rampSlope(s)));
    this.pose.bank = tmpPoint.bank;
  }

  /**
   * Behind the loading screen, before start(): build every course (what prewarm() would do during the
   * title, SPEC 10.4), compile all shaders, upload textures, then draw one real frame (shadow map,
   * depth programs, buffers) so the title starts without hitches.
   */
  async warmup(): Promise<void> {
    const groups = COURSES.map((c) => getCourseView(c, this.simFor(c).track, { noCity: this.noCity }).group);
    // v1.6: compile the cockpit interior and the crossfade too (they are hidden / unused until a switch)
    const mode = this.carView.viewMode;
    this.carView.setViewMode('cockpit');
    this.viewFade.ensure(this.renderer.gl);
    // v1.7: the rain, the windshield drops and the spray compile now too (hidden until it rains)
    const ws = this.carView.cockpit.windshield;
    ws.setForce(true);
    this.rain.mesh.visible = true;
    this.fx.spray.points.visible = true;
    await this.renderer.warmup(groups);
    ws.setForce(false);
    this.rain.setWeather(this.renderer.look);
    this.fx.spray.points.visible = false;
    this.carView.setViewMode(mode);
    this.lastNow = performance.now();
    this.frame(this.lastNow); // dt 0
  }

  start(): void {
    this.lastNow = performance.now();
    const loop = (now: number) => {
      this.frame(now);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  private frame(now: number): void {
    // the first rAF timestamp can precede performance.now() taken in start(): never go negative
    const realDt = Math.max(0, Math.min((now - this.lastNow) / 1000, MAX_FRAME_DT));
    this.lastNow = now;

    // a modal (photo mode, name dialog / ranking, then the settings) takes the keys of this frame
    const overlay = this.overlays.find((o) => o.open);
    const photo = this.photo.open;
    if (photo) {
      this.photo.handle(this.input, realDt);
      this.input.clearPressed();
    } else if (overlay) {
      overlay.handle(this.input);
      this.input.clearPressed();
    } else if (this.settingsMenu.open) {
      this.settingsMenu.handle(this.input);
      this.input.clearPressed();
    } else if (this.garage.open) {
      if (this.fsm.current !== 'courseSelect') this.garage.close();
      else this.garage.handle(this.input);
      this.input.clearPressed();
    }
    const st = this.fsm.current;
    // R / G: solo runs only (a room race has no retry / ghost, SPEC 16.2)
    if (st !== 'title' && st !== 'courseSelect' && st !== 'onlineMenu' && st !== 'lobby' && st !== 'mpResult' && st !== 'replay' && !this.mpRace) {
      if (this.input.wasPressed('KeyR')) this.retry();
      if (this.input.wasPressed('KeyG')) this.toggleGhost();
    }
    // V: the driving view (READY / PLAYING, also from the pause menu; room races too — camera only)
    const under = st === 'paused' ? this.fsm.underneath : st;
    if ((under === 'ready' || under === 'playing') && this.input.wasPressed('KeyV')) this.toggleView();
    this.syncTouch();

    this.timeFx.update(realDt);
    // room race PLAYING (SPEC 16.5): as many fixed steps as the shared clock asks for, timeScale 1
    const mp = this.mpRace;
    const mpClock = mp !== null && st === 'playing' && !this.photo.open;
    // v1.8: a replay runs at its playback rate; photo mode stops the world
    const simDt = this.photo.open ? 0 : mpClock ? realDt : realDt * (st === 'replay' ? this.replay.rate : this.timeFx.timeScale);
    let steps = 0;
    let alpha: number;
    if (mpClock) {
      const target = mp.raceTime();
      const n = mpSteps(this.sim.tw, target, FIXED_DT);
      for (; steps < n; steps++) {
        this.savePrev();
        this.fsm.fixedUpdate(FIXED_DT);
      }
      this.clock.reset();
      alpha = mpAlpha(this.sim.tw, target, FIXED_DT);
    } else {
      const clock = this.clock;
      clock.begin(simDt);
      while (clock.next()) {
        this.savePrev();
        this.fsm.fixedUpdate(FIXED_DT);
      }
      steps = clock.steps;
      alpha = clock.alpha;
    }

    this.fsm.update(realDt, simDt);
    this.prewarm(realDt);
    this.hud.tick(realDt);

    this.computePose(alpha);
    if (this.fsm.current === 'replay') this.replay.adjustPose(this.pose);
    const sim = this.sim;
    this.applyFall(simDt);
    this.airView.airborne = sim.air.airborne;
    this.airView.vy = sim.air.vy;
    this.carView.sync(this.pose, this.car, this.lights(), simDt, this.airView);
    this.fx.update({
      pose: this.pose,
      car: this.car,
      mtLevel: sim.miniTurbo.level,
      boostEnv: sim.boost.env,
      boostSource: sim.boost.source,
      scrape: this.scrape(),
      dt: simDt,
      realDt,
      aspect: this.renderer.camera.aspect,
      viewportH: this.renderer.gl.domElement.height,
      damaged: modeHasDamage(sim.mode) && sim.damage.hp < DAMAGE.HP_MAX,
      airborne: sim.air.airborne,
      wet: this.renderer.look.rain,
    });
    this.trafficView.update(sim.traffic, lerp(sim.twPrev, sim.tw, alpha), sim.tracker.sU, this.trafficLift);
    this.updateGhost(alpha, realDt);
    this.updateCamera(realDt, simDt);
    this.renderer.follow(this.pose.x, this.pose.y, this.pose.z, this.pose.heading);
    this.renderer.camera.updateMatrixWorld();
    this.placeTopTag();
    this.mpRace?.frame(realDt);
    this.courseView?.cull(this.renderer.camera, this.renderer.cullFar);
    this.updateHeadlights();
    this.updateAudio();
    this.visualTime += realDt;
    this.courseView?.update(this.visualTime, this.renderer.camera);
    this.updateWeather(realDt);
    this.updateHud();
    this.updateRear(realDt, simDt);
    this.renderer.render();

    if (this.debug) this.updateDebug(realDt, steps);
    this.input.endFrame();
  }

  /** v1.6: the director moves the camera (chase / cockpit / intro); the interior and near-car hiding follow. */
  private updateCamera(realDt: number, simDt: number): void {
    const sim = this.sim;
    const cv = this.carView;
    const f = this.dirFrame;
    f.phase = this.cameraPhase();
    f.pose = this.pose;
    f.car = this.car;
    f.realDt = realDt;
    f.fx.boostEnv = sim.boost.env;
    f.fx.scraping = sim.scraping;
    f.fx.airborne = sim.air.airborne;
    f.fx.gap = sim.air.airborne && sim.jumps.jumps[sim.air.jump]?.kind === 'gap';
    f.surface = this.surface;
    f.ground = this.courseView?.groundAt ?? null;
    f.body = cv.model.body;
    f.style = cv.style;
    f.bodyPitch = cv.bodyPitch;
    f.bodyRoll = cv.bodyRoll;
    f.airPitch = cv.jumpPitch;
    f.aspect = this.renderer.camera.aspect;
    f.viewportH = this.renderer.gl.domElement.clientHeight || window.innerHeight;
    f.roadPsi = null;
    if (this.director.cockpitShown || this.director.view === 'cockpit') {
      const t = sim.track;
      const g = COCKPIT.gaze;
      t.sampleAt(t.wrapS(sim.tracker.s + g.ROAD_AHEAD + g.ROAD_AHEAD_PER_SPEED * carSpeed(this.car)), aheadPoint);
      f.roadPsi = aheadPoint.psi;
    }
    this.director.update(f);
    // v1.8: the replay cameras (TV / CINEMA / HELI) and the photo orbit over the director's camera
    if (this.fsm.current === 'replay') {
      const shot = this.replay.shot(realDt, simDt);
      if (shot) {
        ReplayCamera.apply(this.renderer.camera, shot);
        this.director.markExternal();
      }
    }
    if (this.photo.open) this.photo.applyCamera(realDt);
    this.viewFade.update(realDt);
    if (this.director.cockpitShown) {
      const mt = sim.miniTurbo;
      this.cockpitMt.drifting = this.car.drifting;
      this.cockpitMt.fills[0] = mt.segmentFill(1);
      this.cockpitMt.fills[1] = mt.segmentFill(2);
      this.cockpitMt.fills[2] = mt.segmentFill(3);
      this.cockpitMt.level = mt.level;
      cv.cockpit.update(this.car.steer, carSpeed(this.car), this.cockpitMt, this.visualTime, this.director.cockpit.layout?.compact ?? false);
      // ghosts right at the camera would fill the view from inside (GO: the PB ghost sits on the grid)
      const c = this.renderer.camera.position;
      for (const gv of [this.ghostView, this.topGhostView]) {
        if (gv.visible && Math.hypot(gv.root.position.x - c.x, gv.root.position.z - c.z) < COCKPIT.NEAR_HIDE) gv.hide();
      }
    }
    void simDt;
  }

  /** The previous step's pose (draw interpolation). */
  private savePrev(): void {
    const c = this.car;
    const tr = this.sim.tracker;
    this.prev.x = c.x;
    this.prev.z = c.z;
    this.prev.heading = c.heading;
    this.prev.s = tr.s;
    this.prev.d = tr.d;
    this.prev.lift = this.lift();
  }

  /** `👑 1ST name` over the online #1's ghost (SPEC 15.11; after the camera moved). */
  private placeTopTag(): void {
    const top = this.runTopGhost;
    if (!top || !this.topGhostView.visible) {
      this.topTags.hide('top');
      return;
    }
    const p = this.topGhostView.position;
    // small and faint; fades out as the own car closes in (never hides the road / gaps / traffic ahead)
    const near = nearFade(Math.hypot(p.x - this.pose.x, p.z - this.pose.z), TOP_GHOST.TAG_FADE_NEAR, TOP_GHOST.TAG_FADE_FAR);
    this.topTags.show('top', p.x, p.y, p.z, this.renderer.camera, {
      rank: TOP_GHOST.TAG_PREFIX,
      name: top.name,
      color: GHOST.TOP_COLOR,
      waiting: false,
      scale: TOP_GHOST.TAG_SCALE,
      opacity: TOP_GHOST.TAG_OPACITY * near,
      cls: 'is-top',
    });
  }

  /** G: ghost ON / OFF (saved setting, SPEC 5.5 / 9.4). */
  toggleGhost(): void {
    this.showGhost = !this.showGhost;
    this.save.setSettings({ showGhost: this.showGhost });
    this.hud.popup(this.showGhost ? 'GHOST ON' : 'GHOST OFF', 'gate');
    if (!this.showGhost) this.hideGhost();
  }

  /** Ghost car + live difference (PLAYING only, SPEC 5.5 / 9.2); v1.4 the online #1's ghost (SPEC 15.11). */
  private updateGhost(alpha: number, realDt: number): void {
    const g = this.runGhost;
    const sim = this.sim;
    const racing = (this.fsm.current === 'playing' || this.fsm.underneath === 'playing') && !this.photo.open;
    const top = this.runTopGhost;
    if (top && this.topGhostOn && this.ghostAllowed && racing && !this.mpRace) {
      const s = top.player.sampleAt(lerp(sim.tPrev, sim.t, alpha), this.topDraw);
      this.topGhostView.sync(s, sim.track, this.pose.x, this.pose.z, realDt);
    } else this.topGhostView.hide();
    if (!g || !this.showGhost || !this.ghostAllowed || !racing || this.mpRace) {
      this.ghostView.hide();
      return;
    }
    const t = lerp(sim.tPrev, sim.t, alpha);
    const s = g.sampleAt(t, this.ghostDraw);
    this.ghostView.sync(s, sim.track, this.pose.x, this.pose.z, realDt);
    const span = sim.goal - this.course.startS;
    this.hud.setGhostProgress((s.sU - this.course.startS) / span);
    this.ghostHudTimer -= realDt;
    if (this.ghostHudTimer <= 0) {
      this.ghostHudTimer = 1 / GHOST.DELTA_HZ;
      this.hud.setGhostDelta(sim.t - g.timeAt(sim.tracker.sU));
    }
  }

  /** Feed the sound with this frame's state (SPEC 7). */
  private updateAudio(): void {
    if (!this.audio) return;
    const sim = this.sim;
    const car = sim.car;
    const mt = sim.miniTurbo;
    const a = this.audioFrame;
    const d = this.lastDrive ?? this.input.drive;
    const lv = mt.level;
    a.speed = carSpeed(car);
    a.boostEnv = sim.boost.env;
    a.drifting = car.drifting;
    a.driftK = (Math.abs(car.slip) / DEG - MINI_TURBO.CHARGE_ANGLE_FROM) / (MINI_TURBO.CHARGE_ANGLE_TO - MINI_TURBO.CHARGE_ANGLE_FROM);
    a.mtLevel = lv;
    a.chargeProgress = lv < 3 ? mt.segmentFill((lv + 1) as 1 | 2 | 3) : 0;
    a.scraping = sim.scraping;
    a.throttle = this.fsm.current === 'ready' ? this.input.drive.throttle : d.throttle;
    a.revving = this.fsm.current === 'ready';
    a.timeScale = this.fsm.current === 'replay' ? Math.max(this.replay.rate, 0.25) : this.timeFx.timeScale;
    a.airborne = sim.air.airborne;
    a.airTime = sim.air.airborne ? sim.air.airTime : 0;
    const pin = sim.wallPin;
    a.pinK = pin.active && this.fsm.current === 'playing' ? Math.max(0, Math.min(1, 1 - pin.gap / WALL_PIN.PIN_GAP)) : 0;
    a.pinSide = pin.side;
    this.bosozokuAudio(a);
    const look = this.renderer.look;
    a.rain = look.rain ? look.rainDensity : 0;
    a.cabin = this.director.cockpitShown;
    this.audio.update(a);
  }

  /** v1.7: rain streaks around the camera, the windshield drops / wiper and its squeak (cockpit view). */
  private updateWeather(realDt: number): void {
    const car = this.car;
    if (this.rain.mesh.visible) {
      const env = this.renderer.env;
      const head = env.headlights && this.carView.root.visible
        ? { x: this.pose.x, y: this.pose.y + 0.7, z: this.pose.z, dx: Math.sin(this.pose.heading), dz: Math.cos(this.pose.heading) }
        : null;
      this.rain.update({ camera: this.renderer.camera, vx: car.vx, vz: car.vz, time: this.visualTime, fog: this.renderer.scene.fog as THREE.Fog, head });
    }
    const ws = this.carView.cockpit.windshield;
    const t = this.visualTime;
    if (ws.active) {
      ws.update(t, carSpeed(car), realDt);
      if (this.audio && wiperTurns(this.wiperT, t) > 0) this.audio.sfx.wiper();
    }
    this.wiperT = t;
  }

  /**
   * v1.7 cockpit rear view (docs/SPEC_WEATHER_AND_REAR_VIEW.md 2): the radar from the along-road positions of
   * traffic, ghosts and room-race remotes; the mirror instead when chosen (until its fallback trips).
   */
  private updateRear(realDt: number, simDt: number): void {
    const st = this.fsm.current;
    const under = st === 'paused' ? this.fsm.underneath : st;
    const driving = under === 'ready' || under === 'playing' || under === 'finish' || under === 'wrecked';
    const show = driving && this.director.cockpitShown && this.rearView !== 'off';
    const mirrorOn = show && this.rearView === 'mirror' && !this.mirrorFallback.tripped;
    this.mirror.setActive(mirrorOn);
    this.hud.rearSlot.classList.toggle('mirror', mirrorOn);
    this.radarHud.setVisible(show, !mirrorOn);
    if (mirrorOn && !this.mirrorWasOn) this.layoutMirror();
    this.mirrorWasOn = mirrorOn;
    if (this.mirrorFallback.update(realDt * 1000, mirrorOn && st === 'playing')) {
      this.hud.popup('ミラーを軽量表示（レーダー）に切替えました', 'gate');
    }
    if (!show) {
      this.radar.reset();
      return;
    }
    const sim = this.sim;
    const active = under === 'playing' && !sim.run.finished;
    const subs = this.radarSubjects;
    let n = 0;
    const push = (kind: RadarSubject['kind'], id: number, sU: number, d: number, color?: string) => {
      let s = subs[n];
      if (!s) subs.push((s = { kind, id, sU, d, color }));
      s.kind = kind;
      s.id = id;
      s.sU = sU;
      s.d = d;
      s.color = color;
      n++;
    };
    if (active) {
      const self = sim.tracker.sU;
      const tr = sim.traffic;
      const p = this.bosoPose;
      for (let i = 0; i < tr.count; i++) {
        if (!tr.isActive(i)) continue;
        tr.poseAt(i, sim.t, p);
        if (!p.active) continue;
        push(tr.cars[i].type === 'bosozoku' ? 'bosozoku' : 'traffic', i, self + tr.deltaS(p, self), p.d);
      }
      const track = sim.track;
      const ghostD = (s: GhostSample) => track.project(s.x, s.z, track.wrapS(s.sU), this.radarFrame).d;
      if (this.ghostView.visible) push('ghost', 0, this.ghostDraw.sU, ghostD(this.ghostDraw));
      if (this.topGhostView.visible) push('topGhost', 1, this.topDraw.sU, ghostD(this.topDraw));
      this.mpRace?.forEachRacing?.((slot, sU, d) => push('remote', slot, sU, d, MP.MP_SLOT_COLORS[slot % MP.MP_SLOT_COLORS.length]));
    }
    this.radar.update({ sU: sim.tracker.sU, d: sim.tracker.d }, { length: sim.track.length, closed: sim.track.closed }, subs, n, simDt, active);
    this.radarHud.update({ blips: this.radar.blips, edges: this.radar.edgeLevels() }, realDt, this.visualTime);
  }

  /** Renderer.prePass: the rear mirror's pass (every few frames while it is on). */
  private mirrorPass(gl: THREE.WebGLRenderer): void {
    if (!this.mirror.active) return;
    this.renderer.camera.getWorldPosition(this.mirrorEye);
    this.mirror.render(gl, this.renderer.scene, { eye: this.mirrorEye, heading: this.pose.heading, fogFar: this.renderer.fogFar }, this.mirrorHide);
  }

  /** Put the mirror quad over its HUD slot (on turning on and on resize). */
  private layoutMirror(): void {
    if (!this.mirror.active) return;
    const canvas = this.renderer.gl.domElement.getBoundingClientRect();
    const r = this.hud.rearSlot.getBoundingClientRect();
    this.mirror.layout({ left: r.left - canvas.left, top: r.top - canvas.top, width: r.width, height: r.height }, canvas.width, canvas.height);
  }

  /** v1.1 bosozoku exhaust loop (nearest gang car: 1/(1 + Δs/30), panned) and the horn every 3–5 s within 200 m. */
  private bosozokuAudio(a: AudioFrame): void {
    a.bosoK = 0;
    const sim = this.sim;
    if (!sim.bosozoku || this.fsm.current !== 'playing' || !this.audio) return;
    const tr = sim.traffic;
    const p = this.bosoPose;
    let best = Infinity;
    let dd = 0;
    for (let i = 0; i < tr.cars.length; i++) {
      if (tr.cars[i].type !== 'bosozoku') continue;
      tr.poseAt(i, sim.t, p);
      if (!p.active) continue;
      const ds = Math.abs(tr.deltaS(p, sim.tracker.sU));
      if (ds < best) {
        best = ds;
        dd = p.d - sim.tracker.frame.d;
      }
    }
    if (best > LOOPS.BOSO_RANGE) return;
    a.bosoK = 1 / (1 + best / LOOPS.BOSO_FALLOFF);
    a.bosoPan = LOOPS.BOSO_PAN * clamp(dd / LOOPS.BOSO_PAN_DIST, -1, 1);
    if (sim.t >= this.bosoHornNext) {
      if (best <= SFX_V11.BOSO_HORN_RANGE) this.audio.sfx.bosoHorn(this.bosoHornN, a.bosoK);
      this.bosoHornNext = sim.t + bosoHornGap(this.bosoHornN++);
    }
  }

  /** Touch pads only while driving; auto-accel only while PLAYING with the touch UI on (SPEC 3.8). */
  private syncTouch(): void {
    const st = this.fsm.current;
    this.touchUi.setDriving(st === 'ready' || st === 'playing');
    this.touchUi.setHidden(st === 'replay' || this.photo.open); // v1.8: replay / photo controls instead
    // READY too: the throttle is already up at GO, like a key held through the countdown (SPEC 3.8)
    this.input.autoAccel = (st === 'ready' || st === 'playing') && this.touchUi.autoAccelActive;
  }

  // ---------------------------------------------------------------- v1.8 replay / photo mode

  /** ▶ リプレイ of the run that just ended (RESULT / WRECKED). */
  openLastReplay(): boolean {
    const src = this.lastReplay;
    return src !== null && src.course.id === this.course.id && this.replay.open(src);
  }

  /** ▶ PB of course `index` in the current mode: its tape if saved (else positions only). */
  openPbReplay(index: number): boolean {
    const c = COURSES[index];
    if (!c || !this.replay.canOpen()) return false;
    const best = this.save.getBest(c.id, c.version, this.mode).bestMs;
    if (best === null) return false;
    const meta = { courseId: c.id, courseVersion: c.version };
    const g = this.save.getGhost(c.id, c.version, this.mode);
    const t = this.save.getReplay(c.id, c.version, this.mode);
    const record = g ? GhostPlayer.decode(g, meta) : null;
    const tape = t ? decodeTape(t, { ...meta, mode: this.mode }) : null;
    return this.replay.open({ origin: 'pb', course: c, mode: this.mode, tape, record, timeMs: best, outcome: 'goal' });
  }

  /** 👑 1位の走り (ranking panel): the #1's positions (HDAZ), no traffic. */
  openTopReplay(index: number, mode: GameMode, top: { name: string; timeMs: number; player: GhostPlayer }): boolean {
    const c = COURSES[index];
    if (!c) return false;
    return this.replay.open({ origin: 'top', course: c, mode, tape: null, record: top.player, timeMs: top.timeMs, outcome: 'goal', name: top.name });
  }

  /**
   * v1.9 ▶ of a ranking row: that player's run (positions; the own row may bring its tape) with their name,
   * rank, time and skin. `onClosed`: after Esc / ✕ (the ranking reopens).
   */
  openRankReplay(index: number, mode: GameMode, run: RankRun, opts: { onClosed?: () => void } = {}): boolean {
    const c = COURSES[index];
    if (!c || (!run.player && !run.tape)) return false;
    return this.replay.open(
      {
        origin: 'rank',
        course: c,
        mode,
        tape: run.tape,
        record: run.player,
        timeMs: run.timeMs,
        outcome: 'goal',
        name: run.name,
        rank: run.rank,
        skin: run.skin ?? 'default',
      },
      opts,
    );
  }

  /** 📷 / X: photo mode over a replay or a paused solo run. */
  openPhoto(): void {
    if (this.photo.open || this.mpRace) return;
    const st = this.fsm.current;
    if (st === 'replay') {
      this.replay.bar.setSuspended(true);
      this.photo.enter(this.replay.subject);
    } else if (st === 'paused') {
      this.pauseMenu.hide();
      this.photo.enter({ origin: 'pause', timeMs: null });
    }
  }

  /** Photo mode closed: the screen it came from comes back. */
  photoClosed(): void {
    const st = this.fsm.current;
    if (st === 'replay') this.replay.bar.setSuspended(false);
    else if (st === 'paused') this.pauseMenu.show();
  }

  /** The replay's sim (or the own one back): the game draws and hears it from now on. */
  replaySwap(sim: RaceSim): void {
    this.sim = sim;
    this.trafficView.setSim(sim.traffic);
    this.lastDrive = null;
  }

  /** A cut in the replayed run (start, seek, mode switch, the end): no interpolation, camera / FX afresh. */
  replayJump(): void {
    this.savePrev();
    this.computePose(0);
    if (this.fsm.current === 'replay') this.replay.adjustPose(this.pose);
    this.events.emit('retry', {});
    this.director.snap(this.pose, this.surface, this.courseView?.groundAt ?? null);
    this.viewFade.stop();
    this.carView.reset(0);
    this.carView.sync(this.pose, this.car, this.lights(), 0);
    this.clock.reset();
  }

  /** A live replay step: its events, like a run's. */
  replayStepped(drive: DriveInput): void {
    this.lastDrive = drive;
    this.emitStepEvents();
  }

  /** Pose playback wrote a new state: no interpolation from the last one. */
  replayPosed(drive: DriveInput): void {
    this.lastDrive = drive;
    this.savePrev();
  }

  /** Another player's run shows their skin (default when unknown; null: the equipped one back). */
  replaySkin(id: SkinId | null): void {
    this.carView.setSkin(getSkin(id ?? this.skinId));
  }

  private updateHud(): void {
    const sim = this.sim;
    const car = sim.car;
    const run = sim.run;
    const hud = this.hud;
    const playing = this.fsm.current === 'playing';
    hud.setTimer(run.finished ? run.finishTime : run.elapsed, playing && this.course.timeLimit - run.elapsed < RACE.DNF_WARN_TIME);
    hud.setPB(this.pbMs === null ? null : this.pbMs / 1000);
    hud.setHp(run.hp, DAMAGE.HP_MAX);
    hud.setSpeed(carSpeed(car), sim.boost.active);
    hud.setBoost(sim.boost.remaining / BOOST.BOOST_MAX_TIME, sim.boost.active && sim.boost.env < 1);
    const mt = sim.miniTurbo;
    hud.setMiniTurbo(car.drifting, [mt.segmentFill(1), mt.segmentFill(2), mt.segmentFill(3)], mt.level);
    hud.setProgress((sim.tracker.sU - this.course.startS) / (sim.goal - this.course.startS));
    const pin = sim.wallPin;
    hud.setWallPin(pin.active && this.fsm.current === 'playing', pin.side, pin.gap, WALL_PIN.PIN_GAP, WALL_PIN.PIN_RAZOR_GAP, pin.len);
    hud.setGapMarker(this.gapMarker());
  }

  /** Recommended-speed marker for the gap within GAP_WARN_AT[0] ahead (SPEC 9.2 v1.3), or null. */
  private gapMarker(): { vRecKmh: number; state: 'ok' | 'min' | 'low' } | null {
    const sim = this.sim;
    const jp = sim.jumps;
    if (jp.gaps.length === 0 || sim.air.airborne || sim.run.finished) return null;
    const d = jp.distToLip(sim.tracker.sU, true);
    if (!(d <= GAP.GAP_WARN_AT[0])) return null;
    const L = sim.track.length;
    let g = jp.gaps[0];
    for (const c of jp.gaps) {
      const r = sim.track.closed ? (((c.lip - sim.tracker.sU) % L) + L) % L : c.lip - sim.tracker.sU;
      if (Math.abs(r - d) < 1e-6) g = c;
    }
    const kmh = carSpeed(sim.car) * 3.6;
    return { vRecKmh: g.vRecKmh, state: kmh >= g.vRecKmh ? 'ok' : kmh >= g.vMinKmh ? 'min' : 'low' };
  }

  private updateDebug(realDt: number, steps: number): void {
    this.fpsFrames++;
    this.fpsSteps += steps;
    this.fpsTimer += realDt;
    if (this.fpsTimer >= 0.5) {
      this.fps = this.fpsFrames / this.fpsTimer;
      this.stepsPerSec = this.fpsSteps / this.fpsTimer;
      this.fpsFrames = this.fpsSteps = 0;
      this.fpsTimer = 0;
    }
    const d = this.lastDrive ?? this.input.drive;
    const c = this.car;
    const tr = this.sim.tracker;
    const info = this.renderer.gl.info.render;
    const psiRel = wrapPi(c.heading - tr.frame.psi) / DEG;
    this.hud.setDebug(
      [
        `FPS ${this.fps.toFixed(0)}  steps/s ${this.stepsPerSec.toFixed(0)}  draw ${info.calls}  tri ${info.triangles}`,
        `state ${this.fsm.current}  timeScale ${this.timeFx.timeScale.toFixed(2)}  wall ${this.sim.run.contactsWall}  view ${this.director.cockpitShown ? 'cockpit' : 'chase'}${this.director.introQ !== null ? ` q ${this.director.introQ.toFixed(2)}${this.director.introPlan?.fallback ? ' FB' : ''}` : ''} δ ${(this.director.cockpit.gaze.delta / DEG).toFixed(1)}°  fov ${this.renderer.camera.fov.toFixed(1)}  shake ${this.cameraRig.shake.trauma.toFixed(2)}  fx ${this.fx.particles.count}/${this.fx.smoke.count}/${this.fx.skidMarks.count}  SL ${this.fx.speedLines.intensity.toFixed(2)}`,
        `in  thr ${d.throttle.toFixed(2)} brk ${d.brake.toFixed(2)} str ${d.steer.toFixed(2)} dr ${d.drift ? 1 : 0}`,
        `v ${carSpeed(c).toFixed(2)} vF ${forwardSpeed(c).toFixed(2)} slip ${(c.slip / DEG).toFixed(1)}° drift ${c.drifting ? c.driftDir : 0}`,
        `s ${tr.s.toFixed(1)} sU ${tr.sU.toFixed(1)} d ${tr.d.toFixed(2)} ψrel ${psiRel.toFixed(1)}°`,
        `charge ${this.sim.miniTurbo.charge.toFixed(2)} Lv${this.sim.miniTurbo.level}  boost ${this.sim.boost.remaining.toFixed(2)}s env ${this.sim.boost.env.toFixed(2)}`,
        `traffic ${this.sim.traffic.count} seed ${this.sim.trafficSeed} near ${this.sim.nearCars.length} hits ${this.sim.run.contactsTraffic}`,
        `nearMiss ${this.sim.run.nearMissCount} combo ${this.sim.nearMiss.combo} (max ${this.sim.run.maxCombo})  gates ${this.sim.run.gatesHit}/${this.sim.gates.count}`,
        `${this.mode} HP ${this.sim.damage.hp}${this.sim.damage.disabled ? ' (nodamage)' : ''} iframe ${this.sim.damage.invuln.toFixed(2)}  outcome ${this.sim.run.outcome}  air ${this.sim.air.airborne ? 1 : 0} h ${this.sim.air.h.toFixed(2)} vy ${this.sim.air.vy.toFixed(2)} jumps ${this.sim.run.jumps}/${this.sim.run.cleanLandings}`,
        this.thrillDebugLine(),
        `weather ${this.weather}${this.weatherOverride ? ' (url)' : ''} fog ${this.renderer.env.fogNear}/${this.renderer.env.fogFar} cull ${this.renderer.cullFar.toFixed(0)}  rear ${this.rearView}${this.mirrorFallback.tripped ? ' → radar (fallback)' : ''} blips ${this.radar.blips.length}  programs ${this.renderer.gl.info.programs?.length ?? 0}`,
        '-- events --',
        ...this.eventLog,
      ].join('\n'),
    );
  }
}
