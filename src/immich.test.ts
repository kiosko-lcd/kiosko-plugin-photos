// Immich, replayed from what a real Immich 3.4.2 answered (src/fixtures/immich, recorded by
// scripts/capture-immich.ts). With KIOSKO_IMMICH_URL and KIOSKO_IMMICH_KEY set, also against
// that server (scripts/immich.sh up starts one).
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { baseUrl, clientFor, Immich, ImmichError, photoOf, previewFile, readImmich, trim, type ImmichAsset } from './immich.ts';
import { localDay } from './pick.ts';

const dir = join(import.meta.dirname, 'fixtures', 'immich');
const fx = (name: string) => JSON.parse(readFileSync(join(dir, name), 'utf8'));
const meta = fx('meta.json') as { today: string; album: string; ids: Record<string, string> };
const temp = mkdtempSync(join(tmpdir(), 'kiosko-photos-immich-'));
after(() => rmSync(temp, { recursive: true, force: true }));

interface Seen {
  method: string;
  path: string;
  body: any;
  headers: Record<string, string>;
}

/** A fetch answering as the recorded server did; `version` to play an older one. */
function replay(o: { version?: { major: number; minor: number; patch: number }; status?: Record<string, number> } = {}) {
  const seen: Seen[] = [];
  const f = (async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
    seen.push({ method, path: u.pathname + u.search, body, headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>)) });
    const forced = o.status?.[u.pathname];
    if (forced === 401) return Response.json(fx('unauthorized.json').body, { status: 401 });
    if (forced === 403) return Response.json(fx('refused.json').body, { status: 403 });
    if (forced) return new Response('', { status: forced });
    if (u.pathname === '/api/server/version') return Response.json(o.version ?? fx('version.json'));
    if (u.pathname === '/api/albums') return Response.json(fx('albums.json'));
    if (u.pathname === '/api/memories') return Response.json(fx('memories.json'));
    if (u.pathname === '/api/search/random') return Response.json(fx('search-random.json'));
    if (u.pathname === '/api/search/metadata') {
      const album = body?.filter?.albumIds?.any?.[0] ?? body?.albumIds?.[0];
      return Response.json(fx(album ? 'search-album.json' : 'search-favourites.json'));
    }
    if (/\/api\/assets\/[^/]+\/thumbnail/.test(u.pathname)) return new Response(readFileSync(join(dir, 'preview-demo-2.jpg')), { headers: { 'content-type': 'image/jpeg' } });
    return new Response('', { status: 404 });
  }) as typeof fetch;
  return { fetch: f, seen };
}

test('immich: an album as photos, with their shape as seen, the day taken there, and the place', async () => {
  const { fetch, seen } = replay();
  const client = new Immich('http://immich.lan:2283/api/', 'secret-key', { fetch });
  const r = await readImmich(client, { what: 'albums', albums: ['verano'] }, { day: meta.today });
  assert.equal(r.server, '3.4.2');
  assert.deepEqual(r.albums.map((a) => [a.name, a.count]), [['Verano', 3]]);
  assert.equal(r.photos.length, 3);
  assert.ok(r.photos.every((p) => p.album === 'Verano' && p.kind === 'immich' && p.id === `i:${p.ref}`));
  const cadiz = r.photos.find((p) => p.ref === meta.ids['demo-0'])!;
  assert.equal(cadiz.place, 'Cadiz, Spain');
  assert.equal(cadiz.day, '2023-12-02', 'the camera’s day, not UTC’s');
  assert.equal(cadiz.takenAt, Date.parse('2023-12-02T17:30:00Z'));
  assert.deepEqual([cadiz.w, cadiz.h], [1600, 1067]);
  // Immich 3: a filter, the key in a header, the plugin (not the person) in the User-Agent.
  const search = seen.find((s) => s.path === '/api/search/metadata')!;
  assert.deepEqual(search.body.filter, { type: { eq: 'IMAGE' }, albumIds: { any: [meta.album] } });
  assert.equal(search.headers['x-api-key'], 'secret-key');
  assert.match(search.headers['user-agent']!, /^kiosko-plugin-photos\/\d/);
  assert.equal(new URL(`http://x${seen[0]!.path}`).pathname.startsWith('/api/'), true, 'a pasted /api/ is not doubled');
});

test('immich: favourites; a random sample with Immich’s own memories of the day', async () => {
  const { fetch, seen } = replay();
  const client = new Immich('http://immich.lan:2283', 'k', { fetch });
  const fav = await readImmich(client, { what: 'favourites', albums: [] }, { day: meta.today });
  assert.deepEqual(fav.photos.map((p) => p.ref).sort(), [meta.ids['demo-1'], meta.ids['demo-5']].sort());
  assert.deepEqual(seen.find((s) => s.path === '/api/search/metadata')!.body.filter, { type: { eq: 'IMAGE' }, isFavorite: { eq: true } });
  const all = await readImmich(client, { what: 'random', albums: [] }, { day: meta.today });
  assert.equal(all.photos.length, 7);
  assert.ok(seen.some((s) => s.path === `/api/memories?for=${meta.today}&type=on_this_day`));
  // The sideways one (stored 1067×1600, orientation 6) is a landscape, as its preview is.
  const city = all.photos.find((p) => p.ref === meta.ids['demo-2'])!;
  assert.deepEqual([city.w, city.h, city.place], [1600, 1067, 'Lisbon, Portugal']);
});

