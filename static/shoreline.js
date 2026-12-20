'use strict';
/* Прибой по кромке водоёмов — shoreline.bin / ShoreLine.xml.

   Что это

   Файл, на который смотрит ключ SHORELINE в .ssl. Имя ничего не значит: в
   r1m1 он называется ShoreLine.xml и это тот же двоичный контейнер ecbnt, что
   и .bin у остальных. Внутри — ломаные по урезу воды, вдоль них движок рисует
   пенную полосу.

   Формат (чанк id 1 контейнера, имя типа SFF):

       uint32            число ломаных
       на каждую:
         uint32          число точек
         float32 x,y,z   точки, по три числа на каждую

   y у всех точек ломаной одинаков и равен уровню её водоёма — тому самому,
   что лежит в water.raw квантами по 0.12. В r1m3 три разных уровня, и в
   shoreline лежат ломаные всех трёх.

   Откуда берётся геометрия

   Точки — это в точности изолиния рельефа на уровне воды, снятая
   марширующими квадратами по сетке displace.bin. Проверено дважды:

     - все точки лежат на линиях сетки 8 юнитов (у каждой либо x, либо z
       кратен восьми) — так ложатся вершины марширующих квадратов;
     - высота рельефа, взятая билинейно в точке, совпадает с y до сотых:
       p10, p50 и p90 отклонения равны нулю на всех картах;
     - точки r1m1 совпали с нашей изолинией на 100%, r3m1 на 98.9%.

   Шаг между соседними точками — 8 юнитов (медиана ровно 8.0), то есть одна
   ячейка рельефа.

   Чего в файле нет

   Прибой нарисован НЕ ВЕЗДЕ. Изолиния уровня воды проходит и там, где воды
   нет вовсе — по любой низине с подходящей высотой; в файле остались только
   куски у настоящей воды, да и то не все. Это авторский выбор, повторить его
   один в один нельзя, поэтому мы кладём прибой по всей кромке нарисованной
   воды, а не угадываем, где художник поленился.

   Направления у ломаных нет: вода оказывается слева в 63% отрезков и справа
   в 37%, причём на r2m1 слева в 100%, а на r2m2 справа в 81%. Значит движку
   всё равно, с какой стороны линии вода. */

const SHORE_SIG = [0x65, 0x63, 0x62, 0x6e, 0x74, 0x2c, 0x74];   // "ecbnt,t"
const SHORE_CHUNK_DATA = 0x00000001;
const SHORE_CHUNK_NAME = 0xf001;
const SHORE_CHUNK_VERSION = 0xf002;
const SHORE_CELL = 8;          // юнитов на ячейку рельефа
const SHORE_TILE = 32;         // юнитов на тайл воды
const SHORE_QUANT = 0.12;      // квант высоты воды

/* Разбор контейнера. Возвращает { lines, versionByte, chunks }.

   versionByte — восьмой байт сигнатуры. У одного и того же файла на разных
   картах он разный (00 у карты `1`, 02 у r4m1, 19 у midwest) и ни на что не
   влияет, но при перезаписи мы сохраняем тот, что был.

   chunks — ВСЕ чанки как есть. Дело в том, что у пяти карт из двенадцати
   рядом с данными прибоя лежит ещё чанк id 2, и что в нём — не разобрано:

     r3m2   90 записей по 4 байта, и это ровно 90 её тайлов воды;
     r1m4   4453 записи, r2m1 348, r2m2 148, r1m3 88 — а вот там ни на тайлы
            воды, ни на ячейки рельефа они не ложатся.

   Раз смысла не знаем — не трогаем: при перезаписи чанк переносится байт в
   байт. Выкидывать его нельзя, вдруг он что-то значит; выдумывать содержимое
   тем более. У r1m1, r4m1, midwest и чистой карты `1` этого чанка нет вовсе,
   и они работают, так что новым картам он не нужен. */
