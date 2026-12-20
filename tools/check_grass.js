'use strict';
/* Проверка растительности: разбор grass.xml и генератор.

   Запуск из корня установки игры:
       node vibemapper/tools/check_grass.js

   В игру ничего не пишет. */

const fs = require('fs');
const path = require('path');
const G = require('../static/grass.js');
const { parseTilemap } = require('../static/tilemap.js');
const { parseTileCatalogue, tileKey } = require('../static/tilecat.js');
const { parseRoadNet } = require('../static/roads.js');

const root = process.cwd();
const maps = path.join(root, 'data', 'maps');

let bad = 0;
const check = (ok, what) => {
  console.log(`${ok ? 'OK  ' : 'СБОЙ'}  ${what}`);
  if (!ok) bad++;
};

const buf = p => new Uint8Array(fs.readFileSync(p));
const grassPath = m => path.join(maps, m, 'grass.xml');
const has = m => fs.existsSync(grassPath(m));

const GAME = fs.readdirSync(maps)
  .filter(m => /^r\dm\d$/.test(m) && has(m))
  .sort();
const ALL = ['1', 'mainmenu', 'zoo', 't', 'pl'].filter(has).concat(GAME);

// -------------------------------------------------- 1. разбор и сборка

{
  let cells = 0, items = 0, models = 0, worst = null, v1 = 0;
  for (const m of ALL) {
    const raw = buf(grassPath(m));
    let g;
    try {
      g = G.parseGrass(raw.buffer.slice(0));
    } catch (e) {
      check(false, `${m}: разбор упал — ${e.message}`);
      continue;
    }
    cells += g.cells.length;
    items += G.grassCount(g.cells);
    models += g.models.length;
    if (g.version === 1) v1++;
    const back = G.buildGrass(g.models, g.cells, g);
    const same = back.length === raw.length && back.every((v, i) => v === raw[i]);
    if (!same) worst = m;
  }
  check(worst === null, worst === null
    ? `${ALL.length} файлов растительности разобраны и собраны обратно байт в байт ` +
      `(${cells} ячеек, ${items} кустиков, ${models} путей к моделям; версии 1 — ${v1})`
    : `${worst}: собранное не совпало с исходным`);
}

// ------------------------------- 2. заголовок и ячейки согласованы с данными

{
  const m = GAME[0];
  const g = G.parseGrass(buf(grassPath(m)).buffer.slice(0));
  const dv = new DataView(buf(grassPath(m)).buffer.slice(0));
  // чанк 1 лежит первым после каталога и хранит (моделей, ячеек)
  const head = g.chunks.find(c => c.id === 1);
  const hv = new DataView(head.bytes.buffer, head.bytes.byteOffset, head.bytes.byteLength);
  check(hv.getUint32(0, true) === g.models.length
     && hv.getUint32(4, true) === g.cells.length,
    `${m}: числа из заголовка совпали с разобранным (${g.models.length} моделей, ` +
    `${g.cells.length} ячеек)`);
  check(dv.getUint32(8, true) === g.chunks.length,
    `${m}: чанков ${g.chunks.length}`);

  let sorted = true, tails = 0;
  for (let i = 1; i < g.cells.length; i++) if (g.cells[i].cell <= g.cells[i - 1].cell) sorted = false;
  for (const c of g.cells) if (c.tail !== 0) tails++;
  check(sorted, `${m}: ячейки идут по возрастанию номера`);
  check(tails === 0, `${m}: третье поле ячейки везде ноль`);
}

// -------------------------------------- 3. ячейка = row * 256 + col, 32 юнита

