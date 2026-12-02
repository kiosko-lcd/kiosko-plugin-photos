/**
 * `photos/show`: a slideshow over the whole screen, for TVs and tablets
 * most of all. Each photo for `eachMs` with a slow zoom (in, then out, the
 * next one) towards its most interesting part, a crossfade from one to the
 * next, and its caption. A photo whose shape doesn't suit the screen (a
 * portrait on a TV) is shown whole over a blurred copy of itself, barely
 * moving.
 *
 * The photos come one at a time, decoded while the one before is on, so
 * only two are ever in memory. The same quarter hour plays the same ones
 * on every screen (`ctx.seed`).
 */
import { defineInterlude, t, type Box, type Graphics } from '@kiosko/sdk';
import * as kit from '@loksly/lcd-canvas-kit';
import { captionLines, captionOf } from './caption.ts';
import { demoCanvas } from './demo.ts';
import { L } from './i18n.ts';
import { ON_THIS_DAY } from './labels.ts';
import { modeFor, place } from './layout.ts';
import { bestWindow } from './look.ts';
import { localDay, pickFor, type OnThisDay } from './pick.ts';
import { describe, loadPicture, neededPx, type Picture } from './picture.ts';
import { SOURCE, type LibraryData } from './source.ts';
import type { Photo } from './types.ts';

export const FPS = 12;
/** How far the slow zoom goes. */
export const ZOOM = 1.12;
/** The most photos one showing goes through (the screen's own limit, `maxSeconds`, usually ends it first). */
export const MAX_PHOTOS_SHOWN = 12;

const ease = (x: number) => x * x * (3 - 2 * x);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** The part of a picture shown at `t` (0..1) of its time on a `W`×`H` screen: from the whole crop towards its best part (`out`: the other way). */
export function kenBurns(pic: Pick<Picture, 'w' | 'h' | 'look'>, W: number, H: number, t: number, out: boolean, motion: boolean): Box {
  const start = place(pic.w, pic.h, { x: 0, y: 0, w: W, h: H }, pic.look, 'cover').src;
  if (!motion) return start;
  const w = start.w / ZOOM, h = start.h / ZOOM;
  const cx = (bestWindow(pic.look.cols, 0.4) + 0.2) * pic.w;
  const cy = (bestWindow(pic.look.rows, 0.4) + 0.2) * pic.h;
  const end = { x: clamp(cx - w / 2, 0, pic.w - w), y: clamp(cy - h / 2, 0, pic.h - h), w, h };
  const e = ease(clamp(out ? 1 - t : t, 0, 1));
  return { x: lerp(start.x, end.x, e), y: lerp(start.y, end.y, e), w: lerp(start.w, end.w, e), h: lerp(start.h, end.h, e) };
}

type Options = { eachMs: number; motion: boolean; onThisDay: OnThisDay; showDate: boolean; showPlace: boolean };

