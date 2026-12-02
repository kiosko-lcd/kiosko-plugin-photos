/** Every word the plugin paints, in its five languages. Places and album names are never translated. */
import type { PluralForms } from '@kiosko/sdk';
import { L } from './i18n.ts';

export const WAITING = L('Looking for photos…', 'Buscando fotos…', 'Fotos werden gesucht…', '正在查找照片…', '正在尋找照片…');
export const LOADING = L('Opening the photo…', 'Abriendo la foto…', 'Foto wird geöffnet…', '正在打开照片…', '正在開啟照片…');
export const UNCONFIGURED = L('No photos chosen yet', 'Aún no hay fotos elegidas', 'Noch keine Fotos gewählt', '尚未选择照片', '尚未選擇相片');
export const UNCONFIGURED_HOW = L(
  'Choose a folder or your Immich in Settings → Data sources',
  'Elige una carpeta o tu Immich en Ajustes → Fuentes de datos',
  'Wähle einen Ordner oder dein Immich unter Einstellungen → Datenquellen',
  '请在“设置 → 数据源”中选择文件夹或 Immich',
  '請在「設定 → 資料來源」中選擇資料夾或 Immich',
);
export const NO_PHOTOS = L('No photos here', 'Aquí no hay fotos', 'Hier gibt es keine Fotos', '这里没有照片', '這裡沒有相片');
export const NO_MEMORIES = L('No photos from this day in other years', 'No hay fotos de este día en otros años', 'Keine Fotos von diesem Tag aus anderen Jahren', '往年的今天没有照片', '往年的今天沒有相片');
export const ON_THIS_DAY = L('On this day', 'Tal día como hoy', 'An diesem Tag', '往年今日', '往年今日');

/** "3 years ago", by the language's plural rules. */
export const YEARS_AGO: Record<string, PluralForms> = {
  en: { one: '{n} year ago', other: '{n} years ago' },
  es: { one: 'Hace {n} año', other: 'Hace {n} años' },
  de: { one: 'Vor {n} Jahr', other: 'Vor {n} Jahren' },
  'zh-Hans': { other: '{n} 年前' },
  'zh-Hant': { other: '{n} 年前' },
};
