import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { scanFolder } from './folder.ts';

const fixtures = join(import.meta.dirname, 'fixtures', 'folder');
const temp = mkdtempSync(join(tmpdir(), 'kiosko-photos-'));
after(() => rmSync(temp, { recursive: true, force: true }));

test('folder: every picture, in subfolders too, with its shape, day and folder; hidden and broken ones passed over', async () => {
  const dataDir = join(temp, 'data1');
  const scan = await scanFolder(fixtures, { dataDir, recursive: true });
  assert.equal(scan.complete, true);
  const byName = Object.fromEntries(scan.photos.map((p) => [p.id.slice(2), p]));
  assert.deepEqual(Object.keys(byName).sort(), [
    '2017 Asturias/IMG_o1.jpg', '2018 Asturias/IMG_o2.jpg', '2019 Asturias/IMG_o3.jpg', '2019 Asturias/portrait.jpg', '2020 Asturias/IMG_o4.jpg',
    '2021 Asturias/IMG_o5.jpg', '2022 Asturias/IMG_o6.jpg', '2023 Asturias/IMG_o7.jpg', '2024 Asturias/IMG_o8.jpg',
    'WhatsApp/IMG-20210704-WA0003.jpg', 'no-date.jpg', 'screens/sky.webp', 'screens/turned.png', 'screens/turned.webp', 'square.jpg',
  ]);
  const o6 = byName['2022 Asturias/IMG_o6.jpg']!;
  assert.deepEqual([o6.w, o6.h, o6.orientation, o6.day, o6.album], [48, 32, 6, '2022-08-12', '2022 Asturias'], 'as seen, turned');
  assert.equal(o6.takenAt, new Date(2022, 7, 12, 18, 6, 7).getTime(), 'no offset: the local clock');
  assert.equal(byName['2017 Asturias/IMG_o1.jpg']!.takenAt, Date.parse('2017-08-12T18:01:07+02:00'));
  assert.deepEqual([byName['2019 Asturias/portrait.jpg']!.w, byName['2019 Asturias/portrait.jpg']!.h], [30, 45]);
  assert.equal(byName['WhatsApp/IMG-20210704-WA0003.jpg']!.day, '2021-07-04', 'from the name');
  assert.equal(byName['no-date.jpg']!.day, null);
  assert.equal(byName['no-date.jpg']!.album, null, 'at the top: no folder to name');
  assert.deepEqual([byName['screens/turned.webp']!.w, byName['screens/turned.webp']!.h, byName['screens/turned.webp']!.orientation], [40, 30, 8]);
  assert.equal(scan.total, 16, 'broken.jpg is listed, then left out once read');
});

test('folder: the index makes the next scan read nothing it knows; a changed file is read again', async () => {
  const root = join(temp, 'lib');
  cpSync(fixtures, root, { recursive: true });
  const dataDir = join(temp, 'data2');
  await scanFolder(root, { dataDir, recursive: true });
  const [index] = readdirSync(dataDir);
  const before = statSync(join(dataDir, index!)).mtimeMs;
  await new Promise((r) => setTimeout(r, 20));
  await scanFolder(root, { dataDir, recursive: true });
  assert.equal(statSync(join(dataDir, index!)).mtimeMs, before, 'nothing new: the index is not even written');
  // Replace a photo with another (the portrait's bytes over the square).
  cpSync(join(root, '2019 Asturias', 'portrait.jpg'), join(root, 'square.jpg'));
  utimesSync(join(root, 'square.jpg'), new Date(), new Date(Date.now() + 5000));
  const again = await scanFolder(root, { dataDir, recursive: true });
  const sq = again.photos.find((p) => p.id === 'f:square.jpg')!;
  assert.deepEqual([sq.w, sq.h, sq.day], [30, 45, '2019-08-13']);
});

test('folder: a big new folder is read in turns, its photos shown from the first', async () => {
  const dataDir = join(temp, 'data3');
  let t = 0;
  const first = await scanFolder(fixtures, { dataDir, recursive: true, budgetMs: 0, now: () => (t += 1) });
  assert.equal(first.complete, false);
  assert.equal(first.photos.length, 16, 'unread ones included, with what their names say');
  assert.equal(first.photos.find((p) => p.id.endsWith('IMG-20210704-WA0003.jpg'))!.day, '2021-07-04');
  const second = await scanFolder(fixtures, { dataDir, recursive: true });
  assert.equal(second.complete, true);
  assert.equal(second.photos.length, 15);
});

test('folder: only its own files without subfolders; a missing folder says so', async () => {
  const top = await scanFolder(fixtures, { dataDir: join(temp, 'data4'), recursive: false });
  assert.deepEqual(top.photos.map((p) => p.id).sort(), ['f:no-date.jpg', 'f:square.jpg']);
  await assert.rejects(scanFolder(join(temp, 'nope'), { dataDir: join(temp, 'data5'), recursive: true }), /ENOENT/);
  writeFileSync(join(temp, 'file.jpg'), 'x');
  await assert.rejects(scanFolder(join(temp, 'file.jpg'), { dataDir: join(temp, 'data6'), recursive: true }), /not a folder/);
});
