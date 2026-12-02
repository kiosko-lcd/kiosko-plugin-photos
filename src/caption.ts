/**
 * The few words under a photo: how long ago it was taken ("3 years ago"),
 * its date, and where (Immich's place, else the folder it is in). Short
 * versions for small tiles; nothing at all when nothing is known.
 */
import type { BaseContext } from '@kiosko/sdk';
import { YEARS_AGO } from './labels.ts';
import type { Photo } from './types.ts';

/** Whole years from `day` (`YYYY-MM-DD`) to `now`'s local date: an anniversary counts on its day. */
export function yearsSince(day: string, now: number): number {
  const d = new Date(now);
  const [y, m, dd] = day.split('-').map(Number) as [number, number, number];
  let years = d.getFullYear() - y;
  if (d.getMonth() + 1 < m || (d.getMonth() + 1 === m && d.getDate() < dd)) years--;
  return years;
}

/** `day` as a date in the user's language: "2 December 2023", "2 de diciembre de 2023", "2023年12月2日". */
export function dateText(day: string, locale: string, short = false): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  try {
    return new Intl.DateTimeFormat(locale, short ? { month: 'short', year: 'numeric' } : { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(y, m - 1, d, 12));
  } catch {
    return day;
  }
}

export interface Caption {
  /** "3 years ago", when it is a year or more. */
  ago: string | null;
  /** Its date. */
  date: string | null;
  /** Where, or its album. */
  where: string | null;
}

type Ctx = Pick<BaseContext, 'now' | 'locale' | 'plural'>;

export function captionOf(photo: Photo, ctx: Ctx, o: { showDate: boolean; showPlace: boolean }): Caption {
  const ago = o.showDate && photo.day ? yearsSince(photo.day, ctx.now) : 0;
  return {
    ago: ago >= 1 ? ctx.plural(ago, YEARS_AGO) : null,
    date: o.showDate && photo.day ? dateText(photo.day, ctx.locale) : null,
    where: o.showPlace ? (photo.place ?? photo.album) : null,
  };
}

/** The caption as one line, from the most to the least it can say: all, then without the date, then just the first part. */
export function captionLines(c: Caption): string[] {
  const parts = [c.ago, c.date, c.where].filter((x): x is string => !!x);
  if (!parts.length) return [];
  const out = [parts.join(' · ')];
  if (c.ago && c.where) out.push(`${c.ago} · ${c.where}`);
  if (parts.length > 1) out.push(parts[0]!);
  return [...new Set(out)];
}
