/**
 * What a photo says about itself, from its first bytes and without decoding
 * it: its size, how it is turned (EXIF orientation), when it was taken and
 * where. JPEG (APP1 Exif), PNG (eXIf) and WebP (EXIF chunk); a small reader
 * of TIFF directories of our own, nothing more. It never throws: what it
 * can't read is left out.
 *
 * Skia already turns a photo the right way up when it decodes it; the
 * orientation is read here only to know its shape (a portrait taken with
 * the phone sideways is stored landscape) before decoding it.
 */

export interface PhotoMeta {
  /** Width and height as stored (before the orientation is applied); 0 when unknown. */
  w: number;
  h: number;
  /** EXIF orientation, 1 to 8; 1 when there is none. */
  orientation: number;
  /** When it was taken, as the camera's clock said it: `YYYY-MM-DDTHH:MM:SS`. */
  taken: string | null;
  /** The camera's offset from UTC then (`+02:00`), when it wrote one. */
  offset: string | null;
  /** Where, in degrees, when it has GPS. */
  gps: { lat: number; lon: number } | null;
}

/** How many bytes of a file are worth reading for this: the Exif block is near the start. */
export const HEAD_BYTES = 64 * 1024;

/** Width and height as seen, with the orientation applied (5 to 8 are turned a quarter). */
export function seenSize(m: Pick<PhotoMeta, 'w' | 'h' | 'orientation'>): { w: number; h: number } {
  return m.orientation >= 5 && m.orientation <= 8 ? { w: m.h, h: m.w } : { w: m.w, h: m.h };
}

const EMPTY = (): PhotoMeta => ({ w: 0, h: 0, orientation: 1, taken: null, offset: null, gps: null });

/** Reads a JPEG, PNG or WebP's header; null if it is none of those. */
export function readMeta(b: Uint8Array): PhotoMeta | null {
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) return readJpeg(b);
  if (b.length >= 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return readPng(b);
  if (b.length >= 16 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return readWebp(b);
  return null;
}

const ascii = (b: Uint8Array, at: number, n: number) => {
  let s = '';
  for (let i = at; i < Math.min(b.length, at + n); i++) s += String.fromCharCode(b[i]!);
  return s;
};

function readJpeg(b: Uint8Array): PhotoMeta {
  const m = EMPTY();
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) break;
    const marker = b[i + 1]!;
    if (marker === 0xff) {
      i++;
      continue;
    }
    // Markers without a length: SOI, TEM, RSTn.
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    // Start of scan or end: the header is over.
    if (marker === 0xda || marker === 0xd9) break;
    const len = v.getUint16(i + 2);
    if (len < 2) break;
    const body = i + 4;
    if (marker === 0xe1 && ascii(b, body, 6) === 'Exif\0\0') readTiff(b.subarray(body + 6, Math.min(b.length, i + 2 + len)), m);
    // Frame headers, but not DHT (C4), JPG (C8) or DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc && body + 5 <= b.length) {
      m.h = v.getUint16(body + 1);
      m.w = v.getUint16(body + 3);
      break;
    }
    i += 2 + len;
  }
  return m;
}

function readPng(b: Uint8Array): PhotoMeta {
  const m = EMPTY();
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  m.w = v.getUint32(16);
  m.h = v.getUint32(20);
  let i = 8;
  while (i + 12 <= b.length) {
    const len = v.getUint32(i);
    const type = ascii(b, i + 4, 4);
    if (type === 'eXIf') readTiff(b.subarray(i + 8, Math.min(b.length, i + 8 + len)), m);
    if (type === 'IDAT' || type === 'IEND') break;
    i += 12 + len;
  }
  return m;
}

