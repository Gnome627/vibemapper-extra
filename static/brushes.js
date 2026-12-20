'use strict';
/* Умные кисти vibemapper.

   Все профили и пороги откалиброваны по оригинальным картам игры (без r4m1 —
   это пустыня, делавшаяся впопыхах). Обоснование чисел в FORMAT.md,
   раздел «Калибровка кистей».

   Работают с Float32Array рельефа: h[row * n + col], row = z/8, col = x/8,
   ячейка 8 мировых юнитов. Каждая функция возвращает задетый прямоугольник
   в координатах ячеек либо null. */

const CELL = 8;
const HMAX = 2500;

// ------------------------------------------------------------------- шум

/* Детерминированный хеш-шум: одна и та же карта с тем же зерном даёт
   тот же рельеф, поэтому мазок можно повторить или отменить без сюрпризов.

   Считать обязательно в 32 битах через Math.imul. Наивное умножение на
   большую константу в double ломается на больших зёрнах: при seed порядка
   1e7 слагаемое от зерна имеет величину ~1e25, шаг представимости числа
   такой величины около 4e9, а вклад координат как раз ~3.7e9 — он просто
   пропадает, шум вырождается в константу и карта выходит идеально плоской.
   Интерфейс берёт зерно как Math.random()*1e9, так что это был не
   теоретический случай, а обычный. */
function hash2(x, y, seed) {
  let h = Math.imul(x | 0, 374761393)
        ^ Math.imul(y | 0, 668265263)
        ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

function smootherstep(t) { return t * t * t * (t * (t * 6 - 15) + 10); }

function valueNoise(x, y, seed) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = smootherstep(xf), v = smootherstep(yf);
  const a = hash2(xi, yi, seed), b = hash2(xi + 1, yi, seed);
  const c = hash2(xi, yi + 1, seed), d = hash2(xi + 1, yi + 1, seed);
  return (a + (b - a) * u) + ((c + (d - c) * u) - (a + (b - a) * u)) * v;
}

/* Поворот координат между октавами.

   Value-шум строится на целочисленной решётке, поэтому его особенности
   выстраиваются вдоль осей X и Z. Если складывать октавы без поворота,
   решётка проступает в рельефе прямоугольными гребнями — на оригинальных
   картах такого нет. Поворот примерно на 31 градус за октаву разрушает
   совпадение решёток и убирает регулярность. */
const ROT_C = Math.cos(0.54), ROT_S = Math.sin(0.54);

/* Персистенция — во сколько раз слабеет каждая следующая октава.

   Ключевой момент: вклад октавы в УКЛОН равен её амплитуде, делённой на её
   длину волны, то есть amp * freq. При обычной персистенции 0.5 и удвоении
   частоты это произведение равно 0.5 * 2.03 = 1.015 — то есть каждая октава
   добавляет к крутизне столько же, сколько предыдущая, и самая мелкая деталь
   торчит наравне с крупной формой рельефа. Именно так выглядит «детали торчат
   слишком сильно».

   При 0.40 произведение равно 0.81: вклад мелких октав в уклон убывает,
   мелочь остаётся видимой, но перестаёт спорить с общей формой. */
const PERSISTENCE = 0.40;

/** Обычный фрактальный шум, 0..1. Для холмов. */
function fbm(x, y, seed, octaves = 4) {
  let sum = 0, amp = 1, norm = 0;
  let px = x, py = y;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise(px, py, seed + i * 101) * amp;
    norm += amp;
    amp *= PERSISTENCE;
    const nx = (px * ROT_C - py * ROT_S) * 2.03;
    py = (px * ROT_S + py * ROT_C) * 2.03;
    px = nx;
  }
  return sum / norm;
}

