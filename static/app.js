'use strict';
/* vibemapper — редактор рельефа и воды для HTA / Ex Machina.
   Форматы и калибровка кистей: FORMAT.md рядом с исходниками. */

// ---------------------------------------------------------------- состояние

const WATER_TILE = 4;   // ячеек рельефа в одном тайле воды

const S = {
  name: null, meta: null,
  n: 0, cell: 8,
  h: null,            // Float32Array n*n, строка = z, столбец = x
  w: null,            // Uint16Array wn*wn, высота воды в квантах 0.12
  wn: 0,
  wMinima: null,      // минимумы рельефа по тайлам, считаются на мазок кистью воды
  lo: 0, hi: 1,       // диапазон для гипсометрии
  dirtyHeights: false, dirtyWater: false,
  view: { zoom: 1, px: 0, py: 0 },   // px/py — смещение в экранных пикселях
  brush: {
    tool: 'raise', radius: 120, strength: 35, hardness: 55,
    detail: 45, seed: (Math.random() * 1e9) | 0,
    roadWidth: 16, maxGrade: 7, verge: 32, embank: 2,
  },
  tiles: null,         // карта тайлов { side, base, palette, cells }
  dirtyTiles: false,
  tilesMismatch: false,
  /* Прибой: { file, old, lines, dirty }. lines — ломаные, которые сейчас на
     карте и уйдут в файл; правятся кликом по водоёму, а не пересчитываются
     по всей воде при записи. */
  shore: null,
  tab: 'relief',       // вкладка панели, она же режим холста
  viewMode: 'relief',  // relief | tiles | roads | texture
  road: null,          // ломаная строящейся дороги, точки в координатах ячеек
  layers: { water: true, contours: false, slope: false },
  undo: [], redo: [],
  stroke: null,
};

const WATER_QUANT = 0.12;
const TILE = 64;                    // тайл снапшота для undo
const MAX_UNDO = 40;

const $ = id => document.getElementById(id);

/* Модификатор «наоборот»: опустить вместо поднять, стереть вместо налить.

   Был Alt, стал Ctrl. Причина внешняя: в браузере Alt отдаёт фокус строке
   меню, и после мазка окно перехватывает клавиатуру. Alt продолжает
   работать — привычка есть привычка, — но в подсказках теперь Ctrl. */
const inverted = e => e.ctrlKey || e.altKey;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

// ------------------------------------------------------------------ палитра

const STOPS = [
  [0.00, 62, 88, 70], [0.18, 99, 125, 77], [0.38, 152, 160, 98],
  [0.55, 178, 152, 106], [0.72, 160, 130, 112], [0.86, 180, 174, 170],
  [1.00, 248, 248, 250],
];
const RAMP = new Uint8Array(256 * 3);
(function buildRamp() {
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let k = 0;
    while (k < STOPS.length - 2 && t > STOPS[k + 1][0]) k++;
    const a = STOPS[k], b = STOPS[k + 1];
    const f = (t - a[0]) / (b[0] - a[0] || 1);
    RAMP[i * 3] = a[1] + (b[1] - a[1]) * f;
    RAMP[i * 3 + 1] = a[2] + (b[2] - a[2]) * f;
    RAMP[i * 3 + 2] = a[3] + (b[3] - a[3]) * f;
  }
})();

// ----------------------------------------------------------------- отрисовка

let buf = null, bufCtx = null, img = null;
let SAVING = false;              // идёт запись, кнопку трогать нельзя

function initBuffer() {
  buf = document.createElement('canvas');
  buf.width = S.n; buf.height = S.n;
  bufCtx = buf.getContext('2d', { willReadFrequently: true });
  img = bufCtx.createImageData(S.n, S.n);
  renderRect(0, 0, S.n - 1, S.n - 1);
}

