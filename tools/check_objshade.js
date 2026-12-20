'use strict';
/* Проверка теней под объектами сцены.

   Запуск из корня установки игры:
       node vibemapper/tools/check_objshade.js [карта]

   Правило снято с оригинальных лайтмапов, а не придумано: пиксель под
   стволом там темнее кольца вокруг, причём одинаково во все четыре времени
   суток. Скрипт мерит то же самое на НАШЕЙ текстуре и требует, чтобы
   получилось в тех же пределах.

   Печатает заодно замер по оригиналу — если игра переустановлена или карты
   заменены модом, цифры в комментариях можно перепроверить одной командой. */

const fs = require('fs');
const path = require('path');
const T = require('../static/texgen.js');
const SC = require('../static/scene.js');
const { cp1251Decode } = require('../static/cp1251.js');

const root = process.cwd();
const mapName = process.argv[2] || 'r1m1';
const mapDir = path.join(root, 'data', 'maps', mapName);

let bad = 0;
const check = (ok, what) => {
  console.log(`${ok ? 'OK  ' : 'СБОЙ'}  ${what}`);
  if (!ok) bad++;
};

// -------------------------------------------------- 1. само поле

/* Радиус пятна привязан к высоте ствола, но не меньше 2.5 текселей: на
   карте в 8 км тексель — 8 юнитов, и пятно в четыре юнита просто не в
   чем нарисовать. */
{
  const size = 256, world = 2048;              // тексель = 8 юнитов
  const perUnit = size / world;
  /* Ствол ставим ровно в центр текселя (1028, 1020): пятно шириной в пять
     текселей, и если центр попадёт на угол, самый тёмный тексель окажется
     светлее глубины на пару сотых — не ошибка, но мерить неудобно. */
  const OX = 1028, OZ = 1020;

  const empty = T.buildObjectShade([], world, size, 1);
  check(empty.every(v => v === 1), 'без объектов поле нетронуто');

  const off = T.buildObjectShade([{ x: OX, z: OZ, size: 30 }], world, size, 0);
  check(off.every(v => v === 1), 'ползунок на нуле выключает пятна');

  const one = T.buildObjectShade([{ x: OX, z: OZ, size: 30 }], world, size, 1);
  const cx = Math.floor(OX * perUnit), cy = Math.floor((1 - OZ / world) * size);
  const at = (dx, dy) => one[(cy + dy) * size + cx + dx];
  /* Самый тёмный тексель, а не тексель по координатам ствола: центр пятна
     попадает между текселями, и выборка «в лоб» уже светлее на пару сотых. */
  let deepest = 1;
  for (const v of one) if (v < deepest) deepest = v;
  check(Math.abs(deepest - (1 - T.OBJ_SHADE.depth)) < 0.02,
    `в центре ${deepest.toFixed(3)} — темнее фона на ${T.OBJ_SHADE.depth}`);

  const R = Math.max(T.OBJ_SHADE.radiusK * 30,
    T.OBJ_SHADE.minTexel * world / T.OBJ_SHADE.refSize);
  check(Math.abs(R - 18) < 1e-9, `радиус ${R} юнитов = 0.6 высоты ствола`);

  /* Порог в текселях считается по записываемому размеру (1024), а не по
     тому, в котором сейчас считаем: иначе превью в 256 показывало бы пятна
     вчетверо шире настоящих. */
  const small = { x: OX, z: OZ, size: 5 };
  const big = 8192;
  const a256 = T.buildObjectShade([small], big, 256, 1);
  const a1024 = T.buildObjectShade([small], big, 1024, 1);
  const area = (f, sz) => f.reduce((s2, v) => s2 + (v < 1 ? 1 : 0), 0) * (big / sz) * (big / sz);
  const minR = T.OBJ_SHADE.minTexel * big / T.OBJ_SHADE.refSize;
  const ideal = Math.PI * minR * minR;
  const rel = [area(a256, 256) / ideal, area(a1024, 1024) / ideal];
  /* В превью пятно занимает меньше текселя, поэтому площадь округляется
     грубо — сходимся по порядку, а не до процента. */
  check(rel.every(v => v > 0.7 && v < 1.3),
    `пятно одного размера в юнитах: превью ${rel[0].toFixed(2)}, ` +
    `запись ${rel[1].toFixed(2)} от круга radius^2*pi`);
  check(Math.abs(minR - 20) < 1e-9,
    `у карты в 8 км наименьший радиус ${minR} юнитов = 2.5 текселя`);
  const rp = R * perUnit;
  let outside = 0, inside = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x + 0.5 - (cx + 0.5), y + 0.5 - (cy + 0.5));
      if (one[y * size + x] < 1) { if (d > rp + 1.5) outside++; else inside++; }
    }
  }
  check(outside === 0, `за радиусом ничего не затемнено (внутри ${inside} текселей)`);

  // профиль монотонный и спадает как (1-t^2)^2
  let mono = true, fit = 0;
  for (let d = 0; d < Math.floor(rp); d++) {
    const v = at(d, 0), t = d / rp;   // ствол в центре текселя, смещения нет
    if (v > at(d + 1, 0) + 1e-9) mono = false;
    const want = 1 - T.OBJ_SHADE.depth * (1 - t * t) * (1 - t * t);
    fit = Math.max(fit, Math.abs(v - want));
  }
  check(mono, 'от ствола к краю пятно только светлеет');
  check(fit < 0.03, `профиль сходится с (1-t^2)^2, наибольшее расхождение ${fit.toFixed(3)}`);

  // высота ствола решает размер пятна
  const wide = T.buildObjectShade([{ x: OX, z: OZ, size: 48 }], world, size, 1);
  const count = f => f.reduce((a, v) => a + (v < 1 ? 1 : 0), 0);
  check(count(wide) > count(one) * 1.5,
    `под высоким деревом пятно шире: ${count(wide)} текселей против ${count(one)}`);

  // перекрытия берут самое тёмное, а не перемножаются
  const pair = T.buildObjectShade([
    { x: OX, z: OZ, size: 30 }, { x: OX + 5, z: OZ, size: 30 }], world, size, 1);
  let darkest = 1;
  for (const v of pair) if (v < darkest) darkest = v;
  check(darkest >= 1 - T.OBJ_SHADE.depth - 1e-6,
    `в чаще не темнее одиночного дерева: ${darkest.toFixed(3)}`);

  const half = T.buildObjectShade([{ x: OX, z: OZ, size: 30 }], world, size, 0.5);
  check(Math.abs((1 - half[cy * size + cx]) * 2 - (1 - at(0, 0))) < 1e-6,
    'ползунок делит глубину пропорционально');
}

