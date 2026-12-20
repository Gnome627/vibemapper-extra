'use strict';
/* Генерация карты воды по рельефу.

   Вынесено отдельным файлом, чтобы этот же код можно было прогнать в node и
   сверить с эталонной реализацией на Python (vibemapper/format.py). Правило
   выведено из оригинальных карт игры, обоснование в FORMAT.md.

   В браузере файл просто объявляет глобальные функции. */

const WATER_QUANT_JS = 0.12;
const WATER_TILE_CELLS_JS = 4;

/** Минимальная высота рельефа в каждом тайле воды (4x4 ячейки). */
function tileMinima(h, n) {
  const wn = n / WATER_TILE_CELLS_JS;
  const out = new Float32Array(wn * wn);
  for (let tr = 0; tr < wn; tr++) {
    for (let tc = 0; tc < wn; tc++) {
      let lo = Infinity;
      for (let dr = 0; dr < WATER_TILE_CELLS_JS; dr++) {
        const base = (tr * WATER_TILE_CELLS_JS + dr) * n + tc * WATER_TILE_CELLS_JS;
        for (let dc = 0; dc < WATER_TILE_CELLS_JS; dc++) {
          const v = h[base + dc];
          if (v < lo) lo = v;
        }
      }
      out[tr * wn + tc] = lo;
    }
  }
  return out;
}

/* Полоса запаса под берегом.

   Тайл воды — 32 юнита, ячейка рельефа — 8. Минимум по тайлу считается по
   его 4x4 вершинам, а поверхность внутри тайла натянута ещё и на вершины
   соседа: дальняя кромка тайла лежит на вершинах 4t+4, которые в минимум не
   вошли. Поэтому грунт у самой границы бывает ниже уровня, а тайл при этом
   считается сухим — в игре это дыра в воде шириной в ячейку вдоль берега.

   Лечится тем же, что делали авторы: вода заводится на тайл ПОД сушу. Там
   она скрыта грунтом, но меш подворачивается под откос и шва нет. На
   оригиналах дилатация на 1 тайл выводит recall в 1.0000 (r2m2, r4m1,
   r1m3) — все авторские тайлы воды лежат внутри неё.

   Берём 8-связность, хотя авторской разметке чуть ближе 4-связная
   (precision 0.935 против 0.907 при том же recall). Причина — угловой
   случай: вершина на стыке четырёх тайлов входит в минимум только одного из
   них, и если она под водой, то по диагонали от него остаётся сухой тайл,
   чья угловая четвертинка уже под уровнем. По 4-связности он не заполнится,
   и на берегу останется зазубрина в полклетки. С 8-связностью гарантия
   строгая: у любой вершины ниже уровня все четыре примыкающих тайла — вода,
   потому что тайл, в чей минимум она вошла, отстоит от них не дальше чем на
   один шаг по диагонали. Ровно это и проверяет check_brushes.js.

   Источником полосы считается только НАСТОЯЩАЯ вода — тайл уровня q, чей
   минимум ниже уровня. Сами тайлы полосы источниками не работают, иначе она
   ползла бы на тайл наружу с каждым повторным мазком по тому же месту.

   Возвращает индексы сухих тайлов, примыкающих к такой воде, в пределах
   бокса. Пишет вызывающий: найденные тайлы не должны участвовать в поиске. */
function waterMargin(water, minima, wn, q, level, r0, r1, c0, c1) {
  const out = [];
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const k = r * wn + c;
      if (water[k]) continue;
      let near = false;
      for (let dr = -1; dr <= 1 && !near; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const rr = r + dr, cc = c + dc;
          if (rr < 0 || cc < 0 || rr >= wn || cc >= wn) continue;
          const nb = rr * wn + cc;
          if (water[nb] === q && minima[nb] < level) { near = true; break; }
        }
      }
      if (near) out.push(k);
    }
  }
  return out;
}

/** Связная область тайлов ниже level, содержащая seed. 4-связность. */
function floodFrom(minima, wn, level, seed) {
  if (minima[seed] >= level) return [];
  const seen = new Uint8Array(wn * wn);
  seen[seed] = 1;
  const stack = [seed], out = [];
  while (stack.length) {
    const idx = stack.pop();
    out.push(idx);
    const r = (idx / wn) | 0, c = idx % wn;
    if (r > 0) { const k = idx - wn; if (!seen[k] && minima[k] < level) { seen[k] = 1; stack.push(k); } }
    if (r < wn - 1) { const k = idx + wn; if (!seen[k] && minima[k] < level) { seen[k] = 1; stack.push(k); } }
    if (c > 0) { const k = idx - 1; if (!seen[k] && minima[k] < level) { seen[k] = 1; stack.push(k); } }
    if (c < wn - 1) { const k = idx + 1; if (!seen[k] && minima[k] < level) { seen[k] = 1; stack.push(k); } }
  }
  return out;
}

/* Один уровень на всю карту: заливает все впадины ниже level, отбрасывая
   компоненты мельче minComponent. Связность и есть отсечение «лишней воды
   под землёй» — изолированные впадины остаются сухими. */
