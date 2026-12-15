// database.rules.json for /v1/rooms and /v1/lobbies (SPEC 16.11, v1.3) as a MemoryRule: the tests and
// ?online=mock check every room / index write of the clients against the same conditions as the server.
// RTDB semantics kept here: `.write` granted on any level of the path counts (the room node's "free code"
// grant covers the whole create), `root` / `data` = before the write, `newData` = after the whole
// (multi-path) write, `.validate` only on what exists afterwards.
import { isSkinId } from '../../config/skins';
import { splitPath } from './Backend';
import { LB_RULES, type MemoryRule, type RuleCtx } from './MemoryBackend';

type Tree = Record<string, unknown>;

const isObj = (v: unknown): v is Tree => typeof v === 'object' && v !== null && !Array.isArray(v);

function at(root: unknown, parts: readonly string[]): unknown {
  let cur = root;
  for (const p of parts) {
    if (!isObj(cur)) return null;
    cur = cur[p];
    if (cur === undefined) return null;
  }
  return cur ?? null;
}

const obj = (v: unknown): Tree => (isObj(v) ? v : {});
const has = (v: unknown, keys: readonly string[]): boolean => isObj(v) && keys.every((k) => v[k] !== undefined && v[k] !== null);

const META_KEYS = ['hostUid', 'state', 'protocol', 'course', 'courseVersion', 'mode', 'trafficSeed', 'round', 'createdAt', 'expiresAt'];
const LOBBY_KEYS = ['course', 'mode', 'count', 'protocol', 'boardKey', 'createdAt', 'updatedAt'];
export const LOBBY_STALE_RULE_MS = 60_000;

/** rooms/$code .write: the code is free (no room, closed, expired) and the new room is ours. */
function freeCode(oldRoom: unknown, newRoom: unknown, uid: string, now: number): boolean {
  const m = at(oldRoom, ['meta']);
  const free = !isObj(m) || m.state === 'closed' || (m.expiresAt as number) < now;
  return free && at(newRoom, ['meta', 'hostUid']) === uid;
}

function metaWrite(oldRoom: unknown, newMeta: unknown, uid: string, now: number): boolean {
  const m = at(oldRoom, ['meta']);
  if (!isObj(m) || m.state === 'closed' || (m.expiresAt as number) < now || m.hostUid === uid) return true;
  const players = obj(at(oldRoom, ['players']));
  const host = players[String(m.hostUid)];
  return players[uid] !== undefined && !(isObj(host) && host.connected === true) && at(newMeta, ['hostUid']) === uid;
}

function metaValid(nm: unknown, om: unknown, now: number): boolean {
  if (nm === null) return true;
  if (!has(nm, META_KEYS)) return false;
  const n = obj(nm);
  const o = obj(om);
  if (!/^(lobby|countdown|racing|results|closed)$/.test(String(n.state))) return false;
  if (n.mode !== 'timeattack' && n.mode !== 'survival') return false;
  if (n.bosozoku !== undefined && n.bosozoku !== 'auto' && n.bosozoku !== 'off') return false;
  if (n.visibility !== undefined && n.visibility !== 'public' && n.visibility !== 'private') return false;
  if (n.startAt !== undefined && !(n.startAt === o.startAt || ((n.startAt as number) > now + 1000 && (n.startAt as number) < now + 15000))) return false;
  if (!(n.createdAt === o.createdAt || n.createdAt === now)) return false;
  return (n.expiresAt as number) <= now + 7_200_000;
}

function playerValid(np: unknown, newRoom: unknown, uid: string): boolean {
  if (np === null) return true;
  if (!has(np, ['name', 'slot'])) return false;
  const p = obj(np);
  if (typeof p.name !== 'string' || p.name.length < 1 || p.name.length > 24) return false;
  if (p.skinId !== undefined && p.skinId !== null && !isSkinId(p.skinId)) return false; // v1.5: known skin ids only
  return at(newRoom, ['slots', String(p.slot)]) === uid;
}

