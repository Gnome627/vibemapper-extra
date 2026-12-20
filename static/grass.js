'use strict';
/* Растительность — grass.xml.

   Что это

   Несмотря на расширение, это двоичный контейнер ecbnt, тот же, что у
   level.tile и прибоя. Внутри — все кустики травы карты поимённо: модель,
   положение, размер и поворот каждого. На r2m1 их 300 тысяч, отсюда и
   одиннадцать мегабайт.

   Формат

       чанк id 1      uint32 моделей, uint32 ячеек
       чанк id 2      пути моделей, каждый оканчивается нулём
       чанк id 3      сами кустики, по ячейкам
       чанк 0xf001    имя типа: "Grass" в поле из 30 байт
       чанк 0xf002    версия: 2 у всех игровых карт

   Чанк с данными — список ячеек подряд, ячейки идут по возрастанию номера:

       uint32 номер ячейки
       uint32 сколько дальше подгрупп
       uint32 всегда ноль (на 3674 ячейках r1m1 ни одного исключения)
       на каждую подгруппу:
         uint32 индекс модели в списке из чанка 2
         uint32 сколько дальше кустиков
         на каждый кустик 24 байта:
           float32 x, y, z     мировые координаты
           float32 размер
           float32 rx, rz      направление, вектор единичной длины

   Разбор сходится ровно: на всех картах последний кустик кончается на
   последнем байте чанка, а число ячеек совпадает с тем, что записано в
   чанке 1.

   Ячейка — 32 юнита, ровно тайл ландшафта. Номер = row * 256 + col, где
   row = z/32, col = x/32. Двести пятьдесят шесть — константа, а не сторона
   сетки: у четырёхкилометровых карт занята только половина строки, но шаг
   всё равно 256. Проверено перебором на пяти картах — любой другой шаг
   разводит координаты кустиков с их ячейкой — и потом на всех полутора
   миллионах: сошлось у всех, кроме 284 кустиков r2m1, уехавших от своей
   ячейки на 11-16 юнитов.

   y — это высота рельефа в точке. Медиана разности с билинейной выборкой
   displace.bin равна 0.000 на всех картах. То есть после лепки рельефа
   растительность обязана пересчитываться, иначе трава повиснет в воздухе
   или уедет под землю.

   Размер — равномерный 0.75..1.0 с редким хвостом вверх: p1 0.75, медиана
   0.88, p90 0.98 на r4m1, r3m1 и r1m4. У r1m1 87% кустиков имеют ровно
   1.0 — карта делалась раньше остальных.

   Поворот — единичный вектор (|v| = 1.00000 у всех 300 тысяч), то есть
   случайный рыск.

   Версия 1

   У отладочной карты pl в чанке 0xf002 стоит 1, и кустик там занимает
   20 байт — без размера. Читаем и такие, и пишем обратно тем же размером;
   игровые карты все версии 2.

   Где авторы ставили траву

   По тайлу под ячейкой (доля ячеек этого тайла, где есть трава):

       карта   трава   земля   камень  песок   вода
       r1m1    69%     19%     2%      —       0%
       r1m2    64%     39%     2%      —       0%
       r2m2    72%     41%     38%     —       0%
       r4m1    93%     0%      1%      11%     —
       r1m4    69%     18%     11%     —       0%

   На воде травы нет: 12 кустиков на полтора миллиона, и все двенадцать —
   в r2m1, среди тех самых уехавших. Всё остальное — вопрос меры, и мера у
   авторов такая: трава сплошь, земля местами, камень редко.

   Ставили пятнами: у ячейки с травой соседняя тоже с травой в 81-92%
   случаев, при случайной раскладке было бы 8-52%. Пятна крупные —
   на r1m4 самое большое 5724 ячейки, одиночек всего шесть.

   Модель зависит от тайла и от набора карты — region1, region3, region4.
   Своей папки у region2 нет, карты r2m1 и r2m2 берут модели region1.
   Замер по всем картам сразу (доля кустиков этой модели по тайлам):

       region1\dry_grass       трава 55%  земля 35%  камень 6%
       region1\sedge_grass     трава 88%  земля 8%
       region1\kust_grass      трава 56%  земля 34%  камень 7%
       region1\tomato_grass    земля 78%  трава 21%
       region1\spud_grass      земля 62%  трава 36%
       region1\swampburdock    болото 83% трава 11%
       region3\t_sedgegrass2   трава 49%  камень 37% земля 11%
       region3\t_ferngrass     камень 53% трава 37%  земля 9%
       region4\d_sand_kust     песок 93%  камень 2%  трава 2%
       region4\d_grasssand_1   песок 93%  камень 3%
       region4\d_fgrass        трава 96%  песок 3%
       region4\d_ruins         техноген 93% песок 5%

   Расширение .sam

   В путях стоит .sam, а на диске лежат .gam — файлов .sam нет ни одного.
   Значит движок расширение подменяет. Так написаны ВСЕ карты, включая
   заставку главного меню, где трава заведомо рисуется, поэтому и мы пишем
   .sam, а не пытаемся угадать. */

