import assert from 'node:assert/strict';
import { test } from 'node:test';
import { captionLines, dateText, yearsSince } from './caption.ts';
import { arrange, cellsFor, modeFor } from './layout.ts';

const flat = { rows: [1, 1, 1, 1], cols: [1, 1, 1, 1] };
const land = { w: 1500, h: 1000, look: flat };
const port = { w: 1000, h: 1500, look: flat };

test('layout: one photo fills when little is lost or the shapes agree; whole when they fight', () => {
  assert.equal(modeFor(1.5, 16 / 9, 'auto'), 'cover', 'a 3:2 on a TV');
  assert.equal(modeFor(4 / 3, 16 / 9, 'auto'), 'cover', 'a 4:3 on a TV');
  assert.equal(modeFor(1.5, 1920 / 462, 'auto'), 'cover', 'a landscape on a bar: its best band');
  assert.equal(modeFor(2 / 3, 16 / 9, 'auto'), 'whole', 'a portrait on a TV');
  assert.equal(modeFor(1, 1920 / 462, 'auto'), 'whole', 'a square on a bar');
  assert.equal(modeFor(2 / 3, 16 / 9, 'fill'), 'cover');
  assert.equal(modeFor(1.5, 1.5, 'whole'), 'whole');
});

test('layout: several side by side on a long panel, one above the other on a tall screen', () => {
  assert.deepEqual(cellsFor(1920, 462, 1.5, 6), { n: 3, across: true });
  assert.deepEqual(cellsFor(1280, 720, 2 / 3, 6), { n: 3, across: true });
  assert.deepEqual(cellsFor(450, 900, 1.5, 6), { n: 3, across: false });
  assert.deepEqual(cellsFor(1280, 720, 1.5, 6).n, 1, 'one fills it well enough');
  assert.deepEqual(cellsFor(1920, 462, 1.5, 1).n, 1, 'only one of that shape');
  assert.deepEqual(cellsFor(300, 100, 1.5, 6).n, 2, 'never narrower than MIN_CELL');
  assert.deepEqual(cellsFor(1920, 462, 1, 6).n, 1, 'squares go alone');

  const cells = arrange({ x: 10, y: 20, w: 1920, h: 462 }, [land, land, land, land], { fit: 'auto', several: true });
  assert.equal(cells.length, 3);
  assert.equal(cells[0]!.box.x, 10);
  assert.equal(cells[2]!.box.x + cells[2]!.box.w, 1930, 'to the last pixel');
  assert.ok(cells.every((c) => c.box.y === 20 && c.box.h === 462 && c.mode === 'cover'));
  assert.ok(cells[1]!.box.x - (cells[0]!.box.x + cells[0]!.box.w) > 0, 'a gap between them');
  const tall = arrange({ x: 0, y: 0, w: 450, h: 900 }, [land, land, land], { fit: 'auto', several: true });
  assert.deepEqual(tall.map((c) => c.box.w), [450, 450, 450]);
  assert.equal(arrange({ x: 0, y: 0, w: 1920, h: 462 }, [land, land, land], { fit: 'auto', several: false }).length, 1);
  assert.equal(arrange({ x: 0, y: 0, w: 1920, h: 462 }, [land, land, land], { fit: 'whole', several: true }).length, 1);
});

test('layout: the crop is the most interesting part, the whole photo sits in the middle', () => {
  const look = { rows: [0, 0, 0, 0, 0, 0, 1, 1, 0, 0], cols: [1] };
  const [c] = arrange({ x: 0, y: 0, w: 1500, h: 300 }, [{ w: 1500, h: 1000, look }], { fit: 'fill', several: false });
  assert.ok(c!.src.y > 400, `the band with something in it (${c!.src.y})`);
  const [w] = arrange({ x: 0, y: 0, w: 1280, h: 720 }, [port], { fit: 'auto', several: false });
  assert.equal(w!.mode, 'whole');
  assert.equal(w!.dst.h, 720);
  assert.equal(Math.round(w!.dst.x + w!.dst.w / 2), 640);
});

test('caption: years by the calendar, dates in the user’s language, shorter when it must', () => {
  const now = new Date(2026, 11, 2, 10).getTime();
  assert.equal(yearsSince('2023-12-02', now), 3, 'on the anniversary');
  assert.equal(yearsSince('2023-12-03', now), 2, 'the day before it');
  assert.equal(yearsSince('2026-06-01', now), 0);
  assert.equal(dateText('2023-12-02', 'es'), '2 de diciembre de 2023');
  assert.equal(dateText('2023-12-02', 'en'), 'December 2, 2023');
  assert.equal(dateText('2023-12-02', 'zh-Hant'), '2023年12月2日');
  assert.deepEqual(captionLines({ ago: 'Hace 3 años', date: '2 de diciembre de 2023', where: 'Cádiz' }), ['Hace 3 años · 2 de diciembre de 2023 · Cádiz', 'Hace 3 años · Cádiz', 'Hace 3 años']);
  assert.deepEqual(captionLines({ ago: null, date: null, where: null }), []);
});