test('immich: an older server gets the plain fields and page numbers', async () => {
  const { fetch, seen } = replay({ version: { major: 1, minor: 132, patch: 3 } });
  await readImmich(new Immich('http://immich.lan', 'k', { fetch }), { what: 'albums', albums: [] }, { day: meta.today });
  const search = seen.find((s) => s.path === '/api/search/metadata')!;
  assert.deepEqual([search.body.type, search.body.albumIds, search.body.filter], ['IMAGE', [meta.album], undefined]);
});

test('immich: what goes wrong, said so a person can fix it', async () => {
  const day = meta.today;
  await assert.rejects(readImmich(new Immich('http://immich.lan', 'bad', { fetch: replay({ status: { '/api/server/version': 401 } }).fetch }), { what: 'albums', albums: [] }, { day }), (e: ImmichError) => e.status === 401 && /refused the API key \(Invalid API key\)/.test(e.message));
  await assert.rejects(readImmich(new Immich('http://immich.lan', 'k', { fetch: replay({ status: { '/api/albums': 403 } }).fetch }), { what: 'albums', albums: [] }, { day }), (e: ImmichError) => e.status === 403 && /asset\.view/.test(e.message));
  // Without album.read, favourites and random still work.
  const fav = await readImmich(new Immich('http://immich.lan', 'k', { fetch: replay({ status: { '/api/albums': 403 } }).fetch }), { what: 'favourites', albums: [] }, { day });
  assert.equal(fav.photos.length, 2);
  await assert.rejects(readImmich(new Immich('http://immich.lan', 'k', { fetch: replay().fetch }), { what: 'albums', albums: ['Invierno'] }, { day }), /no album called Invierno \(there are: Verano\)/);
  const down = (async () => {
    throw new TypeError('fetch failed', { cause: new Error('connect ECONNREFUSED 192.168.1.20:2283') });
  }) as unknown as typeof fetch;
  await assert.rejects(new Immich('http://192.168.1.20:2283', 'k', { fetch: down }).server(), (e: ImmichError) => e.status === 0 && /can't reach Immich at http:\/\/192\.168\.1\.20:2283: connect ECONNREFUSED/.test(e.message));
  assert.throws(() => new Immich('immich.lan', 'k'), /not a server address/);
  assert.equal(baseUrl(' https://photos.example.com/api/ '), 'https://photos.example.com');
});

test('immich: what isn’t a photo to show is left out; older answers without top-level sizes', () => {
  const a: ImmichAsset = { id: 'x', type: 'IMAGE', localDateTime: '2020-05-06T07:08:09.000Z', exifInfo: { exifImageWidth: 3000, exifImageHeight: 4000, orientation: '6' } };
  assert.deepEqual([photoOf(a)!.w, photoOf(a)!.h, photoOf(a)!.day, photoOf(a)!.place], [4000, 3000, '2020-05-06', null]);
  assert.equal(photoOf({ ...a, type: 'VIDEO' }), null);
  assert.equal(photoOf({ ...a, isTrashed: true }), null);
  assert.equal(photoOf({ ...a, visibility: 'locked' }), null);
  assert.equal(photoOf({ ...a, exifInfo: { state: 'Asturias', country: 'Spain' } })!.place, 'Asturias, Spain');
});

test('immich: previews fetched once into the cache, which keeps the newest within its limits', async () => {
  const { fetch, seen } = replay();
  const { id, client } = clientFor(`http://cache-${Math.round(Math.random() * 1e9)}.lan`, 'k', { fetch });
  const cacheDir = join(temp, 'cache');
  const f1 = await previewFile(client, id, meta.ids['demo-2']!, cacheDir);
  const f2 = await previewFile(client, id, meta.ids['demo-2']!, cacheDir);
  assert.equal(f1, f2);
  assert.equal(seen.filter((s) => s.path.includes('/thumbnail')).length, 1);
  assert.equal(seen.find((s) => s.path.includes('/thumbnail'))!.path, `/api/assets/${meta.ids['demo-2']}/thumbnail?size=preview`);
  const d = join(temp, 'trim');
  rmSync(d, { recursive: true, force: true });
  mkdirSync(d);
  for (let k = 0; k < 6; k++) {
    writeFileSync(join(d, `${k}.jpg`), Buffer.alloc(1000));
    utimesSync(join(d, `${k}.jpg`), new Date(), new Date(Date.now() + k * 1000));
  }
  assert.equal(await trim(d, 4, 10_000), 2);
  assert.deepEqual(readdirSync(d).sort(), ['2.jpg', '3.jpg', '4.jpg', '5.jpg']);
  assert.equal(await trim(d, 10, 2500), 2, 'and by size');
});

const live = { url: process.env.KIOSKO_IMMICH_URL, key: process.env.KIOSKO_IMMICH_KEY };
test('immich: a real server (KIOSKO_IMMICH_URL, KIOSKO_IMMICH_KEY)', { skip: !(live.url && live.key) && 'no server given' }, async () => {
  const client = new Immich(live.url!, live.key!);
  for (const what of ['albums', 'favourites', 'random'] as const) {
    const r = await readImmich(client, { what, albums: [] }, { day: localDay(Date.now()) });
    assert.ok(r.photos.length > 0, what);
    assert.ok(r.photos.every((p) => p.w > 0 && p.h > 0 && p.day), what);
  }
  const { id, client: c2 } = clientFor(live.url!, live.key!);
  const photo = (await readImmich(c2, { what: 'random', albums: [] }, { day: localDay(Date.now()) })).photos[0]!;
  const file = await previewFile(c2, id, photo.ref, join(temp, 'live'));
  assert.ok(readFileSync(file).subarray(0, 2).equals(Buffer.from([0xff, 0xd8])), 'a JPEG');
});
