'use strict';
/* Генератор лайтмапов — диффузных текстур ландшафта с запечёнными тенями.

   Что это такое в игре: четыре текстуры 1024x1024 DXT1 на карту, по одной на
   рассвет, день, закат и ночь. Покрытие у всех четырёх ОДНО И ТО ЖЕ (те же
   реки, поля, дороги), различаются только тени и цвет освещения — проверено
   на оригинальных картах.

   Отсюда устройство генератора:

     1. Базовое альбедо строится один раз из климата и рельефа.
     2. Каждое время суток = альбедо * (ambient + diffuse * N·L * тень).

   Направление солнца берётся из <map>.ssl, цвета освещения — из
   data/weather.xml по имени погоды из weatherdetail.xml карты.

   Ориентация: лайтмап хранится СЕВЕРОМ ВВЕРХ, то есть перевёрнут по вертикали
   относительно displace.bin. Установлено корреляцией яркости оригинальных
   текстур с освещённостью рельефа: 0.68 против 0.04 у ближайшего варианта. */

const TEX_CELL = 8;

// ------------------------------------------------------- солнце из .ssl

/* Направление солнца по SUN_AZIMUTH и одной из SUN_*_ASCENTION.

   ASCENTION — угол вдоль дуги солнца, считая от горизонта. Значение больше 90
   означает, что солнце перевалило зенит и светит с другой стороны: высота
   становится 180-A, азимут разворачивается на 180 градусов.

   Иначе SUN_SET_ASCENTION=127 не имел бы смысла как высота. Проверено
   подбором по оригинальным текстурам: на r1m1 закат дал азимут 220° при
   SUN_AZIMUTH=45, на r1m3 — ровно 225°, то есть 45+180. */
function sunDirection(azimuthDeg, ascentionDeg) {
  let az = azimuthDeg, alt = ascentionDeg;
  if (alt > 90) { alt = 180 - alt; az = az + 180; }
  az = ((az % 360) + 360) % 360;
  alt = Math.max(1, Math.min(89, alt));
  const a = az * Math.PI / 180, e = alt * Math.PI / 180;
  // x — восток, y — север (+Z мира), z — вверх
  return {
    az, alt,
    x: Math.cos(e) * Math.sin(a),
    y: Math.cos(e) * Math.cos(a),
    z: Math.sin(e),
  };
}

// ----------------------------------------------------------- шум

function thash(x, y, seed) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263)
        ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}
const tsmooth = t => t * t * t * (t * (t * 6 - 15) + 10);
function tnoise(x, y, seed) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const u = tsmooth(x - xi), v = tsmooth(y - yi);
  const a = thash(xi, yi, seed), b = thash(xi + 1, yi, seed);
  const c = thash(xi, yi + 1, seed), d = thash(xi + 1, yi + 1, seed);
  const t = a + (b - a) * u;
  return t + ((c + (d - c) * u) - t) * v;
}
function tfbm(x, y, seed, oct) {
  let s = 0, amp = 1, norm = 0, px = x, py = y;
  const C = Math.cos(0.54), S = Math.sin(0.54);
  for (let i = 0; i < oct; i++) {
    s += tnoise(px, py, seed + i * 137) * amp;
    norm += amp; amp *= 0.5;
    const nx = (px * C - py * S) * 2.03;
    py = (px * S + py * C) * 2.03; px = nx;
  }
  return s / norm;
}

// -------------------------------------------------------- климат

/* Палитра биома по температуре и влажности.

   Раскладка как у классической диаграммы Уиттекера: по одной оси тепло,
   по другой влага. Углы — пустыня, степь, тайга, снег, луга, лес.

   У каждого биома четыре цвета:

     ground  голая земля БЕЗ травы — коричневая, без зелени вообще;
     lush    трава;
     rock    камень, заметно темнее голой земли (примерно 0.72 по яркости) —
             именно это делает склоны тёмными, как в оригинале.

   Песчаной каймы по берегу здесь нет намеренно: замер оригинала показал,
   что у самой воды он не светлее, а темнее суши (R131 против R148 в
   полосе 1-4 юнита над урезом).

   ground намеренно не зеленоватый: разница между ним и lush и есть то самое
   «где-то земля, где-то трава». Раньше они отличались слабо, и карта
   выходила однотонной. */
const BIOMES = {
  desert:   { ground: [206, 178, 124], lush: [168, 152, 98],  rock: [138, 116, 88] },
  steppe:   { ground: [192, 172, 124], lush: [134, 140, 76],  rock: [124, 112, 92] },
  savanna:  { ground: [202, 178, 122], lush: [140, 142, 72],  rock: [132, 114, 88] },
  meadow:   { ground: [172, 154, 114], lush: [82, 120, 56],   rock: [116, 112, 100] },
  forest:   { ground: [154, 136, 102], lush: [52, 88, 46],    rock: [104, 102, 94] },
  jungle:   { ground: [142, 122, 90],  lush: [36, 80, 40],    rock: [92, 94, 86] },
  tundra:   { ground: [162, 154, 132], lush: [110, 120, 94],  rock: [112, 110, 106] },
  taiga:    { ground: [150, 138, 112], lush: [60, 86, 60],    rock: [104, 106, 104] },
  snow:     { ground: [232, 236, 242], lush: [190, 200, 208], rock: [126, 128, 134] },
};

