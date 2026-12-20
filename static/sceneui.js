'use strict';
/* Деревья в интерфейсе: вкладка «Объекты», кисть, запись dynamicscene.xml.

   Разбор формата и каталог пород — в static/scene.js, здесь работа с
   панелью, холстом и общей кнопкой записи.

   Деревья ставятся настоящие — прототипы из breakableobjects.xml с
   DestroyEffectType "CRASHTREE", те самые, что ломаются от удара машиной.
   Порода выбирается группой, а модель внутри группы кисть берёт случайную:
   у авторов в лесу вперемешку стоят все три. */

const SCN = {
  file: 'dynamicscene.xml',
  scene: null,      // разобранный исходный текст
  trees: [],        // рабочий список: существующие плюс наши, с пометкой gone
  grid: null,       // сетка 32 юнита для поиска соседей
  nextId: 1,        // следующий номер для имени
  dirty: false,
  planted: 0,
  felled: 0,
};

const SCN_CELL = 32;              // сетка поиска соседей, юнитов

function sceneKey(x, z) {
  return (Math.floor(z / SCN_CELL) * 100000 + Math.floor(x / SCN_CELL));
}

function sceneGridAdd(i) {
  const t = SCN.trees[i];
  const k = sceneKey(t.x, t.z);
  let list = SCN.grid.get(k);
  if (!list) { list = []; SCN.grid.set(k, list); }
  list.push(i);
}

function sceneRebuildGrid() {
  SCN.grid = new Map();
  for (let i = 0; i < SCN.trees.length; i++) if (!SCN.trees[i].gone) sceneGridAdd(i);
}

/** Есть ли дерево ближе r юнитов к точке. */
function sceneCrowded(x, z, r) {
  const c0 = Math.floor((x - r) / SCN_CELL), c1 = Math.floor((x + r) / SCN_CELL);
  const r0 = Math.floor((z - r) / SCN_CELL), r1 = Math.floor((z + r) / SCN_CELL);
  for (let rr = r0; rr <= r1; rr++) {
    for (let cc = c0; cc <= c1; cc++) {
      const list = SCN.grid.get(rr * 100000 + cc);
      if (!list) continue;
      for (const i of list) {
        const t = SCN.trees[i];
        if (t.gone) continue;
        if (Math.hypot(t.x - x, t.z - z) < r) return true;
      }
    }
  }
  return false;
}

async function sceneLoadForMap(name) {
  SCN.scene = null; SCN.trees = []; SCN.grid = new Map();
  SCN.dirty = false; SCN.planted = 0; SCN.felled = 0; SCN.nextId = 1;
  let buf = null;
  try { buf = await SRC.readMapFile(name, SCN.file); } catch (e) { /* нет файла */ }
  if (buf) {
    try {
      SCN.scene = parseScene(cp1251Decode(buf));
      SCN.trees = SCN.scene.trees.map(t => ({ ...t }));
      SCN.nextId = SCN.scene.lastId + 1;
      sceneRebuildGrid();
    } catch (e) {
      SCN.scene = null;
      msg('dynamicscene.xml не разобран: ' + e.message, 'bad');
    }
  }
  sceneFillGroups();
  if (typeof TEX !== 'undefined') TEX.dirtyAlbedo = true;
  sceneInfo();
}

/* Породы: в списке все, набор карты — сверху и выбран по умолчанию.

   Запрещать чужие наборы незачем — движок берёт прототип по имени, и пальма
   в region1 встанет ровно так же, как дуб; сухие деревья region2 и вовсе
   уместны почти везде. Что уместно на карте, решает автор, а не редактор.

   Список перестраивается только при открытии карты и при смене набора тайлов
   — тогда выбор и возвращается к набору карты. Пока набор тот же, осознанно
   выбранная чужая порода держится. */
function sceneFillGroups() {
  const sel = $('treeGroup');
  if (!sel) return;
  const region = (typeof TIL !== 'undefined' && TIL.region) || 'region1';
  const own = treeGroupsFor(region);
  const ownRegion = own.length ? own[0].region : 'region1';
  const had = sel.value;
  sel.innerHTML = '';
  sceneAddGroups(sel, regionTitle(ownRegion) + ' — на карте', own);
  for (const r of ['region1', 'region2', 'region3', 'region4']) {
    if (r === ownRegion) continue;
    sceneAddGroups(sel, regionTitle(r), TREE_GROUPS.filter(g => g.region === r));
  }
  const kept = treeGroupById(had);
  sel.value = kept && kept.region === ownRegion ? had : (own[0] ? own[0].id : '');
}

