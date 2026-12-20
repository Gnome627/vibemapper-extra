'use strict';
/* Панель текстур ландшафта: климат, превью и запись четырёх лайтмапов.

   Опирается на состояние S из app.js. Вынесено отдельным файлом, чтобы
   app.js не разрастался: там холст и кисти, здесь всё про текстуры. */

const TEX = {
  light: null,        // параметры солнца и цвета погоды для текущей карты
  albedo: null,       // базовое покрытие, кэш
  preview: null,      // готовая картинка превью (Uint8Array RGB)
  size: 0,            // размер превью
  dirtyAlbedo: true,
  busy: false,
};

const PREVIEW_SIZE = 256;
const EXPORT_SIZE = 1024;   // как во всех оригинальных лайтмапах игры

/** Художественная длина тени: 1 = физически правильная для солнца карты. */
function texShadowLength() {
  return +$('texShadowLen').value / 100;
}

/** Сила пятна под объектами: 1 = как в оригинальных лайтмапах. */
function texObjShade() {
  return $('texObjShade') ? +$('texObjShade').value / 100 : 1;
}

/* Объекты, которые кладут тень на землю. Пока это деревья сцены: их мы и
   расставляем, и высоту их знаем из breakableobjects.xml. Срубленные
   (gone) не в счёт — их в записанном файле не будет. */
function texShadeObjects() {
  if (typeof SCN === 'undefined' || !SCN.trees || typeof treeSize !== 'function') return [];
  const out = [];
  for (const t of SCN.trees) {
    if (t.gone) continue;
    out.push({ x: t.x, z: t.z, size: treeSize(t.proto) });
  }
  return out;
}

function texClimate() {
  return {
    temp: +$('climTemp').value / 100,
    hum: +$('climHum').value / 100,
    ...extraCover(),
  };
}

/* Читает .ssl, weatherdetail.xml и data/weather.xml через текущий источник.

   Ничего из этого может не оказаться: в режиме папки одной карты .ssl лежит
   уровнем выше и недоступен, а weather.xml — двумя. Тогда weather.js
   подставит значения по умолчанию, и генератор всё равно отработает. */
async function texLoadLighting(name) {
  const dec = buf => (buf ? new TextDecoder('windows-1251').decode(buf) : '');
  let ssl = '', detail = '', weather = '';
  try { ssl = dec(await SRC.readMapFile(name, name + '.ssl')); } catch (e) { /* нет */ }
  try { detail = dec(await SRC.readMapFile(name, 'weatherdetail.xml')); } catch (e) { /* нет */ }
  try { weather = dec(await SRC.readWeather()); } catch (e) { /* нет */ }

  TEX.light = lightingFor(ssl, detail, weather);
  TEX.dirtyAlbedo = true;

  const files = texFileNames();
  const bits = [];
  bits.push(TEX.light.weatherName
    ? `погода: ${TEX.light.weatherName}`
    : 'погода не найдена, цвета по умолчанию');
  if (TEX.light.stubOf) {
    bits.push(`у погоды ${TEX.light.stubOf} цвета — заглушка: ровно серые и ` +
      'ambient совпадает с diffuse. Времена суток отличались бы только ' +
      'яркостью, поэтому взяты цвета Weather_Clear');
  }
  bits.push(`солнце: азимут ${TEX.light.azimuth}°`);
  if (files.substituted.length) {
    bits.push(`в weatherdetail.xml вместо имён текстур заглушка ` +
      `(${files.substituted.join(', ')}) — пишу под своими именами ` +
      'lightmap_<время>_<карта>.dds');
  }
  if (files.shared.length) {
    bits.push('одна текстура на несколько времён: ' + files.shared.join('; '));
  }
  $('texinfo').textContent = bits.join('\n');
}

/* Имена файлов лайтмапов. Само правило живёт в weather.js — так его можно
   проверить из node, минуя браузер (tools/check_weather.js). */
function texFileNames() {
  return lightmapNames(TEX.light && TEX.light.textures, S.name);
}

/** Имя файла для одного времени суток. */
function texFileName(time) {
  return texFileNames().names[time];
}