const lerp3 = (a, b, t) => [
  a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t,
];

/* Смешивает четыре угла диаграммы. temp и hum в 0..1. */
function biomePalette(temp, hum) {
  const cold = temp < 0.5, wetSide = hum;
  // холодная половина: тундра -> тайга -> снег при высокой влажности
  const coldDry = BIOMES.tundra, coldWet = temp < 0.22 ? BIOMES.snow : BIOMES.taiga;
  const warmDry = temp > 0.75 ? BIOMES.desert : BIOMES.steppe;
  const warmWet = temp > 0.75 ? BIOMES.jungle : (temp > 0.55 ? BIOMES.forest : BIOMES.meadow);
  void cold;
  const t = Math.max(0, Math.min(1, (temp - 0.15) / 0.7));
  const dry = lerp3(coldDry.ground, warmDry.ground, t);
  const wet = lerp3(coldWet.ground, warmWet.ground, t);
  const rock = lerp3(coldDry.rock, warmDry.rock, t);
  const lushDry = lerp3(coldDry.lush, warmDry.lush, t);
  const lushWet = lerp3(coldWet.lush, warmWet.lush, t);
  return {
    ground: lerp3(dry, wet, wetSide),
    lush: lerp3(lushDry, lushWet, wetSide),
    rock,
    snowLine: temp < 0.35 ? 0.55 + temp : 2.0,   // выше 1 — снега нет
  };
}

/* Оттенок дна под водой: не заливка, а лёгкий сдвиг цвета земли.

   Оригинал воду не красит вовсе, поэтому это только чуть более холодный
   вариант того же грунта — холодная вода уводит в синеву сильнее тёплой. */
function waterTint(temp) {
  return lerp3([0.92, 0.98, 1.10], [0.95, 1.00, 1.04], temp);
}

// ------------------------------------------------------ альбедо

const clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : v;
const sstep = t => t * t * (3 - 2 * t);

/* Высота в произвольной дробной точке сетки, билинейно.

   Нужно потому, что текстура всегда 1024, а сетка рельефа 512 у четырёхкилометровых
   карт. Если брать ближайшую ячейку, каждая превращается в квадрат 2x2 пикселя
   и вся картинка выходит рубленой — у оригинала такого нет. */
function heightAt(h, n, r, c) {
  if (r < 0) r = 0; else if (r > n - 1) r = n - 1;
  if (c < 0) c = 0; else if (c > n - 1) c = n - 1;
  const r0 = r | 0, c0 = c | 0;
  const r1 = r0 + 1 < n ? r0 + 1 : r0, c1 = c0 + 1 < n ? c0 + 1 : c0;
  const fr = r - r0, fc = c - c0;
  const a = h[r0 * n + c0], b = h[r0 * n + c1];
  const d = h[r1 * n + c0], e = h[r1 * n + c1];
  const top = a + (b - a) * fc, bot = d + (e - d) * fc;
  return top + (bot - top) * fr;
}

/* Уклон в градусах и составляющие градиента в той же точке.

   Стенсиль в целую ячейку в каждую сторону: у билинейной интерполяции
   производная внутри ячейки постоянна, и на более узком шаге уклон
   получился бы ступенчатым. */
function gradAt(h, n, r, c) {
  const gx = (heightAt(h, n, r, c + 1) - heightAt(h, n, r, c - 1)) / (2 * TEX_CELL);
  const gy = (heightAt(h, n, r + 1, c) - heightAt(h, n, r - 1, c)) / (2 * TEX_CELL);
  return { gx, gy, slope: Math.atan(Math.hypot(gx, gy)) * 180 / Math.PI };
}

/** Билинейная выборка из карты теней, чтобы тень не была квадратами. */
function shadowAt(sh, n, r, c) {
  if (r < 0) r = 0; else if (r > n - 1) r = n - 1;
  if (c < 0) c = 0; else if (c > n - 1) c = n - 1;
  const r0 = r | 0, c0 = c | 0;
  const r1 = r0 + 1 < n ? r0 + 1 : r0, c1 = c0 + 1 < n ? c0 + 1 : c0;
  const fr = r - r0, fc = c - c0;
  const a = sh[r0 * n + c0], b = sh[r0 * n + c1];
  const d = sh[r1 * n + c0], e = sh[r1 * n + c1];
  const top = a + (b - a) * fc, bot = d + (e - d) * fc;
  return top + (bot - top) * fr;
}

/* Настройки покрытия, подобранные по оригинальной дневной текстуре r1m1
   (tools/check_albedo.py). Числа не с потолка:

   - Частоты пятен подобраны по автокорреляции оригинала: она падает вдвое
     на 11.7 пикселях текстуры 1024, генератор даёт 11.8. Масштаб задан в
     ЦИКЛАХ НА ТЕКСТУРУ, а не в единицах мира, и это тоже замер: у r1m1,
     r1m3 и r2m2 полуспад 11.7 / 12.6 / 8.1 пикселя, тогда как в единицах
     мира те же карты дают 47 / 101 / 32 — в пикселях разброс втрое меньше.
     Значит художники рисовали пятна по текстуре, а не по местности.

   - patchContrast и patchSkew существуют потому, что у оригинала разброс
     зелени ПРИ ОДИНАКОВОМ УКЛОНЕ (0.065) больше, чем весь разброс от самого
     уклона (0.153 против 0.084). Разнообразие там даёт не рельеф, а пятна.
     Распределение при этом скошено: медиана 0.118 при среднем 0.126 и
     хвосте до 0.25 — травы меньше половины, и она отдельными пятнами.

   - rockMax меньше единицы намеренно: даже на стенах оригинала остаётся
     0.55 от зелени равнины, целиком голого камня там нет. */
