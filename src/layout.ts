/**
 * Where photos go in a tile.
 *
 * One photo: cropped to fill the tile when the crop loses little or the
 * photo has the tile's shape (a landscape on a long panel shows its most
 * interesting band, as kiosko-plugin-art does), or whole, over a blurred,
 * darkened copy of itself, when the shapes fight (a portrait on a TV).
 *
 * Several, when the tile has room for them and the library has more of the
 * same shape: three landscapes side by side on a 1920×462 bar, two or three
 * portraits on a TV, landscapes one above the other on a phone held upright.
 */
import type { Box } from '@kiosko/sdk';
import { bestWindow, type Look } from './look.ts';

export type Fit = 'auto' | 'whole' | 'fill';

export interface Cell {
  /** Where in the tile. */
  box: Box;
  /** The part of the picture shown, in its pixels; for `whole`, all of it, painted at `dst`. */
  src: Box;
  dst: Box;
  mode: 'cover' | 'whole';
}

/** What a picture brings to the layout. */
export interface Shape {
  w: number;
  h: number;
  look: Pick<Look, 'rows' | 'cols'>;
}

/** A crop that keeps at least this much of the photo fills the tile even when its shape differs. */
export const COVER_KEEPS = 0.72;
/** Photos side by side only when one alone, whole, would cover less than this of the tile. */
export const SEVERAL_BELOW = 0.55;
/** The narrowest a photo is given beside others (px of the tile). */
export const MIN_CELL = 120;
export const MAX_CELLS = 4;

const shapeOf = (a: number) => (a > 1.15 ? 'landscape' : a < 0.87 ? 'portrait' : 'square');

/** How a photo of aspect `a` goes in a box of aspect `A`. */
export function modeFor(a: number, A: number, fit: Fit): 'cover' | 'whole' {
  if (fit !== 'auto') return fit === 'fill' ? 'cover' : 'whole';
  const keeps = Math.min(a / A, A / a);
  if (keeps >= COVER_KEEPS) return 'cover';
  // Of the same shape (both long, both tall): fill, showing the best band. A square or a mismatch: whole.
  const s = shapeOf(a);
  return s !== 'square' && s === shapeOf(A) ? 'cover' : 'whole';
}

/** The crop of an image of `iw`×`ih` that fills `box` (its most interesting part), or where it goes whole. */
export function place(iw: number, ih: number, box: Box, look: Shape['look'], mode: 'cover' | 'whole'): Pick<Cell, 'src' | 'dst'> {
  if (mode === 'whole') {
    const s = Math.min(box.w / iw, box.h / ih);
    const w = iw * s, h = ih * s;
    return { src: { x: 0, y: 0, w: iw, h: ih }, dst: { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h } };
  }
  const s = Math.max(box.w / iw, box.h / ih);
  const sw = Math.min(iw, box.w / s), sh = Math.min(ih, box.h / s);
  let sx = (iw - sw) / 2, sy = (ih - sh) / 2;
  if (sh < ih - 0.5) sy = bestWindow(look.rows, sh / ih) * ih;
  if (sw < iw - 0.5) sx = bestWindow(look.cols, sw / iw) * iw;
  return { src: { x: sx, y: sy, w: sw, h: sh }, dst: { ...box } };
}

/**
 * How many photos of aspect `a` a box of `w`×`h` has room for, side by side
 * (wide boxes) or one above the other (tall ones): 1 unless one alone would
 * cover little of it, and never more than `available`.
 */
export function cellsFor(w: number, h: number, a: number, available: number): { n: number; across: boolean } {
  const A = w / h;
  const keeps = Math.min(a / A, A / a);
  if (available < 2 || keeps >= SEVERAL_BELOW || shapeOf(a) === 'square') return { n: 1, across: true };
  const across = A > a;
  const room = across ? A / a : a / A;
  const along = across ? w : h;
  const n = Math.max(1, Math.min(MAX_CELLS, available, Math.round(room), Math.floor(along / MIN_CELL)));
  return { n, across };
}

/** The gap between photos side by side: a hairline of the background. */
export const gapFor = (box: Box) => Math.max(2, Math.round(Math.min(box.w, box.h) * 0.012));

/** The cells for these pictures in `box` (all of them, or just the first: see `cellsFor`, which picks how many). */
export function arrange(box: Box, pics: Shape[], o: { fit: Fit; several: boolean }): Cell[] {
  const first = pics[0];
  if (!first) return [];
  const a = first.w / first.h;
  const { n, across } = o.several && o.fit !== 'whole' ? cellsFor(box.w, box.h, a, pics.length) : { n: 1, across: true };
  if (n === 1) {
    const mode = modeFor(a, box.w / box.h, o.fit);
    return [{ box: { ...box }, mode, ...place(first.w, first.h, box, first.look, mode) }];
  }
  const gap = gapFor(box);
  const along = (across ? box.w : box.h) - gap * (n - 1);
  const cells: Cell[] = [];
  let at = across ? box.x : box.y;
  for (let k = 0; k < n; k++) {
    // Whole pixels, the last one taking what rounding left.
    const size = k === n - 1 ? (across ? box.x + box.w : box.y + box.h) - at : Math.round(along / n);
    const cb = across ? { x: at, y: box.y, w: size, h: box.h } : { x: box.x, y: at, w: box.w, h: size };
    const p = pics[k]!;
    const mode = modeFor(p.w / p.h, cb.w / cb.h, o.fit === 'whole' ? 'whole' : 'auto');
    cells.push({ box: cb, mode, ...place(p.w, p.h, cb, p.look, mode) });
    at += size + gap;
  }
  return cells;
}
