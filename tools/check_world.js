'use strict';
/* Проверка природных объектов world.xml: каталог, разбор, запись, расстановка.

   Запуск из корня установки игры:
       node vibemapper/tools/check_world.js

   В игру ничего не пишет.

   Главное, что тут проверяется, — «всё, что не природа, осталось прежним».
   world.xml это дерево сцены родного редактора: дома, звуки, группы, свет.
   Тронуть там лишнее нельзя, поэтому файл без правок обязан перезаписаться
   символ в символ. */

const fs = require('fs');
const path = require('path');
const W = require('../static/world.js');
const { cp1251Decode, cp1251Encode } = require('../static/cp1251.js');

const root = process.cwd();
const maps = path.join(root, 'data', 'maps');

let bad = 0;
const check = (ok, what) => {
  console.log(`${ok ? 'OK  ' : 'СБОЙ'}  ${what}`);
  if (!ok) bad++;
};

const worldPath = m => path.join(maps, m, 'world.xml');
const readWorld = m => cp1251Decode(fs.readFileSync(worldPath(m)).buffer.slice(0));
const GAME = fs.readdirSync(maps)
  .filter(m => /^(r\dm\d|pl)$/.test(m) && fs.existsSync(worldPath(m)))
  .sort();

// ------------------------------ 1. каталог сверен с деревом редактора

/* Таблица NATURE_GROUPS сгенерирована из data/editor/virtualtree.xml. Здесь
   мы разбираем тот же файл заново и требуем совпадения: список моделей не
   должен разъехаться с тем, что показывает родной редактор. */
{
  const src = cp1251Decode(fs.readFileSync(
    path.join(root, 'data', 'editor', 'virtualtree.xml')).buffer.slice(0));

  /* Дерево читаем по отступам: у листа isLeaf="1", у ветки "0". Полноценный
     разбор XML тут не нужен — важны только имена по пути. */
  const want = new Map();          // модель -> region|kind
  const stack = [];
  const re = /<Node\s+name="([^"]+)"[^>]*?isLeaf="([01])"\s*(\/?)>/g;
  let m;
  let depth = 0;
  const lines = src.split(/\r?\n/);
  // проще: идём по тексту и следим за закрытием </Node>
  const tok = /<Node\b([^>]*?)(\/?)>|<\/Node>/g;
  while ((m = tok.exec(src))) {
    if (m[0] === '</Node>') { stack.pop(); continue; }
    const name = (/name="([^"]*)"/.exec(m[1]) || [, ''])[1];
    const leaf = /isLeaf="1"/.test(m[1]);
    if (leaf) {
      const p = stack.concat([name]);
      if (p.indexOf('Nature') >= 0 && (p.indexOf('Stones') >= 0 || p.indexOf('Plants') >= 0)) {
        const region = (p.find(x => /^Region\d$/i.test(x)) || '').toLowerCase();
        want.set(name.toLowerCase(), region + '|' +
          (p.indexOf('Stones') >= 0 ? 'stone' : 'plant'));
      }
      if (m[2] !== '/') stack.push(name);   // лист с закрывающим тегом
      continue;
    }
    if (m[2] === '/') continue;
    stack.push(name);
  }

  const mine = new Map();
  for (const g of W.NATURE_GROUPS) for (const model of g.items) {
    mine.set(model.toLowerCase(), g.region + '|' + g.kind);
  }
  const missed = [...want.keys()].filter(k => !mine.has(k));
  const extra = [...mine.keys()].filter(k => !want.has(k));
  const BUSH_GROUPS = ['r1_bushes', 'r2_bushes', 'r3_bushes'];
  const bushes = new Set();
  for (const g of W.NATURE_GROUPS) {
    if (BUSH_GROUPS.indexOf(g.id) >= 0) for (const m2 of g.items) bushes.add(m2.toLowerCase());
  }
  const wrong = [...mine.entries()].filter(([k, v]) => want.has(k) && want.get(k) !== v)
    .map(([k, v]) => `${k}: ${v}, а в дереве ${want.get(k)}`);
  check(missed.length === 0, missed.length
    ? `в каталог не попали: ${missed.join(', ')}`
    : `все ${want.size} моделей из Nature/Stones и Nature/Plants разложены по группам`);
  const stray = extra.filter(k => !bushes.has(k));
  check(stray.length === 0, stray.length
    ? `в каталоге лишние: ${stray.join(', ')}`
    : `кроме дерева редактора в каталоге только кусты (${bushes.size} штук)`);
  check(wrong.length === 0, wrong.length
    ? wrong.join('; ') : 'регион и вид у каждой модели те же, что в дереве редактора');
  check(mine.size === W.NATURE_MODELS.size, `моделей в каталоге ${W.NATURE_MODELS.size}`);

  const byRegion = {};
  for (const g of W.NATURE_GROUPS) byRegion[g.region] = (byRegion[g.region] || 0) + 1;
  check(Object.keys(byRegion).length === 4,
    `группы есть у всех четырёх наборов: ${JSON.stringify(byRegion)}`);
  /* В самом дереве редактора у region2 и region4 растений нет вовсе. Кусты
     region2 мы добавили сами, поэтому их из этой проверки исключаем; у
     region4 не нашлось и кустов. */
  const fromTree = r => W.natureGroupsFor(r).filter(g => !/_bushes$/.test(g.id));
  check(fromTree('region2').every(g => g.kind === 'stone') &&
        fromTree('region4').every(g => g.kind === 'stone'),
    'в дереве редактора у region2 и region4 только камни');
  check(W.natureGroupsFor('region4').every(g => g.kind === 'stone'),
    'у region4 нет и кустов: в его картах зелени не ставили');
}


