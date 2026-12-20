'use strict';
/* Подбор и проверка параметров генератора базового рельефа.

   Запуск:  node vibemapper/tools/check_base.js [--sweep]

   Без ключа проверяет, что дефолтные параметры дают распределение уклонов,
   близкое к оригинальным картам. С --sweep перебирает сетку параметров и
   показывает, какая комбинация ближе к цели.

   Цель взята по восьми основным картам без r4m1 (см. FORMAT.md):
   уклон < 3 на 21.3% площади, < 7 на 34.2%, < 15 на 54.2%,
   медиана 13.0, p90 43.5. */

const B = require('../static/brushes.js');

const CELL = 8, DEG = 180 / Math.PI, n = 512;
const TARGET = { lt3: 21.3, lt7: 34.2, lt15: 54.2, med: 13.0, p90: 43.5, p99: 64.0 };

function stats(h) {
  const s = [];
  for (let r = 1; r < n - 1; r++) {
    for (let c = 1; c < n - 1; c++) {
      const gx = (h[r * n + c + 1] - h[r * n + c - 1]) / (2 * CELL);
      const gy = (h[(r + 1) * n + c] - h[(r - 1) * n + c]) / (2 * CELL);
      s.push(Math.atan(Math.hypot(gx, gy)) * DEG);
    }
  }
  s.sort((a, b) => a - b);
  const p = q => s[Math.floor(s.length * q / 100)];
  const frac = t => {
    let lo = 0, hi = s.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (s[m] < t) lo = m + 1; else hi = m; }
    return lo / s.length * 100;
  };
  return { lt3: frac(3), lt7: frac(7), lt15: frac(15), med: p(50), p90: p(90), p99: p(99) };
}

/* Хвосты обязаны входить в метрику. Без них выигрывали настройки, идеально
   попадающие в доли пологой площади и медиану, но дающие p90 = 60 градусов
   против 43.5 у оригинала — то есть заметно более крутой рельеф. */
function err(t) {
  return Math.abs(t.lt3 - TARGET.lt3) + Math.abs(t.lt7 - TARGET.lt7)
       + Math.abs(t.lt15 - TARGET.lt15) + Math.abs(t.med - TARGET.med) * 2
       + Math.abs(t.p90 - TARGET.p90) + Math.abs(t.p99 - TARGET.p99);
}

function run(opts) {
  const h = new Float32Array(n * n);
  B.generateBase(h, n, opts);
  return { t: stats(h), h };
}

function line(label, t) {
  const f = (v, w) => v.toFixed(1).padStart(w);
  return label.padEnd(34) + '| ' + f(t.lt3, 5) + f(t.lt7, 6) + f(t.lt15, 6)
       + ' | ' + f(t.med, 5) + f(t.p90, 6) + f(t.p99, 6) + ' | ' + err(t).toFixed(1);
}

console.log('параметры                         |  <3°   <7°  <15° | медиана p90  p99 | ошибка');
console.log('-'.repeat(84));
console.log(line('ЦЕЛЬ (оригинал, 8 карт)',
  { lt3: 21.3, lt7: 34.2, lt15: 54.2, med: 13.0, p90: 43.5, p99: 64.0 }));
console.log('-'.repeat(84));

if (process.argv.includes('--sweep')) {
  const rows = [];
  for (const scale of [400, 600, 800, 1000]) {
    for (const roughness of [40, 60, 80, 100]) {
      for (const flatness of [40, 60, 75, 90, 100]) {
        const opts = { seed: 5, base: 230, relief: 300, scale, roughness, flatness };
        const { t } = run(opts);
        rows.push({ opts, t, e: err(t) });
      }
    }
  }
  rows.sort((a, b) => a.e - b.e);
  for (const r of rows.slice(0, 12)) {
    const o = r.opts;
    console.log(line('scale=' + o.scale + ' rough=' + o.roughness + ' flat=' + o.flatness, r.t));
  }
  console.log('\nЛучшая: scale=' + rows[0].opts.scale +
    ' roughness=' + rows[0].opts.roughness + ' flatness=' + rows[0].opts.flatness);
  process.exit(0);
}

// проверка дефолтов
const DEFAULTS = { seed: 5, base: 230, relief: 300, scale: 800, roughness: 60, flatness: 60 };
const { t } = run(DEFAULTS);
console.log(line('дефолт vibemapper', t));

let bad = 0;
const near = (label, actual, target, tol) => {
  const ok = Math.abs(actual - target) <= tol;
  if (!ok) bad++;
  console.log('  ' + (ok ? 'OK  ' : 'МИМО') + ' ' + label.padEnd(28) +
    actual.toFixed(1) + '  цель ' + target.toFixed(1) + ' ±' + tol);
};
console.log();
near('доля уклона < 3°', t.lt3, TARGET.lt3, 8);
near('доля уклона < 7°', t.lt7, TARGET.lt7, 9);
near('доля уклона < 15°', t.lt15, TARGET.lt15, 10);
near('медианный уклон', t.med, TARGET.med, 5);
near('p90 уклона', t.p90, TARGET.p90, 8);
near('p99 уклона', t.p99, TARGET.p99, 8);

console.log();
if (bad) { console.log('НЕ СОШЛОСЬ: ' + bad); process.exit(1); }
console.log('Базовый рельеф похож на оригинал по распределению уклонов.');
