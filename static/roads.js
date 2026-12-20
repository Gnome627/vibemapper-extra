'use strict';
/* Дороги: каталог наборов и сеть узлов.

   Два разных файла, которые легко перепутать.

   data/maps/<карта>/roads.xml       ПАЛИТРА: какие наборы доступны карте.
                                     Набор — это имя, масштаб, текстура следа
                                     от колёс и 4-6 моделей: прямая, T- и
                                     X-перекрёсток, конец.

   data/maps/<карта>/levelroads.xml  САМИ ДОРОГИ: узлы с координатами,
                                     связанные в цепочки через FwdZLink и
                                     BackZLink, каждый ссылается на набор по
                                     имени в roads.xml.

   Замер по всем картам установки (tools/build_roads.py, check_roads.js):

     * разных наборов всего 41, из них реально уложены на картах 28;
     * палитра у каждой карты своя и часто урезанная — 3 набора в r4m2,
       4 в r3m1, но 41 в r1m2, r1m3, r2m1 и r2m2. То есть объединение по
       всем картам совпало с тем, что уже лежит в больших картах, содержимое
       байт в байт. Урезаны только малые;
     * одноимённые наборы совпадают везде с точностью до WheelTrace, который
       на старых служебных картах просто не проставлен. Значит объединение
       безопасно затирает любой существующий roads.xml;
     * y в org равен нулю у 97.8% узлов — движок сажает дорогу на рельеф
       сам. Ненулевые попадаются штучно и, судя по местам, это мосты.

   Длина сегмента зависит от набора и делится на два семейства: у старых
   наборов (road_country, r_road, road_gravel, road_*_highway) медиана
   10-18 юнитов, у региональных и тестовых — 33-40. Это длина модели, и при
   расстановке узлов её придётся соблюдать. */

/** Порядок и заголовки групп в интерфейсе. */
const ROAD_GROUPS = ['base', 'r2', 'r3', 'r4', 'test', 'cliff'];
const ROAD_GROUP_TITLES = {
  base: 'Основные', r2: 'Редколесье', r3: 'Тропики', r4: 'Пустыня',
  test: 'тестовые', cliff: 'обрывы',
};

function roadSetGroup(name) {
  const n = name.toLowerCase();
  if (n.indexOf('cliff') >= 0) return 'cliff';
  if (n.indexOf('test_') === 0) return 'test';
  if (n.indexOf('r2_') === 0) return 'r2';
  if (n.indexOf('r3_') === 0) return 'r3';
  if (n.indexOf('r4_') === 0) return 'r4';
  return 'base';
}

/* Цвет линии на холсте. Не по группе, а по типу покрытия: на карте важнее
   отличить шоссе от грунтовки, чем регион 2 от региона 3. */
const ROAD_COLORS = [
  [/cliff/, [196, 108, 92]],
  [/dark_/, [92, 96, 108]],
  [/highway|hightway/, [226, 226, 232]],
  [/gravel/, [206, 186, 132]],
  [/country|cross/, [186, 148, 104]],
];
const ROAD_COLOR_OTHER = [150, 170, 200];

function roadSetColor(name) {
  const n = name.toLowerCase();
  for (const [re, col] of ROAD_COLORS) if (re.test(n)) return col;
  return ROAD_COLOR_OTHER;
}

const roadCss = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

/** 41 набор, 2 набора, 5 наборов. */
function roadPlural(n, one, few, many) {
  if (Math.floor(n % 100 / 10) === 1) return many;
  const last = n % 10;
  return last === 1 ? one : last >= 2 && last <= 4 ? few : many;
}

/* Шаг между узлами — это длина модели набора.

   Замер медианы по всем картам установки (tools/check_roads.js). Наборы,
   которые не уложены нигде, получают медиану своей группы — других данных
   про них нет, и это честнее, чем придумывать число. Шаг в интерфейсе всё
   равно вынесен в ползунок: если модель окажется другой длины, видно сразу.

   Разброс внутри набора большой (у road_country от 7 до 73 юнитов), то есть
   движок тянет модель между узлами и точность здесь не критична. */
