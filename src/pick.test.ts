import assert from 'node:assert/strict';
import { test } from 'node:test';
import { card, localDay, nearOf, onThisDay, pickFor, sameShape, slotOf, slotStart } from './pick.ts';
import type { Photo } from './types.ts';

const photo = (k: number, day: string | null = null, w = 3, h = 2): Photo => ({ id: `f:${k}`, kind: 'file', ref: `/p/${k}.jpg`, w, h, orientation: 1, day, takenAt: null, place: null, album: null });

test('pick: slots follow the wall clock, local midnight included', () => {
  const offset = -60; // UTC+1
  const midnight = Date.parse('2026-12-02T00:00:00+01:00');
  assert.equal(slotStart(slotOf(midnight, 3_600_000, offset), 3_600_000, offset), midnight);
  assert.equal(slotOf(midnight + 59_999, 60_000, offset), slotOf(midnight, 60_000, offset));
  assert.equal(slotOf(midnight + 60_000, 60_000, offset), slotOf(midnight, 60_000, offset) + 1);
});

test('pick: a shuffled deck, every photo once a round, a new order each round, the same for everyone', () => {
  const n = 23;
  for (const round of [0, 1, 7]) {
    const seen = new Set(Array.from({ length: n }, (_, i) => card('lib', n, round * n + i)));
    assert.equal(seen.size, n, `round ${round}`);
  }
  const order = (round: number) => Array.from({ length: n }, (_, i) => card('lib', n, round * n + i)).join(',');
  assert.notEqual(order(0), order(1));
  assert.equal(order(3), order(3));
  assert.notEqual(order(0), Array.from({ length: n }, (_, i) => card('other', n, i)).join(','));

  // From one round to the next, never the same photo twice within a few slots.
  for (const size of [4, 5, 7, 9, 23]) {
    for (let i = 0; i < size * 40; i++) {
      const window = Array.from({ length: nearOf(size) + 1 }, (_, k) => card(`lib${size}`, size, 1_000_000 * size + i + k));
      assert.equal(new Set(window).size, window.length, `${size} cards, from ${i}: ${window}`);
    }
  }

  const photos = Array.from({ length: n }, (_, k) => photo(k));
  const firsts = new Set(Array.from({ length: n }, (_, s) => pickFor(photos, 'lib', s, '2026-12-02', 'off')!.photos[0]!.id));
  assert.equal(firsts.size, n, 'one slot after another, the whole library before any repeats');
  assert.deepEqual(pickFor(photos, 'lib', 5, '2026-12-02', 'off'), pickFor(photos, 'lib', 5, '2026-12-02', 'off'));
});

test('pick: the photos to go beside are others, and as many as there are', () => {
  const photos = Array.from({ length: 30 }, (_, k) => photo(k));
  for (let s = 0; s < 40; s++) {
    const p = pickFor(photos, 'lib', s, '2026-12-02', 'off')!.photos;
    assert.equal(new Set(p.map((x) => x.id)).size, p.length, `slot ${s}`);
    assert.equal(p.length, 6);
  }
  assert.equal(pickFor([photo(1), photo(2)], 'lib', 0, '2026-12-02', 'off')!.photos.length, 2);
  assert.equal(pickFor([photo(1)], 'lib', 0, '2026-12-02', 'off')!.photos.length, 1);
  assert.equal(pickFor([], 'lib', 0, '2026-12-02', 'off'), null);
});

test('pick: on this day, in other years; every other slot with `mix`, nothing else with `only`', () => {
  const photos = [photo(1, '2019-12-02'), photo(2, '2021-12-02'), photo(3, '2026-12-02'), photo(4, '2020-12-03'), photo(5, null), photo(6, '2018-06-01')];
  assert.deepEqual(onThisDay(photos, '2026-12-02').map((p) => p.id), ['f:1', 'f:2'], 'not today itself, nor the day after');
  for (let s = 0; s < 8; s++) {
    const p = pickFor(photos, 'lib', s, '2026-12-02', 'mix')!;
    assert.equal(p.memory, s % 2 === 0, `slot ${s}`);
    if (p.memory) assert.ok(['f:1', 'f:2'].includes(p.photos[0]!.id));
  }
  for (let s = 0; s < 4; s++) assert.ok(pickFor(photos, 'lib', s, '2026-12-02', 'only')!.memory);
  assert.equal(pickFor(photos, 'lib', 0, '2026-07-07', 'only'), null, 'a day without memories: nothing');
  assert.equal(pickFor(photos, 'lib', 0, '2026-07-07', 'mix')!.memory, false);
  assert.ok([0, 1, 2, 3].every((s) => !pickFor(photos, 'lib', s, '2026-12-02', 'off')!.memory));
});

test('pick: shapes and days', () => {
  assert.ok(sameShape({ w: 4, h: 3 }, { w: 16, h: 9 }));
  assert.ok(!sameShape({ w: 2, h: 3 }, { w: 3, h: 2 }));
  assert.ok(sameShape({ w: 1, h: 1 }, { w: 10, h: 11 }));
  assert.ok(sameShape({ w: 0, h: 0 }, { w: 3, h: 2 }), 'unknown is taken for landscape');
  assert.equal(localDay(new Date(2026, 11, 2, 23, 59).getTime()), '2026-12-02');
});
