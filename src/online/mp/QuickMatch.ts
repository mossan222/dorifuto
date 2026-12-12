// Quick match (SPEC 16.15): find a public room through the index and join it READY, else make one.
//   1. read the fresh index entries (updatedAt ≥ now − LOBBY_STALE, the newest QM_FETCH)
//   2. keep the compatible ones with a seat, most players first (pickLobbies)
//   3. join them in turn (QM_MAX_TRIES); a room that turns out gone / racing / private / full is skipped
//      and its entry swept when the rules allow it (stale, or no longer a public lobby)
//   4. nothing → wait 0…QM_CREATE_JITTER and search once more (two players pressing together)
//   5. still nothing → create a public room (the caller waits in its lobby and rescans, findBusierRoom)
// No Three.js / DOM. Every network call resolves (no rejections).
import { MP } from '../../config/mp';
import { ONLINE } from '../../config/online';
import { fail, ok, withTimeout, type Backend, type FailReason, type Result } from '../backend/Backend';
import { LOBBIES_PATH, pickLobbies, type LobbyCandidate } from './LobbyIndex';
import { Room, type RoomEnv, type RoomSettings } from './Room';

export type QuickMatchFail = FailReason | 'exhausted' | 'cancelled';
export type QuickMatchResult = { ok: true; room: Room; created: boolean } | { ok: false; reason: QuickMatchFail };

export interface QuickMatchDeps {
  b: Backend;
  uid: string;
  name: string;
  env: RoomEnv;
  /** Course / mode / bosozoku of the public room made when none is found (visibility is public). */
  settings(): Omit<RoomSettings, 'visibility'>;
  /** The player cancelled the search. */
  cancelled?(): boolean;
  sleep?(ms: number): Promise<void>;
  rand?(): number;
  log?(msg: string): void;
}

const NETWORK: ReadonlySet<string> = new Set(['offline', 'timeout', 'error', 'disabled']);

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Steps 1–2: the rooms worth trying, in order. */
export async function searchLobbies(
  b: Backend,
  env: RoomEnv,
  opts: { exclude?: string; minCount?: number; log?: (msg: string) => void } = {},
): Promise<Result<LobbyCandidate[]>> {
  const now = b.serverNow();
  const r = await withTimeout(
    b.queryOrdered<unknown>(LOBBIES_PATH, 'updatedAt', { startAt: now - MP.LOBBY_STALE, limitLast: MP.QM_FETCH }),
    env.opTimeout ?? ONLINE.ONLINE_OP_TIMEOUT,
  );
  if (!r.ok) return r;
  const { list, skipped } = pickLobbies(r.value, { now, protocol: env.protocol, courseVersion: env.courseVersion, exclude: opts.exclude, minCount: opts.minCount });
  const log = opts.log ?? env.log;
  if (log) {
    for (const c of list) log(`[qm] candidate ${c.code} (${c.entry.count}/${MP.MP_MAX_PLAYERS} ${c.entry.course} ${c.entry.mode})`);
    for (const s of skipped) log(`[qm] skip ${s.code}: ${s.reason}`);
  }
  return ok(list);
}

/** Step 3: join the candidates in turn. null = none worked; a failure = the network (stop searching). */
async function joinFirst(d: Omit<QuickMatchDeps, 'settings'>, list: readonly LobbyCandidate[]): Promise<Result<Room | null> | { ok: false; reason: 'cancelled' }> {
  const log = d.log ?? d.env.log;
  for (const c of list.slice(0, MP.QM_MAX_TRIES)) {
    if (d.cancelled?.()) return { ok: false, reason: 'cancelled' };
    const r = await Room.join(d.b, d.uid, d.name, c.code, d.env, { ready: true, requirePublic: true });
    if (r.ok) {
      if (d.cancelled?.()) {
        await r.room.leave();
        return { ok: false, reason: 'cancelled' };
      }
      return ok(r.room);
    }
    log?.(`[qm] ${c.code}: ${r.reason}`);
    if (NETWORK.has(r.reason)) return fail(r.reason as FailReason);
    // gone / racing / private / version: sweep the entry (the rules only allow it when it is stale or the
    // room is no longer a public lobby — a refusal is fine)
    if (r.reason !== 'full' && r.reason !== 'denied') void d.b.remove(`${LOBBIES_PATH}/${c.code}`);
  }
  return ok(null);
}

/** Quick match (SPEC 16.15 steps 1–5). */
export async function quickMatch(d: QuickMatchDeps): Promise<QuickMatchResult> {
  const sleep = d.sleep ?? defaultSleep;
  const rand = d.rand ?? Math.random;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) await sleep(rand() * MP.QM_CREATE_JITTER);
    if (d.cancelled?.()) return { ok: false, reason: 'cancelled' };
    const s = await searchLobbies(d.b, d.env, { log: d.log });
    if (!s.ok) return { ok: false, reason: s.reason };
    const j = await joinFirst(d, s.value);
    if (!j.ok) return { ok: false, reason: j.reason };
    if (j.value) return { ok: true, room: j.value, created: false };
  }
  if (d.cancelled?.()) return { ok: false, reason: 'cancelled' };
  const c = await Room.create(d.b, d.uid, d.name, { ...d.settings(), visibility: 'public' }, d.env);
  if (!c.ok) return { ok: false, reason: c.reason };
  if (d.cancelled?.()) {
    await c.room.leave();
    return { ok: false, reason: 'cancelled' };
  }
  return { ok: true, room: c.room, created: true };
}

/**
 * The lone host's rescan (SPEC 16.15 step 5): a public room with 2+ players other than `own` to move to,
 * joined READY. null when there is none (or the joins failed); the caller then leaves its own room.
 */
export async function joinBusierRoom(d: Omit<QuickMatchDeps, 'settings'>, own: string): Promise<Room | null> {
  const s = await searchLobbies(d.b, d.env, { exclude: own, minCount: 2, log: d.log });
  if (!s.ok || s.value.length === 0) return null;
  const j = await joinFirst(d, s.value);
  return j.ok ? j.value : null;
}