function parseShoreline(buffer) {
  const u8 = new Uint8Array(buffer);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  for (let i = 0; i < 7; i++) {
    if (u8[i] !== SHORE_SIG[i]) throw new Error('не контейнер ecbnt');
  }
  const versionByte = u8[7];
  const count = dv.getUint32(8, true);
  const chunks = [];
  let off = 12, data = null;
  for (let i = 0; i < count; i++) {
    const id = dv.getUint32(off, true);
    const size = dv.getUint32(off + 4, true);
    const pos = dv.getUint32(off + 8, true);
    off += 16;
    chunks.push({ id, bytes: u8.slice(pos, pos + size) });
    if (id === SHORE_CHUNK_DATA) data = { pos, size };
  }
  if (!data) throw new Error('в shoreline нет чанка с данными');

  const lines = [];
  let at = data.pos;
  const n = dv.getUint32(at, true); at += 4;
  for (let i = 0; i < n; i++) {
    const pts = dv.getUint32(at, true); at += 4;
    const line = new Array(pts);
    for (let k = 0; k < pts; k++) {
      line[k] = {
        x: dv.getFloat32(at, true),
        y: dv.getFloat32(at + 4, true),
        z: dv.getFloat32(at + 8, true),
      };
      at += 12;
    }
    lines.push(line);
  }
  return { lines, versionByte, chunks };
}

/** Данные прибоя как payload чанка id 1. */
function shoreData(lines) {
  let size = 4;
  for (const line of lines) size += 4 + line.length * 12;
  const out = new Uint8Array(size);
  const dv = new DataView(out.buffer);
  let at = 0;
  dv.setUint32(at, lines.length, true); at += 4;
  for (const line of lines) {
    dv.setUint32(at, line.length, true); at += 4;
    for (const p of line) {
      dv.setFloat32(at, p.x, true);
      dv.setFloat32(at + 4, p.y, true);
      dv.setFloat32(at + 8, p.z, true);
      at += 12;
    }
  }
  return out;
}

function shoreNameField() {
  const f = new Uint8Array(30);
  'SFF'.split('').forEach((c, i) => { f[i] = c.charCodeAt(0); });
  return f;
}

/* Сборка контейнера.

   old — то, что вернул parseShoreline: из него берутся восьмой байт сигнатуры
   и все прочие чанки, включая неразобранный второй. Без old пишем ту же тройку
   чанков, что лежит в чистой карте `1`. */
function buildShoreline(lines, old) {
  const versionByte = old && old.versionByte !== undefined ? old.versionByte : 0x00;
  const data = shoreData(lines);

  let parts;
  if (old && old.chunks && old.chunks.length) {
    parts = old.chunks.map(ch =>
      ch.id === SHORE_CHUNK_DATA ? { id: ch.id, bytes: data } : ch);
  } else {
    parts = [
      { id: SHORE_CHUNK_DATA, bytes: data },
      { id: SHORE_CHUNK_NAME, bytes: shoreNameField() },
      { id: SHORE_CHUNK_VERSION, bytes: new Uint8Array([1, 0, 0, 0]) },
    ];
  }

  const head = 8 + 4 + 16 * parts.length;
  let total = head;
  for (const p of parts) total += p.bytes.length;

  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  out.set(SHORE_SIG, 0);
  out[7] = versionByte;
  dv.setUint32(8, parts.length, true);

  let at = 12, pos = head;
  for (const p of parts) {
    dv.setUint32(at, p.id, true);
    dv.setUint32(at + 4, p.bytes.length, true);
    dv.setUint32(at + 8, pos, true);
    dv.setUint32(at + 12, 0, true);
    at += 16;
    out.set(p.bytes, pos);
    pos += p.bytes.length;
  }
  return out;
}

// ------------------------------------------------------- изолиния рельефа

/* Ключ точки для сшивания отрезков.

   Округляем до сотых: две соседние клетки считают одну и ту же точку на общем
   ребре независимо, и без округления она разъедется в последнем бите. */
const shoreKey = (x, z) => `${Math.round(x * 100)},${Math.round(z * 100)}`;

/* Марширующие квадраты: отрезки изолинии h == level.

   Неоднозначную клетку (два противоположных угла выше уровня) разрешаем
   всегда одинаково — соединяя левое ребро с нижним и верхнее с правым. Выбор
   произволен, важно лишь, чтобы он был один и тот же в обеих клетках, иначе
   цепочка порвётся.

   box — необязательный прямоугольник ячеек { r0, r1, c0, c1 }, за пределами
   которого изолинию не считаем. Нужен обходу одного водоёма: гонять
   марширующие квадраты по всей карте 1024x1024 ради лужи в двадцать тайлов —
   это полсекунды на клик вместо миллисекунды. Точки остаются в мировых
   координатах, так что сшивание цепочек от урезки не зависит. */
