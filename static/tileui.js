'use strict';
/* Слой тайлов в интерфейсе: кисть, автогенерация, запись.

   Опирается на состояние S из app.js. Вынесено отдельным файлом по той же
   причине, что и texui.js: в app.js холст и рельеф, здесь всё про тайлы.

   Что тайлы дают, кроме себя самих: по ним красится текстура. Замер
   показал, что зелень в оригинальном лайтмапе лежит там же, где тайлы
   травы, — корреляция зелени с оригиналом растёт с 0.21 до 0.51, если
   красить по тайлам, а не по одному только уклону. Поэтому любая правка
   тайлов сразу же пересчитывает превью текстуры. */

const TIL = {
  cat: null,            // каталог из tileinfo.xml
  pool: null,           // { группа: [пути] } для выбранного набора
  region: 'region1',
  group: 'grass',
  exact: '',            // конкретный тайл или пусто = вперемешку
  /* Доля соседей с другой текстурой внутри группы. В оригинальных картах
     это 0.22 в среднем, но там текстура держится пятном по 4-5 ячеек, то
     есть по 150 юнитов, и вблизи это читается как заплата. Умолчание взято
     повыше: 0.40 — смена через 2-3 ячейки. Ползунок покрывает и то, и то. */
  scatter: 0.40,
  tint: null,           // кэш поля цвета для текстуры
  tintRev: -1,
  tintPal: '',
  groups: null,         // группа каждой ячейки, кэш
  groupsRev: -1,
  groupsFor: '',
  byKey: null,          // ключ тайла -> запись каталога
  /* Счётчик правок.

     Кэши раньше ключевались длиной палитры, и это было ошибкой: красишь
     тайлом, который в палитре уже есть, длина не меняется, ключ прежний —
     и на холст возвращается устаревший кэш. Внешне это выглядело так,
     будто тайлы «иногда не рисуются», а undo-redo чинит: отмена сбрасывала
     кэш принудительно. Теперь любая правка двигает rev, и кэши обязаны
     совпасть по нему. */
  rev: 0,
  busy: false,
};

/** Любое изменение тайлов проходит через это. */
function tileTouched() { TIL.rev++; }

/* Тайлы карты живут в S.tiles: { side, base, palette, cells }.
   Отдельный флаг S.dirtyTiles — как S.dirtyHeights у рельефа. */

async function tileLoadCatalogue() {
  if (TIL.cat) return TIL.cat;
  const src = await SRC.readTiles();
  if (!src) return null;
  TIL.cat = parseTileCatalogue(src.info, src.props);
  return TIL.cat;
}

/** Группа тайла по индексу палитры карты. */
function tileGroupOfIndex(idx) {
  if (!S.tiles || !TIL.cat) return 'ground';
  const path = S.tiles.palette[idx];
  if (!path) return 'ground';
  const key = tileKey(path);
  if (!TIL.byKey) TIL.byKey = new Map(TIL.cat.map(t => [t.key, t]));
  const t = TIL.byKey.get(key);
  return t ? t.group : tileVisualGroup(key, 'GROUND');
}

/* Набор тайлов, разложенный по группам.

   Берём тот набор, что выбран, плюс всё, что уже есть в палитре карты:
   иначе автогенерация выкинула бы тайлы, которые художник поставил
   вручную из другого набора. */
function tileBuildPool() {
  const pool = {};
  if (!TIL.cat) return pool;
  const add = t => {
    if (!pool[t.group]) pool[t.group] = [];
    if (pool[t.group].indexOf(t.file) < 0) pool[t.group].push(t.file);
  };
  for (const t of TIL.cat) if (t.region === TIL.region) add(t);
  TIL.pool = pool;
  return pool;
}

/** Что положить в ячейку: выбранный тайл или разновидность группы. */
function tileChoose(r, c) {
  if (TIL.exact) return TIL.exact;
  const list = (TIL.pool && TIL.pool[TIL.group]) || [];
  if (!list.length) return null;
  return tileVariant(list, r, c, S.tiles.side, S.brush.seed, TIL.scatter);
}

/* Мазок кистью по тайлам.

   Круглая кисть с вероятностным краем: ближе к центру ставим всегда, у
   края через раз. Ровный круг читался бы как штамп, а в оригинале границы
   между покрытиями рваные. */