/* Кусты — сознательное дополнение к дереву редактора: там они лежат под
   Nature/Trees вперемешку с деревьями, а region1-х кустов нет вовсе. Раз
   правило «берём ветку целиком» тут не работает, проверяем каждое основание
   по отдельности. */
{
  const BUSH_GROUPS = ['r1_bushes', 'r2_bushes', 'r3_bushes'];
  const groups = W.NATURE_GROUPS.filter(g => BUSH_GROUPS.indexOf(g.id) >= 0);
  check(groups.length === 3, `групп кустов ${groups.length}, по одной на region1-3`);
  check(groups.every(g => g.kind === 'plant'),
    'кусты числятся растениями — на холсте синие, как и остальная зелень');
  check(groups.every(g => Array.isArray(g.scale) && g.scale[1] > g.scale[0]),
    'у каждой группы кустов своя замеренная вилка масштаба');

  const models = [];
  for (const g of groups) for (const m of g.items) models.push([g, m]);

  // 1. не ломаются: такого прототипа в breakableobjects.xml нет
  const bo = cp1251Decode(fs.readFileSync(
    path.join(root, 'data', 'gamedata', 'gameobjects', 'breakableobjects.xml')).buffer.slice(0));
  const breakable = new Set();
  for (const m of bo.matchAll(/ModelFile\s*=\s*"([^"]*)"/g)) breakable.add(m[1].toLowerCase());
  const clash = models.filter(([, m]) => breakable.has(m.toLowerCase()));
  check(clash.length === 0, clash.length
    ? `эти кусты ломаются, им место в кисти деревьев: ${clash.map(c => c[1]).join(', ')}`
    : 'ни один куст не ломается — с кистью деревьев не пересекаются');

  // 2. авторы ставили их помногу
  const used = new Map();
  for (const m of GAME) {
    const t = readWorld(m);
    for (const mm of t.matchAll(/id="([^"]*)"/g)) {
      const id = mm[1].toLowerCase();
      if (!used.has(id)) used.set(id, 0);
      used.set(id, used.get(id) + 1);
    }
  }
  const rare = models.filter(([, m]) => (used.get(m.toLowerCase()) || 0) < 50);
  check(rare.length === 0, rare.length
    ? `в картах почти не встречаются: ${rare.map(r => r[1] + ' ' + (used.get(r[1].toLowerCase()) || 0)).join(', ')}`
    : 'все кусты стоят в оригинальных картах сотнями: ' +
      models.map(([, m]) => `${m} ${used.get(m.toLowerCase())}`).join(', '));

  // 3. модель есть на диске
  const dir = path.join(root, 'data', 'models', 'nature');
  const files = new Set();
  const walk = d => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) walk(path.join(d, e.name));
      else if (/\.gam$/i.test(e.name)) files.add(e.name.toLowerCase().replace(/\.gam$/i, ''));
    }
  };
  walk(dir);
  /* Часть имён в world.xml идут с приставкой набора, а файл лежит без неё
     (r3_junglebush1 -> junglebush1.gam) — движок её отбрасывает сам. */
  const noFile = models.filter(([, m]) =>
    !files.has(m.toLowerCase()) && !files.has(m.toLowerCase().replace(/^r\d_/, '')));
  check(noFile.length === 0, noFile.length
    ? `нет модели на диске: ${noFile.map(n => n[1]).join(', ')}`
    : 'модель каждого куста лежит в data/models/nature');

  // 4. регион группы совпадает с папкой модели
  const wrongDir = [];
  for (const [g, m] of models) {
    const want = g.region;
    let found = false;
    const check1 = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (e.isDirectory()) check1(path.join(d, e.name));
        else if (e.name.toLowerCase().replace(/\.gam$/i, '') === m.toLowerCase() ||
                 e.name.toLowerCase().replace(/\.gam$/i, '') === m.toLowerCase().replace(/^r\d_/, '')) {
          if (d.toLowerCase().indexOf(want) >= 0) found = true;
        }
      }
    };
    check1(dir);
    if (!found) wrongDir.push(`${m} не лежит в ${want}`);
  }
  check(wrongDir.length === 0, wrongDir.length ? wrongDir.join('; ')
    : 'каждый куст лежит в папке своего набора');

  // 5. кисть ставит их со своей вилкой
  let rng = 99;
  const rnd = () => (rng = (rng * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (const g of groups) {
    const out = [];
    W.plantNature({
      x: 500, z: 500, radius: 150, count: 40, group: g, nextId: 1, world: 2048,
      heightAt: () => 100, underWater: () => false, roadNear: () => false,
      crowded: () => false, rnd, placed: it => out.push(it),
    });
    check(out.length > 10 && out.every(it => it.scale >= g.scale[0] && it.scale <= g.scale[1]),
      `${g.id}: ${out.length} кустов, масштаб в вилке ${g.scale[0]}..${g.scale[1]}`);
    check(out.every(it => g.items.indexOf(it.model) >= 0 && it.kind === 'plant'),
      `${g.id}: модели только свои`);
  }
}

/* Написание имени модели: движок, похоже, не различает регистр, но авторы
   писали r1_Dub_Kust1 с большими буквами. Держим ровно их написание — так
   новый объект в файле неотличим от авторского. Проверка не теоретическая:
   на ней и поймалось, что каталог звал этот куст строчными. */
{
  const seen = new Map();
  for (const m of GAME) {
    const t = readWorld(m);
    for (const mm of t.matchAll(/id="([^"]*)"/g)) {
      const k = mm[1].toLowerCase();
      if (!W.NATURE_MODELS.has(k)) continue;
      if (!seen.has(k)) seen.set(k, new Set());
      seen.get(k).add(mm[1]);
    }
  }
  const wrong = [];
  for (const [k, v] of seen) {
    if (!v.has(W.NATURE_MODELS.get(k).model)) {
      wrong.push(`${W.NATURE_MODELS.get(k).model}, а в картах ${[...v].join('/')}`);
    }
  }
  check(wrong.length === 0, wrong.length
    ? `написание не как у авторов: ${wrong.join('; ')}`
    : `все ${seen.size} моделей каталога названы точно так же, как в картах игры`);
}