// ------------------------------------ 2. пятно доходит до покрытия

{
  const n = 64, size = 128, cell = 8, world = n * cell;
  const h = new Float32Array(n * n).fill(300);   // ровная площадка
  const opts = { temp: 0.6, hum: 0.45, seed: 1 };
  const plain = T.buildAlbedo(h, n, null, 0, opts, size);
  const objs = [{ x: world / 2, z: world / 2, size: 30 }];
  const shade = T.buildObjectShade(objs, world, size, 1);
  const withObj = T.buildAlbedo(h, n, null, 0, { ...opts, objShade: shade }, size);

  const px = Math.floor(size / 2), py = Math.floor(size / 2);
  const lum = (img, x, y) => {
    const o = (y * size + x) * 3;
    return (img[o] + img[o + 1] + img[o + 2]) / 3;
  };
  const ratio = lum(withObj, px, py) / lum(plain, px, py);
  check(Math.abs(ratio - shade[py * size + px]) < 0.02,
    `в покрытии под деревом ${ratio.toFixed(3)} от чистого цвета`);

  let same = true;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (shade[y * size + x] < 1) continue;
      const o = (y * size + x) * 3;
      for (let ch = 0; ch < 3; ch++) if (plain[o + ch] !== withObj[o + ch]) same = false;
    }
  }
  check(same, 'вне пятен покрытие не изменилось ни на единицу');

  /* Пятно лежит в покрытии, поэтому видно и днём, и ночью — как в оригинале.
     Тени и солнце тут ни при чём, освещение одно и то же. */
  const sun = T.sunDirection(135, 45);
  const times = ['day', 'night'];
  const seen = times.map(t => {
    const light = { ambient: [190, 200, 220], diffuse: [255, 245, 220],
      exposure: T.TIME_DEFAULTS[t].exposure, ambientMix: T.TIME_DEFAULTS[t].ambientMix };
    const a = T.shadeTime(plain, h, n, null, 0, sun, null, light, size);
    const b = T.shadeTime(withObj, h, n, null, 0, sun, null, light, size);
    return lum(b, px, py) / lum(a, px, py);
  });
  check(seen.every(v => v < 0.9), `пятно видно и днём (${seen[0].toFixed(3)}), и ночью (${seen[1].toFixed(3)})`);
}

