/**
 * Writes the folder of test pictures in src/fixtures/folder: JPEGs with
 * every EXIF orientation (1 to 8) in both byte orders, with dates, offsets
 * and GPS; a PNG and a WebP with EXIF; a JPEG with no EXIF but a date in
 * its name; and things a folder scan must pass over (a hidden folder, a
 * text file, a broken JPEG). All tiny, all drawn here.
 *
 *   node --conditions=source scripts/make-test-pictures.ts
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { exifBlock, storedF, withJpegExif, withPngExif, withWebpExif, type ExifSpec } from '../src/testing/pictures.ts';

const root = join(import.meta.dirname, '..', 'src', 'fixtures', 'folder');
rmSync(root, { recursive: true, force: true });

const put = (rel: string, bytes: Uint8Array | string) => {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, bytes);
};

async function jpeg(W: number, H: number, spec: ExifSpec | null): Promise<Uint8Array> {
  const c = storedF(createCanvas, W, H, spec?.orientation ?? 1);
  const bytes = await c.encode('jpeg', 92);
  return spec ? withJpegExif(bytes, exifBlock(spec)) : bytes;
}

// Every orientation of a 48×32 (as seen) landscape, on the same day of different years.
for (let o = 1; o <= 8; o++) {
  const year = 2016 + o;
  put(`${year} Asturias/IMG_o${o}.jpg`, await jpeg(48, 32, {
    orientation: o,
    taken: `${year}:08:12 18:0${o}:07`,
    offset: o % 2 ? '+02:00' : undefined,
    gps: o === 1 ? { lat: 43.3614, lon: -5.8494 } : undefined,
    order: o % 2 ? 'II' : 'MM',
  }));
}
// A portrait, and a square.
put('2019 Asturias/portrait.jpg', await jpeg(30, 45, { orientation: 1, taken: '2019:08:13 10:00:00' }));
put('square.jpg', await jpeg(40, 40, { taken: '2020:12:02 09:30:00' }));
// No EXIF: the date comes from the name.
put('WhatsApp/IMG-20210704-WA0003.jpg', await jpeg(48, 32, null));
put('no-date.jpg', await jpeg(48, 32, null));
// PNG and WebP with their own EXIF blocks.
{
  const c = storedF(createCanvas, 40, 30, 6);
  put('screens/turned.png', withPngExif(await c.encode('png'), exifBlock({ orientation: 6, taken: '2022:03:01 08:00:00' })));
  const w = storedF(createCanvas, 40, 30, 1);
  put('screens/sky.webp', withWebpExif(await w.encode('webp', 90), exifBlock({ taken: '2023:12:02 20:15:00', order: 'MM' })));
  const t = storedF(createCanvas, 40, 30, 8);
  put('screens/turned.webp', withWebpExif(await t.encode('webp', 95), exifBlock({ orientation: 8, taken: '2024:05:05 05:05:05' })));
}
// What a scan passes over.
put('.thumbnails/hidden.jpg', await jpeg(16, 16, null));
put('notes.txt', 'not a picture\n');
put('broken.jpg', new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x02, 0x00]));
console.log(root);
