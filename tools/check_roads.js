'use strict';
/* Проверка дорог: каталог наборов и уложенная сеть.

   Запуск из корня установки игры:
       node vibemapper/tools/check_roads.js

   Проверяет пять вещей.

     1. Полный каталог roads_full.xml — строгое надмножество палитры каждой
        карты: то же имя, те же модели в том же порядке. Без этого запись
        каталога в карту сломала бы уже уложенные дороги.
     2. Каждая модель и каждая текстура следа от колёс есть на диске.
     3. Каждый roadset, на который ссылаются узлы в levelroads.xml, объявлен
        в палитре этой карты — иначе дорога не отрисуется.
     4. Разбор сети сходится: висячих ссылок между узлами нет.
     5. y в узлах равен нулю почти везде — движок сажает дорогу на рельеф
        сам, и генератору не придётся считать высоту. */

const fs = require('fs');
const path = require('path');

const root = process.cwd();
const V = f => require(path.join(root, 'vibemapper', 'static', f));
const { buildRoadTint, ROAD_STRIP, roadStripColor, tileGroupColor, biomePalette,
        buildAlbedo } = V('texgen.js');
const { parseRoadSets, parseRoadNet, roadSegments, roadSetGroup,
        buildLevelRoads, roadResample, roadMakeChain, roadChains,
        roadIndex, roadStep, roadTileGroup, roadBytes,
        roadSmooth, roadFamily } = V('roads.js');

let bad = 0;
const check = (ok, what) => {
  console.log(`${ok ? 'OK  ' : 'СБОЙ'}  ${what}`);
  if (!ok) bad++;
};

const cp1251 = p => {
  const raw = fs.readFileSync(p);
  return new TextDecoder('windows-1251').decode(raw);
};

// ------------------------------------------------------------- каталог

const catPath = path.join(root, 'vibemapper', 'static', 'roads_full.xml');
const cat = parseRoadSets(cp1251(catPath));
const catBy = new Map(cat.map(s => [s.name, s]));
check(cat.length > 30, `в полном каталоге наборов: ${cat.length}`);

const groups = {};
for (const s of cat) groups[s.group] = (groups[s.group] || 0) + 1;
console.log('      по группам: ' + Object.entries(groups)
  .map(([g, n]) => `${g} ${n}`).join(', '));

// все модели и текстуры на месте
const files = new Set();
for (const s of cat) {
  for (const i of s.items) files.add(i.model);
  if (s.trace) files.add(s.trace);
}
const missing = [...files].filter(f => !fs.existsSync(path.join(root, f.replace(/\\/g, path.sep))));
check(missing.length === 0,
  missing.length ? `нет на диске: ${missing.slice(0, 5).join(', ')}`
                 : `все ${files.size} моделей и текстур каталога есть на диске`);

// ------------------------------------------------------------- по картам

const mapsDir = path.join(root, 'data', 'maps');
const rows = [];
let superset = true, refsOk = true, brokenTotal = 0, yBad = 0, yAll = 0;
const segAll = new Map();

for (const name of fs.readdirSync(mapsDir).sort()) {
  const rp = path.join(mapsDir, name, 'roads.xml');
  const lp = path.join(mapsDir, name, 'levelroads.xml');
  if (!fs.existsSync(rp)) continue;
  const sets = parseRoadSets(cp1251(rp));
  const net = fs.existsSync(lp) ? parseRoadNet(cp1251(lp))
                                : { nodes: [], links: [], bySet: new Map(), broken: 0 };

  for (const s of sets) {
    const full = catBy.get(s.name);
    if (!full) { superset = false; console.log(`      ${name}: набора ${s.name} нет в каталоге`); continue; }
    const a = s.items.map(i => i.model + '#' + i.type).join('|');
    const b = full.items.map(i => i.model + '#' + i.type).join('|');
    if (a !== b) { superset = false; console.log(`      ${name}: ${s.name} — модели расходятся с каталогом`); }
  }

  const have = new Set(sets.map(s => s.name));
  for (const [rs, n] of net.bySet) {
    if (!have.has(rs)) { refsOk = false; console.log(`      ${name}: узлы ссылаются на ${rs} (${n}), а его нет в палитре`); }
  }
  brokenTotal += net.broken;
  for (const nd of net.nodes) { yAll++; if (Math.abs(nd.y) > 0.001) yBad++; }
  for (const [rs, list] of roadSegments(net)) {
    if (!segAll.has(rs)) segAll.set(rs, []);
    for (const d of list) segAll.get(rs).push(d);
  }
  rows.push([name, sets.length, net.nodes.length, net.bySet.size]);
}

