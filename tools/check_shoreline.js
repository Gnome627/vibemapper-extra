'use strict';
/* Проверка прибоя: static/shoreline.js.

   Запуск из корня установки игры:
       node vibemapper/tools/check_shoreline.js

   Ничего не пишет. Четыре вопроса:

     1. читается ли формат — разбираем каждый shoreline игры и собираем
        обратно, требуя совпадения байт в байт;
     2. верна ли догадка про геометрию — точки оригинала обязаны лежать на
        нашей изолинии рельефа, снятой на уровне воды;
     3. работает ли обход — прибой по нарисованной воде должен ложиться
        на кромку и никуда больше;
     4. работает ли обвод ОДНОГО водоёма — то, что кладёт клик мышью в
        редакторе, и то, чем вылечены кромки в несколько слоёв.
*/

const fs = require('fs');
const path = require('path');

const root = process.cwd();
const V = f => require(path.join(root, 'vibemapper', 'static', f));
const SH = V('shoreline.js');

let bad = 0;
const check = (ok, message) => {
  if (!ok) bad++;
  console.log((ok ? 'OK    ' : 'СБОЙ  ') + message);
};

const mapsDir = path.join(root, 'data', 'maps');

function shorePath(map) {
  const dir = path.join(mapsDir, map);
  if (!fs.existsSync(dir)) return null;
  const f = fs.readdirSync(dir).find(x => x.toLowerCase().startsWith('shoreline'));
  return f ? path.join(dir, f) : null;
}

/* Рельеф карты.

   Если редактор когда-то правил её рельеф, берём копию из бэкапа: прибой в
   игровом файле нарисован по ИСХОДНОМУ рельефу, и сверять его с изменённым
   бессмысленно — контур уедет вместе с берегом. На r1m1 это как раз тот
   случай, совпадение падает с 100% до 91%. */
function heights(map) {
  const bak = path.join(root, 'vibemapper', 'backup_original',
    `data__maps__${map}__displace.bin`);
  const p = fs.existsSync(bak) ? bak : path.join(mapsDir, map, 'displace.bin');
  const raw = fs.readFileSync(p);
  const h = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
  return { h, n: Math.round(Math.sqrt(h.length)), original: p === bak };
}

function waterOf(map) {
  const p = path.join(mapsDir, map, 'water.raw');
  if (!fs.existsSync(p)) return null;
  const raw = fs.readFileSync(p);
  const w = new Uint16Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
  return { w, wn: Math.round(Math.sqrt(w.length)) };
}

const MAPS = ['r1m1', 'r1m2', 'r1m3', 'r1m4', 'r2m1', 'r2m2', 'r3m1', 'r3m2',
  'r4m1', 'r4m2', '1', 'mainmenu'];

// -------------------------------------------------- 1. чтение и запись

{
  let files = 0, same = 0, lines = 0, points = 0, extraChunk = 0;
  const wrong = [];
  for (const map of MAPS) {
    const p = shorePath(map);
    if (!p) continue;
    const raw = new Uint8Array(fs.readFileSync(p));
    let parsed;
    try { parsed = SH.parseShoreline(raw.buffer.slice(0)); }
    catch (e) { wrong.push(map + ': ' + e.message); continue; }
    // у пяти карт рядом лежит неразобранный чанк id 2 — он обязан уцелеть
    if (parsed.chunks.some(c => c.id === 2)) extraChunk++;
    files++;
    lines += parsed.lines.length;
    points += SH.shorePointCount(parsed.lines);
    const back = SH.buildShoreline(parsed.lines, parsed);
    const eq = back.length === raw.length && back.every((v, i) => v === raw[i]);
    if (eq) same++; else wrong.push(`${map}: ${back.length} против ${raw.length}`);
  }
  check(wrong.length === 0 && same === files,
    wrong.length ? 'не сошлось: ' + wrong.join('; ')
      : `${files} файлов прибоя разобраны и собраны обратно байт в байт `
        + `(${lines} ломаных, ${points} точек; у ${extraChunk} файлов уцелел `
        + 'неразобранный чанк id 2)');
}

// ------------------------------- 2. геометрия: это изолиния уровня воды