function recomputeRange() {
  let lo = Infinity, hi = -Infinity;
  const h = S.h;
  for (let i = 0; i < h.length; i++) { const v = h[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
  S.lo = lo; S.hi = hi > lo ? hi : lo + 1;
}

// Два источника света: основной с северо-запада, слабая подсветка с юго-востока,
// чтобы тени не превращались в чёрные дыры.
const L1 = lightVec(315, 45), L2 = lightVec(135, 60);
function lightVec(azDeg, altDeg) {
  const a = azDeg * Math.PI / 180, e = altDeg * Math.PI / 180;
  return [Math.cos(e) * Math.sin(a), Math.cos(e) * Math.cos(a), Math.sin(e)];
}

/* Перерисовывает прямоугольник в координатах ячеек.
   По вертикали переворачиваем: строка массива это Z, а +Z — север,
   поэтому север должен оказаться сверху. */
function renderRect(x0, y0, x1, y1) {
  const n = S.n, h = S.h, d = img.data, cell = S.cell;
  if (S.viewMode === 'tiles' && S.tiles && typeof tileRenderRect === 'function') {
    x0 = clamp(x0, 0, n - 1); x1 = clamp(x1, 0, n - 1);
    y0 = clamp(y0, 0, n - 1); y1 = clamp(y1, 0, n - 1);
    tileRenderRect(img, x0, y0, x1, y1);
    bufCtx.putImageData(img, 0, 0, x0, n - 1 - y1, x1 - x0 + 1, y1 - y0 + 1);
    return;
  }
  const span = S.hi - S.lo;
  x0 = clamp(x0, 0, n - 1); x1 = clamp(x1, 0, n - 1);
  y0 = clamp(y0, 0, n - 1); y1 = clamp(y1, 0, n - 1);
  const showW = S.layers.water, showC = S.layers.contours, showS = S.layers.slope;

  for (let r = y0; r <= y1; r++) {
    const rN = r > 0 ? r - 1 : r, rP = r < n - 1 ? r + 1 : r;
    const dy = (rP - rN) * cell;
    const outRow = (n - 1 - r) * n;
    for (let c = x0; c <= x1; c++) {
      const i = r * n + c;
      const cN = c > 0 ? c - 1 : c, cP = c < n - 1 ? c + 1 : c;
      const dx = (cP - cN) * cell;
      const gx = (h[r * n + cP] - h[r * n + cN]) / dx;
      const gy = (h[rP * n + c] - h[rN * n + c]) / dy;

      // нормаль (-gx, -gy, 1), нормированная
      const inv = 1 / Math.sqrt(gx * gx + gy * gy + 1);
      const nx = -gx * inv, ny = -gy * inv, nz = inv;
      let sh = 0.72 * Math.max(0, nx * L1[0] + ny * L1[1] + nz * L1[2])
             + 0.28 * Math.max(0, nx * L2[0] + ny * L2[1] + nz * L2[2]);
      sh = 0.32 + 0.82 * sh;

      const t = clamp((h[i] - S.lo) / span, 0, 1);
      const ri = (t * 255) | 0;
      let R = RAMP[ri * 3] * sh, G = RAMP[ri * 3 + 1] * sh, B = RAMP[ri * 3 + 2] * sh;

      if (showS) {
        const slope = Math.atan(Math.hypot(gx, gy)) * 180 / Math.PI;
        if (slope >= 30) { R = R * .62 + 206 * .38; G = G * .62 + 78 * .38; B = B * .62 + 64 * .38; }
        else if (slope >= 18) { R = R * .80 + 226 * .20; G = G * .80 + 178 * .20; B = B * .80 + 74 * .20; }
      }

      let isWater = false;
      if (showW) {
        /* Синим красим ячейку, а не весь тайл: тайл воды 32 юнита против 8
           у рельефа, и по тайлам берег вышел бы лесенкой в четыре ячейки.
           Заодно не видно полосы запаса под берегом — она в файле есть, но
           грунт там выше воды, и в игре её тоже не видно. */
        const wv = S.w[(r >> 2) * S.wn + (c >> 2)];
        if (wv && wv * WATER_QUANT > h[i]) {
          isWater = true;
          const wl = wv * WATER_QUANT;
          const dep = clamp((wl - h[i]) / 25, 0.15, 1);
          R = 46 * (0.55 + 0.45 * sh) * (1 - 0.35 * dep) + 120 * 0.25 * (1 - dep);
          G = 86 * (0.55 + 0.45 * sh) * (1 - 0.35 * dep) + 170 * 0.25 * (1 - dep);
          B = 126 * (0.55 + 0.45 * sh) * (1 - 0.35 * dep) + 200 * 0.25 * (1 - dep);
        }
      }

      if (showC && !isWater) {
        const f = h[i] / 20;
        if (Math.abs((f - Math.floor(f)) - 0.5) > 0.46) { R *= .62; G *= .62; B *= .62; }
      }

      const o = (outRow + c) * 4;
      d[o] = R; d[o + 1] = G; d[o + 2] = B; d[o + 3] = 255;
    }
  }
  bufCtx.putImageData(img, 0, 0, x0, n - 1 - y1, x1 - x0 + 1, y1 - y0 + 1);
}

// ------------------------------------------------------------------- камера

const view = $('view');
const vctx = view.getContext('2d');
let cursor = null;

function fitView() {
  const w = view.width, h = view.height;
  S.view.zoom = Math.min(w, h) / S.n * 0.94;
  S.view.px = (w - S.n * S.view.zoom) / 2;
  S.view.py = (h - S.n * S.view.zoom) / 2;
}

function resize() {
  const r = view.parentElement.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  view.width = Math.round(r.width * dpr);
  view.height = Math.round(r.height * dpr);
  view.style.width = r.width + 'px';
  view.style.height = r.height + 'px';
}

function draw() {
  if (!buf) return;
  const { zoom, px, py } = S.view;
  vctx.setTransform(1, 0, 0, 1, 0, 0);
  vctx.fillStyle = '#0d0e11';
  vctx.fillRect(0, 0, view.width, view.height);
  /* Три режима холста: рельеф, тайлы, текстура. Тайлы и текстура рисуются
     каждый по-своему, поэтому переключатель здесь, а не внутри renderRect. */
  /* Текстура вместо рельефа: на своей вкладке всегда, на вкладке объектов
     по галочке. Решает texPreviewWanted — она же решает, считать ли превью. */
  const texMode = typeof texPreviewWanted === 'function' && texPreviewWanted() &&
    typeof texDrawOverlay === 'function' && texDrawOverlay(vctx);
  if (!texMode) {
    vctx.imageSmoothingEnabled = zoom < 2 && S.viewMode !== 'tiles';
    vctx.drawImage(buf, px, py, S.n * zoom, S.n * zoom);
  }

  if (S.viewMode === 'roads' && typeof roadNetOverlay === 'function') roadNetOverlay(vctx);
  if (S.viewMode === 'tiles' && typeof grassOverlay === 'function') grassOverlay(vctx);
  if (S.viewMode === 'objects') {
    // дороги бледной подложкой: они видны и на чужой вкладке
    if (typeof roadGhostOverlay === 'function') {
      roadGhostOverlay(vctx, typeof SCENE_ROAD_CLEAR === 'number' ? SCENE_ROAD_CLEAR : 0);
    }
    if (typeof natureOverlay === 'function') natureOverlay(vctx);
    if (typeof treeOverlay === 'function') treeOverlay(vctx);
  }
  drawRoadOverlay();
  /* Прибой поверх всего в режиме рельефа: он и есть кромка нарисованной
     воды, и со снятым слоем воды смотреть на него не на что — кроме случая,
     когда в руках сама кисть прибоя: класть невидимое нельзя. */
  if (S.viewMode === 'relief' && (S.layers.water || S.brush.tool === 'shore')) {
    shoreOverlay(vctx);
  }

  if (cursor && S.brush.tool !== 'road' && S.brush.tool !== 'shore') {
    const rpx = (S.brush.radius / S.cell) * zoom;
    vctx.beginPath();
    vctx.arc(cursor.sx, cursor.sy, rpx, 0, Math.PI * 2);
    vctx.strokeStyle = 'rgba(255,255,255,.85)'; vctx.lineWidth = 1.5; vctx.stroke();
    vctx.beginPath();
    vctx.arc(cursor.sx, cursor.sy, rpx * (0.25 + 0.6 * S.brush.hardness / 100), 0, Math.PI * 2);
    vctx.strokeStyle = 'rgba(255,255,255,.28)'; vctx.lineWidth = 1; vctx.stroke();
  }
}

// экран -> ячейка (с учётом переворота по вертикали)
function screenToCell(sx, sy) {
  const { zoom, px, py } = S.view;
  const cx = (sx - px) / zoom;
  const cy = (sy - py) / zoom;
  return { c: cx, r: S.n - 1 - cy };
}

// -------------------------------------------------------------- undo/redo

function strokeBegin() { S.stroke = new Map(); }

function touchTile(r, c) {
  if (!S.stroke) return;
  const tr = r >> 6, tc = c >> 6, key = tr * 4096 + tc;
  if (S.stroke.has(key)) return;
  const n = S.n, r0 = tr * TILE, c0 = tc * TILE;
  const rows = Math.min(TILE, n - r0), cols = Math.min(TILE, n - c0);
  const snap = new Float32Array(rows * cols);
  for (let i = 0; i < rows; i++)
    snap.set(S.h.subarray((r0 + i) * n + c0, (r0 + i) * n + c0 + cols), i * cols);
  S.stroke.set(key, { r0, c0, rows, cols, data: snap });
}

/* Снимок воды для отмены.

   Вода лежит в сетке вчетверо мельче рельефа: 128x128 или 256x256 значений
   uint16, то есть 32 или 128 КБ. Копировать её целиком раз на мазок дешевле,
   чем городить потайловые снимки, как для высот. */
function touchWater() {
  if (!S.stroke || S.stroke.has('water')) return;
  S.stroke.set('water', { water: S.w.slice() });
}

/* Снимок тайлов для отмены.

   Как и вода, тайлы лежат в сетке вчетверо мельче рельефа: 128x128 или
   256x256 значений uint32, то есть 64 или 256 КБ на мазок. Потайловые
   снимки тут не нужны — палитра тоже меняется, и хранить её кусками
   было бы сложнее, чем целиком. */
function touchTiles() {
  if (!S.stroke || S.stroke.has('tiles') || !S.tiles) return;
  S.stroke.set('tiles', { tiles: S.tiles.cells.slice(), palette: S.tiles.palette.slice() });
}

/* Снимок прибоя для отмены.

   Ломаные — обычные массивы точек, всего их тысячи, и копия всего списка
   стоит доли миллисекунды. Клик по водоёму меняет сразу всю его кромку,
   так что дробить снимок не на что. */
function touchShore() {
  if (!S.stroke || S.stroke.has('shore') || !S.shore) return;
  S.stroke.set('shore', { lines: S.shore.lines, dirty: S.shore.dirty });
}

/* Снимок дорог для отмены.

   Узлов на карте тысячи, но это простые объекты по десятку полей, и копия
   всего списка стоит доли миллисекунды. Возиться с потайловыми снимками,
   как для высот, тут не за чем: правка дороги всегда меняет сразу цепочку. */
function touchRoads() {
  if (!S.stroke || S.stroke.has('roads') || typeof ROA === 'undefined' || !ROA.net) return;
  S.stroke.set('roads', { roads: ROA.net.nodes.map(n => ({ ...n })) });
}

function strokeEnd() {
  if (!S.stroke || S.stroke.size === 0) { S.stroke = null; return; }
  S.undo.push(S.stroke);
  if (S.undo.length > MAX_UNDO) S.undo.shift();
  S.redo.length = 0;
  S.stroke = null;
  updateButtons();
}

function applySnapshot(entry) {
  const n = S.n, inverse = new Map();
  for (const [key, t] of entry) {
    if (key === 'water') {
      inverse.set('water', { water: S.w.slice() });
      S.w.set(t.water);
      S.dirtyWater = true;
      updateLegend();
      continue;
    }
    if (key === 'shore') {
      inverse.set('shore', { lines: S.shore.lines, dirty: S.shore.dirty });
      S.shore.lines = t.lines;
      S.shore.dirty = t.dirty;
      shoreInfo();
      continue;
    }
    if (key === 'roads') {
      inverse.set('roads', { roads: ROA.net.nodes.map(n => ({ ...n })) });
      ROA.net = roadIndex(t.roads.map(n => ({ ...n })), ROA.net.eol);
      ROA.dirty = true;
      ROA.sel = null;
      if (typeof roadTouched === 'function') roadTouched();
      if (typeof roadRefreshInfo === 'function') roadRefreshInfo();
      continue;
    }
    if (key === 'scene') {
      inverse.set('scene', {
        trees: SCN.trees.map(x => ({ ...x })),
        nextId: SCN.nextId, planted: SCN.planted, felled: SCN.felled,
      });
      SCN.trees = t.trees.map(x => ({ ...x }));
      SCN.nextId = t.nextId; SCN.planted = t.planted; SCN.felled = t.felled;
      SCN.dirty = true;
      if (typeof sceneInvalidate === 'function') sceneInvalidate();
      if (typeof TEX !== 'undefined') TEX.dirtyAlbedo = true;
      continue;
    }
    if (key === 'world') {
      inverse.set('world', {
        items: WLD.items.map(x => ({ ...x })),
        nextId: WLD.nextId, added: WLD.added, removed: WLD.removed,
      });
      WLD.items = t.items.map(x => ({ ...x }));
      WLD.nextId = t.nextId; WLD.added = t.added; WLD.removed = t.removed;
      WLD.dirty = true;
      if (typeof worldInvalidate === 'function') worldInvalidate();
      continue;
    }
    if (key === 'tiles') {
      inverse.set('tiles', { tiles: S.tiles.cells.slice(), palette: S.tiles.palette.slice() });
      S.tiles.cells = t.tiles.slice();
      S.tiles.palette = t.palette.slice();
      S.dirtyTiles = true;
      if (typeof tileInvalidate === 'function') tileInvalidate();
      continue;
    }
    const cur = new Float32Array(t.rows * t.cols);
    for (let i = 0; i < t.rows; i++)
      cur.set(S.h.subarray((t.r0 + i) * n + t.c0, (t.r0 + i) * n + t.c0 + t.cols), i * t.cols);
    inverse.set(key, { r0: t.r0, c0: t.c0, rows: t.rows, cols: t.cols, data: cur });
    for (let i = 0; i < t.rows; i++)
      S.h.set(t.data.subarray(i * t.cols, (i + 1) * t.cols), (t.r0 + i) * n + t.c0);
  }
  recomputeRange();
  renderRect(0, 0, S.n - 1, S.n - 1);
  draw();
  return inverse;
}

function doUndo() {
  if (!S.undo.length) return;
  S.redo.push(applySnapshot(S.undo.pop()));
  S.dirtyHeights = true; updateButtons();
}
function doRedo() {
  if (!S.redo.length) return;
  S.undo.push(applySnapshot(S.redo.pop()));
  S.dirtyHeights = true; updateButtons();
}

// ------------------------------------------------------------------ кисти

function falloff(d, R, hardness) {
  if (d >= R) return 0;
  const t = 1 - d / R;
  const e = 3.0 - 2.85 * (hardness / 100);
  return Math.pow(t, e);
}

function dab(cr, cc, invert) {
  const n = S.n, R = S.brush.radius / S.cell;
  const st = S.brush.strength, hard = S.brush.hardness, tool = S.brush.tool;

  /* Кисть воды работает по своей сетке — вчетверо мельче рельефа.
     Минимумы рельефа по тайлам считаются один раз на мазок в pointerdown. */
  if (tool === 'tiles') {
    if (!S.tiles) return null;
    touchTiles();
    const rect = tilePaint(cr, cc, S.brush.radius / S.cell, invert);
    if (!rect) return null;
    // текстура красится по тайлам, поэтому её превью устарело
    if (typeof TEX !== 'undefined') TEX.dirtyAlbedo = true;
    return rect;
  }

  if (tool === 'trees') {
    if (typeof treePaint !== 'function') return null;
    return treePaint(cr, cc, invert);
  }

  if (tool === 'nature') {
    if (typeof naturePaint !== 'function') return null;
    return naturePaint(cr, cc, invert);
  }

  if (tool === 'water') {
    touchWater();
    const rt = S.brush.radius / (S.cell * WATER_TILE);
    const level = +$('wlevel').value;
    const changed = paintWater(
      S.w, S.wMinima, S.wn, cr / WATER_TILE, cc / WATER_TILE, rt, level, invert);
    if (!changed) return null;
    S.dirtyWater = true;
    updateLegend();
    const pad = Math.ceil(rt) * WATER_TILE + WATER_TILE;
    return {
      r0: Math.max(0, Math.floor(cr - pad)), r1: Math.min(n - 1, Math.ceil(cr + pad)),
      c0: Math.max(0, Math.floor(cc - pad)), c1: Math.min(n - 1, Math.ceil(cc + pad)),
    };
  }
  const r0 = Math.max(0, Math.floor(cr - R)), r1 = Math.min(n - 1, Math.ceil(cr + R));
  const c0 = Math.max(0, Math.floor(cc - R)), c1 = Math.min(n - 1, Math.ceil(cc + R));
  if (r1 < r0 || c1 < c0) return null;

  // снапшот для undo берём по тайлам, а не по каждой ячейке
  for (let tr = r0 >> 6; tr <= (r1 >> 6); tr++)
    for (let tc = c0 >> 6; tc <= (c1 >> 6); tc++) touchTile(tr << 6, tc << 6);

  const sign = invert ? -1 : 1;

  if (tool === 'raise') {
    const amp = st * 0.06 * sign;
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const f = falloff(Math.hypot(c - cc, r - cr), R, hard);
      if (f > 0) S.h[r * n + c] = clamp(S.h[r * n + c] + amp * f, 0, 2500);
    }
  } else if (tool === 'smooth') {
    const amt = st / 100 * 0.5;
    const src = new Float32Array((r1 - r0 + 1) * (c1 - c0 + 1));
    const W = c1 - c0 + 1;
    for (let r = r0; r <= r1; r++)
      src.set(S.h.subarray(r * n + c0, r * n + c1 + 1), (r - r0) * W);
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const f = falloff(Math.hypot(c - cc, r - cr), R, hard);
      if (f <= 0) continue;
      let sum = 0, cnt = 0;
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        const rr = r + dr - r0, ccx = c + dc - c0;
        if (rr < 0 || ccx < 0 || rr > r1 - r0 || ccx > c1 - c0) continue;
        sum += src[rr * W + ccx]; cnt++;
      }
      const avg = sum / cnt;
      S.h[r * n + c] += (avg - S.h[r * n + c]) * amt * f;
    }
  } else if (tool === 'flatten') {
    const target = S.strokeTarget;
    const amt = st / 100 * 0.5;
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const f = falloff(Math.hypot(c - cc, r - cr), R, hard);
      if (f > 0) S.h[r * n + c] += (target - S.h[r * n + c]) * amt * f;
    }
  } else {
    // умные кисти живут в brushes.js
    const opts = {
      radius: S.brush.radius, strength: st, hardness: hard,
      detail: S.brush.detail, invert, seed: S.brush.seed,
      target: S.strokeTarget, level: +$('wlevel').value,
    };
    let rect = null;
    if (tool === 'hill') rect = brushHill(S.h, n, cr, cc, opts);
    else if (tool === 'pad') rect = brushPad(S.h, n, cr, cc, opts);
    else if (tool === 'basin') rect = brushBasin(S.h, n, cr, cc, opts);
    if (!rect) return null;
    S.dirtyHeights = true;
    return rect;
  }

  S.dirtyHeights = true;
  return { r0, c0, r1, c1 };
}

