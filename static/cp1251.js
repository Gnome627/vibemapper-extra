'use strict';
/* Кодировщик windows-1251 для браузера.

   Зачем свой. Все файлы игры под data/ объявлены windows-1251, а встроенный
   TextEncoder умеет ровно одну кодировку — UTF-8, и другой не будет: так
   написано в стандарте. Записать русский комментарий в triggers.xml через
   него нельзя — движок прочитает файл как cp1251 и покажет кракозябры, причём
   молча, без единой ошибки.

   Таблицу не набиваем руками — её неоткуда взять честнее, чем из самого
   браузера: TextDecoder('windows-1251') у него есть, декодируем им все 256
   байт по одному и разворачиваем отображение. Так таблица не может разойтись
   с той, по которой файлы читаются здесь же.

   Байт 0x98 в windows-1251 не определён, декодер отдаёт на него U+FFFD —
   такой байт в обратную таблицу не попадает, и записать его нельзя. Это
   правильно: символа для него нет.

   Всё, что в cp1251 не влезает (эмодзи, ударения, китайский), кодировщик не
   подменяет вопросиками, а бросает исключение с указанием символа. Тихая
   потеря буквы в файле, который потом читает движок, хуже отказа. */

const CP1251_LABEL = 'windows-1251';

/** Байт -> символ и обратно; строится один раз при первом обращении. */
let CP1251_TABLE = null;

function cp1251Table() {
  if (CP1251_TABLE) return CP1251_TABLE;
  const dec = new TextDecoder(CP1251_LABEL);
  const toChar = new Array(256);
  const toByte = new Map();
  const one = new Uint8Array(1);
  for (let b = 0; b < 256; b++) {
    one[0] = b;
    const ch = dec.decode(one);
    toChar[b] = ch;
    // U+FFFD означает «байту нет символа»; такой байт не отображаем обратно
    if (ch !== '�' && !toByte.has(ch)) toByte.set(ch, b);
  }
  CP1251_TABLE = { toChar, toByte };
  return CP1251_TABLE;
}

/** Текст -> Uint8Array в windows-1251. Бросает на непредставимом символе. */
function cp1251Encode(text) {
  const { toByte } = cp1251Table();
  const s = String(text);
  const out = new Uint8Array(s.length);
  let n = 0;
  for (const ch of s) {                     // по кодовым точкам, не по UTF-16
    const b = toByte.get(ch);
    if (b === undefined) {
      const code = ch.codePointAt(0).toString(16).toUpperCase();
      throw new Error(
        `символ «${ch}» (U+${code}) не существует в windows-1251 — ` +
        'файлы игры записываются только в ней');
    }
    out[n++] = b;
  }
  return out.subarray(0, n);
}

/** Uint8Array/ArrayBuffer в windows-1251 -> текст. */
function cp1251Decode(buf) {
  return new TextDecoder(CP1251_LABEL).decode(
    buf instanceof ArrayBuffer ? new Uint8Array(buf) : buf);
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { cp1251Encode, cp1251Decode };
}