export const show = defineInterlude({
  id: 'show',
  name: L('Slideshow', 'Pase de fotos', 'Diashow', '幻灯片', '幻燈片'),
  description: L(
    'Your photos over the whole screen, one after another, with a slow zoom and a crossfade, and when and where each was taken. Made for a TV or a tablet; on a USB panel, a short one now and then.',
    'Tus fotos a pantalla completa, una tras otra, con un zoom lento y un fundido, y cuándo y dónde se hizo cada una. Pensado para una tele o una tableta; en un panel USB, uno corto de vez en cuando.',
    'Deine Fotos im Vollbild, eines nach dem anderen, mit langsamem Zoom und Überblendung, und wann und wo jedes aufgenommen wurde. Gemacht für Fernseher oder Tablet; auf einem USB-Panel ab und zu eine kurze.',
    '你的照片全屏依次播放，带缓慢缩放和淡入淡出，并显示每张的拍摄时间和地点。适合电视或平板；在 USB 面板上，可偶尔播放一段短的。',
    '你的相片全螢幕依序播放，帶緩慢縮放和淡入淡出，並顯示每張的拍攝時間和地點。適合電視或平板；在 USB 面板上，可偶爾播放一段短的。',
  ),
  icon: 'images',
  fps: FPS,
  sources: [SOURCE],
  preview: { poster: 'docs/show.jpg' },
  options: t.object({
    eachMs: t.duration({ default: 7_000, min: 3_000, max: 60_000, label: L('Each photo', 'Cada foto', 'Jedes Foto', '每张照片', '每張相片') }),
    motion: t.boolean({
      default: true,
      label: L('Slow zoom', 'Zoom lento', 'Langsamer Zoom', '缓慢缩放', '緩慢縮放'),
      help: L('Off: each photo stands still.', 'Desactivado: cada foto queda quieta.', 'Aus: Jedes Foto steht still.', '关闭：每张照片保持静止。', '關閉：每張相片保持靜止。'),
    }),
    onThisDay: t.enum(['mix', 'only', 'off'] as const, {
      default: 'mix',
      label: L('On this day', 'Tal día como hoy', 'An diesem Tag', '往年今日', '往年今日'),
      labels: {
        mix: L('Every other photo, on days with photos from other years', 'Una de cada dos, los días con fotos de otros años', 'Jedes zweite Foto an Tagen mit Fotos aus anderen Jahren', '有往年今日照片时，每隔一张显示一张', '有往年今日相片時，每隔一張顯示一張'),
        only: L('Only photos from this day in other years', 'Solo fotos de este día en otros años', 'Nur Fotos von diesem Tag aus anderen Jahren', '只显示往年今日的照片', '只顯示往年今日的相片'),
        off: L('No, all of them alike', 'No, todas por igual', 'Nein, alle gleich', '否，所有照片一视同仁', '否，所有相片一視同仁'),
      },
    }),
    showDate: t.boolean({ default: true, label: L('Show when it was taken', 'Mostrar cuándo se hizo', 'Aufnahmedatum zeigen', '显示拍摄时间', '顯示拍攝時間') }),
    showPlace: t.boolean({ default: true, label: L('Show where', 'Mostrar dónde', 'Ort zeigen', '显示地点', '顯示地點') }),
  }),
  // Nothing to show: stay out of the way.
  skip: ({ sources, now, options }) => {
    const lib = sources[SOURCE] as LibraryData | undefined;
    return !lib || !!lib.problem || !pickFor(lib.photos, 'skip', 0, localDay(now), (options as Options).onThisDay);
  },
  async prepare(ctx) {
    const lib = ctx.sources[SOURCE] as LibraryData | undefined;
    const o = ctx.options as Options;
    if (!lib || lib.problem || !lib.photos.length) return null;
    const { width: W, height: H } = ctx;
    const day = localDay(ctx.now);
    // The photos of this showing: dealt from their own deck, from where this quarter hour's seed says.
    const photos: { photo: Photo; memory: boolean }[] = [];
    for (let k = 0; k < MAX_PHOTOS_SHOWN; k++) {
      const p = pickFor(lib.photos, `${lib.key}|show|${o.onThisDay}`, ctx.seed * MAX_PHOTOS_SHOWN + k, day, o.onThisDay);
      if (!p) break;
      if (photos.some((x) => x.photo.id === p.photos[0]!.id)) continue;
      photos.push({ photo: p.photos[0]!, memory: p.memory });
    }
    if (!photos.length) return null;
    const each = Math.max(1000, o.eachMs);
    const fade = Math.min(1200, each / 3);
    const perFrame = 1000 / FPS;
    const frames = Math.max(2, Math.round((photos.length * each) / perFrame));

    const lctx = { canvas: ctx.canvas, cacheDir: ctx.cacheDir };
    const loaded = new Map<number, Promise<Picture | null>>();
    const load = (k: number): Promise<Picture | null> => {
      if (k < 0 || k >= photos.length) return Promise.resolve(null);
      let p = loaded.get(k);
      if (!p) {
        const { photo } = photos[k]!;
        p = (photo.kind === 'demo'
          ? Promise.resolve(((img) => ({ photo, img, w: img.width, h: img.height, ...describe(ctx.canvas, img, img.width, img.height) }))(demoCanvas(ctx.canvas, photo.ref)))
          : loadPicture(lctx, lib, photo, neededPx(photo.w, photo.h, W, H, ZOOM))
        ).catch(() => null);
        loaded.set(k, p);
      }
      // Only this one and its neighbours in memory.
      for (const key of [...loaded.keys()]) if (key < k - 1 || key > k + 1) loaded.delete(key);
      return p;
    };
    void load(0);

    const paint = (g: Graphics, pic: Picture, k: number, t: number, alpha: number) => {
      g.save();
      g.globalAlpha = alpha;
      const mode = modeFor(pic.w / pic.h, W / H, 'auto');
      g.imageSmoothingEnabled = true;
      g.imageSmoothingQuality = 'high';
      if (mode === 'cover') {
        const r = kenBurns(pic, W, H, t, k % 2 === 1, o.motion);
        g.drawImage(pic.img, r.x, r.y, r.w, r.h, 0, 0, W, H);
      } else {
        // Whole, over a blurred copy, growing a little.
        const b = pic.blur;
        const s = Math.max(W / b.width, H / b.height);
        g.drawImage(b, (b.width - W / s) / 2, (b.height - H / s) / 2, W / s, H / s, 0, 0, W, H);
        g.fillStyle = 'rgba(0,0,0,0.4)';
        g.fillRect(0, 0, W, H);
        const z = o.motion ? lerp(1, 1.04, ease(clamp(t, 0, 1))) : 1;
        const d = place(pic.w, pic.h, { x: 0, y: 0, w: W, h: H }, pic.look, 'whole').dst;
        const dw = d.w * z, dh = d.h * z;
        g.drawImage(pic.img, 0, 0, pic.w, pic.h, (W - dw) / 2, (H - dh) / 2, dw, dh);
      }
      // The caption, low on the left.
      const lines = captionLines(captionOf(pic.photo, ctx, o));
      const kicker = photos[k]!.memory ? ctx.t(ON_THIS_DAY) : null;
      if (lines.length || kicker) {
        const size = clamp(Math.round(Math.min(H * 0.04, W / 34)), 12, 40);
        const pad = Math.round(size * 1.1);
        const font = { size, family: ctx.theme.fonts.sans, color: 'rgba(244,241,234,0.95)' };
        const line = lines.find((l) => kit.measureTracked(g, l, font) <= W - pad * 2) ?? kit.truncate(g, lines[lines.length - 1] ?? '', W - pad * 2, font);
        const shade = g.createLinearGradient(0, H - size * 5, 0, H);
        shade.addColorStop(0, 'rgba(0,0,0,0)');
        shade.addColorStop(1, 'rgba(0,0,0,0.6)');
        g.fillStyle = shade;
        g.fillRect(0, H - size * 5, W, size * 5);
        if (line) kit.drawTracked(g, line, pad, H - pad * 0.9, font);
        if (kicker && H >= 200) kit.drawTracked(g, kicker, pad, H - pad * 0.9 - size * 1.35, { size: Math.round(size * 0.72), family: ctx.theme.fonts.sansBold, color: 'rgba(244,241,234,0.78)', smallCaps: true, tracking: 1.4 });
      }
      g.restore();
    };

    return {
      frames,
      async draw(g: Graphics, i: number) {
        const ms = i * perFrame;
        const k = Math.min(photos.length - 1, Math.floor(ms / each));
        const into = ms - k * each;
        const pic = await load(k);
        // The next one decodes while this one is on.
        void load(k + 1);
        g.fillStyle = pic?.look.bg ?? '#000';
        g.fillRect(0, 0, W, H);
        const span = each + fade;
        if (k > 0 && into < fade) {
          const before = await load(k - 1);
          if (before) paint(g, before, k - 1, (into + each) / span, 1);
          if (pic) paint(g, pic, k, into / span, ease(into / fade));
          return;
        }
        if (pic) paint(g, pic, k, into / span, 1);
      },
    };
  },
});