const ALBEDO = {
  patchLarge: 12.0,      // частота крупных областей, циклов на текстуру
  patchMid: 42.0,       // основной масштаб пятен
  patchFine: 126.0,      // зернистость
  wLarge: 0.16,         // вклад каждого масштаба в количество травы
  wMid: 0.69,
  wFine: 0.15,
  patchContrast: 2.35,  // насколько решительно пятно — земля либо трава
  patchSkew: 1.30,      // больше единицы: травы меньше, она пятнами
  rockStart: 14,         // градусы: где камень начинает проступать
  rockFull: 48,         // где его максимум
  rockMax: 0.60,        // склон не становится целиком голым камнем
  slopeDark: 0.18,      // дополнительное затемнение крутых мест
  grassSlope: 0.24,     // насколько трава сходит на склонах
  grassLow: 0.14,       // низины зеленее вершин
  humidity: 0.85,       // вклад ползунка влажности в количество травы
  waterDark: 0.10,      // дно темнее суши; больше не нужно — тень уже даёт 0.77
};

/* Цвет группы тайлов в терминах палитры биома.

   Отношения между группами замерены по девяти оригинальным картам
   (см. tilecat.js), поэтому здесь не подбор на глаз, а пересчёт:

     техноген = камень * (1.263, 1.362, 1.553)   светлее и синее
     песок    = земля  * (1.134, 1.219, 1.187)   светлее, нейтральный
     болото   = земля  * (0.605, 0.731, 0.629)   заметно темнее и зеленее
     снег     = земля  * (1.488, 1.677, 2.359)   бело-голубой

   Техноген отдельным цветом — ровно то, ради чего затевалось разделение:
   в tilesprops.xml бетон лежит в одном классе с горами, и без такого
   пересчёта площадка красилась бы как скала. */
/* Отношение цвета группы к цвету земли, замер по девяти картам.

   Именно отношения, а не абсолютные цвета: климат задаёт цвет земли
   ползунками, а тайлы говорят, насколько остальное от неё отличается. */
const TILE_RATIO = {
  ground: [1.000, 1.000, 1.000],
  grass:  [0.948, 1.022, 0.876],
  rock:   [0.793, 0.808, 0.855],
  tech:   [1.001, 1.101, 1.327],
  sand:   [1.134, 1.219, 1.187],
  swamp:  [0.605, 0.731, 0.629],
  snow:   [1.488, 1.677, 2.359],
  water:  [1.000, 1.000, 1.000],   // воду красит отдельный проход ниже
};

/* Насколько тянемся к цвету биома поверх замеренного отношения.
   Подобрано по корреляции яркости с оригинальной текстурой r1m1. */
const TILE_BLEND = 0.45;

function tileGroupColor(group, pal, blend) {
  const g = pal.ground;
  const r = TILE_RATIO[group] || TILE_RATIO.ground;
  const measured = [g[0] * r[0], g[1] * r[1], g[2] * r[2]];
  // трава и камень дополнительно тянутся к цвету биома: замер усреднён по
  // девяти картам разного климата и потому бледнее, чем нужно джунглям
  const b = blend === undefined ? TILE_BLEND : blend;
  if (group === 'grass') return lerp3(measured, pal.lush, b);
  if (group === 'rock') return lerp3(measured, pal.rock, b);
  return measured;
}

/* Поле цвета по карте тайлов: side x side x 3.

   Считаем один раз на ячейку тайла, дальше выбираем билинейно — граница
   между группами получается плавной, а не квадратами по 32 юнита. */
function buildTileTint(side, groupAt, pal, blend) {
  const out = new Float32Array(side * side * 3);
  for (let i = 0; i < side * side; i++) {
    const col = tileGroupColor(groupAt(i), pal, blend);
    out[i * 3] = col[0]; out[i * 3 + 1] = col[1]; out[i * 3 + 2] = col[2];
  }
  return out;
}

function tintAt(tint, side, r, c) {
  if (r < 0) r = 0; else if (r > side - 1) r = side - 1;
  if (c < 0) c = 0; else if (c > side - 1) c = side - 1;
  const r0 = r | 0, c0 = c | 0;
  const r1 = r0 + 1 < side ? r0 + 1 : r0, c1 = c0 + 1 < side ? c0 + 1 : c0;
  const fr = r - r0, fc = c - c0;
  const out = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    const a = tint[(r0 * side + c0) * 3 + k], b = tint[(r0 * side + c1) * 3 + k];
    const d = tint[(r1 * side + c0) * 3 + k], e = tint[(r1 * side + c1) * 3 + k];
    const top = a + (b - a) * fc, bot = d + (e - d) * fc;
    out[k] = top + (bot - top) * fr;
  }
  return out;
}