const ROAD_STEP = {
  road_country: 16, road_gravel: 11, road_small_highway: 17, road_highway: 18,
  road_dark_small_highway: 16, road_dark_highway: 17, road_old_highway: 18,
  r_road: 16, cross_road_small: 17, cross_road_big: 17,
  r2_cross: 33, r2_country_dry: 38, r2_gravel: 38, r2_narrow_highway: 42,
  r2_highway: 37, r2_dark_highway: 36, r2_old_highway: 33,
  r3_cross: 40, r3_country_dry: 38, r3_gravel: 40, r3_narrow_highway: 39,
  r3_highway: 40, r3_dark_highway: 43, r3_old_highway: 40,
  r4_cross: 36, r4_country_dry: 36, r4_gravel: 36, r4_narrow_highway: 37,
  r4_highway: 35, r4_dark_highway: 36, r4_old_highway: 36,
  test_country_cross: 39, test_gravel_cross: 36, test_hightway_small: 36,
  test_hightway: 34, test_other_hightway: 36, test_old_hightway: 36,
  test_dark_hightway: 36,
  rock_cliff: 63, r2_cliff: 33, sand_cliff: 48,
};

function roadStep(name) {
  if (ROAD_STEP[name]) return ROAD_STEP[name];
  const g = roadSetGroup(name);
  return g === 'base' ? 17 : g === 'cliff' ? 48 : 37;
}

/* Какой тайл покрытия класть под дорогу.

   Замер: под узлами дорог камня почти не бывает (доля относительно фона той
   же карты 0.0-0.2), а вот техноген под шоссе встречается в разы чаще фона —
   у road_dark_small_highway в 60 раз, у r2_old_highway в 44, у r2_highway в
   35. Под грунтовками и просёлками преобладает земля.

   Отсюда правило: шоссе и r_road — техноген, прочие дороги — земля, обрывы
   не трогаем вовсе. В интерфейсе его можно переопределить руками. */
function roadTileGroup(name) {
  const n = name.toLowerCase();
  if (n.indexOf('cliff') >= 0) return null;
  if (n.indexOf('highway') >= 0 || n.indexOf('hightway') >= 0 || n === 'r_road') {
    return 'tech';
  }
  return 'ground';
}

/** Обрыв, а не дорога: у обрывов нет текстуры следа от колёс. */
function roadIsCliff(set) {
  return set ? !set.trace : false;
}

/* Каталог наборов из roads.xml.

   Регулярками, а не DOMParser: тот же код должен работать в node, где
   DOMParser нет, и в браузере, где текст уже раскодирован из cp1251. */
function parseRoadSets(text) {
  const out = [];
  const re = /<Set\b([\s\S]*?)<\/Set>/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const body = m[1];
    const head = body.slice(0, body.indexOf('>'));
    const name = (/name="([^"]+)"/.exec(head) || [])[1];
    if (!name) continue;
    const scale = (/scale="([^"]+)"/.exec(head) || [])[1] || '1.000 1.000 1.000';
    const trace = (/WheelTrace="([^"]+)"/.exec(head) || [])[1] || null;
    const items = [];
    const ire = /<Item\s+model="([^"]+)"(?:[^>]*?type="(\d)")?/g;
    let im;
    while ((im = ire.exec(body)) !== null) {
      items.push({ model: im[1], type: im[2] ? +im[2] : 0 });
    }
    out.push({ name, scale, trace, items, group: roadSetGroup(name) });
  }
  return out;
}

/* Сеть дорог из levelroads.xml.

   Возвращаем узлы и отрезки, а не цепочки: на перекрёстках в один узел
   входит несколько связей, и попытка разложить это на непрерывные линии
   даёт больше хлопот, чем пользы, — рисовать всё равно по отрезкам. */