/* Вода рисуется кистью, а не генерируется на всю карту.

   Заливка одним уровнем по всей карте выглядела логично, но на практике
   бесполезна: озёра и реки в игре лежат на разных высотах и в конкретных
   местах, а не всюду, где рельеф ниже общего уровня. Алгоритм заливки
   остался в water.js — им проверяется разбор формата (tools/check_water.js),
   и он же документирует, как вода устроена в оригинальных картах. */

// -------------------------------------------------------------------- UI

/* [id, подпись, подсказка, какие ползунки показывать] */
const TOOLS = [
  ['raise', 'Поднять', 'Плавно поднимает рельеф. Ctrl — опускает.', []],
  ['smooth', 'Сгладить', 'Усредняет рельеф под кистью.', []],
  ['flatten', 'Выровнять', 'Тянет к высоте точки, где начат мазок.', []],
  ['hill', 'Холм', 'Поднимает холм с неровными склонами.', ['detail']],
  ['pad', 'Площадка', 'Ровный пятак под поселение. Высота берётся из точки клика.', []],
  ['basin', 'Водоём', 'Продавливает ложе ниже уровня воды с пологим берегом.', ['wlevel']],
  ['water', 'Вода', 'Рисует воду там, где рельеф ниже уровня. Ctrl — стирает.', ['wlevel']],
  ['shore', 'Прибой', 'Клик по водоёму — пенная полоса по его кромке. Ctrl — снять.', ['shore']],
  ['road', 'Дорога', 'Отметьте точки на карте. Enter строит дорогу, Esc отменяет.', ['road']],
  ['tiles', 'Тайлы', 'Красит покрытие выбранной группой. Ctrl — возвращает землю.', ['tiles']],
  ['trees', 'Деревья', 'Сажает деревья выбранной породы. Ctrl — рубит.', ['trees']],
  ['nature', 'Камни и растения', 'Расставляет выбранные объекты. Ctrl убирает их.', ['nature']],
];

const TOOLINFO = Object.fromEntries(TOOLS.map(t => [t[0], { hint: t[2], params: t[3] }]));

/* Какие инструменты живут на какой вкладке. Где он ровно один, выбирать не
   из чего: сетка кнопок прячется, а инструмент включается сам. */
const TAB_TOOLS = {
  relief: ['raise', 'smooth', 'flatten', 'hill', 'pad'],
  roads: ['road'],
  /* Вода отдельной вкладкой: три её кисти — одна работа в три приёма.
     «Водоём» продавливает ложе, «Вода» его заливает, «Прибой» обводит
     получившуюся кромку. «Водоём» правит рельеф, а не воду, но без него
     заливать нечего, и на вкладке рельефа он стоял не к месту. */
  water: ['basin', 'water', 'shore'],
  tiles: ['tiles'],
  objects: ['trees', 'nature'],
};
const TOOL_LABEL = {
  tiles: 'Кисть покрытия', road: 'Трасса дороги',
  trees: 'Кисть деревьев', nature: 'Кисть природы',
};

function buildTools() {
  const box = $('tools');
  box.innerHTML = '';
  /* На вкладке тайлов инструмент ровно один, выбирать не из чего: сетку
     прячем целиком, чтобы не занимала место кнопкой, которая и так нажата. */
  const list = TAB_TOOLS[S.tab] || TAB_TOOLS.relief;
  const own = list.length === 1 ? list[0] : null;   // выбирать не из чего
  box.style.display = own ? 'none' : '';
  /* Правим только текстовый узел: в заголовке уже висит значок подсказки,
     а textContent снёс бы его вместе с текстом. */
  const label = $('brushLabel');
  if (label) {
    const txt = own ? TOOL_LABEL[own] : 'Кисть';
    if (label.firstChild && label.firstChild.nodeType === 3) label.firstChild.nodeValue = txt;
    else label.insertBefore(document.createTextNode(txt), label.firstChild);
  }
  if (!own) {
    for (const [id, lab] of TOOLS) {
      if (list.indexOf(id) < 0) continue;  // чужие инструменты на этой вкладке не нужны
      const b = document.createElement('button');
      b.textContent = lab; b.dataset.tool = id;
      b.className = S.brush.tool === id ? 'on' : '';
      b.onclick = () => selectTool(id);
      box.appendChild(b);
    }
  }
  const info = TOOLINFO[S.brush.tool];
  $('toolhint').textContent = info ? info.hint : '';
  const show = info ? info.params : [];
  $('pDetail').style.display = show.includes('detail') ? '' : 'none';
  $('pRoad').style.display = show.includes('road') ? '' : 'none';
  $('pWater').style.display = show.includes('wlevel') ? '' : 'none';
  $('pTrees').style.display = show.includes('trees') ? '' : 'none';
  $('pNature').style.display = show.includes('nature') ? '' : 'none';
  $('pShore').style.display = show.includes('shore') ? '' : 'none';
  /* У кисти воды и кисти тайлов из параметров осмыслен только радиус:
     силу и жёсткость применять не к чему, там значение либо есть, либо нет. */
  const radiusOnly = S.brush.tool === 'water' || S.brush.tool === 'tiles'
    || S.brush.tool === 'trees' || S.brush.tool === 'nature';
  $('pStrength').style.display = radiusOnly ? 'none' : '';
  $('pHardness').style.display = radiusOnly ? 'none' : '';
  /* Прибой кладётся не мазком, а кликом по водоёму — радиус ему не нужен,
     как и кружок курсора на холсте (его гасит draw). */
  $('pRadius').style.display = S.brush.tool === 'shore' ? 'none' : '';
  if (S.brush.tool === 'shore') shoreBrushInfo();
  updateBrushPanel();
}

/* Панель над холстом показывается, пока есть что настраивать: на вкладке
   текстур кистей нет вовсе, а без открытой карты ей нечего перекрывать. */
function updateBrushPanel() {
  const box = $('brushPanel');
  if (!box) return;
  const has = !!S.h && !!TAB_TOOLS[S.tab];
  box.style.display = has ? '' : 'none';
  if (!has) return;
  const tool = TOOLS.find(t => t[0] === S.brush.tool);
  $('brushPanelTitle').textContent = tool ? tool[1] : 'Кисть';
  paintRangeFills();
}

/* Что показывает холст на каждой вкладке.

   Обычно режим равен вкладке, и переключателя для него нет: раздельно эти
   два выбора никому не нужны — рисовать покрытие, глядя на рельеф, нельзя,
   а смотреть на текстуру во время правки рельефа бессмысленно, она
   пересчитывается только на отпускании кнопки.

   Исключение одно — вода. Своего вида холста ей не надо: она рисуется тем
   же гипсометрическим холстом, что и рельеф, синим по берегу. Заводить
   отдельный режим 'water' значило бы дублировать все проверки вида
   ('relief' в отрисовке прибоя, в renderRect, в пересчёте превью), поэтому
   вкладка воды просто просит вид рельефа. */
const TAB_VIEW = { water: 'relief' };

function setViewMode(mode) {
  S.viewMode = mode;
  // превью текстуры само знает, что рисовать его надо только в своём режиме
  if (typeof texUpdatePreview === 'function') texUpdatePreview();
  if (S.h) { renderRect(0, 0, S.n - 1, S.n - 1); draw(); }
}

/* Переключение вкладки: показать нужные разделы, включить нужный
   инструмент и нужный вид на холсте.

   Разделы помечены в разметке атрибутом data-tab; без атрибута — общие
   (карта, отмена, сохранение), они лежат в #foot и видны всегда. */