/* Базовое покрытие: климат плюс рельеф, а если есть тайлы — то и они.

   Без карты тайлов картинку создают три вещи, в таком порядке важности:

     1. Пятна голой земли и травы — трёхмасштабный шум с контрастом и
        перекосом. Это главный источник разнообразия, а не рельеф.
     2. Крутизна обнажает камень и дополнительно затемняет склон.
     3. Вода и снег на вершинах.

   Если карта тайлов передана (opts.tileTint), то ГДЕ что лежит решает она,
   а не уклон с шумом: тайлы — это и есть ответ на вопрос «что здесь».
   Шум остаётся, но только как разнообразие внутри группы. Так текстура и
   тайлмап не могут разойтись, а разойдясь они выглядят одинаково плохо и в
   игре, и на холсте. */
/* Полоса под дорогой в текстуре ландшафта.

   Зачем это вообще нужно. Модель дороги в игре не самосветящаяся: её цвет
   умножается на лайтмап ландшафта под ней. Если под дорогой оставить траву,
   асфальт позеленеет, а грунтовка станет болотной — шейдер такой. Поэтому
   под дорогой надо положить тот же грунт, по которому она идёт.

   ЧЕМ красить — говорит тайлмап оригинала. Посчитали, какие группы тайлов
   лежат под узлами дорог на девяти сюжетных картах (tools/check_undertiles.py,
   доля ячеек, в скобках доля той же группы по всей карте):

       под просёлком   земля 40% (19%)   трава 27% (31%)   песок 20% (14%)
       под шоссе       техноген 35% (1%)  песок 23% (14%)  земля 21% (19%)

   Под просёлком это ЗЕМЛЯ, под шоссе ТЕХНОГЕН — обе группы выскакивают над
   своей долей по карте в разы, остальное — фон. Поэтому полоса не имеет
   собственного цвета: она красит ровно ту же группу, которую кисть дорог
   кладёт в тайлмап (roadTileGroup в roads.js). Разойтись они не могут.

   Раньше здесь стоял отдельный светлый цвет, снятый с дневного лайтмапа
   (под просёлком яркость 1.48 от средней по карте, под шоссе 1.28). Замер
   верный, но меряет он не грунт: в оригинале сама колея нарисована в
   лайтмапе поверх грунта, и повторять её текстурой — значит светить дорогой
   поверх дорожной модели. Просёлок от этого белел. Цвет техногена, кстати,
   с тем замером сходится (1.001/1.101/1.327 против 1.016/1.160/1.435) —
   под шоссе лайтмап светлее именно потому, что там техноген.

   Поперечный профиль яркости в оригинале, 1.0 — средняя по карте:

       смещение    0    16    32    48    64
       просёлок  1.47  1.34  1.14  1.06  1.03
       шоссе     1.24  1.24  1.14  1.07  1.07

   У просёлка пик на оси, у шоссе — полка до ±16 и только потом спад. Полка
   объясняется просто: широкую модель шоссе видно поверх текстуры, и красить
   середину смысла нет, а обочины видны. Ширину полосы берём отсюда. */
const ROAD_STRIP = {
  dirt:    'ground',
  highway: 'tech',
  cliff:   null,                    // у обрыва грунта под собой нет
};

/* Полка и спад профиля в юнитах: до plateau полная сила, дальше затухание.

   Раз полоса теперь означает «здесь лежит такая-то группа тайлов», то и
   ширину берём из тайлмапа, а не из яркости. Доля целевой группы поперёк
   дороги, приведённая к единице на оси (фон вычтен; тот же замер, что и
   выше, 27 тысяч проб под просёлком и 16 тысяч под шоссе):

       смещение         16    32    48    64
       просёлок замер  0.88  0.59  0.32  0.19
       просёлок модель 0.83  0.50  0.30  0.16
       шоссе    замер  0.98  0.88  0.71  0.52
       шоссе    модель 1.00  0.85  0.65  0.44

   Затухание ЭКСПОНЕНЦИАЛЬНОЕ, а не гауссово: у гаусса хвост слишком тощий.
   Полка и спад не подобраны на глаз — они решены из двух замеренных точек,
   остальные две служат проверкой. Модель идёт чуть ниже замера потому, что
   к ней добавлен сход на нуле (ROAD_REACH ниже), и он подъедает хвост.

   Доля — это честный вес смешивания: если в 32 юнитах от просёлка земля
   занимает 59% площади, то на пиксель текстуры, который покрывает 32 юнита,
   и должно прийтись 59% цвета земли.

   У ШОССЕ замер честный, но берёт лишнее. Техногенная группа вокруг шоссе —
   это не само шоссе, а то, что к нему жмётся: базы, посёлки, карьеры,
   развязки. Замер их не отличает от полотна и растит полку до 24 юнитов со
   спадом за 60, отчего под каждым шоссе выходит серое пятно шириной с
   четыре ячейки тайла. На своей карте, где вдоль дороги ничего этого нет,
   такая кайма читается как грязь, а не как дорога.

   Поэтому профиль шоссе сжат по расстоянию РОВНО ВДВОЕ: w'(d) = w(2d).
   Полка, спад и радиус поделены на два, форма кривой та же — пятно вдвое
   уже, край такой же мягкий. Просёлок не трогаем: у него замер и есть сама
   колея, лишнего в нём нет. */
const ROAD_SHAPE = {
  dirt:    { plateau: 12, falloff: 31.3, reach: 96 },
  highway: { plateau: 12, falloff: 30.5, reach: 48 },
};

