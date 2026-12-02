/**
 * For the gallery, the editor and the tests, where there is no library: a
 * few photos painted here (a sunset by the sea, a mountain lake, a city at
 * night, an autumn path, a lavender field, a birthday cake, a cabin in the
 * snow), with dates and places that make the captions and "on this day"
 * look as they would. Nobody's photos; nothing downloaded.
 */
import type { Canvas, CanvasApi, Graphics } from '@kiosko/sdk';
import type { Library, Photo } from './types.ts';

/** A seeded random sequence (mulberry32): the same picture every time. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Painter = (g: Graphics, W: number, H: number, r: () => number) => void;

const sky = (g: Graphics, H: number, W: number, stops: [number, string][], to = H) => {
  const grad = g.createLinearGradient(0, 0, 0, to);
  for (const [at, c] of stops) grad.addColorStop(at, c);
  g.fillStyle = grad;
  g.fillRect(0, 0, W, to);
};

const glow = (g: Graphics, x: number, y: number, r: number, inner: string, outer: string) => {
  const grad = g.createRadialGradient(x, y, 0, x, y, r);
  grad.addColorStop(0, inner);
  grad.addColorStop(1, outer);
  g.fillStyle = grad;
  g.fillRect(x - r, y - r, r * 2, r * 2);
};

/** A ridge line across the picture, filled down to `bottom`. */
const ridge = (g: Graphics, W: number, base: number, amp: number, freq: number, phase: number, color: string, bottom: number, jag = 0, r?: () => number) => {
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(0, bottom);
  for (let x = 0; x <= W; x += 3) {
    const n = Math.sin((x / W) * Math.PI * freq + phase) + 0.45 * Math.sin((x / W) * Math.PI * freq * 2.7 + phase * 1.9) + (jag && r ? (r() - 0.5) * jag : 0);
    g.lineTo(x, base - amp * n);
  }
  g.lineTo(W, bottom);
  g.closePath();
  g.fill();
};