function parseRoadNet(text) {
  const nodes = [];
  const byName = new Map();
  const re = /<RoadNode\b([\s\S]*?)\/>/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const a = m[1];
    const g = k => {
      const r = new RegExp(k + '="([^"]*)"').exec(a);
      return r ? r[1] : null;
    };
    const org = (g('org') || '').split(' ');
    if (org.length < 3) continue;
    const node = {
      name: g('name'),
      set: g('roadset') || '',
      x: +org[0], y: +org[1], z: +org[2],
      skin: +(g('skinNumber') || 0),
      modelNum: +(g('ModelNum') || 0),
      fwd: g('FwdZLink'),
      back: g('BackZLink'),
      /* Поперечные связи — это перекрёстки: узел со степенью 3 движок
         рисует T-моделью набора, со степенью 4 — X-моделью. Во всей
         установке таких узлов 134, расставлены руками. Сами не создаём,
         но при перезаписи обязаны сохранить. */
      fwdX: g('FwdXLink'),
      backX: g('BackXLink'),
      /* AsCliff="1" стоит ровно на всех 588 узлах обрывов и больше нигде.
         Без него обрыв будет вести себя как дорога. */
      cliff: g('AsCliff') === '1',
    };
    byName.set(node.name, nodes.length);
    nodes.push(node);
  }

  /* Перевод строки у карт разный: r1m3 написана CRLF, остальные двадцать —
     LF. Движок ест и то, и другое, но при перезаписи сохраняем как было,
     чтобы правка одного узла не переписывала весь файл. */
  const eol = text.indexOf('\r\n') >= 0 ? '\r\n' : '\n';
  return roadIndex(nodes, eol);
}

/* Производные от списка узлов: отрезки, счётчик по наборам, висячие ссылки.

   Вынесено отдельно, потому что после правки узлов индекс надо пересобрать,
   а разбирать текст заново незачем. */
function roadIndex(nodes, eol) {
  const byName = new Map(nodes.map((n, i) => [n.name, i]));
  const links = [];
  for (let i = 0; i < nodes.length; i++) {
    const f = nodes[i].fwd;
    if (!f || !byName.has(f)) continue;
    links.push([i, byName.get(f)]);
  }
  const bySet = new Map();
  for (const n of nodes) bySet.set(n.set, (bySet.get(n.set) || 0) + 1);
  let broken = 0;
  for (const n of nodes) {
    if (n.fwd && !byName.has(n.fwd)) broken++;
    if (n.back && !byName.has(n.back)) broken++;
  }
  return { nodes, links, bySet, broken, eol: eol || '\n' };
}

/** Длины отрезков по наборам — для проверки, что шаг похож на оригинал. */
function roadSegments(net) {
  const out = new Map();
  for (const [i, j] of net.links) {
    const a = net.nodes[i], b = net.nodes[j];
    const d = Math.hypot(a.x - b.x, a.z - b.z);
    if (!out.has(a.set)) out.set(a.set, []);
    out.get(a.set).push(d);
  }
  return out;
}

/* Раскладка ломаной на узлы.

   Точки приходят в мировых координатах, шаг — длина модели набора. Прямо
   делить на шаг нельзя: в конце останется огрызок, который движок растянет
   в целую модель и на конце дороги получится клякса. Поэтому считаем полную
   длину и делим её на ближайшее целое число отрезков — шаг слегка уезжает
   от номинального, зато все отрезки одинаковые и хвоста нет.

   На изломе хорда между узлами короче шага: узлы стоят через шаг ВДОЛЬ
   ломаной, а модель ложится по прямой. В оригинале ровно то же самое — у
   road_country при медиане 16 юнитов встречаются отрезки по 7. */
function roadResample(points, step) {
  if (!points || points.length < 2 || !(step > 0)) return [];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
  }
  if (total < 1e-6) return [];
  const parts = Math.max(1, Math.round(total / step));
  const real = total / parts;

  const out = [{ x: points[0].x, z: points[0].z }];
  let carry = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const dx = b.x - a.x, dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    if (len < 1e-9) continue;
    let t = real - carry;
    while (t <= len + 1e-9 && out.length <= parts) {
      out.push({ x: a.x + dx * (t / len), z: a.z + dz * (t / len) });
      t += real;
    }
    carry = len - (t - real);
  }
  // последний узел ставим точно в конец: накопленная ошибка тут не нужна
  const last = points[points.length - 1];
  if (out.length < parts + 1) out.push({ x: last.x, z: last.z });
  else { out[out.length - 1].x = last.x; out[out.length - 1].z = last.z; }
  return out;
}

/* Сглаживание кликнутой трассы.

   Пользователь ставит десяток точек, а узлов в дороге будут сотни: у
   road_country шаг 16 юнитов, то есть на километр приходится больше шестидесяти
   узлов. Ломаная из кликов даёт на каждом повороте излом, который в игре
   виден как стык моделей под углом.

   Центростремительный Катмулл-Ром (alpha = 0.5) проходит ЧЕРЕЗ поставленные
   точки — это важно, иначе трасса уедет от того, куда человек кликал, — и не
   даёт петель на резких поворотах, чем страдает равномерная параметризация.

   Точки в координатах ячеек рельефа {r, c}: в них работает и врезка террасы,
   и укладка узлов, так что сглаживаем один раз на обоих. */