/* Базовое покрытие. Если у карты есть тайлы — красим по ним.

   Это не украшение: замер показал, что зелень оригинального лайтмапа лежит
   там же, где тайлы травы. Корреляция зелени с оригинальным r1m1 растёт с
   0.21 (только уклон и шум) до 0.51 (по тайлам). Климат при этом остаётся
   за ползунками — тайлы говорят ГДЕ что лежит, климат КАКОГО оно цвета. */
function texBuildAlbedo(size) {
  if (!TEX.dirtyAlbedo && TEX.albedo && TEX.size === size) return TEX.albedo;
  const opts = texClimate();
  if (S.tiles && typeof tileTintField === 'function') {
    const tint = tileTintField(biomePalette(opts.temp, opts.hum));
    if (tint) { opts.tileTint = tint; opts.tileSide = S.tiles.side; }
  }
  /* Полоса под дорогой. Не украшение: модель дороги умножается на лайтмап
     под ней, и если оставить там траву, асфальт позеленеет. */
  if (typeof roadTintField === 'function' && S.meta) {
    const rt = roadTintField(size, S.n * S.cell);
    if (rt) opts.roadTint = rt;
  }
  /* Тень под объектами. Тоже не украшение: в оригинале земля под кроной
     темнее окружения на 8-20%, и в ночном лайтмапе ровно так же, как в
     дневном, — значит это покрытие, а не падающая тень. */
  const objs = texShadeObjects();
  const k = texObjShade();
  if (objs.length && k > 0 && S.n) {
    opts.objShade = buildObjectShade(objs, S.n * S.cell, size, k);
  }
  TEX.albedo = buildAlbedo(S.h, S.n, S.w, S.wn, opts, size);
  TEX.size = size;
  TEX.dirtyAlbedo = false;
  return TEX.albedo;
}

/* Одно время суток. shadowCache переиспользуется между вызовами с тем же
   солнцем: расчёт теней самый дорогой шаг. */
const shadowCache = new Map();
function texShadow(sun, softness) {
  const len = texShadowLength();
  const key = `${sun.az.toFixed(1)}|${sun.alt.toFixed(1)}|${softness}|${len}|${S.name}|${S.dirtyHeights}`;
  if (shadowCache.has(key)) return shadowCache.get(key);
  const sh = buildShadow(S.h, S.n, sun, softness, len);
  if (shadowCache.size > 8) shadowCache.clear();
  shadowCache.set(key, sh);
  return sh;
}

function texRender(time, size) {
  const light = TEX.light || lightingFor('', '', '');
  const def = TIME_DEFAULTS[time];
  const sun = sunDirection(light.azimuth, light.ascention[def.ascention]);
  const albedo = texBuildAlbedo(size);
  const shadow = texShadow(sun, def.softness);
  return shadeTime(albedo, S.h, S.n, S.w, S.wn, sun, shadow, {
    ambient: light.ambient[time],
    diffuse: light.diffuse[time],
    exposure: def.exposure,
    ambientMix: def.ambientMix,
  }, size);
}

/* Превью прямо на холсте редактора.

   Считаем в 256 и растягиваем: полный размер 1024 занимает секунды, а при
   таскании ползунка климата это неприемлемо.

   Отдельной галочки «показать на холсте» больше нет: текстура видна тогда,
   когда открыта её вкладка. Вызывать эту функцию можно откуда угодно — если
   вкладка другая, она просто уберёт превью. */
function texUpdatePreview() {
  if (!texPreviewWanted() || !S.h) { TEX.preview = null; draw(); return; }
  TEX.preview = texRender($('texTime').value, PREVIEW_SIZE);
  draw();
}

/* Где показывать превью.

   Своя вкладка — всегда. Вкладка объектов — по галочке: сажая деревья, надо
   видеть, куда они ложатся, на траву или на камень, а рельефная штриховка
   про покрытие не говорит ничего. */
function texPreviewWanted() {
  if (S.viewMode === 'texture') return true;
  if (S.viewMode === 'objects') return !!($('objTexture') && $('objTexture').checked);
  return false;
}

