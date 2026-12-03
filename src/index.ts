/**
 * Your photos on the panel, the tablet or the TV: a folder of this computer
 * or your Immich, one photo at a time (or several side by side on a long
 * panel), fitted to the tile's shape, with when and where it was taken;
 * photos from this day in other years; and a slideshow over the whole
 * screen, as an interlude. Nothing is uploaded anywhere.
 */
import { definePlugin } from '@kiosko/sdk';
import { L, LANGUAGES } from './i18n.ts';
import { VERSION } from './immich.ts';
import { show } from './interlude.ts';
import { library } from './source.ts';
import { frame, memories } from './widget.ts';

export { library } from './source.ts';
export { frame, memories } from './widget.ts';
export { show } from './interlude.ts';

export default definePlugin({
  id: 'photos',
  name: L('Photo frame', 'Marco de fotos', 'Bilderrahmen', '相框', '相框'),
  version: VERSION,
  description: L(
    "Your photos on the panel, the tablet or the TV: a folder of this computer or your Immich (albums, favourites or all of them), one at a time or several side by side on long panels, fitted to the tile's shape, with when and where each was taken. Photos from this day in other years, now and then or on their own. And a slideshow with a slow zoom over the whole screen, as an interlude. Nothing is uploaded anywhere.",
    'Tus fotos en el panel, la tableta o la tele: una carpeta de este ordenador o tu Immich (álbumes, favoritas o todas), de una en una o varias lado a lado en los paneles alargados, encajadas a la forma del hueco, con cuándo y dónde se hizo cada una. Fotos de este día en otros años, de vez en cuando o solas. Y un pase de fotos con zoom lento a pantalla completa, como interludio. No se sube nada a ningún sitio.',
    'Deine Fotos auf dem Panel, dem Tablet oder dem Fernseher: ein Ordner dieses Computers oder dein Immich (Alben, Favoriten oder alle), einzeln oder auf langen Panels mehrere nebeneinander, passend zur Form der Kachel, mit Datum und Ort jeder Aufnahme. Fotos von diesem Tag aus anderen Jahren, ab und zu oder für sich. Und eine Diashow mit langsamem Zoom im Vollbild, als Zwischenspiel. Nichts wird irgendwohin hochgeladen.',
    '在面板、平板或电视上展示你的照片：来自这台电脑上的文件夹或你的 Immich（相册、收藏或全部），逐张显示，或在长条面板上并排显示多张，按方块形状呈现，并附上拍摄时间和地点。穿插或单独显示往年今日的照片。还可作为过场动画全屏播放带缓慢缩放的幻灯片。不会上传任何内容。',
    '在面板、平板或電視上展示你的相片：來自這台電腦上的資料夾或你的 Immich（相簿、收藏或全部），逐張顯示，或在長條面板上並排顯示多張，依方塊形狀呈現，並附上拍攝時間和地點。穿插或單獨顯示往年今日的相片。還可作為過場動畫全螢幕播放帶緩慢縮放的幻燈片。不會上傳任何內容。',
  ),
  author: 'Loksly',
  license: 'MIT',
  homepage: 'https://github.com/kiosko-lcd/kiosko-plugin-photos#readme',
  repository: 'https://github.com/kiosko-lcd/kiosko-plugin-photos',
  icon: 'image',
  sdk: '^0.2.0',
  platforms: ['linux', 'darwin', 'win32'],
  languages: LANGUAGES,
  // The folder the user chooses, and the Immich they point it at (usually on their own network).
  permissions: { files: ['user'], network: ['user'] },
  resources: { memoryMb: 100, cpu: 'low' },
  widgets: [frame, memories],
  sources: [library],
  interludes: [show],
  templates: [
    {
      id: 'frame',
      name: L('Photo frame', 'Marco de fotos', 'Bilderrahmen', '相框', '相框'),
      icon: 'image',
      wide: [{ x: 0, y: 0, w: 1, h: 1, widgets: ['frame'], chrome: 'bare' }],
    },
  ],
});
