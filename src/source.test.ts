import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createBaseContext, validate } from '@kiosko/sdk';
import { expandPath, keyOf, library, type LibraryData } from './source.ts';

const fixtures = join(import.meta.dirname, 'fixtures');
after(() => {
  for (const d of [`kiosko-photos-src-${process.pid}`, `kiosko-photos-src-${process.pid}-cache`]) rmSync(join(tmpdir(), d), { recursive: true, force: true });
});
const read = (options: Record<string, unknown>, profile?: string) =>
  library.read!({
    ...createBaseContext({ now: Date.now(), locale: 'es' }),
    options: validate(library.options!, options).value,
    signal: new AbortController().signal,
    intervalMs: 600_000,
    timeoutMs: 90_000,
    dataDir: join(tmpdir(), `kiosko-photos-src-${process.pid}`),
    cacheDir: join(tmpdir(), `kiosko-photos-src-${process.pid}-cache`),
    ...(profile ? { profile } : {}),
  } as never) as Promise<LibraryData>;

test('library: nothing chosen, a folder that isn’t there, an empty one: said, not thrown', async () => {
  assert.equal((await read({})).problem, 'unconfigured');
  assert.equal((await read({ provider: 'immich', immichUrl: 'http://x' })).problem, 'unconfigured');
  assert.match((await read({ folder: '/no/such/folder' })).problem!, /\/no\/such\/folder: not found/);
  assert.equal((await read({ folder: mkdtempSync(join(tmpdir(), 'kiosko-photos-empty-')) })).problem, 'empty');
});

test('library: a folder, its key changing only with its list', async () => {
  const a = await read({ folder: join(fixtures, 'folder') });
  assert.equal(a.photos.length, 15);
  assert.equal(a.provider, 'folder');
  const b = await read({ folder: join(fixtures, 'folder') }, 'trip');
  assert.equal(b.key, a.key);
  assert.notEqual(keyOf('folder-x', a.photos.slice(1)), keyOf('folder-x', a.photos));
  assert.equal((await read({ folder: join(fixtures, 'folder'), includeSubfolders: false })).photos.length, 2);
});

test('library: an Immich that refuses the key says so on the tile; the albums are offered', async () => {
  const real = globalThis.fetch;
  try {
    globalThis.fetch = (async (url: string | URL) => {
      const path = new URL(String(url)).pathname;
      if (path === '/api/server/version') return Response.json({ message: 'Invalid API key' }, { status: 401 });
      return new Response('', { status: 404 });
    }) as typeof fetch;
    const bad = await read({ provider: 'immich', immichUrl: 'http://refusing.lan:2283', immichKey: 'nope' });
    assert.match(bad.problem!, /refused the API key \(Invalid API key\)/);
    globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
      const path = new URL(String(url)).pathname;
      const fx = (n: string) => Response.json(JSON.parse(readFileSync(join(fixtures, 'immich', n), 'utf8')));
      if (path === '/api/server/version') return fx('version.json');
      if (path === '/api/albums') return fx('albums.json');
      if (path === '/api/search/metadata') return fx(String(init?.body).includes('albumIds') ? 'search-album.json' : 'search-favourites.json');
      return new Response('', { status: 404 });
    }) as typeof fetch;
    const good = await read({ provider: 'immich', immichUrl: 'http://good.lan:2283', immichKey: 'k', albums: ['Verano'] });
    assert.equal(good.photos.length, 3);
    assert.match(good.client!, /^[0-9a-f]{16}$/);
    assert.ok(!JSON.stringify(good).includes('"k"'), 'the key is not in the data');
    assert.deepEqual(library.choices!.albums!(good, { locale: 'es', t: () => '' }), [{ value: 'Verano', label: 'Verano (3)' }]);
  } finally {
    globalThis.fetch = real;
  }
});

test('library: paths with ~ and relative ones are the user’s', () => {
  assert.equal(expandPath('~/Pictures'), join(homedir(), 'Pictures'));
  assert.equal(expandPath('Pictures'), join(homedir(), 'Pictures'));
  assert.equal(expandPath('/srv/photos'), '/srv/photos');
});