console.log('\nпалитра и сеть по картам:');
console.log(`      ${'карта'.padEnd(14)}${'наборов'.padStart(8)}${'узлов'.padStart(7)}${'уложено наборов'.padStart(17)}`);
for (const [name, ns, nodes, used] of rows) {
  console.log(`      ${name.padEnd(14)}${String(ns).padStart(8)}${String(nodes).padStart(7)}${String(used).padStart(17)}`);
}

check(superset, 'полный каталог — надмножество палитры каждой карты');
check(refsOk, 'каждый roadset из levelroads.xml объявлен в палитре своей карты');
check(brokenTotal === 0, `висячих ссылок между узлами: ${brokenTotal}`);
check(yAll > 0 && yBad / yAll < 0.05,
  `y в узлах нулевой у ${(100 * (1 - yBad / yAll)).toFixed(1)}% из ${yAll} — ` +
  'дорога садится на рельеф сама');

// ------------------------------------------------------- шаг между узлами

console.log('\nдлина отрезка по наборам (юниты) — это длина модели, её надо');
console.log('будет соблюдать при расстановке узлов:');
console.log(`      ${'набор'.padEnd(24)}${'отрезков'.padStart(9)}${'медиана'.padStart(9)}${'разброс'.padStart(16)}`);
const fam = { short: 0, long: 0 };
for (const [rs, list] of [...segAll.entries()].sort((a, b) => b[1].length - a[1].length)) {
  list.sort((a, b) => a - b);
  const med = list[list.length >> 1];
  if (med < 25) fam.short++; else fam.long++;
  console.log(`      ${rs.padEnd(24)}${String(list.length).padStart(9)}${med.toFixed(1).padStart(9)}` +
    `${(list[0].toFixed(0) + '…' + list[list.length - 1].toFixed(0)).padStart(16)}`);
}
console.log(`\n      два семейства: короткий шаг у ${fam.short} наборов, длинный у ${fam.long}`);


// ------------------------------------------------- сборка levelroads.xml

/* Побайтовый round-trip: разобрали файл карты, собрали обратно, сверили.

   Это главная проверка писателя. Она ловит и порядок атрибутов, и отступы
   табуляцией, и пустую строку между узлами, и AsCliff на обрывах, и
   поперечные связи перекрёстков, и перевод строки (r1m3 написана CRLF,
   остальные двадцать — LF). */
let rtOk = 0, rtBad = [];
for (const name of fs.readdirSync(mapsDir).sort()) {
  const lp = path.join(mapsDir, name, 'levelroads.xml');
  if (!fs.existsSync(lp) || !fs.statSync(lp).size) continue;
  const txt = cp1251(lp);
  const net = parseRoadNet(txt);
  if (buildLevelRoads(net.nodes, net.eol) === txt) rtOk++;
  else rtBad.push(name);
}
check(rtBad.length === 0,
  rtBad.length ? `round-trip разошёлся: ${rtBad.join(', ')}`
               : `levelroads.xml собирается байт в байт на всех ${rtOk} картах`);

// весь вывод обязан быть ASCII, иначе cp1251 и utf-8 разъедутся
try {
  const probe = buildLevelRoads(roadMakeChain(
    [{ x: 10, z: 20 }, { x: 30, z: 40 }], { set: 'road_country', skin: 1 }));
  roadBytes(probe);
  check(true, 'сгенерированный файл целиком ASCII — перекодировка не нужна');
} catch (e) {
  check(false, 'в сгенерированном файле не-ASCII: ' + e.message);
}

// --------------------------------------------------- раскладка ломаной

/* Как ложатся узлы.

   Контракт такой: ломаная делится на РАВНЫЕ отрезки, длина которых близка к
   заказанному шагу. Ровно шаг взять нельзя — в конце остался бы огрызок,
   который движок растянул бы в целую модель. Поэтому берём ближайшее целое
   число отрезков и делим длину на него.

   На изломе хорда между узлами короче: узлы стоят через шаг ВДОЛЬ ломаной,
   а модель ложится по прямой. В оригинале ровно то же самое — у road_country
   при медиане 16 юнитов встречаются отрезки по 7. */
