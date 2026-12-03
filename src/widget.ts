/**
 * `photos/frame`: a photo frame. One photo filling the tile (or several
 * side by side where its shape has room for them, see layout.ts), a new one
 * every `everyMs`, the same on every screen at the same time (see pick.ts),
 * with a soft crossfade between them where it is cheap enough, and a small
 * caption: how long ago, the date, where.
 *
 * `photos/memories`: the same, only with photos taken on this day in other
 * years; nothing to show on days without them (it passes its turn to the
 * tile's other widgets).
 *
 * The photo changes with the data: `fetch` runs again right after each slot
 * begins (`intervalOf`), with the next slot's pictures already decoded in
 * the meantime, so the change is on time and the crossfade (a `data`
 * animation, the same moment on every screen) has the photo it comes from.
 *
 * On a touch screen (Kiosko 0.2.24 and later) a tap brings the next photo:
 * the one that would come after what it showed, from the same deck, on
 * that screen only, for a minute after the last tap (`TapView`).
 */
import { defineWidget, t, type Box, type Graphics, type RenderContext } from '@kiosko/sdk';
import { captionLines, captionOf } from './caption.ts';
import { demoLibrary } from './demo.ts';
import { L } from './i18n.ts';
import { LOADING, NO_MEMORIES, NO_PHOTOS, ON_THIS_DAY, UNCONFIGURED, UNCONFIGURED_HOW, WAITING } from './labels.ts';
import { arrange, cellsFor, type Cell, type Fit } from './layout.ts';
import { localDay, pickFor, sameShape, slotOf, slotStart, type OnThisDay } from './pick.ts';
import { FLAT_LOOK } from './look.ts';
import { describe, ensurePicture, loadPicture, neededPx, pictureKey, readyPicture, type Picture } from './picture.ts';
import { demoCanvas } from './demo.ts';
import { SOURCE, type LibraryData } from './source.ts';
import type { Photo } from './types.ts';

/**
 * One photo to show: the photo itself (what its caption says) and the key of
 * its picture at the size wanted, together. Plain data, no pixels: data
 * travels between processes (an isolated plugin's, a screen's own thread),
 * and a picture inside it would be matched up again over there by a number
 * of its own (see Kiosko's threads/clone.ts), which a process that has just
 * started doesn't share: after a restart, a photo was painted with another
 * one's picture, or none. Here, whoever paints finds the picture by its key,
 * or decodes it (picture.ts), and the caption always comes with it.
 */
export interface Shot {
  key: string;
  photo: Photo;
  /** The long edge it is decoded at. */
  px: number;
  /** Its background colour, for the moment it is being decoded. */
  bg: string;
}

/** What the widget's `fetch` brings: this slot's photos, and the ones before (for the crossfade). */
export interface FrameData {
  slot: number;
  /** The deck it was dealt from (library and options): a crossfade only within the same one. */
  deck: string;
  shots: Shot[];
  prev: Shot[] | null;
  memory: boolean;
  /** The size it was dealt and decoded for (device pixels): a tap's photos are dealt for the same. */
  size?: { w: number; h: number };
}

/** What a tap chose: `skip` photos on from those of `slot`. */
export interface TapView {
  slot: number;
  skip: number;
}

/** A tap's view, if `v` is one. */
export function tapView(v: unknown): TapView | null {
  const t = v as Partial<TapView> | null | undefined;
  return t && Number.isInteger(t.slot) && Number.isInteger(t.skip) && t.skip! > 0 ? { slot: t.slot!, skip: t.skip! } : null;
}

export interface FrameOptions {
  everyMs: number;
  fit: Fit;
  layout: 'auto' | 'one';
  onThisDay: OnThisDay;
  showDate: boolean;
  showPlace: boolean;
  transition: 'fade' | 'cut';
}

type Ctx = RenderContext<FrameOptions, FrameData | undefined>;

