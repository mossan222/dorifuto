// SPEC 16.3 / 16.14: room codes — 4 digits zero-padded, retries on a collision, closed / expired rooms
// can be reused.
import { describe, expect, it } from 'vitest';
import { MP } from '../src/config/mp';
import { ok, fail } from '../src/online/backend/Backend';
import { MemoryBackend } from '../src/online/backend/MemoryBackend';
import { claimRoomCode, isRoomCode, randomRoomCode, roomClaimable } from '../src/online/mp/RoomCode';

const seq = (...v: number[]) => {
  let i = 0;
  return () => v[i++ % v.length];
};

describe('room code', () => {
  it('is 4 digits, zero-padded', () => {
    expect(randomRoomCode(() => 7)).toBe('0007');
    expect(randomRoomCode(() => 12345)).toBe('2345');
    expect(randomRoomCode(() => 0xffffffff)).toBe('7295');
    for (let i = 0; i < 50; i++) expect(isRoomCode(randomRoomCode())).toBe(true);
    expect(isRoomCode('123')).toBe(false);
    expect(isRoomCode('12a4')).toBe(false);
  });

  it('claimable: none / closed / expired, not a live room', () => {
    const now = 1_000_000;
    expect(roomClaimable(null, now)).toBe(true);
    expect(roomClaimable({ state: 'closed', expiresAt: now + 1000 }, now)).toBe(true);
    expect(roomClaimable({ state: 'lobby', expiresAt: now - 1 }, now)).toBe(true);
    expect(roomClaimable({ state: 'lobby', expiresAt: now + 1 }, now)).toBe(false);
    expect(roomClaimable({ state: 'racing', expiresAt: now + MP.ROOM_TTL }, now)).toBe(false);
  });

  it('retries with another code on a collision, up to ROOM_CODE_RETRIES', async () => {
    const tried: string[] = [];
    const r = await claimRoomCode(async (c) => {
      tried.push(c);
      return ok(tried.length === 3);
    }, seq(1, 2, 3, 4));
    expect(r).toEqual({ ok: true, code: '0003' });
    expect(tried).toEqual(['0001', '0002', '0003']);

    let n = 0;
    const r2 = await claimRoomCode(async () => {
      n++;
      return ok(false);
    }, seq(5));
    expect(r2).toEqual({ ok: false, reason: 'exhausted' });
    expect(n).toBe(MP.ROOM_CODE_RETRIES);

    const r3 = await claimRoomCode(async () => fail('offline'), seq(5));
    expect(r3).toEqual({ ok: false, reason: 'offline' });
  });

  it('a transaction claims only free codes (live room kept, expired one overwritten)', async () => {
    const b = new MemoryBackend({ uid: 'u1' });
    await b.init();
    const now = b.serverNow();
    b.db.root = {
      v1: {
        rooms: {
          '0001': { meta: { state: 'lobby', expiresAt: now + 60_000, hostUid: 'x' } },
          '0002': { meta: { state: 'lobby', expiresAt: now - 1, hostUid: 'old' } },
        },
      },
    };
    const claim = async (code: string) => {
      const r = await b.transaction<{ state: string; expiresAt: number; hostUid: string }>(`/v1/rooms/${code}/meta`, (cur) =>
        roomClaimable(cur, now) ? { state: 'lobby', expiresAt: now + MP.ROOM_TTL, hostUid: 'u1' } : undefined,
      );
      return r.ok ? ok(r.value.committed) : r;
    };
    const r = await claimRoomCode(claim, seq(1, 2));
    expect(r).toEqual({ ok: true, code: '0002' });
    const rooms = (b.db.root.v1 as Record<string, Record<string, { meta: { hostUid: string } }>>).rooms;
    expect(rooms['0001'].meta.hostUid).toBe('x');
    expect(rooms['0002'].meta.hostUid).toBe('u1');
  });
});
