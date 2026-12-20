'use strict';
/* Проверка ползунка длины теней.

   Запуск из корня установки игры:
       node vibemapper/tools/check_shadow.js [карта]

   Длина падающей тени пропорциональна 1/tg(высота солнца), поэтому у низкого
   солнца она уходит в бесконечность и рассвет с закатом затеняют всю карту.
   Ползунок укорачивает тень, поднимая солнце ТОЛЬКО для прохода теней:
   направление и боковая подсветка остаются от настоящего солнца.

   Скрипт печатает площадь полной тени по высоте солнца и по положению
   ползунка и проверяет два обязательных свойства:

     - 100% ничего не меняет по сравнению со старым поведением;
     - 0% полностью выключает падающие тени. */

const fs = require('fs');
const path = require('path');
const T = require('../static/texgen.js');

const mapName = process.argv[2] || 'r1m1';
const mapDir = path.join(process.cwd(), 'data', 'maps', mapName);
const b = fs.readFileSync(path.join(mapDir, 'displace.bin'));
const h = new Float32Array(b.buffer, b.byteOffset, b.length / 4);
const n = Math.round(Math.sqrt(h.length));

function shaded(sun, len) {
  const sh = T.buildShadow(h, n, sun, 2.5, len);
  let full = 0, sum = 0;
  for (let i = 0; i < sh.length; i++) { sum += sh[i]; if (sh[i] < 0.02) full++; }
  return { full: 100 * full / sh.length, lit: sum / sh.length };
}

console.log(`${mapName}: сетка ${n}\n`);
console.log('Площадь полной тени, % — по высоте солнца и по ползунку:\n');
const lens = [0, 0.25, 0.5, 1.0, 1.5, 2.0];
console.log('солнце'.padEnd(8) + lens.map(l => (l === 0 ? 'выкл' : l * 100 + '%').padStart(8)).join(''));
console.log('-'.repeat(8 + 8 * lens.length));
for (const alt of [45, 20, 10, 5, 3]) {
  const sun = T.sunDirection(45, alt);
  const row = lens.map(l => shaded(sun, l).full.toFixed(1).padStart(8)).join('');
  console.log((alt + '°').padEnd(8) + row);
}

let bad = 0;
const low = T.sunDirection(45, 7);

// 100% обязано совпадать с расчётом без параметра
const a = T.buildShadow(h, n, low, 2.5);
const c = T.buildShadow(h, n, low, 2.5, 1);
let same = a.length === c.length;
for (let i = 0; same && i < a.length; i++) if (a[i] !== c[i]) same = false;
console.log('\n' + (same ? 'OK  ' : 'СБОЙ') + '  100% совпадает с расчётом без ползунка');
if (!same) bad++;

// 0% обязано выключать тени полностью
const off = T.buildShadow(h, n, low, 2.5, 0);
let allLit = true;
for (let i = 0; i < off.length; i++) if (off[i] !== 1) { allLit = false; break; }
console.log((allLit ? 'OK  ' : 'СБОЙ') + '  0% выключает падающие тени полностью');
if (!allLit) bad++;

// укорачивание обязано монотонно уменьшать площадь тени
let prev = Infinity, mono = true;
for (const l of [2.0, 1.5, 1.0, 0.5, 0.25]) {
  const v = shaded(low, l).full;
  if (v > prev + 1e-9) mono = false;
  prev = v;
}
console.log((mono ? 'OK  ' : 'СБОЙ') + '  чем короче, тем меньше площадь тени');
if (!mono) bad++;

console.log(bad ? `\nпроблем: ${bad}` : '\nПолзунок длины теней работает как заявлено.');
process.exit(bad ? 1 : 0);
