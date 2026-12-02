/**
 * `photos/library`: the list of photos the widgets and the slideshow show,
 * from a folder of this computer or from Immich. Profiles: one per folder,
 * album or person's library (the family's and yours, the holidays…), each
 * read on its own; a widget picks one.
 *
 * Only the list travels to the widgets (where each photo is, its shape,
 * day and place); they decode the few they show (picture.ts).
 */
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { defineSource, t } from '@kiosko/sdk';
import { demoLibrary } from './demo.ts';
import { scanFolder } from './folder.ts';
import { L } from './i18n.ts';
import { clientFor, ImmichError, readImmich, type ImmichAlbum, type ImmichWhat } from './immich.ts';
import { hash32, localDay } from './pick.ts';
import type { Library, Photo } from './types.ts';

export const SOURCE = 'photos/library';

/** The library's data, with the albums the editor offers (Immich). */
export interface LibraryData extends Library {
  albums?: ImmichAlbum[];
}

export const sourceOptions = t.object({
  provider: t.enum(['folder', 'immich'] as const, {
    default: 'folder',
    label: L('Photos from', 'Fotos de', 'Fotos aus', '照片来源', '相片來源'),
    labels: {
      folder: L('A folder of this computer', 'Una carpeta de este ordenador', 'Einem Ordner dieses Computers', '这台电脑上的文件夹', '這台電腦上的資料夾'),
      immich: L('Immich', 'Immich', 'Immich', 'Immich', 'Immich'),
    },
  }),
  folder: t.string({
    default: '',
    format: 'path',
    risk: 'path',
    placeholder: '~/Pictures',
    label: L('Folder', 'Carpeta', 'Ordner', '文件夹', '資料夾'),
    help: L(
      'JPEG, PNG and WebP, in its subfolders too. Nothing is changed or uploaded; the first time, a big folder is read a little at a time.',
      'JPEG, PNG y WebP, también en sus subcarpetas. No se cambia ni se sube nada; la primera vez, una carpeta grande se lee poco a poco.',
      'JPEG, PNG und WebP, auch in Unterordnern. Nichts wird verändert oder hochgeladen; beim ersten Mal wird ein großer Ordner nach und nach gelesen.',
      '支持 JPEG、PNG 和 WebP，包括子文件夹。不会修改或上传任何内容；首次读取大文件夹时会分批进行。',
      '支援 JPEG、PNG 和 WebP，包括子資料夾。不會修改或上傳任何內容；首次讀取大型資料夾時會分批進行。',
    ),
  }),
  includeSubfolders: t.boolean({ default: true, label: L('Include subfolders', 'Incluir subcarpetas', 'Unterordner einbeziehen', '包括子文件夹', '包括子資料夾') }),
  immichUrl: t.string({
    default: '',
    format: 'url',
    risk: 'network',
    placeholder: 'http://192.168.1.20:2283',
    label: L('Immich address', 'Dirección de Immich', 'Immich-Adresse', 'Immich 地址', 'Immich 位址'),
  }),
  immichKey: t.string({
    default: '',
    secret: true,
    label: L('API key', 'Clave de API', 'API-Schlüssel', 'API 密钥', 'API 金鑰'),
    help: L(
      'In Immich: your account → Account settings → API keys → New API key, with asset.read, asset.view, album.read and memory.read.',
      'En Immich: tu cuenta → Ajustes de la cuenta → Claves de API → Nueva clave de API, con asset.read, asset.view, album.read y memory.read.',
      'In Immich: dein Konto → Kontoeinstellungen → API-Schlüssel → Neuer API-Schlüssel, mit asset.read, asset.view, album.read und memory.read.',
      '在 Immich 中：你的账户 → 账户设置 → API 密钥 → 新建 API 密钥，授予 asset.read、asset.view、album.read 和 memory.read 权限。',
      '在 Immich 中：你的帳號 → 帳號設定 → API 金鑰 → 新增 API 金鑰，授予 asset.read、asset.view、album.read 和 memory.read 權限。',
    ),
  }),
  immichPhotos: t.enum(['albums', 'favourites', 'random'] as const, {
    default: 'albums',
    label: L('Which photos', 'Qué fotos', 'Welche Fotos', '哪些照片', '哪些相片'),
    labels: {
      albums: L('Albums', 'Álbumes', 'Alben', '相册', '相簿'),
      favourites: L('Favourites', 'Favoritas', 'Favoriten', '收藏', '收藏'),
      random: L('All of them, a few hundred at a time', 'Todas, unos cientos cada vez', 'Alle, jeweils ein paar Hundert', '全部（每次随机取几百张）', '全部（每次隨機取幾百張）'),
    },
  }),
  albums: t.filter({
    label: L('Albums', 'Álbumes', 'Alben', '相册', '相簿'),
    help: L('Their names; empty: every album.', 'Sus nombres; vacío: todos los álbumes.', 'Ihre Namen; leer: alle Alben.', '相册名称；留空表示全部相册。', '相簿名稱；留空表示全部相簿。'),
    choices: { source: SOURCE, list: 'albums' },
  }),
});

