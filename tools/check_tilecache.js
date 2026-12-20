'use strict';
/* Проверка, что правка тайлов сразу видна.

   Запуск из корня установки игры:
       node vibemapper/tools/check_tilecache.js

   Ловит вполне конкретную ошибку, которая уже случалась. Кэш групп
   ключевался длиной палитры карты:

       const key = `${S.name}|${tm.palette.length}|${TIL.tintKey}`;

   Красишь тайлом, который в палитре УЖЕ есть — длина не меняется, ключ тот
   же, и на холст возвращается устаревший кэш. Снаружи это выглядело так,
   будто тайлы «иногда не рисуются», а undo-redo чинит: отмена сбрасывала
   кэш принудительно.

   Тест гоняет настоящий tileui.js в песочнице с подставным DOM и проверяет
   три случая: покраска новым тайлом, покраска УЖЕ ИМЕЮЩИМСЯ в палитре, и
   что поле цвета для текстуры обновляется вместе с группами. */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = process.cwd();
const st = f => fs.readFileSync(path.join(root, 'vibemapper', 'static', f), 'utf8');

// ------------------------------------------------------- подставной DOM

function fakeEl() {
  const el = {
    value: '', textContent: '', innerHTML: '', checked: false, disabled: false,
    style: {}, dataset: {}, className: '',
    addEventListener() {}, appendChild() {}, querySelectorAll: () => [],
  };
  return el;
}
const els = new Map();
const $ = id => {
  if (!els.has(id)) els.set(id, fakeEl());
  return els.get(id);
};

const sandbox = {
  console,
  document: { createElement: fakeEl, querySelectorAll: () => [] },
  $,
  msg() {},
  renderRect() {}, draw() {}, updateButtons() {},
  strokeBegin() {}, strokeEnd() {}, touchTiles() {},
  setViewMode() {},
  TEX: { dirtyAlbedo: false },
  SRC: { readTiles: async () => null, readMapFile: async () => null },
  S: { name: 'test', n: 512, viewMode: 'tiles', brush: { seed: 1, radius: 120 }, tiles: null },
};
sandbox.window = sandbox;
vm.createContext(sandbox);

for (const f of ['tilemap.js', 'tilecat.js', 'tilegen.js', 'texgen.js', 'tileui.js']) {
  vm.runInContext(st(f), sandbox, { filename: f });
}

/* const и let в vm остаются лексическими и на объект песочницы не попадают,
   поэтому ссылки достаём отдельным выражением изнутри той же области. */
const A = vm.runInContext(`({
  TIL, tileBuildPool, tileGroupCache, tileTintField, tilePaint, tileTouched,
  tileInvalidate, tileGroupOfIndex, parseTileCatalogue, parseTilemap, biomePalette,
})`, sandbox);

// ------------------------------------------------------------- данные

const info = fs.readFileSync(path.join(root, 'data', 'tiles', 'tileinfo.xml'), 'latin1');
const props = fs.readFileSync(path.join(root, 'data', 'tiles', 'tilesprops.xml'), 'latin1');
A.TIL.cat = A.parseTileCatalogue(info, props);
A.TIL.region = 'region1';
A.tileBuildPool();

const raw = fs.readFileSync(path.join(root, 'data', 'maps', 'r1m1', 'level.tile'));
sandbox.S.tiles = A.parseTilemap(
  raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
sandbox.S.n = sandbox.S.tiles.side * 4;
A.tileTouched();

let bad = 0;
const check = (ok, what) => {
  console.log(`${ok ? 'OK  ' : 'СБОЙ'}  ${what}`);
  if (!ok) bad++;
};

function groupAtCell(r, c) {
  return A.tileGroupCache()[r * sandbox.S.tiles.side + c];
}

// центр карты в координатах рельефа
const mid = sandbox.S.tiles.side * 2;

// 1. краска группой, которой в этой точке точно не было
A.TIL.group = 'rock';
A.TIL.exact = '';
groupAtCell(mid / 4, mid / 4);                       // прогреваем кэш
A.tilePaint(mid, mid, 60, false);
check(groupAtCell(mid / 4, mid / 4) === 'rock',
  'после покраски камнем кэш показывает камень');

// 2. и сразу поверх — травой. Тайлы травы у r1m1 в палитре УЖЕ есть,
//    длина палитры не изменится: это и есть тот самый случай.
const before = sandbox.S.tiles.palette.length;
A.TIL.group = 'grass';
A.tilePaint(mid, mid, 60, false);
const after = sandbox.S.tiles.palette.length;
check(groupAtCell(mid / 4, mid / 4) === 'grass',
  `после покраски травой кэш показывает траву (палитра ${before} -> ${after})`);
check(after === before,
  'палитра при этом не выросла — значит проверка ловит именно тот случай');

// 3. поле цвета для текстуры обязано меняться вместе с группами
const pal = A.biomePalette(0.6, 0.45);
const t1 = Float32Array.from(A.tileTintField(pal));
A.TIL.group = 'tech';
A.tilePaint(mid, mid, 60, false);
const t2 = A.tileTintField(pal);
let diff = 0;
for (let i = 0; i < t1.length; i++) if (t1[i] !== t2[i]) diff++;
check(diff > 0, `поле цвета для текстуры пересчиталось (${diff} значений из ${t1.length})`);
check(groupAtCell(mid / 4, mid / 4) === 'tech', 'техноген виден в кэше групп');

/* 4. Мелкий радиус.

   Тайл — 32 юнита, а ползунок радиуса начинается с 8, то есть с одной
   ячейки рельефа. Точку берём НЕ в центре ячейки тайла, а на её краю:
   мышь попадает в центр примерно никогда, а именно там круг радиусом
   меньше половины ячейки не задевал ни одного центра, и кисть молча
   ничего не делала.

   Радиус передаём в ячейках рельефа, как это делает app.js:
   S.brush.radius / S.cell. */
let painted = 0;
const rads = [8, 16, 24, 32, 64];
for (const rad of rads) {
  const cell = 40 + rad;                    // разные точки, чтобы не мешали
  A.TIL.group = 'swamp';                    // песка в region1 нет, болото есть
  A.tilePaint(cell * 4, cell * 4, rad / 8, false);
  if (groupAtCell(cell, cell) === 'swamp') painted++;
}
check(painted === rads.length,
  `кисть красит при любом радиусе, включая меньше ячейки (${painted} из ${rads.length})`);

// 5. отмена: подменяем ячейки целиком, как это делает applySnapshot
sandbox.S.tiles.cells = new Uint32Array(sandbox.S.tiles.cells.length);
A.tileInvalidate();
const g0 = A.tileGroupCache();
check(g0.every(g => g === A.tileGroupOfIndex(0)),
  'после отмены кэш пересобран по новым ячейкам');

console.log(bad ? `\nпроблем: ${bad}` : '\nПравка тайлов сразу видна на холсте и в текстуре.');
process.exit(bad ? 1 : 0);
