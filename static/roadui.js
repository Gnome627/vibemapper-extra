'use strict';
/* Вкладка «Дороги»: сеть карты, укладка новых цепочек, каталог наборов.

   Опирается на состояние S из app.js, разбор и сборку файлов — на roads.js.

   Что делает кисть по Enter (каждое включается галочкой отдельно):

     врезает террасу в рельеф   — как раньше, roadApply из brushes.js
     кладёт узлы в levelroads   — ломаная режется на узлы с шагом набора
     красит полосу тайлов       — под шоссе техноген, под грунтовкой земля

   Чего пока не умеет: перекрёстков. В оригинале они делаются поперечными
   связями FwdXLink/BackXLink, но таких узлов во всей установке 134 штуки,
   они расставлены руками, и правило, по которому их надо ставить, из данных
   не выводится. При перезаписи существующие перекрёстки сохраняются. */

const ROA = {
  catalogue: null,     // полный каталог, разобранный из roads_full.xml
  catBytes: null,      // он же байтами, как есть — их и пишем в карту
  mapSets: null,       // палитра текущей карты
  net: null,           // сеть дорог текущей карты
  pick: '',            // подсвеченный набор
  sel: null,           // выделенная цепочка: массив индексов узлов
  dirty: false,        // сеть правилась и не записана
  /* Счётчик правок сети. Нужен кэшу полосы под дорогой в текстуре: ключевать
     его размером или числом узлов нельзя — удалил цепочку и положил такую же,
     число то же, а полоса другая. На тайлах на этих граблях уже стояли. */
  rev: 0,
  tint: null,          // кэш поля полосы: { size, rev, field }
  busy: false,
};

/** Любая правка сети проходит через это. */
function roadTouched() {
  ROA.rev++;
  if (typeof TEX !== 'undefined') TEX.dirtyAlbedo = true;
}

/* Отрезки сети в виде, который понимает генератор текстур: мировые
   координаты и вид покрытия. */
function roadTintSegments() {
  const net = ROA.net;
  if (!net) return [];
  const out = [];
  for (const [i, j] of net.links) {
    const a = net.nodes[i], b = net.nodes[j];
    const kind = roadFamily(a.set);
    if (kind === 'cliff') continue;      // обрыв текстуру не осветляет
    out.push({ x1: a.x, z1: a.z, x2: b.x, z2: b.z, kind });
  }
  return out;
}

/** Поле полосы под дорогой для генератора текстур, с кэшем по счётчику правок. */
function roadTintField(size, worldSize) {
  const c = ROA.tint;
  if (c && c.size === size && c.rev === ROA.rev) return c.field;
  const segs = roadTintSegments();
  if (!segs.length) { ROA.tint = { size, rev: ROA.rev, field: null }; return null; }
  const field = buildRoadTint(segs, worldSize, size);
  ROA.tint = { size, rev: ROA.rev, field };
  return field;
}

/* Полный каталог берём из своего же статического файла: он собран
   tools/build_roads.py из roads.xml всех карт и лежит рядом со скриптами.
   Пишем в карту ровно эти байты — значит вопрос перекодировки в cp1251 не
   встаёт вовсе, файл уже в ней. */
async function roadLoadCatalogue() {
  if (ROA.catalogue) return ROA.catalogue;
  try {
    const r = await fetch('roads_full.xml');
    if (!r.ok) throw new Error('HTTP ' + r.status);
    ROA.catBytes = await r.arrayBuffer();
    const text = new TextDecoder('windows-1251').decode(ROA.catBytes);
    ROA.catalogue = parseRoadSets(text);
  } catch (e) {
    ROA.catalogue = null;
    msg('Полный каталог дорог не загрузился: ' + (e.message || e), 'bad');
  }
  return ROA.catalogue;
}