function roadSmooth(points, perSeg) {
  if (!points || points.length < 3) return points ? points.slice() : [];
  const n = points.length;
  const at = i => points[i < 0 ? 0 : i > n - 1 ? n - 1 : i];
  const out = [{ r: points[0].r, c: points[0].c }];
  for (let i = 0; i < n - 1; i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
    const d = Math.hypot(p2.c - p1.c, p2.r - p1.r);
    const k = Math.max(2, Math.min(64, Math.round(perSeg ? d / perSeg : d / 2)));
    // центростремительная параметризация: узлы по корню из расстояния
    const t = [0, 0, 0, 0];
    for (let j = 1; j < 4; j++) {
      const a = [p0, p1, p2, p3][j - 1], b = [p0, p1, p2, p3][j];
      t[j] = t[j - 1] + Math.sqrt(Math.hypot(b.c - a.c, b.r - a.r)) || 1e-4;
    }
    for (let j = 1; j <= k; j++) {
      const tt = t[1] + (t[2] - t[1]) * (j / k);
      const lerp = (a, b, ta, tb) => {
        const w = (tb - ta) ? (tt - ta) / (tb - ta) : 0;
        return { r: a.r + (b.r - a.r) * w, c: a.c + (b.c - a.c) * w };
      };
      const a1 = lerp(p0, p1, t[0], t[1]);
      const a2 = lerp(p1, p2, t[1], t[2]);
      const a3 = lerp(p2, p3, t[2], t[3]);
      const b1 = lerp(a1, a2, t[0], t[2]);
      const b2 = lerp(a2, a3, t[1], t[3]);
      out.push(lerp(b1, b2, t[1], t[2]));
    }
  }
  return out;
}

/* Семейство набора для покраски: асфальт, грунтовка или обрыв.

   Не то же самое, что группа в каталоге: для цвета важно покрытие, а не
   регион. Замер дневного лайтмапа под узлами (яркость относительно средней
   по карте): под просёлком 1.48, под шоссе 1.28, под обрывом 0.76. */
function roadFamily(name) {
  const n = String(name).toLowerCase();
  if (n.indexOf('cliff') >= 0) return 'cliff';
  if (n.indexOf('highway') >= 0 || n.indexOf('hightway') >= 0 || n === 'r_road') {
    return 'highway';
  }
  return 'dirt';
}

/* Имена узлов.

   В оригинале это RoadNode + 9-10 цифр, и числа выдают себя происхождением:
   соседние отличаются на 272, 528, 1056 — это адреса объектов в памяти
   родного редактора. Никакого смысла в них нет, важна только уникальность
   внутри файла. Держим ту же форму, чтобы файл не выглядел чужеродным. */
function roadNameGen(existing) {
  const used = new Set(existing || []);
  let n = 100000000 + Math.floor(Math.random() * 800000000);
  return () => {
    let name;
    do { n += 4 + Math.floor(Math.random() * 1020) * 4; name = 'RoadNode' + n; }
    while (used.has(name));
    used.add(name);
    return name;
  };
}

/* Новая цепочка узлов для одного набора.

   Связи только по Z и симметричные: у 99.5% узлов оригинала именно так.
   Перекрёстки делаются поперечными связями FwdXLink/BackXLink, но во всей
   установке таких узлов 134 штуки, они расставлены руками, и мы их не
   генерируем — только сохраняем при перезаписи.

   y всегда ноль: замер по 25 352 узлам даёт ноль у 97.8%, движок сажает
   дорогу на рельеф сам. */
function roadMakeChain(points, opts) {
  const nodes = [];
  const gen = roadNameGen(opts.existing);
  const names = points.map(() => gen());
  for (let i = 0; i < points.length; i++) {
    nodes.push({
      name: names[i],
      set: opts.set,
      x: points[i].x, y: 0, z: points[i].z,
      skin: opts.skin || 0,
      modelNum: 0,
      fwd: i + 1 < points.length ? names[i + 1] : null,
      back: i > 0 ? names[i - 1] : null,
      fwdX: null, backX: null,
      cliff: !!opts.cliff,
    });
  }
  return nodes;
}

