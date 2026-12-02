/**
 * Test pictures made here, for the tests and `scripts/make-test-pictures.ts`:
 * small JPEGs, PNGs and WebPs with an EXIF block written by `exifBlock`
 * (orientation, date taken and its offset, GPS), in both byte orders.
 *
 * Each shows an upright "F" in its colours once turned by its orientation:
 * the stored pixels are the picture turned the other way, as a camera held
 * sideways stores them. So a decoder that honours the orientation paints
 * them all the same way up, and the tests can check it.
 */
import type { Canvas } from '@napi-rs/canvas';

export interface ExifSpec {
  orientation?: number;
  /** `YYYY:MM:DD HH:MM:SS`, as EXIF writes it. */
  taken?: string;
  offset?: string;
  gps?: { lat: number; lon: number };
  /** Byte order: Intel (`II`, most cameras) or Motorola (`MM`). */
  order?: 'II' | 'MM';
}

/** A TIFF block with IFD0 (orientation, pointers), the Exif IFD (dates) and the GPS IFD. */
export function exifBlock(s: ExifSpec): Uint8Array {
  const le = (s.order ?? 'II') === 'II';
  type Tag = { tag: number; type: number; count: number; data: Uint8Array };
  const bytes = (n: number) => new Uint8Array(n);
  const u16 = (v: number) => {
    const b = bytes(2);
    new DataView(b.buffer).setUint16(0, v, le);
    return b;
  };
  const u32 = (v: number) => {
    const b = bytes(4);
    new DataView(b.buffer).setUint32(0, v, le);
    return b;
  };
  const text = (str: string) => new Uint8Array([...Buffer.from(`${str}\0`, 'latin1')]);
  const rationals = (vals: [number, number][]) => {
    const b = bytes(vals.length * 8);
    const v = new DataView(b.buffer);
    vals.forEach(([a, d], i) => {
      v.setUint32(i * 8, a, le);
      v.setUint32(i * 8 + 4, d, le);
    });
    return b;
  };
  const dms = (deg: number): [number, number][] => {
    const a = Math.abs(deg);
    const d = Math.floor(a);
    const m = Math.floor((a - d) * 60);
    const sec = Math.round(((a - d) * 60 - m) * 60 * 100);
    return [[d, 1], [m, 1], [sec, 100]];
  };
  const exifTags: Tag[] = [];
  if (s.taken) exifTags.push({ tag: 0x9003, type: 2, count: s.taken.length + 1, data: text(s.taken) });
  if (s.offset) exifTags.push({ tag: 0x9011, type: 2, count: s.offset.length + 1, data: text(s.offset) });
  const gpsTags: Tag[] = s.gps
    ? [
        { tag: 0x0001, type: 2, count: 2, data: text(s.gps.lat < 0 ? 'S' : 'N') },
        { tag: 0x0002, type: 5, count: 3, data: rationals(dms(s.gps.lat)) },
        { tag: 0x0003, type: 2, count: 2, data: text(s.gps.lon < 0 ? 'W' : 'E') },
        { tag: 0x0004, type: 5, count: 3, data: rationals(dms(s.gps.lon)) },
      ]
    : [];

  // Layout: header (8), IFD0, Exif IFD, GPS IFD, then the values that don't fit in an entry.
  const ifdSize = (n: number) => 2 + n * 12 + 4;
  const ifd0Count = (s.orientation ? 1 : 0) + (exifTags.length ? 1 : 0) + (gpsTags.length ? 1 : 0);
  const ifd0At = 8;
  const exifAt = ifd0At + ifdSize(ifd0Count);
  const gpsAt = exifAt + (exifTags.length ? ifdSize(exifTags.length) : 0);
  let dataAt = gpsAt + (gpsTags.length ? ifdSize(gpsTags.length) : 0);
  const ifd0: Tag[] = [];
  if (s.orientation) ifd0.push({ tag: 0x0112, type: 3, count: 1, data: u16(s.orientation) });
  if (exifTags.length) ifd0.push({ tag: 0x8769, type: 4, count: 1, data: u32(exifAt) });
  if (gpsTags.length) ifd0.push({ tag: 0x8825, type: 4, count: 1, data: u32(gpsAt) });

  const parts: Uint8Array[] = [new Uint8Array([...Buffer.from(le ? 'II' : 'MM', 'latin1')]), u16(42), u32(ifd0At)];
  const extra: Uint8Array[] = [];
  const writeIfd = (tags: Tag[]) => {
    parts.push(u16(tags.length));
    for (const t of tags) {
      parts.push(u16(t.tag), u16(t.type), u32(t.count));
      if (t.data.length <= 4) {
        const slot = bytes(4);
        slot.set(t.data);
        parts.push(slot);
      } else {
        parts.push(u32(dataAt));
        extra.push(t.data);
        dataAt += t.data.length + (t.data.length & 1);
        if (t.data.length & 1) extra.push(bytes(1));
      }
    }
    parts.push(u32(0));
  };
  writeIfd(ifd0);
  if (exifTags.length) writeIfd(exifTags);
  if (gpsTags.length) writeIfd(gpsTags);
  return Buffer.concat([...parts, ...extra]);
}