/* Дальше reach полосы нет, и последние 40% она плавно сходит на нет.

   Замер и в 80 юнитах от шоссе даёт 0.38 техногена — но это уже не дорога,
   а то, что рядом с ней стоит: базы, посёлки, карьеры. Тянуть за дорогой
   техногенную кайму в три сотни юнитов значит засерить пол-карты, поэтому
   хвост режем. Заодно это держит стоимость: у полосы квадратичная цена по
   радиусу, а 96 юнитов — это три ячейки тайла в каждую сторону.

   Значение осталось для тех, кто ждёт общий предел; рабочий радиус берётся
   из ROAD_SHAPE, у шоссе он вдвое меньше. */
const ROAD_REACH = 96;

/* Поле силы полосы и её вида в разрешении текстуры.

   segs — отрезки в мировых координатах: { x1, z1, x2, z2, kind }.
   kind — 'dirt' или 'highway'; всё остальное игнорируется.

   Возвращает { mask, kind } размером size*size. Где полосы пересекаются,
   побеждает та, что сильнее в этой точке. */
function buildRoadTint(segs, worldSize, size) {
  const mask = new Float32Array(size * size);
  const kind = new Uint8Array(size * size);
  if (!segs || !segs.length) return { mask, kind };
  const perTex = worldSize / size;              // юнитов в пикселе текстуры

  for (const s of segs) {
    const shape = ROAD_SHAPE[s.kind];
    if (!shape) continue;
    const code = s.kind === 'highway' ? 2 : 1;
    const reach = shape.reach || ROAD_REACH;
    const fade = reach * 0.6;         // до сюда профиль как есть, дальше сход
    const x0 = Math.max(0, Math.floor((Math.min(s.x1, s.x2) - reach) / perTex));
    const x1 = Math.min(size - 1, Math.ceil((Math.max(s.x1, s.x2) + reach) / perTex));
    const z0 = Math.max(0, Math.floor((Math.min(s.z1, s.z2) - reach) / perTex));
    const z1 = Math.min(size - 1, Math.ceil((Math.max(s.z1, s.z2) + reach) / perTex));
    const dx = s.x2 - s.x1, dz = s.z2 - s.z1;
    const len2 = dx * dx + dz * dz;

    for (let zi = z0; zi <= z1; zi++) {
      const pz = (zi + 0.5) * perTex;
      for (let xi = x0; xi <= x1; xi++) {
        const px = (xi + 0.5) * perTex;
        let t = len2 ? ((px - s.x1) * dx + (pz - s.z1) * dz) / len2 : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const d = Math.hypot(px - (s.x1 + dx * t), pz - (s.z1 + dz * t));
        if (d >= reach) continue;
        let w = d <= shape.plateau ? 1
          : Math.exp(-(d - shape.plateau) / shape.falloff);
        if (d > fade) w *= sstep(1 - (d - fade) / (reach - fade));
        if (w < 0.01) continue;
        /* Текстура хранится севером вверх, а мир — строкой z снизу вверх,
           поэтому строка переворачивается. Та же поправка, что и в
           buildAlbedo: спутать их — значит положить дороги зеркально. */
        const i = (size - 1 - zi) * size + xi;
        if (w > mask[i]) { mask[i] = w; kind[i] = code; }
      }
    }
  }
  return { mask, kind };
}

/** Цвет полосы: та же группа тайлов, что кисть дорог кладёт в тайлмап. */
function roadStripColor(code, pal) {
  return tileGroupColor(code === 2 ? ROAD_STRIP.highway : ROAD_STRIP.dirt, pal);
}

/* Тень под объектом, запечённая в покрытие.

   Так сделано в оригинале. Замер по лайтмапам: пиксель под стволом темнее
   кольца в 90 юнитах вокруг него на

       r1m1  0.848 (2821 дерево)   r1m2  0.833 (5208)
       r3m1  0.805 (2556)          r4m2  0.922 (176)

   и темнее он у 89-95% деревьев, то есть это правило, а не совпадение.

   Пятно лежит в ПОКРЫТИИ, а не в карте падающих теней: у ночного лайтмапа
   r1m1 оно ровно такое же (0.778 против 0.786 у дня), хотя солнце другое.
   Значит художник затемнял землю под кроной независимо от времени суток —
   так же поступаем и мы.

   Форма снята с одиноких деревьев r1m2 (48 штук, вокруг ни одного объекта
   на 80 юнитов), нормировано на кольцо r=14 текселей:

       от ствола   0-8    8-16   16-24   24-32   32-48 юнитов
       яркость     0.757  0.810  0.885   0.936   1.005

   Это с точностью до сотых (1 - t^2)^2 при радиусе около 32 юнитов, где
   t — доля радиуса. Такую и берём.

   Перекрытия НЕ перемножаем, а берём самое тёмное. Тоже из замера: в чаще
   r1m1 (соседи в 15-30 юнитах) пятно 0.786 — не темнее, чем у одинокого
   дерева r1m2 (0.757). Перемножение дало бы в лесу чёрные кляксы. */
const OBJ_SHADE = {
  depth: 0.22,        // насколько темнее в самом центре пятна
  radiusK: 0.6,       // радиус пятна = radiusK * высота ствола
  minTexel: 2.5,      // но не меньше стольких текселей записываемой текстуры
  refSize: 1024,      // а записывается она всегда в 1024 (EXPORT_SIZE)
};

