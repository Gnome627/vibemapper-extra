'use strict';
/* Генерация лайтмапов карты из командной строки.

   Запуск из корня установки игры:
       node vibemapper/tools/gen_lightmaps.js <карта> <каталог> [темп] [влажн] [размер] [длина теней]

   Например:
       node vibemapper/tools/gen_lightmaps.js r1m1 /tmp/tex 0.72 0.34 512 1.0

   Длина теней: 1 — физически правильная для солнца этой карты, 0 — без
   падающих теней. У низкого солнца тень уходит в бесконечность, поэтому на
   картах с малым SUN_*_ASCENTION её приходится укорачивать.

   Пишет .raw (сырой RGB для сверки) и .dds на каждое время суток. Ничего
   не трогает в data/ — только читает. */

const fs = require('fs');
const path = require('path');
const T = require('../static/texgen.js');
const D = require('../static/dds.js');
const W = require('../static/weather.js');

const [mapName, outDir] = process.argv.slice(2);
if (!mapName || !outDir) {
  console.error('нужны имя карты и каталог вывода');
  process.exit(2);
}
const temp = process.argv[4] !== undefined ? +process.argv[4] : 0.6;
const hum = process.argv[5] !== undefined ? +process.argv[5] : 0.45;
const SIZE = process.argv[6] !== undefined ? +process.argv[6] : 512;
const SHADOW_LEN = process.argv[7] !== undefined ? +process.argv[7] : 1;

const root = process.cwd();
const mapDir = path.join(root, 'data', 'maps', mapName);
fs.mkdirSync(outDir, { recursive: true });

function readF32(p) {
  const b = fs.readFileSync(p);
  return new Float32Array(b.buffer, b.byteOffset, b.length / 4);
}
function readU16(p) {
  const b = fs.readFileSync(p);
  return new Uint16Array(b.buffer, b.byteOffset, b.length / 2);
}

const h = readF32(path.join(mapDir, 'displace.bin'));
const n = Math.round(Math.sqrt(h.length));
let water = null, wn = n / 4;
const wp = path.join(mapDir, 'water.raw');
if (fs.existsSync(wp)) { water = readU16(wp); wn = Math.round(Math.sqrt(water.length)); }

/* .ssl и weather.xml читаем как latin1: нужные ключи и цвета — ASCII,
   а кириллица в других полях нас не касается и портиться не может,
   потому что мы ничего не записываем обратно. */
const readText = p => fs.existsSync(p) ? fs.readFileSync(p, 'latin1') : '';
const light = W.lightingFor(
  readText(path.join(root, 'data', 'maps', mapName + '.ssl')),
  readText(path.join(mapDir, 'weatherdetail.xml')),
  readText(path.join(root, 'data', 'weather.xml')));

console.log(`${mapName}: сетка ${n}, погода ${light.weatherName}, ` +
  `SUN_AZIMUTH=${light.azimuth}, климат temp=${temp} hum=${hum}, текстура ${SIZE}, ` +
  `длина теней ${SHADOW_LEN}`);

const albedo = T.buildAlbedo(h, n, water, wn, { temp, hum, seed: 12345 }, SIZE);
fs.writeFileSync(path.join(outDir, 'albedo.raw'), Buffer.from(albedo));

for (const t of W.TIME_KEYS) {
  const def = T.TIME_DEFAULTS[t];
  const sun = T.sunDirection(light.azimuth, light.ascention[def.ascention]);
  const shadow = T.buildShadow(h, n, sun, def.softness, SHADOW_LEN);
  const img = T.shadeTime(albedo, h, n, water, wn, sun, shadow, {
    ambient: light.ambient[t],
    diffuse: light.diffuse[t],
    exposure: def.exposure,
    ambientMix: def.ambientMix,
  }, SIZE);
  fs.writeFileSync(path.join(outDir, t + '.raw'), Buffer.from(img));
  fs.writeFileSync(path.join(outDir, t + '.dds'), Buffer.from(D.encodeDDS(img, SIZE)));
  let s = 0;
  for (let k = 0; k < img.length; k++) s += img[k];
  console.log(`  ${t.padEnd(8)} солнце az=${sun.az.toFixed(0)}° alt=${sun.alt.toFixed(0)}°` +
    `  средняя яркость ${(s / img.length).toFixed(1)}`);
}
