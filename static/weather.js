'use strict';
/* Разбор погоды и параметров солнца.

   Как устроено в игре:

     <map>.ssl              -> WEATHERTYPE, SUN_AZIMUTH, SUN_*_ASCENTION
     <карта>/weatherdetail.xml -> имя погоды + какой файл лайтмапа на какое время
     data/weather.xml       -> цвета Ambient/Diffuse/Fog/Sky для этой погоды

   Имя из weatherdetail.xml ищется среди WeatherItem в data/weather.xml.

   Регулярки только литералами. Через конструктор RegExp пришлось бы писать
   escape-последовательности внутри строки, а `'\s'` в строке JS схлопывается
   в обычную `s` — на этом уже один раз потерялся разбор цветов. */

const TIME_KEYS = ['sunrise', 'day', 'sunset', 'night'];

/** Ключи из <Key name="X">v</Key>. Годится и для .ssl, и для похожих файлов. */
function parseKeys(text) {
  const keys = {};
  const re = /<Key\s+name="([^"]+)"\s*>([^<]*)<\/Key>/g;
  let m;
  while ((m = re.exec(text)) !== null) keys[m[1]] = m[2];
  return keys;
}

/** Имя погоды и имена файлов лайтмапов из weatherdetail.xml карты. */
function parseWeatherDetail(text) {
  const name = (text.match(/<WeatherItem\s+name="([^"]+)"/) || [])[1] || null;
  const textures = {};
  const re = /<ColorType\s+name="([^"]+)"\s+LightmapTexture="([^"]+)"/g;
  let m;
  while ((m = re.exec(text)) !== null) textures[m[1]] = m[2];
  return { name, textures };
}

/** Блок нужного WeatherItem из data/weather.xml. */
function weatherBlock(text, name) {
  let i = name ? text.indexOf('name="' + name + '"') : -1;
  if (i < 0) i = text.indexOf('name="Weather_Clear"');
  if (i < 0) return null;
  const end = text.indexOf('</WeatherItem>', i);
  return text.slice(i, end < 0 ? text.length : end);
}

/* Цвета одной группы (Ambient, Diffuse, Fog, Sky, ...) на все времена суток.

   Значения в файле лежат в диапазоне 0..255 с дробной частью. */
function groupColors(block, tag) {
  if (!block) return {};
  // ищем открывающий тег вручную: имя группы приходит переменной,
  // а собирать из неё регулярку строкой — источник ошибок с escape
  const start = block.indexOf('<' + tag);
  if (start < 0) return {};
  const end = block.indexOf('/>', start);
  if (end < 0) return {};
  const body = block.slice(start, end);
  const out = {};
  const re = /(\w+)Color="([^"]*)"/g;
  let m;
  while ((m = re.exec(body)) !== null) {
    const v = m[2].trim().split(/\s+/).map(Number);
    if (v.length === 3 && v.every(x => isFinite(x))) out[m[1]] = v;
  }
  return out;
}

/* Погода-заглушка: все цвета нейтрально-серые и Ambient совпадает с Diffuse.

   Так устроен, например, midwest_clear — 128/128/128 на рассвете и закате,
   255 днём, 64 ночью. С такими цветами времена суток отличаются ТОЛЬКО
   яркостью: рассвет получается просто затемнённым днём, без тёплого света
   и без разницы в направлении. Это явно недоделанная запись, а не замысел,
   поэтому цвета берём у Weather_Clear и говорим об этом. */
function isStubColors(ambient, diffuse) {
  const grey = c => c && c.length === 3 && c[0] === c[1] && c[1] === c[2];
  let seen = 0;
  for (const t of TIME_KEYS) {
    const a = ambient[t], d = diffuse[t];
    if (!a || !d) return false;
    if (!grey(a) || !grey(d)) return false;
    if (a[0] !== d[0]) return false;
    seen++;
  }
  return seen === TIME_KEYS.length;
}

/* Имена файлов лайтмапов на все четыре времени.

   В weatherdetail.xml карты они могут оказаться заглушкой: у midwest там
   LightmapTexture="LoadMe.txt" на все четыре времени. Писать по такому
   имени — значит четыре раза перезаписать один текстовый файл, поэтому имя
   принимаем, только если оно оканчивается на .dds.

   Одинаковые .dds имена у разных времён — законно: карта вправе делить одну
   текстуру между временами. Такую надо писать один раз, за первым временем,
   иначе второе просто затрёт первое. */
function lightmapNames(textures, mapName) {
  const ru = { sunrise: 'sunriseTime', day: 'dayTime', sunset: 'sunsetTime', night: 'nightTime' };
  const src = textures || {};
  const names = {}, substituted = [], shared = [];
  const seen = new Map();
  for (const t of TIME_KEYS) {
    const raw = src[t];
    if (raw && /\.dds$/i.test(raw)) {
      names[t] = raw;
    } else {
      if (raw) substituted.push(t);
      names[t] = `lightmap_${ru[t]}_${mapName}.dds`;
    }
    const first = seen.get(names[t]);
    if (first === undefined) seen.set(names[t], t);
    else shared.push(`${first} и ${t}`);
  }
  return { names, substituted, shared };
}

/* Полный набор параметров освещения карты.

   sslText     — содержимое <map>.ssl
   detailText  — содержимое weatherdetail.xml карты
   weatherText — содержимое data/weather.xml

   Любой из них может быть пустым: тогда берутся разумные значения по
   умолчанию, чтобы генератор работал и на новой карте, где ничего ещё нет. */
function lightingFor(sslText, detailText, weatherText) {
  const keys = sslText ? parseKeys(sslText) : {};
  const detail = detailText ? parseWeatherDetail(detailText) : { name: null, textures: {} };
  let block = weatherText ? weatherBlock(weatherText, detail.name) : null;
  let ambient = groupColors(block, 'Ambient');
  let diffuse = groupColors(block, 'Diffuse');

  /* Заглушку подменяем на Weather_Clear — иначе все четыре времени суток
     выйдут одной и той же картинкой разной яркости. */
  let stubOf = null;
  if (block && isStubColors(ambient, diffuse)) {
    stubOf = detail.name;
    const clear = weatherBlock(weatherText, 'Weather_Clear');
    if (clear) {
      block = clear;
      ambient = groupColors(block, 'Ambient');
      diffuse = groupColors(block, 'Diffuse');
    }
  }

  const FALLBACK_AMB = {
    sunrise: [140, 150, 156], day: [173, 171, 138],
    sunset: [156, 173, 184], night: [169, 157, 170],
  };
  const FALLBACK_DIF = {
    sunrise: [222, 181, 115], day: [247, 236, 210],
    sunset: [235, 125, 13], night: [105, 115, 91],
  };

  const num = (k, d) => (keys[k] !== undefined && isFinite(+keys[k]) ? +keys[k] : d);
  return {
    weatherName: detail.name,
    // имя погоды, у которой цвета оказались заглушкой; null — всё в порядке
    stubOf,
    textures: detail.textures,
    azimuth: num('SUN_AZIMUTH', 45),
    ascention: {
      sunrise: num('SUN_RISE_ASCENTION', 45),
      day: num('SUN_DAY_ASCENTION', 55),
      sunset: num('SUN_SET_ASCENTION', 127),
      night: num('SUN_RISE_ASCENTION', 45),
    },
    ambient: Object.assign({}, FALLBACK_AMB, ambient),
    diffuse: Object.assign({}, FALLBACK_DIF, diffuse),
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    TIME_KEYS, parseKeys, parseWeatherDetail, weatherBlock, groupColors,
    isStubColors, lightmapNames, lightingFor,
  };
}