/* Гребневой шум, 0..1. Даёт хребты, а не бугры — для гор.

   Классический вариант возводит гребень в квадрат, но от этого вершина
   становится острой: в игре такие горы выглядят иголками и нитями.
   Вместо квадрата берём smoothstep — у неё производная в единице равна нулю,
   поэтому гребень наверху уплощается и получается хребет с внятной шириной,
   а не лезвие. Замеры на оригинальных картах: медианная полутолщина
   возвышенностей 28.8 юнита, с квадратом выходило 13-18. */
function ridged(x, y, seed, octaves = 4) {
  let sum = 0, amp = 1, norm = 0;
  let px = x, py = y;
  for (let i = 0; i < octaves; i++) {
    const v = 1 - Math.abs(valueNoise(px, py, seed + i * 211) * 2 - 1);
    sum += v * v * (3 - 2 * v) * amp;
    norm += amp;
    amp *= PERSISTENCE;
    const nx = (px * ROT_C - py * ROT_S) * 2.11;
    py = (px * ROT_S + py * ROT_C) * 2.11;
    px = nx;
  }
  return sum / norm;
}

// -------------------------------------------------------------- утилиты

const clampN = (v, a, b) => v < a ? a : v > b ? b : v;

function rectFor(cr, cc, Rcells, n) {
  const r0 = Math.max(0, Math.floor(cr - Rcells)), r1 = Math.min(n - 1, Math.ceil(cr + Rcells));
  const c0 = Math.max(0, Math.floor(cc - Rcells)), c1 = Math.min(n - 1, Math.ceil(cc + Rcells));
  return (r1 < r0 || c1 < c0) ? null : { r0, c0, r1, c1 };
}

/** Профиль купола: 1 в центре, 0 на краю, гладкий стык с землёй. */
function domeProfile(t) { const s = 1 - t * t; return s * s; }

// --------------------------------------------------------------- холм

/* Купол с фрактальным шумом. Высота выведена из требования по уклону.

   У профиля f(t) = (1-t^2)^2 производная f'(t) = -4t(1-t^2), её максимум
   достигается при t = 1/sqrt(3) и равен 8/(3*sqrt(3)) = 1.5396.
   Уклон в мировых единицах = H * 1.5396 / radius, поэтому для 25 градусов
   (tan 25 = 0.4663) получается H = 0.303 * radius — потолок ползунка силы. */
function brushHill(h, n, cr, cc, opts) {
  const R = opts.radius / CELL;
  const rect = rectFor(cr, cc, R, n);
  if (!rect) return null;
  const H = (opts.strength / 100) * 0.303 * opts.radius * (opts.invert ? -1 : 1);
  const detail = opts.detail / 100;
  const seed = opts.seed | 0;
  const nf = 2.2 / R;               // шум крупнее для крупных холмов

  for (let r = rect.r0; r <= rect.r1; r++) {
    for (let c = rect.c0; c <= rect.c1; c++) {
      const t = Math.hypot(c - cc, r - cr) / R;
      if (t >= 1) continue;
      let amp = domeProfile(t);
      if (detail > 0) {
        const nz = fbm(c * nf, r * nf, seed, 4) * 2 - 1;
        amp *= (1 + nz * detail * 0.65);
      }
      const i = r * n + c;
      h[i] = clampN(h[i] + H * amp, 0, HMAX);
    }
  }
  return rect;
}

// ------------------------------------------------------------ площадка

/* Ровный пятак под поселение. Внутренние 60% радиуса — строго одна высота,
   дальше плавный откос к исходному рельефу. Дефолтный радиус 60 юнитов:
   p90 реальных плоских площадок в оригинале — 50-80. */
function brushPad(h, n, cr, cc, opts) {
  const R = opts.radius / CELL;
  const rect = rectFor(cr, cc, R, n);
  if (!rect) return null;
  const target = opts.target;
  const amt = opts.strength / 100;
  const inner = 0.35 + 0.5 * (opts.hardness / 100);   // доля радиуса без откоса

  for (let r = rect.r0; r <= rect.r1; r++) {
    for (let c = rect.c0; c <= rect.c1; c++) {
      const t = Math.hypot(c - cc, r - cr) / R;
      if (t >= 1) continue;
      let w;
      if (t <= inner) w = 1;
      else w = smootherstep(1 - (t - inner) / (1 - inner));
      const i = r * n + c;
      h[i] += (target - h[i]) * w * amt;
    }
  }
  return rect;
}

