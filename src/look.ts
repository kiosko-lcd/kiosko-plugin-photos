/**
 * What the widget needs to know about a photo to frame it, worked out once
 * from a thumbnail of it (about 96 px). The same reading as
 * kiosko-plugin-art's (look.ts there, without what finds a museum's colour
 * charts):
 *
 * - a background derived from its colours, for the bars around it and the
 *   caption panel: its average colour, darkened to a deep shade of itself;
 * - how "interesting" each row and each column is, for the smart crop: the
 *   local contrast (edges, texture, faces, figures) plus some colour, with
 *   flat areas (a sky, a wall, a mount, a frame) counting little. A long strip
 *   shows the band where that sum is highest.
 */

export type RGB = [number, number, number];

export interface Look {
  /** Deep shade of the picture's average colour: `rgb(…)`. */
  bg: string;
  bgRgb: RGB;
  /** Interest of each row (top to bottom) and column (left to right), 0..1, of the thumbnail. */
  rows: number[];
  cols: number[];
}

const lum = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** The background: the average colour, brought to about 9 % luminance, a third of the way to neutral. */
export function backgroundOf(mean: RGB): RGB {
  const l = Math.max(1, lum(...mean));
  const k = 24 / l;
  const neutral: RGB = [18, 18, 20];
  return mean.map((c, i) => Math.round(Math.min(255, c * k) * 0.66 + neutral[i]! * 0.34)) as RGB;
}

function smooth(v: number[], r: number): number[] {
  return v.map((_, i) => {
    let s = 0, n = 0;
    for (let j = Math.max(0, i - r); j <= Math.min(v.length - 1, i + r); j++) (s += v[j]!), n++;
    return s / n;
  });
}

const normalise = (v: number[]) => {
  const max = Math.max(...v, 1e-9);
  return v.map((x) => x / max);
};

/** Reads a thumbnail's pixels (RGBA, `w`×`h`). */
export function analyse(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number): Look {
  const L = new Float32Array(w * h);
  const sat = new Float32Array(w * h);
  const mean: RGB = [0, 0, 0];
  for (let i = 0; i < w * h; i++) {
    const r = rgba[i * 4]!, g = rgba[i * 4 + 1]!, b = rgba[i * 4 + 2]!;
    L[i] = lum(r, g, b);
    sat[i] = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
    mean[0] += r;
    mean[1] += g;
    mean[2] += b;
  }
  const n = Math.max(1, w * h);
  const avg = mean.map((c) => c / n) as RGB;
  const rows = new Array<number>(h).fill(0);
  const cols = new Array<number>(w).fill(0);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const gx = Math.abs(L[y * w + Math.min(w - 1, x + 1)]! - L[y * w + Math.max(0, x - 1)]!);
      const gy = Math.abs(L[Math.min(h - 1, y + 1) * w + x]! - L[Math.max(0, y - 1) * w + x]!);
      // Contrast, in 0..1 of the full range, and a little colour.
      const e = (gx + gy) / 255 + 0.12 * sat[i]!;
      rows[y]! += e;
      cols[x]! += e;
    }
  }
  const bgRgb = backgroundOf(avg);
  return {
    bg: `rgb(${bgRgb.join(',')})`,
    bgRgb,
    rows: normalise(smooth(rows.map((v) => v / w), 1)),
    cols: normalise(smooth(cols.map((v) => v / h), 1)),
  };
}

/**
 * Where a window of `frac` of the profile's length (0..1) is most
 * interesting: its start, as a fraction. A slight pull towards the middle
 * settles near-ties (a flat picture is cropped in the centre).
 */
export function bestWindow(profile: number[], frac: number): number {
  const n = profile.length;
  if (!n || frac >= 1) return 0;
  const win = Math.max(1, Math.min(n, Math.round(frac * n)));
  const last = n - win;
  let sum = 0;
  for (let i = 0; i < win; i++) sum += profile[i]!;
  let best = -Infinity, at = last / 2;
  for (let s = 0; s <= last; s++) {
    if (s > 0) sum += profile[s + win - 1]! - profile[s - 1]!;
    const centre = (s + win / 2) / n - 0.5;
    const score = sum / win - 0.08 * Math.abs(centre);
    if (score > best + 1e-9) {
      best = score;
      at = s;
    }
  }
  return Math.max(0, Math.min(1 - frac, at / n));
}

/** A flat look, before a picture is analysed. */
export const FLAT_LOOK: Look = { bg: 'rgb(20,20,22)', bgRgb: [20, 20, 22], rows: [1], cols: [1] };
