/**
 * A folder of this computer as a library: its JPEGs, PNGs and WebPs, in its
 * subfolders too, each read once for its EXIF (the first `HEAD_BYTES`, never
 * the whole file) and remembered in an index in the plugin's `dataDir`, so
 * that a scan afterwards only stats the files and reads the new or changed
 * ones. A big folder seen for the first time is read in turns, a little
 * each time (`BUDGET_MS`): its photos are shown from the start, and their
 * dates and shapes come in as they are read.
 *
 * Passed over: hidden files and folders (`.thumbnails`, `.trash`…), the
 * NAS's own (`@eaDir`, `#recycle`) and Windows' (`$RECYCLE.BIN`).
 */
import { mkdir, open, opendir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, sep } from 'node:path';
import { dateFromName, epochOf, HEAD_BYTES, readMeta, seenSize } from './exif.ts';
import { hash32 } from './pick.ts';
import { MAX_PHOTOS, type Photo } from './types.ts';

/** File names taken for photos. */
export const PICTURE = /\.(jpe?g|png|webp)$/i;
/** Folders passed over besides the hidden ones. */
const SKIP = new Set(['@eaDir', '#recycle', '#snapshot', '$RECYCLE.BIN', 'System Volume Information', 'node_modules', 'lost+found']);
/** The most entries walked: past this the folder is not a photo library (a whole disk chosen by mistake). */
export const MAX_ENTRIES = 300_000;
/** Time given to reading new files' EXIF in one scan; the rest waits for the next. */
export const BUDGET_MS = 20_000;
/** Files read at once. */
const PARALLEL = 8;

/** What the index keeps of a file: its size and date (to know it hasn't changed) and what its EXIF said. */
type Known = [size: number, mtime: number, w: number, h: number, orientation: number, taken: string | null, offset: string | null];

interface Index {
  v: 1;
  root: string;
  files: Record<string, Known>;
}

export interface FolderScan {
  photos: Photo[];
  /** Photos found, before the cap. */
  total: number;
  /** Every file's EXIF has been read (false while a big new folder is being read in turns). */
  complete: boolean;
}

const indexFile = (dataDir: string, root: string) => join(dataDir, `folder-${hash32(root).toString(16)}.json`);

async function loadIndex(dataDir: string, root: string): Promise<Index> {
  try {
    const j = JSON.parse(await readFile(indexFile(dataDir, root), 'utf8')) as Index;
    if (j.v === 1 && j.root === root && j.files && typeof j.files === 'object') return j;
  } catch {
    /* none yet, or unreadable: start again */
  }
  return { v: 1, root, files: {} };
}

async function saveIndex(dataDir: string, index: Index): Promise<void> {
  await mkdir(dataDir, { recursive: true });
  const file = indexFile(dataDir, index.root);
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(index));
  await rename(tmp, file);
}

/** The photo files under `root` (relative paths with `/`), walked depth first, sorted. */
export async function listPictures(root: string, o: { recursive: boolean; signal?: AbortSignal }): Promise<{ files: string[]; truncated: boolean }> {
  const files: string[] = [];
  let entries = 0;
  const walk = async (dir: string): Promise<boolean> => {
    let d;
    try {
      d = await opendir(dir);
    } catch (err) {
      // The folder itself must be there; a subfolder we can't open is passed over.
      if (dir === root) throw err;
      return true;
    }
    const subdirs: string[] = [];
    for await (const e of d) {
      if (o.signal?.aborted) throw o.signal.reason;
      if (++entries > MAX_ENTRIES) return false;
      if (e.name.startsWith('.') || SKIP.has(e.name)) continue;
      if (e.isDirectory()) {
        if (o.recursive) subdirs.push(e.name);
      } else if ((e.isFile() || e.isSymbolicLink()) && PICTURE.test(e.name)) {
        files.push(relative(root, join(dir, e.name)).split(sep).join('/'));
      }
    }
    for (const s of subdirs.sort()) if (!(await walk(join(dir, s)))) return false;
    return true;
  };
  const whole = await walk(root);
  return { files: files.sort(), truncated: !whole };
}