/* Цепочки: связные куски по Z-связям.

   Нужны, чтобы клик по дороге выделял её целиком, а не один узел.

   Соседей собираем в обе стороны заранее, одним проходом. Наивный вариант —
   на каждом узле искать, кто на него ссылается, — давал бы квадрат, а в
   r1m2 узлов почти четыре тысячи, и выделение по клику заметно тормозило бы.
   Обе связи учитываем потому, что в оригинале 0.5% пар несимметричны. */
function roadChains(net) {
  const byName = new Map(net.nodes.map((n, i) => [n.name, i]));
  const nb = net.nodes.map(() => []);
  for (let i = 0; i < net.nodes.length; i++) {
    for (const link of [net.nodes[i].fwd, net.nodes[i].back]) {
      if (!link) continue;
      const j = byName.get(link);
      if (j === undefined) continue;
      nb[i].push(j);
      nb[j].push(i);
    }
  }
  const seen = new Int8Array(net.nodes.length);
  const out = [];
  for (let i = 0; i < net.nodes.length; i++) {
    if (seen[i]) continue;
    const chain = [];
    const stack = [i];
    seen[i] = 1;
    while (stack.length) {
      const k = stack.pop();
      chain.push(k);
      for (const j of nb[k]) if (!seen[j]) { seen[j] = 1; stack.push(j); }
    }
    out.push(chain);
  }
  return out;
}

/* Сборка levelroads.xml.

   Формат оригинала воспроизводится точно: перевод строки LF, отступы
   табуляцией, по атрибуту на строку, пустая строка между узлами, порядок
   атрибутов class, name, roadset, skinNumber, FwdZLink, BackZLink,
   FwdXLink, BackXLink, org, ModelNum, AsCliff. Проверяется побайтовым
   round-trip всех карт в tools/check_roads.js.

   Весь текст — ASCII, поэтому перекодировка в cp1251 не нужна: байты те же. */
function buildLevelRoads(nodes, eol) {
  /* Собираем всегда с LF, а в конце при надобности переводим целиком:
     так тело функции читается, а не тонет в конкатенации переводов строк. */
  const nl = eol || '\n';
  const conv = t => (nl === '\n' ? t : t.split('\n').join(nl));
  const head = '<?xml version="1.0" encoding="windows-1251" standalone="yes" ?>\n';
  if (!nodes || !nodes.length) return conv(head + '<Roads />\n');
  const f = v => v.toFixed(3);
  const parts = [head, '<Roads>\n'];
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    let s = '\t<RoadNode\n\t\tclass="RoadNode"\n';
    s += '\t\tname="' + n.name + '"\n';
    s += '\t\troadset="' + n.set + '"\n';
    s += '\t\tskinNumber="' + (n.skin | 0) + '"\n';
    if (n.fwd) s += '\t\tFwdZLink="' + n.fwd + '"\n';
    if (n.back) s += '\t\tBackZLink="' + n.back + '"\n';
    if (n.fwdX) s += '\t\tFwdXLink="' + n.fwdX + '"\n';
    if (n.backX) s += '\t\tBackXLink="' + n.backX + '"\n';
    s += '\t\torg="' + f(n.x) + ' ' + f(n.y || 0) + ' ' + f(n.z) + '"\n';
    s += '\t\tModelNum="' + (n.modelNum | 0) + '"';
    if (n.cliff) s += '\n\t\tAsCliff="1"';
    s += ' />\n';
    parts.push(s);
    if (i + 1 < nodes.length) parts.push('\n');
  }
  parts.push('</Roads>\n');
  return conv(parts.join(''));
}

/** Текст в байты. Всё ASCII, так что cp1251 и utf-8 здесь совпадают. */
function roadBytes(text) {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c > 127) throw new Error('в levelroads.xml попал не-ASCII символ: ' + text[i]);
    out[i] = c;
  }
  return out;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    ROAD_GROUPS, ROAD_GROUP_TITLES, roadSetGroup, roadSetColor,
    parseRoadSets, parseRoadNet, roadSegments, roadPlural,
    ROAD_STEP, roadStep, roadTileGroup, roadIsCliff,
    roadResample, roadNameGen, roadMakeChain, roadChains,
    roadSmooth, roadFamily,
    buildLevelRoads, roadBytes, roadIndex,
  };
}
