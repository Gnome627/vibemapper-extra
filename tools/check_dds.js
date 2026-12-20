'use strict';
/* Проверка кодировщика DDS/DXT1.

   Запуск:  node vibemapper/tools/check_dds.js <каталог>

   Пишет несколько тестовых текстур, чтобы check_dds.py прочитал их сторонним
   декодером (PIL) и сравнил с исходником. Заодно сверяет заголовок и размер
   с настоящим лайтмапом игры. */

const fs = require('fs');
const path = require('path');
const D = require('../static/dds.js');

const outDir = process.argv[2];
if (!outDir) { console.error('нужен каталог вывода'); process.exit(2); }
fs.mkdirSync(outDir, { recursive: true });

const SIZE = 256;

function makeImage(kind) {
  const rgb = new Uint8Array(SIZE * SIZE * 3);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const i = (y * SIZE + x) * 3;
      let r, g, b;
      if (kind === 'gradient') {
        r = x; g = y; b = 128;
      } else if (kind === 'terrain') {
        // плавные пятна, похожие на настоящую текстуру ландшафта
        const n = Math.sin(x * 0.05) * Math.cos(y * 0.037) * 0.5 + 0.5;
        const m = Math.sin((x + y) * 0.02) * 0.5 + 0.5;
        r = 90 + n * 120; g = 80 + m * 110; b = 50 + n * m * 70;
      } else {
        r = ((x >> 4) & 1) ? 220 : 30;
        g = ((y >> 4) & 1) ? 200 : 40;
        b = 128;
      }
      rgb[i] = r; rgb[i + 1] = g; rgb[i + 2] = b;
    }
  }
  return rgb;
}

for (const kind of ['gradient', 'terrain', 'checker']) {
  const rgb = makeImage(kind);
  fs.writeFileSync(path.join(outDir, kind + '.raw'), Buffer.from(rgb));
  const dds = D.encodeDDS(rgb, SIZE);
  fs.writeFileSync(path.join(outDir, kind + '.dds'), Buffer.from(dds));
  console.log(`${kind}: ${dds.byteLength} байт`);
}

// размер для боевого случая обязан совпасть с оригиналом игры
const full = D.ddsSize(1024, 11);
console.log(`\n1024x1024, 11 мипов: ${full} байт` +
  (full === 699192 ? '  СОВПАДАЕТ с лайтмапами игры' : '  РАСХОЖДЕНИЕ, у игры 699192'));
if (full !== 699192) process.exit(1);
