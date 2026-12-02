/**
 * A photo ready to paint: decoded at the size the tile needs (no bigger),
 * the right way up, with what the layout needs to know about it (its look:
 * a background colour and where it is interesting) and a tiny copy of it
 * that, stretched, is the soft blurred background behind a photo that
 * doesn't fill its tile.
 *
 * Memory is what a photo frame runs out of: a 12-megapixel photo is 48 MB
 * decoded, and a plugin run isolated may use 256 MB in all (Kiosko's own
 * code included). So an original is decoded once, one at a time, into a
 * copy of at most `MASTER` px (JPEG, in the cache: `cacheDir/scaled`, at
 * most `MAX_SCALED` files and `MAX_SCALED_BYTES`), and every size a tile
 * needs is made from that copy, cheaply, also the next times it is shown.
 * Immich's previews are already small and are used as they come (see
 * immich.ts). In memory, the last `KEEP` pictures.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import type { Canvas, CanvasApi, Image } from '@kiosko/sdk';
import { demoCanvas } from './demo.ts';
import { clientOf, previewFile, trim } from './immich.ts';
import { analyse, type Look } from './look.ts';
import { upright } from './orient.ts';
import type { Library, Photo } from './types.ts';

export interface Picture {
  photo: Photo;
  img: Image | Canvas;
  w: number;
  h: number;
  look: Look;
  /** A tiny copy (`BLUR_PX` on its long side): stretched, a blurred version of the photo. */
  blur: Canvas;
}

/** Long edges a photo is decoded at: a few steps, so a slightly bigger tile reuses the copy it has. */
export const STEPS = [320, 480, 720, 960, 1280, 1600, 2048];
/** The long edge of the copy every size is made from: a 1920-wide panel's whole width. */
export const MASTER = 2048;
export const BLUR_PX = 28;
export const KEEP = 8;
export const MAX_SCALED = 600;
export const MAX_SCALED_BYTES = 200 * 1024 * 1024;

/** The step at or above `px`. */
export const stepFor = (px: number) => STEPS.find((s) => s >= px) ?? STEPS[STEPS.length - 1]!;

/** The long edge a photo of `pw`×`ph` needs to cover `bw`×`bh` (times `zoom`, for a slow zoom into it). */
export function neededPx(pw: number, ph: number, bw: number, bh: number, zoom = 1): number {
  if (!(pw > 0 && ph > 0)) return Math.max(bw, bh) * 1.5 * zoom;
  const s = Math.max(bw / pw, bh / ph);
  return Math.max(pw, ph) * s * zoom;
}

/** Look and blur of an image. */
export function describe(canvas: Pick<CanvasApi, 'createCanvas'>, img: Image | Canvas, w: number, h: number): { look: Look; blur: Canvas } {
  const k = 96 / Math.max(w, h);
  const tw = Math.max(1, Math.round(w * k)), th = Math.max(1, Math.round(h * k));
  const t = canvas.createCanvas(tw, th);
  const tg = t.getContext('2d');
  tg.imageSmoothingEnabled = true;
  tg.imageSmoothingQuality = 'high';
  tg.drawImage(img, 0, 0, tw, th);
  const look = analyse(tg.getImageData(0, 0, tw, th).data, tw, th);
  const b = BLUR_PX / Math.max(w, h);
  const blur = canvas.createCanvas(Math.max(2, Math.round(w * b)), Math.max(2, Math.round(h * b)));
  const bg = blur.getContext('2d');
  bg.imageSmoothingEnabled = true;
  bg.imageSmoothingQuality = 'high';
  bg.drawImage(t, 0, 0, blur.width, blur.height);
  return { look, blur };
}

export interface LoadContext {
  canvas: CanvasApi;
  cacheDir: string;
  /** The plugin's data folder: where an Immich client is rebuilt from (see immich.ts `clientOf`). */
  dataDir?: string;
  signal?: AbortSignal;
}

const pictures = new Map<string, Promise<Picture>>();
/** The same, once decoded: what a paint (which can't wait) finds by key. */
const ready = new Map<string, Picture>();

/** Pictures in memory, for the tests (and as a process that has just started has them: none). */
export function forgetPictures(): void {
  pictures.clear();
  ready.clear();
}

/**
 * The key of a photo at a size: the same in every process, so that data
 * naming it (see widget.ts `Shot`) means the same picture wherever it is
 * painted.
 */
export function pictureKey(lib: Pick<Library, 'client'>, photo: Pick<Photo, 'id' | 'kind'>, px: number): string {
  return `${photo.id}|${photo.kind === 'immich' ? (lib.client ?? '') : ''}|${stepFor(px)}`;
}

/** The picture of a key, if this process has decoded it. */
export function readyPicture(key: string): Picture | undefined {
  return ready.get(key);
}

