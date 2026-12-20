'use strict';
/* world.xml — статичные объекты уровня.

   Это дерево сцены родного редактора: узлы <Node> с моделью в id, позицией в
   org, поворотом в rot и необязательным scale. Верхний уровень — объекты
   уровня, вложенные <Node class="SgNode"> — группы (двор с домами, источник
   звука), у их детей org отсчитывается от родителя.

   Мы трогаем ТОЛЬКО верхний уровень и только природу: камни и растения из
   data/editor/virtualtree.xml (ветки Nature/Stones и Nature/Plants) плюс
   кусты, которые в том дереве лежат под Trees. Всё остальное — дома, столбы,
   звуки, группы — переносится в новый файл байт в байт, как и в
   dynamicscene.xml.

   Узел:

       <Node
           name="Object543"
           class="SgAnimatedModelNode"
           org="3315.733 0.000 3511.628"
           orgRel="1"
           rot="0.0000 0.9511 0.0000 0.3090"
           scale="0.997 0.997 0.997"
           id="boulder_stone1"
           ndmAction="0" />

   org  — x y z, три знака. При orgRel="1" y отсчитывается ОТ РЕЛЬЕФА: в
          оригинале у 78% камней там ноль, а отрицательные значения (до -200)
          — это закопанные скалы, из которых торчит верхушка. Мы всегда
          пишем ноль: объект садится на землю.
   rot  — кватернион, только вокруг Y: (0, sin(a/2), 0, cos(a/2)).
   scale— одинаковый по трём осям.
   name — метка редактора, обязана быть уникальной; номер берём из LastId.

   Замер по десяти оригинальным картам (6104 природных объекта верхнего
   уровня, ещё 29 лежат внутри групп — их не трогаем):

       scale      камни 0.82-1.67 (медиана 1.04), растения 0.84-1.17 (1.00),
                  кусты шире: region1 0.83-1.43, region2 0.83-1.65,
                  джунгли 0.82-1.14
       y          у камней 21.6% закопаны, у растений и кустов всегда 0
       уклон      камни медиана 10.7°, круче 35° — 16.4%; растения 3.6°/11.3%;
                  кусты 5.6-6.2°, круче 35° — 1.3-6.2%
       под водой  0.6% камней, 0.35% растений, 0.36-0.57% кустов
       до дороги  ближе 12 юнитов 0.0-2.0%
       до соседа  медиана 14-80 у камней, 7-12 у растений

   Отсюда правила кисти: в воду не ставим, ближе 12 юнитов к дороге не
   ставим, уклон НЕ ограничиваем (камни на круче — это норма), масштаб берём
   случайный из замеренной вилки, поворот случайный. */

// ------------------------------------------------------------- каталог

/* Природные объекты из virtualtree.xml: ветки Nature/Stones и Nature/Plants,
   разложенные по регионам. Эта часть таблицы сгенерирована из самого
   virtualtree.xml и сверяется с ним в tools/check_world.js.

   Плюс кусты — единственное сознательное дополнение к дереву редактора.
   Кусты лежат там не в Plants, а в Nature/Trees, вперемешку с настоящими
   деревьями; region1-х кустов в дереве нет вообще, хотя в картах их сотни.
   Поэтому список кустов задан здесь явно, и в тесте у каждого проверяется
   ровно то, что делает его кустом, а не деревом:

     - он НЕ ломается: такого прототипа нет в breakableobjects.xml, значит
       кисть деревьев его не поставит и пересечения между кистями нет;
     - он лежит в world.xml оригинальных карт, и помногу:
           r1_dub_kust1/2    219-763 на карту в r1m1..r1m4
           dub_kust1/2_r2    41-656 в r2m1, r2m2
           r3_junglebush1-3  76-402 в r3m1, r3m2
     - его модель есть на диске в data/models/nature/<набор>/trees.

   Вилка масштаба у каждой группы своя, замеренная: у кустов она шире, чем
   у грядок и папоротников (см. поле scale).

   Что в Nature/Trees осталось за бортом: r3_tropictree1/2 и t_greattree1/2/3_
   — это статичные ДЕРЕВЬЯ, не кусты, и kustarnik1-3 — их в картах по 1-5
   штук, то есть штучная расстановка, а не кисть. */
