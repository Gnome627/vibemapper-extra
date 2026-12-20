'use strict';
/* Объекты сцены — dynamicscene.xml.

   Что это

   Начальное состояние уровня: игрок, локации, НПС, города и — то, ради чего
   написан этот файл — деревья. В r1m1 объектов 4759, из них 2821 дерево.
   Файл текстовый, в windows-1251, и его же читают квесты и триггеры, поэтому
   переписывать его целиком нельзя: правим ровно те куски, что трогаем.

   Дерево записано так:

       <Object
           Name="dub31801"
           Belong="-1"
           Prototype="Breakable_Dub3"
           Pos="2001.909 327.239 1519.816"
           Rot="0.000 0.500 0.000 0.866" />

   Отступы — табуляции, между объектами пустая строка, у чисел три знака
   после запятой. Атрибутов ровно пять, других у деревьев не встречается
   (замер по 2821 объекту r1m1); у 21 дерева нет Rot — значит поворот
   необязателен, но мы пишем его всегда.

   Имя = имя модели плюс номер: dub3 + 1801. Номера сквозные по всему файлу,
   а следующий свободный лежит в корне, в атрибуте LastId. Мы берём номера
   оттуда же и LastId обновляем — так делал родной редактор.

   Belong="-1" у всех деревьев без исключения: это ничья декорация.

   Rot — кватернион x y z w. Поворот только вокруг Y: из 2821 дерева r1m1
   лишь у одного ненулевые x или z. Значит y = sin(угол/2), w = cos(угол/2).

   Pos.y — высота рельефа в точке: медиана разности с билинейной выборкой
   displace.bin равна 0.00 (p10 −0.11, p90 0.05).

   Какие деревья бывают

   Прототип должен быть из breakableobjects.xml с DestroyEffectType
   "CRASHTREE" — только такие ломаются от удара. Их 37, и они разбиваются на
   группы по три модели (иногда две или пять), а группы — по регионам:

       region1  дуб, ёлка, сосна, лиственное, сухое
       region2  дуб, сухое
       region3  тропическая пальма
       region4  пустынная пальма, сухое, дерево

   Проверено, что карты берут деревья строго своего региона: r1m* только
   region1, r2m* только region2 и так далее.

   Как авторы их ставили (замер по r1m1, r1m2, r2m1, r3m1, r4m1)

       до ближайшего соседа   медиана 15-30 юнитов, p5 6-12
       уклон под деревом      медиана 7-10° (в тропиках r3m1 20°)
       тайл под деревом       трава 46-80%, земля 16-33%, камень 2-20%
       под водой              ни одного на четырёх картах из пяти
       ближе 12 юнитов к дороге  0.0-0.4%

   То есть дорогу деревьями не перегораживали, в воду не ставили, а на
   склоне круче 35° дерево встречается как исключение. */

// ------------------------------------------------------------- каталог

/* Группы деревьев: заголовок для человека, прототип, имя модели и высота.

   Имя модели нужно, чтобы называть объекты как родной редактор: Name =
   модель + номер. Высота — средняя цифра из Size в breakableobjects.xml, в
   юнитах; по ней считается радиус тени под кроной. Всё это сверяется с
   breakableobjects.xml в tools/check_scene.js, выдумывать нельзя. */