function setTab(tab) {
  S.tab = tab;
  for (const b of document.querySelectorAll('#tabs button')) {
    b.className = b.dataset.tab === tab ? 'on' : '';
  }
  for (const sec of document.querySelectorAll('.sec')) {
    const t = sec.dataset.tab;
    sec.style.display = !t || t.split(' ').indexOf(tab) >= 0 ? '' : 'none';
  }
  // прокрутка своя у каждой вкладки не запоминается: новая начинается сверху
  const pane = $('pane');
  if (pane) pane.scrollTop = 0;
  if (S.brush.tool === 'road' && tab !== 'roads') cancelRoad();
  const tools = TAB_TOOLS[tab] || TAB_TOOLS.relief;
  if (tools.indexOf(S.brush.tool) < 0) S.brush.tool = tools[0];
  buildTools();
  setViewMode(TAB_VIEW[tab] || tab);
}

function selectTool(id) {
  if (S.brush.tool === 'road' && id !== 'road') cancelRoad();
  S.brush.tool = id;
  S.brush.seed = (Math.random() * 1e9) | 0;
  buildTools();
  draw();
}

// ------------------------------------------------------------- дорога

function roadStatus() {
  if (!S.road) return;
  const pts = S.road;
  if (pts.length < 2) {
    msg('Дорога: точек ' + pts.length + '. Ставьте ещё, Enter — построить, Esc — отменить.');
    return;
  }
  let len = 0;
  for (let i = 1; i < pts.length; i++)
    len += Math.hypot(pts[i].c - pts[i - 1].c, pts[i].r - pts[i - 1].r) * S.cell;
  msg(`Дорога: точек ${pts.length}, длина ${len.toFixed(0)} юнитов.\n`
    + 'Enter — построить, Esc — отменить, Backspace — убрать точку.');
}

function cancelRoad() {
  if (!S.road) return;
  S.road = null;
  draw();
  msg('Трасса сброшена.');
}

/* Enter на трассе. Три независимых действия, каждое со своей галочкой:
   террасу врезать, узлы положить, полосу тайлов покрасить. Все три попадают
   в один мазок отмены — снимаешь одним Ctrl+Z. */
function applyRoad() {
  if (!S.road || S.road.length < 2) { msg('Нужно хотя бы две точки.', 'warn'); return; }
  const chk = id => { const e = $(id); return e ? e.checked : false; };
  const doCarve = chk('roadCarve');
  const doLay = chk('roadLayNodes');
  const group = typeof roadStripGroup === 'function' ? roadStripGroup() : null;
  if (!doCarve && !doLay && !group) {
    msg('Все три действия выключены — Enter нечего делать.', 'warn');
    return;
  }

  /* Сглаживание. Кликов человек ставит десяток, а узлов в дороге будут
     сотни — на каждом изломе ломаной в игре виден стык моделей под углом.
     Сглаженная трасса идёт и в рельеф, и в узлы, и в тайлы: иначе они
     разъедутся между собой. */
  const smooth = chk('roadSmoothChk') && typeof roadSmooth === 'function';
  const plan = plannedRoad();
  if (plan && !routeClear(plan)) return msg('Трасса теперь проходит через воду. Пересчитайте путь.', 'warn');
  const line = plan || (smooth ? roadSmooth(S.road) : S.road);

  strokeBegin();
  const done = [];
  let rect = true;

  if (doCarve) {
    // снапшот всей области под дорогой
    const reach = Math.max(S.brush.verge || 0, S.brush.roadWidth * 6) / S.cell + 2;
    let r0 = S.n, c0 = S.n, r1 = -1, c1 = -1;
    for (const p of line) {
      r0 = Math.min(r0, Math.floor(p.r - reach)); r1 = Math.max(r1, Math.ceil(p.r + reach));
      c0 = Math.min(c0, Math.floor(p.c - reach)); c1 = Math.max(c1, Math.ceil(p.c + reach));
    }
    r0 = clamp(r0, 0, S.n - 1); c0 = clamp(c0, 0, S.n - 1);
    r1 = clamp(r1, 0, S.n - 1); c1 = clamp(c1, 0, S.n - 1);
    for (let tr = r0 >> 6; tr <= (r1 >> 6); tr++)
      for (let tc = c0 >> 6; tc <= (c1 >> 6); tc++) touchTile(tr << 6, tc << 6);

    rect = roadApply(S.h, S.n, line, {
      roadWidth: S.brush.roadWidth,
      maxGrade: S.brush.maxGrade,
      strength: S.brush.strength,
      verge: S.brush.verge,
      embank: S.brush.embank,
    });
    if (rect) {
      S.dirtyHeights = true;
      done.push(`полотно ±${S.brush.roadWidth}, обочина ±${S.brush.verge}` +
        (S.brush.embank ? `, насыпь +${S.brush.embank}` : '') +
        `, предел уклона ${S.brush.maxGrade}°`);
    }
  }

  if (smooth) done.push(`трасса сглажена: ${S.road.length} кликов → ${line.length} точек`);

  if (doLay && typeof roadLay === 'function') {
    touchRoads();
    const n = roadLay(line);
    if (n) done.push(`узлов ${n}, набор ${$('roadSetPick').value}`);
    else done.push('узлы НЕ положены: не выбран набор');
    if (ROA.warn) done.push('ВНИМАНИЕ: ' + ROA.warn);
  }

  if (group && typeof roadPaintStrip === 'function') {
    touchTiles();
    const n = roadPaintStrip(line, group);
    if (n) done.push(`тайлов покрашено ${n} (${TILE_GROUP_TITLES[group] || group})`);
  }

  strokeEnd();
  if (doCarve && !rect) { msg('Трасса не попала в карту.', 'warn'); return; }
  S.road = null;
  recomputeRange();
  renderRect(0, 0, S.n - 1, S.n - 1);
  draw(); updateLegend(); updateButtons();
  if (typeof roadRefreshInfo === 'function') roadRefreshInfo();
  if (typeof tileRefreshInfo === 'function') tileRefreshInfo();
  msg('Дорога проложена:\n' + done.join('\n'), 'ok');
}

function drawRoadOverlay() {
  if (!S.road || !S.road.length) return;
  const { zoom, px, py } = S.view;
  const toScreen = p => ({ x: px + p.c * zoom, y: py + (S.n - 1 - p.r) * zoom });
  vctx.lineJoin = 'round'; vctx.lineCap = 'round';

  // ширина полотна в экранных пикселях
  const wpx = (S.brush.roadWidth / S.cell) * zoom * 2;
  /* Показываем ту линию, которая на самом деле поедет в рельеф и в узлы, —
     сглаженную. Иначе человек кликает по ломаной, а получает кривую, и
     расхождение видит только после Enter. */
  const chk = $('roadSmoothChk');
  const shown = plannedRoad() || (chk && chk.checked && typeof roadSmooth === 'function'
    ? roadSmooth(S.road) : S.road);

  if (shown.length > 1) {
    vctx.beginPath();
    const a = toScreen(shown[0]); vctx.moveTo(a.x, a.y);
    for (let i = 1; i < shown.length; i++) { const p = toScreen(shown[i]); vctx.lineTo(p.x, p.y); }
    vctx.strokeStyle = 'rgba(255,214,120,.22)';
    vctx.lineWidth = Math.max(2, wpx);
    vctx.stroke();
    vctx.strokeStyle = 'rgba(255,214,120,.95)';
    vctx.lineWidth = 2;
    vctx.stroke();
  }
  for (let i = 0; i < S.road.length; i++) {
    const p = toScreen(S.road[i]);
    vctx.beginPath(); vctx.arc(p.x, p.y, 4.5, 0, Math.PI * 2);
    vctx.fillStyle = i === 0 ? '#7fe0a0' : '#ffd678';
    vctx.fill();
    vctx.strokeStyle = 'rgba(0,0,0,.6)'; vctx.lineWidth = 1.5; vctx.stroke();
  }
}

/* Что правилось и ещё не записано.

   Раньше запись была размазана: рельеф с водой одной кнопкой внизу, тайлы
   своей на своей вкладке, дороги своей на своей. Найти их все было нельзя,
   и это была главная претензия к редактору. Теперь список один и всегда на
   виду, а пишет всё одна кнопка. */
function pendingList() {
  return [
    { what: 'рельеф', file: 'displace.bin', on: S.dirtyHeights },
    { what: 'вода', file: 'water.raw', on: S.dirtyWater },
    { what: 'тайлы', file: 'level.tile', on: !!S.dirtyTiles, blocked: S.tilesMismatch },
    { what: 'дороги', file: 'levelroads.xml',
      on: typeof ROA !== 'undefined' && !!ROA.dirty },
    /* У прибоя своя правка: он ставится кистью по водоёмам и с водой больше
       не связан. Раньше он висел на флаге воды и пересчитывался по всей
       карте — от этого и брались кромки в несколько слоёв. */
    { what: 'прибой', file: S.shore ? S.shore.file : 'ShoreLine.bin',
      on: !!S.shore && S.shore.dirty },
    { what: 'растительность', file: 'grass.xml',
      on: typeof GRA !== 'undefined' && !!GRA.dirty },
    { what: 'объекты', file: 'dynamicscene.xml',
      on: typeof SCN !== 'undefined' && !!SCN.dirty },
    { what: 'природа', file: 'world.xml',
      on: typeof WLD !== 'undefined' && !!WLD.dirty },
  ];
}

function anyPending() {
  return pendingList().some(p => p.on && !p.blocked);
}

/* Список несохранённого и кнопка записи — одной функцией.

   Раньше кнопку включал только updateButtons, и модуль, который менял свой
   флаг правок и звал updatePending (как растительность), обновлял список, а
   кнопка оставалась серой. Теперь состояние кнопки живёт там же, где список,
   и разъехаться им негде. */
function updatePending() {
  const btn = $('save');
  if (btn) btn.disabled = SAVING || !anyPending();
  const box = $('pending');
  if (!box) return;
  const list = pendingList().filter(p=>p.on);
  $('changeTitle').textContent = list.length ? 'Изменения (' + list.length + ')' : 'Нет изменений';
  if (!list.some(p => p.on)) {
    box.innerHTML = '<div class="none">всё записано</div>';
    return;
  }
  box.innerHTML = list.map(p => {
    const note = p.on
      ? (p.blocked ? ' — сетка не совпала, писать нельзя' : ' → ' + p.file)
      : ' — без правок';
    return `<div class="row2 ${p.on ? 'on' : 'off'}"><span class="dot"></span>` +
      `<span>${p.what}<span style="color:var(--dim)">${note}</span></span></div>`;
  }).join('');
}

function updateButtons() {
  $('undo').disabled = !S.undo.length;
  $('redo').disabled = !S.redo.length;
  updatePending();           // он же включает и «Сохранить всё»
}