const GRASS_SIG = [0x65, 0x63, 0x62, 0x6e, 0x74, 0x2c, 0x74];   // "ecbnt,t"
const GRASS_CHUNK_HEAD = 1;
const GRASS_CHUNK_MODELS = 2;
const GRASS_CHUNK_DATA = 3;
const GRASS_CHUNK_NAME = 0xf001;
const GRASS_CHUNK_VERSION = 0xf002;
const GRASS_CELL = 32;       // юнитов мира на ячейку растительности
const GRASS_STRIDE = 256;    // ячеек в строке; константа формата, не сторона карты

/* Разбор. Возвращает { models, cells, version, versionByte, chunks }.

   cells — [{ cell, subs: [{ model, items: [{x,y,z,scale,rx,rz}] }] }] в том
   же порядке, что в файле. chunks — все чанки как есть, чтобы при
   перезаписи уцелело то, чего мы не трогаем. */
function parseGrass(buffer) {
  const u8 = new Uint8Array(buffer);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  for (let i = 0; i < 7; i++) {
    if (u8[i] !== GRASS_SIG[i]) throw new Error('grass.xml: не контейнер ecbnt');
  }
  const versionByte = u8[7];
  const count = dv.getUint32(8, true);
  const chunks = [];
  const at = {};
  let off = 12;
  for (let i = 0; i < count; i++) {
    const id = dv.getUint32(off, true);
    const size = dv.getUint32(off + 4, true);
    const pos = dv.getUint32(off + 8, true);
    off += 16;
    chunks.push({ id, bytes: u8.slice(pos, pos + size) });
    at[id] = { pos, size };
  }
  if (!at[GRASS_CHUNK_DATA]) throw new Error('grass.xml: нет чанка с растительностью');

  let version = 2;
  if (at[GRASS_CHUNK_VERSION] && at[GRASS_CHUNK_VERSION].size >= 4) {
    version = dv.getUint32(at[GRASS_CHUNK_VERSION].pos, true);
  }
  const recSize = version === 1 ? 20 : 24;

  const models = [];
  if (at[GRASS_CHUNK_MODELS] && at[GRASS_CHUNK_MODELS].size) {
    const m = at[GRASS_CHUNK_MODELS];
    let s = '';
    for (let i = m.pos; i < m.pos + m.size; i++) {
      if (u8[i] === 0) { if (s) models.push(s); s = ''; continue; }
      s += String.fromCharCode(u8[i]);
    }
    if (s) models.push(s);
  }

  const cells = [];
  const end = at[GRASS_CHUNK_DATA].pos + at[GRASS_CHUNK_DATA].size;
  let p = at[GRASS_CHUNK_DATA].pos;
  while (p + 12 <= end) {
    const cell = dv.getUint32(p, true);
    const nsub = dv.getUint32(p + 4, true);
    const tail = dv.getUint32(p + 8, true);
    p += 12;
    const subs = [];
    for (let i = 0; i < nsub; i++) {
      const model = dv.getUint32(p, true);
      const cnt = dv.getUint32(p + 4, true);
      p += 8;
      const items = new Array(cnt);
      for (let k = 0; k < cnt; k++) {
        const o = p + k * recSize;
        items[k] = version === 1
          ? { x: dv.getFloat32(o, true), y: dv.getFloat32(o + 4, true),
              z: dv.getFloat32(o + 8, true), scale: 1,
              rx: dv.getFloat32(o + 12, true), rz: dv.getFloat32(o + 16, true) }
          : { x: dv.getFloat32(o, true), y: dv.getFloat32(o + 4, true),
              z: dv.getFloat32(o + 8, true), scale: dv.getFloat32(o + 12, true),
              rx: dv.getFloat32(o + 16, true), rz: dv.getFloat32(o + 20, true) };
      }
      p += cnt * recSize;
      subs.push({ model, items });
    }
    cells.push({ cell, subs, tail });
  }
  if (p !== end) throw new Error('grass.xml: данные не сошлись с размером чанка');
  return { models, cells, version, versionByte, chunks };
}