/* Правило держится на 1.47 миллиона кустиков с единственным исключением:
   в r2m1 284 штуки уехали от своей ячейки на 11-16 юнитов, то есть меньше
   чем на полклетки. Карта самая большая и правилась позже прочих; на
   остальных четырнадцати файлах отклонений нет вовсе. */
{
  let checked = 0, off = 0;
  const where = [];
  for (const m of GAME) {
    const g = G.parseGrass(buf(grassPath(m)).buffer.slice(0));
    let bad = 0;
    for (const c of g.cells) {
      const r = (c.cell / G.GRASS_STRIDE) | 0, col = c.cell % G.GRASS_STRIDE;
      for (const s of c.subs) for (const it of s.items) {
        checked++;
        if (!(it.x >= col * 32 && it.x <= (col + 1) * 32
           && it.z >= r * 32 && it.z <= (r + 1) * 32)) bad++;
      }
    }
    if (bad) where.push(`${m} ${bad}`);
    off += bad;
  }
  check(off / checked < 0.001,
    `номер ячейки = row*256 + col при ячейке 32 юнита: сошлось у ${checked - off} ` +
    `кустиков из ${checked}` + (where.length ? ` (вне ячейки: ${where.join(', ')})` : ''));
}

// ---------------------------------------------- 4. y — это высота рельефа

/* Рельеф берём из бэкапа, если редактор его когда-то правил: трава в
   игровом файле расставлена по ИСХОДНЫМ высотам, и сверять её с
   переделанными склонами бессмысленно. На r1m1 это как раз тот случай. */
{
  const m = GAME[0];
  const bak = path.join(root, 'vibemapper', 'backup_original',
    `data__maps__${m}__displace.bin`);
  const hb = fs.readFileSync(fs.existsSync(bak) ? bak : path.join(maps, m, 'displace.bin'));
  const h = new Float32Array(hb.buffer.slice(hb.byteOffset, hb.byteOffset + hb.length));
  const n = Math.round(Math.sqrt(h.length));
  const at = (x, z) => {
    const cx = Math.min(Math.max(x / 8, 0), n - 1.001), cz = Math.min(Math.max(z / 8, 0), n - 1.001);
    const c0 = cx | 0, r0 = cz | 0, fc = cx - c0, fr = cz - r0;
    const c1 = Math.min(c0 + 1, n - 1), r1 = Math.min(r0 + 1, n - 1);
    return h[r0 * n + c0] * (1 - fr) * (1 - fc) + h[r0 * n + c1] * (1 - fr) * fc
         + h[r1 * n + c0] * fr * (1 - fc) + h[r1 * n + c1] * fr * fc;
  };
  const g = G.parseGrass(buf(grassPath(m)).buffer.slice(0));
  const d = [];
  for (const c of g.cells) for (const s of c.subs) for (const it of s.items) {
    d.push(Math.abs(it.y - at(it.x, it.z)));
  }
  d.sort((a, b) => a - b);
  const med = d[d.length >> 1], p90 = d[Math.floor(d.length * 0.9)];
  console.log(`  ${m}: |y - рельеф| медиана ${med.toFixed(3)}, p90 ${p90.toFixed(3)}`);
  check(med < 0.01, `${m}: y кустика — высота рельефа под ним`);
}

// -------------------------------------- 5. повороты единичные, размеры в норме

{
  let worstRot = 0, minS = 9, maxS = 0, cnt = 0;
  for (const m of GAME) {
    const g = G.parseGrass(buf(grassPath(m)).buffer.slice(0));
    if (g.version !== 2) continue;
    for (const c of g.cells) for (const s of c.subs) for (const it of s.items) {
      worstRot = Math.max(worstRot, Math.abs(Math.hypot(it.rx, it.rz) - 1));
      minS = Math.min(minS, it.scale); maxS = Math.max(maxS, it.scale);
      cnt++;
    }
  }
  check(worstRot < 1e-3,
    `поворот — единичный вектор у всех ${cnt} кустиков (худшее отклонение ${worstRot.toExponential(1)})`);
  check(minS > 0.2 && maxS < 8, `размеры в пределах ${minS.toFixed(2)}..${maxS.toFixed(2)}`);
}

// ------------------------------------------ 6. трава не растёт под водой

