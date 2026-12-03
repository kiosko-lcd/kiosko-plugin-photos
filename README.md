# kiosko-plugin-photos

Your photos on the panel, the tablet or the TV: a folder of this computer or your [Immich](https://immich.app) (albums, favourites or all of them), one at a time or several side by side on long panels, fitted to the tile's shape, with when and where each was taken. Photos from this day in other years, now and then or on their own. And a slideshow with a slow zoom over the whole screen, as an interlude. Nothing is uploaded anywhere.

A plugin for [Kiosko](https://github.com/kiosko-lcd/kiosko), the widget mosaic for small USB LCD panels.

![Three photos side by side on a 1920×462 panel](docs/frame-bar.png)

| A TV, two portraits side by side | A phone held upright | A square screen | On this day |
|---|---|---|---|
| ![](docs/frame-tv.png) | ![](docs/frame-phone.png) | ![](docs/frame-square.png) | ![](docs/memories.png) |

*The pictures are the plugin's demo: scenes painted by its own code (`src/demo.ts`), nobody's photos.*

## Install

In Kiosko, **Plugins → Install from npm** → `kiosko-plugin-photos`, then restart Kiosko. Or from a terminal:

```sh
npm install --prefix ~/.config/kiosko/plugins kiosko-plugin-photos
```

(macOS: `~/Library/Application Support/Kiosko/plugins`, Windows: `%APPDATA%\Kiosko\plugins`.)

Then, in **Settings → Data sources → Photo library**, choose a folder (or your Immich), and drop **Photo frame** on a page. For a TV or a tablet, **New page → Photo frame** makes a page that is all photo.

## Requirements

- **A folder**: JPEG, PNG or WebP photos, in subfolders too. Nothing else to install.
- **Immich** (tried with 3.4.2; 1.x and 2.x are spoken to in their own way): its address and an API key. In Immich: your account → *Account settings* → *API keys* → *New API key*, with only `asset.read`, `asset.view`, `album.read` and `memory.read`. `album.read` is only needed to choose albums; `memory.read` for Immich's own "on this day" with *All of them*.

## What it does on your machine

- **Reads**: the folder you choose, and nothing else of yours. Nothing is written there.
- **Internet**: only the Immich you point it at (usually on your own network).
- **Its cache** (`cacheDir`, in RAM where there is a tmpfs): a copy of each photo shown, at most 2048 px (up to 600 files and 200 MB), so that an original is decoded once; and Immich's previews (up to 400 files and 160 MB). Its data folder keeps an index of the folder (what each file's EXIF said), so that a scan only reads what changed.
- **Immich's address and key**, as the source's last read had them, also in its data folder (`immich/<id>.json`, readable by your user only, as Kiosko's own config is): a process that has just started (the plugin's own, after a restart, or a screen's thread) rebuilds its connection from them as soon as it needs a picture, instead of waiting for the next read. Those no read has used for 30 days are deleted.

## Widgets

### Photo frame — `photos/frame`

Your photos, a new one every minute (or as often as you like), the same on every screen at the same time, fitted to the tile's shape: several side by side on a long panel. With when and where each was taken, and photos from this day in other years now and then.

![Photo frame](docs/frame.png)

Uses: `photos/library`.

| Option | Type | Default | |
|---|---|---|---|
| `everyMs` | duration (ms) | `60000` | A new photo every. Against the clock: every minute changes at the start of each minute, on every screen at once. |
| `fit` | `auto` \| `whole` \| `fill` | `"auto"` | Fit. By the shape: filling the tile when little is cut or the photo has its shape (on a long panel, its most interesting band); whole, over a blurred copy of itself, when the shapes don’t match (a portrait on a TV). |
| `layout` | `auto` \| `one` | `"auto"` | Photos at once. A long panel shows two to four photos of the same shape side by side; a tall screen, one above the other. |
| `onThisDay` | `mix` \| `only` \| `off` | `"mix"` | On this day |
| `showDate` | boolean | `true` | Show when it was taken |
| `showPlace` | boolean | `true` | Show where. The place Immich knows, or the folder it is in. |
| `transition` | `fade` \| `cut` | `"fade"` | Change |

`onThisDay`: `mix` gives every other photo to those taken on today's date in other years, on the days there are some; `only` shows nothing else (and nothing at all on the other days); `off`, all of them alike.

### On this day — `photos/memories`

Photos taken on this day in other years, with how long ago in big letters. On days without any it has nothing to show, and in a tile with other widgets it passes its turn to them: put it in a stack and it shows up only on the days it has something.

![On this day](docs/memories.png)

Uses: `photos/library`.

| Option | Type | Default | |
|---|---|---|---|
| `everyMs` | duration (ms) | `60000` | A new photo every. Against the clock: every minute changes at the start of each minute, on every screen at once. |
| `fit` | `auto` \| `whole` \| `fill` | `"auto"` | Fit. By the shape: filling the tile when little is cut or the photo has its shape (on a long panel, its most interesting band); whole, over a blurred copy of itself, when the shapes don’t match (a portrait on a TV). |
| `layout` | `auto` \| `one` | `"auto"` | Photos at once. A long panel shows two to four photos of the same shape side by side; a tall screen, one above the other. |
| `showDate` | boolean | `true` | Show when it was taken |
| `showPlace` | boolean | `true` | Show where. The place Immich knows, or the folder it is in. |
| `transition` | `fade` \| `cut` | `"fade"` | Change |

## Data sources

### Photo library — `photos/library`

The photos of a folder of this computer, or of your Immich (albums, favourites or all of them), as a list: where each is, its shape, the day it was taken and where. Read every 10 min while a widget uses it; a folder is read only for what changed. It has **profiles**: one per folder, album or person (the family's, yours, the holidays), each widget picking one. Options are set once in Kiosko → Settings → Data sources.

| Option | Type | Default | |
|---|---|---|---|
| `provider` | `folder` \| `immich` | `"folder"` | Photos from |
| `folder` | string | `""` | Folder. JPEG, PNG and WebP, in its subfolders too. Nothing is changed or uploaded; the first time, a big folder is read a little at a time. |
| `includeSubfolders` | boolean | `true` | Include subfolders |
| `immichUrl` | string | `""` | Immich address |
| `immichKey` | string | `""` | API key. In Immich: your account → Account settings → API keys → New API key, with asset.read, asset.view, album.read and memory.read. Secret. |
| `immichPhotos` | `albums` \| `favourites` \| `random` | `"albums"` | Which photos |
| `albums` | patterns | `[]` | Albums. Their names; empty: every album. |

## Interludes

### Slideshow — `photos/show`

Your photos over the whole screen, one after another, with a slow zoom (in, then out) towards each one's most interesting part, a crossfade from one to the next, and when and where each was taken. A photo whose shape doesn't suit the screen (a portrait on a TV) is shown whole over a blurred copy of itself. Made for a TV or a tablet; on a USB panel, a short one now and then. Add it in Kiosko → Screens → Interludes; the screen's *Most seconds* says how long it lasts.

![Slideshow](docs/show.jpg)

| Option | Type | Default | |
|---|---|---|---|
| `eachMs` | duration (ms) | `7000` | Each photo |
| `motion` | boolean | `true` | Slow zoom. Off: each photo stands still. |
| `onThisDay` | `mix` \| `only` \| `off` | `"mix"` | On this day |
| `showDate` | boolean | `true` | Show when it was taken |
| `showPlace` | boolean | `true` | Show where |

## Which photo, when

Time is cut into slots of *A new photo every* against the wall clock (every minute: at the start of each minute), and each slot's photo is worked out from the library and the slot alone: every screen showing the same library with the same options shows the same photo at the same time, on this machine or on another with its clock right. The library is dealt like a shuffled deck: every photo once before any comes back, in a new order each time round, and none of the last few of a round among the first few of the next.

The photo changes with the data, right after each slot begins, and the next slot's photo is decoded in the meantime, so the change is on time; with *Change: Crossfade* it fades in for under a second (9 frames at 12 fps: USB panels pay for every frame), at the same moment on every screen.

On a touch screen (a tablet or a phone as a browser screen, Kiosko 0.2.24 and later), **a tap brings the next photo**: the one that would come after what it showed, from the same deck, one more with each tap. It is that screen's alone (the other screens keep the photo of the hour), decoded before it is painted where it can be, and a minute after the last tap the screen goes back to the photo of the hour. With nothing to show (no folder chosen yet), the tap goes to the tile: the next widget of its stack, or the next page.

## Fitting photos to the tile

- **One photo** fills the tile when the crop loses little (a 3:2 or 4:3 photo on a TV) or when the photo has the tile's shape (a landscape on a long panel shows its most interesting band, found as kiosko-plugin-art does: where the detail is). When the shapes fight (a portrait on a TV, a square on a bar) it is shown whole, over a blurred, darkened copy of itself.
- **Several**: when one alone would cover little of the tile, the slot takes more photos of the same shape from a second deck and puts them side by side (three landscapes on a 1920×462 bar, two or three portraits on a TV) or one above the other (landscapes on a phone held upright). *Photos at once: Always one* turns that off.
- **The caption** is a line at the bottom over a soft shade: "3 years ago · 2 December 2023 · Cádiz, Spain", shorter when it doesn't fit, nothing on very small tiles. The place is Immich's (from the photo's GPS); for a folder, the folder the photo is in.

## Dates, orientation and EXIF

The plugin reads each photo's EXIF itself (a few hundred lines, `src/exif.ts`, no dependency): the orientation, the date taken and its offset, GPS, from JPEG (APP1), PNG (`eXIf`) and WebP (`EXIF`). Without EXIF, a date in the file's name counts (`IMG_20190812_180307`, `PXL_20230101_101500123`, `IMG-20210704-WA0003`, `2019-08-12 18.03.07`). "On this day" compares the day as the camera's clock wrote it.

Kiosko's canvas turns JPEGs the right way up by their EXIF orientation, but not PNGs and WebPs: those are turned here (`src/orient.ts`). The tests check all eight orientations, in both byte orders, decoded.

## What travels, and what doesn't

The widget's data names each photo with the key of its picture (the photo, the server, the size), and carries no pixels: whoever paints finds the picture by that key in its own process, or decodes it from the cache and paints again half a second later (its caption is there from the first paint). Pictures inside data are matched up again in another process by a number of their own, which a process that has just started doesn't share: before this, after the plugin's process was started again a photo could be painted with another one's picture, or none.

## Memory

A 12-megapixel photo is 48 MB once decoded. So an original is decoded once, one at a time, into a copy of at most 2048 px in the cache, and every size a tile needs is made from that copy. In memory, the last 8 pictures. In Kiosko's own process (as an official plugin, where Kiosko 0.2.6 and later decode in a thread of their own) it worked with 3000×2000 photos on four screens; bigger ones were not tried.

**Run isolated it doesn't fit.** Kiosko runs plugins that are not official in a process of their own, capped at 256 MB, and that process starts at about 180 MB (Node, the canvas, the fonts). There, without Kiosko's decoding thread, decoding photos went over the cap in our tests, even Immich's 1440 px previews with four screens. Until that changes, run it in Kiosko's process: **Plugins**, its card, *Run isolated* off (`plugins.isolate.photos: false` in the config).

## What was tried for real, and what wasn't

- **A folder**: in a Kiosko 0.2.23 sandbox with four screens (a 1920×462 bar, a 1280×720 TV, a 480×480 square and a 450×900 phone), with photos of 3000×2000 px in JPEG and PNG, two of them stored sideways (EXIF orientations 6 and 8). Their pictures came out the right way up, the same photo at once on every screen, several side by side on the bar and one above the other on the phone. In Kiosko's process; isolated, see *Memory*.
- **A restart**: isolated, with small photos (900 px, within its memory), its process killed: every frame afterwards showed each photo with its own caption (before the fix, the caption was right and the picture empty, or another photo's). `src/restart.test.ts` checks the same: the data through JSON, a process with no pictures and no Immich client.
- **Immich**: against a real Immich 3.4.2 in Docker (`scripts/immich.sh`), with photos uploaded with EXIF dates, GPS and one stored sideways; an album, favourites and an "on this day" memory. Its answers are recorded in `src/fixtures/immich` (by `scripts/capture-immich.ts`) and replayed by the tests; with `KIOSKO_IMMICH_URL` and `KIOSKO_IMMICH_KEY` set, the tests also ask that server. Immich 1.x and 2.x were **not** tried: the plain search fields they use were checked to still be answered by 3.4.2, and the code follows their documented API.
- **Not tried**: a big real library (thousands of photos; the folder index and the read in turns are tested with small ones), HEIC photos (not supported: Kiosko's canvas can't decode them), touch (a tap for the next photo needs widgets to receive taps, which Kiosko doesn't offer yet).

## Development

```sh
npm install
npm test          # node:test
npm run check     # TypeScript
npm run build     # dist/index.js, what Kiosko loads
node --conditions=source scripts/make-test-pictures.ts   # the test pictures (src/fixtures/folder)
node --conditions=source scripts/screenshots.ts          # docs/, from the demo
scripts/immich.sh up && node --conditions=source scripts/capture-immich.ts   # Immich's answers again
```

To try it in a running Kiosko without publishing: `kiosko plugins link .` and restart Kiosko.

Working on Kiosko and its plugins together: clone them side by side
(`kiosko/` and `kiosko-plugins/kiosko-plugin-photos/`) and run `npm install` in
`kiosko/`; its workspaces link every plugin found in `../kiosko-plugins`.

## License

MIT (see LICENSE). The demo's pictures and the test pictures are drawn by the plugin's own code; see NOTICE.