function readWebp(b: Uint8Array): PhotoMeta {
  const m = EMPTY();
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let i = 12;
  while (i + 8 <= b.length) {
    const type = ascii(b, i, 4);
    const len = v.getUint32(i + 4, true);
    const body = i + 8;
    if (type === 'VP8 ' && body + 10 <= b.length) {
      m.w = v.getUint16(body + 6, true) & 0x3fff;
      m.h = v.getUint16(body + 8, true) & 0x3fff;
    } else if (type === 'VP8L' && body + 5 <= b.length) {
      const bits = v.getUint32(body + 1, true);
      m.w = (bits & 0x3fff) + 1;
      m.h = ((bits >> 14) & 0x3fff) + 1;
    } else if (type === 'VP8X' && body + 10 <= b.length) {
      m.w = 1 + (b[body + 4]! | (b[body + 5]! << 8) | (b[body + 6]! << 16));
      m.h = 1 + (b[body + 7]! | (b[body + 8]! << 8) | (b[body + 9]! << 16));
    } else if (type === 'EXIF') {
      // Some writers put the JPEG's "Exif\0\0" in front of the TIFF data.
      const start = ascii(b, body, 6) === 'Exif\0\0' ? body + 6 : body;
      readTiff(b.subarray(start, Math.min(b.length, body + len)), m);
    }
    i = body + len + (len & 1);
  }
  return m;
}

const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };

/** Reads the tags we need from a TIFF block (Exif's own format) into `m`. */
export function readTiff(t: Uint8Array, m: PhotoMeta): void {
  if (t.length < 8) return;
  const order = ascii(t, 0, 2);
  if (order !== 'II' && order !== 'MM') return;
  const le = order === 'II';
  const v = new DataView(t.buffer, t.byteOffset, t.byteLength);
  const u16 = (at: number) => (at + 2 <= t.length ? v.getUint16(at, le) : 0);
  const u32 = (at: number) => (at + 4 <= t.length ? v.getUint32(at, le) : 0);
  if (u16(2) !== 42) return;

  interface Entry {
    tag: number;
    type: number;
    count: number;
    /** Where the value is: in the entry itself when it fits in 4 bytes, else at the offset it holds. */
    at: number;
  }
  const ifd = (offset: number): Entry[] => {
    if (offset < 8 || offset + 2 > t.length) return [];
    const n = Math.min(u16(offset), 512);
    const out: Entry[] = [];
    for (let k = 0; k < n; k++) {
      const e = offset + 2 + k * 12;
      if (e + 12 > t.length) break;
      const type = u16(e + 2);
      const count = u32(e + 4);
      const size = (TYPE_SIZE[type] ?? 0) * count;
      out.push({ tag: u16(e), type, count, at: size <= 4 ? e + 8 : u32(e + 8) });
    }
    return out;
  };
  const num = (e: Entry | undefined): number | null => {
    if (!e) return null;
    if (e.type === 3) return u16(e.at);
    if (e.type === 4) return u32(e.at);
    return null;
  };
  const text = (e: Entry | undefined): string | null => {
    if (!e || e.type !== 2 || e.at + e.count > t.length) return null;
    // Up to the first NUL, trimmed.
    const s = ascii(t, e.at, e.count).split('\0')[0]!.trim();
    return s || null;
  };
  const rationals = (e: Entry | undefined, n: number): number[] | null => {
    if (!e || (e.type !== 5 && e.type !== 10) || e.count < n || e.at + n * 8 > t.length) return null;
    const out: number[] = [];
    for (let k = 0; k < n; k++) {
      const a = e.type === 5 ? u32(e.at + k * 8) : v.getInt32(e.at + k * 8, le);
      const d = e.type === 5 ? u32(e.at + k * 8 + 4) : v.getInt32(e.at + k * 8 + 4, le);
      out.push(d ? a / d : 0);
    }
    return out;
  };
  const find = (list: Entry[], tag: number) => list.find((e) => e.tag === tag);

  const ifd0 = ifd(u32(4));
  const o = num(find(ifd0, 0x0112));
  if (o && o >= 1 && o <= 8) m.orientation = o;
  const exif = ifd(num(find(ifd0, 0x8769)) ?? 0);
  const taken = text(find(exif, 0x9003)) ?? text(find(exif, 0x9004)) ?? text(find(ifd0, 0x0132));
  const iso = exifDate(taken);
  if (iso) m.taken = iso;
  // The size, for a JPEG whose frame header lies past the bytes read (its own comes after and wins).
  const pw = num(find(exif, 0xa002)), ph = num(find(exif, 0xa003));
  if (!m.w && !m.h && pw && ph) {
    m.w = pw;
    m.h = ph;
  }
  const offset = text(find(exif, 0x9011)) ?? text(find(exif, 0x9010));
  if (offset && /^[+-]\d\d:\d\d$/.test(offset)) m.offset = offset;
  const gps = ifd(num(find(ifd0, 0x8825)) ?? 0);
  const lat = rationals(find(gps, 0x0002), 3);
  const lon = rationals(find(gps, 0x0004), 3);
  if (lat && lon) {
    const deg = (r: number[]) => r[0]! + r[1]! / 60 + r[2]! / 3600;
    const la = deg(lat) * (text(find(gps, 0x0001)) === 'S' ? -1 : 1);
    const lo = deg(lon) * (text(find(gps, 0x0003)) === 'W' ? -1 : 1);
    // 0,0 is a camera that had no fix, not the Gulf of Guinea.
    if (Number.isFinite(la) && Number.isFinite(lo) && Math.abs(la) <= 90 && Math.abs(lo) <= 180 && (la !== 0 || lo !== 0)) m.gps = { lat: la, lon: lo };
  }
}

