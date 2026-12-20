'use strict';
/* Проверка пестроты: как часто у соседних ячеек одной группы разные текстуры.

   Запуск из корня установки игры:
       node vibemapper/tools/check_variety.js

   Зачем. Первая версия брала разновидность из одного крупного шума, и
   получались большие однородные заплаты — на это и пожаловались. Замер по
   оригинальным картам (tools/check_variety.py) даёт долю смен 0.09..0.25 в
   зависимости от группы, в среднем около 0.22 у травы и камня.

   Здесь проверяется, что ползунок «Пестрота» меряется в этих же единицах:
   ставим scatter = 0.22 — получаем 0.22 смен, а не «какое-то разнообразие».
   Формула в tileVariant выведена аналитически, тест ловит ошибку в ней. */

const fs = require('fs');
const path = require('path');

const root = process.cwd();
const V = f => require(path.join(root, 'vibemapper', 'static', f));
const { parseTileCatalogue, tileKey } = V('tilecat.js');
const { tileVariant, generateTiles } = V('tilegen.js');

const info = fs.readFileSync(path.join(root, 'data', 'tiles', 'tileinfo.xml'), 'latin1');
const props = fs.readFileSync(path.join(root, 'data', 'tiles', 'tilesprops.xml'), 'latin1');
const cat = parseTileCatalogue(info, props);

let bad = 0;
const check = (ok, what) => {
  console.log(`${ok ? 'OK  ' : 'СБОЙ'}  ${what}`);
  if (!ok) bad++;
};

/** Доля пар соседних ячеек с разной текстурой на сетке side x side. */
function changeRate(pick, side) {
  const g = new Array(side * side);
  for (let r = 0; r < side; r++)
    for (let c = 0; c < side; c++) g[r * side + c] = pick(r, c);
  let pairs = 0, diff = 0;
  for (let r = 0; r < side; r++) {
    for (let c = 0; c < side; c++) {
      const i = r * side + c;
      if (c + 1 < side) { pairs++; if (g[i] !== g[i + 1]) diff++; }
      if (r + 1 < side) { pairs++; if (g[i] !== g[i + side]) diff++; }
    }
  }
  return diff / pairs;
}

// --------------------------------------------- 1. ползунок в своих единицах

const side = 128;
const WANT = [0, 0.1, 0.22, 0.35, 0.5, 0.8];
console.log('Заказано против получившегося, сетка 128x128:\n');
console.log('  текстур ' + WANT.map(v => v.toFixed(2).padStart(7)).join(''));
let off = 0;
for (const N of [2, 3, 5, 8]) {
  const list = [];
  for (let i = 0; i < N; i++) list.push('t' + i);
  const rate = want => changeRate((r, c) => tileVariant(list, r, c, side, 7, want), side);
  /* Снизу упираемся в границы пятен, сверху — в 1-1/N: при двух текстурах
     чаще, чем через ячейку, меняться нечему. Заказ вне этих пределов и не
     должен исполняться буквально, поэтому цель зажимаем. */
  const floor = rate(0), cap = 1 - 1 / N;
  const row = [];
  for (const want of WANT) {
    const got = rate(want);
    row.push(got.toFixed(3).padStart(7));
    const target = Math.min(Math.max(want, floor), cap);
    if (Math.abs(got - target) > 0.02) off++;
  }
  console.log(`  N=${N}    ` + row.join('') +
    `    пятна дают ${floor.toFixed(3)}, потолок ${cap.toFixed(2)}`);
}
check(off === 0, 'доля смен совпадает с заказанной в пределах 0.02');

// ----------------------------------------------- 2. на настоящей генерации

const { parseTilemap } = V('tilemap.js');
const raw = fs.readFileSync(path.join(root, 'data', 'maps', 'r1m1', 'level.tile'));
const tm = parseTilemap(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
const n = tm.side * 4;
const hraw = fs.readFileSync(path.join(root, 'data', 'maps', 'r1m1', 'displace.bin'));
const h = new Float32Array(hraw.buffer.slice(hraw.byteOffset, hraw.byteOffset + hraw.length));

const pool = {};
for (const t of cat) {
  if (t.region !== 'region1') continue;
  (pool[t.group] || (pool[t.group] = [])).push(t.file);
}

const byKey = new Map(cat.map(t => [t.key, t]));
const groupOf = pal => idx => {
  const t = byKey.get(tileKey(pal[idx] || ''));
  return t ? t.group : 'ground';
};

console.log('\nНа сгенерированной r1m1 (по группам):\n');
console.log('  scatter   трава   земля  камень');
for (const scatter of [0, 0.22, 0.45]) {
  const out = generateTiles(tm, h, n, null, 0, pool, {
    seed: 1234, meadow: 0.45, water: false, snowLine: 2,
    keepTech: true, groupOfIndex: groupOf(tm.palette), scatter,
  });
  const gof = groupOf(out.palette);
  const row = [];
  for (const want of ['grass', 'ground', 'rock']) {
    let pairs = 0, diff = 0;
    for (let r = 0; r < out.side; r++) {
      for (let c = 0; c < out.side; c++) {
        const i = r * out.side + c;
        if (gof(out.cells[i] & 0xff) !== want) continue;
        for (const j of [c + 1 < out.side ? i + 1 : -1,
                         r + 1 < out.side ? i + out.side : -1]) {
          if (j < 0 || gof(out.cells[j] & 0xff) !== want) continue;
          pairs++;
          if ((out.cells[j] & 0xff) !== (out.cells[i] & 0xff)) diff++;
        }
      }
    }
    row.push((pairs ? diff / pairs : 0).toFixed(3).padStart(8));
  }
  console.log(`  ${scatter.toFixed(2)}   ` + row.join(''));
  if (scatter === 0.22) {
    // оригинал r1m1: трава 0.35, земля 0.10, камень 0.12 — попадаем в диапазон
    const grass = +row[0];
    check(grass > 0.12 && grass < 0.34,
      `трава при 22%: ${grass.toFixed(3)} — пятнами, а не рябью и не полем`);
  }
  if (scatter === 0) {
    check(+row[0] < 0.06, `при 0% текстура держится крупным пятном (${row[0].trim()})`);
  }
}

console.log(bad ? `\nпроблем: ${bad}` : '\nПестрота управляется и меряется в долях смен.');
process.exit(bad ? 1 : 0);
