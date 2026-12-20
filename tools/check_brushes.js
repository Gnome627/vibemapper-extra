'use strict';
/* Проверка, что умные кисти дают заявленные в FORMAT.md уклоны.

   Запуск из корня установки игры:
       node vibemapper/tools/check_brushes.js

   Кисти калибровались по оригинальным картам, и обещания в комментариях
   (холм ~25 градусов, дорога не круче заданного предела, площадка ровная)
   должны выполняться на самом деле, а не только на бумаге. */

const fs = require('fs');
const path = require('path');
const B = require('../static/brushes.js');
const W = require('../static/water.js');

const CELL = 8;
const DEG = 180 / Math.PI;

function flat(n, h) { return new Float32Array(n * n).fill(h); }

/** Уклоны в градусах по всей сетке. */
function slopes(h, n) {
  const out = [];
  for (let r = 1; r < n - 1; r++) {
    for (let c = 1; c < n - 1; c++) {
      const gx = (h[r * n + c + 1] - h[r * n + c - 1]) / (2 * CELL);
      const gy = (h[(r + 1) * n + c] - h[(r - 1) * n + c]) / (2 * CELL);
      out.push(Math.atan(Math.hypot(gx, gy)) * DEG);
    }
  }
  return out;
}

function pct(arr, p) {
  const s = arr.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * p / 100))];
}

let failures = 0;
function check(label, actual, lo, hi, unit = '°') {
  const ok = actual >= lo && actual <= hi;
  if (!ok) failures++;
  const f = v => (Math.abs(v - Math.round(v)) < 1e-9 ? String(Math.round(v)) : v.toFixed(1));
  console.log(`  ${ok ? 'OK  ' : 'МИМО'} ${label.padEnd(42)} ${actual.toFixed(1)}${unit}` +
    `  ожидалось ${f(lo)}..${f(hi)}${unit}`);
}

const n = 256;

console.log('\n=== ХОЛМ: на полной силе целимся в ~25 градусов ===');
for (const strength of [50, 100]) {
  const h = flat(n, 300);
  B.brushHill(h, n, n / 2, n / 2, {
    radius: 400, strength, hardness: 55, detail: 0, seed: 1, invert: false,
  });
  const s = slopes(h, n);
  const peak = Math.max(...s);
  const rise = Math.max(...h) - 300;
  console.log(`  сила ${strength}: подъём ${rise.toFixed(1)} юнитов, макс. уклон ${peak.toFixed(1)}°`);
  if (strength === 100) check('холм, сила 100, максимальный уклон', peak, 22, 28);
}

console.log('\n=== ПЛОЩАДКА: внутренняя часть должна стать ровной ===');
{
  const h = flat(n, 300);
  // сначала нагадим рельефом, потом выровняем
  B.brushHill(h, n, n / 2, n / 2, { radius: 600, strength: 80, hardness: 55, detail: 90, seed: 3, invert: false });
  const before = h[(n / 2) * n + n / 2];
  B.brushPad(h, n, n / 2, n / 2, {
    radius: 240, strength: 100, hardness: 55, target: before,
  });
  // уклон в центральных 10 ячейках
  let worst = 0;
  for (let r = n / 2 - 5; r <= n / 2 + 5; r++)
    for (let c = n / 2 - 5; c <= n / 2 + 5; c++) {
      const gx = (h[r * n + c + 1] - h[r * n + c - 1]) / (2 * CELL);
      const gy = (h[(r + 1) * n + c] - h[(r - 1) * n + c]) / (2 * CELL);
      worst = Math.max(worst, Math.atan(Math.hypot(gx, gy)) * DEG);
    }
  console.log(`  максимальный уклон внутри площадки: ${worst.toFixed(3)}°`);
  check('площадка, уклон внутри', worst, 0, 1);
}

