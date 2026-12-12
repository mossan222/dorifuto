import { describe, expect, it } from 'vitest';
import { buildPrecacheList, cacheName, isPrecached, renderServiceWorker } from '../tools/precache';

describe('buildPrecacheList (SPEC 14.5)', () => {
  const files = [
    { path: 'index.html', data: '<html>a</html>' },
    { path: 'assets\\index-abc.js', data: 'console.log(1)' },
    { path: 'assets/index-abc.js.map', data: '{}' },
    { path: 'sw.js', data: 'old sw' },
    { path: 'models/city/b1.glb', data: new Uint8Array([1, 2, 3]) },
    { path: 'manifest.webmanifest', data: '{}' },
  ];

  it('excludes sw.js and source maps', () => {
    const list = buildPrecacheList(files);
    expect(Object.keys(list)).not.toContain('sw.js');
    expect(Object.keys(list).some((k) => k.endsWith('.map'))).toBe(false);
    expect(isPrecached('./sw.js')).toBe(false);
    expect(isPrecached('assets/x.css')).toBe(true);
  });

  it('uses relative slash URLs, sorted', () => {
    const keys = Object.keys(buildPrecacheList(files));
    expect(keys).toEqual(['assets/index-abc.js', 'index.html', 'manifest.webmanifest', 'models/city/b1.glb']);
    for (const k of keys) expect(k.startsWith('/') || k.includes('\\')).toBe(false);
  });

  it('revision follows the content', () => {
    const a = buildPrecacheList(files);
    const same = buildPrecacheList(files.map((f) => ({ ...f })));
    expect(same).toEqual(a);
    const changed = buildPrecacheList(files.map((f) => (f.path === 'index.html' ? { ...f, data: '<html>b</html>' } : f)));
    expect(changed['index.html']).not.toBe(a['index.html']);
    expect(changed['assets/index-abc.js']).toBe(a['assets/index-abc.js']);
    // string and bytes of the same content give the same revision
    const bytes = buildPrecacheList([{ path: 'x', data: new TextEncoder().encode('héllo') }]);
    expect(buildPrecacheList([{ path: 'x', data: 'héllo' }])).toEqual(bytes);
  });

  it('cache name carries the build id and changes with the list', () => {
    const a = buildPrecacheList(files);
    const b = buildPrecacheList([...files, { path: 'extra.png', data: 'x' }]);
    expect(cacheName('hda-precache-', 'a1b2c3d', a)).toMatch(/^hda-precache-a1b2c3d-[0-9a-f]{8}$/);
    expect(cacheName('hda-precache-', 'a1b2c3d', a)).not.toBe(cacheName('hda-precache-', 'a1b2c3d', b));
  });

  it('renders a service worker embedding the list and the build id', () => {
    const list = buildPrecacheList(files);
    const sw = renderServiceWorker(list, 'a1b2c3d', 'hda-precache-', 'v0.2.0 (a1b2c3d)');
    expect(sw).toContain(JSON.stringify(list));
    expect(sw).toContain('"a1b2c3d"');
    expect(sw).toContain('"v0.2.0 (a1b2c3d)"');
    expect(sw).toContain("'SKIP_WAITING'");
    const onInstall = sw.match(/addEventListener\('install'[\s\S]*?\}\);/)![0];
    expect(onInstall).not.toContain('skipWaiting'); // applied only through the update flow
    expect(() => new Function(sw)).not.toThrow(); // valid JS
  });
});