async function roadLoadForMap(name) {
  ROA.mapSets = null; ROA.net = null; ROA.pick = ''; ROA.sel = null; ROA.dirty = false;
  await roadLoadCatalogue();
  const dec = buf => (buf ? new TextDecoder('windows-1251').decode(buf) : '');
  let sets = '', net = '';
  try { sets = dec(await SRC.readMapFile(name, 'roads.xml')); } catch (e) { /* нет */ }
  try { net = dec(await SRC.readMapFile(name, 'levelroads.xml')); } catch (e) { /* нет */ }
  ROA.mapSets = sets ? parseRoadSets(sets) : [];
  ROA.net = net ? parseRoadNet(net) : roadIndex([]);
  roadTouched();
  roadFillPick();
  roadRefreshInfo();
  if (S.viewMode === 'roads') draw();
}

/** Выбранный в каталоге набор. */
function roadCurrentSet() {
  const name = $('roadSetPick').value;
  return (ROA.catalogue || []).find(x => x.name === name) || null;
}

function roadRefreshInfo() {
  const net = ROA.net, sets = ROA.mapSets || [];
  const bits = [];
  if (!net || !net.nodes.length) {
    bits.push('Дорог пока нет.');
  } else {
    bits.push(`узлов ${net.nodes.length}, отрезков ${net.links.length}, ` +
      `наборов ${net.bySet.size}`);
    if (net.broken) bits.push(`висячих ссылок между узлами: ${net.broken}`);
  }
  bits.push(`в палитре карты наборов ${sets.length}` +
    (ROA.catalogue ? ` из ${ROA.catalogue.length} существующих` : ''));
  if (ROA.sel) bits.push(`выделена цепочка: ${ROA.sel.length} узлов, Delete — убрать`);
  if (ROA.dirty) bits.push('есть незаписанные правки');
  $('roadinfo').textContent = bits.join('\n');
  roadFillUsed();
  if (typeof updatePending === 'function') updatePending();
}

/* Наборы, которыми набрана эта карта. Кнопка подсвечивает набор на холсте —
   иначе в сети из трёх тысяч узлов не разобраться, где что. */
function roadTitle(name) {
  const type=name.replace(/^(road_|r[234]_)/,'');
  return {country:'Просёлок',country_dry:'Сухой просёлок',gravel:'Гравийная дорога',
    small_highway:'Узкое шоссе',narrow_highway:'Узкое шоссе',highway:'Широкое шоссе',
    dark_small_highway:'Узкое шоссе, тёмный асфальт',dark_highway:'Тёмное шоссе',
    old_highway:'Старое шоссе',cross:'Перекрёсток',cross_road_small:'Малый перекрёсток',
    cross_road_big:'Большой перекрёсток',rock_cliff:'Скальный обрыв',sand_cliff:'Песчаный обрыв',
    cliff:'Обрыв'}[type] || name;
}

function roadFillUsed() {
  const box = $('roadSets');
  box.innerHTML = '';
  const net = ROA.net;
  if (!net) return;
  const used = [...net.bySet.entries()].sort((a, b) => b[1] - a[1]);
  if (!used.length) return;

  const all = document.createElement('button');
  all.textContent = 'все';
  all.className = ROA.pick ? '' : 'on';
  all.onclick = () => { ROA.pick = ''; roadFillUsed(); draw(); };
  box.appendChild(all);

  for (const [name, count] of used) {
    const b = document.createElement('button');
    b.textContent = `${roadTitle(name)} · ${count}`;
    b.className = ROA.pick === name ? 'on' : '';
    b.style.borderLeft = `4px solid ${roadCss(roadSetColor(name), 0.9)}`;
    b.onclick = () => { ROA.pick = ROA.pick === name ? '' : name; roadFillUsed(); draw(); };
    box.appendChild(b);
  }
}

/** Полный каталог в выпадающем списке, разложенный по группам. */
function roadFillPick() {
  const sel = $('roadSetPick');
  const keep = sel.value;
  sel.innerHTML = '';
  const cat = ROA.catalogue || [];
  const have = new Set((ROA.mapSets || []).map(s => s.name));
  for (const g of ROAD_GROUPS) {
    const list = cat.filter(s => s.group === g);
    if (!list.length) continue;
    const og = document.createElement('optgroup');
    og.label = ROAD_GROUP_TITLES[g];
    for (const s of list) {
      const o = document.createElement('option');
      o.value = s.name;
      o.title = s.name;
      o.textContent = roadTitle(s.name) + (have.has(s.name) ? '' : '  (нет в карте)');
      og.appendChild(o);
    }
    sel.appendChild(og);
  }
  if (keep && cat.some(s => s.name === keep)) sel.value = keep;
  if (cat.length) roadShowSet();
}

