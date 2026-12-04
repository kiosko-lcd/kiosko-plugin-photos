/**
 * Immich (https://immich.app) as a library, through its API with a key of
 * the least it needs: `asset.read` (to search), `asset.view` (the previews),
 * `album.read` (albums) and `memory.read` ("on this day"). Its own photos
 * never leave it but as the previews Immich makes (about 1440 px), kept in
 * the plugin's cache.
 *
 * Immich 3 searches with a `filter`; 1 and 2 with plain fields (still
 * answered by 3, deprecated). The server's version says which. Recorded
 * against Immich 3.4.2 (src/fixtures/immich).
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { mkdir, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { matchFilter } from '@kiosko/sdk';
import { MAX_PHOTOS, type Photo } from './types.ts';

export const VERSION = '0.1.1';
const AGENT = `kiosko-plugin-photos/${VERSION} (+https://kioskolcd.dev)`;

export type ImmichWhat = 'albums' | 'favourites' | 'random';

export interface ImmichSpec {
  url: string;
  apiKey: string;
  what: ImmichWhat;
  /** Album names (patterns, see `matchFilter`); empty: every album. */
  albums: string[];
}

export interface ImmichAlbum {
  id: string;
  name: string;
  count: number;
}

export interface ImmichRead {
  photos: Photo[];
  total: number;
  albums: ImmichAlbum[];
  /** `major.minor.patch` of the server. */
  server: string;
}

/** What went wrong, in words a person can act on (shown in Settings → Data sources). */
export class ImmichError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ImmichError';
    this.status = status;
  }
}

type Fetch = typeof fetch;

/** The server's URL without its trailing slash or a pasted `/api`, or null if it isn't a URL. */
export function baseUrl(url: string): string | null {
  const u = url.trim().replace(/\/+$/, '').replace(/\/api$/, '');
  return /^https?:\/\/[^\s/]+/.test(u) ? u : null;
}

/** Talks to one server with one key. */
export class Immich {
  readonly base: string;
  private readonly key: string;
  private readonly fetch: Fetch;
  private version: { major: number; minor: number; patch: number } | null = null;

  constructor(url: string, key: string, o: { fetch?: Fetch } = {}) {
    const base = baseUrl(url);
    if (!base) throw new ImmichError(`not a server address: "${url}" (it looks like http://192.168.1.20:2283)`, 0);
    this.base = base;
    this.key = key.trim();
    this.fetch = o.fetch ?? fetch;
  }