const segLens = pts => {
  const out = [];
  for (let i = 1; i < pts.length; i++) {
    out.push(Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
  }
  return out;
};

let evenOk = true, nearOk = true, cornerOk = true;
console.log('      прямая длиной 700:');
for (const step of [8, 16, 37, 63]) {
  const d = segLens(roadResample([{ x: 0, z: 0 }, { x: 700, z: 0 }], step));
  const mn = Math.min(...d), mx = Math.max(...d);
  if (mx - mn > 0.01) evenOk = false;
  if (Math.abs(mx - step) > step * 0.25) nearOk = false;
  console.log(`        шаг ${String(step).padStart(2)} → отрезков ${String(d.length).padStart(3)}` +
    ` по ${mx.toFixed(2)}, разброс ${(mx - mn).toFixed(4)}`);
}
check(evenOk, 'на прямой все отрезки одинаковые — огрызка в конце не остаётся');
check(nearOk, 'фактический шаг отходит от заказанного не больше чем на четверть');

console.log('      с изломом (400,0)-(400,300):');
for (const step of [8, 16, 37, 63]) {
  const pts = roadResample([{ x: 0, z: 0 }, { x: 400, z: 0 }, { x: 400, z: 300 }], step);
  const d = segLens(pts);
  const real = 700 / (pts.length - 1);
  if (Math.max(...d) > real + 0.01) cornerOk = false;
  console.log(`        шаг ${String(step).padStart(2)} → узлов ${String(pts.length).padStart(3)}` +
    `, хорды ${Math.min(...d).toFixed(1)}…${Math.max(...d).toFixed(1)} при шаге ${real.toFixed(1)}`);
}
check(cornerOk, 'на изломе хорда не длиннее шага вдоль ломаной');

const tail = roadResample([{ x: 0, z: 0 }, { x: 17, z: 0 }], 16);
check(Math.abs(tail[tail.length - 1].x - 17) < 1e-6 && tail.length === 2,
  `огрызок в конце не порождает лишний узел (${tail.length} узла, конец ${tail[1].x})`);

// ------------------------------------------------------------ цепочки

const chain = roadMakeChain(roadResample([{ x: 0, z: 0 }, { x: 400, z: 0 }, { x: 400, z: 300 }], 20),
  { set: 'road_country', skin: 0, existing: [] });
check(new Set(chain.map(n => n.name)).size === chain.length,
  `имена узлов уникальны (${chain.length} штук)`);
check(chain[0].back === null && chain[chain.length - 1].fwd === null,
  'на концах цепочки связи оборваны');
let sym = true;
for (let i = 0; i + 1 < chain.length; i++) {
  if (chain[i].fwd !== chain[i + 1].name || chain[i + 1].back !== chain[i].name) sym = false;
}
check(sym, 'Fwd и Back симметричны — как у 99.5% узлов оригинала');
check(chain.every(n => n.y === 0),
  'y всегда ноль: движок сажает дорогу на рельеф сам');

const built = roadIndex(chain);
check(built.broken === 0 && roadChains(built).length === 1,
  `цепочка собирается как одна связная (${built.links.length} отрезков, висячих ${built.broken})`);

/* Обрывы обязаны получить AsCliff. В оригинале этот атрибут стоит ровно на
   всех 588 узлах обрывов и больше нигде; без него обрыв поедет как дорога. */
const cliffText = buildLevelRoads(roadMakeChain([{ x: 0, z: 0 }, { x: 40, z: 0 }],
  { set: 'r2_cliff', cliff: true }));
check((cliffText.match(/AsCliff="1"/g) || []).length === 2,
  'узлам обрыва проставляется AsCliff');
check(!buildLevelRoads(chain).includes('AsCliff'),
  'обычной дороге AsCliff не ставится');

// ------------------------------------------- удаление ломает ли ссылки

/* Удаляем цепочку из настоящей карты и проверяем, что не осталось ссылок
   в никуда: на перекрёстке в удаляемую цепочку заходят чужие узлы. */
{
  const txt = cp1251(path.join(mapsDir, 'r1m2', 'levelroads.xml'));
  const net = parseRoadNet(txt);
  const chains = roadChains(net);
  chains.sort((a, b) => b.length - a.length);
  const kill = new Set(chains[0].map(i => net.nodes[i].name));
  const left = net.nodes.filter(n => !kill.has(n.name)).map(n => ({ ...n }));
  for (const n of left) {
    for (const k of ['fwd', 'back', 'fwdX', 'backX']) if (n[k] && kill.has(n[k])) n[k] = null;
  }
  const after = roadIndex(left, net.eol);
  check(after.broken === 0,
    `после удаления самой длинной цепочки r1m2 (${kill.size} узлов из ${net.nodes.length}) ` +
    `висячих ссылок ${after.broken}`);
  check(roadChains(net).length > 1,
    `r1m2 разбирается на цепочки: ${chains.length}, самая длинная ${chains[0].length} узлов`);
}

// ------------------------------------ укладка поверх настоящей карты

/* Сквозная проверка всего пути: взяли настоящую сеть, положили на неё новую
   цепочку ровно так, как это делает кисть, собрали файл, разобрали обратно.

   Ловит то, чего не ловит round-trip: столкновение имён с существующими
   узлами, порчу чужих связей и рассыпание сети на лишние куски. */
{
  const txt = cp1251(path.join(mapsDir, 'r1m1', 'levelroads.xml'));
  const net = parseRoadNet(txt);
  const before = net.nodes.length;
  const chainsBefore = roadChains(net).length;
  const line = [{ x: 1000, z: 1000 }, { x: 1400, z: 1000 }, { x: 1400, z: 1300 }];
  const fresh = roadMakeChain(roadResample(line, roadStep('road_country')),
    { set: 'road_country', skin: 1, cliff: false, existing: net.nodes.map(n => n.name) });
  const grown = roadIndex(net.nodes.concat(fresh), net.eol);
  const out = buildLevelRoads(grown.nodes, grown.eol);
  const back = parseRoadNet(out);

  check(back.nodes.length === before + fresh.length,
    `узлы дописались к существующим: было ${before}, положили ${fresh.length}, ` +
    `стало ${back.nodes.length}`);
  check(back.broken === 0, `висячих ссылок после укладки: ${back.broken}`);
  check(roadChains(back).length === chainsBefore + 1,
    `сеть выросла ровно на одну цепочку: было ${chainsBefore}, стало ${roadChains(back).length}`);
  check(buildLevelRoads(back.nodes, back.eol) === out,
    'повторная сборка того же файла даёт тот же байт');
  const mine = back.nodes[before];
  check(mine.set === 'road_country' && mine.skin === 1 && mine.y === 0 && !mine.cliff,
    'у новых узлов набор, скин и нулевой y доехали до файла и обратно');
}

// ----------------------------------------- таблица шага не разъехалась

/* ROAD_STEP — замер по оригиналу, вбитый в код. Если он разойдётся с тем,
   что реально лежит на картах, узлы начнут ложиться не той длины. */
let stepDrift = [];
for (const [rs, list] of segAll) {
  if (list.length < 30) continue;
  const med = list[list.length >> 1];
  const table = roadStep(rs);
  if (Math.abs(table - med) > Math.max(2, med * 0.15)) stepDrift.push(`${rs}: в коде ${table}, замер ${med.toFixed(1)}`);
}
check(stepDrift.length === 0,
  stepDrift.length ? `ROAD_STEP разошёлся с замером:\n      ${stepDrift.join('\n      ')}`
                   : 'таблица шага ROAD_STEP сходится с замером по картам');

// ------------------------------------------------ правило тайла под дорогой

check(roadTileGroup('road_highway') === 'tech' && roadTileGroup('r_road') === 'tech' &&
      roadTileGroup('road_country') === 'ground' && roadTileGroup('r2_cliff') === null,
  'правило тайла под дорогой: шоссе — техноген, просёлок — земля, обрыв — не трогаем');


// ------------------------------------------------ сглаживание трассы

/* Сглаженная кривая обязана проходить ЧЕРЕЗ кликнутые точки: человек ставит
   их там, где хочет видеть дорогу, и уезжать от них нельзя. Заодно смотрим,
   что изломы действительно исчезли. */
{
  const clicks = [{ r: 0, c: 0 }, { r: 0, c: 50 }, { r: 40, c: 80 }, { r: 40, c: 140 }];
  const sm = roadSmooth(clicks);
  let worst = 0;
  for (const p of clicks) {
    let best = Infinity;
    for (const q of sm) best = Math.min(best, Math.hypot(q.r - p.r, q.c - p.c));
    worst = Math.max(worst, best);
  }
  check(worst < 1e-6, `кривая проходит через все клики (отклонение ${worst.toExponential(1)})`);

  const kink = pts => {
    let mx = 0;
    for (let i = 1; i + 1 < pts.length; i++) {
      const a = Math.atan2(pts[i].r - pts[i - 1].r, pts[i].c - pts[i - 1].c);
      const b = Math.atan2(pts[i + 1].r - pts[i].r, pts[i + 1].c - pts[i].c);
      let d = Math.abs(b - a);
      if (d > Math.PI) d = 2 * Math.PI - d;
      mx = Math.max(mx, d);
    }
    return mx * 180 / Math.PI;
  };
  const was = kink(clicks), now = kink(sm);
  check(now < was / 4,
    `изломы срезаны: было ${was.toFixed(0)}°, стало ${now.toFixed(0)}° ` +
    `(${clicks.length} кликов → ${sm.length} точек)`);
  check(roadSmooth([{ r: 0, c: 0 }, { r: 0, c: 10 }]).length === 2,
    'две точки сглаживать нечего — возвращается как есть');
}

// ------------------------------------- полоса под дорогой в текстуре

/* Профиль полосы должен совпадать с замером по оригиналу
   (tools/check_roadtint.py — он же источник чисел в ROAD_SHAPE).

   У ШОССЕ сверяем не расстояние в расстояние, а форму: профиль шоссе намеренно
   сжат по расстоянию вдвое (см. ROAD_SHAPE), потому что замер считает дорогой и
   техногенную застройку вокруг неё. Поэтому модель на d сверяем с замером на 2d:
   так проверяется, что кривая та же самая, только вдвое уже. Сетку для шоссе
   берём вдвое мельче, иначе половинные расстояния не попадают в тексель. */
{
  const world = 4096, axis = 2048;
  const mk = (kind, size) => buildRoadTint(
    [{ x1: 0, z1: axis, x2: world, z2: axis, kind }], world, size);
  const row = (d, size) => size - 1 - Math.round((axis + d) / (world / size));
  /* Замер: доля целевой группы тайлов поперёк дороги по девяти картам,
     фон вычтен, на оси единица (tools/check_undertiles.py). */
  const MEASURED = {
    dirt:    { 0: 1.00, 16: 0.88, 32: 0.59, 48: 0.32, 64: 0.19 },
    highway: { 0: 1.00, 16: 0.98, 32: 0.88, 48: 0.71, 64: 0.52 },
  };
  // squeeze — во сколько раз профиль уже замера; шаг сетки под это подстроен
  const PROBE = {
    dirt:    { squeeze: 1, size: 1024 },
    highway: { squeeze: 2, size: 2048 },
  };
  let off = 0;
  console.log('      профиль полосы: модель против замера по оригиналу');
  for (const kind of ['dirt', 'highway']) {
    const p = PROBE[kind];
    const M = mk(kind, p.size);
    const got = [], want = [];
    for (const d of [0, 16, 32, 48, 64]) {
      const v = M.mask[row(d / p.squeeze, p.size) * p.size + p.size / 2];
      got.push(v); want.push(MEASURED[kind][d]);
      if (Math.abs(v - MEASURED[kind][d]) > 0.10) off++;
    }
    const at = p.squeeze === 1 ? '' : ` (модель снята на вдвое меньших d)`;
    console.log(`        ${kind.padEnd(8)} модель ${got.map(v => v.toFixed(2).padStart(5)).join('')}` +
      `   замер ${want.map(v => v.toFixed(2).padStart(5)).join('')}${at}`);
  }
  check(off === 0, 'профиль полосы сходится с замером в пределах 0.10');

  // шоссе обязано кончиться вдвое раньше, чем тянется замер
  {
    const H = mk('highway', 1024);
    const w = d => H.mask[row(d, 1024) * 1024 + 512];
    check(w(32) > 0.2 && w(56) === 0,
      `полоса шоссе сжата вдвое: на 32 юнитах ${w(32).toFixed(2)}, на 56 — пусто`);
  }

  const size = 1024;
  const M = mk('dirt', size);
  check(M.kind[row(0, size) * size + size / 2] === 1 &&
        M.kind[row(200, size) * size + size / 2] === 0,
    'вид покрытия проставлен под дорогой и не проставлен вдали');

  // обрыв полосу не рисует: под ним лайтмап наоборот тёмный (0.76)
  const C = buildRoadTint([{ x1: 0, z1: axis, x2: world, z2: axis, kind: 'cliff' }], world, size);
  check(C.mask.every(v => v === 0), 'обрыв текстуру не осветляет');
}

/* Полоса не имеет собственного цвета: она красит ту же группу тайлов, что
   кисть дорог кладёт в тайлмап. Разъедутся — под дорогой будут две разные
   земли, и стык станет виден. Под просёлком это ЗЕМЛЯ (40% ячеек оригинала
   против 19% по карте), под шоссе ТЕХНОГЕН (35% против 1%). */
{
  const pal = biomePalette(0.6, 0.45);
  const dirt = roadStripColor(1, pal), hw = roadStripColor(2, pal);
  const same = (x, y) => x.every((v, i) => Math.abs(v - y[i]) < 1e-9);
  check(same(dirt, tileGroupColor('ground', pal)),
    `полоса просёлка — ровно земля (${dirt.map(v => v.toFixed(0)).join(' ')})`);
  check(same(hw, tileGroupColor('tech', pal)),
    `полоса шоссе — ровно техноген (${hw.map(v => v.toFixed(0)).join(' ')})`);
  check(ROAD_STRIP.dirt === roadTileGroup('road_country') &&
        ROAD_STRIP.highway === roadTileGroup('road_highway') &&
        ROAD_STRIP.cliff === roadTileGroup('r2_cliff'),
    'полоса и кисть дорог кладут одну и ту же группу');
  check(roadFamily('road_country') === 'dirt' && roadFamily('r_road') === 'highway' &&
        roadFamily('r2_cliff') === 'cliff',
    'семейства наборов определяются верно');
}

/* Сквозная проверка: собираем настоящее покрытие r1m1 с полосой и без.

   Проверяем не яркость, а ЦВЕТ. Под полосой в полную силу текстура обязана
   быть голой землёй, помноженной на освещение, то есть отношение каналов
   должно совпасть с землёй биома до третьего знака. Раньше здесь стояла
   яркость 1.48 от средней по карте, снятая с оригинального лайтмапа, — но
   в том замере сидела сама колея, нарисованная поверх грунта, и просёлок
   от неё белел. Яркость всё равно печатаем: если полоса вдруг сравняется
   с фоном, её просто не будет видно. */
{
  const raw = fs.readFileSync(path.join(mapsDir, 'r1m1', 'displace.bin'));
  const h = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
  const n = Math.round(Math.sqrt(h.length));
  const size = 256, world = n * 8;
  const net = parseRoadNet(cp1251(path.join(mapsDir, 'r1m1', 'levelroads.xml')));
  const segs = net.links.map(([i, j]) => {
    const a = net.nodes[i], b = net.nodes[j];
    return { x1: a.x, z1: a.z, x2: b.x, z2: b.z, kind: roadFamily(a.set) };
  }).filter(s => s.kind !== 'cliff');
  const rt = buildRoadTint(segs, world, size);
  const base = { temp: 0.6, hum: 0.45, seed: 12345 };
  const A = buildAlbedo(h, n, null, 0, base, size);
  const B = buildAlbedo(h, n, null, 0, Object.assign({}, base, { roadTint: rt }), size);

  let onRoad = 0, sumB = 0, all = 0;
  const full = [0, 0, 0];
  let nFull = 0;
  for (let i = 0; i < size * size; i++) {
    all += (A[i * 3] + A[i * 3 + 1] + A[i * 3 + 2]) / 3;
    const m = rt.mask[i];
    if (m < 0.5) continue;
    onRoad++;
    sumB += (B[i * 3] + B[i * 3 + 1] + B[i * 3 + 2]) / 3;
    // только там, где полоса в полную силу и вид покрытия — просёлок
    if (m > 0.999 && rt.kind[i] === 1) {
      nFull++;
      for (let k = 0; k < 3; k++) full[k] += B[i * 3 + k];
    }
  }
  const ratio = (sumB / onRoad) / (all / (size * size));
  const pal = biomePalette(base.temp, base.hum);
  const g = tileGroupColor('ground', pal);
  const norm = v => [v[1] / v[0], v[2] / v[0]];
  const got = norm(full), want = norm(g);
  const dev = Math.max(Math.abs(got[0] - want[0]), Math.abs(got[1] - want[1]));
  check(dev < 0.004,
    `под полосой в полную силу цвет земли: G/R и B/R ${got.map(v => v.toFixed(3)).join(' ')} ` +
    `против ${want.map(v => v.toFixed(3)).join(' ')} (${nFull} пикселей)`);
  check(ratio > 1.05 && ratio < 1.40,
    `полоса видна, но не светится: ярче средней в ${ratio.toFixed(2)} раза, ` +
    `пикселей под полосой ${(100 * onRoad / (size * size)).toFixed(1)}%`);
}

// ------------------------------- бледная подложка дорог на чужой вкладке

/* На вкладке объектов дороги рисуются подложкой: осевая линия и полоса
   отчуждения шириной 2 x SCENE_ROAD_CLEAR — ровно то место, куда кисть
   деревьев не поставит ствол. Функцию берём из roadui.js и гоняем на
   поддельном контексте. */
{
  const ui = fs.readFileSync(path.join(root, 'vibemapper', 'static', 'roadui.js'), 'utf8');
  const from = ui.indexOf('function roadGhostOverlay(');
  const to = ui.indexOf('function roadInit(');
  check(from > 0 && to > from, 'roadGhostOverlay найдена в roadui.js');
  const src = ui.slice(from, to);

  const nodes = [
    { x: 100, z: 100, cliff: false }, { x: 200, z: 100, cliff: false },
    { x: 300, z: 300, cliff: true }, { x: 400, z: 300, cliff: true },
  ];
  const ROA = { net: { nodes, links: [[0, 1], [2, 3]] } };
  const S = { n: 128, cell: 8, view: { zoom: 4, px: 0, py: 0 } };

  const run = clear => {
    const strokes = [], pts = [];
    const ctx = {
      lineJoin: '', lineCap: '', strokeStyle: '', lineWidth: 0,
      beginPath() { pts.length = 0; },
      moveTo(x, y) { pts.push([x, y]); },
      lineTo(x, y) { pts.push([x, y]); },
      stroke() { strokes.push({ w: ctx.lineWidth, style: ctx.strokeStyle }); },
    };
    new Function('S', 'ROA', 'vctx', src + '\nroadGhostOverlay(vctx, ' + clear + ');')(
      S, ROA, ctx);
    return { strokes, pts };
  };

  const a = run(12);
  check(a.pts.length === 2, `в подложку попал один отрезок из двух (обрыв пропущен)`);
  check(a.strokes.length === 2, 'полоса отчуждения и осевая — два штриха');
  const want = 2 * 12 * S.view.zoom / S.cell;
  check(Math.abs(a.strokes[0].w - want) < 1e-9,
    `ширина полосы ${a.strokes[0].w} px = 24 юнита при зуме ${S.view.zoom}`);
  check(a.strokes[0].w > a.strokes[1].w, 'осевая тоньше полосы');
  const alpha = st => +/,([\d.]+)\)$/.exec(st.style)[1];
  check(alpha(a.strokes[0]) < 0.2 && alpha(a.strokes[1]) < 0.4,
    'подложка бледная и трассу не перебивает');

  const b = run(0);
  check(b.strokes.length === 1, 'без полосы отчуждения остаётся только осевая');

  // и её действительно рисуют на вкладке объектов, под деревьями
  const app = fs.readFileSync(path.join(root, 'vibemapper', 'static', 'app.js'), 'utf8');
  const branch = /viewMode === 'objects'[\s\S]{0,400}?\n  \}/.exec(app);
  check(!!branch && /roadGhostOverlay\(/.test(branch[0]) &&
    branch[0].indexOf('roadGhostOverlay') < branch[0].indexOf('treeOverlay'),
    'на вкладке объектов дороги рисуются под деревьями');
  check(!!branch && /SCENE_ROAD_CLEAR/.test(branch[0]),
    'ширина полосы берётся из того же SCENE_ROAD_CLEAR, что и правило посадки');
}

console.log(bad ? `\nпроблем: ${bad}` : '\nКаталог дорог и сеть на картах сходятся.');
process.exit(bad ? 1 : 0);
