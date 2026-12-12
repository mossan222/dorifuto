import { describe, expect, it } from 'vitest';
import { APP_VERSION, BUILD_ID, BUILD_TIME, VERSION_LABEL, formatVersion } from '../src/pwa/version';

describe('version (SPEC 14.8)', () => {
  it('falls back to dev without the build defines (dev / Vitest)', () => {
    expect(APP_VERSION).toBe('dev');
    expect(BUILD_ID).toBe('dev');
    expect(BUILD_TIME).toBe('dev');
    expect(VERSION_LABEL).toBe('dev');
  });

  it('formats the label', () => {
    expect(formatVersion('0.2.0', 'a1b2c3d')).toBe('v0.2.0 (a1b2c3d)');
    expect(formatVersion('0.2.0', '202612121530')).toBe('v0.2.0 (202612121530)');
    expect(formatVersion('0.2.0', undefined)).toBe('v0.2.0');
    expect(formatVersion(undefined, 'a1b2c3d')).toBe('dev');
    expect(formatVersion('dev', 'dev')).toBe('dev');
  });
});
