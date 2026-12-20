'use strict';
/* Создание новой карты со всеми файлами, которые ждёт движок.

   Работает в обоих режимах — и когда рядом крутится python -m vibemapper, и
   когда папка игры открыта прямо в браузере. Единственное, что для этого
   понадобилось, — свой кодировщик windows-1251 (cp1251.js): файлы игры все в
   ней, а встроенный TextEncoder умеет только UTF-8.

   Что кладём
   ----------

   Карта в HTA — это папка `data/maps/<имя>/` из трёх десятков файлов плюс
   описание `data/maps/<имя>.ssl` рядом с ней. Форматы, которые редактор знает
   (рельеф, вода, тайлы, дороги), он генерирует. Остальные кладём ПУСТЫМИ,
   ровно такими, как в чистой карте `data/maps/1`, которая ставится вместе с
   игрой: она грузится, значит пустые версии движок ест.

   Плюс правки в двух ОБЩИХ файлах игры:

     data/weather.xml      погода <имя>_clear — копия штатной Weather_Clear
     data/posteffects.xml  четыре постэффекта wSunrise/wDay/wSunset/wNight_<имя>

   Оба перед первой правкой копируются в бэкап — как и всё остальное, что
   редактор пишет в игру. */

const NM_FLAT_HEIGHT = 255;      // ровно столько в чистой карте `1`
const NM_PASSMAP_CELL = 16;      // юнитов на ячейку проходимости
const NM_LIGHTMAP_SIZE = 1024;   // у всех оригинальных лайтмапов
const NM_PATCH_CELLS = 16;       // n = LEVELSIZE * 16
const NM_CELL = 8;               // юнитов на ячейку рельефа

/** Сторона в патчах -> человеческое имя. */
const NM_SIZES = { 16: '2 км', 32: '4 км', 64: '8 км' };

const NM_NAME_RE = /^[A-Za-z0-9_-]{1,32}$/;

// --------------------------------------------------------- контейнер ecbnt

/* Тот же формат, что у level.tile (разбор в tilemap.js): сигнатура, число
   чанков, каталог по 16 байт, дальше payload'ы подряд. Восьмой байт сигнатуры
   у одного и того же файла на разных картах разный и ни на что не влияет —
   берём такой же, как в чистой карте `1`. */
function nmEcbnt(chunks, versionByte) {
  let pos = 8 + 4 + 16 * chunks.length;
  let total = pos;
  for (const [, payload] of chunks) total += payload.length;

  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  out.set([0x65, 0x63, 0x62, 0x6e, 0x74, 0x2c, 0x74, versionByte], 0);
  dv.setUint32(8, chunks.length, true);

  let at = 12;
  for (const [id, payload] of chunks) {
    dv.setUint32(at, id, true);
    dv.setUint32(at + 4, payload.length, true);
    dv.setUint32(at + 8, pos, true);
    dv.setUint32(at + 12, 0, true);
    at += 16;
    out.set(payload, pos);
    pos += payload.length;
  }
  return out;
}

/** Имя типа контейнера — поле в 30 байт, добито нулями. */
function nmNameField(name) {
  const f = new Uint8Array(30);
  for (let i = 0; i < name.length; i++) f[i] = name.charCodeAt(i);
  return f;
}

function nmU32(v) {
  const a = new Uint8Array(4);
  new DataView(a.buffer).setUint32(0, v, true);
  return a;
}

/* Нормали ландшафта: (n+1)^2 записей по 4 байта, все нулевые.

   Ноль в этом формате означает «ровно» — проверено на r4m1: у нулевых вершин
   средний уклон 0.1°, у ненулевых 21.1°. Новая карта плоская, так что нули —
   правильный ответ, а не заглушка. Длина массива продублирована в начале
   чанка, как в оригинале. */
function nmNormalmap(n) {
  const body = (n + 1) * (n + 1) * 4;
  const data = new Uint8Array(4 + body);
  data.set(nmU32(body), 0);
  return nmEcbnt([[0x0badf00d, data], [0xf001, nmNameField('RIV')],
                  [0xf002, nmU32(1)]], 0x04);
}