const NATURE_GROUPS = [
  { id: 'r1_crag_copped', title: 'Скалы срезанные', region: 'region1', kind: 'stone', items: [
    'crag_copped_1', 'crag_copped_2', 'crag_copped_3', 'crag_copped_4',
    'crag_copped_5', 'crag_copped_6', 'crag_copped_7', 'crag_copped_8'] },
  { id: 'r1_crag_bigbold', title: 'Скалы крупные', region: 'region1', kind: 'stone', items: [
    'big_crag_1', 'big_crag_2', 'big_crag_3', 'big_crag_4', 'big_crag_5',
    'big_crag_6', 'big_crag_7', 'big_crag_8', 'big_crag_9', 'big_crag_10',
    'big_crag_11', 'big_crag_12'] },
  { id: 'r1_stones_bold', title: 'Камни и валуны', region: 'region1', kind: 'stone', items: [
    'sml_stone1', 'sml_stone2', 'sml_stone3', 'boulder_stone1',
    'boulder_stone2', 'boulder_stone3', 'boulder_stone4', 'big_stone1',
    'big_stone2', 'big_stone3', 'big_stone4', 'big_stone5'] },
  { id: 'r1_plants', title: 'Грядки', region: 'region1', kind: 'plant', items: [
    'seedbed', 'seedbad_tomato'] },
  { id: 'r1_bushes', title: 'Кусты', region: 'region1', kind: 'plant',
    // написание как у авторов: в картах эти два стоят 2236 и 2292 раза
    scale: [0.83, 1.43], items: ['r1_Dub_Kust1', 'r1_Dub_Kust2'] },

  { id: 'r2_crag_copped', title: 'Скалы срезанные', region: 'region2', kind: 'stone', items: [
    'r2_crag_copped_1', 'r2_crag_copped_2', 'r2_crag_copped_3',
    'r2_crag_copped_4', 'r2_crag_copped_5', 'r2_crag_copped_6',
    'r2_crag_copped_7', 'r2_crag_copped_8'] },
  { id: 'r2_bushes', title: 'Кусты', region: 'region2', kind: 'plant',
    scale: [0.83, 1.65], items: ['dub_kust1_r2', 'dub_kust2_r2'] },

  { id: 'r3_stones', title: 'Валуны', region: 'region3', kind: 'stone', items: [
    'crag_boulder1', 'crag_boulder2', 'crag_boulder3', 'crag_boulder4'] },
  { id: 'r3_plants', title: 'Цветы и папоротники', region: 'region3', kind: 'plant', items: [
    'r3_t_bush_flower1', 'r3_t_bush_flower2', 'r3_t_bush_flower3',
    'r3_tropicfern1', 'r3_tropicfern2', 'r3_tropicfern3'] },
  { id: 'r3_bushes', title: 'Кусты джунглей', region: 'region3', kind: 'plant',
    scale: [0.82, 1.14],
    items: ['r3_junglebush1', 'r3_junglebush2', 'r3_junglebush3'] },

  { id: 'r4_crag_desert', title: 'Скалы пустынные', region: 'region4', kind: 'stone', items: [
    'crag_desert_1', 'crag_desert_2', 'crag_desert_3', 'crag_desert_4',
    'crag_desert_5', 'crag_desert_6', 'crag_desert_7'] },
];

/** Модель -> её группа. Заодно опознаватель «наш ли это объект». */
const NATURE_MODELS = (() => {
  const m = new Map();
  for (const g of NATURE_GROUPS) for (const model of g.items) {
    m.set(model.toLowerCase(), { model, group: g.id, region: g.region, kind: g.kind });
  }
  return m;
})();

/** Группы одного набора. У region2 и region4 растений в дереве редактора нет. */
function natureGroupsFor(region) {
  return NATURE_GROUPS.filter(g => g.region === region);
}

function natureGroupById(id) {
  for (const g of NATURE_GROUPS) if (g.id === id) return g;
  return null;
}

/* Вилка масштаба по замеру оригинала: 10-й и 90-й процентили. Дальше них
   уходят единичные объекты, поставленные руками под конкретный вид.

   Это значение по умолчанию; у группы может стоять своё поле scale. */
const NATURE_SCALE = { stone: [0.82, 1.67], plant: [0.84, 1.17] };

const NATURE_ROAD_CLEAR = 12;   // ближе этого к дороге не ставим
const NATURE_STEP = 6;          // и не ближе этого друг к другу

// -------------------------------------------------------------- разбор

const WORLD_HEAD = /<World\b([^>]*?)(\/?)>/;

/* Разбор world.xml.

   Возвращает { text, items, lastId, eol, selfClosing }. items — только узлы
   ВЕРХНЕГО уровня, чья модель есть в каталоге природы; у каждого src — точные
   границы в исходном тексте, чтобы удаление вырезало ровно его.

   Верхний уровень узнаём по отступу: дети <World> идут с одним табом,
   вложенные — с двумя и больше. */