console.log('\n=== ДОРОГА: продольный уклон не должен превышать предел ===');
{
  const root = process.cwd();
  const p = path.join(root, 'data', 'maps', 'r1m1', 'displace.bin');
  const raw = fs.readFileSync(p);
  const h = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
  const N = Math.round(Math.sqrt(h.length));

  // трасса через пересечённую местность
  const pts = [
    { r: 120, c: 120 }, { r: 180, c: 200 }, { r: 260, c: 240 }, { r: 340, c: 330 },
  ];
  for (const maxGrade of [3, 7, 15]) {
    const hh = h.slice();
    B.roadApply(hh, N, pts, { roadWidth: 16, maxGrade, strength: 100 });

    // меряем уклон вдоль оси уже врезанной дороги
    const samples = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const d = Math.hypot(b.c - a.c, b.r - a.r), k = Math.round(d / 2);
      for (let j = 0; j <= k; j++) {
        const t = j / k;
        const r = Math.round(a.r + (b.r - a.r) * t), c = Math.round(a.c + (b.c - a.c) * t);
        samples.push({ r, c, h: hh[r * N + c] });
      }
    }
    const grades = [];
    for (let i = 1; i < samples.length; i++) {
      const d = Math.hypot(samples[i].c - samples[i - 1].c, samples[i].r - samples[i - 1].r) * CELL;
      if (d < 1) continue;
      grades.push(Math.atan(Math.abs(samples[i].h - samples[i - 1].h) / d) * DEG);
    }
    const mx = Math.max(...grades);
    console.log(`  предел ${maxGrade}°: медиана ${pct(grades, 50).toFixed(2)}°, ` +
      `p90 ${pct(grades, 90).toFixed(2)}°, максимум ${mx.toFixed(2)}°`);
    check(`дорога, предел ${maxGrade}°, максимум вдоль оси`, mx, 0, maxGrade + 0.6);
  }

  /* Поперечный профиль: полотно должно быть плоским в пределах ±16.

     Выборка билинейная. С округлением до целой ячейки замер ловил собственную
     ошибку дискретизации (0.88 юнита на ±8) вместо шероховатости террасы. */
  const hh = h.slice();
  B.roadApply(hh, N, pts, { roadWidth: 16, maxGrade: 7, strength: 100 });

  const sampler = arr => (r, c) => {
    const r0 = Math.floor(r), c0 = Math.floor(c);
    const fr = r - r0, fc = c - c0;
    const g = (rr, cc) => arr[Math.min(N - 1, Math.max(0, rr)) * N + Math.min(N - 1, Math.max(0, cc))];
    return g(r0, c0) * (1 - fr) * (1 - fc) + g(r0, c0 + 1) * (1 - fr) * fc
         + g(r0 + 1, c0) * fr * (1 - fc) + g(r0 + 1, c0 + 1) * fr * fc;
  };
  const sample = sampler(hh);
  const sampleRaw = sampler(h);      // тот же рельеф БЕЗ дороги — базовая линия

  const a = pts[1], b = pts[2];
  const L = Math.hypot(b.c - a.c, b.r - a.r);
  // перпендикуляр к (dr, dc) это (-dc, dr): скалярное произведение обязано быть нулём
  const dr = (b.r - a.r) / L, dc = (b.c - a.c) / L;
  const px = -dc, pz = dr;
  const OFFS = [8, 16, 24, 32, 48, 64];
  const prof = {}, base = {};
  for (const off of OFFS) { prof[off] = []; base[off] = []; }
  for (let k = 1; k < 25; k++) {
    const t = k / 25;
    const mr = a.r + (b.r - a.r) * t, mc = a.c + (b.c - a.c) * t;
    const axis = sample(mr, mc), axisRaw = sampleRaw(mr, mc);
    for (const off of OFFS) {
      const d = off / CELL;
      prof[off].push(Math.abs(sample(mr + px * d, mc + pz * d) - axis));
      prof[off].push(Math.abs(sample(mr - px * d, mc - pz * d) - axis));
      base[off].push(Math.abs(sampleRaw(mr + px * d, mc + pz * d) - axisRaw));
      base[off].push(Math.abs(sampleRaw(mr - px * d, mc - pz * d) - axisRaw));
    }
  }
  console.log('  поперечный профиль, медиана по 24 сечениям (юниты):');
  console.log('    смещение   с дорогой   рельеф как есть   оригинал игры');
  const ORIG = { 8: 0.20, 16: 0.40, 24: 0.71, 32: 1.18, 48: 2.48, 64: 4.00 };
  for (const off of OFFS)
    console.log(`    ±${String(off).padStart(2)}         ${pct(prof[off], 50).toFixed(2).padStart(6)}` +
      `      ${pct(base[off], 50).toFixed(2).padStart(8)}        ${ORIG[off].toFixed(2).padStart(6)}`);
  check('дорога: полотно плоское в пределах ±16', pct(prof[16], 50), 0, 0.5, ' юн.');

  /* Дорога не должна создавать обрыв по краю плеча.

     Мерить это перепадом высот нельзя: у честной выемки грунт по краям и
     обязан стоять высоко над полотном, так что перепад смешивает глубину
     врезки с шероховатостью. Признак обрыва — КРУТИЗНА, поэтому сравниваем
     максимальный уклон в коридоре до и после врезки. */
  const corridorSlope = arr => {
    let worst = 0;
    for (let k = 1; k < 25; k++) {
      const t = k / 25;
      const mr = a.r + (b.r - a.r) * t, mc = a.c + (b.c - a.c) * t;
      for (let d = -14; d <= 14; d++) {
        const r = Math.round(mr + px * d), c = Math.round(mc + pz * d);
        if (r < 1 || c < 1 || r >= N - 1 || c >= N - 1) continue;
        const gx = (arr[r * N + c + 1] - arr[r * N + c - 1]) / (2 * CELL);
        const gy = (arr[(r + 1) * N + c] - arr[(r - 1) * N + c]) / (2 * CELL);
        worst = Math.max(worst, Math.atan(Math.hypot(gx, gy)) * DEG);
      }
    }
    return worst;
  };
  const slopeBefore = corridorSlope(h), slopeAfter = corridorSlope(hh);
  console.log(`  максимальный уклон в коридоре: было ${slopeBefore.toFixed(1)}°, ` +
    `стало ${slopeAfter.toFixed(1)}°`);
  check('дорога не сделала коридор круче, чем был', slopeAfter, 0, slopeBefore + 2);
}