// -------------------------------------------------------------- водоём

/* Выемка чаши ниже уровня воды с пологим берегом. Дно уходит на depth
   ниже уровня, берег плавно выходит к исходному рельефу. */
function brushBasin(h, n, cr, cc, opts) {
  const R = opts.radius / CELL;
  const rect = rectFor(cr, cc, R, n);
  if (!rect) return null;
  const level = opts.level;
  const depth = Math.max(1, (opts.strength / 100) * 40);
  const shore = 0.72;              // доля радиуса, где дно переходит в берег
  const seedB = (opts.seed | 0) + 977;

  for (let r = rect.r0; r <= rect.r1; r++) {
    for (let c = rect.c0; c <= rect.c1; c++) {
      /* Контур возмущаем шумом, иначе озеро выходит идеальным кругом —
         в оригинале таких не бывает. Радиус гуляет в пределах ±25%. */
      const ang = Math.atan2(r - cr, c - cc);
      const wob = 0.75 + 0.5 * fbm(
        Math.cos(ang) * 2.4 + 8, Math.sin(ang) * 2.4 + 8, seedB, 3);
      const t = Math.hypot(c - cc, r - cr) / (R * wob);
      if (t >= 1) continue;
      const i = r * n + c;
      // целевая высота дна: чаша от (level - depth) в центре до level у берега
      let target;
      if (t <= shore) {
        const u = t / shore;
        target = level - depth * (1 - u * u);
      } else {
        const u = (t - shore) / (1 - shore);
        target = level + (h[i] - level) * smootherstep(u);
      }
      if (target < h[i]) h[i] = clampN(target, 0, HMAX);
    }
  }
  return rect;
}

// --------------------------------------------------------------- дорога

/* Террасирование вдоль ломаной.

   Профиль взят из замеров оригинала: полотно плоское в пределах +-16 юнитов
   (медианное отклонение 0.40), после +-24 начинает подниматься, к +-64 терраса
   кончается. Профиль симметричный — в оригинале терраса центрирована на оси,
   а не врезана односторонне.

   Продольный уклон приводится к цели итеративно: медиана в оригинале 1.05,
   p90 = 6.46, поэтому по умолчанию целимся в 7 градусов. */
