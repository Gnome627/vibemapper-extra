'use strict';
/* Выгружает образцы генерации в displace.bin для замера в check_peaks.py.

   Запуск:  node vibemapper/tools/gen_sample.js <каталог>

   Пишет base.bin (только базовый рельеф) и rim.bin (плоскость + обод),
   чтобы толщину гребней можно было мерить отдельно по каждому источнику. */

const fs = require('fs');
const path = require('path');
const B = require('../static/brushes.js');

const outDir = process.argv[2];
if (!outDir) { console.error('нужен каталог вывода'); process.exit(2); }
fs.mkdirSync(outDir, { recursive: true });

const n = 512;

const base = new Float32Array(n * n);
B.generateBase(base, n, { seed: 20260825, base: 240, relief: 300 });
fs.writeFileSync(path.join(outDir, 'base.bin'), Buffer.from(base.buffer));

const rim = new Float32Array(n * n).fill(240);
B.applyRim(rim, n, { width: 400, height: 160, seed: 7 });
fs.writeFileSync(path.join(outDir, 'rim.bin'), Buffer.from(rim.buffer));

console.log('записаны base.bin, rim.bin в ' + outDir);