function msg(text, cls = '') {
  const m = $('msg'); m.textContent = text; m.className = cls;
  if ($('newDialog').open) $('newFeedback').textContent = text;
  if (document.body.classList.contains('waiting')) $('openFeedback').textContent = cls==='bad' ? text : '';
}

// ---------------------------------------------------------- подсказки

/* Пояснения переезжают из панели под значок «i» у заголовка раздела.

   Их набралось два с половиной десятка, и панель от них рябила: глазу не за
   что зацепиться, а половина текста нужна один раз в жизни. В разметке они
   остаются рядом с тем, что поясняют — так их удобно править, — а переносит
   их один проход при старте.

   Подписи с id не трогаем: это не пояснения, а состояние (что за карта, что
   не записано, из чего состоит набор), и его надо видеть без наведения.

   Само окошко — position:fixed и в конце body. Внутри панели оно бы
   обрезалось: у панели свой скролл. */
let tipEl = null;

function buildHints() {
  tipEl = document.createElement('div');
  tipEl.id = 'tip';
  document.body.appendChild(tipEl);

  for (const sec of document.querySelectorAll('.sec')) {
    const notes = [...sec.querySelectorAll('.hint')].filter(h => !h.id);
    if (!notes.length) continue;
    const html = notes.map(h => '<p>' + h.innerHTML.trim() + '</p>').join('');
    for (const h of notes) h.remove();
    let label = sec.querySelector(':scope > label:not(.chk)');
    if (!label) {
      label = document.createElement('label');
      sec.insertBefore(label, sec.firstChild);
    }
    label.appendChild(makeInfo(html));
  }
}

function makeInfo(html) {
  const i = document.createElement('span');
  i.className = 'i';
  i.textContent = 'i';
  i.addEventListener('mouseenter', () => showTip(i, html));
  i.addEventListener('mouseleave', hideTip);
  return i;
}

function showTip(anchor, html) {
  tipEl.innerHTML = html;
  tipEl.style.display = 'block';
  const r = anchor.getBoundingClientRect();
  const w = tipEl.offsetWidth, h = tipEl.offsetHeight;
  let x = r.right + 10, y = r.top - 6;
  if (x + w > window.innerWidth - 8) x = Math.max(8, r.left - w - 10);
  if (y + h > window.innerHeight - 8) y = Math.max(8, window.innerHeight - h - 8);
  tipEl.style.left = x + 'px';
  tipEl.style.top = y + 'px';
}

function hideTip() { if (tipEl) tipEl.style.display = 'none'; }

function updateHud() {
  const el = $('hud');
  if (!cursor || !S.h) { el.textContent = '—'; return; }
  const r = Math.floor(cursor.r), c = Math.floor(cursor.c);
  if (r < 0 || c < 0 || r >= S.n || c >= S.n) { el.textContent = 'вне карты'; return; }
  const h = S.h[r * S.n + c];
  const cN = Math.max(0, c - 1), cP = Math.min(S.n - 1, c + 1);
  const rN = Math.max(0, r - 1), rP = Math.min(S.n - 1, r + 1);
  const gx = (S.h[r * S.n + cP] - S.h[r * S.n + cN]) / ((cP - cN) * S.cell);
  const gy = (S.h[rP * S.n + c] - S.h[rN * S.n + c]) / ((rP - rN) * S.cell);
  const slope = Math.atan(Math.hypot(gx, gy)) * 180 / Math.PI;
  const cls = slope >= 30 ? 'hard' : slope >= 18 ? 'mid' : 'easy';
  const wv = S.w[(r >> 2) * S.wn + (c >> 2)];
  el.innerHTML =
    `x <b>${(c * S.cell).toFixed(0)}</b>  z <b>${(r * S.cell).toFixed(0)}</b>` +
    `   высота <b>${h.toFixed(1)}</b>` +
    `   уклон <span class="sl ${cls}">${slope.toFixed(1)}°</span>` +
    (wv ? `   вода <b>${(wv * WATER_QUANT).toFixed(2)}</b>` : '');
}

function updateLegend() {
  let tiles = 0;
  for (let i = 0; i < S.w.length; i++) if (S.w[i]) tiles++;
  const pct = (tiles / (S.wn * S.wn) * 100).toFixed(1);
  $('legend').innerHTML =
    `${S.n}×${S.n} ячеек · ${S.n * S.cell}×${S.n * S.cell} юнитов · ячейка ${S.cell}` +
    `<br>высоты ${S.lo.toFixed(0)}…${S.hi.toFixed(0)}` +
    `<br>вода: ${tiles} тайлов (${pct}%)`;
}

// ---------------------------------------------------------------- загрузка

/* Источник файлов: локальный сервер либо папка, открытая в браузере.
   Реализации в source.js, интерфейс у обоих одинаковый. */
let SRC = ServerSource;

/* Список карт и «создать карту» показываем только когда карты есть.

   Пока папка игры не открыта, показывать пустой выпадающий список незачем:
   выбрать в нём нечего, а создать карту без папки всё равно нельзя. */
function showMapControls(has) {
  $('maps').style.display = has ? '' : 'none';
  const box = $('newMapBox');
  if (box) box.style.display = has ? '' : 'none';
}

function fillMapList(maps) {
  const sel = $('maps');
  sel.innerHTML = '';
  showMapControls(maps.length > 0);
  for (const m of maps) {
    const o = document.createElement('option');
    o.value = m; o.textContent = m;
    sel.appendChild(o);
  }
  const preferred = maps.includes('r1m1') ? 'r1m1' : maps[0];
  sel.value = preferred;
  return preferred;
}

/* При старте спрашиваем сервер. Если он не нашёл папку игры — а в докере он её
   и не ищет, потому что ничего не смонтировано — переключаемся на выбор папки
   пользователем. */
async function loadMapList() {
  let maps = [];
  try {
    const r = await SRC.listMaps();
    maps = r.maps;
  } catch (e) {
    maps = [];
  }
  if (maps.length === 0) {
    showFolderPrompt();
    return;
  }
  $('pickWrap').style.display = 'none';
  await loadMap(fillMapList(maps));
}

function showFolderPrompt() {
  $('pickBusy').style.display = 'none';
  $('pickWrap').style.display = '';
  showMapControls(false);
  if (!FolderSource.supported()) {
    msg('Этому браузеру нужен Chrome или Edge: в Firefox нет File System '
      + 'Access API, без которого нельзя открыть папку игры на запись.', 'bad');
    $('openGame').disabled = $('pick').disabled = true;
    return;
  }
  msg('Откройте папку игры кнопкой выше. Достаточно указать корень установки '
    + '— карты найдутся сами.');
}

/* Индикатор вместо кнопки «Открыть папку игры».

   После диалога идёт обход всех подпапок data/maps в поисках displace.bin, а
   потом чтение самой карты — десятки файлов. На холодном диске это заметно
   долго, и без отметки о работе панель кажется зависшей. */
function pickBusy(text) {
  $('openGame').disabled = true; $('openFeedback').textContent=text;
  $('pickWrap').style.display = 'none';
  $('pickBusyText').textContent = text;
  $('pickBusy').style.display = '';
}

function pickBusyDone(restoreButton) {
  $('openGame').disabled = $('pick').disabled;
  $('pickBusy').style.display = 'none';
  if (restoreButton) $('pickWrap').style.display = '';
}

async function pickFolder() {
  try {
    const r = await FolderSource.pick(async () => {
      pickBusy('Читаю папку игры…');
      // даём браузеру отрисовать индикатор до того, как начнётся обход
      await new Promise(requestAnimationFrame);
    });
    SRC = FolderSource;
    const name = fillMapList(r.maps);
    msg(`Открыто: ${r.root}, карт найдено ${r.maps.length}.`, 'ok');
    pickBusy(`Загружаю карту ${name}…`);
    await new Promise(requestAnimationFrame);
    await loadMap(name);
    pickBusyDone(false);
  } catch (e) {
    if (e && e.name === 'AbortError') { pickBusyDone(false); return; }  // закрыли диалог
    // папка не та, прав нет, карт не нашлось — кнопка нужна снова
    pickBusyDone(true);
    msg('Не открылось: ' + (e.message || e), 'bad');
  }
}

/* Создание новой карты.

   Сборка вся в newmap.js и одинакова для обоих режимов: и когда рядом работает
   python -m vibemapper, и когда папка игры открыта прямо в браузере. Разница
   только в том, чем пишутся файлы — SRC.writeRootFile у каждого свой.

   Здесь остаётся собрать параметры, достать каталог тайлов и каталог дорог и
   показать отчёт. */
async function createNewMap() {
  if ($('newGo').disabled) return;
  if (!SRC.canCreate || !SRC.canCreate()) {
    msg(SRC.whyNoCreate ? SRC.whyNoCreate() : 'Создание карт сейчас недоступно.', 'bad');
    return;
  }
  const name = $('newName').value.trim();
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(name)) {
    msg('Имя карты: латиница, цифры, дефис и подчёркивание, до 32 знаков. '
      + 'Кириллицу движок в путях не переварит.', 'bad');
    return;
  }
  if (!canLeaveMap()) return;
  const btn = $('newGo');
  $('newCancel').disabled=true;
  btn.disabled = true;
  msg('Создаю карту ' + name + '…');
  try {
    // каталог дорог кладётся в карту как есть, теми же байтами cp1251
    let roadsXml = null;
    try {
      const r = await fetch('roads_full.xml');
      if (r.ok) roadsXml = new Uint8Array(await r.arrayBuffer());
    } catch (e) { /* без каталога карта тоже создастся, просто без дорог */ }

    let catalogue = (typeof TIL !== 'undefined' && TIL.cat) ? TIL.cat : null;
    if (!catalogue) {
      const src = await SRC.readTiles();
      if (src) catalogue = parseTileCatalogue(src.info, src.props);
    }
    if (!catalogue) throw new Error('не читается каталог тайлов data/tiles');

    const r = await nmCreate(SRC, {
      name,
      levelSize: +$('newSize').value,
      region: $('newRegion').value,
      atmosphere: $('extraWeather').value,
      catalogue,
      roadsXml,
    });
    if (SRC.registerMap) await SRC.registerMap(name);

    const list = await SRC.listMaps();
    fillMapList(list.maps);
    $('maps').value = r.name;
    $('newDialog').close();
    setTab('relief');
    $('newName').value = '';
    if (!await loadMap(r.name)) return;
    msg('Карта создана. Выберите форму местности и нажмите «Создать рельеф».', 'ok');
  } catch (e) {
    msg('Не создалась: ' + (e.message || e), 'bad');
  } finally {
    $('newCancel').disabled=false;
    btn.disabled = false;
  }
}