function roadApply(h, n, points, opts) {
  if (!points || points.length < 2) return null;

  const step = 16 / CELL;                  // шаг ресемплинга в ячейках
  const half = opts.roadWidth / CELL;      // полуширина полотна

  /* Плечо, где терраса сходит на нет.

     Было half*3.2 (~51 юнит) — и это создавало искусственный обрыв: полотно
     срезано ровно, а дальше рельеф не тронут, стык получался круче исходного
     склона. Замер показал отклонение 22 юнита на ±48 против 6.7 у нетронутого
     рельефа, то есть дорога делала местность ХУЖЕ, чем была.

     В оригинале коридор остаётся пологим до ±64 (отклонение 2.48 и 4.00),
     значит блендиться надо заметно дальше полотна. */
  const shoulder = half * (opts.shoulder || 6.0);

  /* Обочина: ровная полка шире полотна.

     Замер оригинала: под дорогой рельеф плоский заметно дальше самой дороги.
     Расстояние, на котором высота уходит от осевой больше чем на юнит, —
     32 юнита на r4m1 и r4m2, 20-24 на r1m1, r1m2 и r2m1, тогда как в
     случайной точке карты это 8-16. То есть полка вдвое-втрое шире фона, и
     именно она читается в игре как обочина.

     Насыпи в оригинале НЕТ: на равнине (рельеф вокруг гуляет меньше трёх
     юнитов) медианный профиль поперёк дороги — нули на всём протяжении
     ±64 юнита, на r1m2 и r2m1 даже небольшая выемка в полюнита. Поэтому
     подъём вынесен отдельным параметром: художественное решение, а не
     воспроизведение оригинала. */
  const verge = Math.max(half, (opts.verge === undefined ? 32 : opts.verge) / CELL);
  const embank = opts.embank || 0;
  const maxG = Math.tan((opts.maxGrade || 7) * Math.PI / 180) * CELL;  // на ячейку

  // 1. ресемплинг ломаной с постоянным шагом
  const pts = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i], b = points[i + 1];
    const d = Math.hypot(b.c - a.c, b.r - a.r);
    const k = Math.max(1, Math.round(d / step));
    for (let j = 0; j < k; j++) {
      const t = j / k;
      pts.push({ r: a.r + (b.r - a.r) * t, c: a.c + (b.c - a.c) * t });
    }
  }
  pts.push({ r: points[points.length - 1].r, c: points[points.length - 1].c });

  // 2. высоты оси по текущему рельефу
  const elev = pts.map(p => {
    const r = clampN(Math.round(p.r), 0, n - 1), c = clampN(Math.round(p.c), 0, n - 1);
    return h[r * n + c];
  });

  // 3. сглаживание профиля и приведение продольного уклона к пределу
  for (let pass = 0; pass < 24; pass++) {
    for (let i = 1; i < elev.length - 1; i++)
      elev[i] = elev[i] * 0.4 + (elev[i - 1] + elev[i + 1]) * 0.3;
    // прямой и обратный проход, чтобы уклон не превышал предел
    for (let i = 1; i < elev.length; i++) {
      const d = Math.hypot(pts[i].c - pts[i - 1].c, pts[i].r - pts[i - 1].r) || 1;
      const lim = maxG * d;
      if (elev[i] - elev[i - 1] > lim) elev[i] = elev[i - 1] + lim;
      if (elev[i - 1] - elev[i] > lim) elev[i] = elev[i - 1] - lim;
    }
    for (let i = elev.length - 2; i >= 0; i--) {
      const d = Math.hypot(pts[i + 1].c - pts[i].c, pts[i + 1].r - pts[i].r) || 1;
      const lim = maxG * d;
      if (elev[i] - elev[i + 1] > lim) elev[i] = elev[i + 1] + lim;
      if (elev[i + 1] - elev[i] > lim) elev[i] = elev[i + 1] - lim;
    }
  }

  /* 4. Врезка террасы.

     Обходим ОТРЕЗКИ оси, а не точки, и для каждой ячейки берём проекцию на
     ближайший отрезок с ЛИНЕЙНОЙ интерполяцией высоты вдоль него.

     Если вместо этого брать высоту ближайшей точки, профиль вырождается в
     лестницу: внутри «владений» каждой точки высота постоянна, а на границе
     между ними стоит ступенька в полную разницу высот. Продольный уклон тогда
     превышает заданный предел — на замере предел 7° давал фактические 9.8°. */
  let r0 = n, c0 = n, r1 = -1, c1 = -1;
  for (const p of pts) {
    r0 = Math.min(r0, Math.floor(p.r - shoulder)); r1 = Math.max(r1, Math.ceil(p.r + shoulder));
    c0 = Math.min(c0, Math.floor(p.c - shoulder)); c1 = Math.max(c1, Math.ceil(p.c + shoulder));
  }
  r0 = Math.max(0, r0); c0 = Math.max(0, c0);
  r1 = Math.min(n - 1, r1); c1 = Math.min(n - 1, c1);
  if (r1 < r0 || c1 < c0) return null;

  const W = c1 - c0 + 1, Hh = r1 - r0 + 1;
  const bestD = new Float32Array(W * Hh).fill(Infinity);
  const bestH = new Float32Array(W * Hh);
  const reach = Math.ceil(shoulder) + 1;

  for (let si = 0; si < pts.length - 1; si++) {
    const a = pts[si], b = pts[si + 1];
    const abr = b.r - a.r, abc = b.c - a.c;
    const len2 = abr * abr + abc * abc;
    if (len2 === 0) continue;

    const sr0 = Math.max(r0, Math.floor(Math.min(a.r, b.r) - reach));
    const sr1 = Math.min(r1, Math.ceil(Math.max(a.r, b.r) + reach));
    const sc0 = Math.max(c0, Math.floor(Math.min(a.c, b.c) - reach));
    const sc1 = Math.min(c1, Math.ceil(Math.max(a.c, b.c) + reach));

    for (let r = sr0; r <= sr1; r++) {
      const rowOff = (r - r0) * W - c0;
      for (let c = sc0; c <= sc1; c++) {
        // проекция точки на отрезок, u зажат в [0,1]
        let u = ((r - a.r) * abr + (c - a.c) * abc) / len2;
        u = u < 0 ? 0 : u > 1 ? 1 : u;
        const pr = a.r + abr * u, pc = a.c + abc * u;
        const d = Math.hypot(c - pc, r - pr);
        if (d > shoulder) continue;
        const k = rowOff + c;
        if (d < bestD[k]) {
          bestD[k] = d;
          bestH[k] = elev[si] + (elev[si + 1] - elev[si]) * u;
        }
      }
    }
  }

  const amt = opts.strength / 100;
  let touched = false;
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const k = (r - r0) * W + (c - c0);
      const d = bestD[k];
      if (!isFinite(d)) continue;
      /* Три зоны. Полотно и обочина — ровная полка, поднятая на насыпь и
         сходящая к осевой высоте у края обочины. Дальше — плавный переход
         к нетронутому рельефу. */
      let target, w;
      if (d <= verge) {
        const lift = d <= half ? 1 : 1 - (d - half) / (verge - half || 1);
        target = bestH[k] + embank * lift;
        w = 1;
      } else {
        target = bestH[k];
        w = shoulder > verge ? smootherstep(1 - (d - verge) / (shoulder - verge)) : 0;
      }
      const i = r * n + c;
      h[i] = clampN(h[i] + (target - h[i]) * w * amt, 0, HMAX);
      touched = true;
    }
  }
  return touched ? { r0, c0, r1, c1 } : null;
}

