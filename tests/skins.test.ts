// v1.5 car skins (SPEC_DRIFT_AND_SKINS 3): unlock rules (BAYSIDE TA ≤ 55.00 s → REQUIEM, MIDTOWN TA
// ≤ 43.00 s → TOUGE PANDA), the save (selected / unlocked, sanitised), the fallback of unknown ids, the
// room sync of skinId (database.rules.json validation) and "looks only": same footprint / wheels / exhausts.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SKIN, getSkin, isSkinId, sanitizeSkinId, SKIN_IDS, SKINS } from '../src/config/skins';
import { TUNING } from '../src/config/tuning';
import { COURSES } from '../src/courses';
import type { GameMode } from '../src/gameplay/GameMode';
import { evaluateSkinUnlocks, meetsUnlock, type BestLookup } from '../src/gameplay/SkinUnlock';
import { MemoryBackend, MemoryDb } from '../src/online/backend/MemoryBackend';
import { ONLINE_RULES } from '../src/online/backend/roomRules';
import { Room, type RoomEnv, type RoomSettings } from '../src/online/mp/Room';
import { createCarModel, type CarModelOptions } from '../src/render/car/CarMesh';
import { carWheelPositions } from '../src/render/car/proceduralCar';
import { unlockConditionText, unlockProgressText } from '../src/ui/GarageScreen';
import { SAVE_KEY, SaveStore, type StorageLike } from '../src/save/SaveStore';

class MemStorage implements StorageLike {
  map = new Map<string, string>();
  getItem(k: string): string | null {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.map.set(k, v);
  }
  removeItem(k: string): void {
    this.map.delete(k);
  }
}

/** Lookup from a { 'course.mode': ms } table. */
const bests =
  (t: Record<string, number>): BestLookup =>
  (id: string, mode: GameMode) =>
    t[`${id}.${mode}`] ?? null;

const version = (id: string) => COURSES.find((c) => c.id === id)!.version;

describe('skin definitions', () => {
  it('STREET RED (default, from the start), REQUIEM (BAYSIDE TA 55.00), TOUGE PANDA (MIDTOWN TA 43.00)', () => {
    expect(SKINS.map((s) => [s.id, s.name])).toEqual([
      ['default', 'STREET RED'],
      ['hearse', 'REQUIEM'],
      ['panda', 'TOUGE PANDA'],
    ]);
    expect(getSkin('default').unlock).toBeNull();
    expect(getSkin('hearse').unlock).toEqual({ kind: 'pb', courseId: 'bayside', mode: 'timeattack', maxMs: 55_000 });
    expect(getSkin('panda').unlock).toEqual({ kind: 'pb', courseId: 'midtown', mode: 'timeattack', maxMs: 43_000 });
    expect(COURSES[0].id).toBe('bayside'); // stage 1
    expect(COURSES[1].id).toBe('midtown'); // stage 2
  });

  it('unknown / malformed ids fall back to STREET RED', () => {
    for (const bad of ['', 'HEARSE', 'ae86', 'default ', null, undefined, 3, {}, ['panda']]) {
      expect(isSkinId(bad)).toBe(false);
      expect(sanitizeSkinId(bad)).toBe(DEFAULT_SKIN);
      expect(getSkin(bad).id).toBe('default');
    }
    for (const id of SKIN_IDS) expect(sanitizeSkinId(id)).toBe(id);
  });
});

describe('unlock rules (gameplay/SkinUnlock)', () => {
  const hearse = getSkin('hearse');
  const panda = getSkin('panda');

  it('REQUIEM: BAYSIDE TIME ATTACK PB ≤ 55.00 s (55.00 exactly unlocks, 55.01 does not)', () => {
    expect(meetsUnlock(hearse, bests({ 'bayside.timeattack': 55_000 }))).toBe(true);
    expect(meetsUnlock(hearse, bests({ 'bayside.timeattack': 54_321 }))).toBe(true);
    expect(meetsUnlock(hearse, bests({ 'bayside.timeattack': 55_010 }))).toBe(false);
    expect(meetsUnlock(hearse, bests({}))).toBe(false);
    expect(meetsUnlock(hearse, bests({ 'bayside.survival': 50_000 }))).toBe(false); // other mode
    expect(meetsUnlock(hearse, bests({ 'midtown.timeattack': 40_000 }))).toBe(false); // other course
  });

  it('TOUGE PANDA: MIDTOWN TIME ATTACK PB ≤ 43.00 s', () => {
    expect(meetsUnlock(panda, bests({ 'midtown.timeattack': 43_000 }))).toBe(true);
    expect(meetsUnlock(panda, bests({ 'midtown.timeattack': 43_010 }))).toBe(false);
    expect(meetsUnlock(panda, bests({ 'midtown.survival': 40_000 }))).toBe(false);
    expect(meetsUnlock(panda, bests({ 'bayside.timeattack': 40_000 }))).toBe(false);
  });

  it('evaluateSkinUnlocks returns only the newly met ones', () => {
    const b = bests({ 'bayside.timeattack': 54_000, 'midtown.timeattack': 42_500 });
    expect(evaluateSkinUnlocks(b, ['default'])).toEqual(['hearse', 'panda']);
    expect(evaluateSkinUnlocks(b, ['default', 'hearse'])).toEqual(['panda']);
    expect(evaluateSkinUnlocks(b, SKIN_IDS)).toEqual([]);
    expect(evaluateSkinUnlocks(bests({ 'bayside.timeattack': 56_000 }), ['default'])).toEqual([]);
  });
});