console.log('\n=== ОБОД КАРТЫ ===');
{
  const h = flat(n, 300);
  B.applyRim(h, n, { width: 320, height: 150, seed: 5 });
  const centre = h[(n / 2) * n + n / 2];
  const edge = h[0 * n + (n / 2)];
  console.log(`  центр ${centre.toFixed(1)}, край ${edge.toFixed(1)}, перепад ${(edge - centre).toFixed(1)}`);
  check('обод: центр не тронут', Math.abs(centre - 300), 0, 0.01, ' юн.');
  check('обод: край поднят', edge - centre, 80, 260, ' юн.');
}

/* Дыры в воде вдоль берега.

   Тайл воды 32 юнита, ячейка рельефа 8, и минимум тайла берётся по его 4x4
   вершинам — а поверхность внутри тайла натянута ещё и на вершины соседа.
   Значит у вершины ниже уровня воды все четыре примыкающих к ней тайла
   обязаны быть водой, иначе в игре вдоль берега видна дыра. Полоса запаса
   в static/water.js ровно это и гарантирует; проверяем, что гарантия есть. */
function uncoveredVertices(h, n, water, wn, level) {
  let bad = 0;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (h[r * n + c] >= level) continue;
      const trs = [r >> 2], tcs = [c >> 2];
      if (r % 4 === 0 && r > 0) trs.push((r >> 2) - 1);
      if (c % 4 === 0 && c > 0) tcs.push((c >> 2) - 1);
      for (const tr of trs) for (const tc of tcs) if (!water[tr * wn + tc]) { bad++; }
    }
  }
  return bad;
}

/** Ложе озера с рваным берегом: чаша плюс волна по краю. */
function bowl(n, level) {
  const h = new Float32Array(n * n);
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const dr = r - n / 2, dc = c - n / 2;
      const d = Math.hypot(dr, dc);
      const wob = 5 * Math.sin(Math.atan2(dr, dc) * 7) + 3 * Math.sin(d * 0.7);
      h[r * n + c] = level - 18 + (d + wob) * 0.42;
    }
  }
  return h;
}