async function loadMap(name) {
  msg('Загрузка ' + name + '…');
  let meta, hb, wb;
  try {
    ({ meta, heights: hb, water: wb } = await SRC.loadMap(name));
  } catch (e) {
    if (S.name) $('maps').value=S.name;
    msg('Не удалось открыть карту '+name+'. '+(e.message || e), 'bad');
    return false;
  }

  document.body.classList.remove('waiting');
  $('hud').textContent='';
  S.road = null;
  S.name = name; S.meta = meta; S.n = meta.n; S.cell = meta.cellSize;
  S.h = new Float32Array(hb);
  S.w = new Uint16Array(wb);
  S.wn = meta.waterN;
  S.undo.length = 0; S.redo.length = 0;
  S.dirtyHeights = false; S.dirtyWater = false;

  recomputeRange();
  initBuffer();
  fitView();
  draw();

  $('mapinfo').textContent = Math.round(meta.worldSize/1024)+' × '+Math.round(meta.worldSize/1024)+' км';
  const wl = meta.waterLevel || (meta.waterLevels[0] || 0);
  $('wlevel').value = wl;
  syncSliders();
  updateLegend();
  updateButtons();
  updateBrushPanel();
  msg(`${name} загружена.`, 'ok');

  /* Параметры освещения ЖДЁМ. Раньше здесь стояло texLoadLighting(name)
     без await, а превью рисовалось следующей же строкой — то есть светом
     предыдущей карты, и после загрузки перерисовки не было. Выглядело так,
     будто карта наследует освещение той, с которой на неё переключились. */
  if (typeof tileLoadForMap === 'function') {
    try { await tileLoadForMap(name); } catch (e) { msg('Тайлы: ' + e.message, 'bad'); }
  }

  if (typeof roadLoadForMap === 'function') {
    try { await roadLoadForMap(name); } catch (e) { /* без дорог обойдёмся */ }
  }

  await shoreLoad(name);

  if (typeof grassLoadForMap === 'function') {
    try { await grassLoadForMap(name); } catch (e) { /* без растительности обойдёмся */ }
  }

  if (typeof sceneLoadForMap === 'function') {
    try { await sceneLoadForMap(name); } catch (e) { msg('Сцена: ' + e.message, 'bad'); }
  }

  if (typeof worldLoadForMap === 'function') {
    try { await worldLoadForMap(name); } catch (e) { msg('world.xml: ' + e.message, 'bad'); }
  }

  if (typeof texLoadLighting === 'function') {
    try { await texLoadLighting(name); } catch (e) { /* без света обойдёмся */ }
    if (typeof TEX !== 'undefined') { TEX.dirtyAlbedo = true; texUpdatePreview(); }
  }
  return true;
}

// ----------------------------------------------------------------- прибой

/* Как называется файл прибоя — решает ключ SHORELINE в .ssl, и имя там у
   разных карт разное: ShoreLine.bin у большинства, ShoreLine.xml у r1m1 и
   r2m2, причём вторая — тот же двоичный контейнер, а не XML. Читаем ключ, а
   если .ssl недоступен (в режиме папки бывает), перебираем известные имена. */
const SHORE_NAMES = ['ShoreLine.bin', 'shoreline.bin', 'ShoreLine.xml', 'shoreline.xml'];

async function shoreLoad(name) {
  S.shore = { file: 'ShoreLine.bin', old: null, lines: [], dirty: false };
  let want = null;
  try {
    const ssl = await SRC.readMapFile(name, name + '.ssl');
    if (ssl) {
      const keys = parseSsl(ssl);
      if (keys.SHORELINE) want = keys.SHORELINE;
    }
  } catch (e) { /* без .ssl обойдёмся */ }

  const tries = want ? [want].concat(SHORE_NAMES) : SHORE_NAMES;
  for (const file of tries) {
    let buf = null;
    try { buf = await SRC.readMapFile(name, file); } catch (e) { continue; }
    if (!buf) continue;
    S.shore.file = file;
    try {
      S.shore.old = parseShoreline(buf);
    } catch (e) {
      S.shore.old = null;       // не контейнер — перезапишем своим
    }
    break;
  }
  if (want) S.shore.file = want;
  /* На карту кладём то, что лежит в файле. Дальше это обычное состояние
     редактора: кисть его правит, отмена откатывает, запись пишет как есть.
     Авторские куски кромки сохраняются, пока по ним не щёлкнули. */
  if (S.shore.old) S.shore.lines = S.shore.old.lines.map(l => l.map(p => ({ ...p })));
  shoreInfo();
  draw();
}

/** Сколько прибоя на карте — подпись в разделе и под кистью. */
function shoreInfo() {
  const el = $('shoreInfo');
  if (el) {
    if (!S.shore) {
      el.textContent = '';
    } else {
      const cnt = S.shore.lines.length;
      el.textContent = `${S.shore.file}: `
        + (cnt ? `ломаных ${cnt}, точек ${shorePointCount(S.shore.lines)}` : 'пусто')
        + (S.shore.dirty ? ' · не записано' : '');
    }
  }
  shoreBrushInfo();
}

function shoreBrushInfo() {
  const el = $('shoreBrushInfo');
  if (!el) return;
  el.textContent = S.shore
    ? `Клик по водоёму — обвести кромку, Ctrl-клик — снять. `
      + `Сейчас на карте ломаных ${S.shore.lines.length}.`
    : 'Карта не загружена.';
}

/* Прибой на холсте.

   Точка (x, z) — это ячейка (z/cell, x/cell), а по вертикали холст
   перевёрнут: как у дорог и всего остального. Обводки две, широкая
   полупрозрачная и тонкая яркая, чтобы линия читалась и на синей воде, и на
   светлом берегу. */
function shoreOverlay(g) {
  if (!S.shore || !S.shore.lines.length) return;
  const { zoom, px, py } = S.view;
  const cell = S.cell;
  /* Ломаные вне экрана пропускаем целиком: на карте 1024x1024 со сплошной
     кромкой их тысячи, и при зуме в берег рисовать все — терять кадры. */
  const W = view.width, H = view.height;
  g.lineJoin = 'round'; g.lineCap = 'round';
  g.beginPath();
  for (const line of S.shore.lines) {
    if (line.length < 2) continue;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of line) {
      const x = px + (p.x / cell) * zoom, y = py + (S.n - 1 - p.z / cell) * zoom;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    if (x1 < -8 || y1 < -8 || x0 > W + 8 || y0 > H + 8) continue;
    let first = true;
    for (const p of line) {
      const x = px + (p.x / cell) * zoom, y = py + (S.n - 1 - p.z / cell) * zoom;
      if (first) { g.moveTo(x, y); first = false; } else g.lineTo(x, y);
    }
  }
  g.strokeStyle = 'rgba(150,230,255,.30)';
  g.lineWidth = Math.max(3, zoom * 1.8);
  g.stroke();
  g.strokeStyle = 'rgba(232,250,255,.95)';
  g.lineWidth = clamp(zoom * 0.5, 1.2, 2.4);
  g.stroke();
}

/* Клик кистью прибоя: обвести кромку водоёма под курсором либо снять её.

   Водоём — связная область тайлов одного уровня, и уровень берётся из неё, а
   не из ползунка: прибой обязан лежать на урезе той самой воды. Всё, что
   лежало на этом водоёме раньше, сначала убирается, поэтому повторный клик
   заменяет кромку, а не кладёт вторую поверх. */
function shorePlaceAt(cr, cc, remove) {
  if (!S.shore || !S.h) return;
  const tr = Math.floor(cr / WATER_TILE), tc = Math.floor(cc / WATER_TILE);
  const body = shoreWaterBody(S.w, S.wn, tr, tc);
  if (!body) {
    msg('Здесь сухо. Прибой ставится кликом по нарисованной воде.', 'warn');
    return;
  }

  const kept = [], dropped = [];
  for (const l of S.shore.lines) {
    (shoreLineOnBody(l, body, S.wn, 1) >= 0.5 ? dropped : kept).push(l);
  }

  let lines = [];
  if (remove) {
    if (!dropped.length) { msg('У этого водоёма прибоя и не было.', 'warn'); return; }
  } else {
    const res = traceShorelineBody(S.h, S.n, S.w, S.wn, tr, tc, {});
    lines = res ? res.lines : [];
    if (!lines.length) {
      msg('Кромки не нашлось: водоём слишком мелкий или рельеф под ним нигде '
        + 'не выходит на уровень воды.', 'warn');
      return;
    }

    /* Соседний водоём того же уровня в паре тайлов отсюда мог уже накрыть эту
       кромку своей обводкой: отступ у неё как раз тайл. На r1m3 так и есть —
       лужа в восемь тайлов вплотную к озеру в пятьсот шестьдесят. Кладём
       только то, чего ещё нет, и наоборот снимаем чужие куски, целиком
       попавшие в новую обводку: иначе одна и та же пена ляжет двумя слоями. */
    const already = shorePointKeys(kept);
    lines = lines.filter(l => shoreCoverFraction(l, already) < 0.5);
    if (!lines.length) {
      msg('Эта кромка уже обведена — она попала в прибой соседнего водоёма.', 'warn');
      return;
    }
    const fresh = shorePointKeys(lines);
    for (let i = kept.length - 1; i >= 0; i--) {
      if (shoreCoverFraction(kept[i], fresh) >= 0.5) dropped.push(kept.splice(i, 1)[0]);
    }
  }

  strokeBegin();
  touchShore();
  S.shore.lines = kept.concat(lines);
  S.shore.dirty = true;
  strokeEnd();
  shoreInfo(); updateButtons(); draw();

  const lvl = (body.q * WATER_QUANT).toFixed(2);
  msg(remove
    ? `Прибой снят с водоёма на высоте ${lvl}: убрано ломаных ${dropped.length}.`
    : `Прибой по водоёму на высоте ${lvl}: ломаных ${lines.length}, `
      + `точек ${shorePointCount(lines)}`
      + (dropped.length ? `, прежняя обводка (${dropped.length}) заменена.` : '.'),
    'ok');
}

/* Обвести разом все водоёмы карты.

   По одной затравке на водоём, кромка каждого считается отдельно и на своём
   уровне — то есть без нескольких контуров друг под другом, из-за которых
   прежний пересчёт по всей карте и переделан. Всё, что было, заменяется. */