/* Состав набора и подстройка шага под него.

   Шаг — это длина модели, и она у наборов разная: 10-18 юнитов у старых,
   33-43 у региональных. Поэтому при смене набора ползунок переезжает на
   замеренное значение, но остаётся под рукой. */
function roadShowSet(keepStep) {
  const s = roadCurrentSet();
  if (!s) { $('roadSetInfo').textContent = ''; return; }
  if (!keepStep) {
    $('roadStep').value = roadStep(s.name);
    roadSyncStep();
  }
  const kinds = { 0: 'прямая', 1: 'T-перекрёсток', 2: 'X-перекрёсток', 3: 'конец' };
  const short = m => m.split(/[\\/]/).pop();
  const used = ROA.net && ROA.net.bySet.get(s.name);
  const lines = s.items.map(i => `${kinds[i.type] || i.type}: ${short(i.model)}`);
  $('roadSetInfo').textContent =
    (used ? `на карте уложено узлов: ${used}\n` : '') +
    (roadIsCliff(s) ? 'обрыв, а не дорога: нет следа от колёс, узлам ставится AsCliff\n' : '') +
    lines.join('\n');
  roadTileHint();
}

function roadSyncStep() {
  const s = roadCurrentSet();
  $('roadStepV').textContent = $('roadStep').value + 'u';
  $('roadStepHint').textContent = s
    ? `замер по оригиналу для ${s.name}: ${roadStep(s.name)} юнитов`
    : '';
}

function roadTileHint() {
  const g = roadStripGroup();
  const t = typeof TILE_GROUP_TITLES !== 'undefined' ? TILE_GROUP_TITLES : {};
  $('roadTileHint').textContent = g
    ? `Покрытие под дорогой — ${t[g] || g}`
    : 'тайлы покрытия не трогаем';
}

// ------------------------------------------------------------- укладка

/** Ломаная редактора (ячейки) в мировые координаты. */
function roadPointsWorld(pts) {
  return pts.map(p => ({ x: p.c * S.cell, z: p.r * S.cell }));
}

/* Кладёт цепочку узлов вдоль ломаной, возвращает число новых узлов.

   Вызывается из applyRoad внутри strokeBegin/strokeEnd — снимок для отмены
   делает вызывающий. */
function roadLay(pts) {
  const s = roadCurrentSet();
  if (!s || !ROA.net) return 0;
  const step = Math.max(4, +$('roadStep').value);
  const line = roadResample(roadPointsWorld(pts), step);
  if (line.length < 2) return 0;
  const chain = roadMakeChain(line, {
    set: s.name,
    skin: +$('roadSkin').value,
    cliff: roadIsCliff(s),
    existing: ROA.net.nodes.map(n => n.name),
  });
  ROA.net = roadIndex(ROA.net.nodes.concat(chain), ROA.net.eol);
  ROA.dirty = true;
  ROA.sel = null;
  roadTouched();
  /* Узел ссылается на набор по имени в roads.xml ЭТОЙ карты. Если набора в
     палитре нет, движок дорогу просто не покажет, и понять почему будет
     нечем — поэтому предупреждаем сразу. */
  ROA.warn = (ROA.mapSets || []).some(x => x.name === s.name)
    ? null
    : `набора ${s.name} нет в roads.xml этой карты — запишите полный каталог, иначе дорога не появится`;
  return chain.length;
}

/* Красит полосу тайлов под дорогой.

   Ширину берём ту же, что у террасы: полотно ±roadWidth. Ячейка тайла —
   32 юнита, поэтому узкая дорога всё равно займёт ячейку в ширину: мельче
   тайлмап просто не умеет. */