/** `photo` at a long edge of at least `px` (or all it has), the right way up. The same promise for every tile asking. */
export function loadPicture(ctx: LoadContext, lib: Library, photo: Photo, px: number): Promise<Picture> {
  const step = stepFor(px);
  const key = pictureKey(lib, photo, px);
  const had = pictures.get(key);
  if (had) {
    // The most recent last: what is shown now stays when others go.
    pictures.delete(key);
    pictures.set(key, had);
    return had;
  }
  const p = decode(ctx, lib, photo, step);
  pictures.set(key, p);
  p.then(
    (pic) => {
      if (pictures.get(key) === p) ready.set(key, pic);
    },
    () => pictures.delete(key),
  );
  while (pictures.size > KEEP) {
    const old = pictures.keys().next().value!;
    pictures.delete(old);
    ready.delete(old);
  }
  return p;
}

/** Starts decoding `photo` if it isn't already, for a paint that found it missing; failures are left for the next try. */
export function ensurePicture(ctx: LoadContext, lib: Library, photo: Photo, px: number): void {
  if (pictures.has(pictureKey(lib, photo, px))) return;
  loadPicture(ctx, lib, photo, px).catch(() => undefined);
}

async function decode(ctx: LoadContext, lib: Library, photo: Photo, step: number): Promise<Picture> {
  const { canvas } = ctx;
  let img: Image | Canvas;
  if (photo.kind === 'demo') img = demoCanvas(canvas, photo.ref);
  else if (photo.kind === 'immich') {
    const client = clientOf(lib.client, ctx.dataDir);
    if (!client || !lib.client) throw new Error('Immich is not set up');
    const file = await previewFile(client, lib.client, photo.ref, ctx.cacheDir, ctx.signal);
    img = await scaled(canvas, file, step);
  } else img = await fromFolder(ctx, photo, step);
  const w = img.width, h = img.height;
  return { photo, img, w, h, ...describe(canvas, img, w, h) };
}

/** One decode at a time: an original is tens of MB while it is, and several tiles ask at once. */
let gate: Promise<unknown> = Promise.resolve();
function oneAtATime<T>(job: () => Promise<T>): Promise<T> {
  const run = gate.then(job, job);
  gate = run.catch(() => undefined);
  return run;
}

/** `decodeScaled`, waiting its turn. */
const scaled = (canvas: CanvasApi, src: string | Uint8Array, step: number) => oneAtATime(() => decodeScaled(canvas, src, step));

/**
 * An image file decoded at a long edge of `step` at most: off the paint
 * thread where Kiosko can (`loadImageScaled`, Kiosko 0.2.6 and later, in
 * its own process), else decoded here and drawn smaller (an isolated
 * plugin's process has no `loadImageScaled`).
 */
async function decodeScaled(canvas: CanvasApi, src: string | Uint8Array, step: number): Promise<Image | Canvas> {
  if (canvas.loadImageScaled) return canvas.loadImageScaled(src, { width: step, height: step, fit: 'contain' });
  const img = await canvas.loadImage(typeof src === 'string' ? await readFile(src) : Buffer.from(src));
  const k = step / Math.max(img.width, img.height);
  if (k >= 1) return img;
  const c = canvas.createCanvas(Math.max(1, Math.round(img.width * k)), Math.max(1, Math.round(img.height * k)));
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, c.width, c.height);
  return c;
}

const masters = new Map<string, Promise<string>>();

/**
 * The cache's copy of a photo of the folder, at most `MASTER` px, upright and
 * without EXIF: made once from the original (one original at a time), then
 * reused for every size.
 */
async function masterOf(ctx: LoadContext, photo: Photo): Promise<string> {
  const { canvas } = ctx;
  const s = await stat(photo.ref);
  const dir = join(ctx.cacheDir, 'scaled');
  const file = join(dir, `${createHash('sha1').update(`${photo.ref}\n${s.size}\n${Math.round(s.mtimeMs)}\n${MASTER}`).digest('hex')}.jpg`);
  try {
    await stat(file);
    return file;
  } catch {
    /* not made yet */
  }
  const had = masters.get(file);
  if (had) return had;
  const made = oneAtATime(async () => {
    // JPEGs come out of the decoder turned by their EXIF orientation; PNGs and WebPs are turned here.
    const decoded = await decodeScaled(canvas, photo.ref, MASTER);
    const turned = /\.jpe?g$/i.test(extname(photo.ref)) ? decoded : upright(canvas, decoded, photo.orientation);
    const c = canvas.createCanvas(turned.width, turned.height);
    c.getContext('2d').drawImage(turned, 0, 0);
    const bytes = await c.encode('jpeg', 90);
    await mkdir(dir, { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, bytes);
    await rename(tmp, file);
    await trim(dir, MAX_SCALED, MAX_SCALED_BYTES).catch(() => undefined);
    return file;
  });
  masters.set(file, made);
  try {
    return await made;
  } finally {
    masters.delete(file);
  }
}

/** A photo of the folder at `step`: from its copy in the cache (made first if need be). */
async function fromFolder(ctx: LoadContext, photo: Photo, step: number): Promise<Image | Canvas> {
  const file = await masterOf(ctx, photo);
  return step >= MASTER ? oneAtATime(async () => ctx.canvas.loadImage(await readFile(file))) : scaled(ctx.canvas, file, step);
}