/** Линия берега: чанк с числом отрезков, отрезков ноль. */
function nmShoreline() {
  return nmEcbnt([[0x00000001, nmU32(0)], [0xf001, nmNameField('SFF')],
                  [0xf002, nmU32(1)]], 0x00);
}

/** Трава: пять чанков, три из них пустые. Размера карты не знает. */
function nmGrass() {
  return nmEcbnt([[0x00000001, new Uint8Array(8)], [0x00000002, new Uint8Array(0)],
                  [0x00000003, new Uint8Array(0)], [0xf001, nmNameField('Grass')],
                  [0xf002, nmU32(2)]], 0x00);
}

/** Цвет вершин: n*n по четыре байта. 7f7f7fff — нейтраль, ничего не красит. */
function nmColormap(n) {
  const out = new Uint8Array(n * n * 4);
  for (let i = 0; i < out.length; i += 4) {
    out[i] = 0x7f; out[i + 1] = 0x7f; out[i + 2] = 0x7f; out[i + 3] = 0xff;
  }
  return out;
}

/* Проходимость: (мир/16)^2 байт нулей.

   Ноль — то, что лежит в чистых картах `1` и `midwest`, и обе грузятся. В
   сюжетных картах значения другие, и смысл у них обратный интуиции: 255 стоит
   на горах и под водой (средний уклон 18-26°), а ездят по 128 и 80. */
function nmPassmap(world) {
  const side = world / NM_PASSMAP_CELL;
  return new Uint8Array(side * side);
}

/** Рельеф: ровная плита. */
function nmHeights(n, height) {
  const h = new Float32Array(n * n);
  h.fill(height === undefined ? NM_FLAT_HEIGHT : height);
  return new Uint8Array(h.buffer);
}

/** Вода: пусто, сетка n/4. */
function nmWater(n) {
  return new Uint8Array((n / 4) * (n / 4) * 2);
}

// ------------------------------------------------------------------- DDS

/* Однотонная текстура DXT1 со всей мип-цепочкой.

   Заглушка на первый запуск: без лайтмапов карта грузится чёрной. Настоящие
   четыре текстуры считает вкладка «Текстуры» и кладёт сюда же.

   Блок DXT1 из одного цвета — это два одинаковых опорных цвета и нулевые
   индексы, восемь байт; значит весь уровень — повторение одного блока.
   Заголовок тот же, что пишет dds.js, и он совпадает с оригинальным байт в
   байт (проверено в tools/check_newmap.js). */
function nmDdsSolid(rgb, size) {
  size = size || NM_LIGHTMAP_SIZE;
  let mips = 1;
  for (let s = size; s > 1; s >>= 1) mips++;

  let total = 128;
  for (let i = 0, w = size; i < mips; i++, w >>= 1) {
    total += Math.max(1, (w + 3) >> 2) * Math.max(1, (w + 3) >> 2) * 8;
  }

  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  const u32 = (off, v) => dv.setUint32(off, v, true);
  out.set([0x44, 0x44, 0x53, 0x20], 0);              // 'DDS '
  u32(4, 124);
  u32(8, 0x000A1007);
  u32(12, size); u32(16, size);
  u32(20, size * size / 2);
  u32(28, mips);
  u32(76, 32);
  u32(80, 0x4);
  out.set([0x44, 0x58, 0x54, 0x31], 84);             // 'DXT1'
  u32(108, 0x00401008);

  const c565 = ((rgb[0] >> 3) << 11) | ((rgb[1] >> 2) << 5) | (rgb[2] >> 3);
  const block = new Uint8Array(8);
  new DataView(block.buffer).setUint16(0, c565, true);
  new DataView(block.buffer).setUint16(2, c565, true);

  let at = 128;
  for (let i = 0, w = size; i < mips; i++, w >>= 1) {
    const blocks = Math.max(1, (w + 3) >> 2) * Math.max(1, (w + 3) >> 2);
    for (let k = 0; k < blocks; k++) { out.set(block, at); at += 8; }
  }
  return out;
}