/* Высота рельефа в произвольной точке, билинейно. Если догадка верна, в
   каждой точке прибоя она равна y этой точки. */
function heightAt(h, n, x, z) {
  const fx = x / 8, fz = z / 8;
  const c0 = Math.max(0, Math.min(n - 2, Math.floor(fx)));
  const r0 = Math.max(0, Math.min(n - 2, Math.floor(fz)));
  const tx = fx - c0, tz = fz - r0;
  const a = h[r0 * n + c0], b = h[r0 * n + c0 + 1];
  const c = h[(r0 + 1) * n + c0], d = h[(r0 + 1) * n + c0 + 1];
  return (a + (b - a) * tx) * (1 - tz) + (c + (d - c) * tx) * tz;
}

{
  const rows = [];
  let worst = 0;
  for (const map of ['r1m1', 'r1m3', 'r2m1', 'r2m2', 'r3m1', 'r4m1']) {
    const p = shorePath(map);
    if (!p) continue;
    const { lines } = SH.parseShoreline(
      new Uint8Array(fs.readFileSync(p)).buffer.slice(0));
    if (!lines.length) continue;
    const { h, n } = heights(map);
    let tot = 0, near = 0, onGrid = 0;
    for (const line of lines) {
      for (const p2 of line) {
        tot++;
        if (Math.abs(heightAt(h, n, p2.x, p2.z) - p2.y) < 0.5) near++;
        const gx = Math.abs(p2.x / 8 - Math.round(p2.x / 8)) < 1e-3;
        const gz = Math.abs(p2.z / 8 - Math.round(p2.z / 8)) < 1e-3;
        if (gx || gz) onGrid++;
      }
    }
    rows.push(`${map} ${(100 * near / tot).toFixed(1)}%`);
    worst = Math.max(worst, 100 - 100 * onGrid / tot);
    check(100 * near / tot > 88,
      `${map}: рельеф под прибоем равен уровню воды в ${(100 * near / tot).toFixed(1)}% точек`);
  }
  check(worst < 0.01,
    `все точки лежат на линиях сетки 8 юнитов — это вершины марширующих квадратов`);
}

// ------------------------- 3. наша изолиния накрывает точки оригинала

{
  for (const map of ['r1m1', 'r3m1', 'r2m2']) {
    const p = shorePath(map);
    if (!p) continue;
    const { lines } = SH.parseShoreline(
      new Uint8Array(fs.readFileSync(p)).buffer.slice(0));
    if (!lines.length) continue;
    const { h, n } = heights(map);

    const levels = new Set(lines.map(l => Math.round(l[0].y * 100) / 100));
    const mine = new Set();
    for (const level of levels) {
      for (const seg of SH.shoreSegments(h, n, level)) {
        for (const q of seg) {
          mine.add(`${Math.round(q.x * 100)},${Math.round(q.z * 100)}`);
        }
      }
    }
    let tot = 0, hit = 0;
    for (const line of lines) {
      for (const q of line) {
        tot++;
        if (mine.has(`${Math.round(q.x * 100)},${Math.round(q.z * 100)}`)) hit++;
      }
    }
    check(100 * hit / tot > 95,
      `${map}: ${(100 * hit / tot).toFixed(1)}% точек оригинала лежат на нашей изолинии `
      + `(${tot} точек, уровней ${levels.size})`);
  }
}

// --------------------------------- 4. генератор по нарисованной воде

