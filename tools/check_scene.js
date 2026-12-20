'use strict';
/* Проверка объектов сцены: разбор dynamicscene.xml и посадка деревьев.

   Запуск из корня установки игры:
       node vibemapper/tools/check_scene.js

   В игру ничего не пишет. */

const fs = require('fs');
const path = require('path');
const SC = require('../static/scene.js');
const { cp1251Decode, cp1251Encode } = require('../static/cp1251.js');

const root = process.cwd();
const maps = path.join(root, 'data', 'maps');

let bad = 0;
const check = (ok, what) => {
  console.log(`${ok ? 'OK  ' : 'СБОЙ'}  ${what}`);
  if (!ok) bad++;
};

const scenePath = m => path.join(maps, m, 'dynamicscene.xml');
const readScene = m => cp1251Decode(fs.readFileSync(scenePath(m)).buffer.slice(0));
const GAME = fs.readdirSync(maps)
  .filter(m => /^r\dm\d$/.test(m) && fs.existsSync(scenePath(m)))
  .sort();

// ------------------------------------------- 1. каталог сверен с игрой

{
  const src = cp1251Decode(fs.readFileSync(
    path.join(root, 'data', 'gamedata', 'gameobjects', 'breakableobjects.xml')).buffer.slice(0));
  const proto = new Map();
  for (const m of src.matchAll(/<Prototype\b([\s\S]*?)\/>/g)) {
    const b = m[1];
    const nm = /Name\s*=\s*"([^"]*)"/.exec(b);
    if (!nm) continue;
    proto.set(nm[1].toLowerCase(), {
      crash: /DestroyEffectType\s*=\s*"CRASHTREE"/.test(b),
      model: (/ModelFile\s*=\s*"([^"]*)"/.exec(b) || [, ''])[1],
      // Size = "ширина высота глубина"; нас интересует высота ствола
      size: +((/Size\s*=\s*"[^" ]+ +([\d.]+)/.exec(b) || [, 0])[1]),
    });
  }
  const problems = [];
  let n = 0;
  for (const g of SC.TREE_GROUPS) {
    for (const [name, model, size] of g.items) {
      n++;
      const p = proto.get(name.toLowerCase());
      if (!p) { problems.push(`${name}: нет такого прототипа`); continue; }
      if (!p.crash) problems.push(`${name}: не CRASHTREE`);
      if (p.model.toLowerCase() !== model.toLowerCase()) {
        problems.push(`${name}: модель ${p.model}, а в каталоге ${model}`);
      }
      /* Высота нужна тени под кроной: радиус пятна считается от неё. Своих
         цифр тут быть не может — только Size из breakableobjects.xml. */
      if (Math.abs((size || 0) - p.size) > 0.01) {
        problems.push(`${name}: высота ${size}, а в игре ${p.size}`);
      }
      if (Math.abs(SC.treeSize(name) - p.size) > 0.01) {
        problems.push(`${name}: treeSize вернул ${SC.treeSize(name)}`);
      }
    }
  }
  check(problems.length === 0, problems.length ? problems.join('; ')
    : `${n} прототипов каталога есть в breakableobjects.xml, все CRASHTREE, ` +
      `имена моделей и высоты совпадают`);

  // и наоборот: не забыли ли мы дерево, которое игра считает деревом
  const mine = new Set();
  for (const g of SC.TREE_GROUPS) for (const [name] of g.items) mine.add(name.toLowerCase());
  const missed = [];
  for (const [name, p] of proto) {
    if (!p.crash || mine.has(name)) continue;
    if (name === 'factory_box') continue;      // ящик, а не дерево
    missed.push(name);
  }
  check(SC.treeSize('какой-то_чужой_объект') === SC.TREE_SIZE_TYPICAL,
    `у незнакомого прототипа высота средняя, ${SC.TREE_SIZE_TYPICAL} юнитов`);

  check(missed.length === 0, missed.length
    ? `в каталог не попали: ${missed.join(', ')}`
    : 'все CRASHTREE-прототипы игры разложены по группам (кроме ящика factory_box)');
}

// -------------------------------------- 2. разбор и сборка байт в байт

{
  let trees = 0, worst = null;
  const stat = [];
  for (const m of GAME) {
    const text = readScene(m);
    const sc = SC.parseScene(text);
    trees += sc.trees.length;
    stat.push(`${m} ${sc.trees.length}`);
    const back = SC.buildScene(sc, sc.trees);
    if (back !== text) worst = m;
  }
  check(worst === null, worst === null
    ? `${GAME.length} сцен разобраны и собраны обратно символ в символ ` +
      `(деревьев ${trees}: ${stat.join(', ')})`
    : `${worst}: пересобранная сцена не совпала с исходной`);
}