describe('save (SaveStore skins)', () => {
  it('a fresh save: STREET RED selected, only it unlocked', () => {
    expect(new SaveStore(new MemStorage()).getSkins()).toEqual({ selected: 'default', unlocked: ['default'] });
  });

  it('unlock + select persist in the existing save key; locked / unknown skins cannot be selected', () => {
    const st = new MemStorage();
    const s = new SaveStore(st);
    expect(s.setSelectedSkin('hearse')).toBe(false); // still locked
    expect(s.unlockSkins(['hearse', 'nope'])).toEqual(['hearse']);
    expect(s.unlockSkins(['hearse'])).toEqual([]); // only once
    expect(s.setSelectedSkin('hearse')).toBe(true);
    expect(s.setSelectedSkin('nope')).toBe(false);
    const again = new SaveStore(st);
    expect(again.getSkins()).toEqual({ selected: 'hearse', unlocked: ['default', 'hearse'] });
    const raw = JSON.parse(st.getItem(SAVE_KEY)!);
    expect(raw.version).toBe(2);
    expect(raw.skins).toEqual({ selected: 'hearse', unlocked: ['default', 'hearse'] });
  });

  it('a tampered save is sanitised: unknown ids dropped, default always in, a locked selection → default', () => {
    const st = new MemStorage();
    st.setItem(SAVE_KEY, JSON.stringify({ version: 2, records: {}, settings: {}, skins: { selected: 'panda', unlocked: ['hearse', 'x', 7] }, other: 1 }));
    const s = new SaveStore(st);
    expect(s.getSkins()).toEqual({ selected: 'default', unlocked: ['default', 'hearse'] });
    st.setItem(SAVE_KEY, JSON.stringify({ version: 2, records: {}, settings: {}, skins: 'broken' }));
    expect(new SaveStore(st).getSkins()).toEqual({ selected: 'default', unlocked: ['default'] });
  });

  it('unknown fields are kept when the skins are written', () => {
    const st = new MemStorage();
    st.setItem(SAVE_KEY, JSON.stringify({ version: 2, records: {}, settings: {}, extra: { a: 1 } }));
    const s = new SaveStore(st);
    s.unlockSkins(['panda']);
    expect(JSON.parse(st.getItem(SAVE_KEY)!).extra).toEqual({ a: 1 });
  });

  it('start-up check: a player who already holds qualifying PBs gets the skins (lookup = saved PBs)', () => {
    const st = new MemStorage();
    const s = new SaveStore(st);
    s.recordRun('bayside', version('bayside'), 'timeattack', { outcome: 'goal', timeMs: 54_990, splitsMs: [20_000, 40_000, 54_990] });
    s.recordRun('midtown', version('midtown'), 'timeattack', { outcome: 'goal', timeMs: 43_500, splitsMs: [20_000, 43_500] });
    const lookup: BestLookup = (id, mode) => s.getBest(id, version(id), mode).bestMs;
    expect(s.unlockSkins(evaluateSkinUnlocks(lookup, s.getSkins().unlocked))).toEqual(['hearse']);
    // a later goal under 43.00 on MIDTOWN
    s.recordRun('midtown', version('midtown'), 'timeattack', { outcome: 'goal', timeMs: 42_990, splitsMs: [19_000, 42_990] });
    expect(s.unlockSkins(evaluateSkinUnlocks(lookup, s.getSkins().unlocked))).toEqual(['panda']);
    expect(evaluateSkinUnlocks(lookup, s.getSkins().unlocked)).toEqual([]); // no second toast
  });

  it('a storage that throws keeps the skins in memory', () => {
    const bad: StorageLike = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('quota');
      },
    };
    const s = new SaveStore(bad);
    s.unlockSkins(['panda']);
    expect(s.setSelectedSkin('panda')).toBe(true);
    expect(s.getSkins().selected).toBe('panda');
  });
});