/** Заглушки лайтмапов: грубо тот же ход яркости, что у настоящих четырёх. */
const NM_LIGHTMAP_COLORS = {
  sunrise: [150, 132, 108],
  day: [176, 162, 132],
  sunset: [156, 128, 100],
  night: [44, 48, 62],
};

// ------------------------------------------------------------ шаблоны XML

const NM_HEAD = '<?xml version="1.0" encoding="windows-1251" standalone="yes" ?>\n';

const NM_SIMPLE = {
  'levelroads.xml': '<Roads />\n',
  'cliffpos.xml': '<Cliffs />\n',
  'external_paths.xml': '<Paths />\n',
  'static_obstacles.xml': '<Boxes />\n',
  'world.xml': '<World\n\tname="Object612"\n\tclass="SgNode"\n\tLastId="0" />\n',
  'dynamicscene.xml':
    '<DynamicScene\n\tLastId="0">\n\t<TargetNamesForDestroy\n\t\tNames="" />\n\n' +
    '\t<Object\n\t\tName="Player1"\n\t\tBelong="1100"\n\t\tPrototype="player" />\n' +
    '</DynamicScene>\n',
  'triggers.xml':
    '<!--Триггеры карты: реакция мира на игрока.\n\n' +
    'Пример: сработать один раз при загрузке уровня и погаснуть.\n-->\n' +
    '<triggers>\n\n\t<trigger Name="OnLevelStart" active="1">\n' +
    '\t\t<event timeout="0" eventid="GE_TIME_PERIOD" />\n' +
    '\t\t<script>\n\t\t\ttrigger:Deactivate()\n\t\t</script>\n' +
    '\t</trigger>\n\n</triggers>\n',
  'cinemaTriggers.xml':
    '<!--Триггеры роликов: те же события, но привязаны к путям камеры.-->\n' +
    '<triggers>\n\n</triggers>\n',
  'QuestStates.xml':
    '<!--Начальные состояния квестов на этой карте.\n\nПример:\n' +
    '\t<quest Name="Имя_Квеста" CanBeGiven="1" IsTaken="0" ' +
    'CompleteStatus="not_complete" />\n-->\n<quests>\n\n</quests>\n',
  'camera_paths.xml':
    '<!--Пути камеры для роликов.\n\nПример:\n\t<Path Name="cam01">\n' +
    '\t\t<Point coord="1266.468 213.171 1519.520" ' +
    'rotation="0.008 -0.468 -0.004 0.884" />\n' +
    '\t\t<Point coord="1250.052 213.171 1554.609" ' +
    'rotation="0.000 -0.632 0.000 0.775" />\n\t</Path>\n-->\n<Paths>\n\n</Paths>\n',
  'object_names.xml':
    '<!--Отображаемые имена объектов сцены.\n\nПример:\n' +
    '\t<Object Name="MyTown" FullName="Городок" />\n-->\n' +
    '<ObjectNames>\n\n</ObjectNames>\n',
  'localQuests.xml':
    '<!--Квесты, живущие только на этой карте.-->\n<quests>\n\n' +
    '\t<MutuallyExclusives>\n\t</MutuallyExclusives>\n</quests>\n',
  'localQuestInfo.xml':
    '<!--Тексты журнала для местных квестов.-->\n' +
    '<QuestInfoResource>\n\n</QuestInfoResource>\n',
  'localDialogs.xml':
    '<!--Диалоги, живущие только на этой карте.-->\n' +
    '<DialogsResource>\n\n</DialogsResource>\n',
  'strings.xml':
    '<!--Строки для сообщений и реплик в роликах.\n\nПример:\n\t<string\n' +
    '\t\tid="1"\n\t\tmodelName="mask_hero"\n\t\tvalue="ИМЯ|Текст реплики"\n' +
    '\t\ttime="3" />\n-->\n<resource>\n\n</resource>\n',
};