// ------------------------------------------------- базовый рельеф

/* Заполняет всю карту правдоподобным рельефом — с этого начинается карта с нуля.

   Простой фрактальный шум не годится: он даёт равномерно-холмистую поверхность,
   а почерк оригинала — это широкие ровные днища долин, зажатые между резкими
   стенками. Поэтому складываем два слоя:

     - низкочастотный fbm задаёт крупную форму (где вообще возвышенности);
     - гребневой шум даёт стенки и хребты.

   Дальше по низинам проходим кривой, поджимающей их к плоскому: именно она
   даёт долю ровной площади, а не сглаживание.

   Цель по оригиналу (восемь карт без r4m1): уклон менее 3 градусов на 21% площади,
   медиана 13, p90 43.5. Проверяется в tools/check_base.js. */
function generateBase(h, n, opts) {
  const seed = opts.seed | 0;
  const base = opts.base;                      // высота днища
  const relief = opts.relief;                  // перепад до вершин
  const scale = (opts.scale || 800) / CELL;    // размер крупной формы в ячейках
  const rough = (opts.roughness === undefined ? 60 : opts.roughness) / 100;
  const flat = (opts.flatness === undefined ? 60 : opts.flatness) / 100;

  const f1 = 1 / scale;
  const f2 = 2.7 / scale;

  /* Проход 1: сырое поле.

     Нормализация обязательна. Значения fbm скучены вокруг 0.5 и полный
     диапазон 0..1 практически недостижим, поэтому без растяжки по факту
     используется лишь треть заявленного перепада, и рельеф выходит вдвое
     положе оригинала (медиана 3 градуса вместо 13). */
  const raw = new Float32Array(n * n);
  let lo = Infinity, hi = -Infinity;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const low = fbm(c * f1, r * f1, seed, 4);
      const rg = ridged(c * f2, r * f2, seed + 313, 5);
      // крупная форма плюс хребты, вес хребтов растёт с высотой
      const idx = r * n + c;
      /* Гребень берём в первой степени. Раньше стояло rg*rg, а сама ridged()
         уже возводила в квадрат — суммарно четвёртая степень, и хребты
         вырождались в нити толщиной в одну-две ячейки. */
      raw[idx] = low * (1 - 0.45 * rough) + rg * (0.30 + 0.55 * rough) * low;
      /* Границы считаем ПО СОХРАНЁННОМУ значению, а не по исходному double.
         Запись в Float32Array округляет, и минимум, снятый до округления,
         может оказаться больше того, что реально лежит в массиве. Тогда
         (raw[i] - lo) уходит в маленький минус, а Math.pow от отрицательного
         основания с дробной степенью даёт NaN — ровно одна испорченная
         ячейка на карту, которая молча утекала в displace.bin. */
      const v = raw[idx];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  const span = hi > lo ? hi - lo : 1;

  /* Проход 2: растяжка на полный диапазон, поджатие низин, запись высот.

     Всё, что ниже колена, сминается степенной кривой в узкую полосу высот —
     это и создаёт широкие ровные днища долин, характерные для оригинала.
     Всё, что выше, растягивается линейно и даёт склоны и стенки.

     Показатель степени и ширина полосы управляются одним ползунком: при
     слабом поджатии рельеф выходит равномерно-холмистым (доля площади положе
     3 градусов около 10% против 21% в оригинале). */
  const knee = 0.25 + 0.35 * flat;          // какая доля размаха считается низиной
  const power = 1.6 + 2.6 * flat;           // насколько круто она сминается

  const kneeOut = knee * (0.30 - 0.18 * flat);  // сколько высоты достаётся низине

  /* Верхняя ветвь линейная — намеренно.

     Пробовал выполаживать её к вершинам кривой 1-(1-u)^p, чтобы получить
     плоские вершины: стало хуже, p90 уклона ушёл на 55.8 против цели 43.5.
     Заодно выяснилось, что метрика «уклон в верхних 15% высот» для сравнения
     разных кривых передачи не годится — сжатый верх втягивает в маску крутые
     стенки, и число растёт, хотя вершины при этом ровнее. */
  const upper = (1 - kneeOut) / (1 - knee);

  for (let i = 0; i < raw.length; i++) {
    let v = (raw[i] - lo) / span;
    v = v < knee
      ? kneeOut * Math.pow(v / knee, power)
      : kneeOut + (v - knee) * upper;
    h[i] = clampN(base + relief * v, 0, HMAX);
  }
  return { r0: 0, c0: 0, r1: n - 1, c1: n - 1 };
}

// ---------------------------------------------------- обод карты

/* Горная рамка по периметру — она есть во всех оригинальных картах и держит
   игрока внутри. Поднимает края, оставляя внутреннюю часть нетронутой. */
function applyRim(h, n, opts) {
  const width = opts.width / CELL;
  const rise = opts.height;
  const seed = opts.seed | 0;
  const nf = 0.06;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const d = Math.min(r, c, n - 1 - r, n - 1 - c);
      if (d >= width) continue;
      const t = 1 - d / width;
      const amp = smootherstep(t);
      const rg = ridged(c * nf, r * nf, seed, 4);
      const i = r * n + c;
      h[i] = clampN(h[i] + rise * amp * (0.55 + 0.75 * rg), 0, HMAX);
    }
  }
  return { r0: 0, c0: 0, r1: n - 1, c1: n - 1 };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    brushHill, brushPad, brushBasin,
    roadApply, applyRim, generateBase, fbm, ridged, valueNoise,
  };
}
