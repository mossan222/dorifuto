// Car skins (SPEC_DRIFT_AND_SKINS 3): looks only. Every skin has the same footprint, wheels, exhausts,
// physics and ghost format as the default car; `style` picks the procedural body (render/car).
// Adding a skin = one entry here (+ a body style in render/car/proceduralSkins.ts if it needs a new shape).
import type { GameMode } from '../gameplay/GameMode';
import { PALETTE } from './palette';

export const SKIN_IDS = ['default', 'hearse', 'panda'] as const;
export type SkinId = (typeof SKIN_IDS)[number];
export const DEFAULT_SKIN: SkinId = 'default';

/** Procedural body of a skin (render/car/CarMesh CarStyle). */
export type SkinStyle = 'sport' | 'hearse' | 'panda';

/** Unlocked by a personal best of `courseId` × `mode` ≤ maxMs (55.00 s exactly unlocks). */
export interface SkinUnlockRule {
  kind: 'pb';
  courseId: string;
  mode: GameMode;
  maxMs: number;
}

export interface SkinColors {
  paint: string;
  /** Second paint (hearse: rear curtains, panda: lower half). */
  paint2?: string;
  chrome?: string;
}

/** First-person interior colours (docs/SPEC_COCKPIT_AND_INTRO_CAM.md 2.8). */
export interface SkinCockpit {
  /** Dash, pillars, door panels. */
  dash: string;
  /** Door top trims / header. */
  trim: string;
  /** Dash lip line, steering 12 o'clock marker. */
  accent: string;
  /** Meter dial lighting. */
  meter: string;
  needle: string;
}

export interface SkinDef {
  id: SkinId;
  /** Display name. */
  name: string;
  description: string;
  style: SkinStyle;
  colors: SkinColors;
  cockpit: SkinCockpit;
  /** null = unlocked from the start. */
  unlock: SkinUnlockRule | null;
}

export const SKINS: readonly SkinDef[] = [
  {
    id: 'default',
    name: 'STREET RED',
    description: 'いつもの赤いホットハッチ。すべてはここから',
    style: 'sport',
    colors: { paint: PALETTE.carPaint },
    cockpit: { dash: PALETTE.cockpitDash, trim: PALETTE.cockpitDash, accent: PALETTE.carPaint, meter: PALETTE.cockpitMeterWhite, needle: PALETTE.cockpitNeedleRed },
    unlock: null,
  },
  {
    id: 'hearse',
    name: 'REQUIEM',
    description: '静かに、速く。黒塗りにクロームの S 字飾りをまとった洋型の一台',
    style: 'hearse',
    colors: { paint: PALETTE.skinHearsePaint, paint2: PALETTE.skinHearseCurtain, chrome: PALETTE.skinChrome },
    cockpit: { dash: PALETTE.skinHearsePaint, trim: PALETTE.skinHearseCurtain, accent: PALETTE.skinChrome, meter: PALETTE.cockpitMeterLilac, needle: PALETTE.skinChrome },
    unlock: { kind: 'pb', courseId: 'bayside', mode: 'timeattack', maxMs: 55_000 },
  },
  {
    id: 'panda',
    name: 'TOUGE PANDA',
    description: '白黒ツートンにリトラクタブルライト。80 年代の峠を駆けたハッチバックの面影',
    style: 'panda',
    colors: { paint: PALETTE.skinPandaWhite, paint2: PALETTE.skinPandaBlack },
    cockpit: { dash: PALETTE.skinPandaBlack, trim: PALETTE.skinPandaWhite, accent: PALETTE.skinPandaWhite, meter: PALETTE.cockpitMeterLcd, needle: PALETTE.cockpitMeterLcd },
    unlock: { kind: 'pb', courseId: 'midtown', mode: 'timeattack', maxMs: 43_000 },
  },
];

/** Garage / unlock toast (ui/GarageScreen.ts). */
export const SKIN_UI = {
  TOAST_MS: 4500, // unlock toast on screen
};

export function isSkinId(v: unknown): v is SkinId {
  return typeof v === 'string' && (SKIN_IDS as readonly string[]).includes(v);
}

/** A known skin id, or the default for anything else (unknown / malformed / missing). */
export function sanitizeSkinId(v: unknown): SkinId {
  return isSkinId(v) ? v : DEFAULT_SKIN;
}

/** The skin definition of an id (the default skin for an unknown id). */
export function getSkin(id: unknown): SkinDef {
  const sid = sanitizeSkinId(id);
  return SKINS.find((s) => s.id === sid) ?? SKINS[0];
}