/** The size a tile is taken to be before a screen says (see `fetchSize`). */
const FALLBACK = { width: 800, height: 480, zoom: 1 };
/** A fetch this close before a slot begins is taken for that slot. */
const EARLY_MS = 1500;
/** The crossfade: frames and rate (USB panels pay per frame: under a second). */
export const FADE = { frames: 9, fps: 12 };

const ease = (x: number) => x * x * (3 - 2 * x);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** The deck's name for a library and the options that change what is dealt. */
const deckOf = (lib: LibraryData, o: Pick<FrameOptions, 'onThisDay'>) => `${lib.key}|${o.onThisDay}`;

/** The photos to show in a box: the slot's first, and others of its shape when there is room beside it. */
export function photosFor(lib: LibraryData, o: FrameOptions, slot: number, now: number, box: { w: number; h: number }): { photos: Photo[]; memory: boolean } | null {
  const pick = pickFor(lib.photos, deckOf(lib, o), slot, localDay(now), o.onThisDay);
  if (!pick) return null;
  const first = pick.photos[0]!;
  if (o.layout === 'one' || o.fit === 'whole' || !(first.w > 0 && first.h > 0)) return { photos: [first], memory: pick.memory };
  const alike = pick.photos.filter((p) => p.w > 0 && p.h > 0 && sameShape(p, first));
  const { n } = cellsFor(box.w, box.h, first.w / first.h, alike.length);
  return { photos: alike.slice(0, n), memory: pick.memory };
}

/** The long edge to decode a photo at for a box of `w`×`h` holding `n` of them. */
const pxFor = (p: Photo, w: number, h: number, n: number) => neededPx(p.w, p.h, w / (w >= h ? n : 1), h / (w >= h ? 1 : n));

/** The shots of a tap's view: dealt like a slot's, for the size the data was. */
export function viewShots(lib: LibraryData, o: FrameOptions, view: TapView, data: FrameData | undefined, now: number): { shots: Shot[]; memory: boolean } | null {
  const size = data?.size ?? { w: FALLBACK.width * FALLBACK.zoom, h: FALLBACK.height * FALLBACK.zoom };
  const chosen = photosFor(lib, o, view.slot + view.skip, now, size);
  if (!chosen) return null;
  const bg = data?.shots[0]?.bg ?? '#000';
  const shots = chosen.photos.map((p) => {
    const px = pxFor(p, size.w, size.h, chosen.photos.length);
    return { key: pictureKey(lib, p, px), photo: p, px, bg };
  });
  return { shots, memory: chosen.memory };
}

/** What was shown last for a deck and size: the crossfade comes from it. */
const lastShown = new Map<string, { slot: number; shots: Shot[] }>();

// ---------- Painting ----------

function message(g: Graphics, ctx: Ctx, text: string, sub?: string): void {
  const { box, kit, theme } = ctx;
  const size = clamp(Math.round(Math.min(box.h * 0.13, box.w / 16)), 11, 24);
  const font = { size, family: theme.fonts.sans, color: theme.colors.inkDim };
  const y = box.y + box.h / 2 + (sub ? -size * 0.3 : size * 0.35);
  kit.drawTracked(g, kit.truncate(g, text, box.w - 8, font), box.x + box.w / 2, y, { ...font, align: 'center' });
  if (sub && box.h > size * 3) {
    const small = { size: Math.max(11, Math.round(size * 0.72)), family: theme.fonts.sans, color: theme.colors.inkFaint };
    const lines = kit.wrapLines(g, sub, box.w - 16, 2, small);
    lines.forEach((l, i) => kit.drawTracked(g, l, box.x + box.w / 2, y + size * 1.1 + i * small.size * 1.3, { ...small, align: 'center' }));
  }
}

/** The background behind a photo that doesn't fill its cell: the photo itself, blurred and darkened. */
function paintBlur(g: Graphics, pic: Picture, box: Box): void {
  const { blur } = pic;
  const s = Math.max(box.w / blur.width, box.h / blur.height);
  const sw = box.w / s, sh = box.h / s;
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.drawImage(blur, (blur.width - sw) / 2, (blur.height - sh) / 2, sw, sh, box.x, box.y, box.w, box.h);
  g.fillStyle = 'rgba(0,0,0,0.38)';
  g.fillRect(box.x, box.y, box.w, box.h);
}