/* Поле множителя яркости size x size: 1 — не тронуто, 0.78 — под кроной.

   objs — массив { x, z, size }, мировые координаты и высота объекта.
   strength — ползунок, 1 = как в оригинале, 0 = выключено. */
function buildObjectShade(objs, worldSize, size, strength) {
  const field = new Float32Array(size * size);
  field.fill(1);
  const k = strength === undefined ? 1 : strength;
  if (!objs || !objs.length || k <= 0 || !(worldSize > 0)) return field;

  const perUnit = size / worldSize;          // текселей на юнит
  /* Наименьший радиус считаем по ЗАПИСЫВАЕМОМУ размеру, а не по текущему:
     превью считается в 256, и порог «2.5 текселя превью» раздул бы пятна
     вчетверо — на холсте лес был бы темнее, чем в игре. На карте в 8 км
     тексель записанной текстуры равен 8 юнитам, отсюда и порог. */
  const minR = OBJ_SHADE.minTexel * worldSize / OBJ_SHADE.refSize;
  const depth = OBJ_SHADE.depth * k;

  for (const ob of objs) {
    const R = Math.max(OBJ_SHADE.radiusK * (ob.size || 25), minR);
    const cx = ob.x * perUnit;
    const cy = (1 - ob.z / worldSize) * size;   // текстура перевёрнута по Z
    const rp = R * perUnit;
    if (!(rp > 0)) continue;
    const x0 = Math.max(0, Math.floor(cx - rp)), x1 = Math.min(size - 1, Math.ceil(cx + rp));
    const y0 = Math.max(0, Math.floor(cy - rp)), y1 = Math.min(size - 1, Math.ceil(cy + rp));
    for (let py = y0; py <= y1; py++) {
      const dy = py + 0.5 - cy;
      for (let px = x0; px <= x1; px++) {
        const dx = px + 0.5 - cx;
        const t2 = (dx * dx + dy * dy) / (rp * rp);
        if (t2 >= 1) continue;
        const f = (1 - t2) * (1 - t2);
        const v = 1 - depth * f;
        const i = py * size + px;
        if (v < field[i]) field[i] = v;       // перекрытия: берём самое тёмное
      }
    }
  }
  return field;
}