function nmWeatherDetail(name, weather) {
  const one = (when, clouds) =>
    `\t\t<ColorType\n\t\t\tname="${when}"\n` +
    `\t\t\tLightmapTexture="lightmap_${when}Time_${name}.dds"\n` +
    `\t\t\tCloudsTexture="${clouds}" />`;
  return '<Weather>\n\t<WeatherItem\n\t\tname="' + weather + '">\n' +
    one('sunrise', 'SkyClear1.dds') + '\n\n' +
    one('day', 'SkyClear1.dds') + '\n\n' +
    one('sunset', 'SkyBlight1.dds') + '\n\n' +
    one('night', 'SkyClear1.dds') + '\n' +
    '\t</WeatherItem>\n</Weather>\n';
}

// ------------------------------------------------------------------ .ssl

/* Порядок ключей и значения — от midwest: это самая свежая рабочая карта,
   сделанная руками, а не Targem, и она грузится. Отличия подставляем. */
const NM_SSL_LEVEL = [
  ['WEATHERDETAIL', 'WeatherDetail.xml'],
  ['WEATHERTYPE', '{weather}'],
  ['CURRENTDAYTIME', '1'],
  ['PATH', 'data\\maps\\{name}'],
  ['LEVELNAME', '{name}'],
  ['HIGHMAP', 'displace.bin'],
  ['DETMAP', 'water.raw'],
  ['CAMERAMAP', 'cameramap.raw'],
  ['COLORMAP', 'colormap.raw'],
  ['CLIFFMAP', 'level.cliff'],
  ['CLIFFSET', 'Cliffs.xml'],
  ['ROADMAP', 'LevelRoads.xml'],
  ['ROADSET', 'Roads.xml'],
  ['WAYPOINTS', 'ways.xml'],
  ['BEACHSETS', 'Beachsets.xml'],
  ['SHORELINE', 'ShoreLine.bin'],
  ['NORMALMAP', 'NormalMap.bin'],
  ['CUBEMAP', 'data/models/textures/lobbycube.dds'],
  ['LEVELSIZE', '{levelsize}'],
  ['MAXHEIGHT', '2500.000'],
  ['WATERLEVEL', '0.000'],
  ['BASEWATERLEVEL', '0.000'],
  ['REFLECTIONTINT', '255 255 255'],
  ['REFRACTIONTINT', '255 255 255'],
  ['SKYDOMEDIVIDER', '8.000'],
  ['WATERSMALLTEX', 'WaterSm.tga'],
  ['WATERBIGTEX', 'Water.tga'],
  ['WATERABSRED', '0.000'],
  ['WATERABSGREEN', '0.000'],
  ['WATERABSBLUE', '0.000'],
  ['MINSAFEX', '40.000'],
  ['MINSAFEY', '40.000'],
  ['MAXSAFEX', '{maxsafe}'],
  ['MAXSAFEY', '{maxsafe}'],
  ['SERVERDYN', 'DynamicScene.xml'],
  ['SERVERQUESTSTATES', 'QuestStates.xml'],
  ['MODELNAMES', 'data\\if\\diz\\model_names.xml'],
  ['OBJECTNAMES', 'object_names.xml'],
  ['SERVEREXTERNALPATHS', 'external_paths.xml'],
  ['STATICOBSTACLES', 'static_obstacles.xml'],
  ['PLAYERPASSMAP', 'player_passmap.bin'],
  ['SERVERS', 'data\\models\\servers.xml'],
  ['STATICSERVERS', 'data\\models\\commonservers.xml'],
  ['PASSMAP', 'passmap.raw'],
  ['PASSMAPCELLSIZE', '16'],
  ['TRIGGERSNAME', 'triggers.xml'],
  ['CINEMATRIGGERSNAME', 'cinemaTriggers.xml'],
  ['DLGSTRINGS', 'strings.xml'],
  ['LOCALQUESTS', 'localQuests.xml'],
  ['LOCALQUESTINFO', 'localQuestInfo.xml'],
  ['LOCALDIALOGS', 'localDialogs.xml'],
  ['SKYTYPE', '1'],
  ['ENV_SKY_Z_POS', 'data\\env\\day4.front.tga'],
  ['ENV_SKY_Z_NEG', 'data\\env\\day4.back.tga'],
  ['ENV_SKY_Y_POS', 'data\\env\\day4.up.tga'],
  ['ENV_SKY_Y_NEG', ''],
  ['ENV_SKY_X_POS', 'data\\env\\day4.right.tga'],
  ['ENV_SKY_X_NEG', 'data\\env\\day4.left.tga'],
  ['ENV_SKY_SCALE_S', '0.800'],
  ['ENV_SKY_SCALE_T', '0.400'],
  ['ENV_SKY_SCROLL_SPEED', '1.000'],
  ['ENV_SKY_ROTATE_SPEED', '2.000'],
  ['ENV_SKY_CLOUDS_ENABLE', '1'],
  ['SUN_AZIMUTH_SPEED', '0.000'],
  ['SUN_AZIMUTH', '45.000'],
  ['SUN_DAY_ASCENTION', '55.000'],
  ['SUN_RISE_ASCENTION', '53.000'],
  ['SUN_SET_ASCENTION', '127.000'],
  ['TILES', 'level.tile'],
];

