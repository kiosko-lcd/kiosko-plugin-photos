// The whole way with Kiosko's own canvas (its `loadImageScaled` included): a folder of photos
// stored sideways → the source → the widget's fetch → pictures the right way up, copied once to
// the cache and taken from there the next time.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { CANVAS } from '@kiosko/core';
import { createBaseContext } from '@kiosko/sdk';
import { createCanvas } from '@napi-rs/canvas';
import { validate } from '@kiosko/sdk';
import { forgetPictures, readyPicture } from './picture.ts';
import { library, type LibraryData } from './source.ts';
import { exifBlock, F_INK, F_PAPER, inF, storedF, withJpegExif, withPngExif } from './testing/pictures.ts';
import { forgetShown, frame, type FrameData } from './widget.ts';

const temp = mkdtempSync(join(tmpdir(), 'kiosko-photos-pipe-'));
after(() => rmSync(temp, { recursive: true, force: true }));
const root = join(temp, 'photos');
mkdirSync(root);

const NOW = Date.parse('2026-12-02T10:42:00');
const base = () => createBaseContext({ now: NOW, locale: 'es' });

async function readLibrary(): Promise<LibraryData> {
  const options = validate(library.options!, { provider: 'folder', folder: root }).value;
  return library.read!({ ...base(), options, signal: new AbortController().signal, intervalMs: 600_000, timeoutMs: 90_000, dataDir: join(temp, 'data'), cacheDir: join(temp, 'cache') } as never) as Promise<LibraryData>;
}

function upright(img: { width: number; height: number }, draw: (g: ReturnType<ReturnType<typeof createCanvas>['getContext']>) => void, what: string) {
  const c = createCanvas(img.width, img.height);
  const g = c.getContext('2d');
  draw(g);
  for (const [fx, fy] of [[0.25, 0.7], [0.75, 0.2], [0.75, 0.75], [0.92, 0.5]] as const) {
    const px = g.getImageData(Math.floor(fx * img.width), Math.floor(fy * img.height), 1, 1).data;
    const want = inF(fx, fy) ? F_INK : F_PAPER;
    assert.ok(Math.abs(px[0]! - want[0]) + Math.abs(px[1]! - want[1]) + Math.abs(px[2]! - want[2]) < 90, `${what} at ${fx},${fy}: ${Array.from(px.slice(0, 3))}`);
  }
}

test('pipeline: photos stored sideways come out the right way up, scaled once and cached', async () => {
  for (const o of [1, 6, 8]) {
    const c = storedF(createCanvas, 1200, 800, o);
    writeFileSync(join(root, `o${o}.jpg`), withJpegExif(await c.encode('jpeg', 92), exifBlock({ orientation: o, taken: `2019:12:02 1${o}:00:00` })));
  }
  writeFileSync(join(root, 'p6.png'), withPngExif(await storedF(createCanvas, 1200, 800, 6).encode('png'), exifBlock({ orientation: 6, taken: '2020:12:02 10:00:00' })));
  const lib = await readLibrary();
  assert.equal(lib.photos.length, 4);
  assert.ok(lib.photos.every((p) => p.w === 1200 && p.h === 800), 'all landscape as seen');

  // Originals decoded: what the cache is there to spare.
  let originals = 0;
  const canvas = { ...CANVAS, loadImageScaled: (...a: Parameters<NonNullable<typeof CANVAS.loadImageScaled>>) => (typeof a[0] === 'string' && a[0].startsWith(root) && originals++, CANVAS.loadImageScaled!(...a)) };
  const cacheDir = join(temp, 'cache');
  const fetchFor = async (now: number) => {
    const options = validate(frame.options!, { everyMs: 60_000, layout: 'one', onThisDay: 'off' }).value;
    return (await frame.fetch!({ ...base(), now, options, sources: { 'photos/library': lib }, canvas, signal: new AbortController().signal, timeoutMs: 60_000, cacheDir, dataDir: join(temp, 'data'), size: { width: 400, height: 260, zoom: 1, dark: true } } as never)) as FrameData;
  };
  const seen = new Set<string>();
  // Eight slots in a row hold a whole round of four.
  for (let k = 0; k < 8; k++) {
    const data = await fetchFor(NOW + k * 60_000);
    assert.equal(data.shots.length, 1);
    const pic = readyPicture(data.shots[0]!.key)!;
    seen.add(pic.photo.id);
    assert.ok(pic.w > pic.h, `${pic.photo.id}: landscape once decoded (${pic.w}×${pic.h})`);
    assert.ok(Math.max(pic.w, pic.h) <= 720 && Math.max(pic.w, pic.h) >= 400, `${pic.photo.id}: decoded at the size the tile needs (${pic.w})`);
    upright(pic.img, (g) => g.drawImage(pic.img, 0, 0), pic.photo.id);
  }
  assert.equal(seen.size, 4, 'every photo comes round');
  // Let the cache copies land, then forget the decoded pictures: the next fetch reads the copies.
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(readdirSync(join(cacheDir, 'scaled')).filter((f) => f.endsWith('.jpg')).length, 4);
  forgetPictures();
  forgetShown();
  assert.equal(originals, 4, 'each original once, whatever the sizes asked');
  const before = originals;
  for (let k = 0; k < 4; k++) {
    const data = await fetchFor(NOW + k * 60_000);
    const pic = readyPicture(data.shots[0]!.key)!;
    upright(pic.img, (g) => g.drawImage(pic.img, 0, 0), `${pic.photo.id} from the cache`);
  }
  assert.equal(originals, before, 'no original decoded again');
});

test('pipeline: the crossfade comes from the photo before, only from one slot to the next', async () => {
  forgetShown();
  const lib = await readLibrary();
  const options = validate(frame.options!, { everyMs: 60_000, layout: 'one', onThisDay: 'off' }).value;
  const at = async (now: number) =>
    (await frame.fetch!({ ...base(), now, options, sources: { 'photos/library': lib }, canvas: CANVAS, signal: new AbortController().signal, timeoutMs: 60_000, cacheDir: join(temp, 'cache'), dataDir: join(temp, 'data'), size: { width: 400, height: 260, zoom: 1, dark: true } } as never)) as FrameData;
  const a = await at(NOW);
  assert.equal(a.prev, null, 'the first: nothing to fade from');
  const b = await at(NOW + 60_000);
  assert.deepEqual(b.prev?.map((p) => p.photo.id), a.shots.map((p) => p.photo.id));
  const plan = frame.animation!({ trigger: 'data', data: b, prev: { data: a, sources: {} }, options, sources: {}, now: NOW, working: true, workday: base().workday, box: { x: 0, y: 0, w: 400, h: 260 }, rnd: Math.random } as never);
  assert.equal(plan?.id, 'fade');
  assert.equal(frame.animation!({ trigger: 'data', data: b, prev: { data: b, sources: {} }, options, sources: {}, now: NOW, working: true, workday: base().workday, box: { x: 0, y: 0, w: 400, h: 260 }, rnd: Math.random } as never), null, 'the same slot again: no fade');
  const c = await at(NOW + 10 * 60_000);
  assert.equal(c.prev, null, 'after a gap: no fade from a photo long gone');
});