/** Сколько всего кустиков. */
function grassCount(cells) {
  let n = 0;
  for (const c of cells) for (const s of c.subs) n += s.items.length;
  return n;
}

function grassNameField() {
  const f = new Uint8Array(30);
  'Grass'.split('').forEach((c, i) => { f[i] = c.charCodeAt(0); });
  return f;
}

function grassModelsChunk(models) {
  let size = 0;
  for (const m of models) size += m.length + 1;
  const out = new Uint8Array(size);
  let at = 0;
  for (const m of models) {
    for (let i = 0; i < m.length; i++) out[at++] = m.charCodeAt(i) & 0xff;
    out[at++] = 0;
  }
  return out;
}

function grassDataChunk(cells, version) {
  const recSize = version === 1 ? 20 : 24;
  let size = 0;
  for (const c of cells) {
    size += 12;
    for (const s of c.subs) size += 8 + s.items.length * recSize;
  }
  const out = new Uint8Array(size);
  const dv = new DataView(out.buffer);
  let at = 0;
  for (const c of cells) {
    dv.setUint32(at, c.cell, true);
    dv.setUint32(at + 4, c.subs.length, true);
    dv.setUint32(at + 8, c.tail === undefined ? 0 : c.tail, true);
    at += 12;
    for (const s of c.subs) {
      dv.setUint32(at, s.model, true);
      dv.setUint32(at + 4, s.items.length, true);
      at += 8;
      for (const it of s.items) {
        dv.setFloat32(at, it.x, true);
        dv.setFloat32(at + 4, it.y, true);
        dv.setFloat32(at + 8, it.z, true);
        if (version === 1) {
          dv.setFloat32(at + 12, it.rx, true);
          dv.setFloat32(at + 16, it.rz, true);
        } else {
          dv.setFloat32(at + 12, it.scale, true);
          dv.setFloat32(at + 16, it.rx, true);
          dv.setFloat32(at + 20, it.rz, true);
        }
        at += recSize;
      }
    }
  }
  return out;
}

/* Сборка контейнера.

   old — то, что вернул parseGrass: из него берутся восьмой байт сигнатуры,
   версия и порядок чанков. Без old пишем ту же пятёрку чанков в том же
   порядке, что лежит в чистой карте `1`. */