const NM_SSL_ILLUMINATION = [
  ['MODEL_AMBIENT', '0 0 13'],
  ['MODEL_DIFFUSE', '0 0 0'],
  ['LS_COLOR', '0 0 0'],
  ['LS_DIFFUSE', '0 0 77'],
  ['LS_TFACTOR', '0.000'],
  ['SKY_COLOR', '0 0 0'],
  ['FOG_COLOR', '0 0 0'],
];

function nmSection(name, pairs) {
  const body = pairs
    .map(([k, v]) => `\t\t<Key\n\t\t\tname="${k}">${v}</Key>`)
    .join('\n\n');
  return `\t<Section\n\t\tname="${name}">\n${body}\n\t</Section>`;
}

/** Текст <имя>.ssl. Отступы и переводы строк — как у оригиналов. */
function nmBuildSsl(name, levelSize, weather) {
  const n = levelSize * NM_PATCH_CELLS;
  const world = n * NM_CELL;
  const subst = {
    name, weather,
    levelsize: String(levelSize),
    maxsafe: (world - 40).toFixed(3),
  };
  const level = NM_SSL_LEVEL.map(([k, v]) =>
    [k, v.replace(/\{(\w+)\}/g, (_m, key) => subst[key])]);
  // камера смотрит в центр карты сверху, чтобы редактор не открылся в небо
  const camera = [
    ['X', (world / 2).toFixed(3)],
    ['Y', (NM_FLAT_HEIGHT + world / 8).toFixed(3)],
    ['Z', (world / 2).toFixed(3)],
    ['A', '0.000'], ['B', '-0.900'], ['G', '0.000'],
  ];
  const demo = [['STARTUP', '0'], ['FILE', 'demo.rec']];
  return NM_HEAD + '<Ini>\n' + [
    nmSection('LEVEL', level),
    nmSection('CAMERA', camera),
    nmSection('DEMO', demo),
    nmSection('ILLUMINATION', NM_SSL_ILLUMINATION),
  ].join('\n\n') + '\n</Ini>\n';
}

// ---------------------------------------------------- погода и постэффекты

/* Медианы по 12-14 оригинальным наборам на каждое время суток
   (tools/check_newmap.js печатает их же). Не художественный выбор, а «как у
   всех»: свои значения художник потом подкрутит. */
