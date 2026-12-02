import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_WORKDAY } from '@kiosko/sdk';
import { renderWidget, widgetState } from '@kiosko/sdk/testing';
import { demoLibrary } from './demo.ts';
import { show } from './interlude.ts';
import { createBaseContext, themeById } from '@kiosko/sdk';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { frame, memories } from './widget.ts';
import type { Library } from './types.ts';

const NOW = new Date(2026, 11, 2, 10, 42).getTime();
const lib = (over: Partial<Library>): Library => ({ key: 'x', provider: 'folder', photos: [], total: 0, readAt: NOW, ...over });
const sources = (l: Library) => ({ 'photos/library': l });

test('frame: the demo, at the shapes of the panels it is made for, inside its box, with its caption', () => {
  for (const [w, h] of [[1920, 462], [480, 480], [1280, 720], [450, 900], [320, 240], [120, 80]] as const) {
    const r = renderWidget(frame, { size: { w, h }, locale: 'es', now: NOW });
    assert.equal(r.error, undefined, `${w}×${h}`);
    assert.equal(r.outside, 0, `${w}×${h}`);
    if (w >= 320) assert.ok(r.texts.some((t) => /^Hace \d+ años?/.test(t)), `${w}×${h}: ${r.texts.join(' | ')}`);
  }
  const off = renderWidget(frame, { size: { w: 640, h: 400 }, locale: 'es', now: NOW, options: { showDate: false, showPlace: false } });
  assert.ok(!off.texts.some((t) => /Hace|·/.test(t)), off.texts.join(' | '));
});

test('frame: before the photos, with no folder chosen, with none found', () => {
  const opts = { size: { w: 640, h: 400 }, locale: 'es', now: NOW } as const;
  assert.deepEqual(renderWidget(frame, { ...opts, sources: {} }).texts, ['Buscando fotos…']);
  assert.deepEqual(renderWidget(frame, { ...opts, sources: sources(lib({ problem: 'unconfigured' })) }).texts, ['Aún no hay fotos elegidas', 'Elige una carpeta o tu Immich en Ajustes → Fuentes de datos']);
  assert.deepEqual(renderWidget(frame, { ...opts, sources: sources(lib({ problem: 'empty' })) }).texts, ['Aquí no hay fotos']);
  assert.equal(widgetState(frame, 'empty', { sources: sources(lib({ problem: 'empty' })) }), true);
  assert.equal(widgetState(frame, 'empty', { sources: sources(lib({ problem: 'unconfigured' })) }), false, 'shown, to say how');
  assert.equal(widgetState(frame, 'empty', { sources: sources(demoLibrary(NOW)) }), false);
});

test('memories: only photos of this day, with how long ago in big letters; nothing on other days', () => {
  const r = renderWidget(memories, { size: { w: 480, h: 320 }, locale: 'es', now: NOW });
  assert.ok(r.texts.some((t) => /^Hace \d+ años?/.test(t)), r.texts.join(' | '));
  assert.ok(r.texts.includes('Tal día como hoy'));
  const noDay = demoLibrary(NOW);
  noDay.photos = noDay.photos.map((p) => ({ ...p, day: '2020-07-07' }));
  assert.equal(widgetState(memories, 'empty', { sources: sources(noDay), now: NOW, workday: DEFAULT_WORKDAY } as never), true);
  assert.deepEqual(renderWidget(memories, { size: { w: 480, h: 320 }, locale: 'es', now: NOW, sources: sources(noDay) }).texts, ['No hay fotos de este día en otros años']);
});

test('show: a slideshow of the demo, the same for the same quarter hour, a crossfade between photos', async () => {
  const W = 640, H = 360;
  const ctx = async (seed: number) => ({ ...createBaseContext({ now: NOW, locale: 'es' }), options: { eachMs: 3000, motion: true, onThisDay: 'mix', showDate: true, showPlace: true }, width: W, height: H, seed, theme: themeById('midnight'), canvas: { createCanvas, loadImage }, sources: sources(demoLibrary(NOW)) });
  const player = (await show.prepare((await ctx(7)) as never))!;
  assert.ok(player.frames >= 2 * 36, `${player.frames} frames`);
  const shot = async (i: number) => {
    const c = createCanvas(W, H);
    await player.draw(c.getContext('2d') as never, i);
    return c.getContext('2d').getImageData(0, 0, W, H).data;
  };
  const diff = (a: Uint8ClampedArray, b: Uint8ClampedArray) => {
    let d = 0;
    for (let k = 0; k < a.length; k += 4 * 97) d += Math.abs(a[k]! - b[k]!);
    return d;
  };
  const a0 = await shot(0), a1 = await shot(30), b0 = await shot(40), mid = await shot(37);
  assert.ok(diff(a0, a1) > 0, 'it moves');
  assert.ok(diff(a1, b0) > diff(a0, a1), 'another photo');
  assert.ok(diff(mid, a1) > 0 && diff(mid, b0) > 0, 'in between, the crossfade');
  const again = (await show.prepare((await ctx(7)) as never))!;
  const c = createCanvas(W, H);
  await again.draw(c.getContext('2d') as never, 30);
  assert.equal(diff(c.getContext('2d').getImageData(0, 0, W, H).data, a1), 0, 'the same seed, the same show');
  assert.equal(show.skip!({ sources: sources(lib({ problem: 'empty' })), now: NOW, options: { onThisDay: 'mix' } as never }), true);
  assert.equal(show.skip!({ sources: sources(demoLibrary(NOW)), now: NOW, options: { onThisDay: 'mix' } as never }), false);
});