function tilePaint(cr, cc, radiusCells, erase) {
  const tm = S.tiles;
  if (!tm) return null;
  const side = tm.side;
  const R = radiusCells / TILE_PER_CELL;          // радиус в ячейках тайлов
  const tr = cr / TILE_PER_CELL, tc = cc / TILE_PER_CELL;
  const r0 = Math.max(0, Math.floor(tr - R)), r1 = Math.min(side - 1, Math.ceil(tr + R));
  const c0 = Math.max(0, Math.floor(tc - R)), c1 = Math.min(side - 1, Math.ceil(tc + R));
  if (r1 < r0 || c1 < c0) return null;

  /* Ячейка под курсором красится всегда, каким бы мелким ни был радиус.

     Тайл — это 32 юнита, а ползунок радиуса начинается с 8. Без этого при
     радиусе меньше ячейки круг мог не задеть ни одного центра, и кисть
     просто ничего не делала. */
  const hitR = Math.max(0, Math.min(side - 1, Math.floor(tr)));
  const hitC = Math.max(0, Math.min(side - 1, Math.floor(tc)));

  let changed = false;
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const centre = r === hitR && c === hitC;
      const d = Math.hypot(r + 0.5 - tr, c + 0.5 - tc);
      if (!centre) {
        if (d > R) continue;
        // край размываем: чем дальше от центра, тем реже ставим
        const edge = R > 1 ? (d / R) : 0;
        if (edge > 0.55 && tileEdgeNoise(r, c, S.brush.seed) < (edge - 0.55) / 0.45) continue;
      }

      const pool = TIL.pool || {};
      const tex = erase ? (pool.ground || pool.rock || [])[0] : tileChoose(r, c);
      if (!tex) continue;
      let idx;
      try {
        idx = tilemapEnsure(tm, tex);
      } catch (e) {
        msg(e.message, 'bad');
        return null;
      }
      const i = r * side + c;
      const now = (tm.cells[i] & ~0xff) | idx;
      if (tm.cells[i] !== now) { tm.cells[i] = now; changed = true; }
    }
  }
  if (!changed) return null;
  S.dirtyTiles = true;
  tileTouched();
  if (typeof updateButtons === 'function') updateButtons();
  const pad = Math.ceil(R + 1) * TILE_PER_CELL;
  return {
    r0: Math.max(0, Math.floor(cr - pad)), r1: Math.min(S.n - 1, Math.ceil(cr + pad)),
    c0: Math.max(0, Math.floor(cc - pad)), c1: Math.min(S.n - 1, Math.ceil(cc + pad)),
  };
}

