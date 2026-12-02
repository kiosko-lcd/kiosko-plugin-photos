// What another process paints from the frame's data: an isolated plugin's process just
// started again, or a screen's own thread. The data must carry each photo with what names its
// picture, and nothing that has to be matched up again over there (pixels travel with numbers
// of their own, which a new process doesn't share: a photo was painted with another one's
// picture). So the data goes through JSON here, the pictures and Immich clients are forgotten,
// and what is painted must be each photo with its own caption, then its own picture.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createBaseContext, themeById, validate, type RenderContext } from '@kiosko/sdk';
import * as kit from '@loksly/lcd-canvas-kit';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { clientOf, forgetClients } from './immich.ts';
import { forgetPictures, loadPicture, readyPicture } from './picture.ts';
import { library, type LibraryData } from './source.ts';
import { exifBlock, withJpegExif } from './testing/pictures.ts';
import { forgetShown, frame, type FrameData } from './widget.ts';

const temp = mkdtempSync(join(tmpdir(), 'kiosko-photos-restart-'));
after(() => rmSync(temp, { recursive: true, force: true }));
const NOW = new Date(2026, 11, 2, 10, 42).getTime();
const canvas = { createCanvas, loadImage };
const dirs = { dataDir: join(temp, 'data'), cacheDir: join(temp, 'cache') };
const base = (now = NOW) => createBaseContext({ now, locale: 'en', ...dirs });

/** Three photos of one colour each, in a folder named after it: the caption (the folder) says which picture is right. */
const COLOURS: Record<string, [number, number, number]> = { Red: [220, 40, 40], Green: [40, 200, 60], Blue: [40, 70, 220] };
const root = join(temp, 'photos');
for (const [name, [r, g, b]] of Object.entries(COLOURS)) {
  const c = createCanvas(600, 400);
  const x = c.getContext('2d');
  x.fillStyle = `rgb(${r},${g},${b})`;
  x.fillRect(0, 0, 600, 400);
  mkdirSync(join(root, name), { recursive: true });
  writeFileSync(join(root, name, 'photo.jpg'), withJpegExif(await c.encode('jpeg', 95), exifBlock({ taken: '2020:05:05 12:00:00' })));
}

const options = validate(frame.options!, { everyMs: 60_000, layout: 'one', onThisDay: 'off', transition: 'cut' }).value;

/** Paints the frame as Kiosko does, in a box of 400×260: the texts it wrote and the colour in the middle. */
function paint(data: FrameData, lib: LibraryData) {
  const c = createCanvas(400, 260);
  const g = c.getContext('2d');
  const texts: string[] = [];
  const spy = { ...kit, drawTracked: (...a: Parameters<typeof kit.drawTracked>) => (texts.push(a[1]), kit.drawTracked(...a)) };
  const theme = themeById('midnight');
  const ctx = { ...base(), options, data, sources: { 'photos/library': lib }, working: true, box: { x: 0, y: 0, w: 400, h: 260 }, theme, fonts: theme.fonts, kit: spy, canvas, preview: false } as unknown as RenderContext<never, never>;
  frame.render(g as never, ctx);
  return { texts, middle: Array.from(g.getImageData(200, 100, 1, 1).data.slice(0, 3)) };
}
const near = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]!) < 40);
async function until(ok: () => boolean, what: string) {
  for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 20));
  assert.ok(ok(), what);
}

