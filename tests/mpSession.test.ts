// SPEC 16.8 / 16.9 / 16.10 (TASKS 6-27 / 6-28): what a room race session hands the HUD (order, own row,
// progress) and the toasts of the others' ends, the summary for MP_RESULT (final results ranked, dnf /
// disconnected filled in, distances from the start) and the provisional end after losing the connection.
import { describe, expect, it } from 'vitest';
import type { RaceSim } from '../src/gameplay/RaceSim';
import { MemoryBackend, MemoryDb } from '../src/online/backend/MemoryBackend';
import { MpSession, type MpHudRow, type MpToast } from '../src/online/mp/MpSession';
import { Room, type RoomEnv } from '../src/online/mp/Room';
import { gapText, ordinal } from '../src/ui/MpHud';

const flush = async (n = 3) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};

const env: RoomEnv = { appVersion: 'test', courseVersion: () => 2 };

async function race(n: number): Promise<{ rooms: Room[]; bs: MemoryBackend[] }> {
  const db = new MemoryDb();
  const bs: MemoryBackend[] = [];
  for (let i = 0; i < n; i++) {
    const b = new MemoryBackend({ uid: `u${i}`, db });
    await b.init();
    bs.push(b);
  }
  const c = await Room.create(bs[0], 'u0', 'ME', { course: 'bayside', courseVersion: 2, mode: 'survival', bosozoku: 'auto', visibility: 'private' }, env);
  if (!c.ok) throw new Error(c.reason);
  const rooms = [c.room];
  for (let i = 1; i < n; i++) {
    const j = await Room.join(bs[i], `u${i}`, `P${i}`, c.room.code, env, { ready: true });
    if (!j.ok) throw new Error(j.reason);
    rooms.push(j.room);
  }
  await flush();
  await rooms[0].start();
  await flush();
  return { rooms, bs };
}

function fakeSim(sU: number, finishTime = 0): RaceSim {
  return { tracker: { sU }, timing: { finishTime }, goal: 2100 } as unknown as RaceSim;
}

function session(room: Room, sim: RaceSim, hud: { rows: MpHudRow[]; toasts: MpToast[] }): MpSession {
  return new MpSession({
    room,
    sim: () => sim,
    brake: () => false,
    retired: () => false,
    retire: () => {},
    timeLimit: 90,
    startS: 100,
    views: null,
    hud: { update: (r) => (hud.rows = r.map((x) => ({ ...x }))), toast: (t) => hud.toasts.push(t), dispose: () => {} },
    onOver: () => {},
    onLeave: () => {},
  });
}

describe('MpSession: HUD and toasts (SPEC 16.8)', () => {
  it('rows in race order with the own one marked; a toast once per remote end', async () => {
    const { rooms } = await race(3);
    const hud = { rows: [] as MpHudRow[], toasts: [] as MpToast[] };
    const s = session(rooms[0], fakeSim(1100), hud);
    s.frame(0.016);
    expect(hud.rows.map((r) => r.uid)).toEqual(['u0', 'u1', 'u2']); // remotes have no frames yet (sU 0)
    expect(hud.rows[0]).toMatchObject({ me: true, rank: 1, status: 'running' });
    expect(hud.rows[0].frac).toBeCloseTo(0.5, 5); // (1100 − 100) / (2100 − 100)
    await rooms[1].submitResult(1, { outcome: 'goal', timeMs: 48_200, sU: 2100 });
    await rooms[2].submitResult(1, { outcome: 'crash', timeMs: null, sU: 600 });
    await flush();
    s.frame(0.016);
    s.frame(0.016);
    expect(hud.rows.map((r) => [r.uid, r.rank, r.status])).toEqual([
      ['u1', 1, 'goal'],
      ['u0', 2, 'running'],
      ['u2', 3, 'crash'],
    ]);
    expect(hud.toasts.map((t) => [t.name, t.outcome, t.timeMs])).toEqual([
      ['P1', 'goal', 48_200],
      ['P2', 'crash', null],
    ]);
    s.dispose();
  });

  it('gap texts: metres to the own car, the goal time or its difference', () => {
    const row = (p: Partial<MpHudRow>): MpHudRow => ({ uid: 'x', slot: 1, name: 'x', me: false, rank: 1, status: 'running', timeMs: null, sU: 0, frac: 0, ...p });
    const me = row({ me: true, sU: 500 });
    expect(gapText(row({ sU: 542 }), me)).toBe('+42m');
    expect(gapText(row({ sU: 480 }), me)).toBe('−20m');
    expect(gapText(row({ status: 'goal', timeMs: 48_200 }), me)).toBe('0:48.20');
    expect(gapText(row({ status: 'goal', timeMs: 48_200 }), { ...me, status: 'goal', timeMs: 49_970 })).toBe('−1.77');
    expect(gapText(me, me)).toBe('');
    expect([1, 2, 3, 4, 11, 21].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '21st']);
  });
});

describe('MpSession: summary for MP_RESULT (SPEC 16.9 / 16.10)', () => {
  it('final results ranked: goals by time, then the others by distance, the dropped last', async () => {
    const { rooms, bs } = await race(4);
    const hud = { rows: [] as MpHudRow[], toasts: [] as MpToast[] };
    const s = session(rooms[0], fakeSim(2100, 49.97), hud);
    s.localEnd('goal');
    await rooms[1].submitResult(1, { outcome: 'goal', timeMs: 48_200, sU: 2100 });
    await rooms[2].submitResult(1, { outcome: 'crash', timeMs: null, sU: 1632 });
    bs[3].setConnected(false); // u3 drops mid-race: connected = false
    await flush(6);
    const sum = s.summary();
    expect(sum.provisional).toBe(false);
    expect(sum.rows.map((r) => [r.rank, r.name, r.outcome, r.timeMs, Math.round(r.dist)])).toEqual([
      [1, 'P1', 'goal', 48_200, 2000],
      [2, 'ME', 'goal', 49_970, 2000],
      [3, 'P2', 'crash', null, 1532],
      [4, 'P3', 'disconnected', null, 0],
    ]);
    expect(sum.rows[1].me).toBe(true);
    // provisional (own connection lost): only the local result
    const p = s.summary(true);
    expect(p.provisional).toBe(true);
    expect(p.rows.map((r) => r.name)).toEqual(['ME']);
    s.dispose();
  });
});