{
  for (const map of ['r1m1', 'r3m1', 'r2m2', 'r4m1']) {
    const { h, n } = heights(map);
    const water = waterOf(map);
    if (!water) continue;
    const t0 = Date.now();
    const lines = SH.traceShoreline(h, n, water.w, water.wn, {});
    const ms = Date.now() - t0;
    const pts = SH.shorePointCount(lines);

    // каждая точка обязана стоять на кромке: рельеф равен уровню, а рядом вода
    let offLevel = 0, dry = 0;
    for (const line of lines) {
      const q = Math.round(line[0].y / SH.SHORE_QUANT);
      for (const p2 of line) {
        if (Math.abs(heightAt(h, n, p2.x, p2.z) - p2.y) > 0.5) offLevel++;
        const r = Math.floor(p2.z / 32), c = Math.floor(p2.x / 32);
        let near = false;
        for (let dr = -1; dr <= 1 && !near; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            const rr = r + dr, cc = c + dc;
            if (rr >= 0 && cc >= 0 && rr < water.wn && cc < water.wn
                && water.w[rr * water.wn + cc] === q) { near = true; break; }
          }
        }
        if (!near) dry++;
      }
    }
    check(offLevel === 0 && dry === 0,
      offLevel || dry ? `${map}: мимо уровня ${offLevel}, вдали от воды ${dry}`
        : `${map}: ${lines.length} ломаных, ${pts} точек, все на кромке (${ms} мс)`);

    // и обратно: то, что нарисовал художник, наш обход в основном находит
    const p = shorePath(map);
    if (p) {
      const orig = SH.parseShoreline(
        new Uint8Array(fs.readFileSync(p)).buffer.slice(0)).lines;
      const mine = new Set();
      for (const line of lines) {
        for (const q of line) mine.add(`${Math.round(q.x * 100)},${Math.round(q.z * 100)}`);
      }
      let tot = 0, hit = 0;
      for (const line of orig) {
        for (const q of line) {
          tot++;
          if (mine.has(`${Math.round(q.x * 100)},${Math.round(q.z * 100)}`)) hit++;
        }
      }
      /* Совпадение неполное и полным быть не может: в оригинале прибой
         нарисован не по всей кромке. Проверяем, что мы накрываем большую
         часть авторского, а не что-то своё. */
      check(tot === 0 || 100 * hit / tot > 60,
        `${map}: из авторского прибоя наш обход накрывает `
        + `${(100 * hit / tot).toFixed(0)}% (${hit} из ${tot} точек)`);
    }
  }
}

// ------------------- 5. обвод одного водоёма — то, что кладёт клик мышью

/* Кисть прибоя обводит ОДИН водоём: связную область тайлов одного уровня.
   Проверяем три вещи, на которых держится интерфейс:

     - обвод по всем водоёмам подряд даёт то же, что обход всей карты, и
       быстрее: изолиния считается только в окрестности каждого водоёма;
     - у каждой ломаной высота ровно одна — уровень её водоёма, так что
       перерисовка воды другим уровнем больше не кладёт две кромки друг под
       друга (ради этого всё и переделано);
     - ломаная опознаётся как принадлежащая своему водоёму и не опознаётся
       как чужая — на этом держится замена обводки повторным кликом и снятие
       по Ctrl-клику. */