/** Light ink over the shade at the bottom of a photo. */
const INK = '244,241,234';

function paintCaption(g: Graphics, ctx: Ctx, photo: Photo, cell: Cell, memory: boolean, emphasis: boolean): void {
  const { kit, theme } = ctx;
  const b = cell.box;
  if (b.w < 130 || b.h < 46) return;
  const cap = captionOf(photo, ctx, ctx.options);
  const lines = captionLines(cap);
  const kicker = memory && b.h >= 110 ? ctx.t(ON_THIS_DAY) : null;
  if (!lines.length && !kicker) return;
  const size = clamp(Math.round(Math.min(b.h * 0.055, b.w / 24)), 11, 22) * (emphasis ? 1.25 : 1);
  const pad = Math.round(size * 0.8);
  const font = { size, family: emphasis ? theme.fonts.sansBold : theme.fonts.sans, color: `rgba(${INK},0.95)` };
  const fits = lines.find((l) => kit.measureTracked(g, l, font) <= b.w - pad * 2) ?? (lines[0] ? kit.truncate(g, lines[lines.length - 1]!, b.w - pad * 2, font) : null);
  const kh = kicker ? Math.round(size * 0.75) : 0;
  const block = (fits ? size * 1.4 : 0) + (kicker ? kh * 1.7 : 0) + pad * 0.6;
  const top = b.y + b.h - block * 1.9;
  const shade = g.createLinearGradient(0, top, 0, b.y + b.h);
  shade.addColorStop(0, 'rgba(0,0,0,0)');
  shade.addColorStop(0.5, 'rgba(0,0,0,0.42)');
  shade.addColorStop(1, 'rgba(0,0,0,0.66)');
  g.fillStyle = shade;
  g.fillRect(b.x, Math.max(b.y, top), b.w, b.y + b.h - Math.max(b.y, top));
  let y = b.y + b.h - pad * 0.75;
  if (fits) {
    kit.drawTracked(g, fits, b.x + pad, y - size * 0.22, font);
    y -= size * 1.25 + kh * 0.45;
  }
  if (kicker) kit.drawTracked(g, kit.truncate(g, kicker, b.w - pad * 2, { size: kh, family: theme.fonts.sansBold, smallCaps: true, tracking: 1.2 }), b.x + pad, y - kh * 0.1, { size: kh, family: theme.fonts.sansBold, color: `rgba(${INK},0.78)`, smallCaps: true, tracking: 1.2 });
}

/** A photo to paint: its picture when this process has it decoded, else its background colour meanwhile. */
export interface Item {
  photo: Photo;
  pic?: Picture | undefined;
  bg: string;
}

/** Photos in a box: the cells, each photo (blurred behind when it doesn't fill), and their captions. */
export function paintItems(g: Graphics, ctx: Ctx, items: Item[], memory: boolean, o: { emphasis?: boolean } = {}): void {
  const { box } = ctx;
  // A picture not decoded yet takes the place its photo's shape says.
  const shapes = items.map((it) => it.pic ?? { w: it.photo.w > 0 ? it.photo.w : 3, h: it.photo.h > 0 ? it.photo.h : 2, look: FLAT_LOOK });
  const cells = arrange(box, shapes, { fit: ctx.options.fit, several: ctx.options.layout !== 'one' });
  g.fillStyle = items[0]?.pic?.look.bg ?? items[0]?.bg ?? '#000';
  g.fillRect(box.x, box.y, box.w, box.h);
  cells.forEach((cell, k) => {
    const it = items[k]!;
    g.save();
    g.beginPath();
    g.rect(cell.box.x, cell.box.y, cell.box.w, cell.box.h);
    g.clip();
    if (it.pic) {
      if (cell.mode === 'whole') paintBlur(g, it.pic, cell.box);
      g.imageSmoothingEnabled = true;
      g.imageSmoothingQuality = 'high';
      g.drawImage(it.pic.img, cell.src.x, cell.src.y, cell.src.w, cell.src.h, cell.dst.x, cell.dst.y, cell.dst.w, cell.dst.h);
    } else {
      g.fillStyle = it.bg;
      g.fillRect(cell.box.x, cell.box.y, cell.box.w, cell.box.h);
    }
    paintCaption(g, ctx, it.photo, cell, memory && k === 0, !!o.emphasis);
    g.restore();
  });
}