const SCENES: { paint: Painter; portrait?: boolean; square?: boolean }[] = [
  // Sunset by the sea.
  {
    paint(g, W, H, r) {
      sky(g, H, W, [[0, '#1d2550'], [0.38, '#7a3e6e'], [0.6, '#e7774b'], [0.72, '#f6c36b']], H * 0.72);
      glow(g, W * 0.62, H * 0.66, H * 0.42, 'rgba(255,214,140,0.85)', 'rgba(255,170,90,0)');
      g.fillStyle = '#ffe2a6';
      g.beginPath();
      g.arc(W * 0.62, H * 0.665, H * 0.06, 0, Math.PI * 2);
      g.fill();
      const sea = g.createLinearGradient(0, H * 0.7, 0, H);
      sea.addColorStop(0, '#c4695a');
      sea.addColorStop(0.4, '#5b3a5c');
      sea.addColorStop(1, '#1a1c34');
      g.fillStyle = sea;
      g.fillRect(0, H * 0.7, W, H * 0.3);
      // The sun's path on the water.
      for (let k = 0; k < 70; k++) {
        const y = H * 0.71 + (H * 0.29 * k) / 70;
        const w = (W * 0.05 + (k / 70) * W * 0.12) * (0.4 + r() * 0.8);
        g.fillStyle = `rgba(255,214,150,${0.55 - (k / 70) * 0.4})`;
        g.fillRect(W * 0.62 - w / 2 + (r() - 0.5) * W * 0.03, y, w, Math.max(1, H * 0.004));
      }
      // Rocks and a pier at the left.
      g.fillStyle = '#120f1f';
      g.beginPath();
      g.moveTo(0, H);
      g.lineTo(0, H * 0.74);
      for (const [x, y] of [[0.05, 0.75], [0.09, 0.8], [0.13, 0.77], [0.19, 0.82], [0.24, 0.8], [0.3, 0.87], [0.36, 0.92], [0.4, 1]] as const) g.lineTo(W * x, H * y);
      g.closePath();
      g.fill();
      g.fillStyle = '#120f1f';
      g.fillRect(W * 0.18, H * 0.73, W * 0.3, H * 0.012);
      for (let k = 0; k < 7; k++) g.fillRect(W * (0.2 + k * 0.04), H * 0.73, W * 0.004, H * 0.06);
    },
  },
  // A mountain lake.
  {
    paint(g, W, H, r) {
      sky(g, H, W, [[0, '#3f7fc4'], [0.55, '#9cc7e8'], [1, '#d9ecf5']], H * 0.55);
      for (let k = 0; k < 5; k++) glow(g, W * (0.1 + r() * 0.8), H * (0.08 + r() * 0.18), W * (0.07 + r() * 0.06), 'rgba(255,255,255,0.75)', 'rgba(255,255,255,0)');
      // Peaks: a line through high and low points, sharp at the top.
      const peaks: [number, number][] = [[0, H * 0.4]];
      for (let x = W * 0.06; x < W; x += W * (0.08 + r() * 0.08)) peaks.push([x, H * (r() < 0.5 ? 0.16 + r() * 0.12 : 0.32 + r() * 0.08)]);
      peaks.push([W, H * 0.36]);
      const range = (fill: string) => {
        g.fillStyle = fill;
        g.beginPath();
        g.moveTo(0, H * 0.56);
        for (const [x, y] of peaks) g.lineTo(x, y);
        g.lineTo(W, H * 0.56);
        g.closePath();
        g.fill();
      };
      range('#6f819c');
      // Snow on what rises above the snow line, and the shaded side of each peak.
      g.save();
      g.beginPath();
      g.rect(0, 0, W, H * 0.27);
      g.clip();
      range('#eef3f8');
      g.restore();
      g.fillStyle = 'rgba(40,55,85,0.28)';
      for (let k = 1; k < peaks.length - 1; k++) {
        const [x, y] = peaks[k]!;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + W * 0.05, H * 0.56);
        g.lineTo(x + W * 0.012, H * 0.56);
        g.closePath();
        g.fill();
      }
      ridge(g, W, H * 0.46, H * 0.05, 5.3, 2.2, '#4b6a5a', H * 0.56);
      // A row of firs on the shore.
      g.fillStyle = '#20392b';
      for (let x = -10; x < W + 10; x += W * 0.018) {
        const h = H * (0.05 + r() * 0.06);
        g.beginPath();
        g.moveTo(x, H * 0.555 - h);
        g.lineTo(x + W * 0.012, H * 0.56);
        g.lineTo(x - W * 0.012, H * 0.56);
        g.closePath();
        g.fill();
      }
      // The lake mirrors it, darker.
      const top = H * 0.56;
      g.save();
      g.translate(0, top * 2);
      g.scale(1, -1);
      g.globalAlpha = 0.55;
      g.drawImage(g.canvas, 0, 0, W, top, 0, 0, W, top);
      g.restore();
      const water = g.createLinearGradient(0, top, 0, H);
      water.addColorStop(0, 'rgba(18,60,80,0.35)');
      water.addColorStop(1, 'rgba(8,30,44,0.85)');
      g.fillStyle = water;
      g.fillRect(0, top, W, H - top);
      g.fillStyle = 'rgba(255,255,255,0.18)';
      for (let k = 0; k < 40; k++) g.fillRect(r() * W, top + r() * (H - top), W * (0.02 + r() * 0.06), 1);
    },
  },
  // A city at night by a river.
  {
    paint(g, W, H, r) {
      sky(g, H, W, [[0, '#070b1e'], [0.6, '#16244a'], [1, '#3a3355']], H * 0.62);
      for (let k = 0; k < 90; k++) {
        g.fillStyle = `rgba(255,255,255,${0.3 + r() * 0.6})`;
        g.fillRect(r() * W, r() * H * 0.4, 1.2, 1.2);
      }
      glow(g, W * 0.82, H * 0.14, H * 0.12, 'rgba(250,245,225,0.9)', 'rgba(250,245,225,0)');
      const base = H * 0.62;
      let x = 0;
      while (x < W) {
        const bw = W * (0.03 + r() * 0.06);
        const bh = H * (0.12 + r() * 0.3) * (Math.abs(x / W - 0.45) < 0.15 ? 1.3 : 1);
        g.fillStyle = `rgb(${14 + r() * 10},${16 + r() * 10},${32 + r() * 14})`;
        g.fillRect(x, base - bh, bw, bh);
        for (let wy = base - bh + H * 0.015; wy < base - H * 0.01; wy += H * 0.022) {
          for (let wx = x + bw * 0.12; wx < x + bw * 0.85; wx += bw * 0.18) {
            if (r() < 0.42) continue;
            g.fillStyle = r() < 0.8 ? 'rgba(255,205,120,0.9)' : 'rgba(170,210,255,0.85)';
            g.fillRect(wx, wy, bw * 0.08, H * 0.009);
          }
        }
        x += bw + W * 0.004;
      }
      const water = g.createLinearGradient(0, base, 0, H);
      water.addColorStop(0, '#10183a');
      water.addColorStop(1, '#05070f');
      g.fillStyle = water;
      g.fillRect(0, base, W, H - base);
      for (let k = 0; k < 160; k++) {
        g.fillStyle = r() < 0.8 ? 'rgba(255,190,110,0.5)' : 'rgba(150,200,255,0.45)';
        g.fillRect(r() * W, base + r() * (H - base) * 0.8, W * (0.004 + r() * 0.02), 1.4);
      }
    },
  },
  // An autumn path in a wood (portrait).
  {
    portrait: true,
    paint(g, W, H, r) {
      sky(g, H, W, [[0, '#f4d9a0'], [0.5, '#d8894a'], [1, '#6b3a22']]);
      glow(g, W * 0.55, H * 0.3, W * 0.7, 'rgba(255,236,190,0.9)', 'rgba(255,200,120,0)');
      // Trunks.
      for (let k = 0; k < 9; k++) {
        const x = r() * W;
        const w = W * (0.025 + r() * 0.05);
        g.fillStyle = `rgba(${40 + r() * 30},${26 + r() * 16},${18 + r() * 10},${0.7 + r() * 0.3})`;
        g.fillRect(x, 0, w, H * (0.75 + r() * 0.1));
      }
      // Leaves, in clusters.
      for (let k = 0; k < 900; k++) {
        const cx = r() * W, cy = r() * H * 0.62;
        const c = [[214, 102, 38], [236, 160, 52], [180, 60, 32], [244, 196, 90], [140, 90, 40]][Math.floor(r() * 5)]!;
        g.fillStyle = `rgba(${c[0]},${c[1]},${c[2]},${0.35 + r() * 0.5})`;
        g.beginPath();
        g.arc(cx, cy, W * (0.006 + r() * 0.02), 0, Math.PI * 2);
        g.fill();
      }
      // The path, narrowing into the light.
      g.fillStyle = '#c89a62';
      g.beginPath();
      g.moveTo(W * 0.15, H);
      g.quadraticCurveTo(W * 0.42, H * 0.82, W * 0.52, H * 0.6);
      g.lineTo(W * 0.56, H * 0.6);
      g.quadraticCurveTo(W * 0.62, H * 0.82, W * 0.95, H);
      g.closePath();
      g.fill();
      for (let k = 0; k < 400; k++) {
        const y = H * (0.6 + r() * 0.4);
        g.fillStyle = ['#c0582a', '#e09a3a', '#8a3a1e'][Math.floor(r() * 3)]!;
        g.fillRect(r() * W, y, W * 0.012, W * 0.006);
      }
    },
  },
  // A lavender field with a lone tree.
  {
    paint(g, W, H, r) {
      sky(g, H, W, [[0, '#5b8fd1'], [0.7, '#b9d3ee'], [1, '#f3e7d3']], H * 0.45);
      glow(g, W * 0.25, H * 0.12, W * 0.25, 'rgba(255,255,255,0.6)', 'rgba(255,255,255,0)');
      ridge(g, W, H * 0.43, H * 0.02, 2, 0.3, '#7c8f6a', H * 0.47);
      const horizon = H * 0.45;
      const field = g.createLinearGradient(0, horizon, 0, H);
      field.addColorStop(0, '#8f7fbf');
      field.addColorStop(1, '#4b2f7a');
      g.fillStyle = field;
      g.fillRect(0, horizon, W, H - horizon);
      // Rows running to the horizon.
      const vx = W * 0.58;
      for (let k = -16; k <= 16; k++) {
        g.strokeStyle = k % 2 ? 'rgba(160,140,220,0.55)' : 'rgba(70,90,60,0.55)';
        g.lineWidth = 2 + Math.abs(k) * 0.4;
        g.beginPath();
        g.moveTo(vx, horizon);
        g.lineTo(vx + k * W * 0.12, H);
        g.stroke();
      }
      for (let k = 0; k < 700; k++) {
        const y = horizon + Math.pow(r(), 0.7) * (H - horizon);
        g.fillStyle = `rgba(${150 + r() * 60},${110 + r() * 40},${220 + r() * 30},0.6)`;
        g.fillRect(r() * W, y, 2 + ((y - horizon) / H) * 6, 2 + ((y - horizon) / H) * 6);
      }
      // The tree.
      g.fillStyle = '#3a2a1e';
      g.fillRect(W * 0.78, H * 0.3, W * 0.012, H * 0.16);
      for (let k = 0; k < 60; k++) {
        g.fillStyle = `rgba(${40 + r() * 30},${70 + r() * 40},${40 + r() * 20},0.8)`;
        g.beginPath();
        g.arc(W * (0.786 + (r() - 0.5) * 0.09), H * (0.27 + (r() - 0.5) * 0.12), W * (0.012 + r() * 0.02), 0, Math.PI * 2);
        g.fill();
      }
    },
  },
  // A birthday cake (portrait).
  {
    portrait: true,
    paint(g, W, H, r) {
      sky(g, H, W, [[0, '#2a1610'], [1, '#120a08']]);
      // Lights out of focus behind.
      for (let k = 0; k < 26; k++) glow(g, r() * W, r() * H * 0.55, W * (0.05 + r() * 0.08), `rgba(255,${150 + r() * 80},${60 + r() * 60},0.35)`, 'rgba(255,170,80,0)');
      const cx = W / 2, top = H * 0.55;
      // The plate.
      g.fillStyle = '#d9d4cf';
      g.beginPath();
      g.ellipse(cx, H * 0.86, W * 0.42, H * 0.05, 0, 0, Math.PI * 2);
      g.fill();
      // Two tiers.
      const tier = (y: number, w: number, h: number, body: string, icing: string) => {
        g.fillStyle = body;
        g.fillRect(cx - w / 2, y, w, h);
        g.beginPath();
        g.ellipse(cx, y + h, w / 2, h * 0.18, 0, 0, Math.PI);
        g.fill();
        g.fillStyle = icing;
        g.beginPath();
        g.ellipse(cx, y, w / 2, h * 0.18, 0, 0, Math.PI * 2);
        g.fill();
        for (let k = 0; k < 9; k++) {
          const x = cx - w / 2 + (w * (k + 0.5)) / 9;
          g.beginPath();
          g.ellipse(x, y + h * 0.12, w * 0.03, h * 0.16, 0, 0, Math.PI * 2);
          g.fill();
        }
      };
      tier(H * 0.7, W * 0.72, H * 0.15, '#f2a7b8', '#fff4f0');
      tier(top, W * 0.5, H * 0.15, '#f6c0cc', '#fff7f4');
      // Candles and their flames.
      for (let k = 0; k < 5; k++) {
        const x = cx - W * 0.16 + (W * 0.32 * k) / 4;
        g.fillStyle = ['#7fc4f0', '#f0d36f', '#9be0a0', '#f08fb0', '#c8a8f0'][k]!;
        g.fillRect(x - W * 0.008, top - H * 0.09, W * 0.016, H * 0.09);
        glow(g, x, top - H * 0.11, W * 0.07, 'rgba(255,230,150,0.75)', 'rgba(255,190,90,0)');
        g.fillStyle = '#fff1b8';
        g.beginPath();
        g.ellipse(x, top - H * 0.11, W * 0.009, H * 0.016, 0, 0, Math.PI * 2);
        g.fill();
      }
      for (let k = 0; k < 60; k++) {
        g.fillStyle = ['#ff6b6b', '#ffd166', '#06d6a0', '#118ab2'][Math.floor(r() * 4)]!;
        g.fillRect(cx - W * 0.34 + r() * W * 0.68, H * 0.72 + r() * H * 0.1, 3, 3);
      }
    },
  },
  // A cabin in the snow at dusk (4:3).
  {
    square: true,
    paint(g, W, H, r) {
      sky(g, H, W, [[0, '#1b2a4a'], [0.5, '#5a6f9a'], [1, '#c9b7c9']], H * 0.6);
      ridge(g, W, H * 0.45, H * 0.07, 2.4, 1.1, '#8fa0bf', H * 0.62);
      const ground = g.createLinearGradient(0, H * 0.55, 0, H);
      ground.addColorStop(0, '#dfe6f2');
      ground.addColorStop(1, '#aab6cf');
      g.fillStyle = ground;
      g.beginPath();
      g.moveTo(0, H * 0.62);
      g.quadraticCurveTo(W * 0.5, H * 0.52, W, H * 0.64);
      g.lineTo(W, H);
      g.lineTo(0, H);
      g.closePath();
      g.fill();
      // Firs.
      for (let k = 0; k < 14; k++) {
        const x = r() * W, h = H * (0.12 + r() * 0.16), y = H * (0.6 + r() * 0.05);
        g.fillStyle = '#1e3a35';
        g.beginPath();
        g.moveTo(x, y - h);
        g.lineTo(x + h * 0.3, y);
        g.lineTo(x - h * 0.3, y);
        g.closePath();
        g.fill();
      }
      // The cabin, lit.
      const cx = W * 0.42, cy = H * 0.66;
      g.fillStyle = '#4a2e22';
      g.fillRect(cx, cy - H * 0.12, W * 0.2, H * 0.12);
      g.fillStyle = '#f3f6fb';
      g.beginPath();
      g.moveTo(cx - W * 0.02, cy - H * 0.11);
      g.lineTo(cx + W * 0.1, cy - H * 0.21);
      g.lineTo(cx + W * 0.22, cy - H * 0.11);
      g.closePath();
      g.fill();
      glow(g, cx + W * 0.06, cy - H * 0.06, W * 0.12, 'rgba(255,200,110,0.6)', 'rgba(255,200,110,0)');
      g.fillStyle = '#ffd27a';
      g.fillRect(cx + W * 0.03, cy - H * 0.085, W * 0.045, H * 0.045);
      g.fillRect(cx + W * 0.12, cy - H * 0.085, W * 0.045, H * 0.045);
      // Falling snow.
      for (let k = 0; k < 220; k++) {
        g.fillStyle = `rgba(255,255,255,${0.4 + r() * 0.5})`;
        g.beginPath();
        g.arc(r() * W, r() * H, 0.8 + r() * 1.8, 0, Math.PI * 2);
        g.fill();
      }
    },
  },
];

