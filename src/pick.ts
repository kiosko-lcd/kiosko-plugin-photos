/**
 * Which photo is shown when. Time is cut into slots of `everyMs` against the
 * wall clock (every minute: at :00 of each minute), and each slot has its
 * photos, worked out from the library and the slot alone: every screen
 * showing the same library with the same options shows the same photo at
 * the same time, and nothing has to be remembered.
 *
 * The library is dealt like a shuffled deck: every photo once before any
 * comes back, in a new order each time round. Each slot takes the next card:
 * its photo. A tile with room for several side by side (see layout.ts)
 * takes a few more, from a second deck, to go beside it.
 *
 * "On this day": photos taken on today's date in other years. `mix` shows
 * one of them every other slot on the days there are some, `only` nothing
 * else (and the widget has nothing to show on the days there are none).
 */
import type { Photo } from './types.ts';

export type OnThisDay = 'mix' | 'only' | 'off';

/** The most photos a slot offers: its own and those that may go beside it. */
export const PER_SLOT = 6;

/** FNV-1a, 32 bits. */
export function hash32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** A seeded random sequence (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The slot of `now`: which `everyMs` of the wall clock (local time, so a day's slots start at midnight). */
export function slotOf(now: number, everyMs: number, offsetMin = new Date(now).getTimezoneOffset()): number {
  return Math.floor((now - offsetMin * 60_000) / Math.max(1000, everyMs));
}

/** When slot `slot` starts (the inverse of `slotOf`). */
export function slotStart(slot: number, everyMs: number, offsetMin: number): number {
  return slot * Math.max(1000, everyMs) + offsetMin * 60_000;
}

const decks = new Map<string, Uint32Array>();

/**
 * How many cards at each end of a round are kept apart from the other
 * round's (see `deck`): few enough that the middle always has one to swap
 * in (more than `near` cards: the old tail's may all be there).
 */
export const nearOf = (n: number) => Math.min(3, Math.floor((n - 1) / 3));

/** A round shuffled, as it comes (no adjustment). */
function shuffled(name: string, n: number, round: number): Uint32Array {
  const order = new Uint32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  const r = rng(hash32(`${name}|${n}|${round}`));
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    const t = order[i]!;
    order[i] = order[j]!;
    order[j] = t;
  }
  return order;
}

/**
 * The order of `n` cards in round `round` of a deck called `name` (kept for
 * the last few asked). None of the last few cards of the round before comes
 * among the first few of this one, so no photo comes back right away: such
 * a card is swapped with one from the middle, which leaves every round's
 * end as it was shuffled (so it is known without working out the rounds
 * before it).
 */
function deck(name: string, n: number, round: number): Uint32Array {
  const k = `${name}|${n}|${round}`;
  const had = decks.get(k);
  if (had) return had;
  const order = shuffled(name, n, round);
  const near = nearOf(n);
  if (near > 0) {
    const tail = new Set(Array.from(shuffled(name, n, round - 1).subarray(n - near)));
    for (let i = 0; i < near; i++) {
      if (!tail.has(order[i]!)) continue;
      for (let j = near; j < n - near; j++) {
        if (tail.has(order[j]!)) continue;
        const t = order[i]!;
        order[i] = order[j]!;
        order[j] = t;
        break;
      }
    }
  }
  decks.set(k, order);
  while (decks.size > 8) decks.delete(decks.keys().next().value!);
  return order;
}

/** Card `i` of an endless deck of `n` cards: every card once per round, each round shuffled anew. */
export function card(name: string, n: number, i: number): number {
  if (n <= 0) return -1;
  const round = Math.floor(i / n);
  return deck(name, n, round)[((i % n) + n) % n]!;
}

/** `YYYY-MM-DD` of `now` in local time. */
export function localDay(now: number): string {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** The photos taken on `day`'s date in other (earlier) years, oldest first. */
export function onThisDay(photos: readonly Photo[], day: string): Photo[] {
  const md = day.slice(5);
  const year = day.slice(0, 4);
  return photos.filter((p) => p.day && p.day.slice(5) === md && p.day.slice(0, 4) < year).sort((a, b) => (a.day! < b.day! ? -1 : a.day! > b.day! ? 1 : a.id < b.id ? -1 : 1));
}

/** Whether two photos are of the same shape: landscape, portrait or about square. */
export function sameShape(a: Pick<Photo, 'w' | 'h'>, b: Pick<Photo, 'w' | 'h'>): boolean {
  const shape = (p: Pick<Photo, 'w' | 'h'>) => (!(p.w > 0 && p.h > 0) ? 'landscape' : p.w / p.h > 1.15 ? 'landscape' : p.w / p.h < 0.87 ? 'portrait' : 'square');
  return shape(a) === shape(b);
}

export interface SlotPick {
  /** The photos for this slot: the first is the photo, the rest candidates for a tile with room for more. */
  photos: Photo[];
  /** It is one of this day's in another year. */
  memory: boolean;
}

/**
 * The photos of a slot. `name` keeps decks of different libraries or
 * options apart (the library's key and the options that change the list).
 * Null when there is nothing to show (no photos; or `only` and none of
 * this day).
 */
export function pickFor(photos: readonly Photo[], name: string, slot: number, day: string, mode: OnThisDay): SlotPick | null {
  if (!photos.length) return null;
  const memories = mode === 'off' ? [] : onThisDay(photos, day);
  if (mode === 'only' && !memories.length) return null;
  // The photo from its own deck (each once per round); the ones to go beside it from another.
  const fromDeck = (list: readonly Photo[], deckName: string, i: number): Photo[] => {
    const first = list[card(deckName, list.length, i)]!;
    const out: Photo[] = [first];
    const more = Math.min(PER_SLOT - 1, list.length - 1);
    for (let j = 0, k = 0; out.length <= more && k < more * 3; k++) {
      const p = list[card(`${deckName}|beside`, list.length, i * (PER_SLOT - 1) + j++)]!;
      if (!out.includes(p)) out.push(p);
    }
    return out;
  };
  // On a day with memories, `mix` gives every other slot to them (its own deck, so they all come round).
  if (memories.length && (mode === 'only' || slot % 2 === 0)) {
    const i = mode === 'only' ? slot : Math.floor(slot / 2);
    return { photos: fromDeck(memories, `${name}|memories|${day}`, i), memory: true };
  }
  const i = mode === 'off' || !memories.length ? slot : Math.floor(slot / 2);
  return { photos: fromDeck(photos, name, i), memory: false };
}