function shoreSegments(h, n, level, box) {
  const segs = [];
  const ip = (x0, z0, v0, x1, z1, v1) => {
    const t = (level - v0) / (v1 - v0);
    return { x: x0 + (x1 - x0) * t, z: z0 + (z1 - z0) * t };
  };
  const br0 = box ? Math.max(0, box.r0) : 0;
  const br1 = box ? Math.min(n - 2, box.r1) : n - 2;
  const bc0 = box ? Math.max(0, box.c0) : 0;
  const bc1 = box ? Math.min(n - 2, box.c1) : n - 2;
  for (let r = br0; r <= br1; r++) {
    const base = r * n;
    for (let c = bc0; c <= bc1; c++) {
      const v0 = h[base + c], v1 = h[base + c + 1];
      const v2 = h[base + n + c + 1], v3 = h[base + n + c];
      const a = v0 > level, b = v1 > level, cc = v2 > level, d = v3 > level;
      if (a === b && b === cc && cc === d) continue;
      const x0 = c * SHORE_CELL, z0 = r * SHORE_CELL;
      const x1 = x0 + SHORE_CELL, z1 = z0 + SHORE_CELL;
      const eb = a !== b ? ip(x0, z0, v0, x1, z0, v1) : null;
      const er = b !== cc ? ip(x1, z0, v1, x1, z1, v2) : null;
      const et = d !== cc ? ip(x0, z1, v3, x1, z1, v2) : null;
      const el = a !== d ? ip(x0, z0, v0, x0, z1, v3) : null;
      const have = [eb, er, et, el].filter(Boolean);
      if (have.length === 2) segs.push([have[0], have[1]]);
      else if (have.length === 4) { segs.push([el, eb]); segs.push([et, er]); }
    }
  }
  return segs;
}

/** Сшивает отрезки в цепочки; замкнутые возвращаются с совпадающими концами. */
function shoreChains(segs) {
  const adj = new Map();
  const add = (k, v) => {
    if (!adj.has(k)) adj.set(k, []);
    adj.get(k).push(v);
  };
  const pt = new Map();
  for (const [a, b] of segs) {
    const ka = shoreKey(a.x, a.z), kb = shoreKey(b.x, b.z);
    pt.set(ka, a); pt.set(kb, b);
    add(ka, kb); add(kb, ka);
  }
  const used = new Set();
  const edge = (a, b) => a < b ? a + '|' + b : b + '|' + a;
  const chains = [];
  for (const [a, b] of segs) {
    const ka = shoreKey(a.x, a.z), kb = shoreKey(b.x, b.z);
    if (used.has(edge(ka, kb))) continue;
    used.add(edge(ka, kb));
    let chain = [ka, kb];
    for (let pass = 0; pass < 2; pass++) {
      for (;;) {
        const end = chain[chain.length - 1];
        let next = null;
        for (const cand of (adj.get(end) || [])) {
          if (!used.has(edge(end, cand))) { next = cand; break; }
        }
        if (next === null) break;
        used.add(edge(end, next));
        chain.push(next);
      }
      chain.reverse();
    }
    chains.push(chain.map(k => pt.get(k)));
  }
  return chains;
}

/** Есть ли в wet тайл воды не дальше ring от точки (x, z). */
function shoreNearWet(x, z, wet, wn, ring) {
  const r = Math.floor(z / SHORE_TILE), c = Math.floor(x / SHORE_TILE);
  for (let dr = -ring; dr <= ring; dr++) {
    for (let dc = -ring; dc <= ring; dc++) {
      const rr = r + dr, cc = c + dc;
      if (rr >= 0 && cc >= 0 && rr < wn && cc < wn && wet.has(rr * wn + cc)) return true;
    }
  }
  return false;
}

/* Оставляет от цепочки изолинии только куски, идущие рядом с тайлами wet, и
   складывает их в out готовыми ломаными на высоте level.

   Изолиния уровня проходит по всей карте — по любой сухой низине подходящей
   высоты, — а прибой нужен только у настоящей воды, отсюда и урезка. */
