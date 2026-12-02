/**
 * The pictures of the README and the store (docs/), painted from the demo by
 * Kiosko's own compositor (its fonts, its themes): each widget at its
 * preferred size, the frame on the shapes it is made for, and a still of the
 * slideshow for the store.
 *
 *   node --conditions=source scripts/screenshots.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CANVAS, Registry, composeWidget, normalize } from '@kiosko/core';
import { createBaseContext, themeById } from '@kiosko/sdk';
import core from '@kiosko/plugin-core';
import plugin from '../src/index.ts';
import { demoLibrary } from '../src/demo.ts';
import { show } from '../src/interlude.ts';

const docs = join(import.meta.dirname, '..', 'docs');
mkdirSync(docs, { recursive: true });
const registry = new Registry();
registry.add(core);
registry.add(plugin, join(import.meta.dirname, '..'));
const now = new Date(2026, 11, 2, 10, 42).getTime();
const theme = themeById('midnight');
for (const locale of ['en']) {
  const cfg = normalize({ locale, theme: 'midnight', location: { latitude: 40.4168, longitude: -3.7038, name: 'Madrid' } });
  // `minute`: which of the demo's slots, so that the pictures show the different layouts.
  const paint = (type: string, width: number, height: number, file: string, minute = 0) => {
    const r = composeWidget({ cfg, registry, theme, type, width, height, now: now + minute * 60_000 } as never);
    writeFileSync(join(docs, file), r.canvas.toBuffer('image/png'));
    console.log(file);
  };
  const MINUTE = process.env.MINUTES ? process.env.MINUTES.split(',').map(Number) : [1, 1, 3, 5, 1, 0];
  paint('photos/frame', 640, 400, 'frame.png', MINUTE[0]);
  paint('photos/frame', 1920, 462, 'frame-bar.png', MINUTE[1]);
  paint('photos/frame', 1280, 720, 'frame-tv.png', MINUTE[2]);
  paint('photos/frame', 480, 480, 'frame-square.png', MINUTE[3]);
  paint('photos/frame', 450, 900, 'frame-phone.png', MINUTE[4]);
  paint('photos/memories', 480, 320, 'memories.png', MINUTE[5]);
}
// The slideshow, a second into its third photo, as the store's poster.
const W = 1280, H = 720;
const player = (await show.prepare({ ...createBaseContext({ now, locale: 'en' }), options: { eachMs: 7000, motion: true, onThisDay: 'mix', showDate: true, showPlace: true }, width: W, height: H, seed: 3, theme, canvas: CANVAS, sources: { 'photos/library': demoLibrary(now) } } as never))!;
const c = CANVAS.createCanvas(W, H);
await player.draw(c.getContext('2d') as never, Math.round(2.6 * 7 * 12));
writeFileSync(join(docs, 'show.jpg'), await c.encode('jpeg', 86));
console.log('show.jpg');