type Options = {
  provider: 'folder' | 'immich';
  folder: string;
  includeSubfolders: boolean;
  immichUrl: string;
  immichKey: string;
  immichPhotos: ImmichWhat;
  albums: string[];
};

/** `~/Pictures` and relative paths, as full paths. */
export function expandPath(p: string): string {
  const s = p.trim();
  if (s === '~') return homedir();
  if (s.startsWith('~/') || s.startsWith('~\\')) return join(homedir(), s.slice(2));
  return isAbsolute(s) ? s : join(homedir(), s);
}

/** A key that changes when the list does. */
export function keyOf(provider: string, photos: readonly Photo[]): string {
  let h = hash32(provider);
  for (const p of photos) h = hash32(`${h}|${p.id}|${p.w}|${p.h}|${p.day ?? ''}`);
  return `${provider}-${photos.length}-${h.toString(36)}`;
}

const empty = (provider: Library['provider'], now: number, problem: string): LibraryData => ({ key: `${provider}-none`, provider, photos: [], total: 0, readAt: now, problem });

export const library = defineSource({
  id: 'library',
  name: L('Photo library', 'Fototeca', 'Fotobibliothek', '照片库', '相片庫'),
  description: L(
    'The photos of a folder of this computer, or of your Immich (albums, favourites or all of them), as a list: where each is, its shape, the day it was taken and where. Read again every few minutes; a folder is read only for what changed.',
    'Las fotos de una carpeta de este ordenador, o de tu Immich (álbumes, favoritas o todas), como una lista: dónde está cada una, su forma, el día en que se hizo y dónde. Se vuelve a leer cada pocos minutos; de una carpeta solo se lee lo que cambió.',
    'Die Fotos eines Ordners dieses Computers oder deines Immich (Alben, Favoriten oder alle) als Liste: wo jedes liegt, seine Form, der Aufnahmetag und der Ort. Wird alle paar Minuten neu gelesen; bei einem Ordner nur, was sich geändert hat.',
    '这台电脑上某个文件夹或你的 Immich（相册、收藏或全部）中的照片清单：每张照片的位置、尺寸、拍摄日期和地点。每隔几分钟重新读取；文件夹只读取有变化的部分。',
    '這台電腦上某個資料夾或你的 Immich（相簿、收藏或全部）中的相片清單：每張相片的位置、尺寸、拍攝日期和地點。每隔幾分鐘重新讀取；資料夾只讀取有變動的部分。',
  ),
  options: sourceOptions,
  profiles: true,
  intervalMs: 10 * 60_000,
  minIntervalMs: 60_000,
  timeoutMs: 90_000,
  async read(ctx): Promise<LibraryData> {
    const o = ctx.options as Options;
    const now = ctx.now;
    if (o.provider === 'immich') {
      if (!o.immichUrl.trim() || !o.immichKey.trim()) return empty('immich', now, 'unconfigured');
      // Its options left in the data folder: another process rebuilds the client from them when it needs it.
      const { id, client } = clientFor(o.immichUrl, o.immichKey, { dataDir: ctx.dataDir });
      try {
        const r = await readImmich(client, { what: o.immichPhotos, albums: o.albums ?? [] }, { day: localDay(now), signal: ctx.signal, log: (m) => ctx.log(m) });
        if (!r.photos.length) return { ...empty('immich', now, 'empty'), albums: r.albums, client: id };
        return { key: keyOf(`immich-${id}`, r.photos), provider: 'immich', photos: r.photos, total: r.total, readAt: now, client: id, albums: r.albums };
      } catch (err) {
        // A key refused, a permission missing, an album gone: said on the tile. Anything else (the network): the last list stays.
        if (err instanceof ImmichError && err.status >= 400 && err.status < 500) return empty('immich', now, err.message);
        throw err;
      }
    }
    if (!o.folder.trim()) return empty('folder', now, 'unconfigured');
    const root = expandPath(o.folder);
    try {
      const scan = await scanFolder(root, { dataDir: join(ctx.dataDir, ctx.profile ? `profile-${ctx.profile}` : 'default'), recursive: o.includeSubfolders, signal: ctx.signal });
      if (!scan.photos.length) return empty('folder', now, 'empty');
      return { key: keyOf(`folder-${root}`, scan.photos), provider: 'folder', photos: scan.photos, total: scan.total, readAt: now };
    } catch (err) {
      if (ctx.signal.aborted) throw err;
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EACCES' || /not a folder/.test(String(err))) return empty('folder', now, `${root}: ${code === 'EACCES' ? 'not allowed to read it' : 'not found'}`);
      throw err;
    }
  },
  choices: {
    albums: (data: LibraryData) => (data.albums ?? []).map((a) => ({ value: a.name, label: `${a.name} (${a.count})` })),
  },
  demo: ({ now }) => demoLibrary(now) as LibraryData,
});
