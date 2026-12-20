'use strict';
/* Карта тайлов level.tile — чтение и запись в браузере.

   Формат разобран с нуля, подробный разбор и обоснование в
   vibemapper/tilemap.py и FORMAT.md. Коротко:

     контейнер ecbnt: сигнатура, число чанков, каталог из 16-байтных записей;
     чанк 0x0badf00d: сторона сетки, базовый каталог, палитра, сетка uint32;
     младший байт ячейки — индекс в палитре карты, старшие три нулевые.

   Ячейка тайла — 32 юнита мира, то есть 4 ячейки рельефа, и сторона сетки
   тайлов равна N/4. Порядок тот же, что у рельефа: cells[row * side + col].

   Записываем побайтово так же, как читаем: round-trip проверен на всех
   восемнадцати картах установки (tools/check_tiles.js). */

const TILE_SIGNATURE = [0x65, 0x63, 0x62, 0x6e, 0x74, 0x2c, 0x74, 0x0b];  // "ecbnt,t\x0b"
const TILE_CHUNK_DATA = 0x0badf00d;
const TILE_CHUNK_NAME = 0xf001;
const TILE_CHUNK_VERSION = 0xf002;
const TILE_BASE = 'data\\tiles';
const TILE_CELL = 32;          // юнитов мира на ячейку тайла
const TILE_PER_CELL = 4;       // ячеек рельефа на ячейку тайла

/* cp1251 нам тут не нужен: и пути тайлов, и базовый каталог — чистый ASCII
   во всех 102 типах. Кириллицы в этих строках не бывает по устройству игры. */
function tileStrRead(dv, u8, off) {
  const n = dv.getUint32(off, true);
  off += 4;
  let s = '';
  for (let i = 0; i < n; i++) s += String.fromCharCode(u8[off + i]);
  off += n;
  if (u8[off] !== 0) throw new Error('строка в level.tile не закрыта нулём');
  return [s, off + 1];
}

function tileStrBytes(s) {
  const out = [];
  out.push(s.length & 255, (s.length >> 8) & 255, (s.length >> 16) & 255, (s.length >> 24) & 255);
  for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i) & 255);
  out.push(0);
  return out;
}

/** Разбирает level.tile. Возвращает { side, base, palette, cells }. */
function parseTilemap(buffer) {
  const u8 = new Uint8Array(buffer);
  if (u8.length >= 10 && String.fromCharCode(...u8.slice(0, 10)) === 'data\\tiles') {
    throw new Error('level.tile в старом текстовом виде — так сделаны только ' +
      'отладочные карты, игровые используют контейнер ecbnt');
  }
  for (let i = 0; i < 8; i++) {
    if (u8[i] !== TILE_SIGNATURE[i]) throw new Error('level.tile: не контейнер ecbnt');
  }
  const dv = new DataView(buffer);
  const count = dv.getUint32(8, true);
  let blobPos = -1, blobLen = 0;
  for (let i = 0; i < count; i++) {
    const o = 12 + 16 * i;
    if (dv.getUint32(o, true) === TILE_CHUNK_DATA) {
      blobLen = dv.getUint32(o + 4, true);
      blobPos = dv.getUint32(o + 8, true);
    }
  }
  if (blobPos < 0) throw new Error('level.tile: нет чанка с данными тайлов');

  let off = blobPos;
  const side = dv.getUint32(off, true); off += 4;
  let base, ntex;
  [base, off] = tileStrRead(dv, u8, off);
  ntex = dv.getUint32(off, true); off += 4;
  const palette = [];
  for (let i = 0; i < ntex; i++) {
    let s;
    [s, off] = tileStrRead(dv, u8, off);
    palette.push(s);
  }
  const need = side * side * 4;
  const rest = blobPos + blobLen - off;
  if (rest !== need) {
    throw new Error(`level.tile: после палитры ${rest} байт, а сетка ${side}x${side} требует ${need}`);
  }
  const cells = new Uint32Array(side * side);
  for (let i = 0; i < cells.length; i++) cells[i] = dv.getUint32(off + i * 4, true);
  return { side, base, palette, cells };
}