// --------------------------------- 3. что мы считаем деревом, то и стоит

{
  const m = GAME[0];
  const sc = SC.parseScene(readScene(m));
  let belong = 0, yaw = 0, named = 0;
  for (const t of sc.trees) {
    if (t.belong !== '-1') belong++;
    if (Math.abs(t.rot[0]) > 1e-6 || Math.abs(t.rot[2]) > 1e-6) yaw++;
    if (t.name.indexOf(t.model) === 0 && /^\d+$/.test(t.name.slice(t.model.length))) named++;
  }
  check(belong === 0, `${m}: Belong="-1" у всех ${sc.trees.length} деревьев`);
  check(yaw <= 1, `${m}: поворот только вокруг Y (исключений ${yaw})`);
  check(named / sc.trees.length > 0.99,
    `${m}: имя = модель + номер у ${named} из ${sc.trees.length}`);
  check(sc.lastId > 0, `${m}: LastId=${sc.lastId} прочитан`);

  const nums = sc.trees.map(t => +t.name.slice(t.model.length)).filter(v => v > 0);
  check(Math.max(...nums) <= sc.lastId,
    `${m}: номера имён не выходят за LastId (максимум ${Math.max(...nums)})`);
}

// ----------------------------------- 4. деревья берут прототипы своего региона

{
  const wrong = [];
  for (const m of GAME) {
    const want = 'region' + m[1];
    const sc = SC.parseScene(readScene(m));
    for (const t of sc.trees) {
      const info = SC.TREE_PROTOS.get(t.proto.toLowerCase());
      if (info && info.region !== want) { wrong.push(`${m}: ${t.proto}`); break; }
    }
  }
  check(wrong.length === 0, wrong.length
    ? `чужие наборы: ${wrong.join(', ')}`
    : 'на каждой карте деревья только своего региона');
}

// ------------------------------------------------ 5. посадка и вырубка

{
  const m = GAME[0];
  const text = readScene(m);
  const sc = SC.parseScene(text);
  const trees = sc.trees.map(t => ({ ...t }));
  const before = trees.length;

  // сажаем три дерева
  const g = SC.treeGroupById('elka');
  let id = sc.lastId;
  const fresh = [];
  for (let i = 0; i < 3; i++) {
    id++;
    fresh.push(SC.makeTree(g, i, id, 1000 + i, 300.5, 2000 + i, i * 1.1));
  }
  trees.push(...fresh);
  // и рубим два первых существующих
  trees[0].gone = true;
  trees[1].gone = true;

  const out = SC.buildScene(sc, trees);
  const sc2 = SC.parseScene(out);
  check(sc2.trees.length === before + 1,
    `посадили 3, срубили 2: было ${before}, стало ${sc2.trees.length}`);
  check(sc2.lastId === id, `LastId поднялся до ${sc2.lastId}`);
  const names = new Set(sc2.trees.map(t => t.name));
  check(fresh.every(t => names.has(t.name)), 'новые деревья нашлись после перечитывания');
  check(!names.has(sc.trees[0].name) && !names.has(sc.trees[1].name),
    'срубленные деревья из файла исчезли');

  const back = sc2.trees.find(t => t.name === fresh[0].name);
  check(back && Math.abs(back.x - fresh[0].x) < 0.001 && Math.abs(back.y - fresh[0].y) < 0.001
    && Math.abs(back.z - fresh[0].z) < 0.001,
    'координаты пережили запись и чтение (три знака после запятой)');

  // весь остальной файл не тронут
  const strip = s => s.replace(/<Object\b[^>]*?\/>/g, '').replace(/LastId="\d+"/, '')
    .replace(/[\r\n\t ]+/g, ' ');
  check(strip(out) === strip(text), 'всё, что не объект, осталось прежним');

  // и файл всё ещё разбирается как XML
  const objOpen = (out.match(/<Object\b/g) || []).length;
  const objClose = (out.match(/\/>/g) || []).length + (out.match(/<\/Object>/g) || []).length;
  check(objOpen <= objClose, `теги сходятся: <Object ${objOpen}, закрытий ${objClose}`);
  check(out.trimEnd().endsWith('</DynamicScene>'),
    'закрывающий тег остался в конце файла');
  check((out.match(/<\/DynamicScene>/g) || []).length === 1,
    'закрывающий тег ровно один');
}

// --------------------------------------- 6. cp1251 переживает перезапись