function shoreClipChain(chain, wet, wn, ring, minPoints, level, out) {
  const closed = chain.length > 2
    && Math.abs(chain[0].x - chain[chain.length - 1].x) < 1e-6
    && Math.abs(chain[0].z - chain[chain.length - 1].z) < 1e-6;
  let run = [];
  const runs = [];
  for (const p of chain) {
    if (shoreNearWet(p.x, p.z, wet, wn, ring)) run.push(p);
    else { if (run.length >= minPoints) runs.push(run); run = []; }
  }
  if (run.length >= minPoints) runs.push(run);

  /* Замкнутый контур, уцелевший целиком, склеиваем обратно в кольцо:
     кусок в начале цепочки и кусок в конце — на самом деле один. */
  if (closed && runs.length > 1
      && runs[0][0] === chain[0]
      && runs[runs.length - 1][runs[runs.length - 1].length - 1] === chain[chain.length - 1]) {
    const tail = runs.pop();
    runs[0] = tail.concat(runs[0].slice(1));
  }
  for (const rr of runs) out.push(rr.map(p => ({ x: p.x, y: level, z: p.z })));
}

/* Прибой по всей нарисованной воде — обход всей карты разом.

   h, n     — рельеф; water, wn — карта воды (кванты по 0.12, ноль = сухо).
   opts.minPoints — короче этого куски выбрасываем (в оригинале есть линии из
   трёх точек, поэтому по умолчанию 3).
   opts.ring — на сколько тайлов воды в стороне от точки ещё считаем «у воды».

   Для каждого уровня, встречающегося в water.raw, берём изолинию рельефа на
   этом уровне и оставляем только те её куски, что идут рядом с настоящей
   водой этого же уровня.

   В редакторе прибой ставится по одному водоёму (traceShorelineBody): обход
   всей карты клал контур на КАЖДЫЙ уровень воды, а когда один и тот же
   водоём перерисовали другим уровнем, в файл ложились обе кромки, одна под
   другой. Эта функция осталась ради проверок формата (tools/check_shoreline.js)
   и кнопки «по всем водоёмам». */
function traceShoreline(h, n, water, wn, opts) {
  const o = opts || {};
  const minPoints = o.minPoints === undefined ? 3 : o.minPoints;
  const ring = o.ring === undefined ? 1 : o.ring;

  const levels = new Map();          // квант -> Set тайлов
  for (let r = 0; r < wn; r++) {
    for (let c = 0; c < wn; c++) {
      const q = water[r * wn + c];
      if (!q) continue;
      if (!levels.has(q)) levels.set(q, new Set());
      levels.get(q).add(r * wn + c);
    }
  }

  const out = [];
  for (const [q, wet] of [...levels.entries()].sort((a, b) => a[0] - b[0])) {
    const level = q * SHORE_QUANT;
    for (const chain of shoreChains(shoreSegments(h, n, level))) {
      shoreClipChain(chain, wet, wn, ring, minPoints, level, out);
    }
  }
  return out;
}

// -------------------------------------------------- отдельный водоём

/* Водоём как связная область тайлов ОДНОГО кванта, от тайла (seedRow, seedCol).

   Связность восьми соседей, потому что полоса запаса под берегом (waterMargin
   в water.js) кладётся по восьми и без диагоналей область распалась бы на
   куски по угловым стыкам.

   Возвращает { q, tiles, box } или null, если ткнули в сухое место. box — в
   тайлах воды, включительно. */
function shoreWaterBody(water, wn, seedRow, seedCol) {
  if (seedRow < 0 || seedCol < 0 || seedRow >= wn || seedCol >= wn) return null;
  const seed = seedRow * wn + seedCol;
  const q = water[seed];
  if (!q) return null;
  const seen = new Uint8Array(wn * wn);
  seen[seed] = 1;
  const stack = [seed];
  const tiles = new Set();
  let r0 = seedRow, r1 = seedRow, c0 = seedCol, c1 = seedCol;
  while (stack.length) {
    const k = stack.pop();
    tiles.add(k);
    const r = (k / wn) | 0, c = k % wn;
    if (r < r0) r0 = r; if (r > r1) r1 = r;
    if (c < c0) c0 = c; if (c > c1) c1 = c;
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        const rr = r + dr, cc = c + dc;
        if (rr < 0 || cc < 0 || rr >= wn || cc >= wn) continue;
        const nb = rr * wn + cc;
        if (seen[nb] || water[nb] !== q) continue;
        seen[nb] = 1; stack.push(nb);
      }
    }
  }
  return { q, tiles, box: { r0, r1, c0, c1 } };
}

/* Прибой по кромке ОДНОГО водоёма — то, что кладёт клик в редакторе.

   Уровень берётся из самого водоёма, а не из ползунка: прибой обязан лежать
   на урезе той воды, по которой щёлкнули. Изолиния считается только в
   окрестности водоёма, поэтому клик отрабатывает мгновенно даже на карте
   1024x1024.

   Возвращает { lines, q, level, tiles } или null, если под курсором сухо. */