/** The first bytes of a file. */
async function head(file: string): Promise<Uint8Array> {
  const fh = await open(file, 'r');
  try {
    const buf = Buffer.alloc(HEAD_BYTES);
    const { bytesRead } = await fh.read(buf, 0, HEAD_BYTES, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

/**
 * The photos in `root`. Throws when the folder isn't there (or can't be
 * read): the source then says so in Settings → Data sources.
 */
export async function scanFolder(root: string, o: { dataDir: string; recursive: boolean; signal?: AbortSignal; now?: () => number; budgetMs?: number }): Promise<FolderScan> {
  const clock = o.now ?? Date.now;
  const started = clock();
  const budget = o.budgetMs ?? BUDGET_MS;
  const info = await stat(root);
  if (!info.isDirectory()) throw new Error(`not a folder: ${root}`);
  const { files } = await listPictures(root, { recursive: o.recursive, signal: o.signal });
  // A library too big for the list: the same sample every time (by the files' names), whatever order they come in.
  const chosen = files.length > MAX_PHOTOS ? files.map((f) => ({ f, h: hash32(f) })).sort((a, b) => a.h - b.h).slice(0, MAX_PHOTOS).map((x) => x.f).sort() : files;

  const index = await loadIndex(o.dataDir, root);
  const next: Record<string, Known> = {};
  let changed = Object.keys(index.files).length !== chosen.length;
  let complete = true;
  const unknown: string[] = [];
  // Stat everything; what is new or changed is read afterwards, as far as the budget goes.
  const stats = new Map<string, { size: number; mtime: number }>();
  for (let i = 0; i < chosen.length; i += 64) {
    if (o.signal?.aborted) throw o.signal.reason;
    await Promise.all(
      chosen.slice(i, i + 64).map(async (rel) => {
        try {
          const s = await stat(join(root, rel));
          stats.set(rel, { size: s.size, mtime: Math.round(s.mtimeMs) });
        } catch {
          /* gone since it was listed */
        }
      }),
    );
  }
  for (const rel of chosen) {
    const s = stats.get(rel);
    if (!s) continue;
    const k = index.files[rel];
    if (k && k[0] === s.size && k[1] === s.mtime) next[rel] = k;
    else unknown.push(rel);
  }
  let at = 0;
  const worker = async () => {
    while (at < unknown.length) {
      if (o.signal?.aborted) throw o.signal.reason;
      if (clock() - started > budget) {
        complete = false;
        return;
      }
      const rel = unknown[at++]!;
      const s = stats.get(rel)!;
      try {
        const m = readMeta(await head(join(root, rel)));
        // Not a picture after all (a misnamed file): remembered as such, with no size.
        next[rel] = m ? [s.size, s.mtime, m.w, m.h, m.orientation, m.taken, m.offset] : [s.size, s.mtime, 0, 0, 1, null, null];
        changed = true;
      } catch {
        /* unreadable now: tried again next time */
      }
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  if (changed) {
    await saveIndex(o.dataDir, { v: 1, root, files: next }).catch(() => undefined);
  }

  const photos: Photo[] = [];
  for (const rel of chosen) {
    const k = next[rel];
    if (k && k[2] === 0 && k[3] === 0 && k[5] === null && k[0] < 64) continue; // a tiny file that isn't a picture
    const name = basename(rel);
    const taken = k?.[5] ?? dateFromName(name);
    const seen = k ? seenSize({ w: k[2], h: k[3], orientation: k[4] }) : { w: 0, h: 0 };
    const dir = dirname(rel);
    photos.push({
      id: `f:${rel}`,
      kind: 'file',
      ref: join(root, rel),
      w: seen.w,
      h: seen.h,
      orientation: k?.[4] ?? 1,
      day: taken ? taken.slice(0, 10) : null,
      takenAt: taken ? epochOf(taken, k?.[6] ?? null) : null,
      place: null,
      album: dir === '.' ? null : dir.split('/').pop()!,
    });
  }
  return { photos, total: files.length, complete };
}