{
  const m = GAME[0];
  const raw = fs.readFileSync(scenePath(m));
  const text = cp1251Decode(raw.buffer.slice(0));
  const sc = SC.parseScene(text);
  const bytes = cp1251Encode(SC.buildScene(sc, sc.trees));
  const same = bytes.length === raw.length && bytes.every((v, i) => v === raw[i]);
  check(same, same
    ? `${m}: сцена без правок пишется байт в байт (${(raw.length / 1024).toFixed(0)} КБ, cp1251)`
    : `${m}: байты разошлись после перекодировки`);

  /* Кириллицы в сценах игры нет ни в одной, но файл всё равно объявлен
     windows-1251 и писать его надо ею же. Что кодировщик русский не портит,
     проверяем отдельной строкой, а не выдумываем её наличие в файле. */
  const rus = (text.match(/[А-Яа-яЁё]/g) || []).length;
  const back = cp1251Decode(cp1251Encode('Ёлка у дороги').buffer.slice(0));
  check(back === 'Ёлка у дороги',
    `${m}: кириллицы в сцене ${rus} символов; кодировщик cp1251 её не портит`);
}

// ------------------------------------------- 7. пустая карта тоже читается

for (const m of ['1', 'midwest']) {
  if (!fs.existsSync(scenePath(m))) continue;
  const sc = SC.parseScene(readScene(m));
  check(sc.trees.length === 0, `${m}: деревьев нет, разбор не падает (LastId=${sc.lastId})`);
  const t = SC.makeTree(SC.treeGroupById('dub'), 0, sc.lastId + 1, 100, 255, 100, 0.5);
  const out = SC.buildScene(sc, [t]);
  const sc2 = SC.parseScene(out);
  check(sc2.trees.length === 1 && sc2.lastId === sc.lastId + 1,
    `${m}: в пустую сцену дерево сажается`);
}

// ------------------------------------------------------- 8. правила посадки