function parseWorld(text) {
  const eol = text.indexOf('\r\n') >= 0 ? '\r\n' : '\n';
  const head = WORLD_HEAD.exec(text);
  if (!head) throw new Error('в файле нет <World>');
  const selfClosing = head[2] === '/';
  const lastIdM = /LastId\s*=\s*"(\d+)"/.exec(head[1] || '');
  let lastId = lastIdM ? +lastIdM[1] : 0;

  const items = [];
  let maxName = 0;
  const re = /(\r?\n)(\t)<Node\b/g;
  let m;
  while ((m = re.exec(text))) {
    const start = m.index + m[1].length;         // с начала строки, без переноса
    const gt = text.indexOf('>', start);
    if (gt < 0) break;
    const selfEnd = text[gt - 1] === '/';
    const body = text.slice(start, gt);
    const nameM = /name\s*=\s*"Object(\d+)"/.exec(body);
    if (nameM && +nameM[1] > maxName) maxName = +nameM[1];
    if (!selfEnd) continue;                      // группа: внутрь не лезем
    const id = (/\bid\s*=\s*"([^"]*)"/.exec(body) || [, ''])[1];
    const nat = NATURE_MODELS.get(id.toLowerCase());
    if (!nat) continue;
    const org = (/org\s*=\s*"([^"]*)"/.exec(body) || [, ''])[1].split(/\s+/).map(Number);
    if (org.length !== 3 || org.some(v => !isFinite(v))) continue;
    const rot = (/rot\s*=\s*"([^"]*)"/.exec(body) || [, ''])[1].split(/\s+/).map(Number);
    const sc = (/scale\s*=\s*"([^"]*)"/.exec(body) || [, ''])[1].split(/\s+/).map(Number);
    /* Границы куска: от начала строки узла до конца тега, плюс пустая строка
       после него — так вырезание не оставляет двойных переносов. */
    let end = gt + 1;
    const after = text.slice(end, end + 2 * eol.length);
    if (after.startsWith(eol + eol)) end += eol.length;
    items.push({
      name: (/name\s*=\s*"([^"]*)"/.exec(body) || [, ''])[1],
      id: nameM ? +nameM[1] : 0,
      model: nat.model, group: nat.group, kind: nat.kind,
      x: org[0], y: org[1], z: org[2],
      rot: rot.length === 4 ? rot : [0, 0, 0, 1],
      scale: sc.length === 3 && isFinite(sc[0]) ? sc[0] : 1,
      src: [start, end], gone: false,
    });
  }
  return { text, items, lastId, maxName, eol, selfClosing };
}

const n3 = v => (Math.round(v * 1000) / 1000).toFixed(3);
const n4 = v => (Math.round(v * 10000) / 10000).toFixed(4);

/** Текст одного узла — ровно в том же виде, в каком его пишет редактор. */
function worldItemBlock(it, eol) {
  const t = eol || '\n';
  return '\t<Node' + t +
    '\t\tname="' + it.name + '"' + t +
    '\t\tclass="SgAnimatedModelNode"' + t +
    '\t\torg="' + n3(it.x) + ' ' + n3(it.y) + ' ' + n3(it.z) + '"' + t +
    '\t\torgRel="1"' + t +
    '\t\trot="' + it.rot.map(n4).join(' ') + '"' + t +
    '\t\tscale="' + n3(it.scale) + ' ' + n3(it.scale) + ' ' + n3(it.scale) + '"' + t +
    '\t\tid="' + it.model + '"' + t +
    '\t\tndmAction="0" />';
}

/* Сборка нового world.xml.

   Как и в dynamicscene.xml: вырезаем исходные куски удалённых объектов,
   дописываем новые перед </World>, всё остальное не трогаем. У пустой карты
   <World .../> самозакрыт — тогда раскрываем его в пару тегов. */
