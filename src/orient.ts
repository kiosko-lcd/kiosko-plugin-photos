/**
 * Turning a decoded photo the right way up. Skia does it by itself for
 * JPEGs (their EXIF orientation), but not for PNGs and WebPs, whose EXIF
 * blocks it ignores: for those, `upright` draws the picture turned.
 */
import type { Canvas, CanvasApi, Image } from '@kiosko/sdk';

/** Whether the decoder has already turned a picture with these first bytes: JPEG yes, PNG and WebP no. */
export function decoderTurns(head: Uint8Array): boolean {
  return head.length >= 2 && head[0] === 0xff && head[1] === 0xd8;
}

/**
 * The canvas transform that draws a stored picture, scaled to `sw`×`sh`
 * (its stored shape), as seen in a `W`×`H` box (EXIF orientations 1 to 8).
 */
export function orientTransform(orientation: number, W: number, H: number): [number, number, number, number, number, number] {
  switch (orientation) {
    case 2: return [-1, 0, 0, 1, W, 0];
    case 3: return [-1, 0, 0, -1, W, H];
    case 4: return [1, 0, 0, -1, 0, H];
    case 5: return [0, 1, 1, 0, 0, 0];
    case 6: return [0, 1, -1, 0, W, 0];
    case 7: return [0, -1, -1, 0, W, H];
    case 8: return [0, -1, 1, 0, 0, H];
    default: return [1, 0, 0, 1, 0, 0];
  }
}

/** `img` (stored pixels) turned by `orientation`: a new canvas, or the same image for 1. */
export function upright(canvas: Pick<CanvasApi, 'createCanvas'>, img: Image | Canvas, orientation: number): Image | Canvas {
  if (!(orientation >= 2 && orientation <= 8)) return img;
  const quarter = orientation >= 5;
  const W = quarter ? img.height : img.width;
  const H = quarter ? img.width : img.height;
  const c = canvas.createCanvas(W, H);
  const g = c.getContext('2d');
  g.setTransform(...orientTransform(orientation, W, H));
  g.drawImage(img, 0, 0, img.width, img.height);
  return c;
}