function buildGrass(models, cells, old) {
  const version = old && old.version ? old.version : 2;
  const versionByte = old && old.versionByte !== undefined ? old.versionByte : 0x00;
  const made = {
    [GRASS_CHUNK_HEAD]: (() => {
      const b = new Uint8Array(8);
      const dv = new DataView(b.buffer);
      dv.setUint32(0, models.length, true);
      dv.setUint32(4, cells.length, true);
      return b;
    })(),
    [GRASS_CHUNK_MODELS]: grassModelsChunk(models),
    [GRASS_CHUNK_DATA]: grassDataChunk(cells, version),
  };

  let parts;
  if (old && old.chunks && old.chunks.length) {
    parts = old.chunks.map(ch => (made[ch.id] ? { id: ch.id, bytes: made[ch.id] } : ch));
  } else {
    parts = [
      { id: GRASS_CHUNK_HEAD, bytes: made[GRASS_CHUNK_HEAD] },
      { id: GRASS_CHUNK_MODELS, bytes: made[GRASS_CHUNK_MODELS] },
      { id: GRASS_CHUNK_DATA, bytes: made[GRASS_CHUNK_DATA] },
      { id: GRASS_CHUNK_NAME, bytes: grassNameField() },
      { id: GRASS_CHUNK_VERSION, bytes: new Uint8Array([version, 0, 0, 0]) },
    ];
  }

  const head = 8 + 4 + 16 * parts.length;
  let total = head;
  for (const p of parts) total += p.bytes.length;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  out.set(GRASS_SIG, 0);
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

/** Пустая растительность — байт в байт как в чистой карте `1`. */
function blankGrass() {
  return buildGrass([], [], null);
}

// ------------------------------------------------------------ генерация

/* Насколько охотно группа тайлов принимает траву.

   Числа — сглаженные доли ячеек с травой из замера по оригиналам (см.
   шапку). Вода ноль жёстко: под водой травы нет ни на одной карте. */
const GRASS_WEIGHT = {
  grass: 1, swamp: 0.30, ground: 0.18, sand: 0.15, tech: 0.04,
  rock: 0.03, snow: 0, water: 0,
};

/* Наборы моделей по регионам. Пути взяты дословно из оригинальных карт —
   выдумывать имена нельзя, .sam на диске нет, и проверить существование
   файла мы не можем.

   Веса внутри группы — из замера «доля кустиков этой модели по тайлам».
   Своей папки у region2 нет: r2m1 и r2m2 берут region1, так и делаем. */
const GRASS_SETS = {
  region1: {
    grass: [['region1\\sedge_grass', 0.50], ['region1\\dry_grass', 0.26],
            ['region1\\kust_grass', 0.08], ['region1\\spud_grass', 0.08],
            ['region1\\tomato_grass', 0.08]],
    ground: [['region1\\dry_grass', 0.50], ['region1\\tomato_grass', 0.20],
             ['region1\\spud_grass', 0.15], ['region1\\kust_grass', 0.15]],
    rock: [['region1\\dry_grass', 0.70], ['region1\\kust_grass', 0.30]],
    sand: [['region1\\dry_grass', 0.70], ['region1\\kust_grass', 0.30]],
    swamp: [['region1\\swampburdock', 0.70], ['region1\\dry_grass', 0.30]],
    tech: [['region1\\kust_grass', 0.60], ['region1\\dry_grass', 0.40]],
  },
  region3: {
    grass: [['region3\\t_sedgegrass2', 0.55], ['region3\\t_sedgegrass', 0.25],
            ['region3\\t_ferngrass', 0.20]],
    ground: [['region3\\t_sedgegrass2', 0.50], ['region3\\t_ferngrass', 0.30],
             ['region3\\t_liangrass', 0.20]],
    rock: [['region3\\t_ferngrass', 0.40], ['region3\\t_sedgegrass2', 0.40],
           ['region3\\t_liangrass', 0.20]],
    sand: [['region3\\t_sedgegrass', 0.60], ['region3\\t_tech_dribs_1', 0.40]],
    swamp: [['region3\\t_swampgrass', 0.60], ['region3\\t_swampfern', 0.40]],
    tech: [['region3\\t_tech_dribs_1', 1.0]],
  },
  region4: {
    grass: [['region4\\d_fgrass', 0.40], ['region4\\d_grass_1', 0.35],
            ['region4\\d_kust', 0.15], ['region4\\d_grass_2', 0.10]],
    ground: [['region4\\d_grass_1', 0.50], ['region4\\d_grasssand_1', 0.50]],
    rock: [['region4\\d_grasssand_3', 0.60], ['region4\\d_tech_kust', 0.40]],
    sand: [['region4\\d_sand_kust', 0.45], ['region4\\d_grasssand_1', 0.35],
           ['region4\\d_grasssand_2', 0.20]],
    swamp: [['region4\\d_grass_1', 1.0]],
    tech: [['region4\\d_ruins', 0.50], ['region4\\d_tech_kust', 0.50]],
  },
};

/** Набор моделей карты: у region2 своих нет, берём region1. */
function grassSetFor(region) {
  return GRASS_SETS[region] || GRASS_SETS.region1;
}

/* Размер и частота скоплений.

   Три захода. Первый сыпал по 3-10 кустиков в радиусе 11 юнитов и читался
   не кучками, а ровной крупой по всей карте. Второй раздул скопление до
   34 юнитов — кустики внутри разъехались, и вышло пятнами с прорехами
   между ними. Сейчас скопление плотное (радиус 15 юнитов, кустик от
   кустика в среднем метрах в шести), а самих скоплений вдвое больше. */
const GRASS_MAX_CHANCE = 0.5;   // доля ячеек под скоплениями при ползунке 100
const GRASS_CLUMP_MIN = 6;      // кустиков в скоплении
const GRASS_CLUMP_MAX = 20;
const GRASS_CLUMP_R = 15;       // юнитов: радиус скопления, полклетки тайла

/* Отступ от дороги.

   Авторы траву от дороги отодвигали. Замер по пяти картам: доля кустиков
   ближе восьми юнитов к оси дороги 0.04-1.2%, а у случайных точек в тех же
   ячейках 1.1-5.1% — то есть в 3-25 раз реже. К 24-32 юнитам кривые
   сходятся, отступа больше нет.

   Отсюда правило: ближе GRASS_ROAD_CLEAR не ставим вовсе, дальше и до
   GRASS_ROAD_FADE ставим тем охотнее, чем дальше. Обрывы (AsCliff) дорогами
   не считаются — вдоль них трава растёт как везде. */
const GRASS_ROAD_CLEAR = 10;
const GRASS_ROAD_FADE = 22;

/* Отрезки дорог в сетке 64 юнита: перебирать тысячи отрезков на каждый
   кустик нельзя, а так на проверку приходится десяток. */
function grassRoadIndex(segments) {
  const CELL = 64;
  const grid = new Map();
  for (let k = 0; k < segments.length; k++) {
    const s = segments[k];
    const x0 = Math.min(s[0], s[2]) - GRASS_ROAD_FADE;
    const x1 = Math.max(s[0], s[2]) + GRASS_ROAD_FADE;
    const z0 = Math.min(s[1], s[3]) - GRASS_ROAD_FADE;
    const z1 = Math.max(s[1], s[3]) + GRASS_ROAD_FADE;
    for (let cz = Math.floor(z0 / CELL); cz <= Math.floor(z1 / CELL); cz++) {
      for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++) {
        const key = cz * 100000 + cx;
        let list = grid.get(key);
        if (!list) { list = []; grid.set(key, list); }
        list.push(k);
      }
    }
  }
  return { grid, segments, cell: CELL };
}