function traceShorelineBody(h, n, water, wn, seedRow, seedCol, opts) {
  const body = shoreWaterBody(water, wn, seedRow, seedCol);
  if (!body) return null;
  const o = opts || {};
  const minPoints = o.minPoints === undefined ? 3 : o.minPoints;
  const ring = o.ring === undefined ? 1 : o.ring;
  const level = body.q * SHORE_QUANT;

  // тайл воды это 4 ячейки рельефа; берём с запасом на ring тайлов вокруг
  const per = SHORE_TILE / SHORE_CELL;
  const box = {
    r0: (body.box.r0 - ring) * per - 1, r1: (body.box.r1 + ring + 1) * per + 1,
    c0: (body.box.c0 - ring) * per - 1, c1: (body.box.c1 + ring + 1) * per + 1,
  };

  const lines = [];
  for (const chain of shoreChains(shoreSegments(h, n, level, box))) {
    shoreClipChain(chain, body.tiles, wn, ring, minPoints, level, lines);
  }
  return { lines, q: body.q, level, tiles: body.tiles };
}

/* Насколько ломаная принадлежит водоёму: доля её точек рядом с его тайлами.

   Нужна, чтобы клик по уже обведённому водоёму заменял его прибой, а не
   добавлял второй поверх, и чтобы Ctrl-клик знал, что убирать. Уровень
   сверяем тоже: у двух водоёмов на разных высотах кромки могут идти рядом. */
function shoreLineOnBody(line, body, wn, ring) {
  if (!line.length) return 0;
  if (Math.abs(line[0].y - body.q * SHORE_QUANT) > SHORE_QUANT / 2) return 0;
  const r = ring === undefined ? 1 : ring;
  let hit = 0;
  for (const p of line) if (shoreNearWet(p.x, p.z, body.tiles, wn, r)) hit++;
  return hit / line.length;
}

/* Точки ломаных как множество ключей и доля точек ломаной в таком множестве.

   Нужно, чтобы одна и та же кромка не легла двумя слоями. Случай не
   выдуманный: на r1m3 лужа в восемь тайлов стоит в двух тайлах от озера в
   пятьсот шестьдесят и на том же уровне. Связной области они не образуют,
   то есть это два водоёма, но обводка озера захватывает и кромку лужи —
   отступ у обводки как раз тайл. Клик по луже после клика по озеру положил
   бы те же одиннадцать точек второй раз.

   Ключ — тот же, что у сшивания отрезков: сотые доли юнита. */
function shorePointKeys(lines) {
  const keys = new Set();
  for (const line of lines) for (const p of line) keys.add(shoreKey(p.x, p.z));
  return keys;
}

function shoreCoverFraction(line, keys) {
  if (!line.length) return 0;
  let hit = 0;
  for (const p of line) if (keys.has(shoreKey(p.x, p.z))) hit++;
  return hit / line.length;
}

/* По одному тайлу-затравке на каждый водоём карты — для кнопки «по всем
   водоёмам». Обход тот же, что у shoreWaterBody, только сразу по всей карте. */
function shoreBodySeeds(water, wn) {
  const seen = new Uint8Array(wn * wn);
  const seeds = [];
  for (let start = 0; start < wn * wn; start++) {
    if (seen[start] || !water[start]) continue;
    const q = water[start];
    seen[start] = 1;
    const stack = [start];
    while (stack.length) {
      const k = stack.pop();
      const r = (k / wn) | 0, c = k % wn;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const rr = r + dr, cc = c + dc;
          if (rr < 0 || cc < 0 || rr >= wn || cc >= wn) continue;
          const nb = rr * wn + cc;
          if (seen[nb] || water[nb] !== q) continue;
          seen[nb] = 1; stack.push(nb);
        }
      }
    }
    seeds.push({ r: (start / wn) | 0, c: start % wn, q });
  }
  return seeds;
}

/** Сколько точек всего — для отчёта в интерфейсе. */
function shorePointCount(lines) {
  return lines.reduce((s, l) => s + l.length, 0);
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    parseShoreline, buildShoreline, shoreSegments, shoreChains,
    traceShoreline, traceShorelineBody, shoreWaterBody, shoreBodySeeds,
    shoreLineOnBody, shorePointKeys, shoreCoverFraction,
    shorePointCount, SHORE_QUANT, SHORE_TILE,
  };
}