const TREE_GROUPS = [
  { id: 'dub', title: 'Дуб', region: 'region1', items: [
    ['Breakable_Dub1', 'dub1', 24.5], ['Breakable_Dub2', 'dub2', 34.3],
    ['Breakable_Dub3', 'dub3', 28.7]] },
  { id: 'elka', title: 'Ёлка', region: 'region1', items: [
    ['Breakable_Elka1', 'elka1', 27.4], ['Breakable_Elka2', 'elka2', 35.8],
    ['Breakable_Elka3', 'elka3', 24.5]] },
  { id: 'sosna', title: 'Сосна', region: 'region1', items: [
    ['Breakable_Sosna1', 'sosna1', 22.5], ['Breakable_Sosna2', 'sosna2', 16.5],
    ['Breakable_Sosna3', 'sosna3', 22.7]] },
  { id: 'listvenoe', title: 'Лиственное', region: 'region1', items: [
    ['Breakable_Listvenoe1', 'listvenoe1', 17.9], ['Breakable_Listvenoe2', 'listvenoe2', 22.1],
    ['Breakable_Listvenoe3', 'listvenoe3', 18]] },
  { id: 'deadtree', title: 'Сухое', region: 'region1', items: [
    ['Breakable_DeadTree1', 'deadtree1', 34], ['Breakable_DeadTree2', 'deadtree2', 47.4],
    ['Breakable_DeadTree3', 'deadtree3', 26.8], ['Breakable_DeadTree4', 'deadtree4', 48.1],
    ['Breakable_DeadTree5', 'deadtree5', 42.3]] },

  { id: 'dub_r2', title: 'Дуб', region: 'region2', items: [
    ['Breakable_dub1_r2', 'dub1_r2', 21], ['Breakable_dub2_r2', 'dub2_r2', 28],
    ['Breakable_dub3_r2', 'dub3_r2', 29]] },
  { id: 'deadtree_r2', title: 'Сухое', region: 'region2', items: [
    ['Breakable_r2_deadtree1', 'r2_deadtree1', 21], ['Breakable_r2_deadtree2', 'r2_deadtree2', 29],
    ['Breakable_r2_deadtree3', 'r2_deadtree3', 19], ['Breakable_r2_deadtree4', 'r2_deadtree4', 32],
    ['Breakable_r2_deadtree5', 'r2_deadtree5', 17]] },

  { id: 'tropicpalma', title: 'Тропическая пальма', region: 'region3', items: [
    ['r3_tropicpalma1_dyn', 'r3_tropicpalma1', 17.2],
    ['r3_tropicpalma2_dyn', 'r3_tropicpalma2', 19.8],
    ['r3_tropicpalma3_dyn', 'r3_tropicpalma3', 29.5]] },

  { id: 'desert_palma', title: 'Пустынная пальма', region: 'region4', items: [
    ['r4_desert_palma_1_dyn', 'r4_desert_palma_1', 29.5],
    ['r4_desert_palma_2_dyn', 'r4_desert_palma_2', 24.5],
    ['r4_desert_palma_3_dyn', 'r4_desert_palma_3', 17.1]] },
  { id: 'desert_dtree', title: 'Сухое пустынное', region: 'region4', items: [
    ['desert_dtree_1_dyn', 'desert_dtree_1', 12], ['desert_dtree_2_dyn', 'desert_dtree_2', 18]] },
  { id: 'desert_tree', title: 'Пустынное дерево', region: 'region4', items: [
    ['desert_tree_1_dyn', 'desert_tree_1', 15.5], ['desert_tree_2_dyn', 'desert_tree_2', 26.8],
    ['desert_tree_3_dyn', 'desert_tree_3', 12.1]] },
];

/** Все прототипы деревьев, приведённые к нижнему регистру, — быстрый опознаватель. */
const TREE_PROTOS = (() => {
  const m = new Map();
  for (const g of TREE_GROUPS) for (const [proto, model, size] of g.items) {
    m.set(proto.toLowerCase(), { proto, model, size, group: g.id, region: g.region });
  }
  return m;
})();

/** Группы одного набора; region2 своих деревьев имеет, в отличие от травы. */
function treeGroupsFor(region) {
  const out = TREE_GROUPS.filter(g => g.region === region);
  return out.length ? out : TREE_GROUPS.filter(g => g.region === 'region1');
}

/* Высота ствола по прототипу, юниты. Нужна тем, кто рисует тень: чем выше
   дерево, тем шире пятно под ним. Незнакомый прототип — средний рост. */
function treeSize(proto) {
  const t = TREE_PROTOS.get(String(proto).toLowerCase());
  return t && t.size ? t.size : TREE_SIZE_TYPICAL;
}

const TREE_SIZE_TYPICAL = 25;

function treeGroupById(id) {
  for (const g of TREE_GROUPS) if (g.id === id) return g;
  return null;
}

// -------------------------------------------------------------- разбор

const SCENE_ROAD_CLEAR = 12;   // ближе этого к дороге дерева не ставим
const SCENE_MAX_SLOPE = 35;    // круче этого склона тоже не ставим

const SCENE_NUM = v => {
  const s = v.toFixed(3);
  return s === '-0.000' ? '0.000' : s;
};

/* Разбор dynamicscene.xml.

   Берём только самозакрывающиеся <Object ... />: вложенные (у игрока внутри
   машина, у машины кузов) закрываются парным тегом и деревьями не бывают.

   Возвращает { text, trees, lastId, names }. У каждого дерева запомнен кусок
   исходного текста [start, end) — вместе с отступом слева и переводом строки
   справа, чтобы удаление не оставляло дыр. */
