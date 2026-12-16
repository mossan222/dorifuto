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

/** v1.4 online #1 ghost (SPEC 15.11): `/v1/ghosts/<board>/<mode>`, compact delta format. */
export const TOP_GHOST = {
  /** Samples per second of the stored ghost (resampled from the 30 Hz PB ghost). */
  RATE: 15,
  /** Quantum of x / y / z / sU deltas (m) and of θ deltas (rad). */
  POS_Q: 0.01,
  ANGLE_Q: 0.0001,
  /** Max base64 length of `data` (database.rules.json): ≈ 2900 samples ≈ 190 s at RATE. */
  MAX_CHARS: 32000,
  /** Per board × mode memory cache (a miss / failure is re-read after FAIL_TTL). */
  CACHE_TTL: 120_000,
  FAIL_TTL: 15_000,
  /** The uploaded ghost must end within this of the ranked time (s). */
  TIME_TOLERANCE: 0.15,
  /** Name tag over the ghost. */
  TAG_PREFIX: '👑 1ST',
  /** Tag size relative to a room race tag (keeps the road ahead visible). */
  TAG_SCALE: 0.58,
  /** Tag opacity (the plate background is also lighter: `.mp-tag.is-top`). */
  TAG_OPACITY: 0.42,
  /** Own car ↔ ghost distance (m): full TAG_OPACITY from FADE_FAR, linear fade to 0 at FADE_NEAR. */
  TAG_FADE_FAR: 25,
  TAG_FADE_NEAR: 6,
};

/**
 * v1.9 ranking replays (docs/SPEC_RANKING_REPLAYS.md): every ranked player's PB run (HDAZ positions) at
 * `/v1/runs/<board>/<mode>/<uid>`, read one at a time when ▶ is pressed.
 */
export const RUNS = {
  /** Upload only while the own rank is within this (= RANK_TOP_N, the rows the list shows). */
  KEEP_TOP_N: 50,
  /** The own run is removed (by its owner) once the own rank is beyond KEEP_TOP_N + this (0: right outside). */
  DROP_MARGIN: 0,
  /** Max base64 length of `data` (database.rules.json). */
  MAX_CHARS: 32000,
  /** Reserved input tape (database.rules.json, not sent yet). */
  TAPE_MAX_CHARS: 16000,
  /** `fmt` of a stored run. */
  FORMAT: 'HDAZ1',
  /** Decoded runs kept in memory (LRU, ≈ 60 KB each). */
  CACHE_MAX: 8,
  /** A failed / missing read is asked again only after this. */
  FAIL_TTL: 15_000,
  /** Min interval of a same-time resend (database.rules.json). */
  RESEND_MIN: 60_000,
  /** ▶ shows ! this long after a failed read. */
  ERROR_FLASH: 2000,
  /** Skin chip of a ranking row (px). */
  CHIP_PX: 12,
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