/** Рисует превью поверх холста; вызывается из draw() в app.js. */
function texDrawOverlay(vctx) {
  if (!TEX.preview) return false;
  const size = PREVIEW_SIZE;
  if (!texDrawOverlay._buf || texDrawOverlay._buf.width !== size) {
    texDrawOverlay._buf = document.createElement('canvas');
    texDrawOverlay._buf.width = texDrawOverlay._buf.height = size;
    texDrawOverlay._ctx = texDrawOverlay._buf.getContext('2d');
    texDrawOverlay._img = texDrawOverlay._ctx.createImageData(size, size);
  }
  const img = texDrawOverlay._img, d = img.data, src = TEX.preview;
  for (let i = 0, j = 0; i < size * size; i++, j += 4) {
    d[j] = src[i * 3]; d[j + 1] = src[i * 3 + 1]; d[j + 2] = src[i * 3 + 2]; d[j + 3] = 255;
  }
  texDrawOverlay._ctx.putImageData(img, 0, 0);

  const { zoom, px, py } = S.view;
  vctx.imageSmoothingEnabled = true;
  vctx.drawImage(texDrawOverlay._buf, px, py, S.n * zoom, S.n * zoom);
  return true;
}

/* Запись всех четырёх текстур в папку карты. */
async function texGenerate() {
  if (!S.name || TEX.busy) return;
  TEX.busy = true;
  $('texGen').disabled = true;
  try {
    const out = [];
    const files = texFileNames();
    const owner = new Map();          // имя файла -> время, за которым он записан
    for (const time of TIME_KEYS) {
      const file = files.names[time];
      /* Одну и ту же текстуру не пишем дважды: второе время просто затёрло бы
         первое, и в папке осталась бы картинка не того времени суток. */
      if (owner.has(file)) {
        out.push(`${file} — уже записан за «${owner.get(file)}», пропускаю`);
        continue;
      }
      owner.set(file, time);
      msg(`Генерация ${time}… (${EXPORT_SIZE}×${EXPORT_SIZE})`);
      // отдаём кадр браузеру, иначе интерфейс замирает на всё время расчёта
      await new Promise(r => setTimeout(r, 0));
      const img = texRender(time, EXPORT_SIZE);
      const dds = encodeDDS(img, EXPORT_SIZE);
      const res = await SRC.writeMapFile(S.name, file, dds);
      if (!res.verified) throw new Error(`${file}: записанное не совпало с отправленным`);
      out.push(`${file} — ${(res.bytes / 1024).toFixed(0)} КБ` +
        (res.backupCreated ? ', бэкап оригинала создан' : ''));
    }
    msg('Записано:\n' + out.join('\n') +
      '\n\nИзменения текстур видны сразу, Новая игра не нужна.', 'ok');
  } catch (e) {
    msg('Не записалось: ' + (e.message || e), 'bad');
  } finally {
    TEX.busy = false;
    $('texGen').disabled = false;
  }
}

/* Инициализация вызывается отсюда, а не из app.js.

   texui.js подключается ПОСЛЕ app.js, поэтому на момент выполнения хвоста
   app.js этих функций ещё не существует. */
function texInit() {
  const onClimate = () => {
    $('climTempV').textContent = $('climTemp').value;
    $('climHumV').textContent = $('climHum').value;
    TEX.dirtyAlbedo = true;
    texUpdatePreview();
  };
  $('climTemp').addEventListener('input', onClimate);
  $('climHum').addEventListener('input', onClimate);

  /* Длина теней альбедо не меняет, поэтому пересчитывать его незачем —
     хватает нового прохода теней. */
  const onShadow = () => {
    const v = +$('texShadowLen').value;
    $('texShadowLenV').textContent = v === 0 ? 'выкл' : v + '%';
    texUpdatePreview();
  };
  $('texShadowLen').addEventListener('input', onShadow);

  /* А вот пятна под объектами лежат в покрытии, поэтому его пересчитываем. */
  const onObjShade = () => {
    const v = +$('texObjShade').value;
    $('texObjShadeV').textContent = v === 0 ? 'выкл' : v + '%';
    TEX.dirtyAlbedo = true;
    texUpdatePreview();
  };
  if ($('texObjShade')) {
    $('texObjShade').addEventListener('input', onObjShade);
    onObjShade();
  }
  $('texTime').addEventListener('change', texUpdatePreview);
  if ($('objTexture')) $('objTexture').addEventListener('change', texUpdatePreview);
  $('texGen').onclick = texGenerate;
  onShadow();
  onClimate();
}

texInit();

/* Карта могла успеть загрузиться до подключения этого файла — тогда
   параметры освещения ещё не читались. */
if (typeof S !== 'undefined' && S.name && !TEX.light) {
  texLoadLighting(S.name).catch(() => {});
}