test('restart: the data is plain, and another process paints each photo with its own caption, then its own picture', async () => {
  const lib = (await library.read!({ ...base(), options: validate(library.options!, { folder: root }).value, signal: new AbortController().signal, intervalMs: 600_000, timeoutMs: 90_000 } as never)) as LibraryData;
  assert.equal(lib.photos.length, 3);
  for (let k = 0; k < 3; k++) {
    forgetPictures();
    forgetShown();
    const data = (await frame.fetch!({ ...base(NOW + k * 60_000), options, sources: { 'photos/library': lib }, canvas, signal: new AbortController().signal, timeoutMs: 60_000, size: { width: 400, height: 260, zoom: 1, dark: true } } as never)) as FrameData;
    // What travels: plain data, the same after a trip through JSON, no pixels anywhere in it.
    const copy = JSON.parse(JSON.stringify(data)) as FrameData;
    assert.deepEqual(copy, data);
    assert.ok(data.shots.every((s) => typeof s.key === 'string' && s.key.startsWith(`${s.photo.id}|`)), 'each photo with the key of its own picture');
    const name = data.shots[0]!.photo.album!;

    // The process that painted it is gone: the new one has no pictures, and paints the caption on its colour meanwhile.
    forgetPictures();
    const first = paint(copy, lib);
    assert.ok(first.texts.some((t) => t.endsWith(`· ${name}`)), `${name}: ${first.texts.join(' | ')}`);
    assert.ok(!Object.entries(COLOURS).some(([other, rgb]) => other !== name && near(first.middle, rgb)), `${name}: never another photo's picture (${first.middle})`);
    assert.deepEqual(frame.redraw && typeof frame.redraw === 'function' ? frame.redraw({ data: copy } as never) : null, { everyMs: 500 }, 'painted again soon');
    // It decodes it, and the next paint is the right picture.
    await until(() => !!readyPicture(copy.shots[0]!.key), `${name} decoded in the new process`);
    const next = paint(copy, lib);
    assert.ok(near(next.middle, COLOURS[name]!), `${name}: its own picture (${next.middle})`);
    assert.ok(next.texts.some((t) => t.endsWith(`· ${name}`)));
    assert.equal(typeof frame.redraw === 'function' ? frame.redraw({ data: copy } as never) : null, 'never');
  }
});

test('restart: an Immich client is rebuilt from the last read’s options as soon as a picture needs it', async () => {
  const fx = (n: string) => JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'immich', n), 'utf8'));
  const keys: string[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    keys.push(new Headers(init?.headers).get('x-api-key') ?? '');
    if (path === '/api/server/version') return Response.json(fx('version.json'));
    if (path === '/api/albums') return Response.json(fx('albums.json'));
    if (path === '/api/search/metadata') return Response.json(fx('search-favourites.json'));
    if (path.endsWith('/thumbnail')) return new Response(readFileSync(join(import.meta.dirname, 'fixtures', 'immich', 'preview-demo-2.jpg')));
    return new Response('', { status: 404 });
  }) as typeof fetch;
  try {
    const lib = (await library.read!({ ...base(), options: validate(library.options!, { provider: 'immich', immichUrl: 'http://immich.lan:2283', immichKey: 'the-key', immichPhotos: 'favourites' }).value, signal: new AbortController().signal, intervalMs: 600_000, timeoutMs: 90_000 } as never)) as LibraryData;
    assert.equal(lib.photos.length, 2);
    assert.ok(!JSON.stringify(lib).includes('the-key'), 'the key is not in the data');
    // The options left for another process: readable by this user only (POSIX modes; on Windows
    // the user's profile folder's own permissions do that, and the mode reads 0o666 whatever it was).
    const file = join(dirs.dataDir, 'immich', `${lib.client}.json`);
    if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);

    // A process that has just started: no client, no pictures, no read of the source yet.
    forgetClients();
    forgetPictures();
    assert.equal(clientOf(lib.client), undefined, 'not without the data folder');
    keys.length = 0;
    const pic = await loadPicture({ canvas, ...dirs }, lib, lib.photos[0]!, 480);
    assert.ok(pic.w > 0, 'its preview, through the client rebuilt');
    assert.deepEqual([...new Set(keys)], ['the-key']);
    // Never a client for options that don't make that id (a file edited, or another's).
    writeFileSync(file, JSON.stringify({ url: 'http://elsewhere.lan', key: 'other' }));
    forgetClients();
    assert.equal(clientOf(lib.client, dirs.dataDir), undefined);
  } finally {
    globalThis.fetch = real;
  }
});
