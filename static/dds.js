'use strict';
/* Запись DDS/DXT1 с мип-цепочкой — формат лайтмапов HTA.

   Все оригинальные лайтмапы игры устроены одинаково, независимо от размера
   карты: 1024x1024, DXT1, 11 мип-уровней, 699192 байта. Заголовок здесь
   повторяет оригинальный байт в байт (см. значения в комментариях).

   DXT1 без альфы: блок 4x4 пикселя кодируется восемью байтами — два опорных
   цвета RGB565 и по два бита на пиксель. */

const DDS_HEADER_SIZE = 128;

/** Размер сжатых данных одного уровня. */
function levelSize(w, h) {
  return Math.max(1, (w + 3) >> 2) * Math.max(1, (h + 3) >> 2) * 8;
}

/** Полный размер файла для квадратной текстуры со всеми мипами. */
function ddsSize(size, mips) {
  let total = DDS_HEADER_SIZE, w = size, h = size;
  for (let i = 0; i < mips; i++) { total += levelSize(w, h); w >>= 1; h >>= 1; }
  return total;
}

function writeHeader(view, size, mips) {
  const u32 = (off, v) => view.setUint32(off, v, true);
  view.setUint8(0, 0x44); view.setUint8(1, 0x44);      // 'DDS '
  view.setUint8(2, 0x53); view.setUint8(3, 0x20);
  u32(4, 124);                 // dwSize
  u32(8, 0x000A1007);          // CAPS|HEIGHT|WIDTH|PIXELFORMAT|MIPMAPCOUNT|LINEARSIZE
  u32(12, size);               // height
  u32(16, size);               // width
  u32(20, size * size / 2);    // linear size верхнего уровня: DXT1 = 0.5 байта/пиксель
  u32(24, 0);                  // depth
  u32(28, mips);
  for (let i = 0; i < 11; i++) u32(32 + i * 4, 0);     // reserved1
  u32(76, 32);                 // pixel format size
  u32(80, 0x4);                // DDPF_FOURCC
  u32(84, 0x31545844);         // 'DXT1'
  for (let i = 0; i < 5; i++) u32(88 + i * 4, 0);      // биты и маски не нужны
  u32(108, 0x00401008);        // TEXTURE|MIPMAP|COMPLEX
  for (let i = 0; i < 4; i++) u32(112 + i * 4, 0);
}

const to565 = (r, g, b) =>
  ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3);

function from565(c) {
  const r = (c >> 11) & 31, g = (c >> 5) & 63, b = c & 31;
  return [(r << 3) | (r >> 2), (g << 2) | (g >> 4), (b << 3) | (b >> 2)];
}

/* Кодирование блока 4x4.

   Опорные цвета ищем по главной оси разброса, а не по габаритному
   параллелепипеду: на плавных градиентах рельефа бокс даёт заметные полосы,
   потому что его углы лежат вне облака цветов. Проекция на главную ось
   попадает в само облако и держит края блоков ровными. */