/** The shots as items to paint: each with its picture if this process has it, else decoded now for the next paint. */
function itemsOf(ctx: Ctx, lib: LibraryData, shots: Shot[]): Item[] {
  return shots.map((s) => {
    const pic = readyPicture(s.key);
    if (!pic) ensurePicture({ canvas: ctx.canvas, cacheDir: ctx.cacheDir, dataDir: ctx.dataDir }, lib, s.photo, s.px);
    return { photo: s.photo, pic, bg: s.bg };
  });
}

/** The demo's pictures, painted here (the gallery and the editor have no fetch). */
const demoPictures = new Map<string, Picture>();
function demoPicture(ctx: Pick<Ctx, 'canvas'>, photo: Photo): Picture {
  const k = `${photo.ref}`;
  const had = demoPictures.get(k);
  const img = demoCanvas(ctx.canvas, photo.ref);
  if (had && had.img === img) return had;
  const pic = { photo, img, w: img.width, h: img.height, ...describe(ctx.canvas, img, img.width, img.height) };
  demoPictures.set(k, pic);
  return pic;
}

function render(g: Graphics, ctx: Ctx, memoriesOnly: boolean): void {
  const lib = ctx.sources[SOURCE] as LibraryData | undefined;
  if (!lib) return message(g, ctx, ctx.t(WAITING));
  if (lib.problem === 'unconfigured') return message(g, ctx, ctx.t(UNCONFIGURED), ctx.t(UNCONFIGURED_HOW));
  if (lib.problem) return message(g, ctx, ctx.t(NO_PHOTOS), lib.problem === 'empty' ? undefined : lib.problem);
  const o = { emphasis: memoriesOnly };
  const view = tapView(ctx.view);
  if (!ctx.data && lib.demo) {
    const slot = view ? view.slot + view.skip : slotOf(ctx.now, ctx.options.everyMs);
    const chosen = photosFor(lib, ctx.options, slot, ctx.now, ctx.box);
    if (!chosen) return message(g, ctx, ctx.t(memoriesOnly ? NO_MEMORIES : NO_PHOTOS));
    const items = chosen.photos.map((p) => {
      const pic = demoPicture(ctx, p);
      return { photo: p, pic, bg: pic.look.bg };
    });
    return paintItems(g, ctx, items, chosen.memory, o);
  }
  const data = ctx.data;
  if (!data) return message(g, ctx, ctx.t(LOADING));
  if (!data.shots.length) return message(g, ctx, ctx.t(memoriesOnly ? NO_MEMORIES : NO_PHOTOS));
  const tapped = view && viewShots(lib, ctx.options, view, data, ctx.now);
  // A tap's photo: straight in, no crossfade (the finger asked for it).
  if (tapped) return paintItems(g, ctx, itemsOf(ctx, lib, tapped.shots), tapped.memory, o);
  const a = ctx.anim;
  if (a?.plan.id === 'fade' && data.prev?.length && a.t < 1) {
    // From the photo before to this one: the new one comes up over the old.
    paintItems(g, ctx, itemsOf(ctx, lib, data.prev), false, o);
    g.save();
    g.globalAlpha = ease(clamp(a.t, 0, 1));
    paintItems(g, ctx, itemsOf(ctx, lib, data.shots), data.memory, o);
    g.restore();
    return;
  }
  paintItems(g, ctx, itemsOf(ctx, lib, data.shots), data.memory, o);
}

