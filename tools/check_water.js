'use strict';
/* Сверка JS-реализации генерации воды с эталоном на Python.

   Запуск из корня установки игры:
       node vibemapper/tools/check_water.js <каталог_вывода>

   Скрипт прогоняет static/water.js по каждой игровой карте на её WATERLEVEL
   и складывает результат в .bin. Дальше vibemapper/tools/check_water.py
   делает то же самое через format.generate_water и сверяет байты.
   Расхождение означает, что браузер и сервер разошлись в правиле. */

const fs = require('fs');
const path = require('path');
const { generateWater } = require('../static/water.js');

const root = process.cwd();
const outDir = process.argv[2];
if (!outDir) { console.error('нужен каталог вывода'); process.exit(2); }
fs.mkdirSync(outDir, { recursive: true });

const GAME_MAP = /^r\d+m\d+$/;

function sslWaterLevel(name) {
  const p = path.join(root, 'data', 'maps', name + '.ssl');
  // .ssl в cp1251, но нужные нам ключи и значения — чистый ASCII
  const raw = fs.readFileSync(p, 'latin1');
  const m = raw.match(/<Key\s+name="WATERLEVEL"\s*>([^<]*)<\/Key>/);
  return m ? parseFloat(m[1]) : 0;
}

const maps = fs.readdirSync(path.join(root, 'data', 'maps'))
  .filter(f => f.endsWith('.ssl'))
  .map(f => f.slice(0, -4))
  .filter(n => GAME_MAP.test(n))
  .filter(n => fs.existsSync(path.join(root, 'data', 'maps', n, 'displace.bin')));

for (const name of maps) {
  const buf = fs.readFileSync(path.join(root, 'data', 'maps', name, 'displace.bin'));
  const h = new Float32Array(buf.buffer, buf.byteOffset, buf.length / 4);
  const n = Math.round(Math.sqrt(h.length));
  const level = sslWaterLevel(name);
  const w = generateWater(h, n, level, 4);
  let tiles = 0;
  for (let i = 0; i < w.length; i++) if (w[i]) tiles++;
  fs.writeFileSync(path.join(outDir, name + '.bin'), Buffer.from(w.buffer));
  console.log(`${name.padEnd(6)} n=${String(n).padStart(4)} level=${level.toFixed(2).padStart(7)} тайлов=${String(tiles).padStart(6)}`);
}
console.log(`\nЗаписано карт: ${maps.length} в ${outDir}`);