function roadPaintStrip(pts, group) {
  if (!S.tiles || typeof TIL === 'undefined' || !TIL.cat) return 0;
  const list = (TIL.pool && TIL.pool[group]) || [];
  if (!list.length) return 0;
  const side = S.tiles.side, cell = 32;
  const half = Math.max(cell / 2, S.brush.roadWidth);
  const line = roadPointsWorld(pts);
  const want = new Set();
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i];
    const r0 = Math.max(0, Math.floor((Math.min(a.z, b.z) - half) / cell));
    const r1 = Math.min(side - 1, Math.ceil((Math.max(a.z, b.z) + half) / cell));
    const c0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - half) / cell));
    const c1 = Math.min(side - 1, Math.ceil((Math.max(a.x, b.x) + half) / cell));
    const dx = b.x - a.x, dz = b.z - a.z;
    const len2 = dx * dx + dz * dz;
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const px = (c + 0.5) * cell, pz = (r + 0.5) * cell;
        let t = len2 ? ((px - a.x) * dx + (pz - a.z) * dz) / len2 : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        if (Math.hypot(px - (a.x + dx * t), pz - (a.z + dz * t)) <= half) {
          want.add(r * side + c);
        }
      }
    }
  }
  let changed = 0;
  for (const i of want) {
    const r = (i / side) | 0, c = i % side;
    const tex = tileVariant(list, r, c, side, S.brush.seed, TIL.scatter);
    let idx;
    try { idx = tilemapEnsure(S.tiles, tex); } catch (e) { msg(e.message, 'bad'); return changed; }
    const now = (S.tiles.cells[i] & ~0xff) | idx;
    if (S.tiles.cells[i] !== now) { S.tiles.cells[i] = now; changed++; }
  }
  if (changed) {
    S.dirtyTiles = true;
    tileTouched();
    if (typeof TEX !== 'undefined') TEX.dirtyAlbedo = true;
  }
  return changed;
}

/** Какую группу тайлов класть под выбранный набор. */
function roadStripGroup() {
  const mode = $('roadTile').value;
  if (mode === 'none') return null;
  if (mode !== 'auto') return mode;
  const s = roadCurrentSet();
  return s ? roadTileGroup(s.name) : null;
}

// --------------------------------------------------------- выделение

/* Ближайшая цепочка к точке в мировых координатах.

   Порог в юнитах, а не в пикселях: так попадание одинаково предсказуемо на
   любом зуме. Возвращает массив индексов узлов или null. */
function roadHitChain(x, z, tol) {
  const net = ROA.net;
  if (!net || !net.links.length) return null;
  let best = -1, bestD = tol;
  for (const [i, j] of net.links) {
    const a = net.nodes[i], b = net.nodes[j];
    const dx = b.x - a.x, dz = b.z - a.z;
    const len2 = dx * dx + dz * dz;
    let t = len2 ? ((x - a.x) * dx + (z - a.z) * dz) / len2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const d = Math.hypot(x - (a.x + dx * t), z - (a.z + dz * t));
    if (d < bestD) { bestD = d; best = i; }
  }
  if (best < 0) return null;
  for (const chain of roadChains(net)) if (chain.indexOf(best) >= 0) return chain;
  return null;
}

function roadSelectAt(cellR, cellC) {
  const tol = Math.max(24, 12 / Math.max(S.view.zoom, 0.05));
  ROA.sel = roadHitChain(cellC * S.cell, cellR * S.cell, tol);
  roadRefreshInfo();
  draw();
  if (ROA.sel) {
    msg(`Выделена цепочка ${ROA.net.nodes[ROA.sel[0]].set}: ${ROA.sel.length} узлов.\n` +
      'Delete — убрать, Esc — снять выделение.');
  } else {
    msg('Под курсором дороги нет.');
  }
}