// ---------- The options ----------

const fitOption = t.enum(['auto', 'whole', 'fill'] as const, {
  default: 'auto',
  label: L('Fit', 'Ajuste', 'Einpassen', '缩放方式', '縮放方式'),
  labels: {
    auto: L('By the tile’s shape', 'Según la forma del hueco', 'Nach Form der Kachel', '按方块形状', '依方塊形狀'),
    whole: L('Always whole', 'Siempre entera', 'Immer ganz', '始终完整', '一律完整'),
    fill: L('Always fill (its best part)', 'Siempre llenar (su mejor parte)', 'Immer füllen (der beste Teil)', '始终填满（最精彩的部分）', '一律填滿（最精彩的部分）'),
  },
  help: L(
    'By the shape: filling the tile when little is cut or the photo has its shape (on a long panel, its most interesting band); whole, over a blurred copy of itself, when the shapes don’t match (a portrait on a TV).',
    'Según la forma: llenando el hueco cuando se recorta poco o la foto tiene su forma (en un panel alargado, su franja más interesante); entera, sobre una copia difuminada de sí misma, cuando las formas no casan (una vertical en una tele).',
    'Nach Form: füllt die Kachel, wenn wenig abgeschnitten wird oder das Foto ihre Form hat (auf einem langen Panel sein interessantester Streifen); ganz, über einer unscharfen Kopie seiner selbst, wenn die Formen nicht passen (ein Hochformat auf einem Fernseher).',
    '按形状：裁切较少或照片形状与方块一致时填满方块（长条面板上显示最精彩的一段）；形状不符时（例如电视上的竖拍照片）完整显示，背景为照片本身的模糊副本。',
    '依形狀：裁切較少或相片形狀與方塊一致時填滿方塊（長條面板上顯示最精彩的一段）；形狀不符時（例如電視上的直式相片）完整顯示，背景為相片本身的模糊副本。',
  ),
});

const layoutOption = t.enum(['auto', 'one'] as const, {
  default: 'auto',
  label: L('Photos at once', 'Fotos a la vez', 'Fotos gleichzeitig', '同时显示', '同時顯示'),
  labels: {
    auto: L('Several side by side when the tile has room', 'Varias lado a lado si caben', 'Mehrere nebeneinander, wenn Platz ist', '空间够时并排显示多张', '空間夠時並排顯示多張'),
    one: L('Always one', 'Siempre una', 'Immer eines', '始终一张', '一律一張'),
  },
  help: L(
    'A long panel shows two to four photos of the same shape side by side; a tall screen, one above the other.',
    'Un panel alargado muestra de dos a cuatro fotos de la misma forma lado a lado; una pantalla vertical, una encima de otra.',
    'Ein langes Panel zeigt zwei bis vier Fotos gleicher Form nebeneinander, ein hoher Bildschirm übereinander.',
    '长条面板会并排显示两到四张形状相同的照片；竖屏则上下排列。',
    '長條面板會並排顯示兩到四張形狀相同的相片；直式螢幕則上下排列。',
  ),
});

const everyOption = t.duration({
  default: 60_000,
  min: 15_000,
  max: 24 * 3_600_000,
  label: L('A new photo every', 'Una foto nueva cada', 'Ein neues Foto alle', '每隔多久换一张', '每隔多久換一張'),
  help: L(
    'Against the clock: every minute changes at the start of each minute, on every screen at once.',
    'Con el reloj: cada minuto cambia al empezar cada minuto, en todas las pantallas a la vez.',
    'Nach der Uhr: jede Minute wechselt zu Beginn jeder Minute, auf allen Bildschirmen gleichzeitig.',
    '按时钟切换：每分钟一换时，在每分钟开始时所有屏幕同时更换。',
    '依時鐘切換：每分鐘一換時，在每分鐘開始時所有螢幕同時更換。',
  ),
});