function sceneAddGroups(sel, label, groups) {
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

function sceneInfo() {
  const el = $('sceneinfo');
  if (!el) return;
  if (!SCN.scene) { el.textContent = 'сцена не прочитана'; return; }
  let live = 0;
  for (const t of SCN.trees) if (!t.gone) live++;
  const bits = [`деревьев в сцене ${live} (было ${SCN.scene.trees.length})`];
  if (SCN.planted || SCN.felled) {
    bits.push(`посажено ${SCN.planted}, срублено ${SCN.felled}`);
  }
  el.textContent = bits.join('\n');
}

/** Уклон рельефа в мировой точке, в градусах. */
function sceneSlopeAt(x, z) {
  const n = S.n, cell = S.cell;
  const c = Math.max(1, Math.min(n - 2, Math.round(x / cell)));
  const r = Math.max(1, Math.min(n - 2, Math.round(z / cell)));
  const gx = (S.h[r * n + c + 1] - S.h[r * n + c - 1]) / (2 * cell);
  const gz = (S.h[(r + 1) * n + c] - S.h[(r - 1) * n + c]) / (2 * cell);
  return Math.atan(Math.hypot(gx, gz)) * 180 / Math.PI;
}

/** Высота рельефа в мировой точке — билинейно, как её берут авторы. */
function sceneHeightAt(x, z) {
  const n = S.n, cell = S.cell;
  const cx = Math.min(Math.max(x / cell, 0), n - 1.001);
  const cz = Math.min(Math.max(z / cell, 0), n - 1.001);
  const c0 = cx | 0, r0 = cz | 0, fc = cx - c0, fr = cz - r0;
  const c1 = Math.min(c0 + 1, n - 1), r1 = Math.min(r0 + 1, n - 1);
  return S.h[r0 * n + c0] * (1 - fr) * (1 - fc) + S.h[r0 * n + c1] * (1 - fr) * fc
       + S.h[r1 * n + c0] * fr * (1 - fc) + S.h[r1 * n + c1] * fr * fc;
}

/* Расстояние до ближайшей дороги. Отрезков на карте пара тысяч, а точек за
   мазок десятки — перебор дешевле любого индекса. Обрывы (AsCliff) дорогами
   не считаются: вдоль них деревья у авторов стоят. */
function sceneRoadNear(x, z, limit) {
  if (typeof ROA === 'undefined' || !ROA.net) return false;
  const lim2 = limit * limit;
  for (const [i, j] of ROA.net.links) {
    const a = ROA.net.nodes[i], b = ROA.net.nodes[j];
    if (a.cliff || b.cliff) continue;
    if (Math.min(a.x, b.x) - limit > x || Math.max(a.x, b.x) + limit < x) continue;
    if (Math.min(a.z, b.z) - limit > z || Math.max(a.z, b.z) + limit < z) continue;
    const vx = b.x - a.x, vz = b.z - a.z;
    const len2 = vx * vx + vz * vz;
    let t = len2 > 0 ? ((x - a.x) * vx + (z - a.z) * vz) / len2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const dx = x - (a.x + vx * t), dz = z - (a.z + vz * t);
    if (dx * dx + dz * dz < lim2) return true;
  }
  return false;
}

/** Стоит ли тут вода: тайл воды выше рельефа в этой точке. */
function sceneUnderWater(x, z, y) {
  if (!S.w || !S.wn) return false;
  const r = Math.min(S.wn - 1, Math.floor(z / SCN_CELL));
  const c = Math.min(S.wn - 1, Math.floor(x / SCN_CELL));
  if (r < 0 || c < 0) return false;
  return S.w[r * S.wn + c] * WATER_QUANT > y;
}

/** Снимок для отмены: список деревьев целиком, мелкими копиями. */
function touchTrees() {
  if (!S.stroke || S.stroke.has('scene')) return;
  S.stroke.set('scene', {
    trees: SCN.trees.map(t => ({ ...t })),
    nextId: SCN.nextId, planted: SCN.planted, felled: SCN.felled,
  });
}

/* Мазок кистью деревьев.

   Сажаем: бросаем точки в круг, каждую проверяем — не ближе шага к другому
   дереву, не в воде, не на дороге, не на круче. Стираем (Ctrl): помечаем
   срубленными все деревья в круге.

   Возвращает прямоугольник в ячейках рельефа — чтобы холст перерисовал этот
   кусок, как после любой другой кисти. */
function treePaint(cr, cc, erase) {
  if (!SCN.scene) return null;
  const cell = S.cell;
  const x = cc * cell, z = cr * cell;
  const R = S.brush.radius;
  const step = +($('treeStep') ? $('treeStep').value : 15);

  let touched = 0;
  if (erase) {
    const c0 = Math.floor((x - R) / SCN_CELL), c1 = Math.floor((x + R) / SCN_CELL);
    const r0 = Math.floor((z - R) / SCN_CELL), r1 = Math.floor((z + R) / SCN_CELL);
    for (let rr = r0; rr <= r1; rr++) {
      for (let ccx = c0; ccx <= c1; ccx++) {
        const list = SCN.grid.get(rr * 100000 + ccx);
        if (!list) continue;
        for (const i of list) {
          const t = SCN.trees[i];
          if (t.gone || Math.hypot(t.x - x, t.z - z) > R) continue;
          if (!touched) touchTrees();
          t.gone = true;
          touched++;
          if (t.src) SCN.felled++; else SCN.planted--;
        }
      }
    }
  } else {
    const group = treeGroupById($('treeGroup') ? $('treeGroup').value : 'dub');
    if (!group) return null;
    /* Правила посадки живут в scene.js — там их можно прогнать в node.
       Отсюда только всё, что кисть знает о мире. */
    plantTrees({
      x, z, radius: R, step, group, nextId: SCN.nextId, world: S.n * cell,
      heightAt: sceneHeightAt,
      slopeAt: sceneSlopeAt,
      underWater: sceneUnderWater,
      roadNear: (px, pz) => sceneRoadNear(px, pz, SCENE_ROAD_CLEAR),
      crowded: sceneCrowded,
      planted: t => {
        if (!touched) touchTrees();
        SCN.trees.push(t);
        sceneGridAdd(SCN.trees.length - 1);
        touched++;
        SCN.planted++;
        SCN.nextId = t.id + 1;
      },
    });
  }

  if (!touched) return null;
  SCN.dirty = true;
  // деревья кладут тень в покрытие — оно устарело
  if (typeof TEX !== 'undefined') TEX.dirtyAlbedo = true;
  sceneInfo();
  updatePending();
  const pad = Math.ceil(R / cell) + 2;
  return {
    r0: Math.max(0, Math.floor(cr - pad)), r1: Math.min(S.n - 1, Math.ceil(cr + pad)),
    c0: Math.max(0, Math.floor(cc - pad)), c1: Math.min(S.n - 1, Math.ceil(cc + pad)),
  };
}

/** После отмены сетка соседей устарела — и тень под деревьями тоже. */
function sceneInvalidate() {
  sceneRebuildGrid();
  if (typeof TEX !== 'undefined') TEX.dirtyAlbedo = true;
  sceneInfo();
}

/* Показ на холсте. Дерево — точка; наши посадки светлее, чтобы видеть, что
   именно ты добавил. Рисуем только на вкладке объектов.

   Точки собираем в два пути и заливаем каждый одним вызовом: в r1m3 деревьев
   восемь тысяч, и заливка по одной заметна на глаз.

   Поверх превью текстуры точки ещё и обводим тёмным: зелёная точка на
   зелёной траве иначе сливается, а вся суть показа текстуры в том, чтобы
   видеть, на что ты ставишь дерево. */
function treeOverlay(ctx) {
  if (!SCN.trees.length || !S.n) return;
  const { zoom, px, py } = S.view;
  const cell = S.cell, top = S.n - 1;
  const rad = Math.max(1, zoom * 0.5);
  const was = new Path2D(), mine = new Path2D();
  let shown = 0;
  for (const t of SCN.trees) {
    if (t.gone) continue;
    const sx = px + (t.x / cell) * zoom;
    const sy = py + (top - t.z / cell) * zoom;
    if (sx < -4 || sy < -4 || sx > view.width + 4 || sy > view.height + 4) continue;
    const p = t.src ? was : mine;
    p.moveTo(sx + rad, sy);
    p.arc(sx, sy, rad, 0, Math.PI * 2);
    shown++;
  }
  if (!shown) return;
  ctx.fillStyle = 'rgba(90, 190, 96, .9)';
  ctx.fill(was);
  ctx.fillStyle = 'rgba(150, 245, 120, .95)';
  ctx.fill(mine);
  if (rad > 1.2 && typeof texPreviewWanted === 'function' && texPreviewWanted()) {
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(8, 10, 12, .75)';
    ctx.stroke(was);
    ctx.stroke(mine);
  }
}

async function sceneSave() {
  if (!SCN.dirty || !SCN.scene) return null;
  const text = buildScene(SCN.scene, SCN.trees);
  const bytes = cp1251Encode(text);
  const res = await SRC.writeMapFile(S.name, SCN.file, bytes);
  if (!res.verified) throw new Error('dynamicscene.xml: записанное не совпало с отправленным');
  // перечитываем своё же — дальше правим уже поверх записанного
  SCN.scene = parseScene(text);
  SCN.trees = SCN.scene.trees.map(t => ({ ...t }));
  SCN.nextId = SCN.scene.lastId + 1;
  sceneRebuildGrid();
  const planted = SCN.planted, felled = SCN.felled;
  SCN.planted = 0; SCN.felled = 0; SCN.dirty = false;
  sceneInfo();
  return `объекты → dynamicscene.xml, посажено ${planted}, срублено ${felled}` +
    (res.backupCreated ? ', бэкап создан' : '');
}

function sceneInit() {
  const step = $('treeStep');
  if (step) {
    const show = () => { $('treeStepV').textContent = step.value + ' юн.'; };
    step.addEventListener('input', show);
    show();
  }
}

sceneInit();