function shoreAllBodies() {
  if (!S.shore || !S.h) return;
  const seeds = shoreBodySeeds(S.w, S.wn);
  if (!seeds.length) { msg('На карте нет воды — обводить нечего.', 'warn'); return; }
  if (S.shore.lines.length
      && !confirm(`Заменить весь прибой карты (${S.shore.lines.length} ломаных) `
        + `обводкой всех ${seeds.length} водоёмов? Отменить можно через Ctrl+Z.`)) return;

  const t0 = Date.now();
  const lines = [];
  const have = new Set();
  for (const sd of seeds) {
    const res = traceShorelineBody(S.h, S.n, S.w, S.wn, sd.r, sd.c, {});
    if (!res) continue;
    for (const l of res.lines) {
      // соседний водоём мог накрыть эту кромку своей обводкой — см. shorePlaceAt
      if (shoreCoverFraction(l, have) >= 0.5) continue;
      for (const q of shorePointKeys([l])) have.add(q);
      lines.push(l);
    }
  }
  strokeBegin();
  touchShore();
  S.shore.lines = lines;
  S.shore.dirty = true;
  strokeEnd();
  shoreInfo(); updateButtons(); draw();
  msg(`Обведено водоёмов ${seeds.length}: ломаных ${lines.length}, `
    + `точек ${shorePointCount(lines)} (${Date.now() - t0} мс).`, 'ok');
}

function shoreClearAll() {
  if (!S.shore) return;
  if (!S.shore.lines.length) { msg('Прибоя на карте и так нет.', 'warn'); return; }
  if (!confirm(`Убрать весь прибой карты (${S.shore.lines.length} ломаных)? `
    + 'Отменить можно через Ctrl+Z.')) return;
  strokeBegin();
  touchShore();
  S.shore.lines = [];
  S.shore.dirty = true;
  strokeEnd();
  shoreInfo(); updateButtons(); draw();
  msg('Прибой убран — при записи файл станет пустым.', 'ok');
}

/* Пишет то, что лежит на карте. Ничего не пересчитывает: что видно голубой
   линией, то и уходит в файл. */
async function shoreSave() {
  if (!S.shore) return null;
  const lines = S.shore.lines;
  const bytes = buildShoreline(lines, S.shore.old);
  const res = await SRC.writeMapFile(S.name, S.shore.file, bytes);
  if (!res.verified) throw new Error(S.shore.file + ': записанное не совпало с отправленным');
  S.shore.old = parseShoreline(bytes.buffer.slice(bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength));
  S.shore.dirty = false;
  shoreInfo();
  return `прибой → ${S.shore.file}, ломаных ${lines.length}, `
    + `точек ${shorePointCount(lines)}`
    + (res.backupCreated ? ', бэкап создан' : '');
}

// ------------------------------------------------------------- сохранение

/* Одна кнопка на всё. Порядок важен только тем, что рельеф пишем первым:
   если запись сорвётся, обиднее всего потерять именно его. */
async function save() {
  if (!S.name || SAVING || !anyPending()) return;
  SAVING = true;
  updateButtons();
  msg('Сохранение…');
  const out = [];
  try {
    if (S.dirtyHeights) {
      const res = await SRC.saveHeights(S.name, S.h.buffer);
      if (!res.verified) throw new Error('перечитанный displace.bin не совпал с отправленным');
      out.push('рельеф → displace.bin' + (res.backupCreated ? ', бэкап создан' : ''));
      S.dirtyHeights = false;
    }
    if (S.dirtyWater) {
      /* Полоса запаса под берегом — перед самой записью. Кисть кладёт её и
         сама, но карта могла достаться от авторов или пережить лепку берега
         уже после заливки; повторный проход ничего не портит. */
      const added = fillWaterMargin(S.w, S.h, S.n);
      if (added) { updateLegend(); draw(); }
      const res = await SRC.saveWater(S.name, S.w.buffer);
      if (!res.verified) throw new Error('перечитанный water.raw не совпал с отправленным');
      out.push('вода → water.raw' + (res.backupCreated ? ', бэкап создан' : ''));
      S.dirtyWater = false;
    }
    /* Прибой — свой слой со своим флагом. Пишется после воды, потому что
       он её кромка, но уже не вместе с ней: можно править воду, не трогая
       авторский прибой, и переставить прибой, не трогая воду. */
    if (S.shore && S.shore.dirty) {
      const line = await shoreSave();
      if (line) out.push(line);
    }
    if (S.dirtyTiles && !S.tilesMismatch && typeof tileSave === 'function') {
      const line = await tileSave();
      if (line) out.push(line);
    }
    if (typeof ROA !== 'undefined' && ROA.dirty && typeof roadSaveNet === 'function') {
      const line = await roadSaveNet();
      if (line) out.push(line);
    }
    if (typeof GRA !== 'undefined' && GRA.dirty && typeof grassSave === 'function') {
      const line = await grassSave();
      if (line) out.push(line);
    }
    if (typeof SCN !== 'undefined' && SCN.dirty && typeof sceneSave === 'function') {
      const line = await sceneSave();
      if (line) out.push(line);
    }
    if (typeof WLD !== 'undefined' && WLD.dirty && typeof worldSave === 'function') {
      const line = await worldSave();
      if (line) out.push(line);
    }
    msg('Записано:\n' + out.join('\n') +
      '\n\nЭто начальное состояние уровня — проверять с Новой игры.', 'ok');
  } catch (e) {
    msg('Записалось не всё: ' + (e.message || e) +
      (out.length ? '\n\nуспело записаться:\n' + out.join('\n') : ''), 'bad');
  } finally {
    SAVING = false;
    updateButtons();
  }
}

async function revert() {
  if (!S.name) return;
  if (!confirm(`Вернуть ${S.name} к оригиналу из бэкапа? Текущие правки на диске пропадут.`)) return;
  try {
    const res = await SRC.revert(S.name);
    await loadMap(S.name);
    msg('Восстановлено из бэкапа: ' + res.restored.join(', '), 'ok');
  } catch (e) {
    msg('Не откатилось: ' + (e.message || e), 'warn');
  }
}

// -------------------------------------------------------------- события

function syncSliders() {
  S.brush.radius = +$('radius').value;
  S.brush.strength = +$('strength').value;
  S.brush.hardness = +$('hardness').value;
  S.brush.detail = +$('detail').value;
  S.brush.roadWidth = +$('roadWidth').value;
  S.brush.maxGrade = +$('maxGrade').value;
  S.brush.verge = +$('roadVerge').value;
  S.brush.embank = +$('roadEmbank').value;
  $('radiusV').textContent = S.brush.radius + 'u';
  $('strengthV').textContent = S.brush.strength;
  $('hardnessV').textContent = S.brush.hardness;
  $('detailV').textContent = S.brush.detail;
  $('roadWidthV').textContent = '±' + S.brush.roadWidth;
  $('maxGradeV').textContent = S.brush.maxGrade + '°';
  $('roadVergeV').textContent = '±' + S.brush.verge;
  $('roadEmbankV').textContent = S.brush.embank ? '+' + S.brush.embank : 'нет';
  $('wlevelV').textContent = (+$('wlevel').value).toFixed(1);
  $('rimWidthV').textContent = $('rimWidth').value + 'u';
  $('rimHeightV').textContent = $('rimHeight').value + 'u';
  $('genBaseV').textContent = $('genBase').value;
  $('genReliefV').textContent = $('genRelief').value;
  $('genScaleV').textContent = $('genScale').value + 'u';
  $('genRoughV').textContent = $('genRough').value;
  $('genFlatV').textContent = $('genFlat').value;
  paintRangeFills();
}

/* Залитая часть дорожки у ползунков панели кисти: штатный вид заменён
   своим, а своя дорожка про значение не знает — процент кладётся в --p. */
function paintRangeFills() {
  const box = $('brushPanel');
  if (!box) return;
  for (const el of box.querySelectorAll('input[type=range]')) {
    const lo = +el.min, hi = +el.max;
    const t = hi > lo ? (+el.value - lo) / (hi - lo) : 0;
    el.style.setProperty('--p', (t * 100).toFixed(1) + '%');
  }
}

let painting = false, panning = false, lastPan = null, lastDab = null, spaceDown = false;

function pointerPos(e) {
  const rect = view.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  return { sx: (e.clientX - rect.left) * dpr, sy: (e.clientY - rect.top) * dpr };
}

view.addEventListener('pointerdown', e => {
  if (!S.h) return;
  /* Вторая кнопка посреди жеста только мешает: ПКМ во время мазка начинала
     панораму, не закрыв мазок, а ЛКМ во время панорамы — рисовать по едущей карте. */
  if (panning || painting) return;
  /* Панорама: ПКМ, средняя кнопка или Space+ЛКМ.

     preventDefault здесь обязателен и стоит первым. Без него браузер
     считает правый протяг началом своего жеста (в Opera это штатная
     функция — назад, вперёд, закрыть вкладку), а среднюю кнопку — началом
     автоскролла; в обоих случаях pointermove до холста перестаёт доходить и
     карта едет рывками или замирает. */
  if (e.button === 2 || e.button === 1 || (spaceDown && e.button === 0)) {
    e.preventDefault();
    view.setPointerCapture(e.pointerId);
    panning = true; lastPan = pointerPos(e);
    view.style.cursor = 'grabbing';
    return;
  }
  if (e.button !== 0) return;
  view.setPointerCapture(e.pointerId);
  const p = pointerPos(e);
  const cellPos = screenToCell(p.sx, p.sy);

  // дорога строится точками, а не мазком
  if (S.brush.tool === 'road') {
    /* Здесь модификатор означает не «обратное действие», а выделение: ЛКМ
       занята постановкой точек, и другого свободного жеста нет. */
    if (inverted(e) && typeof roadSelectAt === 'function') {
      roadSelectAt(cellPos.r, cellPos.c);
      return;
    }
    if (!S.road) S.road = [];
    S.road.push({ r: clamp(cellPos.r,0,S.n-1), c: clamp(cellPos.c,0,S.n-1) });
    draw(); roadStatus();
    return;
  }

  /* Прибой тоже ставится кликом, а не мазком: обводится целый водоём, и
     возить мышью тут нечего. */
  if (S.brush.tool === 'shore') {
    shorePlaceAt(cellPos.r, cellPos.c, inverted(e));
    return;
  }

  painting = true; lastDab = null;
  strokeBegin();
  // минимумы рельефа по тайлам — один раз на мазок, а не на каждый штамп
  if (S.brush.tool === 'water') S.wMinima = tileMinima(S.h, S.n);
  if (S.brush.tool === 'flatten' || S.brush.tool === 'pad') {
    const r = clamp(Math.floor(cellPos.r), 0, S.n - 1), c = clamp(Math.floor(cellPos.c), 0, S.n - 1);
    S.strokeTarget = S.h[r * S.n + c];
  }
  paintAt(cellPos, inverted(e));
});