function tileEdgeNoise(r, c, seed) {
  let h = Math.imul(r | 0, 374761393) ^ Math.imul(c | 0, 668265263)
        ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

/* Отрисовка режима «тайлы»: сплошная заливка цветом группы.

   Рельеф в этом режиме не показываем — так и просили, чтобы границы
   читались чисто. Лёгкая штриховка по уклону всё же остаётся, иначе на
   ровной заливке невозможно понять, где ты находишься. */
function tileRenderRect(imgData, x0, y0, x1, y1) {
  const n = S.n, tm = S.tiles, d = imgData.data;
  if (!tm) return;
  const groups = tileGroupCache();
  for (let r = y0; r <= y1; r++) {
    const outRow = (n - 1 - r) * n;
    const tr = (r / TILE_PER_CELL) | 0;
    for (let c = x0; c <= x1; c++) {
      const g = groups[tr * tm.side + ((c / TILE_PER_CELL) | 0)];
      const col = TILE_GROUP_PAINT[g] || TILE_GROUP_PAINT.ground;
      // тонкая сетка по границам ячеек тайлов, чтобы был виден масштаб
      const edge = (r % TILE_PER_CELL === 0 || c % TILE_PER_CELL === 0) ? 0.9 : 1;
      const o = (outRow + c) * 4;
      d[o] = col[0] * edge; d[o + 1] = col[1] * edge; d[o + 2] = col[2] * edge;
      d[o + 3] = 255;
    }
  }
}

/* Группа каждой ячейки, кэш.

   Искать по каталогу на каждый пиксель отрисовки слишком дорого, поэтому
   держим готовый массив. Действителен, пока не сдвинулся счётчик правок —
   именно счётчик, а не длина палитры: длина не меняется, если красить
   тайлом, который в палитре уже есть. */
function tileGroupCache() {
  const tm = S.tiles;
  if (!tm) return [];
  if (TIL.groups && TIL.groupsRev === TIL.rev && TIL.groupsFor === S.name
      && TIL.groups.length === tm.cells.length) {
    return TIL.groups;
  }
  const byIdx = tm.palette.map((p, i) => tileGroupOfIndex(i));
  const out = new Array(tm.cells.length);
  for (let i = 0; i < out.length; i++) out[i] = byIdx[tm.cells[i] & 0xff] || 'ground';
  TIL.groups = out; TIL.groupsRev = TIL.rev; TIL.groupsFor = S.name;
  return out;
}

/** Поле цвета для генератора текстур; пересобирается при правке тайлов. */
function tileTintField(pal) {
  if (!S.tiles || !TIL.cat) return null;
  const palKey = pal.ground.join() + '|' + pal.lush.join() + '|' + pal.rock.join();
  if (TIL.tint && TIL.tintRev === TIL.rev && TIL.tintPal === palKey) return TIL.tint;
  const groups = tileGroupCache();
  TIL.tint = buildTileTint(S.tiles.side, i => groups[i], pal);
  TIL.tintRev = TIL.rev; TIL.tintPal = palKey;
  return TIL.tint;
}

// ------------------------------------------------------------ интерфейс

function tileFillGroups() {
  const box = $('tileGroups');
  box.innerHTML = '';
  const pool = TIL.pool || {};
  for (const g of TILE_GROUPS) {
    const b = document.createElement('button');
    b.textContent = TILE_GROUP_TITLES[g];
    b.className = TIL.group === g ? 'on' : '';
    b.disabled = !(pool[g] && pool[g].length);
    b.onclick = () => { TIL.group = g; TIL.exact = ''; tileFillGroups(); tileFillExact(); };
    box.appendChild(b);
  }
}

function tileFillExact() {
  const sel = $('tileExact');
  sel.innerHTML = '';
  const list = (TIL.pool && TIL.pool[TIL.group]) || [];
  const mix = document.createElement('option');
  mix.value = ''; mix.textContent = `вперемешку (${list.length})`;
  sel.appendChild(mix);
  for (const f of list) {
    const o = document.createElement('option');
    o.value = f; o.textContent = tileKey(f);
    sel.appendChild(o);
  }
  sel.value = TIL.exact;
}

function tileFillRegions() {
  const sel = $('tileRegion');
  sel.innerHTML = '';
  const regs = [...tileRegions(TIL.cat || []).keys()].sort();
  for (const r of regs) {
    const o = document.createElement('option');
    o.value = r; o.textContent = regionTitle(r);
    sel.appendChild(o);
  }
  if (regs.indexOf(TIL.region) < 0 && regs.length) TIL.region = regs[0];
  sel.value = TIL.region;
}

/* Набор угадываем по тому, что уже лежит в палитре карты: открыв r4m1,
   логично сразу получить region4, а не region1. */
function tileGuessRegion() {
  if (!S.tiles || !TIL.cat) return;
  const count = new Map();
  const byKey = new Map(TIL.cat.map(t => [t.key, t]));
  for (let i = 0; i < S.tiles.cells.length; i++) {
    const t = byKey.get(tileKey(S.tiles.palette[S.tiles.cells[i] & 0xff] || ''));
    if (!t || !t.region) continue;
    count.set(t.region, (count.get(t.region) || 0) + 1);
  }
  let best = null, n = -1;
  for (const [r, v] of count) if (v > n) { best = r; n = v; }
  if (best) TIL.region = best;
}

async function tileLoadForMap(name) {
  S.tiles = null; S.dirtyTiles = false;
  TIL.groups = null; TIL.tint = null;
  tileTouched();
  await tileLoadCatalogue();
  let buf = null;
  try { buf = await SRC.readMapFile(name, 'level.tile'); } catch (e) { /* нет */ }
  const bits = [];
  if (buf) {
    try {
      S.tiles = parseTilemap(buf);
    } catch (e) {
      bits.push('level.tile не прочитан: ' + e.message);
    }
  }
  if (!S.tiles && S.n) {
    const first = TIL.cat ? TIL.cat[0].file : 'region1\\GROUND_WASTE.dds';
    S.tiles = blankTilemap(S.n, first);
    bits.push('level.tile нет — начат пустой');
  }
  if (S.tiles && S.n && S.tiles.side !== S.n / TILE_PER_CELL) {
    bits.push(`сетка тайлов ${S.tiles.side} не совпадает с рельефом ` +
      `(ожидалось ${S.n / TILE_PER_CELL}) — запись заблокирована`);
    S.tilesMismatch = true;
  } else {
    S.tilesMismatch = false;
  }
  tileGuessRegion();
  tileFillRegions();
  tileBuildPool();
  tileFillGroups();
  tileFillExact();
  if (S.tiles) {
    const counts = new Map();
    const groups = tileGroupCache();
    for (const g of groups) counts.set(g, (counts.get(g) || 0) + 1);
    const total = groups.length;
    const parts = TILE_GROUPS.filter(g => counts.get(g))
      .map(g => `${TILE_GROUP_TITLES[g]} ${(100 * counts.get(g) / total).toFixed(0)}%`);
    bits.push(`${S.tiles.side}x${S.tiles.side}, текстур ${S.tiles.palette.length}`);
    bits.push(parts.join(', '));
  }
  $('tileinfo').textContent = bits.join('\n');
}

/* Автогенерация по рельефу. Техноген не трогаем — он ложится на ровное,
   а не на склоны, и ставит его человек. */
function tileGenerate() {
  if (!S.tiles || !TIL.cat) return;
  const pool = tileBuildPool();
  strokeBegin();
  touchTiles();
  const out = generateTiles(S.tiles, S.h, S.n, S.w, S.wn, pool, {
    ...extraCover(),
    meadow: +$('tileMeadow').value / 100,
    scatter: TIL.scatter,
    water: $('tileWater').checked,
    snowLine: $('tileSnow').checked ? 0.62 : 2,
    keepTech: true,
    groupOfIndex: tileGroupOfIndex,
  });
  S.tiles.palette = out.palette;
  S.tiles.cells = out.cells;
  S.dirtyTiles = true;
  tileTouched();
  strokeEnd();
  // кнопка живёт на вкладке тайлов, но на всякий случай убедимся, что
  // результат видно: генерировать вслепую бессмысленно
  if (S.viewMode !== 'tiles' && typeof setTab === 'function') setTab('tiles');
  renderRect(0, 0, S.n - 1, S.n - 1);
  draw();
  tileRefreshInfo();
  if (typeof texUpdatePreview === 'function') { TEX.dirtyAlbedo = true; texUpdatePreview(); }
  msg('Тайлы расставлены по рельефу. Техноген не тронут.', 'ok');
}

function tileRefreshInfo() {
  if (!S.tiles) return;
  const groups = tileGroupCache();
  const counts = new Map();
  for (const g of groups) counts.set(g, (counts.get(g) || 0) + 1);
  const total = groups.length;
  const parts = TILE_GROUPS.filter(g => counts.get(g))
    .map(g => `${TILE_GROUP_TITLES[g]} ${(100 * counts.get(g) / total).toFixed(0)}%`);
  $('tileinfo').textContent =
    `${S.tiles.side}x${S.tiles.side}, текстур ${S.tiles.palette.length}\n${parts.join(', ')}`;
}

/* Запись тайлов. Отчёт возвращаем строкой, сообщение показывает общий
   «Сохранить всё» из app.js: раньше каждая запись писала своё, и человек не
   понимал, что именно и куда ушло. */
async function tileSave() {
  if (!S.tiles) return null;
  if (S.tilesMismatch) throw new Error('сетка тайлов не совпадает с рельефом');
  /* Палитру приводим в порядок только перед записью: во всех оригиналах она
     отсортирована, а в процессе рисования сортировать нельзя — сдвинулись бы
     уже расставленные индексы. */
  const tidy = compactTilemap(S.tiles);
  const bytes = serializeTilemap(tidy);
  const res = await SRC.writeMapFile(S.name, 'level.tile', bytes);
  if (!res.verified) throw new Error('level.tile: записанное не совпало с отправленным');
  S.tiles = tidy;
  S.dirtyTiles = false;
  tileTouched();
  tileRefreshInfo();
  return `тайлы → level.tile, ${(res.bytes / 1024).toFixed(0)} КБ, текстур ` +
    tidy.palette.length + (res.backupCreated ? ', бэкап создан' : '');
}

/** Сбрасывает кэши после отмены — палитра и сетка могли поменяться целиком. */
function tileInvalidate() {
  tileTouched();
  if (typeof TEX !== 'undefined') TEX.dirtyAlbedo = true;
}

function tileInit() {
  $('tileRegion').addEventListener('change', e => {
    TIL.region = e.target.value;
    TIL.exact = '';
    tileBuildPool(); tileFillGroups(); tileFillExact();
    // породы деревьев тоже показываются по набору карты
    if (typeof sceneFillGroups === 'function') sceneFillGroups();
    if (typeof worldFillGroups === 'function') worldFillGroups();
  });
  $('tileExact').addEventListener('change', e => { TIL.exact = e.target.value; });
  $('tileGen').onclick = tileGenerate;
  $('tileMeadow').addEventListener('input', e => {
    $('tileMeadowV').textContent = e.target.value + '%';
  });
  $('tileMeadowV').textContent = $('tileMeadow').value + '%';
  const onScatter = () => {
    const v = +$('tileScatter').value;
    TIL.scatter = v / 100;
    $('tileScatterV').textContent = v === 0 ? 'одна' : v + '%';
  };
  $('tileScatter').addEventListener('input', onScatter);
  onScatter();
  tileFillGroups();
}

tileInit();