  private async call(path: string, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<Response> {
    const headers: Record<string, string> = { 'x-api-key': this.key, 'user-agent': AGENT, accept: 'application/json' };
    if (init.body !== undefined) headers['content-type'] = 'application/json';
    let res: Response;
    try {
      res = await this.fetch(`${this.base}/api${path}`, { method: init.method ?? 'GET', headers, ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}), ...(init.signal ? { signal: init.signal } : {}) });
    } catch (err) {
      if (init.signal?.aborted) throw err;
      throw new ImmichError(`can't reach Immich at ${this.base}: ${err instanceof Error ? (err.cause instanceof Error ? err.cause.message : err.message) : String(err)}`, 0);
    }
    if (!res.ok) {
      const said = await res
        .json()
        .then((body: unknown) => {
          const m = (body as { message?: unknown } | null)?.message;
          return typeof m === 'string' ? m : Array.isArray(m) ? m.join('; ') : '';
        })
        .catch(() => '');
      if (res.status === 401) throw new ImmichError(`Immich refused the API key${said ? ` (${said})` : ''}`, 401);
      if (res.status === 403) throw new ImmichError(`the API key can't do this${said ? `: ${said}` : ''}; it needs asset.read, asset.view, album.read and memory.read`, 403);
      throw new ImmichError(`Immich answered ${res.status} to ${path.split('?')[0]}${said ? `: ${said}` : ''}`, res.status);
    }
    return res;
  }

  private async json<T>(path: string, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
    const res = await this.call(path, init);
    return (await res.json()) as T;
  }

  /** The server's version, asked once. */
  async server(signal?: AbortSignal): Promise<{ major: number; minor: number; patch: number }> {
    this.version ??= await this.json<{ major: number; minor: number; patch: number }>('/server/version', { signal });
    return this.version;
  }

  async albums(signal?: AbortSignal): Promise<ImmichAlbum[]> {
    const list = await this.json<{ id: string; albumName: string; assetCount: number }[]>('/albums', { signal });
    return list.map((a) => ({ id: a.id, name: a.albumName, count: a.assetCount })).sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Every photo the search finds (pages of 1000), up to `MAX_PHOTOS`. `kind`: an album's, or the favourites. */
  async search(kind: { album: string } | { favourites: true }, signal?: AbortSignal): Promise<ImmichAsset[]> {
    const v = await this.server(signal);
    const out: ImmichAsset[] = [];
    let cursor: string | null = null;
    let page: number | null = null;
    for (let n = 0; n < 50 && out.length < MAX_PHOTOS; n++) {
      // Immich 3: a filter (and a cursor from 3.2). 1 and 2: plain fields and page numbers.
      const body: Record<string, unknown> =
        v.major >= 3
          ? { size: 1000, withExif: true, filter: { type: { eq: 'IMAGE' }, ...('album' in kind ? { albumIds: { any: [kind.album] } } : { isFavorite: { eq: true } }) } }
          : { size: 1000, withExif: true, type: 'IMAGE', ...('album' in kind ? { albumIds: [kind.album] } : { isFavorite: true }) };
      if (cursor) body.cursor = cursor;
      else if (page) body.page = page;
      const r = await this.json<{ assets: { items: ImmichAsset[]; nextPage?: string | null; nextCursor?: string | null } }>('/search/metadata', { method: 'POST', body, signal });
      out.push(...r.assets.items);
      cursor = r.assets.nextCursor ?? null;
      page = cursor ? null : r.assets.nextPage ? Number(r.assets.nextPage) : null;
      if (!cursor && !page) break;
    }
    return out;
  }

  /** A random sample of the whole library. */
  async random(size: number, signal?: AbortSignal): Promise<ImmichAsset[]> {
    const v = await this.server(signal);
    const body = v.major >= 3 ? { size, withExif: true, filter: { type: { eq: 'IMAGE' }, visibility: { eq: 'timeline' } } } : { size, withExif: true, type: 'IMAGE' };
    return this.json<ImmichAsset[]>('/search/random', { method: 'POST', body, signal });
  }

  /** Immich's own "on this day" memories for `day` (`YYYY-MM-DD`): their photos. */
  async memories(day: string, signal?: AbortSignal): Promise<ImmichAsset[]> {
    const list = await this.json<{ type: string; assets: ImmichAsset[] }[]>(`/memories?for=${day}&type=on_this_day`, { signal });
    return list.flatMap((m) => m.assets ?? []);
  }

  /** The preview of an asset (a JPEG of about 1440 px, turned the right way up): its bytes. */
  async preview(id: string, signal?: AbortSignal): Promise<Uint8Array> {
    const res = await this.call(`/assets/${encodeURIComponent(id)}/thumbnail?size=preview`, { signal });
    return new Uint8Array(await res.arrayBuffer());
  }
}

/** The parts of Immich's `AssetResponseDto` that are read here. */
export interface ImmichAsset {
  id: string;
  type?: string;
  width?: number | null;
  height?: number | null;
  localDateTime?: string;
  fileCreatedAt?: string;
  isTrashed?: boolean;
  visibility?: string;
  exifInfo?: {
    exifImageWidth?: number | null;
    exifImageHeight?: number | null;
    orientation?: string | null;
    dateTimeOriginal?: string | null;
    city?: string | null;
    state?: string | null;
    country?: string | null;
  } | null;
}