function roadDeleteSelected() {
  if (!ROA.sel || !ROA.net) return false;
  const kill = new Set(ROA.sel.map(i => ROA.net.nodes[i].name));
  strokeBegin();
  touchRoads();
  const left = ROA.net.nodes.filter(n => !kill.has(n.name)).map(n => ({ ...n }));
  /* Ссылки наружу могли остаться: на перекрёстке в удалённую цепочку
     заходят чужие узлы. Обрываем их, иначе получим висячие ссылки. */
  for (const n of left) {
    for (const k of ['fwd', 'back', 'fwdX', 'backX']) {
      if (n[k] && kill.has(n[k])) n[k] = null;
    }
  }
  ROA.net = roadIndex(left, ROA.net.eol);
  ROA.dirty = true;
  ROA.sel = null;
  roadTouched();
  strokeEnd();
  roadRefreshInfo();
  draw();
  msg(`Убрано узлов: ${kill.size}. Ctrl+Z вернёт.`, 'ok');
  return true;
}

// ----------------------------------------------------------- запись

/* Запись сети. Как и у тайлов, отчёт строкой — сообщение собирает общий
   «Сохранить всё». */
async function roadSaveNet() {
  if (!ROA.net) return null;
  const text = buildLevelRoads(ROA.net.nodes, ROA.net.eol);
  const res = await SRC.writeMapFile(S.name, 'levelroads.xml', roadBytes(text));
  if (!res.verified) throw new Error('levelroads.xml: записанное не совпало с отправленным');
  ROA.dirty = false;
  roadRefreshInfo();
  return `дороги → levelroads.xml, узлов ${ROA.net.nodes.length}, ` +
    `${(res.bytes / 1024).toFixed(1)} КБ` + (res.backupCreated ? ', бэкап создан' : '');
}

/* Запись полного каталога в карту.

   Затирать чужой roads.xml можно спокойно: одноимённые наборы во всех
   картах совпадают с точностью до WheelTrace, который в объединении взят
   из более полного варианта. То есть уже уложенные дороги ссылаются на те
   же имена и те же модели. */
async function roadWriteCatalogue() {
  if (!S.name || ROA.busy) return;
  if (!ROA.catBytes) { msg('Полный каталог не загружен.', 'bad'); return; }
  ROA.busy = true;
  $('roadWriteCat').disabled = true;
  try {
    const res = await SRC.writeMapFile(S.name, 'roads.xml', ROA.catBytes);
    if (!res.verified) throw new Error('записанное не совпало с отправленным');
    const N = ROA.catalogue.length;
    msg(`roads.xml записан — ${N} ${roadPlural(N, 'набор', 'набора', 'наборов')}, ` +
      `${(res.bytes / 1024).toFixed(1)} КБ` +
      (res.backupCreated ? ', бэкап оригинала создан' : '') +
      '\n\nПроверять лучше с Новой игры.', 'ok');
    ROA.mapSets = ROA.catalogue.slice();
    roadFillPick();
    roadRefreshInfo();
  } catch (e) {
    msg('Каталог не записался: ' + (e.message || e), 'bad');
  } finally {
    ROA.busy = false;
    $('roadWriteCat').disabled = false;
  }
}

/* Отрисовка сети поверх холста.

   Линиями в экранных координатах, а не в пиксельном буфере: дороги тонкие,
   и при зуме их надо видеть чёткими, а не растянутыми вместе с рельефом. */
