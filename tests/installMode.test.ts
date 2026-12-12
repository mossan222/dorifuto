import { describe, expect, it } from 'vitest';
import { installLabel, installMode, isIOS, shouldAutoGuide, type InstallEnv } from '../src/pwa/install';

const UA = {
  androidChrome:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  iphoneSafari:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  ipadMac:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  iphoneChrome:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
  iphoneFirefox:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/132.0 Mobile/15E148 Safari/605.1.15',
  iphoneInApp:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Line/14.19.0',
  desktopFirefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
};

const env = (o: Partial<InstallEnv>): InstallEnv => ({ ua: UA.desktopFirefox, maxTouchPoints: 0, displayStandalone: false, bipReceived: false, ...o });

describe('installMode (SPEC 14.7)', () => {
  it('Android Chrome with beforeinstallprompt → prompt', () => {
    expect(installMode(env({ ua: UA.androidChrome, maxTouchPoints: 5, bipReceived: true }))).toBe('prompt');
    expect(installMode(env({ ua: UA.androidChrome, maxTouchPoints: 5 }))).toBe('unsupported'); // no BIP yet
  });

  it('iPhone Safari → ios-guide', () => {
    expect(installMode(env({ ua: UA.iphoneSafari, maxTouchPoints: 5 }))).toBe('ios-guide');
  });

  it('iPadOS with a Mac UA → ios-guide; a real Mac → unsupported', () => {
    expect(isIOS(UA.ipadMac, 5)).toBe(true);
    expect(installMode(env({ ua: UA.ipadMac, maxTouchPoints: 5 }))).toBe('ios-guide');
    expect(installMode(env({ ua: UA.ipadMac, maxTouchPoints: 0 }))).toBe('unsupported');
  });

  it('other iOS browsers and in-app views → ios-safari-only', () => {
    for (const ua of [UA.iphoneChrome, UA.iphoneFirefox, UA.iphoneInApp]) {
      expect(installMode(env({ ua, maxTouchPoints: 5 }))).toBe('ios-safari-only');
    }
  });

  it('standalone / navigator.standalone / ?source=pwa → installed (wins over everything)', () => {
    expect(installMode(env({ ua: UA.androidChrome, displayStandalone: true, bipReceived: true }))).toBe('installed');
    expect(installMode(env({ ua: UA.iphoneSafari, maxTouchPoints: 5, navigatorStandalone: true }))).toBe('installed');
    expect(installMode(env({ ua: UA.iphoneSafari, maxTouchPoints: 5, fromPwa: true }))).toBe('installed');
  });

  it('desktop without BIP → unsupported', () => {
    expect(installMode(env({}))).toBe('unsupported');
  });

  it('button label only where something can be done', () => {
    expect(installLabel('prompt')).toContain('インストール');
    expect(installLabel('ios-guide')).not.toBeNull();
    expect(installLabel('ios-safari-only')).not.toBeNull();
    expect(installLabel('installed')).toBeNull();
    expect(installLabel('unsupported')).toBeNull();
  });

  it('guide auto-opens once, from the 2nd title view, on ios-guide only', () => {
    expect(shouldAutoGuide('ios-guide', 1, false)).toBe(false);
    expect(shouldAutoGuide('ios-guide', 2, false)).toBe(true);
    expect(shouldAutoGuide('ios-guide', 3, true)).toBe(false);
    expect(shouldAutoGuide('ios-safari-only', 3, false)).toBe(false);
    expect(shouldAutoGuide('prompt', 3, false)).toBe(false);
  });
});