/** An Immich asset as a photo of the library; null for what isn't one to show (a video, in the trash, hidden or locked). */
export function photoOf(a: ImmichAsset, album: string | null = null): Photo | null {
  if (a.type && a.type !== 'IMAGE') return null;
  if (a.isTrashed || a.visibility === 'hidden' || a.visibility === 'locked') return null;
  const e = a.exifInfo ?? {};
  // `width` and `height` (Immich 2 and later) are as seen; before, the EXIF's are as stored.
  let w = a.width ?? 0, h = a.height ?? 0;
  if (!(w > 0 && h > 0)) {
    const o = Number(e.orientation ?? 1);
    w = e.exifImageWidth ?? 0;
    h = e.exifImageHeight ?? 0;
    if (o >= 5 && o <= 8) [w, h] = [h, w];
  }
  // `localDateTime` is the camera's clock, written as if it were UTC: its date is the day it was taken there.
  const local = a.localDateTime ?? null;
  const day = local && /^\d{4}-\d\d-\d\d/.test(local) ? local.slice(0, 10) : null;
  const taken = Date.parse(e.dateTimeOriginal ?? a.fileCreatedAt ?? '');
  const place = [e.city ?? e.state, e.country].filter((x): x is string => !!x && !!x.trim()).join(', ') || null;
  return { id: `i:${a.id}`, kind: 'immich', ref: a.id, w, h, orientation: 1, day, takenAt: Number.isFinite(taken) ? taken : null, place, album };
}

/** Reads what the options ask for, as photos. */
export async function readImmich(client: Immich, spec: Pick<ImmichSpec, 'what' | 'albums'>, o: { day: string; signal?: AbortSignal; log?: (m: string) => void }): Promise<ImmichRead> {
  const v = await client.server(o.signal);
  const byId = new Map<string, Photo>();
  const add = (list: ImmichAsset[], album: string | null) => {
    for (const a of list) {
      if (byId.size >= MAX_PHOTOS) return;
      const p = photoOf(a, album);
      if (p && !byId.has(p.id)) byId.set(p.id, p);
    }
  };
  let albums: ImmichAlbum[] = [];
  try {
    albums = await client.albums(o.signal);
  } catch (err) {
    // Without album.read the albums can't be chosen; the rest works.
    if (spec.what === 'albums' || !(err instanceof ImmichError && err.status === 403)) throw err;
  }
  let total = 0;
  if (spec.what === 'albums') {
    const chosen = albums.filter((a) => matchFilter([a.name, a.id], spec.albums));
    if (!chosen.length) throw new ImmichError(spec.albums.length ? `no album called ${spec.albums.join(', ')} (there are: ${albums.map((a) => a.name).join(', ') || 'none'})` : 'there are no albums in this Immich', 404);
    for (const a of chosen) {
      const list = await client.search({ album: a.id }, o.signal);
      total += list.length;
      add(list, a.name);
    }
  } else if (spec.what === 'favourites') {
    const list = await client.search({ favourites: true }, o.signal);
    total = list.length;
    add(list, null);
  } else {
    const list = await client.random(RANDOM_SIZE, o.signal);
    add(list, null);
    // Immich's own memories of today, so that "on this day" has them among a random sample.
    try {
      add(await client.memories(o.day, o.signal), null);
    } catch (err) {
      o.log?.(`memories: ${err instanceof Error ? err.message : String(err)}`);
    }
    total = byId.size;
  }
  return { photos: [...byId.values()], total, albums, server: `${v.major}.${v.minor}.${v.patch}` };
}

/** How many photos a random read brings: a new sample each read, about a day's worth at one a minute… in an hour. */
export const RANDOM_SIZE = 250;

// ---------- Clients by id: the data names the server, never the key ----------
//
// The library's data says which server a photo is on by an id (a hash),
// never with the key: data travels (to other processes, to the editor's
// lists of data paths). The client lives in this process; a process that
// has just started (an isolated plugin's, after a restart; a screen's own
// thread) rebuilds it, when it first needs it, from the source's options
// as its last read left them in the plugin's data folder (the address and
// the key, readable by this user only, as Kiosko's own config is).

const clients = new Map<string, Immich>();

/** The id of a server and key, as the library's data carries it (a hash: the key itself stays here). */
export function clientId(url: string, key: string): string {
  return createHash('sha256').update(`${baseUrl(url) ?? url}\n${key.trim()}`).digest('hex').slice(0, 16);
}

const keyFile = (dataDir: string, id: string) => join(dataDir, 'immich', `${id}.json`);

/**
 * The client for a server and key, made once. With `dataDir`, its options
 * are left there for `clientOf` to rebuild it from in another process.
 */