function generateWater(h, n, level, minComponent) {
  if (minComponent === undefined) minComponent = 4;
  const wn = n / WATER_TILE_CELLS_JS;
  const out = new Uint16Array(wn * wn);
  if (!(level > 0)) return out;
  const minima = tileMinima(h, n);
  const q = Math.round(level / WATER_QUANT_JS);
  const seen = new Uint8Array(wn * wn);
  for (let start = 0; start < wn * wn; start++) {
    if (seen[start] || minima[start] >= level) continue;
    const comp = floodFrom(minima, wn, level, start);
    for (const k of comp) seen[k] = 1;
    if (comp.length >= minComponent) for (const k of comp) out[k] = q;
  }
  // запас под берег — отдельным проходом, когда все водоёмы уже разлиты
  for (const k of waterMargin(out, minima, wn, q, level, 0, wn - 1, 0, wn - 1)) out[k] = q;
  return out;
}

/** Заливка одного водоёма от точки, поверх уже существующей карты воды. */
function floodWaterBody(water, h, n, level, seedRow, seedCol) {
  const wn = n / WATER_TILE_CELLS_JS;
  const minima = tileMinima(h, n);
  const q = Math.round(level / WATER_QUANT_JS);
  const comp = floodFrom(minima, wn, level, seedRow * wn + seedCol);
  for (const k of comp) water[k] = q;
  /* Запас под берег (см. waterMargin) считаем от самого водоёма, а не от
     воды вообще: иначе второй вызов на том же уровне расширил бы полосу
     уже нарисованного соседа ещё на тайл. */
  const inComp = new Uint8Array(wn * wn);
  for (const k of comp) inComp[k] = 1;
  const ring = [];
  for (const k of comp) {
    const r = (k / wn) | 0, c = k % wn;
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        const rr = r + dr, cc = c + dc;
        if (rr < 0 || cc < 0 || rr >= wn || cc >= wn) continue;
        const nb = rr * wn + cc;
        if (!inComp[nb]) ring.push(nb);
      }
    }
  }
  for (const k of ring) if (!water[k]) water[k] = q;
  return comp.length;
}

/* Дозаполнить полосу запаса по всей карте, на каждом уровне отдельно.

   Вызывается перед записью water.raw: карта могла достаться от авторов, из
   старой версии редактора или пережить лепку берега, и полосы у неё не будет.
   Повторный вызов ничего не меняет — полоса строится от воды с рельефом ниже
   уровня, а её собственные тайлы под это условие не подходят.

   Уровни идём по возрастанию, чтобы на стыке двух водоёмов результат не
   зависел от порядка обхода. */
function fillWaterMargin(water, h, n) {
  const wn = n / WATER_TILE_CELLS_JS;
  const quants = [];
  const seen = new Set();
  for (let i = 0; i < water.length; i++) {
    const q = water[i];
    if (q && !seen.has(q)) { seen.add(q); quants.push(q); }
  }
  if (!quants.length) return 0;
  quants.sort((a, b) => a - b);
  const minima = tileMinima(h, n);
  let added = 0;
  for (const q of quants) {
    const level = q * WATER_QUANT_JS;
    for (const k of waterMargin(water, minima, wn, q, level, 0, wn - 1, 0, wn - 1)) {
      water[k] = q; added++;
    }
  }
  return added;
}

/* Кисть воды: мазок круглой кистью по карте воды.

   Рисуется только там, где рельеф ниже заданного уровня — иначе вода
   оказалась бы выше грунта. Это единственное ограничение: русло реки или
   ложе озера сначала продавливаются кистью «водоём», потом заливаются этой.

   erase = true стирает воду в радиусе независимо от рельефа.

   minima передаётся снаружи и считается один раз на мазок: пересчитывать
   минимумы по всей карте на каждый штамп было бы вчетверо дороже самой
   отрисовки. */
function paintWater(water, minima, wn, cr, cc, radiusTiles, level, erase) {
  const q = erase ? 0 : Math.round(level / WATER_QUANT_JS);
  const r0 = Math.max(0, Math.floor(cr - radiusTiles));
  const r1 = Math.min(wn - 1, Math.ceil(cr + radiusTiles));
  const c0 = Math.max(0, Math.floor(cc - radiusTiles));
  const c1 = Math.min(wn - 1, Math.ceil(cc + radiusTiles));
  let changed = 0;
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      if (Math.hypot(c - cc, r - cr) > radiusTiles) continue;
      const k = r * wn + c;
      if (!erase && minima[k] >= level) continue;
      if (water[k] !== q) { water[k] = q; changed++; }
    }
  }

  /* Вторым проходом — полоса запаса под берег (см. waterMargin). Бокс шире
     кисти на тайл: полоса нужна и вокруг тех клеток мазка, что легли на
     самый край. Повторный мазок её не расширит — она строится от воды с
     рельефом ниже уровня, а сами тайлы полосы под это не подходят. */
  if (!erase) {
    const m0 = Math.max(0, r0 - 1), m1 = Math.min(wn - 1, r1 + 1);
    const k0 = Math.max(0, c0 - 1), k1 = Math.min(wn - 1, c1 + 1);
    for (const k of waterMargin(water, minima, wn, q, level, m0, m1, k0, k1)) {
      water[k] = q; changed++;
    }
  }
  return changed;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    tileMinima, floodFrom, waterMargin, fillWaterMargin,
    generateWater, floodWaterBody, paintWater,
    WATER_QUANT_JS,
  };
}
