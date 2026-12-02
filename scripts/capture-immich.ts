/**
 * Records the Immich answers the tests replay (src/fixtures/immich), from a
 * real server: the one `scripts/immich.sh up` starts (Immich without its
 * machine-learning container, on 127.0.0.1:32283).
 *
 *   node --conditions=source scripts/capture-immich.ts [http://127.0.0.1:32283]
 *
 * On an empty server it makes an admin, uploads the demo's photos (painted
 * here, with EXIF dates and GPS; one stored sideways), makes an album,
 * marks favourites and an "on this day" memory, then asks what the plugin
 * asks with an API key of the least it needs. Nothing of anyone's library.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { demoCanvas, demoLibrary } from '../src/demo.ts';
import { exifBlock, withJpegExif } from '../src/testing/pictures.ts';
import { orientTransform } from '../src/orient.ts';

const base = (process.argv[2] ?? 'http://127.0.0.1:32283').replace(/\/$/, '');
const out = join(import.meta.dirname, '..', 'src', 'fixtures', 'immich');
mkdirSync(out, { recursive: true });
const save = (name: string, body: unknown) => writeFileSync(join(out, name), typeof body === 'string' ? body : `${JSON.stringify(body, null, 2)}\n`);

async function call(path: string, init: RequestInit & { token?: string; key?: string } = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (init.token) headers.set('authorization', `Bearer ${init.token}`);
  if (init.key) headers.set('x-api-key', init.key);
  if (init.body && typeof init.body === 'string') headers.set('content-type', 'application/json');
  return fetch(`${base}/api${path}`, { ...init, headers });
}
async function json<T = any>(path: string, init: Parameters<typeof call>[1] = {}): Promise<T> {
  const r = await call(path, init);
  const text = await r.text();
  if (!r.ok) throw new Error(`${init.method ?? 'GET'} ${path}: ${r.status} ${text.slice(0, 300)}`);
  return (text ? JSON.parse(text) : null) as T;
}

// An admin, and a key of the least the plugin needs.
const admin = { email: 'admin@kiosko.test', password: 'kiosko-test-password', name: 'Kiosko' };
await call('/auth/admin-sign-up', { method: 'POST', body: JSON.stringify(admin) });
const { accessToken: token } = await json('/auth/login', { method: 'POST', body: JSON.stringify({ email: admin.email, password: admin.password }) });
const NEEDS = ['asset.read', 'asset.view', 'album.read', 'memory.read'];
const { secret: key } = await json('/api-keys', { method: 'POST', token, body: JSON.stringify({ name: 'kiosko-photos', permissions: NEEDS }) });

// The demo's photos, as a camera would have saved them (dates, places, one sideways).
const now = Date.now();
const lib = demoLibrary(now);
const GPS: Record<string, { lat: number; lon: number }> = { '0': { lat: 36.5298, lon: -6.2926 }, '1': { lat: 46.6943, lon: 12.0857 }, '2': { lat: 38.7223, lon: -9.1393 } };
const existing = await json('/search/metadata', { method: 'POST', token, body: JSON.stringify({ size: 100 }) });
const ids: Record<string, string> = {};
for (const a of existing.assets.items) ids[a.originalFileName.replace(/\.jpg$/, '')] = a.id;
for (const p of lib.photos) {
  const name = `demo-${p.ref}`;
  if (ids[name]) continue;
  const scene = demoCanvas({ createCanvas }, p.ref);
  const k = 1600 / Math.max(scene.width, scene.height);
  const W = Math.round(scene.width * k), H = Math.round(scene.height * k);
  // The city at night is stored sideways, as a phone held on its side does.
  const orientation = p.ref === '2' ? 6 : 1;
  const quarter = orientation >= 5;
  const c = createCanvas(quarter ? H : W, quarter ? W : H);
  const g = c.getContext('2d');
  // Stored pixels: the seen picture turned back (the inverse of orientTransform for 6 is 8's).
  if (quarter) g.setTransform(...orientTransform(8, c.width, c.height));
  g.drawImage(scene, 0, 0, W, H);
  const d = new Date(p.takenAt!);
  const stamp = `${d.getFullYear()}:${String(d.getMonth() + 1).padStart(2, '0')}:${String(d.getDate()).padStart(2, '0')} 18:30:00`;
  const bytes = withJpegExif(await c.encode('jpeg', 88), exifBlock({ orientation, taken: stamp, offset: '+01:00', gps: GPS[p.ref] }));
  const form = new FormData();
  form.append('assetData', new Blob([bytes], { type: 'image/jpeg' }), `${name}.jpg`);
  form.append('filename', `${name}.jpg`);
  form.append('fileCreatedAt', d.toISOString());
  form.append('fileModifiedAt', d.toISOString());
  const r = await json('/assets', { method: 'POST', token, body: form });
  ids[name] = r.id;
}

// Wait until Immich has read their EXIF and made their previews.
for (let tries = 0; tries < 120; tries++) {
  const all = await Promise.all(Object.values(ids).map((id) => json(`/assets/${id}`, { token })));
  const ready = all.every((a) => a.exifInfo?.dateTimeOriginal);
  const previews = await Promise.all(Object.values(ids).map((id) => call(`/assets/${id}/thumbnail?size=preview`, { token }).then((r) => r.ok)));
  if (ready && previews.every(Boolean)) break;
  await new Promise((r) => setTimeout(r, 1000));
}

// An album, two favourites and a memory of this day.
const albums = await json('/albums', { token });
let album = albums.find((a: any) => a.albumName === 'Verano');
if (!album) album = await json('/albums', { method: 'POST', token, body: JSON.stringify({ albumName: 'Verano', assetIds: [ids['demo-0'], ids['demo-1'], ids['demo-4']] }) });
await json('/assets', { method: 'PUT', token, body: JSON.stringify({ ids: [ids['demo-1'], ids['demo-5']], isFavorite: true }) });
const today = new Date(now);
const ymd = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
const memories = await json(`/memories?for=${ymd}`, { token });
if (!memories.length) {
  const year = today.getFullYear() - 3;
  await json('/memories', { method: 'POST', token, body: JSON.stringify({ type: 'on_this_day', data: { year }, memoryAt: `${ymd}T00:00:00.000Z`, assetIds: [ids['demo-0'], ids['demo-2']] }) });
}

// What the plugin asks, with its key.
const version = await json('/server/version', { key });
save('version.json', version);
save('albums.json', await json('/albums', { key }));
const filter = (f: Record<string, unknown>) => ({ type: { eq: 'IMAGE' }, visibility: { in: ['timeline', 'archive'] }, ...f });
save('search-album.json', await json('/search/metadata', { method: 'POST', key, body: JSON.stringify({ size: 1000, withExif: true, filter: filter({ albumIds: { any: [album.id] } }) }) }));
save('search-favourites.json', await json('/search/metadata', { method: 'POST', key, body: JSON.stringify({ size: 1000, withExif: true, filter: filter({ isFavorite: { eq: true } }) }) }));
save('search-random.json', await json('/search/random', { method: 'POST', key, body: JSON.stringify({ size: 50, withExif: true, filter: filter({}) }) }));
save('memories.json', await json(`/memories?for=${ymd}`, { key }));
// The flat fields of Immich 1 and 2, deprecated in 3: still answered?
const flat = await call('/search/metadata', { method: 'POST', key, body: JSON.stringify({ size: 1000, withExif: true, type: 'IMAGE', albumIds: [album.id] }) });
save('search-album-flat.json', { status: flat.status, body: flat.ok ? await flat.json() : await flat.text() });
// A preview, and what a key without asset.view gets for one.
const preview = await call(`/assets/${ids['demo-2']}/thumbnail?size=preview`, { key });
writeFileSync(join(out, 'preview-demo-2.jpg'), Buffer.from(await preview.arrayBuffer()));
save('preview-headers.json', Object.fromEntries([...preview.headers].filter(([h]) => /content-type|content-length|cache-control|etag/.test(h))));
const { secret: weak } = await json('/api-keys', { method: 'POST', token, body: JSON.stringify({ name: 'kiosko-weak', permissions: ['album.read'] }) });
const refused = await call(`/assets/${ids['demo-2']}/thumbnail?size=preview`, { key: weak });
save('refused.json', { status: refused.status, body: await refused.json().catch(() => null) });
const wrong = await call('/albums', { key: 'not-a-key' });
save('unauthorized.json', { status: wrong.status, body: await wrong.json().catch(() => null) });
save('meta.json', { capturedAt: new Date(now).toISOString(), today: ymd, album: album.id, ids, server: `Immich ${version.major}.${version.minor}.${version.patch}` });
console.log(`recorded from Immich ${version.major}.${version.minor}.${version.patch} into ${out}`);
