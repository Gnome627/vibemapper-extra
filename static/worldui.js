'use strict';
/* Природа в интерфейсе: вкладка «Объекты», кисть камней и растений, запись
   world.xml.

   Разбор формата и каталог — в static/world.js, здесь панель, холст и общая
   кнопка записи. Устроено как sceneui.js для деревьев, только объекты живут
   в другом файле и в списке их две породы: камни и растения.

   Каталог берётся из data/editor/virtualtree.xml, ветки Nature/Stones и
   Nature/Plants: гадать, какой из сотен статичных объектов «природный», не
   приходится — родной редактор их уже разложил. */

const WLD = {
  file: 'world.xml',
  world: null,      // разобранный исходный текст
  items: [],        // рабочий список: существующие плюс наши, с пометкой gone
  grid: null,       // сетка для поиска соседей
  nextId: 1,
  dirty: false,
  added: 0,
  removed: 0,
};

const WLD_CELL = 32;              // сетка поиска соседей, юнитов

function worldKey(x, z) {
  return Math.floor(z / WLD_CELL) * 100000 + Math.floor(x / WLD_CELL);
}

function worldGridAdd(i) {
  const it = WLD.items[i];
  const k = worldKey(it.x, it.z);
  let list = WLD.grid.get(k);
  if (!list) { list = []; WLD.grid.set(k, list); }
  list.push(i);
}

function worldRebuildGrid() {
  WLD.grid = new Map();
  for (let i = 0; i < WLD.items.length; i++) if (!WLD.items[i].gone) worldGridAdd(i);
}

/** Есть ли природный объект ближе r юнитов к точке. */
function worldCrowded(x, z, r) {
  const c0 = Math.floor((x - r) / WLD_CELL), c1 = Math.floor((x + r) / WLD_CELL);
  const r0 = Math.floor((z - r) / WLD_CELL), r1 = Math.floor((z + r) / WLD_CELL);
  for (let rr = r0; rr <= r1; rr++) {
    for (let cc = c0; cc <= c1; cc++) {
      const list = WLD.grid.get(rr * 100000 + cc);
      if (!list) continue;
      for (const i of list) {
        const it = WLD.items[i];
        if (it.gone) continue;
        if (Math.hypot(it.x - x, it.z - z) < r) return true;
      }
    }
  }
  return false;
}

async function worldLoadForMap(name) {
  WLD.world = null; WLD.items = []; WLD.grid = new Map();
  WLD.dirty = false; WLD.added = 0; WLD.removed = 0; WLD.nextId = 1;
  let buf = null;
  try { buf = await SRC.readMapFile(name, WLD.file); } catch (e) { /* нет файла */ }
  if (buf) {
    try {
      WLD.world = parseWorld(cp1251Decode(buf));
      WLD.items = WLD.world.items.map(it => ({ ...it }));
      WLD.nextId = Math.max(WLD.world.lastId, WLD.world.maxName) + 1;
      worldRebuildGrid();
    } catch (e) {
      WLD.world = null;
      msg('world.xml не разобран: ' + e.message, 'bad');
    }
  }
  worldFillGroups();
  worldInfo();
}

/* Породы природы: свои сверху, чужие ниже — как и у деревьев. Набор карты
   берём оттуда же, откуда его берут тайлы. */
function worldFillGroups() {
  const sel = $('natureGroup');
  if (!sel) return;
  const region = (typeof TIL !== 'undefined' && TIL.region) || 'region1';
  const own = natureGroupsFor(region);
  const ownRegion = own.length ? own[0].region : 'region1';
  const had = sel.value;
  sel.innerHTML = '';
  worldAddGroups(sel, regionTitle(ownRegion) + ' — на карте', own);
  for (const r of ['region1', 'region2', 'region3', 'region4']) {
    if (r === ownRegion) continue;
    worldAddGroups(sel, regionTitle(r), NATURE_GROUPS.filter(g => g.region === r));
  }
  const kept = natureGroupById(had);
  sel.value = kept && kept.region === ownRegion ? had : (own[0] ? own[0].id : '');
}