/** Собирает level.tile обратно. */
function serializeTilemap(tm) {
  const blob = [];
  const push32 = v => blob.push(v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255);
  push32(tm.side);
  blob.push(...tileStrBytes(tm.base || TILE_BASE));
  push32(tm.palette.length);
  for (const s of tm.palette) blob.push(...tileStrBytes(s));
  const head = blob.length;
  const total = head + tm.cells.length * 4;

  const nameField = new Uint8Array(30);
  'TILEMAP'.split('').forEach((c, i) => { nameField[i] = c.charCodeAt(0); });
  const version = new Uint8Array([1, 0, 0, 0]);

  const parts = [[TILE_CHUNK_DATA, total], [TILE_CHUNK_NAME, 30], [TILE_CHUNK_VERSION, 4]];
  const headerLen = 12 + 16 * parts.length;
  const out = new Uint8Array(headerLen + total + 34);
  const dv = new DataView(out.buffer);
  TILE_SIGNATURE.forEach((b, i) => { out[i] = b; });
  dv.setUint32(8, parts.length, true);
  let pos = headerLen;
  parts.forEach(([id, size], i) => {
    const o = 12 + 16 * i;
    dv.setUint32(o, id, true);
    dv.setUint32(o + 4, size, true);
    dv.setUint32(o + 8, pos, true);
    dv.setUint32(o + 12, 0, true);
    pos += size;
  });
  out.set(blob, headerLen);
  for (let i = 0; i < tm.cells.length; i++) {
    dv.setUint32(headerLen + head + i * 4, tm.cells[i], true);
  }
  out.set(nameField, headerLen + total);
  out.set(version, headerLen + total + 30);
  return out;
}

/* Пересобирает палитру: выбрасывает неиспользуемое и сортирует.

   Сортировка не прихоть — во всех одиннадцати игровых картах палитра
   отсортирована побайтово, значит так её пишет родной редактор. */
function compactTilemap(tm) {
  const used = new Set();
  for (let i = 0; i < tm.cells.length; i++) used.add(tm.cells[i] & 0xff);
  const names = [...used].map(i => tm.palette[i]).sort();
  const pos = new Map(names.map((n, i) => [n, i]));
  const remap = new Map();
  for (const i of used) remap.set(i, pos.get(tm.palette[i]));
  const cells = new Uint32Array(tm.cells.length);
  for (let i = 0; i < cells.length; i++) {
    const v = tm.cells[i];
    cells[i] = (v & ~0xff) | remap.get(v & 0xff);
  }
  return { side: tm.side, base: tm.base || TILE_BASE, palette: names, cells };
}

/* Добавляет текстуру в палитру, если её там нет, и возвращает индекс.

   Палитру при этом НЕ пересортировываем: индексы в сетке уже расставлены, и
   пересортировка сдвинула бы их все. Порядок наводится один раз перед
   записью, в compactTilemap. */
function tilemapEnsure(tm, texture) {
  const at = tm.palette.indexOf(texture);
  if (at >= 0) return at;
  if (tm.palette.length >= 256) {
    throw new Error('в палитре карты уже 256 текстур — больше индекс в байт не влезет');
  }
  tm.palette.push(texture);
  return tm.palette.length - 1;
}

/** Пустая карта тайлов под сетку рельефа n. */
function blankTilemap(n, texture) {
  const side = n / TILE_PER_CELL;
  return { side, base: TILE_BASE, palette: [texture], cells: new Uint32Array(side * side) };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    parseTilemap, serializeTilemap, compactTilemap, tilemapEnsure, blankTilemap,
    TILE_CELL, TILE_PER_CELL, TILE_BASE,
  };
}