/** `2019:08:12 18:03:07` (EXIF's way) as `2019-08-12T18:03:07`; null for a blank or impossible one. */
export function exifDate(s: string | null): string | null {
  const r = s && /^(\d{4})[:-](\d\d)[:-](\d\d)[ T](\d\d):(\d\d)(?::(\d\d))?/.exec(s);
  if (!r) return null;
  const [y, mo, d, h, mi, se] = [r[1], r[2], r[3], r[4], r[5], r[6] ?? '00'].map(Number) as [number, number, number, number, number, number];
  // Cameras with no clock set write zeros, or 1970, or a 2000-01-01 of their own: no date.
  if (y < 1900 || mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || se > 59) return null;
  return `${r[1]}-${r[2]}-${r[3]}T${r[4]}:${r[5]}:${String(se).padStart(2, '0')}`;
}

/**
 * The date in a file's name, for photos without EXIF (screenshots, some
 * phones, WhatsApp): `IMG_20190812_180307`, `PXL_20230101_…`,
 * `2019-08-12 18.03.07`, `IMG-20190812-WA0003`. Only plausible dates.
 */
export function dateFromName(name: string): string | null {
  // The time may run into milliseconds (Pixel phones: `PXL_20230101_101500123`).
  const r = /(?:^|[^\d])((?:19|20)\d\d)[-_.]?(0[1-9]|1[0-2])[-_.]?(0[1-9]|[12]\d|3[01])(?:[-_. T]?(\d\d)[-_.:]?(\d\d)[-_.:]?(\d\d)\d{0,3})?(?!\d)/.exec(name);
  if (!r) return null;
  const hh = r[4] && Number(r[4]) < 24 ? r[4] : '12';
  const mm = r[5] && Number(r[5]) < 60 ? r[5] : '00';
  const ss = r[6] && Number(r[6]) < 60 ? r[6] : '00';
  return `${r[1]}-${r[2]}-${r[3]}T${hh}:${mm}:${ss}`;
}

/** A local date-time (`YYYY-MM-DDTHH:MM:SS`) as epoch ms: at its offset when known, else in this machine's zone. */
export function epochOf(local: string, offset: string | null): number {
  if (offset) {
    const t = Date.parse(`${local}${offset}`);
    if (Number.isFinite(t)) return t;
  }
  const [d, tm] = local.split('T') as [string, string];
  const [y, mo, da] = d.split('-').map(Number) as [number, number, number];
  const [h, mi, s] = (tm ?? '12:00:00').split(':').map(Number) as [number, number, number];
  return new Date(y, mo - 1, da, h, mi, s).getTime();
}
