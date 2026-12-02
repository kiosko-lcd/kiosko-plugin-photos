import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { dateFromName, epochOf, exifDate, readMeta, seenSize } from './exif.ts';
import { decoderTurns, upright } from './orient.ts';
import { exifBlock, F_INK, F_PAPER, inF } from './testing/pictures.ts';

const folder = join(import.meta.dirname, 'fixtures', 'folder');
const read = (rel: string) => readFileSync(join(folder, rel));

test('exif: every orientation, in both byte orders, with the date, its offset and GPS', () => {
  for (let o = 1; o <= 8; o++) {
    const m = readMeta(read(`${2016 + o} Asturias/IMG_o${o}.jpg`))!;
    assert.equal(m.orientation, o, `orientation ${o}`);
    assert.equal(m.taken, `${2016 + o}-08-12T18:0${o}:07`);
    assert.equal(m.offset, o % 2 ? '+02:00' : null);
    // Stored sideways for 5 to 8; as seen, always 48×32.
    assert.deepEqual([m.w, m.h], o >= 5 ? [32, 48] : [48, 32], `stored size ${o}`);
    assert.deepEqual(seenSize(m), { w: 48, h: 32 });
  }
  const gps = readMeta(read('2017 Asturias/IMG_o1.jpg'))!.gps!;
  assert.ok(Math.abs(gps.lat - 43.3614) < 1e-4 && Math.abs(gps.lon + 5.8494) < 1e-4, JSON.stringify(gps));
});

test('exif: PNG (eXIf) and WebP (EXIF chunk); none at all; not a picture', () => {
  const png = readMeta(read('screens/turned.png'))!;
  assert.deepEqual([png.w, png.h, png.orientation, png.taken], [30, 40, 6, '2022-03-01T08:00:00']);
  assert.deepEqual(seenSize(png), { w: 40, h: 30 });
  const turned = readMeta(read('screens/turned.webp'))!;
  assert.deepEqual([turned.w, turned.h, turned.orientation], [30, 40, 8]);
  const webp = readMeta(read('screens/sky.webp'))!;
  assert.deepEqual([webp.w, webp.h, webp.orientation, webp.taken], [40, 30, 1, '2023-12-02T20:15:00']);
  const plain = readMeta(read('no-date.jpg'))!;
  assert.deepEqual([plain.w, plain.h, plain.orientation, plain.taken, plain.gps], [48, 32, 1, null, null]);
  assert.equal(readMeta(read('notes.txt')), null);
  // A broken one is read as far as it goes, without throwing.
  assert.deepEqual(readMeta(read('broken.jpg')), { w: 0, h: 0, orientation: 1, taken: null, offset: null, gps: null });
});

test('exif: garbage in the directories never throws nor reads out of bounds', () => {
  const good = exifBlock({ orientation: 6, taken: '2020:01:02 03:04:05', gps: { lat: 1, lon: 2 } });
  for (let cut = 0; cut < good.length; cut += 3) {
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1]), Buffer.from([0, cut + 8]), Buffer.from('Exif\0\0', 'latin1'), good.subarray(0, cut)]);
    assert.doesNotThrow(() => readMeta(jpeg));
  }
  // Offsets pointing anywhere.
  const bad = Buffer.from(good);
  for (let i = 8; i < bad.length; i += 5) bad[i] = 0xff;
  assert.doesNotThrow(() => readMeta(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, bad.length + 8]), Buffer.from('Exif\0\0', 'latin1'), bad])));
});

test('exif: dates as cameras write them, and the ones they write without a clock', () => {
  assert.equal(exifDate('2019:08:12 18:03:07'), '2019-08-12T18:03:07');
  assert.equal(exifDate('2019-08-12T18:03'), '2019-08-12T18:03:00');
  assert.equal(exifDate('0000:00:00 00:00:00'), null);
  assert.equal(exifDate('    :  :     :  :  '), null);
  assert.equal(exifDate(null), null);
  assert.equal(dateFromName('IMG_20190812_180307.jpg'), '2019-08-12T18:03:07');
  assert.equal(dateFromName('PXL_20230101_101500123.jpg'), '2023-01-01T10:15:00');
  assert.equal(dateFromName('IMG-20210704-WA0003.jpg'), '2021-07-04T12:00:00');
  assert.equal(dateFromName('2019-08-12 18.03.07.jpg'), '2019-08-12T18:03:07');
  assert.equal(dateFromName('DSC01234.jpg'), null);
  assert.equal(dateFromName('IMG_20191399_000000.jpg'), null);
  assert.equal(epochOf('2019-08-12T18:03:07', '+02:00'), Date.parse('2019-08-12T16:03:07Z'));
  assert.equal(epochOf('2019-08-12T18:03:07', null), new Date(2019, 7, 12, 18, 3, 7).getTime());
});

test('exif: decoded, every one of them is the right way up (JPEGs by the canvas, PNG and WebP by `upright`)', async () => {
  const files = [...Array.from({ length: 8 }, (_, k) => `${2017 + k} Asturias/IMG_o${k + 1}.jpg`), 'screens/turned.png', 'screens/turned.webp'];
  for (const f of files) {
    const bytes = read(f);
    const decoded = await loadImage(bytes);
    const img = decoderTurns(bytes) ? decoded : upright({ createCanvas }, decoded, readMeta(bytes)!.orientation);
    const g = createCanvas(img.width, img.height).getContext('2d');
    g.drawImage(img, 0, 0);
    const near = (a: ArrayLike<number>, b: readonly number[]) => Math.abs(a[0]! - b[0]!) + Math.abs(a[1]! - b[1]!) + Math.abs(a[2]! - b[2]!) < 90;
    // Away from the edges of the strokes (JPEG blurs them).
    for (const [fx, fy] of [[0.25, 0.7], [0.75, 0.2], [0.75, 0.75], [0.5, 0.38], [0.92, 0.5]] as const) {
      const px = g.getImageData(Math.floor(fx * img.width), Math.floor(fy * img.height), 1, 1).data;
      assert.ok(near(px, inF(fx, fy) ? F_INK : F_PAPER), `${f} at ${fx},${fy}: ${Array.from(px.slice(0, 3))}`);
    }
  }
});