function buildAlbedo(h, n, water, wn, opts, size) {
  const pal = biomePalette(opts.temp, opts.hum);
  const wtint = waterTint(opts.temp);
  const rgb = new Uint8Array(size * size * 3);
  const seed = opts.seed | 0;

  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < h.length; i++) { const v = h[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
  const span = hi > lo ? hi - lo : 1;

  const scale = n / size;           // ячеек рельефа на пиксель текстуры
  const A = ALBEDO;
  const fL = A.patchLarge / size, fM = A.patchMid / size, fF = A.patchFine / size;
  const rockSpan = A.rockFull - A.rockStart;

  // карта тайлов, если её передали: side x side x 3 в цветах палитры биома
  const tint = opts.tileTint || null;
  const tintSide = tint ? opts.tileSide : 0;
  // полоса под дорогой: { mask, kind } в разрешении текстуры
  const road = opts.roadTint || null;
  // тень под объектами: множитель яркости в разрешении текстуры
  const objShade = opts.objShade || null;
  const TILE_PER_CELL_TEX = 4;      // ячеек рельефа на ячейку тайла

  for (let py = 0; py < size; py++) {
    // текстура севером вверх, рельеф — строкой z снизу
    const fy = (size - 1 - py) * scale;
    const r0 = Math.min(n - 1, Math.max(0, Math.floor(fy)));
    for (let px = 0; px < size; px++) {
      const fx = px * scale;
      const c0 = Math.min(n - 1, Math.max(0, Math.floor(fx)));
      const height = heightAt(h, n, fy, fx);
      const slope = gradAt(h, n, fy, fx).slope;

      const elev = (height - lo) / span;
      const nL = tfbm(px * fL, py * fL, seed, 4);
      const nM = tfbm(px * fM, py * fM, seed + 71, 4);
      const nF = tfbm(px * fF, py * fF, seed + 211, 3);

      // камень: плавная полка от rockStart до rockFull, размытая шумом
      const rockRamp = clamp01((slope - A.rockStart) / rockSpan + (nF - 0.5) * 0.35);
      const rocky = sstep(rockRamp) * A.rockMax;

      /* Трава против голой земли.

         Шум трёх масштабов даёт пятна, климат и рельеф двигают их общий
         уровень, контраст делает границу пятна внятной, а перекос оставляет
         траву в меньшинстве — всё как замерено у оригинала. */
      let g = nM * A.wMid + nL * A.wLarge + nF * A.wFine;
      const moisture = opts.habitat ? opts.habitat(fx*8,fy*8,elev)-.5 : 0;
      g += .84*moisture;
      g += (opts.hum - 0.5) * A.humidity;
      g += (0.5 - elev) * A.grassLow;
      g -= rockRamp * A.grassSlope;
      g = clamp01((g - 0.5) * A.patchContrast + 0.5);
      const lush = Math.pow(sstep(g), A.patchSkew);

      let col;
      if (tint) {
        /* Есть карта тайлов — что где лежит, решает она.

           Шум остаётся только как разнообразие внутри группы: слегка
           двигаем цвет к траве или к голой земле, не меняя саму группу.
           Величина маленькая (0.18) намеренно: если дать больше, поверх
           тайла камня проступит зелень, и текстура начнёт спорить с тем,
           по чему игрок реально едет. */
        col = tintAt(tint, tintSide, fy / TILE_PER_CELL_TEX, fx / TILE_PER_CELL_TEX);
        const vary = (lush - 0.5) * 0.18;
        col = [
          col[0] * (1 - vary * 0.35),
          col[1] * (1 + vary * 0.30),
          col[2] * (1 - vary * 0.45),
        ];
      } else {
        col = lerp3(pal.ground, pal.lush, lush);
        col = lerp3(col, pal.rock, rocky);
      }

      // крутое ещё и темнее само по себе, не только из-за угла к солнцу
      const dark = 1 - moisture*.17 - A.slopeDark * clamp01((slope - 12) / 38);
      col = [col[0] * dark, col[1] * dark, col[2] * dark];

      /* Полоса под дорогой. Кладём поверх всего остального: под дорогой не
         важно, трава там была или камень, — модель всё равно умножится на
         этот цвет, и зелень под асфальтом видна сразу. */
      if (road) {
        const m = road.mask[py * size + px];
        if (m > 0.01) col = lerp3(col, roadStripColor(road.kind[py * size + px], pal), m);
      }

      // снег на вершинах, если климат холодный; с тайлами снег ставят они
      if (!tint && pal.snowLine < 1) {
        const s = clamp01((elev - pal.snowLine) / 0.22 + (nF - 0.5) * 0.4);
        if (s > 0) col = lerp3(col, BIOMES.snow.ground, s * (1 - rocky * 0.5));
      }

      /* Вода.

         Оригинал воду НЕ КРАСИТ. Замер r1m1: под водой R102 G93 B53, на
         суше R146 G122 B66 — тот же коричневый, только темнее, синевы нет
         вообще. Логично: игра рисует поверхность воды поверх текстуры, и
         нарисованная синева была бы второй.

         Уровень берём из water.raw, но кромку режем по НАСТОЯЩЕЙ высоте
         рельефа, а не по клетке воды. Клетка воды — 32 юнита, рельеф — 8,
         и если решать «вода или нет» по клетке, берег выходит лесенкой в
         четыре ячейки рельефа.

         У пустых клеток на кромке берём уровень соседней: сама клетка уже
         сухая, но её нижняя часть ещё под водой. Дальше одной клетки это не
         утечёт, а суммарная площадь воды при этом не растёт — 5.06% и с
         расширением, и без него, против 6.57% у грубой маски по клеткам. */
      if (water) {
        const wr = Math.min(wn - 1, (r0 / 4) | 0), wc = Math.min(wn - 1, (c0 / 4) | 0);
        let wv = water[wr * wn + wc];
        if (!wv) {
          for (let dr = -1; dr <= 1; dr++)
            for (let dc = -1; dc <= 1; dc++) {
              const rr = wr + dr, cc = wc + dc;
              if (rr >= 0 && cc >= 0 && rr < wn && cc < wn) {
                const v = water[rr * wn + cc];
                if (v > wv) wv = v;
              }
            }
        }
        if (wv) {
          const d = wv * 0.12 - height;
          if (d > 0) {
            const k = 1 - A.waterDark * clamp01(d / 12);
            col = [col[0] * k * wtint[0], col[1] * k * wtint[1], col[2] * k * wtint[2]];
          }
        }
      }

      /* Тень под объектами. Последней: она не красит, а гасит уже готовый
         цвет — что там лежало, трава или асфальт, роли не играет. */
      if (objShade) {
        const os = objShade[py * size + px];
        if (os < 1) col = [col[0] * os, col[1] * os, col[2] * os];
      }

      // лёгкая зернистость, чтобы не было пластиковых заливок
      const grain = 0.93 + nF * 0.14;
      const o = (py * size + px) * 3;
      rgb[o] = Math.max(0, Math.min(255, col[0] * grain));
      rgb[o + 1] = Math.max(0, Math.min(255, col[1] * grain));
      rgb[o + 2] = Math.max(0, Math.min(255, col[2] * grain));
    }
  }
  return rgb;
}

// -------------------------------------------------------- тени

/* Карта падающих теней для направленного света.

   Идём лучом от каждой ячейки в сторону солнца и смотрим, не перекрывает ли
   рельеф. Шаг растёт геометрически: вблизи важна точность, вдали хватает
   грубого. Результат — 0 в тени, 1 на свету, с мягким краем.

   lengthMul — художественная длина тени, 1 = физически правильная.

   Ползунок нужен потому, что длина тени пропорциональна 1/tg(высота солнца)
   и у горизонта уходит в бесконечность. Замер по r1m1: при солнце 45 градусов
   в полной тени 1.5% площади, при 20 — 8%, при 10 — 23%, при 5 — 45%,
   при 3 — 60%. То есть на карте с низким SUN_*_ASCENTION рассвет и закат
   затеняют почти всё, и это не ошибка расчёта, а честная геометрия.

   Укорачиваем не обрезанием луча, а поднятием солнца ТОЛЬКО для этого
   прохода: направление тени и вся боковая подсветка N·L остаются от
   настоящего солнца, меняется лишь то, как далеко тень дотягивается.
   Обрезание давало бы тени ровный край поперёк склона. */
function buildShadow(h, n, sun, softness, lengthMul) {
  const sh = new Float32Array(n * n);
  const L = lengthMul === undefined ? 1 : lengthMul;
  if (L <= 0.02) { sh.fill(1); return sh; }   // тени выключены

  const dx = sun.x, dy = sun.y;
  const horiz = Math.hypot(dx, dy) || 1e-6;
  const tanAlt = sun.z / horiz / L;          // подъём высоты на юнит по горизонтали
  const stepX = dx / horiz, stepY = dy / horiz;
  const maxDist = n * 0.55;                  // дальше тень уже не важна
  const soft = Math.max(0.001, softness);

  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const h0 = h[r * n + c];
      let block = 0;
      let d = 1.5, step = 1.0;
      while (d < maxDist) {
        const sx = c + stepX * d, sy = r + stepY * d;
        if (sx < 0 || sy < 0 || sx >= n - 1 || sy >= n - 1) break;
        const ix = sx | 0, iy = sy | 0;
        const fx = sx - ix, fy = sy - iy;
        const i0 = iy * n + ix;
        const hh = h[i0] * (1 - fx) * (1 - fy) + h[i0 + 1] * fx * (1 - fy)
                 + h[i0 + n] * (1 - fx) * fy + h[i0 + n + 1] * fx * fy;
        // высота луча в этой точке
        const ray = h0 + tanAlt * d * TEX_CELL;
        const over = (hh - ray) / TEX_CELL;
        if (over > block) block = over;
        d += step;
        step *= 1.06;
      }
      sh[r * n + c] = 1 - Math.max(0, Math.min(1, block / soft));
    }
  }
  return sh;
}