/* Кисть проверяем на выдуманном мире: озеро слева, дорога поперёк, обрыв на
   юге. Так видно каждое правило по отдельности, а на настоящей карте
   пришлось бы верить, что нужный случай там встретился. */
{
  const world = 1024;
  const lakeEdge = 300;
  const roadZ = 700;
  const heightAt = (x, z) => (x < lakeEdge ? 90 : 100 + (x - lakeEdge) * 0.02);
  const slopeAt = (x, z) => (z > 850 ? 60 : 5);
  const underWater = (x, z, y) => x < lakeEdge;
  const roadNear = (x, z) => Math.abs(z - roadZ) < SC.SCENE_ROAD_CLEAR;

  const placed = [];
  const crowded = (x, z, r) => placed.some(t => Math.hypot(t.x - x, t.z - z) < r);
  let rng = 20240827;
  const rnd = () => (rng = (rng * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;

  const group = SC.treeGroupById('sosna');
  const step = 15;
  const plant = () => {
    placed.length = 0;
    rng = 20240827;
    return SC.plantTrees({
      x: 500, z: 500, radius: 300, step, group, nextId: 5000, world,
      heightAt, slopeAt, underWater, roadNear, crowded, rnd,
      planted: t => placed.push(t),
    });
  };
  const out = plant();

  check(out.length > 20, `посажено ${out.length} деревьев за один мазок`);

  let close = 0, wet = 0, onRoad = 0, steep = 0, outside = 0, offGroup = 0, badY = 0;
  for (let i = 0; i < out.length; i++) {
    const t = out[i];
    for (let j = 0; j < i; j++) {
      if (Math.hypot(t.x - out[j].x, t.z - out[j].z) < step - 1e-6) close++;
    }
    if (underWater(t.x, t.z, t.y)) wet++;
    if (roadNear(t.x, t.z)) onRoad++;
    if (slopeAt(t.x, t.z) > SC.SCENE_MAX_SLOPE) steep++;
    if (Math.hypot(t.x - 500, t.z - 500) > 300 + 1e-6) outside++;
    if (!group.items.some(it => it[0] === t.proto)) offGroup++;
    if (Math.abs(t.y - heightAt(t.x, t.z)) > 1e-6) badY++;
  }
  check(close === 0, `никакие два ствола не ближе шага ${step} юнитов`);
  check(wet === 0, 'в воду деревья не встали');
  check(onRoad === 0, `ближе ${SC.SCENE_ROAD_CLEAR} юнитов к дороге ни одного`);
  check(steep === 0, `на склон круче ${SC.SCENE_MAX_SLOPE}° ни одного`);
  check(outside === 0, 'все деревья внутри круга кисти');
  check(offGroup === 0, `порода одна на весь мазок (${group.title})`);
  check(badY === 0, 'высота каждого дерева взята из рельефа');

  const models = new Set(out.map(t => t.proto));
  check(models.size === group.items.length,
    `внутри породы модели перемешаны: ${models.size} из ${group.items.length}`);

  const ids = out.map(t => t.id);
  check(new Set(ids).size === ids.length && Math.min(...ids) === 5000,
    `номера идут подряд с 5000 по ${Math.max(...ids)}`);
  check(out.every(t => t.name === t.model + t.id), 'имя = модель + номер');

  const again = plant();
  check(again.length === out.length && again.every((t, i) =>
    t.name === out[i].name && Math.abs(t.x - out[i].x) < 1e-9),
    'тот же случайный поток — тот же лес');

  // и всё это ложится в файл
  const sc = SC.parseScene(readScene(GAME[0]));
  const merged = sc.trees.map(t => ({ ...t })).concat(out);
  const text = SC.buildScene(sc, merged);
  const sc2 = SC.parseScene(text);
  check(sc2.trees.length === sc.trees.length + out.length,
    `после записи в сцене ${sc2.trees.length} деревьев`);
  check(sc2.lastId === Math.max(...ids), `LastId стал ${sc2.lastId}`);
  const names = new Set(sc2.trees.map(t => t.name));
  check(names.size === sc2.trees.length, 'имена в файле не повторяются');
}

// ------------------------------------------ выбор породы в панели

/* Список пород в панели: породы набора карты сверху и выбраны по умолчанию,
   остальные наборы ниже — но доступны. Прототип берётся движком по имени,
   поэтому чужая порода на карте работает; запрещать её нечего.

   Функцию выдёргиваем из sceneui.js и запускаем на заглушке DOM: это
   единственная логика панели, у которой есть что проверять. */
{
  const ui = fs.readFileSync(path.join(__dirname, '..', 'static', 'sceneui.js'), 'utf8');
  const from = ui.indexOf('function sceneFillGroups(');
  const to = ui.indexOf('function sceneInfo(');
  check(from > 0 && to > from, 'sceneFillGroups найдена в sceneui.js');
  const src = ui.slice(from, to);

  const mkNode = () => {
    const n = { kids: [], label: '', value: '', textContent: '',
      appendChild(c) { n.kids.push(c); } };
    Object.defineProperty(n, 'innerHTML', { set() { n.kids.length = 0; }, get: () => '' });
    return n;
  };
  const document = { createElement: mkNode };

  const fill = (region, had) => {
    const sel = mkNode();
    sel.value = had || '';
    const $ = id => (id === 'treeGroup' ? sel : null);
    const TIL = { region };
    new Function('$', 'TIL', 'document', 'TREE_GROUPS', 'treeGroupsFor', 'treeGroupById',
      src + '\nsceneFillGroups();')(
      $, TIL, document, SC.TREE_GROUPS, SC.treeGroupsFor, SC.treeGroupById);
    return sel;
  };

  const sel = fill('region1');
  const flat = [];
  for (const box of sel.kids) for (const o of box.kids) flat.push(o.value);
  check(flat.length === SC.TREE_GROUPS.length &&
    SC.TREE_GROUPS.every(g => flat.indexOf(g.id) >= 0),
    `в списке все ${flat.length} пород, а не только свои`);
  check(new Set(flat).size === flat.length, 'ни одна порода не задвоена');

  for (const r of ['region1', 'region2', 'region3', 'region4']) {
    const s2 = fill(r);
    const own = SC.treeGroupsFor(r);
    const first = s2.kids[0];
    check(first.label.indexOf(r) === 0 && first.label.indexOf('набор карты') > 0,
      `${r}: свой набор первым — «${first.label}»`);
    check(first.kids.length === own.length && s2.value === own[0].id,
      `${r}: по умолчанию ${s2.value}`);
    check(s2.kids.length === 4, `${r}: наборы разложены по четырём группам`);
  }

  // чужой выбор сбрасывается на набор карты, свой — держится
  check(fill('region4', 'elka').value === 'desert_palma',
    'открыли карту другого набора — порода вернулась к её набору');
  check(fill('region4', 'desert_dtree').value === 'desert_dtree',
    'своя порода после перерисовки списка остаётся выбранной');
}

console.log(bad ? `\nпроблем: ${bad}` : '\nСцена читается, пишется и деревья сажаются.');
process.exit(bad ? 1 : 0);