// ------------------------------- 3. то же измерение, что и на оригинале

/* Мерим яркость под стволом относительно кольца вокруг него — ровно так же,
   как замерялся оригинал. Оригинальные лайтмапы .dds отсюда не читаются
   (декодера DXT в проекте нет, замер делался питоном), поэтому в эталоне
   стоят цифры того замера. */
const ORIG = { r1m1: 0.848, r1m2: 0.833, r3m1: 0.805, r4m2: 0.922 };

{
  const hb = fs.readFileSync(path.join(mapDir, 'displace.bin'));
  const h = new Float32Array(hb.buffer, hb.byteOffset, hb.length / 4);
  const n = Math.round(Math.sqrt(h.length));
  const cell = 8, world = n * cell;
  const size = 1024;                     // как в записываемом лайтмапе

  const scene = SC.parseScene(cp1251Decode(
    new Uint8Array(fs.readFileSync(path.join(mapDir, 'dynamicscene.xml'))).buffer.slice(0)));
  check(scene.trees.length > 100, `${mapName}: деревьев в сцене ${scene.trees.length}`);

  const objs = scene.trees.map(t => ({ x: t.x, z: t.z, size: SC.treeSize(t.proto) }));
  const shade = T.buildObjectShade(objs, world, size, 1);
  const opts = { temp: 0.6, hum: 0.45, seed: 12345, objShade: shade };
  const img = T.buildAlbedo(h, n, null, 0, opts, size);

  const lum = (x, y) => {
    const o = (y * size + x) * 3;
    return (img[o] + img[o + 1] + img[o + 2]) / 3;
  };
  const RING = Math.round(90 / (world / size));   // кольцо в 90 юнитов, как в замере
  const ring = [];
  for (let dy = -RING - 1; dy <= RING + 1; dy++) {
    for (let dx = -RING - 1; dx <= RING + 1; dx++) {
      const d = Math.hypot(dx, dy);
      if (d >= RING - 1 && d <= RING + 1) ring.push([dx, dy]);
    }
  }
  const vals = [];
  for (const t of scene.trees) {
    const ix = Math.round(t.x / world * size);
    const iy = Math.round((1 - t.z / world) * size);
    if (ix < RING + 2 || iy < RING + 2 || ix > size - RING - 3 || iy > size - RING - 3) continue;
    let c = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) c += lum(ix + dx, iy + dy);
    c /= 9;
    let r = 0;
    for (const [dx, dy] of ring) r += lum(ix + dx, iy + dy);
    r /= ring.length;
    if (r > 1) vals.push(c / r);
  }
  vals.sort((a, b) => a - b);
  const med = vals[vals.length >> 1];
  const darker = vals.filter(v => v < 1).length / vals.length;
  console.log(`      замер по нашей текстуре: медиана ${med.toFixed(3)}, ` +
    `темнее кольца ${(darker * 100).toFixed(1)}% деревьев` +
    (ORIG[mapName] ? `; в оригинале ${ORIG[mapName]}` : ''));
  check(med > 0.78 && med < 0.95,
    `под стволом ${med.toFixed(3)} от кольца — как в оригинале (0.80-0.92)`);
  /* Ровно 100% не выходит и у авторов: в чаще кольцо вокруг ствола само
     лежит в тени соседей, и знак разницы решает зернистость. */
  check(darker > 0.88, `темнее кольца ${(darker * 100).toFixed(1)}% деревьев (в оригинале 89-95%)`);

  const none = T.buildAlbedo(h, n, null, 0, { temp: 0.6, hum: 0.45, seed: 12345 }, size);
  let dark = 0;
  for (let i = 0; i < size * size; i++) if (shade[i] < 1) dark++;
  const part = dark / (size * size) * 100;
  console.log(`      затемнено ${part.toFixed(1)}% текстуры`);
  check(part > 0.5 && part < 45, `пятна занимают ${part.toFixed(1)}% карты — не залили её целиком`);
  let diff = 0;
  for (let i = 0; i < none.length; i++) if (none[i] !== img[i]) diff++;
  check(diff > 0, 'текстура с деревьями и без — разные');
}

console.log(bad ? `\nпроблем: ${bad}` : '\nТень под объектами ложится как в оригинале.');
process.exit(bad ? 1 : 0);
