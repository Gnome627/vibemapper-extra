'use strict';
/* Насколько автогенерация тайлов похожа на оригинальную раскладку.

   Запуск из корня установки игры:
       node vibemapper/tools/check_tilegen.js [карта]

   Сверяем не тайл в тайл — это невозможно, художник ставил их вручную, —
   а две вещи, которые обязаны сойтись:

     доли групп по площади (сколько травы, земли, камня);
     совпадение по ячейкам, отдельно по каждой группе.

   Плюс проверяем главное свойство: техноген генератор не ставит нигде. */

const fs = require('fs');
const path = require('path');
const T = require('../static/tilemap.js');
const C = require('../static/tilecat.js');
const G = require('../static/tilegen.js');

const root = process.cwd();
const maps = process.argv[2] ? [process.argv[2]] : ['r1m1', 'r2m2', 'r3m1', 'r1m3'];
const info = fs.readFileSync(path.join(root, 'data', 'tiles', 'tileinfo.xml'), 'latin1');
const props = fs.readFileSync(path.join(root, 'data', 'tiles', 'tilesprops.xml'), 'latin1');
const cat = C.parseTileCatalogue(info, props);
const byFile = new Map(cat.map(t => [t.file.toLowerCase(), t]));

function groupOf(texPath) {
  const t = byFile.get(texPath.toLowerCase());
  return t ? t.group : C.tileVisualGroup(C.tileKey(texPath), 'GROUND');
}

let bad = 0;
for (const m of maps) {
  const md = path.join(root, 'data', 'maps', m);
  const raw = fs.readFileSync(path.join(md, 'level.tile'));
  const tm = T.parseTilemap(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
  const hb = fs.readFileSync(path.join(md, 'displace.bin'));
  const h = new Float32Array(hb.buffer, hb.byteOffset, hb.length / 4);
  const n = Math.round(Math.sqrt(h.length));
  const wb = fs.readFileSync(path.join(md, 'water.raw'));
  const water = new Uint16Array(wb.buffer, wb.byteOffset, wb.length / 2);
  const wn = Math.round(Math.sqrt(water.length));

  // набор берём тот же, что у карты: генерируем из её собственных текстур
  const pool = {};
  for (const p of tm.palette) {
    const g = groupOf(p);
    (pool[g] = pool[g] || []).push(p);
  }

  const origGroups = new Array(tm.cells.length);
  for (let i = 0; i < tm.cells.length; i++) origGroups[i] = groupOf(tm.palette[tm.cells[i] & 0xff]);

  const out = G.generateTiles(tm, h, n, water, wn, pool, {
    seed: 12345, meadow: 0.5,
    groupOfIndex: i => groupOf(tm.palette[i]),
    keepTech: true,
  });
  const genGroups = new Array(out.cells.length);
  for (let i = 0; i < out.cells.length; i++) genGroups[i] = groupOf(out.palette[out.cells[i] & 0xff]);

  const all = [...new Set([...origGroups, ...genGroups])].sort();
  console.log(`\n=== ${m}: сетка ${tm.side}x${tm.side}, ${tm.cells.length} ячеек`);
  console.log('группа'.padEnd(10) + 'оригинал'.padStart(10) + 'генератор'.padStart(11) +
    'совпало'.padStart(10));
  let hit = 0;
  for (const g of all) {
    let o = 0, gg = 0, both = 0;
    for (let i = 0; i < origGroups.length; i++) {
      if (origGroups[i] === g) o++;
      if (genGroups[i] === g) gg++;
      if (origGroups[i] === g && genGroups[i] === g) both++;
    }
    console.log(g.padEnd(10) + `${(100 * o / origGroups.length).toFixed(1)}%`.padStart(10) +
      `${(100 * gg / origGroups.length).toFixed(1)}%`.padStart(11) +
      (o ? `${(100 * both / o).toFixed(0)}%`.padStart(10) : ''.padStart(10)));
  }
  for (let i = 0; i < origGroups.length; i++) if (origGroups[i] === genGroups[i]) hit++;
  console.log(`совпало ячеек: ${(100 * hit / origGroups.length).toFixed(1)}%`);

  // техноген обязан остаться ровно там, где был
  let techO = 0, techG = 0, techMoved = 0;
  for (let i = 0; i < origGroups.length; i++) {
    if (origGroups[i] === 'tech') techO++;
    if (genGroups[i] === 'tech') techG++;
    if ((origGroups[i] === 'tech') !== (genGroups[i] === 'tech')) techMoved++;
  }
  const ok = techMoved === 0;
  console.log(`техноген: было ${techO}, стало ${techG}, сдвинулось ${techMoved} — ` +
    (ok ? 'OK' : 'СБОЙ'));
  if (!ok) bad++;
}

console.log(bad ? `\nпроблем: ${bad}` : '\nАвтогенерация тайлов работает как заявлено.');
process.exit(bad ? 1 : 0);
