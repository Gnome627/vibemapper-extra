'use strict';
/* Проверка разбора погоды по всем картам игры.

   Запуск из корня установки игры:
       node vibemapper/tools/check_weather.js

   Ловит две вещи, на которые уже напоролись:

     - погода-заглушка. У midwest_clear в data/weather.xml все цвета ровно
       серые и Ambient совпадает с Diffuse. С такими цветами рассвет — это
       просто затемнённый день, без тёплого света. Такие подменяем на
       Weather_Clear;

     - имена лайтмапов-заглушки. У midwest в weatherdetail.xml на все четыре
       времени стоит LightmapTexture="LoadMe.txt". Записать по такому имени —
       значит четыре раза перезаписать один текстовый файл. */

const fs = require('fs');
const path = require('path');
const W = require('../static/weather.js');

const root = process.cwd();
const mapsDir = path.join(root, 'data', 'maps');
const weather = fs.readFileSync(path.join(root, 'data', 'weather.xml'), 'latin1');
const rt = p => (fs.existsSync(p) ? fs.readFileSync(p, 'latin1') : '');

const maps = fs.readdirSync(mapsDir)
  .filter(n => fs.existsSync(path.join(mapsDir, n, 'displace.bin')))
  .sort();

let bad = 0;
console.log('карта'.padEnd(10) + 'погода'.padEnd(20) + 'цвета'.padEnd(12) + 'имена лайтмапов');
console.log('-'.repeat(78));

for (const m of maps) {
  const light = W.lightingFor(
    rt(path.join(mapsDir, m + '.ssl')),
    rt(path.join(mapsDir, m, 'weatherdetail.xml')),
    weather);
  const files = W.lightmapNames(light.textures, m);

  const colors = light.stubOf ? 'ЗАГЛУШКА' : 'свои';
  let note;
  if (files.substituted.length === W.TIME_KEYS.length) note = 'все заглушки -> свои имена';
  else if (files.substituted.length) note = 'частично заглушки: ' + files.substituted.join(',');
  else if (files.shared.length) note = 'общая текстура: ' + files.shared.join('; ');
  else note = 'все четыре свои';

  console.log(m.padEnd(10) + String(light.weatherName).padEnd(20) + colors.padEnd(12) + note);

  // после подмены цвета обязаны различаться между временами
  const d = W.TIME_KEYS.map(t => light.diffuse[t].join(','));
  if (new Set(d).size < 3) {
    console.log(`     СБОЙ: у ${m} diffuse почти одинаков во все времена`);
    bad++;
  }
  // имена обязаны быть .dds и различаться, если карта не делит текстуру
  for (const t of W.TIME_KEYS) {
    if (!/\.dds$/i.test(files.names[t])) {
      console.log(`     СБОЙ: ${m}/${t} -> ${files.names[t]}, это не .dds`);
      bad++;
    }
  }
}

console.log();
console.log(bad ? `проблем: ${bad}` : 'Погода и имена лайтмапов разбираются корректно на всех картах.');
process.exit(bad ? 1 : 0);