// ------------------------------------------------- освещение

/* Собирает одно время суток из альбедо, теней и цвета света.

   ambient и diffuse — цвета из weather.xml в диапазоне 0..255.
   brightness — общий множитель: замеры показали, что художники дополнительно
   притемняли ночь и рассвет сверх того, что даёт формула. */
function shadeTime(albedo, h, n, water, wn, sun, shadow, light, size) {
  const out = new Uint8Array(size * size * 3);
  const scale = n / size;
  const amb = light.ambient, dif = light.diffuse;
  const k = light.exposure === undefined ? 1 : light.exposure;
  const ambK = light.ambientMix;

  for (let py = 0; py < size; py++) {
    const fy = (size - 1 - py) * scale;
    for (let px = 0; px < size; px++) {
      const fx = px * scale;

      const g = gradAt(h, n, fy, fx);
      const inv = 1 / Math.sqrt(g.gx * g.gx + g.gy * g.gy + 1);
      const ndl = Math.max(0, (-g.gx * sun.x - g.gy * sun.y + 1 * sun.z) * inv);

      const sd = shadow ? shadowAt(shadow, n, fy, fx) : 1;
      const lit = ndl * sd;

      const o = (py * size + px) * 3;
      for (let ch = 0; ch < 3; ch++) {
        const a = albedo[o + ch] / 255;
        const L = (amb[ch] / 255) * ambK + (dif[ch] / 255) * lit * (1 - ambK);
        let v = a * L * k * 255;
        out[o + ch] = v < 0 ? 0 : v > 255 ? 255 : v;
      }
    }
  }
  return out;
}

/* Значения по умолчанию для яркости каждого времени суток.

   Замерены по оригинальным лайтмапам r1m1: средняя яркость относительно дня
   получилась 0.82 у рассвета, 0.85 у заката и 0.53 у ночи. Цвета из
   weather.xml дают правильный оттенок, но не эту разницу в яркости —
   художники притемняли отдельно. */
/* Параметры каждого времени суток.

   Подобраны перебором так, чтобы средняя яркость и разброс сошлись с
   оригинальными лайтмапами r1m1 (tools/calib_light.js):

     время     получилось      эталон игры
     sunrise   83.6 / 35.2     85.4 / 36.0
     day      109.0 / 41.1    109.5 / 49.3
     sunset    95.9 / 38.5     93.7 / 37.9
     night     55.6 / 21.9     55.0 / 22.0

   У дня разброс на 17% меньше эталонного, и это НЕ лечится ни тенями, ни
   долей ambient — оба параметра упирались в границы перебора. Недостающая
   дисперсия у оригинала берётся от запечённых дорог, полей и построек,
   которых генератор из климата не рисует.

   ambientMix у дня почти нулевой намеренно: так тени уходят в чёрное,
   как на оригинальной дневной текстуре. */
const TIME_DEFAULTS = {
  sunrise: { exposure: 1.50, ambientMix: 0.35, softness: 2.5, ascention: 'sunrise' },
  day:     { exposure: 1.40, ambientMix: 0.20, softness: 0.8, ascention: 'day' },
  sunset:  { exposure: 1.50, ambientMix: 0.45, softness: 5.0, ascention: 'sunset' },
  night:   { exposure: 1.40, ambientMix: 0.20, softness: 5.0, ascention: 'night' },
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    sunDirection, biomePalette, buildAlbedo, buildShadow, shadeTime,
    TIME_DEFAULTS, BIOMES, ALBEDO, waterTint,
    tileGroupColor, buildTileTint, TILE_RATIO, TILE_BLEND,
    ROAD_STRIP, ROAD_SHAPE, buildRoadTint, roadStripColor,
    OBJ_SHADE, buildObjectShade,
  };
}