// -------------------------------------- 2. разбор и сборка символ в символ

{
  let items = 0, worst = null;
  const stat = [];
  for (const m of GAME) {
    const text = readWorld(m);
    const w = W.parseWorld(text);
    items += w.items.length;
    stat.push(`${m} ${w.items.length}`);
    const back = W.buildWorld(w, w.items.map(x => ({ ...x })));
    if (back !== text) worst = m;
  }
  check(worst === null, worst === null
    ? `${GAME.length} файлов разобраны и собраны обратно символ в символ ` +
      `(природы ${items}: ${stat.join(', ')})`
    : `${worst}: сборка разошлась с исходником`);

  // и в байтах cp1251 тоже
  const t = readWorld(GAME[0]);
  const a = new Uint8Array(fs.readFileSync(worldPath(GAME[0])));
  const b = new Uint8Array(cp1251Encode(t));
  let same = a.length === b.length;
  if (same) for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) { same = false; break; }
  check(same, `${GAME[0]}: cp1251 туда и обратно байт в байт (${a.length} байт)`);
}

// ------------------------------------- 3. что именно попало в список

{
  const m = 'r1m1';
  const text = readWorld(m);
  const w = W.parseWorld(text);

  // ни одного вложенного узла: у детей групп org считается от родителя
  const nested = [];
  for (const it of w.items) {
    const line = text.lastIndexOf('\n', it.src[0]);
    if (text.slice(line + 1, it.src[0] + 1).indexOf('\t\t') >= 0) nested.push(it.name);
  }
  check(nested.length === 0, nested.length
    ? `в список попали вложенные узлы: ${nested.slice(0, 3).join(', ')}`
    : 'в списке только верхний уровень');

  // все они — природа из каталога
  const alien = w.items.filter(it => !W.NATURE_MODELS.has(it.model.toLowerCase()));
  check(alien.length === 0, alien.length
    ? `не природа: ${alien.slice(0, 3).map(a => a.model).join(', ')}`
    : `${w.items.length} объектов, все из каталога природы`);

  // src указывает ровно на свой узел
  const wrong = w.items.filter(it => {
    const piece = text.slice(it.src[0], it.src[1]);
    return piece.toLowerCase().indexOf('id="' + it.model.toLowerCase() + '"') < 0 ||
           piece.indexOf('\t<Node') !== 0;
  });
  check(wrong.length === 0, wrong.length
    ? `границы куска сбиты у ${wrong.length} объектов`
    : 'у каждого объекта свои границы в исходном тексте');

  const kinds = { stone: 0, plant: 0 };
  for (const it of w.items) kinds[it.kind]++;
  check(kinds.stone > 0, `в ${m} камней ${kinds.stone}, растений ${kinds.plant}`);
}

