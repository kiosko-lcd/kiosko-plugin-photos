/** What the `photos/library` source hands every widget: the list of photos, never their pixels. */

/** One photo of the library. */
export interface Photo {
  /** Stable while it is the same photo: `f:<path in the folder>` or `i:<Immich asset id>`. */
  id: string;
  /** Where its bytes are: a file, an Immich asset, or one of the demo's pictures. */
  kind: 'file' | 'immich' | 'demo';
  /** The file's full path, the Immich asset id, or the demo picture's number. */
  ref: string;
  /** As seen (turned by its orientation); 0 when unknown until it is decoded. */
  w: number;
  h: number;
  /** EXIF orientation of the bytes (1 to 8): what the decoder may have to apply (see orient.ts). */
  orientation: number;
  /** The day it was taken, by the camera's clock (`YYYY-MM-DD`): what "on this day" compares; null if unknown. */
  day: string | null;
  /** When it was taken, epoch ms, for "N years ago"; null if unknown. */
  takenAt: number | null;
  /** Where, in words, when known (Immich's city and country). */
  place: string | null;
  /** The folder it is in (relative to the one chosen, not shown when it is that one), or its Immich album. */
  album: string | null;
}

export interface Library {
  /** Changes whenever the list does: picks are remembered by it. */
  key: string;
  provider: 'folder' | 'immich' | 'demo';
  photos: Photo[];
  /** Photos found before the cap (see `MAX_PHOTOS`). */
  total: number;
  readAt: number;
  /** For the Immich ones: which server to ask for the pixels (see immich.ts `clientOf`); never the key itself. */
  client?: string;
  /** Nothing to show, and why, in a few words (the folder is missing, the album is empty…). */
  problem?: string;
  demo?: boolean;
}

/** The most photos kept in the list: a sample of a bigger library (the newest scan picks them at random). */
export const MAX_PHOTOS = 20_000;