function roadNetOverlay(vctx) {
  const net = ROA.net;
  if (!net || !net.links.length || !S.n) return;
  const { zoom, px, py } = S.view;
  const sx = x => px + (x / S.cell) * zoom;
  const sy = z => py + (S.n - 1 - z / S.cell) * zoom;

  const byset = new Map();
  for (const [i, j] of net.links) {
    const s = net.nodes[i].set;
    if (!byset.has(s)) byset.set(s, []);
    byset.get(s).push([net.nodes[i], net.nodes[j]]);
  }

  vctx.lineJoin = 'round'; vctx.lineCap = 'round';
  for (const [name, segs] of byset) {
    const dim = ROA.pick && ROA.pick !== name;
    vctx.beginPath();
    for (const [a, b] of segs) {
      vctx.moveTo(sx(a.x), sy(a.z));
      vctx.lineTo(sx(b.x), sy(b.z));
    }
    // подложка пошире, чтобы линия читалась на пёстром рельефе
    vctx.strokeStyle = `rgba(12,14,18,${dim ? 0.25 : 0.65})`;
    vctx.lineWidth = Math.max(3, 5 * Math.min(zoom, 2));
    vctx.stroke();
    vctx.strokeStyle = roadCss(roadSetColor(name), dim ? 0.22 : 0.95);
    vctx.lineWidth = Math.max(1.2, 2 * Math.min(zoom, 2));
    vctx.stroke();
  }

  // выделенная цепочка поверх всего
  if (ROA.sel && ROA.sel.length) {
    const inSel = new Set(ROA.sel);
    vctx.beginPath();
    for (const [i, j] of net.links) {
      if (!inSel.has(i) && !inSel.has(j)) continue;
      vctx.moveTo(sx(net.nodes[i].x), sy(net.nodes[i].z));
      vctx.lineTo(sx(net.nodes[j].x), sy(net.nodes[j].z));
    }
    vctx.strokeStyle = 'rgba(255,214,120,.95)';
    vctx.lineWidth = Math.max(2.5, 3.5 * Math.min(zoom, 2));
    vctx.stroke();
  }

  // узлы показываем только вблизи: на общем плане это каша из точек
  if (zoom < 0.9) return;
  for (const n of net.nodes) {
    if (ROA.pick && ROA.pick !== n.set) continue;
    vctx.beginPath();
    vctx.arc(sx(n.x), sy(n.z), Math.min(3.5, 1.5 * zoom), 0, Math.PI * 2);
    vctx.fillStyle = 'rgba(20,22,26,.9)';
    vctx.fill();
    vctx.strokeStyle = roadCss(roadSetColor(n.set), 0.9);
    vctx.lineWidth = 1;
    vctx.stroke();
  }
}

/* Бледная сеть дорог для чужих вкладок.

   На вкладке объектов дорогу видеть надо: кисть деревьев к ней не подходит
   ближе SCENE_ROAD_CLEAR, и без линии на холсте непонятно, почему в этом
   месте ничего не сажается. Рисуем одним цветом и без узлов — это подложка,
   а не редактор дорог; за цвета набора отвечает roadNetOverlay.

   Обрывы (AsCliff) пропускаем: они и деревьям не мешают, и дорогой не
   являются — так же считает sceneRoadNear.

   clear — ширина полосы отчуждения в юнитах, 0 или без аргумента = только
   осевая линия. */
function roadGhostOverlay(vctx, clear) {
  const net = ROA.net;
  if (!net || !net.links.length || !S.n) return;
  const { zoom, px, py } = S.view;
  const sx = x => px + (x / S.cell) * zoom;
  const sy = z => py + (S.n - 1 - z / S.cell) * zoom;

  vctx.lineJoin = 'round'; vctx.lineCap = 'round';
  vctx.beginPath();
  for (const [i, j] of net.links) {
    const a = net.nodes[i], b = net.nodes[j];
    if (a.cliff || b.cliff) continue;
    vctx.moveTo(sx(a.x), sy(a.z));
    vctx.lineTo(sx(b.x), sy(b.z));
  }
  if (clear > 0) {
    vctx.strokeStyle = 'rgba(240,236,225,.10)';
    vctx.lineWidth = Math.max(2, 2 * clear * zoom / S.cell);
    vctx.stroke();
  }
  vctx.strokeStyle = 'rgba(246,240,228,.30)';
  vctx.lineWidth = Math.max(1, Math.min(zoom, 2));
  vctx.stroke();
}

function roadInit() {
  $('roadSetPick').addEventListener('change', () => roadShowSet());
  $('roadStep').addEventListener('input', roadSyncStep);
  $('roadTile').addEventListener('change', roadTileHint);
  $('roadWriteCat').onclick = roadWriteCatalogue;
  roadLoadCatalogue().then(() => { roadFillPick(); });
}

roadInit();

/* Карта могла загрузиться до подключения этого файла. */
if (typeof S !== 'undefined' && S.name && !ROA.net) {
  roadLoadForMap(S.name).catch(() => {});
}