function worldAddGroups(sel, label, groups) {
  if (!groups.length) return;
  const box = document.createElement('optgroup');
  box.label = label;
  for (const g of groups) {
    const o = document.createElement('option');
    o.value = g.id;
    o.textContent = `${g.title} (${g.items.length})`;
    box.appendChild(o);
  }
  sel.appendChild(box);
}

/** Группа, выбранная в панели. */
function worldCurrentGroup() {
  const sel = $('natureGroup');
  return natureGroupById(sel ? sel.value : '') || NATURE_GROUPS[0];
}

function worldInfo() {
  const el = $('worldinfo');
  if (!el) return;
  if (!WLD.world) { el.textContent = 'world.xml не прочитан'; return; }
  let stones = 0, plants = 0;
  for (const it of WLD.items) {
    if (it.gone) continue;
    if (it.kind === 'plant') plants++; else stones++;
  }
  const bits = [`камней ${stones}, растений ${plants} (было ${WLD.world.items.length})`];
  if (WLD.added || WLD.removed) bits.push(`поставлено ${WLD.added}, убрано ${WLD.removed}`);
  el.textContent = bits.join('\n');
}

/** Снимок для отмены: список объектов целиком, мелкими копиями. */
function touchNature() {
  if (!S.stroke || S.stroke.has('world')) return;
  S.stroke.set('world', {
    items: WLD.items.map(it => ({ ...it })),
    nextId: WLD.nextId, added: WLD.added, removed: WLD.removed,
  });
}

/* Мазок кистью природы.

   Ставим: бросаем в круг столько точек, сколько просит ползунок «Сколько».
   Одна штука ложится ровно в точку клика — так удобно поставить камень
   именно туда, куда целишься. Ctrl убирает всё природное в круге.

   Правила отказа замерены по оригиналу и живут в world.js: не в воде, не
   ближе 12 юнитов к дороге, не ближе шести друг к другу. Уклон не
   ограничиваем: у авторов 16% камней стоят на склоне круче 35°. */
function naturePaint(cr, cc, erase) {
  if (!WLD.world) return null;
  const cell = S.cell;
  const x = cc * cell, z = cr * cell;
  const R = S.brush.radius;

  let touched = 0;
  if (erase) {
    const c0 = Math.floor((x - R) / WLD_CELL), c1 = Math.floor((x + R) / WLD_CELL);
    const r0 = Math.floor((z - R) / WLD_CELL), r1 = Math.floor((z + R) / WLD_CELL);
    for (let rr = r0; rr <= r1; rr++) {
      for (let ccx = c0; ccx <= c1; ccx++) {
        const list = WLD.grid.get(rr * 100000 + ccx);
        if (!list) continue;
        for (const i of list) {
          const it = WLD.items[i];
          if (it.gone || Math.hypot(it.x - x, it.z - z) > R) continue;
          if (!touched) touchNature();
          it.gone = true;
          touched++;
          if (it.src) WLD.removed++; else WLD.added--;
        }
      }
    }
  } else {
    const group = worldCurrentGroup();
    if (!group) return null;
    const count = +($('natureCount') ? $('natureCount').value : 6);
    plantNature({
      x, z, radius: R, count, group, nextId: WLD.nextId, world: S.n * cell,
      /* Высоту, воду и дороги спрашиваем теми же функциями, что и кисть
         деревьев (sceneui.js): мир один, дублировать их незачем. */
      heightAt: sceneHeightAt,
      underWater: sceneUnderWater,
      roadNear: (px, pz) => sceneRoadNear(px, pz, NATURE_ROAD_CLEAR),
      crowded: worldCrowded,
      placed: it => {
        if (!touched) touchNature();
        WLD.items.push(it);
        worldGridAdd(WLD.items.length - 1);
        touched++;
        WLD.added++;
        WLD.nextId = it.id + 1;
      },
    });
  }

  if (!touched) return null;
  WLD.dirty = true;
  worldInfo();
  updatePending();
  const pad = Math.ceil(R / cell) + 2;
  return {
    r0: Math.max(0, Math.floor(cr - pad)), r1: Math.min(S.n - 1, Math.ceil(cr + pad)),
    c0: Math.max(0, Math.floor(cc - pad)), c1: Math.min(S.n - 1, Math.ceil(cc + pad)),
  };
}

