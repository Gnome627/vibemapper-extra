'use strict';
/* Подбор экспозиции и доли ambient по оригинальным лайтмапам.

   Запуск из корня игры:  node vibemapper/tools/calib_light.js [карта]

   Освещение задаётся двумя числами: экспозицией (общая яркость) и долей
   ambient (контраст — чем её меньше, тем глубже тени). Подбираем их так,
   чтобы средняя яркость и разброс совпали с оригинальной текстурой игры.

   Эталонные mean/std замерены декодером PIL: в node декодера DXT1 нет,
   поэтому числа зафиксированы здесь. Пересчитать их можно скриптом
   check_lightmaps.py, он печатает те же величины по текущим файлам игры. */

const fs = require('fs');
const path = require('path');
const T = require('../static/texgen.js');
const W = require('../static/weather.js');

const mapName = process.argv[2] || 'r1m1';
const root = process.cwd();
const mapDir = path.join(root, 'data', 'maps', mapName);

/* Эталон: средняя яркость, разброс и нижние проценты гистограммы.

   Проценты добавлены после того, как выяснилось, что подбор по одним
   среднему и разбросу загоняет тени в чистый чёрный: у генератора было
   2.0% пикселей темнее 10 при 0.1% у оригинала, а первый процент 4 против
   21. Глазами это читается как грубые чёрные кляксы в оврагах. */
const REF = {
  r1m1: {
    sunrise: { mean: 85.4, std: 36.0, p1: 27.0, p5: 36.0 },
    day: { mean: 109.5, std: 49.3, p1: 17.0, p5: 36.0 },
    sunset: { mean: 93.7, std: 37.9, p1: 33.0, p5: 41.0 },
    night: { mean: 55.0, std: 22.0, p1: 21.0, p5: 24.0 },
  },
};

function readF32(p) { const b = fs.readFileSync(p); return new Float32Array(b.buffer, b.byteOffset, b.length / 4); }
function readU16(p) { const b = fs.readFileSync(p); return new Uint16Array(b.buffer, b.byteOffset, b.length / 2); }
function readText(p) { return fs.existsSync(p) ? fs.readFileSync(p, 'latin1') : ''; }

const h = readF32(path.join(mapDir, 'displace.bin'));
const n = Math.round(Math.sqrt(h.length));
let water = null, wn = n / 4;
const wp = path.join(mapDir, 'water.raw');
if (fs.existsSync(wp)) { water = readU16(wp); wn = Math.round(Math.sqrt(water.length)); }

const light = W.lightingFor(
  readText(path.join(root, 'data', 'maps', mapName + '.ssl')),
  readText(path.join(mapDir, 'weatherdetail.xml')),
  readText(path.join(root, 'data', 'weather.xml')));

const ref = REF[mapName];
if (!ref) {
  console.error(`нет эталонных замеров для ${mapName}, есть только: ${Object.keys(REF).join(', ')}`);
  process.exit(2);
}

/* Подбор идёт на 256, а экспорт на 1024: полный размер в переборе из 2295
   вариантов на каждое время неподъёмен. Разброс на 256 выходит чуть ниже
   из-за потери мелкой пятнистости, поэтому итог всё равно проверяется на
   полном размере скриптом check_albedo.py. */
const SIZE = 256;
const albedo = T.buildAlbedo(h, n, water, wn, { temp: 0.60, hum: 0.45, seed: 12345 }, SIZE);

function stats(arr) {
  let s = 0;
  for (let i = 0; i < arr.length; i++) s += arr[i];
  const m = s / arr.length;
  let v = 0;
  for (let i = 0; i < arr.length; i++) { const d = arr[i] - m; v += d * d; }
  // проценты считаем по гистограмме: сортировать миллион значений незачем
  const hist = new Uint32Array(256);
  for (let i = 0; i < arr.length; i++) hist[arr[i]]++;
  const pct = q => {
    const need = arr.length * q;
    let acc = 0;
    for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= need) return i; }
    return 255;
  };
  return { mean: m, std: Math.sqrt(v / arr.length), p1: pct(0.01), p5: pct(0.05) };
}

console.log(`Подбор по ${mapName}, погода ${light.weatherName}, ` +
  `SUN_AZIMUTH=${light.azimuth}\n`);
console.log('время'.padEnd(9) + 'эксп.'.padStart(7) + 'ambient'.padStart(9) +
  'тень'.padStart(7) + 'ср.'.padStart(8) + 'разброс'.padStart(9) +
  'p1'.padStart(6) + 'p5'.padStart(5) + '     эталон (ср/разб/p1/p5)');
console.log('-'.repeat(86));

const best = {};
for (const t of W.TIME_KEYS) {
  const sun = T.sunDirection(light.azimuth, light.ascention[t]);
  let bb = null;
  /* Жёсткость тени тоже подбираем: у дня солнце высоко, падающие тени
     короткие, и одной лишь долей ambient нужный контраст не набирается. */
  for (const soft of [0.8, 1.5, 2.5, 3.5, 5.0]) {
    const shadow = T.buildShadow(h, n, sun, soft);
    for (let e = 0.8; e <= 3.4; e += 0.1) {
      for (let a = 0.05; a <= 0.85; a += 0.05) {
        const img = T.shadeTime(albedo, h, n, water, wn, sun, shadow, {
          ambient: light.ambient[t], diffuse: light.diffuse[t],
          brightness: 1, ambientMix: a, exposure: e,
        }, SIZE);
        const st = stats(img);
        /* Веса: средняя яркость важнее всего — её видно сразу. Проценты
           нужны только чтобы тени не проваливались в чёрное, поэтому им
           хватает половинного веса. */
        const err = 2.0 * Math.abs(st.mean - ref[t].mean) / ref[t].mean
                  + 1.0 * Math.abs(st.std - ref[t].std) / ref[t].std
                  + 0.5 * Math.abs(st.p1 - ref[t].p1) / Math.max(ref[t].p1, 1)
                  + 0.5 * Math.abs(st.p5 - ref[t].p5) / Math.max(ref[t].p5, 1);
        if (!bb || err < bb.err) bb = { err, e, a, soft, st };
      }
    }
  }
  best[t] = bb;
  console.log(t.padEnd(9) + bb.e.toFixed(2).padStart(7) + bb.a.toFixed(2).padStart(9) +
    bb.soft.toFixed(1).padStart(7) +
    bb.st.mean.toFixed(1).padStart(8) + bb.st.std.toFixed(1).padStart(9) +
    String(bb.st.p1).padStart(6) + String(bb.st.p5).padStart(5) +
    `     ${ref[t].mean}/${ref[t].std}/${ref[t].p1}/${ref[t].p5}`);
}

console.log('\nзначения для TIME_DEFAULTS в texgen.js:');
for (const t of W.TIME_KEYS) {
  console.log(`  ${t.padEnd(8)} exposure: ${best[t].e.toFixed(2)}, ` +
    `ambientMix: ${best[t].a.toFixed(2)}, softness: ${best[t].soft.toFixed(1)}`);
}