const NM_POSTEFFECTS = {
  sunrise: [
    ['Bloom', '1.000'], ['BloomWidth', '0.000'], ['BloomOrigTerm', '0.895'],
    ['BloomBlurTerm', '0.125'], ['BloomThreshold', '0.885'],
    ['BloomIntensity', '0.005'], ['Sepia', '1.000'], ['SepiaIntensity', '0.100'],
    ['SepiaColorR', '0.705'], ['SepiaColorG', '0.625'], ['SepiaColorB', '0.585'],
  ],
  day: [
    ['Bloom', '1.000'], ['BloomWidth', '0.000'], ['BloomOrigTerm', '0.880'],
    ['BloomBlurTerm', '0.230'], ['BloomThreshold', '0.970'],
    ['BloomIntensity', '0.050'], ['Sepia', '1.000'], ['SepiaIntensity', '0.080'],
    ['SepiaColorR', '0.595'], ['SepiaColorG', '0.510'], ['SepiaColorB', '0.130'],
  ],
  sunset: [
    ['Bloom', '1.000'], ['BloomWidth', '0.000'], ['BloomOrigTerm', '0.950'],
    ['BloomBlurTerm', '0.170'], ['BloomThreshold', '0.910'],
    ['BloomIntensity', '0.070'], ['Sepia', '1.000'], ['SepiaIntensity', '0.100'],
    ['SepiaColorR', '1.000'], ['SepiaColorG', '0.500'], ['SepiaColorB', '0.250'],
  ],
  night: [
    ['Bloom', '1.000'], ['BloomWidth', '0.000'], ['BloomOrigTerm', '0.805'],
    ['BloomBlurTerm', '0.140'], ['BloomThreshold', '0.850'],
    ['BloomIntensity', '0.120'], ['Sepia', '1.000'], ['SepiaIntensity', '0.235'],
    ['SepiaColorR', '0.170'], ['SepiaColorG', '0.490'], ['SepiaColorB', '0.710'],
  ],
};

const NM_WHEN = ['sunrise', 'day', 'sunset', 'night'];
const NM_POST_NAME = {
  sunrise: 'wSunrise_', day: 'wDay_', sunset: 'wSunset_', night: 'wNight_',
};

function nmPostNames(name) {
  return NM_WHEN.map(w => NM_POST_NAME[w] + name);
}

function nmBuildPostEffect(modelName, units) {
  const body = units.map(([v, val]) =>
    `\t\t<Unit\n\t\t\tVarName="${v}"\n\t\t\tInitVal="${val}"\n` +
    '\t\t\tParam1="0"\n\t\t\tParam2="0"\n\t\t\tParam3="0"\n' +
    '\t\t\tParam4="0"\n\t\t\tAction="none" />').join('\n\n');
  return `\t<Model\n\t\tName="${modelName}">\n${body}\n\t</Model>`;
}

/** Дописывает четыре модели перед </Effects>. */
function nmPatchPostEffects(text, name) {
  const models = nmPostNames(name);
  for (const m of models) {
    if (text.indexOf(`Name="${m}"`) >= 0) {
      throw new Error(`постэффект ${m} уже есть в posteffects.xml`);
    }
  }
  const at = text.lastIndexOf('</Effects>');
  if (at < 0) throw new Error('в posteffects.xml нет </Effects>');
  const blocks = NM_WHEN
    .map(w => nmBuildPostEffect(NM_POST_NAME[w] + name, NM_POSTEFFECTS[w]))
    .join('\n\n');
  return text.slice(0, at) + blocks + '\n' + text.slice(at);
}

/* Добавляет погоду <имя>_clear — копию штатной Weather_Clear.

   Копию, а не выдумку: Weather_Clear — родная ясная погода игры со всеми
   цветами неба, тумана и света. Меняем в ней только имя и постэффекты,
   которые в оригинале ссылаются на несуществующие модели wDay/wSunrise/... */
// Цвета мягкой дымки в порядке рассвет, день, закат, ночь.
const NM_HAZE = {
  Sky: [[139, 126, 118], [129, 125, 137], [157, 147, 129], [131, 127, 136]],
  Fog: [[244, 220, 189], [236, 220, 184], [220, 184, 131], [67, 66, 64]],
  Ambient: [[162, 156, 151], [156, 157, 152], [173, 161, 149], [149, 145, 139]],
  Diffuse: [[247, 186, 101], [235, 194, 141], [255, 175, 85], [107, 105, 103]],
  Sun: [[221, 186, 130], [255, 212, 166], [198, 161, 120], [64, 64, 64]],
  Plant: [[228, 213, 198], [230, 217, 208], [248, 202, 167], [133, 161, 211]],
  Specular: [[213, 200, 190], [255, 250, 218], [141, 127, 111], [109, 108, 106]],
};