/** `jpeg` with an APP1 Exif segment holding `tiff`, right after its SOI. */
export function withJpegExif(jpeg: Uint8Array, tiff: Uint8Array): Uint8Array {
  const payload = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const head = Buffer.alloc(4);
  head[0] = 0xff;
  head[1] = 0xe1;
  head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([jpeg.subarray(0, 2), head, payload, jpeg.subarray(2)]);
}

/** `png` with an eXIf chunk holding `tiff`, after its IHDR. */
export function withPngExif(png: Uint8Array, tiff: Uint8Array): Uint8Array {
  const ihdrEnd = 8 + 12 + new DataView(png.buffer, png.byteOffset).getUint32(8);
  const chunk = Buffer.alloc(12 + tiff.length);
  chunk.writeUInt32BE(tiff.length, 0);
  chunk.write('eXIf', 4, 'latin1');
  Buffer.from(tiff).copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 8 + tiff.length)), 8 + tiff.length);
  return Buffer.concat([png.subarray(0, ihdrEnd), chunk, png.subarray(ihdrEnd)]);
}

/** `webp` with an EXIF chunk holding `tiff` at the end (and the RIFF size fixed). */
export function withWebpExif(webp: Uint8Array, tiff: Uint8Array): Uint8Array {
  const pad = tiff.length & 1;
  const chunk = Buffer.alloc(8 + tiff.length + pad);
  chunk.write('EXIF', 0, 'latin1');
  chunk.writeUInt32LE(tiff.length, 4);
  Buffer.from(tiff).copy(chunk, 8);
  const out = Buffer.concat([webp, chunk]);
  out.writeUInt32LE(out.length - 8, 4);
  return out;
}

let crcTable: Uint32Array | null = null;
function crc32(b: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** The colours of the upright "F": what the tests look for once a picture is decoded. */
export const F_INK = [230, 60, 40] as const;
export const F_PAPER = [30, 80, 200] as const;

/** Where the "F" is, in fractions of the upright picture: a stem on the left, a bar at the top, a shorter one in the middle. */
export function inF(fx: number, fy: number): boolean {
  if (fx >= 0.15 && fx < 0.35 && fy >= 0.1 && fy < 0.9) return true;
  if (fx >= 0.15 && fx < 0.85 && fy >= 0.1 && fy < 0.3) return true;
  return fx >= 0.15 && fx < 0.65 && fy >= 0.45 && fy < 0.6;
}

/**
 * The stored pixels of a `W`×`H` (as seen) picture of the "F" with
 * `orientation`: turned the other way, so that turning it by the
 * orientation shows the "F" upright.
 */
export function storedF(createCanvas: (w: number, h: number) => Canvas, W: number, H: number, orientation: number): Canvas {
  const quarter = orientation >= 5;
  const sw = quarter ? H : W, sh = quarter ? W : H;
  const c = createCanvas(sw, sh);
  const g = c.getContext('2d');
  const img = g.createImageData(sw, sh);
  // For each pixel as seen, where it is stored (see EXIF's orientations).
  const storedOf = (x: number, y: number): [number, number] => {
    switch (orientation) {
      case 2: return [W - 1 - x, y];
      case 3: return [W - 1 - x, H - 1 - y];
      case 4: return [x, H - 1 - y];
      case 5: return [y, x];
      case 6: return [y, sh - 1 - x];
      case 7: return [sw - 1 - y, sh - 1 - x];
      case 8: return [sw - 1 - y, x];
      default: return [x, y];
    }
  };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const [sx, sy] = storedOf(x, y);
      const ink = inF((x + 0.5) / W, (y + 0.5) / H);
      const col = ink ? F_INK : F_PAPER;
      const i = (sy * sw + sx) * 4;
      img.data[i] = col[0];
      img.data[i + 1] = col[1];
      img.data[i + 2] = col[2];
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return c;
}