const captionOptions = {
  showDate: t.boolean({ default: true, label: L('Show when it was taken', 'Mostrar cuándo se hizo', 'Aufnahmedatum zeigen', '显示拍摄时间', '顯示拍攝時間') }),
  showPlace: t.boolean({
    default: true,
    label: L('Show where', 'Mostrar dónde', 'Ort zeigen', '显示地点', '顯示地點'),
    help: L('The place Immich knows, or the folder it is in.', 'El lugar que sabe Immich, o la carpeta en que está.', 'Der Ort, den Immich kennt, oder der Ordner, in dem es liegt.', 'Immich 记录的地点，或照片所在的文件夹。', 'Immich 記錄的地點，或相片所在的資料夾。'),
  }),
};

const transitionOption = t.enum(['fade', 'cut'] as const, {
  default: 'fade',
  label: L('Change', 'Cambio', 'Wechsel', '切换方式', '切換方式'),
  labels: {
    fade: L('Crossfade (under a second)', 'Fundido (menos de un segundo)', 'Überblenden (unter einer Sekunde)', '淡入淡出（不到一秒）', '淡入淡出（不到一秒）'),
    cut: L('Straight cut', 'Corte directo', 'Harter Schnitt', '直接切换', '直接切換'),
  },
});

export const frameOptions = t.object({
  everyMs: everyOption,
  fit: fitOption,
  layout: layoutOption,
  onThisDay: t.enum(['mix', 'only', 'off'] as const, {
    default: 'mix',
    label: L('On this day', 'Tal día como hoy', 'An diesem Tag', '往年今日', '往年今日'),
    labels: {
      mix: L('Every other photo, on days with photos from other years', 'Una de cada dos, los días con fotos de otros años', 'Jedes zweite Foto an Tagen mit Fotos aus anderen Jahren', '有往年今日照片时，每隔一张显示一张', '有往年今日相片時，每隔一張顯示一張'),
      only: L('Only photos from this day in other years', 'Solo fotos de este día en otros años', 'Nur Fotos von diesem Tag aus anderen Jahren', '只显示往年今日的照片', '只顯示往年今日的相片'),
      off: L('No, all of them alike', 'No, todas por igual', 'Nein, alle gleich', '否，所有照片一视同仁', '否，所有相片一視同仁'),
    },
  }),
  ...captionOptions,
  transition: transitionOption,
});

export const memoriesOptions = t.object({
  everyMs: everyOption,
  fit: fitOption,
  layout: layoutOption,
  ...captionOptions,
  transition: transitionOption,
});

// ---------- The widgets ----------