function parseScene(text) {
  const trees = [];
  const names = new Set();
  const re = /<Object\b[^>]*?\/>/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const body = m[0];
    const nm = /Name="([^"]*)"/.exec(body);
    if (nm) names.add(nm[1]);
    const pr = /Prototype="([^"]*)"/.exec(body);
    if (!pr) continue;
    const info = TREE_PROTOS.get(pr[1].toLowerCase());
    if (!info) continue;
    const po = /Pos="([^"]*)"/.exec(body);
    if (!po) continue;
    const p = po[1].trim().split(/\s+/).map(Number);
    if (p.length < 3 || p.some(isNaN)) continue;
    const ro = /Rot="([^"]*)"/.exec(body);
    const q = ro ? ro[1].trim().split(/\s+/).map(Number) : [0, 0, 0, 1];

    // расширяем кусок влево на отступ, вправо — на перевод строки
    let start = m.index;
    while (start > 0 && (text[start - 1] === '\t' || text[start - 1] === ' ')) start--;
    let end = m.index + body.length;
    if (text[end] === '\r') end++;
    if (text[end] === '\n') end++;
    // и на пустую строку следом, если она есть
    if (text[end] === '\r' && text[end + 1] === '\n') end += 2;
    else if (text[end] === '\n') end++;

    /* Номер из имени: снимаем известное имя модели с начала, остаток —
       счётчик. Иначе цифра самой модели («dub3») смешалась бы с номером. */
    const nmv = nm ? nm[1] : '';
    const tail = nmv.indexOf(info.model) === 0 ? nmv.slice(info.model.length) : '';
    trees.push({
      id: /^\d+$/.test(tail) ? +tail : 0,
      name: nmv,
      proto: info.proto,
      model: info.model,
      group: info.group,
      belong: (/Belong="([^"]*)"/.exec(body) || [, '-1'])[1],
      x: p[0], y: p[1], z: p[2],
      rot: [q[0] || 0, q[1] || 0, q[2] || 0, q[3] === undefined ? 1 : q[3]],
      src: [start, end],
      gone: false,
    });
  }
  const li = /<DynamicScene\b[^>]*?LastId="(\d+)"/.exec(text);
  return {
    text,
    trees,
    names,
    lastId: li ? +li[1] : 0,
    eol: text.indexOf('\r\n') >= 0 ? '\r\n' : '\n',
  };
}

/** Один объект в том же виде, в каком его пишет родной редактор. */
function sceneTreeBlock(t, eol) {
  const nl = eol || '\n';
  return `${nl}\t<Object${nl}\t\tName="${t.name}"${nl}\t\tBelong="${t.belong || '-1'}"` +
    `${nl}\t\tPrototype="${t.proto}"` +
    `${nl}\t\tPos="${SCENE_NUM(t.x)} ${SCENE_NUM(t.y)} ${SCENE_NUM(t.z)}"` +
    `${nl}\t\tRot="${SCENE_NUM(t.rot[0])} ${SCENE_NUM(t.rot[1])} ` +
    `${SCENE_NUM(t.rot[2])} ${SCENE_NUM(t.rot[3])}" />${nl}`;
}

/* Сборка файла обратно.

   Из исходного текста вырезаем куски удалённых деревьев, новые дописываем
   перед закрывающим тегом, LastId поднимаем до последнего выданного номера.
   Всё остальное — квесты, локации, НПС, отступы, комментарии — остаётся
   ровно тем же байтом. */