/** When each demo photo was taken: years before `now`, and days off today (0: on this day). */
const WHEN: { years: number; days: number; place: string | null; album: string | null }[] = [
  { years: 3, days: 0, place: 'Cádiz, España', album: 'Verano' },
  { years: 2, days: -96, place: 'Lago di Braies, Italia', album: 'Dolomitas' },
  { years: 1, days: 0, place: 'Lisboa, Portugal', album: null },
  { years: 5, days: -40, place: 'Ordesa, España', album: 'Otoño' },
  { years: 4, days: -150, place: 'Valensole, France', album: 'Provenza' },
  { years: 6, days: 0, place: null, album: 'Cumpleaños' },
  { years: 2, days: 20, place: 'Baqueira, España', album: 'Invierno' },
];

export const DEMO_LONG = 720;

const sizeOf = (k: number) => {
  const s = SCENES[k]!;
  return s.portrait ? { w: (DEMO_LONG * 2) / 3, h: DEMO_LONG } : s.square ? { w: DEMO_LONG, h: (DEMO_LONG * 3) / 4 } : { w: DEMO_LONG, h: (DEMO_LONG * 2) / 3 };
};

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The demo library at `now`: its dates move with the day, so "on this day" always has some. */
export function demoLibrary(now: number): Library {
  const photos: Photo[] = SCENES.map((_, k) => {
    const w = WHEN[k]!;
    const d = new Date(now);
    d.setFullYear(d.getFullYear() - w.years);
    d.setDate(d.getDate() + w.days);
    d.setHours(18, 30, 0, 0);
    const { w: pw, h: ph } = sizeOf(k);
    return { id: `d:${k}`, kind: 'demo', ref: String(k), w: pw, h: ph, orientation: 1, day: ymd(d), takenAt: d.getTime(), place: w.place, album: w.album };
  });
  return { key: 'demo', provider: 'demo', photos, total: photos.length, readAt: now, demo: true };
}

const painted = new Map<string, Canvas>();

/** Demo photo `ref` painted (once per canvas API). */
export function demoCanvas(canvas: Pick<CanvasApi, 'createCanvas'>, ref: string): Canvas {
  const k = Math.max(0, Math.min(SCENES.length - 1, Number(ref) || 0));
  const key = `${k}`;
  const had = painted.get(key);
  // A canvas of another copy of the library can't be drawn here: paint it again for this one.
  if (had && (had as unknown as { __with?: unknown }).__with === canvas.createCanvas) return had;
  const { w, h } = sizeOf(k);
  const c = canvas.createCanvas(w, h);
  SCENES[k]!.paint(c.getContext('2d'), w, h, rng(1000 + k * 77));
  (c as unknown as { __with?: unknown }).__with = canvas.createCanvas;
  painted.set(key, c);
  return c;
}

export const DEMO_COUNT = SCENES.length;