describe('garage texts', () => {
  it('condition and progress', () => {
    expect(unlockConditionText('BAYSIDE HIGHWAY', 'TIME ATTACK', 55_000)).toBe('BAYSIDE HIGHWAY / TIME ATTACK 0:55.00 以下');
    expect(unlockProgressText(null, 55_000)).toBe('PB —');
    expect(unlockProgressText(56_310, 55_000)).toBe('PB 0:56.31（あと 1.31 秒）');
    expect(unlockProgressText(55_000, 55_000)).toBe('PB 0:55.00（達成）');
  });
});

describe('looks only: every skin has the default footprint, wheels and exhausts', () => {
  const base: CarModelOptions = { length: TUNING.CAR_LENGTH, width: TUNING.CAR_WIDTH, wheelbase: TUNING.WHEELBASE, castShadow: false };
  const def = createCarModel({ ...base, style: 'sport' });
  const tips = (m: typeof def) => m.exhausts.map((e) => e.position.toArray());

  for (const skin of SKINS) {
    it(`${skin.name}`, () => {
      const m = createCarModel({ ...base, style: skin.style, paint: skin.colors.paint, paint2: skin.colors.paint2, chrome: skin.colors.chrome });
      const bb = new THREE.Box3().setFromObject(m.body);
      // footprint L × W (+ small trim / mirror / pipe overhangs, as the default car)
      expect(bb.max.z).toBeLessThanOrEqual(TUNING.CAR_LENGTH / 2 + 0.05);
      expect(bb.min.z).toBeGreaterThanOrEqual(-TUNING.CAR_LENGTH / 2 - 0.35); // exhaust tips
      expect(bb.max.x).toBeLessThanOrEqual(TUNING.CAR_WIDTH / 2 + 0.15); // mirrors
      expect(bb.max.y).toBeLessThan(1.6);
      expect(m.wheels.map((w) => w.pivot.position.toArray())).toEqual(carWheelPositions(base));
      expect(m.wheels.map((w) => w.radius)).toEqual(def.wheels.map((w) => w.radius));
      expect(tips(m)).toEqual(tips(def));
      expect(m.exhausts).toHaveLength(2);
    });
  }
});

describe('room sync of skinId (v1.5, database.rules.json)', () => {
  const SETTINGS: RoomSettings = { course: 'bayside', courseVersion: 2, mode: 'timeattack', bosozoku: 'auto', visibility: 'private' };
  const env = (p: Partial<RoomEnv> = {}): RoomEnv => ({ appVersion: 'test', courseVersion: (id) => (id === 'bayside' ? 2 : null), ...p });
  const flush = () => new Promise((r) => setTimeout(r, 0));

  async function clients(n: number): Promise<MemoryBackend[]> {
    const db = new MemoryDb();
    const out: MemoryBackend[] = [];
    for (let i = 0; i < n; i++) {
      const b = new MemoryBackend({ uid: `u${i}`, db, rules: ONLINE_RULES });
      await b.init();
      out.push(b);
    }
    return out;
  }

  it("each player's skinId reaches the others; an old client (none) reads as the default", async () => {
    const [b0, b1, b2] = await clients(3);
    const c = await Room.create(b0, 'u0', 'HOST', SETTINGS, env({ codeRand: () => 1234, skinId: 'hearse' }));
    if (!c.ok) throw new Error(c.reason);
    const j1 = await Room.join(b1, 'u1', 'P1', c.room.code, env({ skinId: 'panda' }));
    const j2 = await Room.join(b2, 'u2', 'P2', c.room.code, env()); // old client: no skinId
    if (!j1.ok || !j2.ok) throw new Error('join');
    await flush();
    await flush();
    const seen = j2.room.players;
    expect(seen.u0.skinId).toBe('hearse');
    expect(seen.u1.skinId).toBe('panda');
    expect(seen.u2.skinId).toBeUndefined();
    expect(sanitizeSkinId(seen.u2.skinId)).toBe('default');
  });

  it('the rules accept known ids only (an invalid id is refused)', async () => {
    const [b0, b1] = await clients(2);
    const c = await Room.create(b0, 'u0', 'HOST', SETTINGS, env({ codeRand: () => 1234 }));
    if (!c.ok) throw new Error(c.reason);
    const base = `/v1/rooms/${c.room.code}/players/u0`;
    expect((await b0.update(base, { skinId: 'panda' })).ok).toBe(true);
    expect((await b0.update(base, { skinId: 'ae86' })).ok).toBe(false);
    expect((await b0.update(base, { skinId: 7 })).ok).toBe(false);
    expect((await b1.update(base, { skinId: 'panda' })).ok).toBe(false); // not your node
  });
});
