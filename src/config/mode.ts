// Game modes (SPEC 12): TIME ATTACK (no HP) / SURVIVAL (HP, SPEC 11.1).

export const MODE = {
  /** Mode of a new save (no stored choice) and of migrated v1 records. */
  DEFAULT: 'survival' as const,
  LABEL: { timeattack: 'TIME ATTACK', survival: 'SURVIVAL' } as const,
  /** Course select tab text. */
  TAB_LABEL: { timeattack: 'TIME ATTACK', survival: 'SURVIVAL (HP)' } as const,
};