function nmAtmosphere(item, preset) {
  if (!preset || preset === 'clear') return item;
  const times = ['sunrise','day','sunset','night'];
  const cold = preset === 'cold', warm = preset === 'steppe';
  return item.replace(/<(Sky|Fog|Ambient|Diffuse|Sun|Plant|Specular)\b[^>]*>/g, (block,tag) =>
    block.replace(/(sunrise|day|sunset|night)Color="[^"]*"/g, (_,period) => {
      const rgb = NM_HAZE[tag][times.indexOf(period)];
      const air = tag === 'Fog' || tag === 'Sky';
      const tint = cold ? (air ? [.78,.94,1.18] : [.87,.98,1.12])
        : warm ? (air ? [1.08,.97,.85] : [1.07,.96,.8]) : [1,1,1];
      const weight = period === 'night' ? .35 : 1;
      const out = rgb.map((v,i)=>Math.min(255,v*(1+(tint[i]-1)*weight)).toFixed(3));
      return period+'Color="'+out.join(' ')+'"';
    }));
}

function nmPatchWeather(text, name, weather, atmosphere) {
  if (text.indexOf(`name="${weather}"`) >= 0) {
    throw new Error(`погода ${weather} уже есть в weather.xml`);
  }
  const re = /\t<WeatherItem\s+class="WeatherClear"\s+name="Weather_Clear"[\s\S]*?<\/WeatherItem>/;
  const m = re.exec(text);
  if (!m) throw new Error('в weather.xml не нашлась Weather_Clear — не с чего копировать');

  let item = m[0].replace('name="Weather_Clear"', `name="${weather}"`);
  item = nmAtmosphere(item, atmosphere);
  const post = /\t\t<PostEffect\b[\s\S]*?\/>/.exec(item);
  if (!post) throw new Error('у Weather_Clear нет блока PostEffect');
  const names = nmPostNames(name);
  item = item.replace(post[0],
    '\t\t<PostEffect\n' +
    `\t\t\tsunrise="${names[0]}"\n\t\t\tday="${names[1]}"\n` +
    `\t\t\tsunset="${names[2]}"\n\t\t\tnight="${names[3]}" />`);

  const at = text.lastIndexOf('</Weather>');
  return text.slice(0, at) + item + '\n' + text.slice(at);
}

// ------------------------------------------------------------ базовый тайл

/** Тайл, которым мостим всю карту: голая земля выбранного региона. */
function nmDefaultTile(catalogue, region) {
  const same = catalogue.filter(t => t.region === region);
  if (!same.length) throw new Error('в data/tiles нет региона ' + region);
  for (const want of ['ground', 'sand', 'rock']) {
    const hit = same.find(t => t.group === want);
    if (hit) return hit.file;
  }
  return same[0].file;
}

// ------------------------------------------------------------------ сборка

/* Файлы папки карты — всё, кроме .ssl и двух общих файлов игры.

   Возвращает [{ file, bytes }]; bytes — Uint8Array. Функция чистая: ничего не
   читает и не пишет, поэтому её целиком проверяет tools/check_newmap.js. */
function nmMapFiles(opts) {
  const { name, levelSize, tile, roadsXml } = opts;
  const n = levelSize * NM_PATCH_CELLS;
  const world = n * NM_CELL;
  const out = [];
  const put = (file, bytes) => out.push({ file, bytes });

  put('displace.bin', nmHeights(n, opts.height));
  put('water.raw', nmWater(n));
  put('level.tile', serializeTilemap(blankTilemap(n, tile)));
  if (roadsXml) put('roads.xml', roadsXml);

  put('colormap.raw', nmColormap(n));
  put('passmap.raw', nmPassmap(world));
  put('normalmap.bin', nmNormalmap(n));
  put('shoreline.bin', nmShoreline());
  put('grass.xml', nmGrass());
  put('level.cliff', new Uint8Array([0x31, 0x2e, 0x31, 0x0d, 0x0a]));

  const texts = Object.assign({}, NM_SIMPLE);
  texts['weatherdetail.xml'] = nmWeatherDetail(name, opts.weather);
  for (const file of Object.keys(texts).sort()) {
    put(file, cp1251Encode(NM_HEAD + texts[file]));
  }

  for (const when of NM_WHEN) {
    put(`lightmap_${when}Time_${name}.dds`, nmDdsSolid(NM_LIGHTMAP_COLORS[when]));
  }
  return out;
}