function buildWorld(world, items) {
  const eol = world.eol;
  const kill = [];
  let maxId = Math.max(world.lastId, world.maxName || 0);
  const add = [];
  for (const it of items) {
    if (it.gone) { if (it.src) kill.push(it.src); continue; }
    if (!it.src) { add.push(it); if (it.id > maxId) maxId = it.id; }
  }

  let text = world.text;
  kill.sort((a, b) => b[0] - a[0]);
  for (const [a, b] of kill) text = text.slice(0, a) + text.slice(b);

  /* Ничего не добавили — уходим, не тронув ни LastId, ни форму <World>.
     Файл без правок обязан перезаписаться символ в символ: у половины карт
     LastId меньше самого большого имени, и «поправить» его значило бы
     переписать чужой файл без всякой на то причины. */
  if (!add.length) return text;

  let close = text.lastIndexOf('</World>');
  if (close < 0) {
    // <World ... /> — раскрываем в открывающий и закрывающий тег
    const head = WORLD_HEAD.exec(text);
    if (!head) throw new Error('в файле нет <World>');
    const open = head[0].replace(/\s*\/>$/, '>');
    text = text.slice(0, head.index) + open + eol + '</World>' + eol +
           text.slice(head.index + head[0].length).replace(/^\s*/, '');
    close = text.lastIndexOf('</World>');
  }

  if (add.length) {
    let head = text.slice(0, close).replace(/[\r\n\s]*$/, '');
    for (const it of add) head += eol + eol + worldItemBlock(it, eol);
    text = head + eol + text.slice(close);
  }

  // LastId держим не меньше самого большого выданного номера
  const h = WORLD_HEAD.exec(text);
  const attrs = h[1];
  if (/LastId\s*=\s*"\d+"/.test(attrs)) {
    text = text.slice(0, h.index) +
      h[0].replace(/LastId\s*=\s*"\d+"/, 'LastId="' + maxId + '"') +
      text.slice(h.index + h[0].length);
  } else {
    const ins = h[0].replace(/(\s*\/?>)$/, eol + '\tLastId="' + maxId + '"$1');
    text = text.slice(0, h.index) + ins + text.slice(h.index + h[0].length);
  }
  return text;
}

/* Новый объект: имя, координаты, случайный поворот и масштаб.

   counter — номер из LastId, он же ложится в name. Масштаб приходит готовым:
   вилка зависит от того, камень это или растение. */
function makeNature(group, index, counter, x, z, yaw, scale) {
  const model = group.items[index % group.items.length];
  return {
    name: 'Object' + counter, id: counter,
    model, group: group.id, kind: group.kind,
    x, y: 0, z,
    rot: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)],
    scale,
    src: null, gone: false,
  };
}

/* Расстановка природы в круге кисти.

   Чистая функция, как и посадка деревьев: всё о мире приходит в opts, поэтому
   правила проверяются в node.

     x, z, radius   центр и радиус мазка, мировые юниты
     count          сколько объектов поставить за мазок
     group          группа из NATURE_GROUPS
     nextId         номер, с которого выдавать имена
     world          сторона карты в юнитах
     heightAt(x,z)  высота рельефа (нужна только проверке воды)
     underWater(x,z,y)
     roadNear(x,z)
     crowded(x,z,r) правда, если ближе r уже что-то стоит
     rnd()          источник случайности
     placed(item)   callback на каждый поставленный

   count === 1 ставит объект ровно в точку клика: так удобно поставить один
   камень туда, куда целишься, а не рядом. */
function plantNature(opts) {
  const rnd = opts.rnd || Math.random;
  const group = opts.group;
  if (!group) return 0;
  // у группы может быть своя замеренная вилка — у кустов она шире общей
  const band = group.scale || NATURE_SCALE[group.kind] || NATURE_SCALE.stone;
  const count = Math.max(1, opts.count | 0);
  const R = opts.radius;
  const step = opts.step === undefined ? NATURE_STEP : opts.step;
  let id = opts.nextId, made = 0;

  const tries = count === 1 ? 1 : count * 12;
  const mine = [];
  for (let t = 0; t < tries && made < count; t++) {
    let px, pz;
    if (count === 1) {
      px = opts.x; pz = opts.z;
    } else {
      const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * R;
      px = opts.x + Math.cos(a) * r;
      pz = opts.z + Math.sin(a) * r;
    }
    if (px < 0 || pz < 0 || px > opts.world || pz > opts.world) continue;
    let tooClose = false;
    for (const p of mine) {
      if ((p[0] - px) * (p[0] - px) + (p[1] - pz) * (p[1] - pz) < step * step) {
        tooClose = true; break;
      }
    }
    if (tooClose) continue;
    if (opts.crowded && opts.crowded(px, pz, step)) continue;
    if (opts.roadNear && opts.roadNear(px, pz)) continue;
    const y = opts.heightAt ? opts.heightAt(px, pz) : 0;
    if (opts.underWater && opts.underWater(px, pz, y)) continue;

    const scale = band[0] + rnd() * (band[1] - band[0]);
    const it = makeNature(group, (rnd() * group.items.length) | 0, id++,
      px, pz, rnd() * Math.PI * 2, scale);
    mine.push([px, pz]);
    made++;
    if (opts.placed) opts.placed(it);
  }
  return made;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    NATURE_GROUPS, NATURE_MODELS, NATURE_SCALE,
    NATURE_ROAD_CLEAR, NATURE_STEP,
    natureGroupsFor, natureGroupById,
    parseWorld, buildWorld, worldItemBlock, makeNature, plantNature,
  };
}