/** Расстояние от точки до ближайшей дороги; большое число — дорог рядом нет. */
function grassRoadDistance(idx, x, z) {
  if (!idx) return 1e9;
  const cx = Math.floor(x / idx.cell), cz = Math.floor(z / idx.cell);
  const list = idx.grid.get(cz * 100000 + cx);
  if (!list) return 1e9;
  let best = 1e9;
  for (const k of list) {
    const s = idx.segments[k];
    const vx = s[2] - s[0], vz = s[3] - s[1];
    const len2 = vx * vx + vz * vz;
    let t = len2 > 0 ? ((x - s[0]) * vx + (z - s[1]) * vz) / len2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const d = Math.hypot(x - (s[0] + vx * t), z - (s[1] + vz * t));
    if (d < best) best = d;
  }
  return best;
}

function grassHash(x, y, seed) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263)
        ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

/** Мелкий детерминированный генератор: из одного числа — поток значений. */
function grassRng(a) {
  let s = (a * 4294967296) >>> 0;
  return function () {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function grassPick(list, u) {
  let sum = 0;
  for (const e of list) sum += e[1];
  let acc = 0;
  for (const e of list) { acc += e[1] / sum; if (u <= acc) return e[0]; }
  return list[list.length - 1][0];
}

/* Расстановка растительности скоплениями.

   Идём по ячейкам тайлов — это та же сетка, что и у самой растительности,
   32 юнита. В ячейке с подходящим тайлом с вероятностью amount * вес
   заводим скопление: точка внутри ячейки и вокруг неё несколько кустиков.
   Кустик может уехать в соседнюю ячейку, и это правильно — у настоящего
   куста травы нет причин уважать границу тайла; в файл он тогда попадёт в
   ту ячейку, где оказался.

   Отказываем кустику, если он попал на воду (тайл воды или уровень
   water.raw выше рельефа в точке) или на тайл, которому трава не положена.

   opts: { amount 0..1, seed, region, groupOf(row, col),
           roadSegments: [[x0,z0,x1,z1], ...] — где дороги, туда не ставим }. */
function generateGrass(tiles, h, n, water, wn, opts) {
  const o = opts || {};
  const amount = o.amount === undefined ? 0.4 : o.amount;
  const seed = o.seed || 1;
  const set = grassSetFor(o.region);
  const groupOf = o.groupOf;
  const side = tiles.side;
  const world = n * 8;

  const modelIndex = new Map();
  const models = [];
  const useModel = name => {
    const file = 'data\\models\\grass\\' + name + '.sam';
    if (!modelIndex.has(file)) { modelIndex.set(file, models.length); models.push(file); }
    return modelIndex.get(file);
  };

  const heightAt = (x, z) => {
    const cx = Math.min(Math.max(x / 8, 0), n - 1.001);
    const cz = Math.min(Math.max(z / 8, 0), n - 1.001);
    const c0 = cx | 0, r0 = cz | 0;
    const fc = cx - c0, fr = cz - r0;
    const c1 = Math.min(c0 + 1, n - 1), r1 = Math.min(r0 + 1, n - 1);
    return h[r0 * n + c0] * (1 - fr) * (1 - fc) + h[r0 * n + c1] * (1 - fr) * fc
         + h[r1 * n + c0] * fr * (1 - fc) + h[r1 * n + c1] * fr * fc;
  };

  /* Вес каждой ячейки и вес её окрестности. Скопления заводим по смеси
     того и другого: одинокая травяная ячейка среди камня получает траву
     втрое реже, чем такая же посреди луга, — так пятна и собираются в
     пятна, а не рассыпаются крупой. */
  const wgt = new Float32Array(side * side);
  for (let r = 0; r < side; r++) {
    for (let c = 0; c < side; c++) wgt[r * side + c] = GRASS_WEIGHT[groupOf(r, c)] || 0;
  }
  const near = (r, c) => {
    let sum = 0, k = 0;
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        const rr = r + dr, cc = c + dc;
        if (rr < 0 || cc < 0 || rr >= side || cc >= side) continue;
        sum += wgt[rr * side + cc]; k++;
      }
    }
    return k ? sum / k : 0;
  };

  const roads = o.roadSegments && o.roadSegments.length
    ? grassRoadIndex(o.roadSegments) : null;

  const byCell = new Map();
  let placed = 0, clumps = 0, onRoad = 0;

  for (let r = 0; r < side; r++) {
    for (let c = 0; c < side; c++) {
      const w = wgt[r * side + c];
      if (w <= 0) continue;
      const chance = amount * GRASS_MAX_CHANCE * (0.3 * w + 0.7 * near(r, c));
      if (grassHash(c, r, seed) > chance) continue;
      clumps++;

      const rnd = grassRng(grassHash(c, r, seed ^ 0x5f3a));
      const cx = (c + rnd()) * GRASS_CELL;
      const cz = (r + rnd()) * GRASS_CELL;
      const k = GRASS_CLUMP_MIN
        + Math.floor(rnd() * (GRASS_CLUMP_MAX - GRASS_CLUMP_MIN + 1));

      for (let i = 0; i < k; i++) {
        /* Радиус берём как rnd^0.7: чуть гуще к середине, чем при
           равномерном заполнении круга, — это и есть «кучка». */
        const ang = rnd() * Math.PI * 2;
        const rad = GRASS_CLUMP_R * Math.pow(rnd(), 0.7);
        const x = cx + Math.cos(ang) * rad;
        const z = cz + Math.sin(ang) * rad;
        if (x < 0 || z < 0 || x >= world || z >= world) continue;

        const tr = Math.min(side - 1, (z / GRASS_CELL) | 0);
        const tc = Math.min(side - 1, (x / GRASS_CELL) | 0);
        const g = groupOf(tr, tc);
        if (!(GRASS_WEIGHT[g] > 0)) continue;

        const y = heightAt(x, z);
        if (water && wn === side && water[tr * wn + tc] * 0.12 > y) continue;

        if (roads) {
          const d = grassRoadDistance(roads, x, z);
          if (d < GRASS_ROAD_CLEAR) { onRoad++; continue; }
          if (d < GRASS_ROAD_FADE
              && rnd() > (d - GRASS_ROAD_CLEAR) / (GRASS_ROAD_FADE - GRASS_ROAD_CLEAR)) {
            onRoad++; continue;
          }
        }

        const list = set[g] || set.grass;
        const mdl = useModel(grassPick(list, rnd()));
        const cell = tr * GRASS_STRIDE + tc;
        let subs = byCell.get(cell);
        if (!subs) { subs = new Map(); byCell.set(cell, subs); }
        let items = subs.get(mdl);
        if (!items) { items = []; subs.set(mdl, items); }
        const yaw = rnd() * Math.PI * 2;
        items.push({
          x, y, z,
          scale: 0.75 + rnd() * 0.25,
          rx: Math.cos(yaw), rz: Math.sin(yaw),
        });
        placed++;
      }
    }
  }

  const cells = [...byCell.keys()].sort((a, b) => a - b).map(cell => ({
    cell,
    tail: 0,
    subs: [...byCell.get(cell).keys()].sort((a, b) => a - b)
      .map(model => ({ model, items: byCell.get(cell).get(model) })),
  }));
  return { models, cells, clumps, placed, onRoad };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    parseGrass, buildGrass, blankGrass, grassCount, generateGrass,
    grassSetFor, grassRoadIndex, grassRoadDistance,
    GRASS_WEIGHT, GRASS_SETS, GRASS_CELL, GRASS_STRIDE,
    GRASS_ROAD_CLEAR, GRASS_ROAD_FADE,
  };
}
