'use strict';
/* Собирает демонстрационную карту одними только кистями vibemapper.

   Запуск:  node vibemapper/tools/demo_map.js <каталог_вывода>

   Пишет displace.bin и water.raw в игровом формате плюс печатает
   распределение уклонов, чтобы сравнить с оригиналом. */

const fs = require('fs');
const path = require('path');
const B = require('../static/brushes.js');
const W = require('../static/water.js');

const outDir = process.argv[2];
if (!outDir) { console.error('нужен каталог вывода'); process.exit(2); }
fs.mkdirSync(outDir, { recursive: true });

const n = 512, CELL = 8, DEG = 180 / Math.PI;
const h = new Float32Array(n * n);

// 1. базовый рельеф на всю карту
B.generateBase(h, n, { seed: 20260825, base: 240, relief: 260 });

// 2. горный обод по периметру
B.applyRim(h, n, { width: 420, height: 110, seed: 7 });

// 3. пара возвышенностей
B.brushHill(h, n, 150, 140, { radius: 300, strength: 60, hardness: 55, detail: 70, seed: 11, invert: false });
B.brushHill(h, n, 205, 215, { radius: 220, strength: 45, hardness: 55, detail: 70, seed: 12, invert: false });

// 4. котловина под озеро и уровень воды по ней
const lake = { r: 180, c: 360 };
const level = h[lake.r * n + lake.c] - 4;
B.brushBasin(h, n, lake.r, lake.c, { radius: 520, strength: 75, level, seed: 31 });

// 5. площадки под поселения
const pads = [{ r: 330, c: 180 }, { r: 120, c: 300 }, { r: 390, c: 330 }];
for (const p of pads)
  B.brushPad(h, n, p.r, p.c, { radius: 130, strength: 100, hardness: 60, target: h[p.r * n + p.c] });

// 6. дороги между площадками
B.roadApply(h, n, [{ r: 120, c: 300 }, { r: 200, c: 285 }, { r: 270, c: 300 }, { r: 330, c: 250 }, { r: 330, c: 180 }],
  { roadWidth: 16, maxGrade: 7, strength: 100 });
B.roadApply(h, n, [{ r: 330, c: 180 }, { r: 370, c: 240 }, { r: 390, c: 330 }],
  { roadWidth: 12, maxGrade: 6, strength: 100 });

// 7. вода по рельефу
const w = W.generateWater(h, n, level, 4);

fs.writeFileSync(path.join(outDir, 'displace.bin'), Buffer.from(h.buffer));
fs.writeFileSync(path.join(outDir, 'water.raw'), Buffer.from(w.buffer));

// отчёт
let lo = Infinity, hi = -Infinity;
for (const v of h) { if (v < lo) lo = v; if (v > hi) hi = v; }
const s = [];
for (let r = 1; r < n - 1; r++) for (let c = 1; c < n - 1; c++) {
  const gx = (h[r * n + c + 1] - h[r * n + c - 1]) / (2 * CELL);
  const gy = (h[(r + 1) * n + c] - h[(r - 1) * n + c]) / (2 * CELL);
  s.push(Math.atan(Math.hypot(gx, gy)) * DEG);
}
s.sort((a, b) => a - b);
const frac = t => s.filter(v => v < t).length / s.length * 100;
let tiles = 0; for (let i = 0; i < w.length; i++) if (w[i]) tiles++;

console.log('высоты ' + lo.toFixed(0) + '..' + hi.toFixed(0) + ', уровень воды ' + level.toFixed(2) +
  ', тайлов воды ' + tiles);
console.log('уклоны:  <3° ' + frac(3).toFixed(1) + '%   <7° ' + frac(7).toFixed(1) +
  '%   <15° ' + frac(15).toFixed(1) + '%   медиана ' + s[s.length >> 1].toFixed(1) + '°');
console.log('оригинал: <3° 21.3%   <7° 34.2%   <15° 54.2%   медиана 13.0°');