{
  for (const map of ['r1m1', 'r3m1', 'r2m2', 'r4m1']) {
    const { h, n } = heights(map);
    const water = waterOf(map);
    if (!water) continue;

    const seeds = SH.shoreBodySeeds(water.w, water.wn);
    const t0 = Date.now();
    const bodies = [], perBody = [];
    let mixed = 0;
    for (const sd of seeds) {
      const body = SH.shoreWaterBody(water.w, water.wn, sd.r, sd.c);
      const res = SH.traceShorelineBody(h, n, water.w, water.wn, sd.r, sd.c, {});
      bodies.push(body);
      perBody.push(res ? res.lines : []);
      for (const line of (res ? res.lines : [])) {
        for (const p2 of line) if (p2.y !== line[0].y) mixed++;
      }
    }
    const ms = Date.now() - t0;
    const mine = [];
    for (const ls of perBody) for (const l of ls) mine.push(l);

    check(mixed === 0,
      mixed ? `${map}: в ломаной оказалось несколько высот (${mixed} точек)`
        : `${map}: водоёмов ${seeds.length}, ломаных ${mine.length}, `
          + `точек ${SH.shorePointCount(mine)}, у каждой одна высота (${ms} мс)`);

    // то же покрытие, что у обхода всей карты
    const whole = SH.traceShoreline(h, n, water.w, water.wn, {});
    const key = q => `${Math.round(q.x * 100)},${Math.round(q.z * 100)}`;
    const have = new Set();
    for (const line of mine) for (const q of line) have.add(key(q));
    let tot = 0, hit = 0;
    for (const line of whole) for (const q of line) { tot++; if (have.has(key(q))) hit++; }
    check(tot === 0 || 100 * hit / tot > 99,
      `${map}: обвод по водоёмам накрывает ${(100 * hit / tot).toFixed(1)}% точек `
      + `обхода всей карты (${hit} из ${tot})`);

    /* Своя ломаная обязана опознаваться как своя: на этом держится замена
       обводки повторным кликом и снятие по Ctrl-клику. */
    let ownMiss = 0, own = 0;
    for (let i = 0; i < bodies.length; i++) {
      for (const line of perBody[i]) {
        own++;
        if (SH.shoreLineOnBody(line, bodies[i], water.wn, 1) < 0.5) ownMiss++;
      }
    }
    check(ownMiss === 0,
      ownMiss ? `${map}: своих ломаных не узнал ${ownMiss} из ${own}`
        : `${map}: все ${own} ломаных опознаются как принадлежащие своему водоёму`);

    /* А вот наоборот бывает: соседний водоём того же уровня в паре тайлов
       отсюда попадает в обводку целиком, потому что отступ у неё как раз
       тайл (r1m3: лужа в 8 тайлов вплотную к озеру в 560). Поэтому редактор
       кладёт только то, чего ещё нет, и снимает чужие куски, целиком
       попавшие в новую обводку. Повторяем это правило и требуем, чтобы
       результат не зависел от порядка кликов и не содержал двойного слоя. */
    const click = (state, r, c) => {
      const b = SH.shoreWaterBody(water.w, water.wn, r, c);
      if (!b) return state;
      const keep = [];
      for (const l of state) if (SH.shoreLineOnBody(l, b, water.wn, 1) < 0.5) keep.push(l);
      const res = SH.traceShorelineBody(h, n, water.w, water.wn, r, c, {});
      let add = res ? res.lines : [];
      if (!add.length) return state;
      const already = SH.shorePointKeys(keep);
      add = add.filter(l => SH.shoreCoverFraction(l, already) < 0.5);
      if (!add.length) return state;
      const fresh = SH.shorePointKeys(add);
      for (let i = keep.length - 1; i >= 0; i--) {
        if (SH.shoreCoverFraction(keep[i], fresh) >= 0.5) keep.splice(i, 1);
      }
      return keep.concat(add);
    };
    const worstOverlap = state => {
      let worst = 0;
      for (let i = 0; i < state.length; i++) {
        const others = state.filter((l, k) => k !== i);
        const f = SH.shoreCoverFraction(state[i], SH.shorePointKeys(others));
        if (f > worst) worst = f;
      }
      return worst;
    };
    let fwd = [], rev = [];
    for (const sd of seeds) fwd = click(fwd, sd.r, sd.c);
    for (const sd of [...seeds].reverse()) rev = click(rev, sd.r, sd.c);
    const ov = Math.max(worstOverlap(fwd), worstOverlap(rev));
    check(ov < 0.5 && fwd.length === rev.length
      && SH.shorePointCount(fwd) === SH.shorePointCount(rev),
      `${map}: клики по всем водоёмам дают ${fwd.length} ломаных и `
      + `${SH.shorePointCount(fwd)} точек в любом порядке, худшее наложение `
      + `${ov.toFixed(2)}`);

    // и повторный клик по тому же водоёму ничего не удваивает
    if (seeds.length) {
      const a = click([], seeds[0].r, seeds[0].c);
      const b = click(a, seeds[0].r, seeds[0].c);
      check(a.length === b.length && SH.shorePointCount(a) === SH.shorePointCount(b),
        `${map}: повторный клик по водоёму заменяет обводку, а не удваивает её `
        + `(${a.length} ломаных)`);
    }

    // клик по суше водоёма не находит
    let dryTile = -1;
    for (let k = 0; k < water.w.length && dryTile < 0; k++) if (!water.w[k]) dryTile = k;
    if (dryTile >= 0) {
      const r = (dryTile / water.wn) | 0, c = dryTile % water.wn;
      check(SH.shoreWaterBody(water.w, water.wn, r, c) === null,
        `${map}: клик по сухому тайлу водоёма не находит`);
    }
  }
}