{
  const catRoot = path.join(root, 'data', 'tiles');
  const cat = parseTileCatalogue(
    fs.readFileSync(path.join(catRoot, 'tileinfo.xml'), 'latin1'),
    fs.readFileSync(path.join(catRoot, 'tilesprops.xml'), 'latin1'));
  const byKey = new Map(cat.map(t => [t.key, t]));
  let onWater = 0, total = 0;
  const lines = [];
  for (const m of GAME) {
    const tm = parseTilemap(fs.readFileSync(path.join(maps, m, 'level.tile')).buffer.slice(0));
    const g = G.parseGrass(buf(grassPath(m)).buffer.slice(0));
    let w = 0, t = 0;
    for (const c of g.cells) {
      const r = (c.cell / G.GRASS_STRIDE) | 0, col = c.cell % G.GRASS_STRIDE;
      if (r >= tm.side || col >= tm.side) continue;
      const tile = byKey.get(tileKey(tm.palette[tm.cells[r * tm.side + col] & 0xff] || ''));
      const k = c.subs.reduce((a, s) => a + s.items.length, 0);
      t += k;
      if (tile && tile.group === 'water') w += k;
    }
    onWater += w; total += t;
    if (w) lines.push(`${m}: ${w}`);
  }
  /* Двенадцать кустиков r2m1 на воде — те же, что уехали из своей ячейки
     (проверка 3). На прочих картах ровно ноль. */
  check(onWater / total < 0.0001,
    `на тайлах воды стоит ${onWater} кустиков из ${total}` +
    (lines.length ? ` (${lines.join(', ')})` : ''));
}

// ------------------------------------------------------- 7. генератор

