'use strict';
/* Автоматическая расстановка тайлов по рельефу.

   Пороги не выдуманы: это средний уклон под каждой группой в девяти
   оригинальных картах (замер в tools/check_tilecolor.py).

       песок  4.6    вода  4.1    техноген 6.2
       трава 12.3    земля 16.6   болото  19.1
       камень 27.0

   Отсюда три вещи.

   1. Техноген генерировать по крутизне НЕЛЬЗЯ. Он лежит на самом ровном —
      6.2 градуса, ровнее травы вдвое. Это площадки, дороги и бетон, их
      ставит человек, а не рельеф. Генератор их не трогает вовсе, и уже
      нарисованные вручную сохраняет.

   2. Граница травы и камня — не одно число, а переход: у травы 12, у камня
      27, между ними земля. Резкий порог дал бы рубленую границу, поэтому
      берём плавную полку плюс шум.

   3. Луга — не следствие уклона. В оригинале трава лежит пятнами, поэтому
      их задаёт тот же трёхмасштабный шум, что и пятна в текстуре, и с тем
      же масштабом: полуспад автокорреляции около 12 пикселей текстуры.

   Разновидности внутри группы (grass_1, grass_2, ...) — отдельный вопрос,
   и на него есть замер: tools/check_variety.py считает по всем оригинальным
   картам, как часто у двух соседних ячеек ОДНОЙ группы разные текстуры.

       трава 0.23   камень 0.25   техноген 0.20
       земля 0.14   песок  0.13   снег     0.12   болото 0.09

   То есть текстура держится пятном в 4-8 ячеек, но пятна эти мелкие и
   рваные, а не сплошные поля. Первая версия брала разновидность из одного
   крупного шума и давала ровно то, на что жаловались: большие однородные
   заплаты. Теперь к пятну добавлены вкрапления, а их доля выведена из
   нужной частоты смен (см. tileVariant). */

const TILEGEN = {
  rockStart: 16,     // градусы: где камень начинает вытеснять землю
  rockFull: 34,      // где остаётся только камень
  grassMax: 20,      // круче этого трава не растёт
  meadow: 0.45,      // доля площади под лугами при ползунке посередине
  patchLarge: 5.0,   // частота крупных областей, циклов на карту
  patchMid: 16.0,    // основной масштаб пятен
  varScale: 4.0,     // масштаб пятен одной разновидности
  scatter: 0.22,     // доля соседей с другой текстурой внутри группы
  shoreSand: 2,      // ячеек песчаной каймы вокруг воды
};

function tgHash(x, y, seed) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263)
        ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}
const tgSmooth = t => t * t * t * (t * (t * 6 - 15) + 10);
function tgNoise(x, y, seed) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const u = tgSmooth(x - xi), v = tgSmooth(y - yi);
  const a = tgHash(xi, yi, seed), b = tgHash(xi + 1, yi, seed);
  const c = tgHash(xi, yi + 1, seed), d = tgHash(xi + 1, yi + 1, seed);
  const t = a + (b - a) * u;
  return t + ((c + (d - c) * u) - t) * v;
}
function tgFbm(x, y, seed, oct) {
  let s = 0, amp = 1, norm = 0, px = x, py = y;
  const C = Math.cos(0.54), S = Math.sin(0.54);
  for (let i = 0; i < oct; i++) {
    s += tgNoise(px, py, seed + i * 137) * amp;
    norm += amp; amp *= 0.5;
    const nx = (px * C - py * S) * 2.03;
    py = (px * S + py * C) * 2.03; px = nx;
  }
  return s / norm;
}

const tgClamp = v => (v < 0 ? 0 : v > 1 ? 1 : v);
const tgStep = t => t * t * (3 - 2 * t);

/* Средний и максимальный уклон в ячейке тайла.

   Считаем по всем 4x4 ячейкам рельефа, а не по центральной: тайл — это
   32 юнита, и одна точка про него ничего не говорит. Максимум нужен
   отдельно, потому что обрыв внутри ровной ячейки должен дать камень. */
function tileSlopes(h, n, side) {
  const mean = new Float32Array(side * side);
  const peak = new Float32Array(side * side);
  const per = n / side;
  for (let tr = 0; tr < side; tr++) {
    for (let tc = 0; tc < side; tc++) {
      let sum = 0, mx = 0, cnt = 0;
      for (let dr = 0; dr < per; dr++) {
        const r = tr * per + dr;
        for (let dc = 0; dc < per; dc++) {
          const c = tc * per + dc;
          const cP = Math.min(n - 1, c + 1), cN = Math.max(0, c - 1);
          const rP = Math.min(n - 1, r + 1), rN = Math.max(0, r - 1);
          const gx = (h[r * n + cP] - h[r * n + cN]) / ((cP - cN) * 8 || 1);
          const gy = (h[rP * n + c] - h[rN * n + c]) / ((rP - rN) * 8 || 1);
          const s = Math.atan(Math.hypot(gx, gy)) * 180 / Math.PI;
          sum += s; cnt++;
          if (s > mx) mx = s;
        }
      }
      mean[tr * side + tc] = sum / cnt;
      peak[tr * side + tc] = mx;
    }
  }
  return { mean, peak };
}