/** После отмены сетка соседей устарела. */
function worldInvalidate() {
  worldRebuildGrid();
  worldInfo();
}

/* Показ на холсте. Камни красные, растения синие — чтобы не путались с
   зелёными деревьями. Наши светлее авторских, как и у деревьев.

   Точки собираем в пути и заливаем каждый одним вызовом: природных объектов
   на карте больше тысячи. */
const NATURE_DOT = {
  stone: ['rgba(214, 96, 84, .9)', 'rgba(255, 150, 120, .95)'],
  plant: ['rgba(84, 132, 224, .9)', 'rgba(130, 190, 255, .95)'],
};

function natureOverlay(ctx) {
  if (!WLD.items.length || !S.n) return;
  const { zoom, px, py } = S.view;
  const cell = S.cell, top = S.n - 1;
  const rad = Math.max(1, zoom * 0.5);
  const paths = { stone: [new Path2D(), new Path2D()], plant: [new Path2D(), new Path2D()] };
  let shown = 0;
  for (const it of WLD.items) {
    if (it.gone) continue;
    const sx = px + (it.x / cell) * zoom;
    const sy = py + (top - it.z / cell) * zoom;
    if (sx < -4 || sy < -4 || sx > view.width + 4 || sy > view.height + 4) continue;
    const p = paths[it.kind === 'plant' ? 'plant' : 'stone'][it.src ? 0 : 1];
    p.moveTo(sx + rad, sy);
    p.arc(sx, sy, rad, 0, Math.PI * 2);
    shown++;
  }
  if (!shown) return;
  const onTexture = typeof texPreviewWanted === 'function' && texPreviewWanted();
  for (const kind of ['stone', 'plant']) {
    for (let i = 0; i < 2; i++) {
      ctx.fillStyle = NATURE_DOT[kind][i];
      ctx.fill(paths[kind][i]);
      if (onTexture && rad > 1.2) {
        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(8, 10, 12, .75)';
        ctx.stroke(paths[kind][i]);
      }
    }
  }
}

async function worldSave() {
  if (!WLD.dirty || !WLD.world) return null;
  const text = buildWorld(WLD.world, WLD.items);
  const bytes = cp1251Encode(text);
  const res = await SRC.writeMapFile(S.name, WLD.file, bytes);
  if (!res.verified) throw new Error('world.xml: записанное не совпало с отправленным');
  // перечитываем своё же — дальше правим уже поверх записанного
  WLD.world = parseWorld(text);
  WLD.items = WLD.world.items.map(it => ({ ...it }));
  WLD.nextId = Math.max(WLD.world.lastId, WLD.world.maxName) + 1;
  worldRebuildGrid();
  const added = WLD.added, removed = WLD.removed;
  WLD.added = 0; WLD.removed = 0; WLD.dirty = false;
  worldInfo();
  return `природа → world.xml, поставлено ${added}, убрано ${removed}` +
    (res.backupCreated ? ', бэкап создан' : '');
}

function worldInit() {
  const cnt = $('natureCount');
  if (cnt) {
    const show = () => {
      $('natureCountV').textContent = cnt.value === '1' ? '1 шт.' : cnt.value + ' шт.';
    };
    cnt.addEventListener('input', show);
    show();
  }
}

worldInit();