/* И сам баг, ради которого всё переделано: воду перерисовали другим уровнем,
   старый обход всей карты кладёт на один водоём две кромки друг под другом,
   а клик — ровно одну. */
{
  const map = 'r1m1';
  const { h, n } = heights(map);
  const water = waterOf(map);
  if (water) {
    const w = water.w.slice(), wn = water.wn;
    const sd = SH.shoreBodySeeds(w, wn)[0];
    const body = SH.shoreWaterBody(w, wn, sd.r, sd.c);
    // половину тайлов водоёма переливаем на квант выше
    const keys = [...body.tiles].sort((a, b) => a - b);
    for (const k of keys.slice(0, Math.max(1, keys.length >> 1))) w[k] = body.q + 1;

    const whole = SH.traceShoreline(h, n, w, wn, {});
    const near = new Set();
    for (const line of whole) {
      if (SH.shoreLineOnBody(line, { q: body.q, tiles: body.tiles }, wn, 2) > 0
          || SH.shoreLineOnBody(line, { q: body.q + 1, tiles: body.tiles }, wn, 2) > 0) {
        near.add(Math.round(line[0].y / SH.SHORE_QUANT));
      }
    }
    const clicked = SH.traceShorelineBody(h, n, w, wn, sd.r, sd.c, {});
    const lv = new Set(clicked.lines.map(l => Math.round(l[0].y / SH.SHORE_QUANT)));
    check(near.size >= 2 && lv.size === 1,
      `перелив части водоёма на другой уровень: обход всей карты даёт ${near.size} `
      + `кромки друг под другом, клик — ${lv.size}`);
  }
}

// -------------------------------------------- 6. пустой файл как у карты `1`

{
  const p = shorePath('1');
  if (p) {
    const raw = new Uint8Array(fs.readFileSync(p));
    const built = SH.buildShoreline([], SH.parseShoreline(raw.buffer.slice(0)));
    check(built.length === raw.length && built.every((v, i) => v === raw[i]),
      `пустой прибой собирается как в чистой карте \`1\` (${built.length} байт)`);
  }
}

// ------------------------- 7. сгенерированное переживает запись и чтение

{
  const map = 'r3m1';
  const { h, n } = heights(map);
  const water = waterOf(map);
  const lines = SH.traceShoreline(h, n, water.w, water.wn, {});
  const bytes = SH.buildShoreline(lines, null);
  const back = SH.parseShoreline(bytes.buffer.slice(0));
  let same = back.lines.length === lines.length;
  if (same) {
    for (let i = 0; i < lines.length && same; i++) {
      if (back.lines[i].length !== lines[i].length) { same = false; break; }
      for (let k = 0; k < lines[i].length; k++) {
        const a = lines[i][k], b = back.lines[i][k];
        // float32 туда-обратно обязан быть точным, потому и сверяем строго
        if (Math.fround(a.x) !== b.x || Math.fround(a.y) !== b.y
            || Math.fround(a.z) !== b.z) { same = false; break; }
      }
    }
  }
  check(same, same
    ? `сгенерированный прибой пишется и читается без потерь (${bytes.length} байт)`
    : 'после записи и чтения геометрия разъехалась');
}

// ------------------------- 8. чужой чанк переживает перезапись

{
  const p = shorePath('r1m4');
  if (p) {
    const raw = new Uint8Array(fs.readFileSync(p));
    const old = SH.parseShoreline(raw.buffer.slice(0));
    const alien = old.chunks.find(c => c.id === 2);
    const { h, n } = heights('r1m4');
    const water = waterOf('r1m4');
    const lines = SH.traceShoreline(h, n, water.w, water.wn, {});
    const bytes = SH.buildShoreline(lines, old);
    const again = SH.parseShoreline(bytes.buffer.slice(0));
    const kept = again.chunks.find(c => c.id === 2);
    const eq = alien && kept && kept.bytes.length === alien.bytes.length
      && kept.bytes.every((v, i) => v === alien.bytes[i]);
    check(eq, eq
      ? `неразобранный чанк id 2 пережил перезапись (${alien.bytes.length} байт)`
      : 'чужой чанк потерялся при перезаписи');
    check(again.versionByte === old.versionByte,
      `восьмой байт сигнатуры сохранён (0x${old.versionByte.toString(16)})`);
  }
}

console.log(bad ? `\nпроблем: ${bad}` : '\nПрибой читается, пишется и строится.');
process.exit(bad ? 1 : 0);