// --------------------------------------------- 4. правила расстановки

/* Правила замерены по оригиналу (см. шапку world.js): в воду не ставим,
   ближе 12 юнитов к дороге не ставим, ближе шести друг к другу не ставим,
   уклон не ограничиваем. Проверяем на выдуманном мире. */
{
  const world = 2048;
  const lake = { x: 500, z: 500, r: 200 };
  const road = [[0, 1000], [2048, 1000]];      // прямая дорога поперёк карты
  const roadNear = (x, z) => Math.abs(z - 1000) < W.NATURE_ROAD_CLEAR;
  const underWater = (x, z) => Math.hypot(x - lake.x, z - lake.z) < lake.r;

  let rng = 12345;
  const rnd = () => (rng = (rng * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const g = W.natureGroupById('r1_stones_bold');

  const put = [];
  const made = W.plantNature({
    x: 500, z: 900, radius: 400, count: 60, group: g, nextId: 1000, world,
    heightAt: () => 100, underWater, roadNear,
    crowded: (x, z, r) => put.some(p => Math.hypot(p.x - x, p.z - z) < r),
    rnd, placed: it => put.push(it),
  });
  check(made === put.length && made > 20, `поставлено ${made} камней из 60 попыток`);
  check(put.every(it => !underWater(it.x, it.z)), 'ни одного в воде');
  check(put.every(it => !roadNear(it.x, it.z)), 'ни одного ближе 12 юнитов к дороге');
  let minDist = 1e9;
  for (let i = 0; i < put.length; i++) {
    for (let j = i + 1; j < put.length; j++) {
      const d = Math.hypot(put[i].x - put[j].x, put[i].z - put[j].z);
      if (d < minDist) minDist = d;
    }
  }
  check(minDist >= W.NATURE_STEP - 1e-9,
    `ближайшая пара в ${minDist.toFixed(1)} юнитах, шаг ${W.NATURE_STEP}`);
  check(put.every(it => Math.hypot(it.x - 500, it.z - 900) <= 400 + 1e-9),
    'все в круге кисти');
  check(put.every(it => g.items.indexOf(it.model) >= 0), 'модели только из своей группы');
  check(new Set(put.map(it => it.model)).size > 1, 'внутри группы модели разные');
  check(put.every(it => it.y === 0), 'y ноль: объект садится на рельеф');

  // масштаб и поворот
  const band = W.NATURE_SCALE.stone;
  check(put.every(it => it.scale >= band[0] && it.scale <= band[1]),
    `масштаб в замеренной вилке ${band[0]}..${band[1]}`);
  check(new Set(put.map(it => it.scale.toFixed(3))).size > put.length / 2,
    'размер у каждого свой');
  check(put.every(it => it.rot[0] === 0 && it.rot[2] === 0),
    'поворот только вокруг Y');
  check(put.every(it => Math.abs(it.rot[1] * it.rot[1] + it.rot[3] * it.rot[3] - 1) < 1e-9),
    'кватернион единичный');
  check(new Set(put.map(it => it.rot[1].toFixed(3))).size > put.length / 2,
    'поворот у каждого свой');

  const ids = put.map(it => it.id);
  check(ids.every((v, i) => i === 0 || v === ids[i - 1] + 1) && ids[0] === 1000,
    `номера идут подряд с 1000 по ${ids[ids.length - 1]}`);
  check(put.every(it => it.name === 'Object' + it.id), 'имя = Object плюс номер');

  // один объект встаёт ровно в точку клика
  const one = [];
  W.plantNature({
    x: 700, z: 300, radius: 400, count: 1, group: g, nextId: 1, world,
    heightAt: () => 100, underWater, roadNear, crowded: () => false,
    rnd, placed: it => one.push(it),
  });
  check(one.length === 1 && one[0].x === 700 && one[0].z === 300,
    'на «1 шт.» объект встаёт ровно в точку клика');

  // растения берут свою вилку масштаба
  const pl = [];
  W.plantNature({
    x: 700, z: 300, radius: 100, count: 20, group: W.natureGroupById('r3_plants'),
    nextId: 1, world, heightAt: () => 100, underWater, roadNear,
    crowded: () => false, rnd, placed: it => pl.push(it),
  });
  const pb = W.NATURE_SCALE.plant;
  check(pl.length > 5 && pl.every(it => it.scale >= pb[0] && it.scale <= pb[1]),
    `у растений своя вилка ${pb[0]}..${pb[1]} (${pl.length} штук)`);
  check(pl.every(it => it.kind === 'plant'), 'вид у них plant — на холсте синие');

  // тот же поток случайности — та же расстановка
  const again = [];
  rng = 12345;
  W.plantNature({
    x: 500, z: 900, radius: 400, count: 60, group: g, nextId: 1000, world,
    heightAt: () => 100, underWater, roadNear,
    crowded: (x, z, r) => again.some(p => Math.hypot(p.x - x, p.z - z) < r),
    rnd, placed: it => again.push(it),
  });
  check(again.length === put.length &&
    again.every((it, i) => it.model === put[i].model && Math.abs(it.x - put[i].x) < 1e-9),
    'тот же случайный поток — та же расстановка');
}

// ---------------------------- 5. запись: добавили, убрали, всё остальное цело

{
  const m = 'r1m1';
  const text = readWorld(m);
  const w = W.parseWorld(text);
  const items = w.items.map(x => ({ ...x }));
  const before = items.length;

  let rng = 777;
  const rnd = () => (rng = (rng * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const g = W.natureGroupById('r1_crag_bigbold');
  let nextId = Math.max(w.lastId, w.maxName) + 1;
  const added = [];
  W.plantNature({
    x: 1500, z: 1500, radius: 200, count: 40, group: g, nextId, world: 4096,
    heightAt: () => 300, underWater: () => false, roadNear: () => false,
    crowded: () => false, rnd,
    placed: it => { added.push(it); items.push(it); },
  });
  let killed = 0;
  for (const it of items) if (it.src && killed < 25) { it.gone = true; killed++; }

  const out = W.buildWorld(w, items);
  const w2 = W.parseWorld(out);
  check(w2.items.length === before + added.length - killed,
    `было ${before}, добавили ${added.length}, убрали ${killed}, стало ${w2.items.length}`);
  check(w2.lastId >= added[added.length - 1].id,
    `LastId поднялся до ${w2.lastId}`);

  /* Всё, что не природа, обязано остаться прежним. Сравниваем все узлы,
     кроме природных: и текст, и порядок. */
  const others = t => {
    const keep = [];
    const wp = W.parseWorld(t);
    let pos = 0, out2 = '';
    for (const it of wp.items) { out2 += t.slice(pos, it.src[0]); pos = it.src[1]; }
    out2 += t.slice(pos);
    return out2;
  };
  const a = others(text), b = others(out);
  /* Различаться остаётся только заголовок с LastId и пустые строки в хвосте:
     дописанные узлы отделены пустой строкой, и когда мы их вырезаем, эти
     строки остаются. Схлопываем их — в самом файле их нет. */
  const strip = x => x.replace(/LastId="\d+"/, 'LastId=""')
    .replace(/(\r?\n)+(\s*<\/World>)/, '$1$2');
  check(strip(a) === strip(b), 'всё, что не природа, осталось символ в символ');

  const names = [];
  for (const mm of out.matchAll(/name="Object(\d+)"/g)) names.push(mm[1]);
  const dupBefore = names.length - new Set(names).size;
  const namesOld = [];
  for (const mm of text.matchAll(/name="Object(\d+)"/g)) namesOld.push(mm[1]);
  const dupOld = namesOld.length - new Set(namesOld).size;
  const known = new Set(namesOld);
  /* Повторов не должно ПРИБАВИТЬСЯ. Убавиться могут: пара повторов есть в
     самом файле игры, и удаление объекта может один из них снять. */
  check(dupBefore <= dupOld && added.every(it => !known.has(String(it.id))),
    `новых повторов имён не появилось (в оригинале ${dupOld}, стало ${dupBefore})`);

  // XML остаётся разбираемым: теги сбалансированы
  const open = (out.match(/<Node\b/g) || []).length;
  const selfClose = (out.match(/\/>/g) || []).length;
  const close = (out.match(/<\/Node>/g) || []).length;
  check(open === close + selfClose - (out.match(/<\?xml[^>]*\?>/g) || []).length * 0 -
        ((/<World[^>]*\/>/.test(out)) ? 1 : 0),
    `узлов ${open} = закрытых ${close} + самозакрытых ${selfClose}`);
}

// --------------------------------- 6. пустая карта: <World ... /> раскрывается

{
  const blank = '<?xml version="1.0" encoding="windows-1251" standalone="yes" ?>\n' +
    '<World\n\tname="Object612"\n\tclass="SgNode"\n\tLastId="0" />\n';
  const w = W.parseWorld(blank);
  check(w.items.length === 0 && w.selfClosing, 'пустая карта: природы нет, тег самозакрыт');
  check(W.buildWorld(w, []) === blank, 'без правок пустой файл не меняется');

  const it = W.makeNature(W.natureGroupById('r1_stones_bold'), 0, 1, 100, 200, 0.5, 1.1);
  const out = W.buildWorld(w, [it]);
  check(/<World[\s\S]*?>\s*<Node/.test(out) && out.indexOf('</World>') > 0,
    'после первой посадки тег раскрылся в пару');
  const w2 = W.parseWorld(out);
  check(w2.items.length === 1 && w2.items[0].model === it.model &&
        Math.abs(w2.items[0].x - 100) < 1e-9 && Math.abs(w2.items[0].z - 200) < 1e-9,
    'и объект читается обратно');
  check(w2.lastId === 1, 'LastId стал 1');

  const noId = '<World\n\tname="Object612"\n\tclass="SgNode" />\n';
  const w3 = W.parseWorld(noId);
  const out3 = W.buildWorld(w3, [W.makeNature(W.natureGroupById('r3_plants'), 1, 7,
    10, 20, 0, 1)]);
  check(/LastId="7"/.test(out3), 'если LastId в файле не было, он появляется');
}

console.log(bad ? `\nпроблем: ${bad}` : '\nПрирода в world.xml читается, ставится и пишется.');
process.exit(bad ? 1 : 0);
