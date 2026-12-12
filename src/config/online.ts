// Online layer (SPEC 15): connection, ranking, player name. ms unless noted.

export const ONLINE = {
  /** Connect this long after the TITLE shows (at an idle moment, SPEC 15.1 / 15.6). */
  ONLINE_PRELOAD_DELAY: 3000,
  /** `.info/connected` must turn true (and the sign-in finish) within this, else `offline` (SPEC 15.3). */
  ONLINE_CONNECT_TIMEOUT: 8000,
  /** Sign-in failure retries: 5 s → 30 s → 120 s (then every 120 s, SPEC 15.3). */
  ONLINE_RETRY_BACKOFF: [5000, 30_000, 120_000] as readonly number[],
  /** Per-operation timeout (SPEC 15.3). */
  ONLINE_OP_TIMEOUT: 8000,
  /** localStorage key of the online data (SPEC 15.4; separate from SaveStore). */
  STORAGE_KEY: 'hda.v1.online',
};

export const RANK = {
  /** goOffline() after this long without a ranking read / write (SPEC 15.3, concurrent connections). */
  RANK_IDLE_DISCONNECT: 30_000,
  /** Top list size (SPEC 15.7). */
  RANK_TOP_N: 50,
  /** Per-board memory cache of the top list (SPEC 15.7). */
  RANK_CACHE_TTL: 60_000,
  /** Own-rank count cap: at the cap the rank shows as `1000+` (SPEC 15.7). */
  RANK_COUNT_CAP: 1000,
  /** m/s: fastest plausible average over a course or a sector (SPEC 15.6, minMs). */
  RANK_MAX_AVG_SPEED: 65,
  /** The loading spinner shows only after this (SPEC 15.7). */
  RANK_SPINNER_DELAY: 300,
};

export const NAME = {
  /** Code points (SPEC 15.4). */
  NAME_MIN: 1,
  NAME_MAX: 12,
  /** Min interval between name changes (SPEC 15.4). */
  NAME_CHANGE_COOLDOWN: 60_000,
  /** Default name: prefix + 4 random digits. */
  NAME_DEFAULT_PREFIX: 'DRIVER-',
  /** Small NG word list (substring, case-insensitive, after NFKC, SPEC 15.4). */
  NAME_NG: ['fuck', 'shit', 'nigger', 'cunt', 'admin', 'official', '運営', '管理者', 'ちんこ', 'まんこ', '死ね'] as readonly string[],
};