/* Минимальная и средняя высота в ячейке тайла — для воды и для снега. */
function tileHeights(h, n, side) {
  const lo = new Float32Array(side * side);
  const avg = new Float32Array(side * side);
  const per = n / side;
  for (let tr = 0; tr < side; tr++) {
    for (let tc = 0; tc < side; tc++) {
      let mn = Infinity, sum = 0, cnt = 0;
      for (let dr = 0; dr < per; dr++) {
        for (let dc = 0; dc < per; dc++) {
          const v = h[(tr * per + dr) * n + tc * per + dc];
          if (v < mn) mn = v;
          sum += v; cnt++;
        }
      }
      lo[tr * side + tc] = mn;
      avg[tr * side + tc] = sum / cnt;
    }
  }
  return { lo, avg };
}

/* Группа для каждой ячейки. Техноген сюда не попадает никогда. */
function tileGroups(h, n, side, water, wn, opts) {
  const A = TILEGEN;
  const { mean, peak } = tileSlopes(h, n, side);
  const { lo, avg } = tileHeights(h, n, side);
  const seed = opts.seed | 0;
  const meadow = opts.meadow === undefined ? 0.5 : opts.meadow;
  const snowLine = opts.snowLine === undefined ? 2 : opts.snowLine;

  let hmin = Infinity, hmax = -Infinity;
  for (let i = 0; i < avg.length; i++) {
    if (avg[i] < hmin) hmin = avg[i];
    if (avg[i] > hmax) hmax = avg[i];
  }
  const span = hmax > hmin ? hmax - hmin : 1;

  const fL = A.patchLarge / side, fM = A.patchMid / side;
  const out = new Array(side * side);
  const wet = new Uint8Array(side * side);

  /* Вода: ячейка идёт под тайл воды, только если под уровнем ВСЯ она.

     Мокрых ячеек в water.raw заметно больше, чем тайлов воды в оригинале:
     на r1m1 1009 против 177. Художник тайлил воду только там, где она
     видна как водоём, а залитые дно каньона не трогал. Полное покрытие —
     самый близкий к этому критерий из тех, что вообще выводимы из данных:
     IoU с оригиналом 0.92 на r1m2 и 0.85 на r2m2, то есть на картах с
     настоящими озёрами правило работает.

     На каньонных картах (r1m1 0.27, r3m1 0.10) не работает ничто: там
     воды в тайлах почти нет, хотя в water.raw её много. Поэтому вода
     выключаемая — на такой карте её проще не ставить вовсе. */
  const wantWater = opts.water === undefined ? true : opts.water;
  if (wantWater && water && wn === side) {
    const per = n / side;
    for (let tr = 0; tr < side; tr++) {
      for (let tc = 0; tc < side; tc++) {
        const i = tr * side + tc;
        const lvl = water[i] * 0.12;
        if (lvl <= 0) continue;
        let all = true;
        for (let dr = 0; dr < per && all; dr++) {
          for (let dc = 0; dc < per; dc++) {
            if (h[(tr * per + dr) * n + tc * per + dc] >= lvl) { all = false; break; }
          }
        }
        if (all) wet[i] = 1;
      }
    }
  }

  for (let r = 0; r < side; r++) {
    for (let c = 0; c < side; c++) {
      const i = r * side + c;
      if (wet[i]) { out[i] = 'water'; continue; }

      const nL = tgFbm(c * fL, r * fL, seed, 4);
      const nM = tgFbm(c * fM, r * fM, seed + 71, 4);

      // камень: плавная полка по уклону, размытая шумом; обрыв внутри
      // ячейки тоже считается, поэтому берём максимум из двух оценок
      const bySlope = (mean[i] - A.rockStart) / (A.rockFull - A.rockStart);
      const byPeak = (peak[i] - A.rockFull) / (A.rockFull - A.rockStart);
      const rocky = tgStep(tgClamp(Math.max(bySlope, byPeak) + (nM - 0.5) * 0.4));
      if (rocky > 0.5) { out[i] = 'rock'; continue; }

      const elev = (avg[i] - hmin) / span;
      if (elev > snowLine) { out[i] = 'snow'; continue; }

      // луга: пятна, а не следствие уклона
      let g = nM * 0.65 + nL * 0.35;
      if (opts.habitat) g += .84*(opts.habitat((c+.5)*8*n/side,(r+.5)*8*n/side,elev)-.5);
      g += (meadow - 0.5) * 0.9;
      g -= tgClamp((mean[i] - A.grassMax) / 14) * 0.5;
      out[i] = g > 0.5 ? 'grass' : 'ground';
    }
  }

  // песчаная кайма по берегу, если в наборе есть песок
  if (opts.shore) {
    const near = new Uint8Array(side * side);
    const R = A.shoreSand;
    for (let r = 0; r < side; r++) {
      for (let c = 0; c < side; c++) {
        if (!wet[r * side + c]) continue;
        for (let dr = -R; dr <= R; dr++) {
          for (let dc = -R; dc <= R; dc++) {
            const rr = r + dr, cc = c + dc;
            if (rr < 0 || cc < 0 || rr >= side || cc >= side) continue;
            if (!wet[rr * side + cc]) near[rr * side + cc] = 1;
          }
        }
      }
    }
    for (let i = 0; i < near.length; i++) {
      if (near[i] && out[i] !== 'rock') out[i] = 'sand';
    }
  }
  return out;
}