function paintAt(cellPos, invert) {
  const rect = dab(cellPos.r, cellPos.c, invert);
  if (!rect) return;
  const pad = 2;
  renderRect(rect.c0 - pad, rect.r0 - pad, rect.c1 + pad, rect.r1 + pad);
  draw();
}

view.addEventListener('pointermove', e => {
  if (!S.h) return;
  const p = pointerPos(e);
  const cellPos = screenToCell(p.sx, p.sy);
  cursor = { sx: p.sx, sy: p.sy, r: cellPos.r, c: cellPos.c };

  if (panning && lastPan) {
    S.view.px += p.sx - lastPan.sx;
    S.view.py += p.sy - lastPan.sy;
    lastPan = p;
    draw(); updateHud();
    return;
  }
  if (painting) {
    const step = Math.max(1, (S.brush.radius / S.cell) * 0.22);
    if (lastDab) {
      const d = Math.hypot(cellPos.c - lastDab.c, cellPos.r - lastDab.r);
      if (d < step) { draw(); updateHud(); return; }
      // интерполируем мазок, чтобы при быстром движении не было разрывов
      const steps = Math.floor(d / step);
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        paintAt({ r: lastDab.r + (cellPos.r - lastDab.r) * t, c: lastDab.c + (cellPos.c - lastDab.c) * t }, inverted(e));
      }
    } else {
      paintAt(cellPos, inverted(e));
    }
    lastDab = cellPos;
  }
  draw(); updateHud();
});

function endPointer() {
  if (painting) {
    const wasTiles = S.brush.tool === 'tiles';
    const wasTrees = S.brush.tool === 'trees';
    painting = false; lastDab = null;
    strokeEnd();
    recomputeRange();
    renderRect(0, 0, S.n - 1, S.n - 1);
    draw();
    updateLegend();
    updateButtons();
    /* Текстуру пересчитываем на конце мазка, а не на каждом штампе:
       превью 256x256 считается заметное время, и на каждом движении мыши
       это была бы каша. На отпускании кнопки — уже «сразу». */
    if (wasTiles && typeof texUpdatePreview === 'function' && S.viewMode === 'texture') {
      TEX.dirtyAlbedo = true;
      texUpdatePreview();
    }
    /* То же и для деревьев: они кладут тень в покрытие, и если превью сейчас
       на экране, оно должно показать тень под только что посаженным лесом.
       Флаг устаревания ставит сам treePaint. */
    if (wasTrees && typeof texUpdatePreview === 'function' &&
        typeof texPreviewWanted === 'function' && texPreviewWanted()) {
      texUpdatePreview();
    }
    if (wasTiles && typeof tileRefreshInfo === 'function') tileRefreshInfo();
  }
  if (panning) {
    panning = false; lastPan = null;
    view.style.cursor = spaceDown ? 'grab' : 'crosshair';
  }
}
view.addEventListener('pointerup', endPointer);
view.addEventListener('pointercancel', endPointer);
/* Если захват отобрали на стороне (тот же жест браузера, переключение окна),
   pointerup до холста не дойдёт и панорама останется включённой навсегда.
   Повторный вызов после обычного pointerup безвреден: флаги уже сняты. */
view.addEventListener('lostpointercapture', endPointer);
view.addEventListener('pointerleave', () => { cursor = null; draw(); });
view.addEventListener('contextmenu', e => e.preventDefault());
// средняя кнопка без этого открывает ссылки в вкладках и включает автоскролл
view.addEventListener('auxclick', e => e.preventDefault());
/* Контекстное меню гасим не только на холсте: при захвате указателя курсор
   во время протяга уезжает на панель, а contextmenu — не pointer-событие и переадресации
   не подлежит, то есть меню выскочило бы над сайдбаром. */
window.addEventListener('contextmenu', e => { if (panning) e.preventDefault(); });

view.addEventListener('wheel', e => {
  e.preventDefault();
  if (!S.h) return;
  const p = pointerPos(e);
  const k = e.deltaY < 0 ? 1.15 : 1 / 1.15;
  const nz = clamp(S.view.zoom * k, 0.05, 40);
  const f = nz / S.view.zoom;
  S.view.px = p.sx - (p.sx - S.view.px) * f;
  S.view.py = p.sy - (p.sy - S.view.py) * f;
  S.view.zoom = nz;
  draw();
}, { passive: false });

window.addEventListener('keydown', e => {
  // в поле ввода горячие клавиши редактора не работают: там печатают имя
  const t = e.target;
  if (document.body.classList.contains('waiting') || $('newDialog').open ||
      (t && t.matches('input[type=text],input[type=number],select'))) return;
  if (t && (e.key === 'Enter' || e.code === 'Space') && t.matches('button:focus-visible, summary')) return;
  if (S.brush.tool === 'road') {
    if (e.key === 'Enter') { e.preventDefault(); applyRoad(); return; }
    if (e.key === 'Delete' && typeof ROA !== 'undefined' && ROA.sel) {
      e.preventDefault(); roadDeleteSelected(); return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      if (typeof ROA !== 'undefined' && ROA.sel) {
        ROA.sel = null; roadRefreshInfo(); draw();
        msg('Выделение снято.');
        return;
      }
      cancelRoad(); return;
    }
    if (e.key === 'Backspace' && S.road && S.road.length) {
      e.preventDefault(); S.road.pop();
      if (!S.road.length) S.road = null;
      draw(); roadStatus(); return;
    }
  }
  if (e.code === 'Space') { spaceDown = true; if (!panning) view.style.cursor = 'grab'; }
  if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'z') { e.preventDefault(); doUndo(); }
  if (e.ctrlKey && (e.key.toLowerCase() === 'y' ||
      (e.shiftKey && e.key.toLowerCase() === 'z'))) { e.preventDefault(); doRedo(); }
  if (e.ctrlKey && e.key.toLowerCase() === 's') { e.preventDefault(); save(); }
  // слои показывают и рельеф, и воду — цифры работают на обеих вкладках
  if (!e.ctrlKey && (S.tab === 'relief' || S.tab === 'water')) {
    if (e.key === '1') { $('lWater').click(); }
    if (e.key === '2') { $('lContours').click(); }
    if (e.key === '3') { $('lSlope').click(); }
  }
  if (e.key === 'f' || e.key === 'F') { fitView(); draw(); }
});
window.addEventListener('keyup', e => {
  if (e.code === 'Space') { spaceDown = false; if (!panning) view.style.cursor = 'crosshair'; }
});

for (const id of ['radius', 'strength', 'hardness', 'detail', 'wlevel',
                  'roadWidth', 'maxGrade', 'roadVerge', 'roadEmbank',
                  'rimWidth', 'rimHeight',
                  'genBase', 'genRelief', 'genScale', 'genRough', 'genFlat'])
  $(id).addEventListener('input', () => { syncSliders(); draw(); });

$('genBtn').onclick = () => generateLandscape(false);
$('reroll').onclick = () => generateLandscape(true);
function generateLandscape(randomize) {
  if (!confirm('Заменить весь рельеф? Дороги, вода и объекты останутся на своих местах. Отменить можно через Ctrl+Z.')) return;
  if (randomize) $('extraRandom').click();
  strokeBegin();
  for (let tr = 0; tr <= (S.n - 1) >> 6; tr++)
    for (let tc = 0; tc <= (S.n - 1) >> 6; tc++) touchTile(tr << 6, tc << 6);
  const opts = {
    seed: extraSeed(),
    base: +$('genBase').value,
    relief: +$('genRelief').value,
    scale: +$('genScale').value,
    roughness: +$('genRough').value,
    flatness: +$('genFlat').value,
  };
  generateBase(S.h,S.n,opts);
  if ($('extraLand').value === 'valleys') extraValleys(S.h,S.n,opts,fbm);
  TEX.dirtyAlbedo = true;
  strokeEnd();
  S.dirtyHeights = true;
  recomputeRange();
  renderRect(0, 0, S.n - 1, S.n - 1);
  draw(); updateLegend(); updateButtons();
  msg('Рельеф готов. Теперь можно добавить воду и дороги.', 'ok');
};

$('rim').onclick = () => {
  strokeBegin();
  for (let tr = 0; tr <= (S.n - 1) >> 6; tr++)
    for (let tc = 0; tc <= (S.n - 1) >> 6; tc++) touchTile(tr << 6, tc << 6);
  applyRim(S.h, S.n, {
    width: +$('rimWidth').value,
    height: +$('rimHeight').value,
    seed: (Math.random() * 1e9) | 0,
  });
  strokeEnd();
  S.dirtyHeights = true;
  recomputeRange();
  renderRect(0, 0, S.n - 1, S.n - 1);
  draw(); updateLegend(); updateButtons();
  msg('Горный обод поднят по периметру.', 'ok');
};

for (const [id, key] of [['lWater', 'water'], ['lContours', 'contours'], ['lSlope', 'slope']]) {
  $(id).addEventListener('change', () => {
    S.layers[key] = $(id).checked;
    renderRect(0, 0, S.n - 1, S.n - 1);
    draw();
  });
}

function canLeaveMap() {
  if (SAVING || TEX.busy) { msg('Дождитесь окончания записи.', 'warn'); return false; }
  return !pendingList().some(p=>p.on) ||
    confirm('Несохранённые изменения текущей карты пропадут. Продолжить?');
}
$('maps').addEventListener('change', e => {
  if (!canLeaveMap()) { e.target.value=S.name; return; }
  loadMap(e.target.value);
});
$('newGo').onclick = createNewMap;
$('newName').addEventListener('keydown', e => { if (e.key === 'Enter') createNewMap(); });
$('undo').onclick = doUndo;
$('redo').onclick = doRedo;
$('pick').onclick = pickFolder;
$('save').onclick = save;
$('shoreAll').onclick = shoreAllBodies;
$('shoreClear').onclick = shoreClearAll;
$('revert').onclick = revert;
window.addEventListener('resize', () => { resize(); draw(); });

// ------------------------------------------------------------------ старт

resize();
buildHints();
syncSliders();
for (const b of document.querySelectorAll('#tabs button')) {
  b.onclick = () => setTab(b.dataset.tab);
}
setTab('relief');

loadMapList().catch(e => msg('Не удалось загрузить список карт: ' + e.message, 'bad'));