export function clientFor(url: string, key: string, o: { fetch?: Fetch; dataDir?: string } = {}): { id: string; client: Immich } {
  const id = clientId(url, key);
  let client = clients.get(id);
  if (!client) clients.set(id, (client = new Immich(url, key, o)));
  if (o.dataDir) remember(o.dataDir, id, url, key);
  return { id, client };
}

/** Options of a server no read has used for this long are deleted (a key replaced, a profile removed). */
export const FORGET_KEYS_MS = 30 * 86_400_000;

const remembered = new Set<string>();
function remember(dataDir: string, id: string, url: string, key: string): void {
  const file = keyFile(dataDir, id);
  if (remembered.has(file)) return;
  try {
    const dir = join(dataDir, 'immich');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (!existsSync(file)) writeFileSync(file, JSON.stringify({ url, key }), { mode: 0o600 });
    // In use: its date says so. The others, if long unused, go.
    const now = new Date();
    utimesSync(file, now, now);
    for (const name of readdirSync(dir)) {
      const other = join(dir, name);
      if (other !== file && name.endsWith('.json') && now.getTime() - statSync(other).mtimeMs > FORGET_KEYS_MS) unlinkSync(other);
    }
    remembered.add(file);
  } catch {
    /* not this time: tried again on the next read */
  }
}

/**
 * The client the library's data names (see `Library.client`): this
 * process's, or rebuilt from what the source's last read left in `dataDir`.
 */
export function clientOf(id: string | undefined, dataDir?: string, o: { fetch?: Fetch } = {}): Immich | undefined {
  if (!id) return undefined;
  const had = clients.get(id);
  if (had || !dataDir) return had;
  try {
    const { url, key } = JSON.parse(readFileSync(keyFile(dataDir, id), 'utf8')) as { url: string; key: string };
    // Only what makes that id: never a client for other options under it.
    if (clientId(url, key) !== id) return undefined;
    const client = new Immich(url, key, o);
    clients.set(id, client);
    return client;
  } catch {
    return undefined;
  }
}

/** For the tests: as a process that has just started. */
export function forgetClients(): void {
  clients.clear();
  remembered.clear();
}

// ---------- The previews, kept in the cache ----------

/** The most previews kept on disk, and their total size. */
export const MAX_PREVIEWS = 400;
export const MAX_PREVIEW_BYTES = 160 * 1024 * 1024;

const inflight = new Map<string, Promise<string>>();

/** The file of an asset's preview in `cacheDir`, downloaded first if it isn't there. */
export async function previewFile(client: Immich, clientKey: string, assetId: string, cacheDir: string, signal?: AbortSignal): Promise<string> {
  const dir = join(cacheDir, 'immich', clientKey);
  const file = join(dir, `${assetId.replace(/[^\w-]/g, '_')}.jpg`);
  try {
    await stat(file);
    return file;
  } catch {
    /* not yet */
  }
  const had = inflight.get(file);
  if (had) return had;
  const p = (async () => {
    const bytes = await client.preview(assetId, signal);
    await mkdir(dir, { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, bytes);
    await rename(tmp, file);
    await trim(dir, MAX_PREVIEWS, MAX_PREVIEW_BYTES).catch(() => undefined);
    return file;
  })();
  inflight.set(file, p);
  try {
    return await p;
  } finally {
    inflight.delete(file);
  }
}

/** Deletes the oldest files of `dir` past `maxFiles` or `maxBytes`. */
export async function trim(dir: string, maxFiles: number, maxBytes: number): Promise<number> {
  const names = (await readdir(dir)).filter((n) => !n.endsWith('.tmp'));
  const files = await Promise.all(names.map(async (n) => ({ n, s: await stat(join(dir, n)).catch(() => null) })));
  const live = files.filter((f): f is { n: string; s: NonNullable<typeof f.s> } => !!f.s).sort((a, b) => b.s.mtimeMs - a.s.mtimeMs);
  let bytes = 0, removed = 0;
  for (const [i, f] of live.entries()) {
    bytes += f.s.size;
    if (i >= maxFiles || bytes > maxBytes) {
      await unlink(join(dir, f.n)).catch(() => undefined);
      removed++;
    }
  }
  return removed;
}