{
  const m = GAME[0];
  const hb = fs.readFileSync(path.join(maps, m, 'displace.bin'));
  const h = new Float32Array(hb.buffer.slice(hb.byteOffset, hb.byteOffset + hb.length));
  const n = Math.round(Math.sqrt(h.length));
  const wb = fs.readFileSync(path.join(maps, m, 'water.raw'));
  const water = new Uint16Array(wb.buffer.slice(wb.byteOffset, wb.byteOffset + wb.length));
  const wn = Math.round(Math.sqrt(water.length));
  const tm = parseTilemap(fs.readFileSync(path.join(maps, m, 'level.tile')).buffer.slice(0));
  const catRoot = path.join(root, 'data', 'tiles');
  const cat = parseTileCatalogue(
    fs.readFileSync(path.join(catRoot, 'tileinfo.xml'), 'latin1'),
    fs.readFileSync(path.join(catRoot, 'tilesprops.xml'), 'latin1'));
  const byKey = new Map(cat.map(t => [t.key, t]));
  const groupOf = (r, c) => {
    const t = byKey.get(tileKey(tm.palette[tm.cells[r * tm.side + c] & 0xff] || ''));
    return t ? t.group : 'ground';
  };

  const net = parseRoadNet(fs.readFileSync(path.join(maps, m, 'levelroads.xml'), 'latin1'));
  const roadSegments = [];
  for (const [i, j] of net.links) {
    const a = net.nodes[i], b = net.nodes[j];
    if (a.cliff || b.cliff) continue;          // обрывы дорогами не считаются
    roadSegments.push([a.x, a.z, b.x, b.z]);
  }

  const t0 = Date.now();
  const g = G.generateGrass(tm, h, n, water, wn, {
    amount: 0.4, seed: 7, region: 'region1', groupOf, roadSegments,
  });
  const ms = Date.now() - t0;
  console.log(`  ${m}: скоплений ${g.clumps}, кустиков ${g.placed}, ` +
    `ячеек ${g.cells.length}, моделей ${g.models.length}, ${ms} мс`);
  check(g.placed > 500 && g.cells.length > 100, `генератор что-то поставил`);

  // на воде и на чужих тайлах — ничего
  let onBad = 0, sunk = 0, offCell = 0, badScale = 0, badRot = 0;
  for (const c of g.cells) {
    const r = (c.cell / G.GRASS_STRIDE) | 0, col = c.cell % G.GRASS_STRIDE;
    const grp = groupOf(r, col);
    if (!(G.GRASS_WEIGHT[grp] > 0)) onBad++;
    for (const s of c.subs) for (const it of s.items) {
      if (!(it.x >= col * 32 && it.x <= (col + 1) * 32
         && it.z >= r * 32 && it.z <= (r + 1) * 32)) offCell++;
      if (water[r * wn + col] * 0.12 > it.y) sunk++;
      if (!(it.scale >= 0.75 && it.scale <= 1.0)) badScale++;
      if (Math.abs(Math.hypot(it.rx, it.rz) - 1) > 1e-5) badRot++;
    }
  }
  check(onBad === 0, `трава только на тайлах, где она бывает у авторов`);
  check(sunk === 0, `ни одного кустика под водой`);
  check(offCell === 0, `каждый кустик записан в свою ячейку`);
  check(badScale === 0 && badRot === 0, `размер 0.75..1.0, поворот единичный`);

  /* Дорога. Полотно должно остаться чистым: авторы траву от дороги
     отодвигали — ближе восьми юнитов у них 0.04-1.2% кустиков против
     1.1-5.1% у случайных точек в тех же ячейках. */
  {
    const idx = G.grassRoadIndex(roadSegments);
    let onRoad = 0, total = 0;
    for (const c of g.cells) for (const s of c.subs) for (const it of s.items) {
      total++;
      if (G.grassRoadDistance(idx, it.x, it.z) < G.GRASS_ROAD_CLEAR) onRoad++;
    }
    console.log(`  дорог ${roadSegments.length} отрезков, при расстановке отброшено ` +
      `${g.onRoad} кустиков`);
    check(onRoad === 0, onRoad === 0
      ? `ни одного кустика ближе ${G.GRASS_ROAD_CLEAR} юнитов к дороге (из ${total})`
      : `${onRoad} кустиков стоят на дороге`);
    const noRoads = G.generateGrass(tm, h, n, water, wn, {
      amount: 0.4, seed: 7, region: 'region1', groupOf,
    });
    check(noRoads.placed > g.placed,
      `без учёта дорог кустиков было бы больше (${noRoads.placed} против ${g.placed})`);
  }

  // повторный вызов с тем же зерном обязан дать то же самое
  const g2 = G.generateGrass(tm, h, n, water, wn, {
    amount: 0.4, seed: 7, region: 'region1', groupOf, roadSegments,
  });
  const a = G.buildGrass(g.models, g.cells, null);
  const b = G.buildGrass(g2.models, g2.cells, null);
  check(a.length === b.length && a.every((v, i) => v === b[i]),
    'то же зерно — тот же результат байт в байт');

  // и другое зерно даёт другое
  const g3 = G.generateGrass(tm, h, n, water, wn, {
    amount: 0.4, seed: 8, region: 'region1', groupOf, roadSegments,
  });
  check(g3.placed !== g.placed || g3.cells.length !== g.cells.length,
    'другое зерно — другая раскладка');

  // ползунок должен монотонно менять количество
  const counts = [0.1, 0.4, 1.0].map(a2 => G.generateGrass(tm, h, n, water, wn,
    { amount: a2, seed: 7, region: 'region1', groupOf, roadSegments }).placed);
  console.log(`  ползунок 10/40/100: ${counts.join(' / ')} кустиков`);
  check(counts[0] < counts[1] && counts[1] < counts[2], 'больше ползунок — больше травы');
  check(counts[2] < 40000, 'даже на максимуме заметно скромнее оригинальных 72529');

  /* Кучность меряем расстоянием до ближайшего соседа, а не тем, есть ли
     трава в соседней ячейке: плотное скопление умещается внутри одной
     ячейки, и «соседский» счётчик от этого падает, хотя кустики стоят
     теснее. У авторов медиана 4.03 юнита; если разбросать столько же
     кустиков равномерно по тем же ячейкам, выходит 5.83. */
  const pts = [];
  for (const c of g.cells) for (const s of c.subs) for (const it of s.items) pts.push([it.x, it.z]);
  const nnMedian = list => {
    const CELL = 24, grid = new Map();
    for (let i = 0; i < list.length; i++) {
      const k = Math.floor(list[i][1] / CELL) * 100000 + Math.floor(list[i][0] / CELL);
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(i);
    }
    const d = [];
    for (let i = 0; i < list.length; i++) {
      const x = list[i][0], z = list[i][1];
      let best = 1e9;
      const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        const l = grid.get((cz + dz) * 100000 + cx + dx);
        if (!l) continue;
        for (const j of l) {
          if (j === i) continue;
          const dd = Math.hypot(x - list[j][0], z - list[j][1]);
          if (dd < best) best = dd;
        }
      }
      if (best < 1e8) d.push(best);
    }
    d.sort((a2, b2) => a2 - b2);
    return d[d.length >> 1];
  };
  const nnOurs = nnMedian(pts);
  const scatter = [];
  {
    let rng = 7;
    const rr = () => (rng = (rng * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    for (const c of g.cells) {
      const row = (c.cell / G.GRASS_STRIDE) | 0, col = c.cell % G.GRASS_STRIDE;
      let k = 0;
      for (const s of c.subs) k += s.items.length;
      for (let i = 0; i < k; i++) scatter.push([(col + rr()) * 32, (row + rr()) * 32]);
    }
  }
  const nnFlat = nnMedian(scatter);
  console.log(`  до ближайшего соседа: у нас ${nnOurs.toFixed(2)}, ` +
    `вразброс по тем же ячейкам ${nnFlat.toFixed(2)}, у авторов 4.03`);
  check(nnOurs < nnFlat * 0.75, 'кустики стоят кучками, а не вразброс');
  check(nnOurs < 5, 'кустик от кустика не дальше, чем у авторов');

  // запись и чтение без потерь
  const bytes = G.buildGrass(g.models, g.cells, null);
  const back = G.parseGrass(bytes.buffer.slice(0));
  let same = back.cells.length === g.cells.length && back.models.length === g.models.length;
  if (same) {
    for (let i = 0; i < g.cells.length && same; i++) {
      const x = g.cells[i], y = back.cells[i];
      if (x.cell !== y.cell || x.subs.length !== y.subs.length) { same = false; break; }
      for (let k = 0; k < x.subs.length; k++) {
        if (x.subs[k].items.length !== y.subs[k].items.length) { same = false; break; }
      }
    }
  }
  check(same, `сгенерированное пишется и читается без потерь (${(bytes.length / 1024).toFixed(0)} КБ)`);
}

// ------------------------------------------------- 8. пустая как в карте `1`

if (has('1')) {
  const raw = buf(grassPath('1'));
  const blank = G.blankGrass();
  const same = blank.length === raw.length && blank.every((v, i) => v === raw[i]);
  check(same, same
    ? `пустая растительность совпадает с чистой картой \`1\` (${raw.length} байт)`
    : 'пустая растительность разошлась с картой `1`');
}

// ------------------- 8а. пустая совпадает с той, что кладёт создание карты

{
  const NM = require('../static/newmap.js');
  const a = G.blankGrass(), b = NM.nmGrass ? NM.nmGrass() : null;
  check(b && a.length === b.length && a.every((v, i) => v === b[i]),
    b ? 'пустая растительность из grass.js и из newmap.js — одни и те же байты'
      : 'newmap.js не отдаёт nmGrass — сверить нечем');
}

// ------------------------------------------- 9. модели по региону, не наугад

{
  const files = new Set();
  for (const dir of fs.readdirSync(path.join(root, 'data', 'models', 'grass'))) {
    for (const f of fs.readdirSync(path.join(root, 'data', 'models', 'grass', dir))) {
      files.add((dir + '\\' + f).toLowerCase());
    }
  }
  const missing = [];
  for (const region of Object.keys(G.GRASS_SETS)) {
    const set = G.GRASS_SETS[region];
    for (const group of Object.keys(set)) {
      for (const [name] of set[group]) {
        if (name.slice(0, name.indexOf('\\')).toLowerCase() !== region) {
          missing.push(`${region}/${group}: ${name} не из своего набора`);
        }
        // на диске лежит .gam, в путях карт стоит .sam — движок подменяет
        if (!files.has(name.toLowerCase() + '.gam')) missing.push(`нет модели ${name}.gam`);
      }
    }
  }
  check(missing.length === 0, missing.length
    ? missing.join('; ')
    : 'все модели наших наборов лежат на диске и каждая из своего региона');

  const r4 = G.grassSetFor('region4').sand.map(e => e[0]).join(' ');
  check(r4.indexOf('region4') === 0 && G.grassSetFor('region2') === G.GRASS_SETS.region1,
    'region4 берёт свои модели, region2 — из region1 (своей папки у него нет)');
}

console.log(bad ? `\nпроблем: ${bad}` : '\nРастительность читается, пишется и расставляется.');
process.exit(bad ? 1 : 0);