function buildScene(scene, trees) {
  const eol = scene.eol;
  const cuts = [];
  const fresh = [];
  let maxId = scene.lastId;
  for (const t of trees) {
    if (t.src) { if (t.gone) cuts.push(t.src); continue; }
    if (t.gone) continue;
    fresh.push(t);
    /* Номер берём из поля, а не из хвоста имени: имена моделей сами кончаются
       цифрой, и «elka3» плюс «4378» с конца читается как 34378. */
    if (t.id > maxId) maxId = t.id;
  }

  cuts.sort((a, b) => a[0] - b[0]);
  let out = '';
  let at = 0;
  for (const [s, e] of cuts) {
    if (s < at) continue;              // перекрытий быть не должно, но подстрахуемся
    out += scene.text.slice(at, s);
    at = e;
  }
  out += scene.text.slice(at);

  if (fresh.length) {
    const close = out.lastIndexOf('</DynamicScene>');
    if (close < 0) throw new Error('dynamicscene.xml: нет закрывающего тега');
    /* Перед закрывающим тегом оставляем ровно один перевод строки: блок сам
       начинается с перевода, и вместе выходит пустая строка-разделитель — та
       же, что между объектами в оригинале. */
    const head = out.slice(0, close).replace(/[\r\n]+$/, '') + eol;
    const body = fresh.map(t => sceneTreeBlock(t, eol)).join('');
    out = head + body + out.slice(close);
  }

  if (maxId !== scene.lastId) {
    if (/<DynamicScene\b[^>]*?LastId="/.test(out)) {
      out = out.replace(/(<DynamicScene\b[^>]*?LastId=")(\d+)(")/,
        (all, a, num, b) => a + maxId + b);
    } else {
      /* У отладочной карты `1` атрибута нет вовсе. Дописываем в том же виде,
         в каком его пишет родной редактор: с новой строки, с табуляцией. */
      out = out.replace(/<DynamicScene\b([^>]*)>/,
        (all, attrs) => `<DynamicScene${attrs}${eol}\tLastId="${maxId}">`);
    }
  }
  return out;
}

/* Новое дерево: имя, координаты, случайный рыск.

   counter — номер из LastId; он же ложится в поле id, потому что из имени
   его потом не вытащить (имена моделей сами кончаются цифрой).
   yaw — угол в радианах; кватернион поворота вокруг Y это (0, sin, 0, cos)
   от половины угла. */
function makeTree(group, index, counter, x, y, z, yaw) {
  const pair = group.items[index % group.items.length];
  return {
    name: pair[1] + counter, id: counter, proto: pair[0], model: pair[1],
    group: group.id, belong: '-1', x, y, z,
    rot: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)],
    src: null, gone: false,
  };
}

/* Посадка деревьев в круге.

   Чистая функция: всё, что нужно знать о мире, приходит в opts, поэтому её
   можно прогнать в node и проверить правила, не поднимая браузер.

     x, z, radius   центр и радиус мазка, мировые юниты
     step           наименьшее расстояние между стволами
     group          группа пород из TREE_GROUPS
     nextId         номер, с которого выдавать имена
     world          сторона карты в юнитах
     heightAt(x,z)  высота рельефа
     slopeAt(x,z)   уклон в градусах
     underWater(x,z,y)  правда, если точка под водой
     roadNear(x,z)  правда, если рядом дорога
     crowded(x,z,r) правда, если ближе r уже стоит дерево
     rnd()          источник случайности, по умолчанию Math.random

   Правила отказа выведены из оригинальных карт: в воде деревьев нет, ближе
   12 юнитов к дороге 0.0-0.4%, склон под деревом медианно 7-10°.

   Попыток делаем вдвое больше, чем деревьев поместится: часть точек отсеют
   соседи и запреты, а лишняя попытка почти ничего не стоит. */
function plantTrees(opts) {
  const rnd = opts.rnd || Math.random;
  const R = opts.radius, step = opts.step;
  const tries = Math.max(4, Math.ceil((Math.PI * R * R) / (step * step)) * 2);
  const out = [];
  let id = opts.nextId;
  for (let k = 0; k < tries; k++) {
    const ang = rnd() * Math.PI * 2;
    const rad = R * Math.sqrt(rnd());
    const x = opts.x + Math.cos(ang) * rad;
    const z = opts.z + Math.sin(ang) * rad;
    if (x < 0 || z < 0 || x >= opts.world || z >= opts.world) continue;
    if (opts.crowded && opts.crowded(x, z, step)) continue;
    const y = opts.heightAt(x, z);
    if (opts.underWater && opts.underWater(x, z, y)) continue;
    if (opts.slopeAt && opts.slopeAt(x, z) > SCENE_MAX_SLOPE) continue;
    if (opts.roadNear && opts.roadNear(x, z)) continue;
    const t = makeTree(opts.group, (rnd() * opts.group.items.length) | 0,
      id++, x, y, z, rnd() * Math.PI * 2);
    out.push(t);
    if (opts.planted) opts.planted(t);      // чтобы следующий бросок видел соседа
  }
  return out;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    TREE_GROUPS, TREE_PROTOS, treeGroupsFor, treeGroupById, treeSize,
    TREE_SIZE_TYPICAL,
    parseScene, buildScene, sceneTreeBlock, makeTree, plantTrees,
    SCENE_ROAD_CLEAR, SCENE_MAX_SLOPE,
  };
}