/* Создаёт карту целиком через источник файлов SRC.

   SRC — ServerSource или FolderSource из source.js; от него нужны три вещи:
   readRootFile, writeRootFile и listMaps. Больше ничего: вся сборка здесь.

   Порядок важен. Сначала читаем и правим В ПАМЯТИ два общих файла игры: если
   в них что-то не сойдётся, папки карты ещё нет и откатывать нечего. */
async function nmCreate(SRC, opts) {
  const name = String(opts.name || '').trim();
  const levelSize = +opts.levelSize || 32;
  if (!NM_NAME_RE.test(name)) {
    throw new Error('имя карты: латиница, цифры, дефис и подчёркивание, до 32 знаков');
  }
  if (!NM_SIZES[levelSize]) {
    throw new Error('размер карты: ' + Object.entries(NM_SIZES)
      .map(([k, v]) => `${k} (${v})`).join(', '));
  }
  const known = await SRC.listMaps();
  if ((known.maps || []).includes(name)) throw new Error(`карта ${name} уже есть`);
  if (await SRC.readRootFile(`data/maps/${name}.ssl`)) {
    throw new Error(`файл data/maps/${name}.ssl уже есть`);
  }

  const weather = name + '_clear';
  const wRaw = await SRC.readRootFile('data/weather.xml');
  const pRaw = await SRC.readRootFile('data/posteffects.xml');
  if (!wRaw || !pRaw) {
    throw new Error('не найдены data/weather.xml и data/posteffects.xml — ' +
      'откройте корень установки игры, а не отдельную папку карт');
  }
  const newWeather = nmPatchWeather(cp1251Decode(wRaw), name, weather, opts.atmosphere);
  const newPost = nmPatchPostEffects(cp1251Decode(pRaw), name);

  const cat = opts.catalogue || [];
  const tile = opts.tile || nmDefaultTile(cat, opts.region || 'region1');

  const files = nmMapFiles({
    name, levelSize, tile, weather,
    height: opts.height,
    roadsXml: opts.roadsXml,
  });

  const written = [];
  for (const f of files) {
    await SRC.writeRootFile(`data/maps/${name}/${f.file}`, f.bytes);
    written.push({ file: f.file, bytes: f.bytes.length });
  }
  const ssl = cp1251Encode(nmBuildSsl(name, levelSize, weather));
  await SRC.writeRootFile(`data/maps/${name}.ssl`, ssl);
  written.push({ file: name + '.ssl', bytes: ssl.length });

  // общие файлы игры пишем последними и с бэкапом
  const backups = [];
  for (const [path, text] of [['data/weather.xml', newWeather],
                              ['data/posteffects.xml', newPost]]) {
    const res = await SRC.writeRootFile(path, cp1251Encode(text), { backup: true });
    if (res && res.backupCreated) backups.push(path.split('/').pop());
  }

  const n = levelSize * NM_PATCH_CELLS;
  return {
    name, levelSize, n,
    worldSize: n * NM_CELL,
    tile, weather,
    postEffects: nmPostNames(name),
    files: written,
    totalBytes: written.reduce((s, f) => s + f.bytes, 0),
    backups,
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    NM_SIZES, NM_FLAT_HEIGHT, NM_LIGHTMAP_COLORS, NM_WHEN,
    nmEcbnt, nmNormalmap, nmShoreline, nmGrass, nmColormap, nmPassmap,
    nmHeights, nmWater, nmDdsSolid, nmBuildSsl, nmWeatherDetail,
    nmPatchWeather, nmPatchPostEffects, nmPostNames, nmDefaultTile,
    nmMapFiles, nmCreate,
  };
}