/* Выбирает конкретный тайл группы для ячейки.

   Две составляющие. Крупный шум задаёт, какая разновидность в этом месте
   основная, — так сохраняется пятнистость оригинала. Поверх идут
   вкрапления: часть ячеек берёт текстуру наугад из всей группы.

   Долю вкраплений считаем из того, что просили на выходе. Обозначим:

       want   нужная доля соседних ячеек с РАЗНОЙ текстурой
       N      сколько текстур в группе
       cap    1 - 1/N, больше не выжать: при двух текстурах чаще, чем
              через ячейку, меняться нечему
       border доля смен, которую даёт само пятно — на его границах текстура
              меняется и без всяких вкраплений
       x      доля пар, где обе ячейки остались «в пятне», то есть (1-q)^2

   Тогда доля смен складывается из двух слагаемых:

       want = x * border + (1 - x) * cap

   откуда x = (cap - want) / (cap - border) и q = 1 - sqrt(x).

   Число 0.0026 в border — замер, не подгонка: доля смен на границах пятен
   растёт линейно и по частоте шума, и по числу текстур, и при varScale 4
   даёт 0.03..0.08 против измеренных 0.027..0.082 (N от 2 до 8).

   Смысл всего этого в том, что ползунок меряется в понятных единицах:
   22% — это ровно средняя частота смен в оригинальных картах, а не
   абстрактная «сила разнообразия». */
function tileVariant(list, r, c, side, seed, scatter) {
  const N = list.length;
  if (N === 1) return list[0];
  const f = TILEGEN.varScale / side;
  const v = tgFbm(c * f, r * f, seed + 911, 3);
  let base = Math.floor(v * N * 1.0000001);
  if (base >= N) base = N - 1;

  const want = scatter === undefined ? TILEGEN.scatter : scatter;
  const cap = 1 - 1 / N;
  const border = Math.min(cap * 0.9, TILEGEN.varScale * N * 0.0026);
  if (want <= border) return list[base];
  const x = tgClamp((cap - want) / (cap - border));
  const q = 1 - Math.sqrt(x);
  if (tgHash(c, r, seed + 5171) >= q) return list[base];
  let k = Math.floor(tgHash(c, r, seed + 99991) * N * 1.0000001);
  if (k >= N) k = N - 1;
  return list[k];
}

/* Полная генерация тайлмапа.

   tm       текущая карта тайлов, техноген из неё сохраняется
   pool     { группа: [пути текстур] } — что доступно в выбранном наборе

   Возвращает новую сетку; палитру вызывающий собирает сам. */
function generateTiles(tm, h, n, water, wn, pool, opts) {
  const side = tm.side;
  const groups = tileGroups(h, n, side, water, wn, opts);
  const cells = new Uint32Array(tm.cells);
  const seed = opts.seed | 0;
  const palette = tm.palette.slice();
  const idxOf = tex => {
    const at = palette.indexOf(tex);
    if (at >= 0) return at;
    palette.push(tex);
    return palette.length - 1;
  };

  const keep = opts.keepTech === undefined ? true : opts.keepTech;
  const wasTech = new Uint8Array(side * side);
  if (keep && opts.groupOfIndex) {
    for (let i = 0; i < cells.length; i++) {
      if (opts.groupOfIndex(cells[i] & 0xff) === 'tech') wasTech[i] = 1;
    }
  }

  for (let r = 0; r < side; r++) {
    for (let c = 0; c < side; c++) {
      const i = r * side + c;
      if (wasTech[i]) continue;               // техноген не трогаем
      let g = groups[i];
      let list = pool[g];
      // в наборе может не быть нужной группы: region2 без песка и болот
      if (!list || !list.length) list = pool.ground || pool.rock || pool.grass;
      if (!list || !list.length) continue;
      const tex = tileVariant(list, r, c, side, seed, opts.scatter);
      cells[i] = (cells[i] & ~0xff) | idxOf(tex);
    }
  }
  return { side, base: tm.base, palette, cells };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    TILEGEN, tileSlopes, tileHeights, tileGroups, tileVariant, generateTiles,
  };
}
