'use strict';
/* Каталог тайлов: какие бывают и как выглядят.

   Разбирает два файла игры:

     data/tiles/tileinfo.xml    102 типа: имя и файл текстуры
     data/tiles/tilesprops.xml  физический класс ROCK / GROUND / GRASS / SAND

   Зачем свой класс поверх физического
   -----------------------------------

   В tilesprops.xml бетон, плитка и технические покрытия лежат в
   ROCK_GENERAL вместе с горами. Для физики верно — трение и сцепление те же,
   — но для рисования никуда не годится: бетонная площадка не должна
   краситься как скала.

   Поэтому здесь заведён отдельный ВИЗУАЛЬНЫЙ класс. Он не выдуман, а
   разделён по замерам: средний цвет дневного лайтмапа и средний уклон
   рельефа под каждой группой, девять оригинальных карт, 295 тысяч ячеек.

   Два числа, ради которых всё и затевалось:

     tech лежит на РОВНОМ — средний уклон 6.2 градуса против 27 у камня.
     Значит генерировать его по крутизне нельзя, это площадки.

     tech заметно светлее среднего и уходит в серо-голубой: яркость 1.16
     при синеве 1.40, тогда как камень тёмный, 0.86. Отличие сильное. */

const TILE_GROUPS = ['grass', 'ground', 'rock', 'tech', 'sand', 'swamp', 'snow', 'water'];

const TILE_GROUP_TITLES = {
  grass: 'трава', ground: 'земля', rock: 'камень', tech: 'техноген',
  sand: 'песок', swamp: 'болото', snow: 'снег', water: 'вода',
};

/* Замеренный цвет лайтмапа над группой, относительно средней яркости карты.
   1.0 — как в среднем по карте. Числа из tools/check_tilecolor.py. */
const TILE_GROUP_COLOR = {
  rock:   [0.879, 0.840, 0.901],
  grass:  [1.051, 1.062, 0.923],
  ground: [1.109, 1.039, 1.054],
  sand:   [1.258, 1.267, 1.251],
  snow:   [1.650, 1.743, 2.486],
  water:  [0.226, 0.597, 1.052],
  tech:   [1.110, 1.144, 1.399],
  swamp:  [0.671, 0.760, 0.663],
};

/** Средний уклон рельефа под группой в оригинальных картах, градусы. */
const TILE_GROUP_SLOPE = {
  rock: 27.0, grass: 13.1, ground: 16.6, sand: 4.6,
  snow: 23.5, water: 4.1, tech: 6.2, swamp: 19.1,
};

/* Цвета для показа тайлмапа на холсте. Взяты из замеренных выше, но
   растянуты по насыщенности: замеры близки к единице и на экране слились бы. */
const TILE_GROUP_PAINT = {
  grass:  [96, 150, 62],
  ground: [166, 134, 96],
  rock:   [122, 120, 128],
  tech:   [176, 182, 205],
  sand:   [222, 206, 150],
  swamp:  [92, 104, 72],
  snow:   [232, 238, 244],
  water:  [58, 112, 168],
};

const PHYS_TO_GROUP = { GRASS: 'grass', SAND: 'sand', ROCK: 'rock', GROUND: 'ground' };

/* Визуальный класс по имени и физическому классу.

   Порядок проверок важен: sandtech1 — техноген, а не песок, а
   rocks_grass_dark — камень, хотя в имени есть трава. */
/* Настоящий снег — только эти два. Замер: яркость лайтмапа 1.90 и 1.69 при
   синеве 2.7 и 2.2, бело-голубые. А snow_marcescent_dark, несмотря на имя,
   даёт 1.07 при зелени +0.02 — это увядшая трава, и в tilesprops.xml он
   честно лежит в GRASS_GENERAL. Красить его белым — заметная ошибка. */
const SNOW_TILES = { snow_crag1: 1, snow_ground1: 1 };

function tileVisualGroup(key, phys) {
  const n = key.toLowerCase();
  if (n.indexOf('water') >= 0) return 'water';
  if (SNOW_TILES[n]) return 'snow';
  if (n.indexOf('swamp') >= 0) return 'swamp';
  if (n.indexOf('tech') >= 0 || n.indexOf('concrete') >= 0 ||
      n.indexOf('stony_covering') >= 0) return 'tech';
  return PHYS_TO_GROUP[phys] || 'ground';
}

/** 'region1\\GROUND_WASTE.dds' -> 'ground_waste' */
function tileKey(path) {
  let tail = path.replace(/\//g, '\\');
  tail = tail.slice(tail.lastIndexOf('\\') + 1);
  const dot = tail.lastIndexOf('.');
  return (dot > 0 ? tail.slice(0, dot) : tail).toLowerCase();
}

/* Физические классы из tilesprops.xml.

   Регулярка литералом: собирать её из строки — верный способ потерять
   экранирование, на этом в проекте уже обжигались. */
function parseTileProps(text) {
  const out = {};
  const at = text.indexOf('<tiles>');
  const body = at >= 0 ? text.slice(at) : text;
  const re = /<(\w+)\s+type="(\w+)"/g;
  let m;
  while ((m = re.exec(body)) !== null) out[m[1].toLowerCase()] = m[2].split('_')[0];
  return out;
}

/* Каталог из tileinfo.xml. Порядок сохраняем: это порядок, в котором игра
   нумерует типы, менять его нельзя. */
function parseTileCatalogue(infoText, propsText) {
  const phys = parseTileProps(propsText || '');
  const out = [];
  const re = /<type\s+name="([^"]+)"[^>]*>\s*<tile\s+file="([^"]+)"/g;
  let m;
  while ((m = re.exec(infoText)) !== null) {
    const name = m[1], file = m[2];
    const key = tileKey(file);
    const ph = phys[key] || phys[name.toLowerCase()] || 'GROUND';
    const slash = file.indexOf('\\');
    out.push({
      name, file, key,
      region: slash > 0 ? file.slice(0, slash) : '',
      phys: ph,
      group: tileVisualGroup(key, ph),
    });
  }
  return out;
}

/** Наборы region1..region4 -> список тайлов. */
function tileRegions(catalogue) {
  const out = new Map();
  for (const t of catalogue) {
    if (!t.region) continue;
    if (!out.has(t.region)) out.set(t.region, []);
    out.get(t.region).push(t);
  }
  return out;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    TILE_GROUPS, TILE_GROUP_TITLES, TILE_GROUP_COLOR, TILE_GROUP_SLOPE,
    TILE_GROUP_PAINT, tileVisualGroup, tileKey, parseTileProps,
    parseTileCatalogue, tileRegions,
  };
}