function encodeBlock(px, out, off) {
  let mr = 0, mg = 0, mb = 0;
  for (let i = 0; i < 16; i++) { mr += px[i * 3]; mg += px[i * 3 + 1]; mb += px[i * 3 + 2]; }
  mr /= 16; mg /= 16; mb /= 16;

  // ковариация -> главная ось (несколько итераций степенного метода)
  let axr = 1, axg = 1, axb = 1;
  for (let iter = 0; iter < 4; iter++) {
    let nr = 0, ng = 0, nb = 0;
    for (let i = 0; i < 16; i++) {
      const dr = px[i * 3] - mr, dg = px[i * 3 + 1] - mg, db = px[i * 3 + 2] - mb;
      const d = dr * axr + dg * axg + db * axb;
      nr += d * dr; ng += d * dg; nb += d * db;
    }
    const len = Math.hypot(nr, ng, nb);
    if (len < 1e-6) break;
    axr = nr / len; axg = ng / len; axb = nb / len;
  }

  let lo = Infinity, hi = -Infinity, loI = 0, hiI = 0;
  for (let i = 0; i < 16; i++) {
    const d = (px[i * 3] - mr) * axr + (px[i * 3 + 1] - mg) * axg + (px[i * 3 + 2] - mb) * axb;
    if (d < lo) { lo = d; loI = i; }
    if (d > hi) { hi = d; hiI = i; }
  }

  let c0 = to565(px[hiI * 3], px[hiI * 3 + 1], px[hiI * 3 + 2]);
  let c1 = to565(px[loI * 3], px[loI * 3 + 1], px[loI * 3 + 2]);

  /* c0 обязан быть строго больше c1: иначе DXT1 переключается в режим
     с прозрачностью, и блок теряет один опорный цвет. */
  let swapped = false;
  if (c0 < c1) { const t = c0; c0 = c1; c1 = t; swapped = true; }
  if (c0 === c1) {
    // одноцветный блок: индексы нулевые, второй цвет не важен
    out[off] = c0 & 255; out[off + 1] = c0 >> 8;
    out[off + 2] = c1 & 255; out[off + 3] = c1 >> 8;
    out[off + 4] = out[off + 5] = out[off + 6] = out[off + 7] = 0;
    return;
  }
  void swapped;

  const a = from565(c0), b = from565(c1);
  // палитра: c0, c1, 2/3 c0 + 1/3 c1, 1/3 c0 + 2/3 c1
  const pal = [
    a, b,
    [(2 * a[0] + b[0]) / 3, (2 * a[1] + b[1]) / 3, (2 * a[2] + b[2]) / 3],
    [(a[0] + 2 * b[0]) / 3, (a[1] + 2 * b[1]) / 3, (a[2] + 2 * b[2]) / 3],
  ];

  let bits = 0;
  for (let i = 0; i < 16; i++) {
    const r = px[i * 3], g = px[i * 3 + 1], bl = px[i * 3 + 2];
    let best = 0, bd = Infinity;
    for (let k = 0; k < 4; k++) {
      const dr = r - pal[k][0], dg = g - pal[k][1], db = bl - pal[k][2];
      // веса как у восприятия яркости: ошибка в зелёном заметнее
      const d = dr * dr * 0.299 + dg * dg * 0.587 + db * db * 0.114;
      if (d < bd) { bd = d; best = k; }
    }
    bits |= best << (i * 2);
  }

  out[off] = c0 & 255; out[off + 1] = c0 >> 8;
  out[off + 2] = c1 & 255; out[off + 3] = c1 >> 8;
  out[off + 4] = bits & 255;
  out[off + 5] = (bits >> 8) & 255;
  out[off + 6] = (bits >> 16) & 255;
  out[off + 7] = (bits >>> 24) & 255;
}

/** Сжимает один уровень (RGB, 3 байта на пиксель) в DXT1. */
function compressLevel(rgb, w, h, out, outOff) {
  const px = new Float32Array(48);
  let off = outOff;
  for (let by = 0; by < h; by += 4) {
    for (let bx = 0; bx < w; bx += 4) {
      for (let y = 0; y < 4; y++) {
        const sy = Math.min(by + y, h - 1);
        for (let x = 0; x < 4; x++) {
          const sx = Math.min(bx + x, w - 1);
          const s = (sy * w + sx) * 3, d = (y * 4 + x) * 3;
          px[d] = rgb[s]; px[d + 1] = rgb[s + 1]; px[d + 2] = rgb[s + 2];
        }
      }
      encodeBlock(px, out, off);
      off += 8;
    }
  }
  return off;
}

/** Уменьшение вдвое усреднением 2x2. */
function downsample(rgb, w, h) {
  const nw = w >> 1, nh = h >> 1;
  const out = new Uint8Array(nw * nh * 3);
  for (let y = 0; y < nh; y++) {
    for (let x = 0; x < nw; x++) {
      const s0 = ((y * 2) * w + x * 2) * 3, s1 = s0 + 3;
      const s2 = ((y * 2 + 1) * w + x * 2) * 3, s3 = s2 + 3;
      const d = (y * nw + x) * 3;
      for (let c = 0; c < 3; c++)
        out[d + c] = (rgb[s0 + c] + rgb[s1 + c] + rgb[s2 + c] + rgb[s3 + c] + 2) >> 2;
    }
  }
  return out;
}

/* Собирает готовый .dds из картинки RGB (Uint8Array, 3 байта на пиксель).
   size должен быть степенью двойки. */
function encodeDDS(rgb, size) {
  let mips = 1, s = size;
  while (s > 1) { s >>= 1; mips++; }

  const buf = new ArrayBuffer(ddsSize(size, mips));
  const view = new DataView(buf);
  writeHeader(view, size, mips);

  const out = new Uint8Array(buf);
  let off = DDS_HEADER_SIZE;
  let level = rgb, w = size, h = size;
  for (let i = 0; i < mips; i++) {
    off = compressLevel(level, w, h, out, off);
    if (i < mips - 1) {
      level = downsample(level, w, h);
      w >>= 1; h >>= 1;
    }
  }
  return buf;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { encodeDDS, ddsSize, levelSize, to565, from565 };
}