function makeFrame(id: 'frame' | 'memories') {
  const memoriesOnly = id === 'memories';
  const optionsOf = (o: Record<string, unknown>): FrameOptions => ({ ...(o as unknown as FrameOptions), onThisDay: memoriesOnly ? 'only' : (o.onThisDay as OnThisDay) });
  return defineWidget<typeof frameOptions, FrameData | undefined>({
    id,
    name: memoriesOnly ? L('On this day', 'Tal día como hoy', 'An diesem Tag', '往年今日', '往年今日') : L('Photo frame', 'Marco de fotos', 'Bilderrahmen', '相框', '相框'),
    description: memoriesOnly
      ? L(
          'Photos taken on this day in other years, with how long ago in big letters. On days without any it has nothing to show, and in a tile with other widgets it passes its turn to them.',
          'Fotos hechas tal día como hoy en otros años, con cuánto hace en letra grande. Los días sin ninguna no tiene nada que mostrar y, en un hueco con otros widgets, les cede el turno.',
          'Fotos, die an diesem Tag in anderen Jahren aufgenommen wurden, mit großem „vor N Jahren“. An Tagen ohne solche hat es nichts zu zeigen und überlässt in einer Kachel mit anderen Widgets diesen den Platz.',
          '往年今天拍摄的照片，并以大字显示是几年前。没有这类照片的日子不显示内容；与其他小组件同在一个方块时，会让给它们显示。',
          '往年今天拍攝的相片，並以大字顯示是幾年前。沒有這類相片的日子不顯示內容；與其他小工具同在一個方塊時，會讓給它們顯示。',
        )
      : L(
          'Your photos, a new one every minute (or as often as you like), the same on every screen at the same time, fitted to the tile’s shape: several side by side on a long panel. With when and where each was taken, and photos from this day in other years now and then.',
          'Tus fotos, una nueva cada minuto (o cuando quieras), la misma en todas las pantallas a la vez, encajadas a la forma del hueco: varias lado a lado en un panel alargado. Con cuándo y dónde se hizo cada una y, de vez en cuando, fotos de este día en otros años.',
          'Deine Fotos, jede Minute ein neues (oder so oft du willst), auf allen Bildschirmen gleichzeitig dasselbe, passend zur Form der Kachel: mehrere nebeneinander auf einem langen Panel. Mit Datum und Ort jeder Aufnahme und ab und zu Fotos von diesem Tag aus anderen Jahren.',
          '你的照片，每分钟（或按你设定的间隔）换一张，所有屏幕同时显示同一张，并按方块形状呈现：长条面板上并排显示多张。附上拍摄时间和地点，不时穿插往年今日的照片。',
          '你的相片，每分鐘（或依你設定的間隔）換一張，所有螢幕同時顯示同一張，並依方塊形狀呈現：長條面板上並排顯示多張。附上拍攝時間和地點，不時穿插往年今日的相片。',
        ),
    icon: memoriesOnly ? 'calendar-heart' : 'image',
    category: 'media',
    tags: ['photos', 'photo frame', 'slideshow', 'immich', 'memories'],
    chrome: 'bare',
    size: { min: { w: 120, h: 80 }, preferred: memoriesOnly ? { w: 480, h: 320 } : { w: 640, h: 400 } },
    sources: [SOURCE],
    options: (memoriesOnly ? memoriesOptions : frameOptions) as typeof frameOptions,
    fetchSize: true,
    intervalMs: 60_000,
    // Right after the next slot begins (a fetch a little early takes it), and soon while there is nothing yet.
    intervalOf: ({ options, data }) => {
      if (!data) return 10_000;
      const every = (options as { everyMs: number }).everyMs;
      const now = Date.now();
      const off = new Date(now).getTimezoneOffset();
      const next = slotStart(slotOf(now, every, off) + 1, every, off) - now - EARLY_MS / 2;
      return clamp(next, 5_000, every);
    },
    timeoutMs: 60_000,
    async fetch(ctx): Promise<FrameData | undefined> {
      const lib = ctx.sources[SOURCE] as LibraryData | undefined;
      if (!lib || lib.demo || lib.problem) return undefined;
      const o = optionsOf(ctx.options);
      const size = ctx.size ?? FALLBACK;
      const w = size.width * size.zoom, h = size.height * size.zoom;
      const slot = slotOf(ctx.now + EARLY_MS, o.everyMs);
      const deck = deckOf(lib, o);
      const lctx = { canvas: ctx.canvas, cacheDir: ctx.cacheDir, dataDir: ctx.dataDir, signal: ctx.signal };
      const chosen = photosFor(lib, o, slot, ctx.now, { w, h });
      // Decoded here (the paint in this process finds them by key); the data only names them.
      const shots: Shot[] = chosen
        ? await Promise.all(
            chosen.photos.map(async (p) => {
              const px = pxFor(p, w, h, chosen.photos.length);
              const pic = await loadPicture(lctx, lib, p, px);
              return { key: pictureKey(lib, p, px), photo: p, px, bg: pic.look.bg };
            }),
          )
        : [];
      // The next slot's, decoded meanwhile: its change will be on time.
      const next = photosFor(lib, o, slot + 1, slotStart(slot + 1, o.everyMs, new Date(ctx.now).getTimezoneOffset()), { w, h });
      if (next) for (const p of next.photos) void loadPicture(lctx, lib, p, pxFor(p, w, h, next.photos.length)).catch(() => undefined);
      const memo = `${deck}|${Math.round(w)}x${Math.round(h)}|${id}`;
      const before = lastShown.get(memo);
      const prev = before && before.slot !== slot && before.slot === slot - 1 ? before.shots : null;
      if (!before || before.slot !== slot) lastShown.set(memo, { slot, shots });
      while (lastShown.size > 16) lastShown.delete(lastShown.keys().next().value!);
      return { slot, deck, shots, prev: prev && o.transition === 'fade' ? prev : null, memory: chosen?.memory ?? false, size: { w, h } };
    },
    animationSync: true,
    animationCooldownMs: 2_000,
    animation: ({ trigger, data, prev, options }) => {
      if (trigger !== 'data' || (options as { transition: string }).transition !== 'fade' || !data?.prev?.length || !data.shots.length) return null;
      const before = prev?.data as FrameData | undefined;
      if (before && before.slot === data.slot) return null;
      return { id: 'fade', frames: FADE.frames, fps: FADE.fps };
    },
    // Nothing to show: no photos at all, or (on this day) none of this day.
    empty: ({ data, sources, now }) => {
      const lib = sources[SOURCE] as LibraryData | undefined;
      if (!lib) return false;
      if (lib.problem) return lib.problem !== 'unconfigured';
      if (lib.demo) return memoriesOnly && !pickFor(lib.photos, 'demo', 0, localDay(now), 'only');
      return !!data && !data.shots.length;
    },
    // A photo whose picture this process is still decoding (just started, or a screen's own thread): painted again soon.
    redraw: ({ data, view, sources, options, now }) => {
      const v = tapView(view);
      const lib = v ? (sources?.[SOURCE] as LibraryData | undefined) : undefined;
      const tapped = v && lib && !lib.demo && !lib.problem && data ? viewShots(lib, optionsOf(options), v, data, now)?.shots ?? [] : [];
      return data && [...data.shots, ...(data.prev ?? []), ...tapped].some((s) => !readyPicture(s.key)) ? { everyMs: 500 } : 'never';
    },
    // The next photo, on that screen; a minute after the last tap, back to the one of the hour.
    async tap(ctx) {
      const lib = ctx.sources[SOURCE] as LibraryData | undefined;
      if (!lib || lib.problem) return { pass: true };
      const o = optionsOf(ctx.options);
      const data = ctx.data;
      const slot = data?.slot ?? slotOf(ctx.now, o.everyMs);
      const was = tapView(ctx.view);
      const view: TapView = { slot, skip: was && was.slot === slot ? was.skip + 1 : 1 };
      if (lib.demo) return photosFor(lib, o, slot + view.skip, ctx.now, ctx.box) ? { view } : { pass: true };
      const next = viewShots(lib, o, view, data, ctx.now);
      if (!next) return { pass: true };
      // Decoded before it is painted where it can be (a few seconds at most), so it comes in whole.
      const lctx = { canvas: ctx.canvas, cacheDir: ctx.cacheDir, dataDir: ctx.dataDir, signal: ctx.signal };
      const loads = Promise.all(next.shots.map((s) => loadPicture(lctx, lib, s.photo, s.px))).catch(() => undefined);
      await Promise.race([loads, new Promise((r) => setTimeout(r, 3_000).unref?.())]);
      return { view };
    },
    render(g, ctx) {
      const { box } = ctx;
      g.save();
      g.beginPath();
      g.rect(box.x, box.y, box.w, box.h);
      g.clip();
      try {
        render(g, { ...ctx, options: optionsOf(ctx.options) } as Ctx, memoriesOnly);
      } finally {
        g.restore();
      }
    },
    demo: ({ now }) => ({ sources: { [SOURCE]: demoLibrary(now) } }),
  });
}

export const frame = makeFrame('frame');
export const memories = makeFrame('memories');

/** For the tests. */
export function forgetShown(): void {
  lastShown.clear();
}