function roomRule(c: RuleCtx, p: string[]): boolean {
  if (p.length < 3) return false;
  const code = p[2];
  if (!/^[0-9]{4}$/.test(code)) return false;
  const base = ['v1', 'rooms', code];
  const oldRoom = at(c.root, base);
  const newRoom = at(c.newRoot, base);
  const grant = freeCode(oldRoom, newRoom, c.uid, c.now);
  const newMeta = at(newRoom, ['meta']);
  const oldMeta = at(oldRoom, ['meta']);
  if (p.length === 3) {
    if (!grant) return false;
    if (!metaValid(newMeta, oldMeta, c.now)) return false;
    return Object.entries(obj(at(newRoom, ['players']))).every(([u, v]) => playerValid(v, newRoom, u));
  }
  const child = p[3];
  if (child === 'meta') return (grant || metaWrite(oldRoom, newMeta, c.uid, c.now)) && metaValid(newMeta, oldMeta, c.now);
  if (child === 'slots') {
    if (p.length < 5) return grant;
    const i = p[4];
    const old = at(oldRoom, ['slots', i]);
    const nv = at(newRoom, ['slots', i]);
    const w =
      /^[0-3]$/.test(i) &&
      ((old === null && nv === c.uid && at(c.root, [...base, 'meta', 'state']) === 'lobby') || (old === c.uid && nv === null));
    return grant || w;
  }
  if (child === 'players') {
    if (p.length < 5) return grant && Object.entries(obj(at(newRoom, ['players']))).every(([u, v]) => playerValid(v, newRoom, u));
    const u = p[4];
    return (grant || c.uid === u) && playerValid(at(newRoom, ['players', u]), newRoom, u);
  }
  if (child === 'state') {
    if (p.length < 5) return grant;
    const u = p[4];
    return grant || (c.uid === u && at(oldRoom, ['players', u]) !== null);
  }
  if (child === 'results') {
    if (p.length < 6) return grant;
    const u = p[5];
    return grant || (c.uid === u && at(oldRoom, ['results', p[4], u]) === null && at(oldRoom, ['players', u]) !== null);
  }
  return grant;
}

function lobbyRule(c: RuleCtx, p: string[]): boolean {
  if (p.length < 3) return false;
  const code = p[2];
  const old = at(c.root, ['v1', 'lobbies', code]);
  const nv = at(c.newRoot, ['v1', 'lobbies', code]);
  const participant = at(c.newRoot, ['v1', 'rooms', code, 'players', c.uid]) !== null;
  const oldMeta = obj(at(c.root, ['v1', 'rooms', code, 'meta']));
  const sweep =
    isObj(old) && nv === null && ((old.updatedAt as number) < c.now - LOBBY_STALE_RULE_MS || oldMeta.state !== 'lobby' || oldMeta.visibility !== 'public');
  if (!(participant || sweep)) return false;
  if (nv === null) return true;
  if (!has(nv, LOBBY_KEYS)) return false;
  const n = obj(nv);
  const newMeta = obj(at(c.newRoot, ['v1', 'rooms', code, 'meta']));
  if (newMeta.visibility !== 'public' || newMeta.state !== 'lobby') return false;
  if (typeof n.count !== 'number' || n.count < 1 || n.count > 3) return false;
  if (n.updatedAt !== c.now) return false;
  return n.createdAt === obj(old).createdAt || n.createdAt === c.now;
}

/** /v1/rooms and /v1/lobbies (other paths: allowed — combine with LB_RULES, see ONLINE_RULES). */
export const ROOM_RULES: MemoryRule = (c) => {
  const p = splitPath(c.path);
  if (p[0] !== 'v1') return false;
  if (p[1] === 'rooms') return roomRule(c, p);
  if (p[1] === 'lobbies') return lobbyRule(c, p);
  return true;
};

/** Everything database.rules.json says: the ranking (LB_RULES) and the rooms / index (ROOM_RULES). */
export const ONLINE_RULES: MemoryRule = (c) => {
  const p = splitPath(c.path);
  return p[1] === 'rooms' || p[1] === 'lobbies' ? ROOM_RULES(c) : LB_RULES(c);
};