console.log('\n=== ВОДА: НЕ ОСТАЁТСЯ ЛИ ДЫР ВДОЛЬ БЕРЕГА ===');
{
  const level = 280, wn = n / 4;
  const h = bowl(n, level);

  // как было бы без полосы запаса: тайл водой считается только по своему минимуму
  const minima = W.tileMinima(h, n);
  const bare = new Uint16Array(wn * wn);
  for (let i = 0; i < bare.length; i++) if (minima[i] < level) bare[i] = 1;
  const holesBare = uncoveredVertices(h, n, bare, wn, level);
  console.log(`  без запаса: ${holesBare} вершин под водой без тайла над ними`);
  check('без полосы запаса дыры есть (проверка не холостая)', holesBare, 1, 1e9, '');

  const auto = W.generateWater(h, n, level, 1);
  let tiles = 0; for (let i = 0; i < auto.length; i++) if (auto[i]) tiles++;
  const holesAuto = uncoveredVertices(h, n, auto, wn, level);
  console.log(`  заливка: ${tiles} тайлов, дыр ${holesAuto}`);
  check('заливка не оставляет дыр у берега', holesAuto, 0, 0, '');

  // кисть: один мазок радиусом на всё озеро
  const painted = new Uint16Array(wn * wn);
  W.paintWater(painted, minima, wn, wn / 2, wn / 2, wn / 2, level, false);
  let pt = 0; for (let i = 0; i < painted.length; i++) if (painted[i]) pt++;
  const holesPaint = uncoveredVertices(h, n, painted, wn, level);
  console.log(`  кисть: ${pt} тайлов, дыр ${holesPaint}`);
  check('кисть воды не оставляет дыр у берега', holesPaint, 0, 0, '');

  // повторный мазок по тому же месту не должен расширять полосу
  W.paintWater(painted, minima, wn, wn / 2, wn / 2, wn / 2, level, false);
  W.paintWater(painted, minima, wn, wn / 2, wn / 2, wn / 2, level, false);
  let pt3 = 0; for (let i = 0; i < painted.length; i++) if (painted[i]) pt3++;
  console.log(`  после трёх мазков: ${pt3} тайлов`);
  check('полоса запаса не ползёт от повторных мазков', pt3 - pt, 0, 0, '');

  /* Дозаливка полосы на готовой карте — ею чинится вода, нарисованная до
     появления запаса, и она обязана быть идемпотентной. */
  const fixed = bare.slice();
  for (let i = 0; i < fixed.length; i++) if (fixed[i]) fixed[i] = Math.round(level / 0.12);
  const added1 = W.fillWaterMargin(fixed, h, n);
  const added2 = W.fillWaterMargin(fixed, h, n);
  const holesFixed = uncoveredVertices(h, n, fixed, wn, level);
  console.log(`  дозаливка полосы: добавлено ${added1}, повторно ${added2}, дыр ${holesFixed}`);
  check('дозаливка закрывает дыры на готовой карте', holesFixed, 0, 0, '');
  check('дозаливка идемпотентна', added2, 0, 0, '');

  /* То же на настоящем рельефе: у синтетической чаши берег гладкий, а на
     r1m1 он рваный, и угловых случаев там на порядок больше. */
  const raw = fs.readFileSync(path.join(process.cwd(), 'data', 'maps', 'r1m1', 'displace.bin'));
  const rh = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
  const rn = Math.round(Math.sqrt(rh.length)), rwn = rn / 4, rlevel = 286.44;
  const rmin = W.tileMinima(rh, rn);
  const rbare = new Uint16Array(rwn * rwn);
  for (let i = 0; i < rbare.length; i++) if (rmin[i] < rlevel) rbare[i] = 1;
  const rauto = W.generateWater(rh, rn, rlevel, 1);
  const rHolesBare = uncoveredVertices(rh, rn, rbare, rwn, rlevel);
  const rHoles = uncoveredVertices(rh, rn, rauto, rwn, rlevel);
  console.log(`  r1m1 на уровне ${rlevel}: без запаса дыр ${rHolesBare}, с запасом ${rHoles}`);
  check('r1m1: без запаса дыры есть', rHolesBare, 1, 1e9, '');
  check('r1m1: с запасом дыр нет', rHoles, 0, 0, '');

  // и полоса лежит НАД водой: её тайлы сухие, поэтому в игре их не видно
  let dry = 0;
  for (let i = 0; i < auto.length; i++) if (auto[i] && minima[i] >= level) dry++;
  console.log(`  из них под сушей: ${dry} тайлов (${(dry / tiles * 100).toFixed(1)}%)`);
  check('полоса запаса — заметная, но не половина воды', dry / tiles * 100, 1, 40, '%');
}

console.log();
if (failures) { console.log(`НЕ СОШЛОСЬ ПРОВЕРОК: ${failures}`); process.exit(1); }
console.log('Все кисти дают заявленные характеристики.');
