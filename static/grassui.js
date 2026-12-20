'use strict';
/* Растительность в интерфейсе: чтение, генерация, запись grass.xml.

   Логика формата и расстановки — в static/grass.js, здесь только связь с
   панелью и с общей кнопкой записи.

   Растительность не входит в отмену: она не рисуется по одному кустику, а
   пересчитывается кнопкой целиком, и при том же зерне даёт то же самое.
   Зато в файл она уходит только по «Сохранить всё», а перед первой
   перезаписью источник кладёт в бэкап. */

const GRA = {
  file: 'grass.xml',
  old: null,        // то, что лежало в файле карты
  models: null,     // наше, ещё не записанное
  cells: null,
  dirty: false,
  stats: null,
};

/** Ползунок 0..100 -> доля 0..1. */
function grassAmount() {
  const el = $('grassAmount');
  return el ? +el.value / 100 : 0.4;
}

async function grassLoadForMap(name) {
  GRA.old = null; GRA.models = null; GRA.cells = null;
  GRA.dirty = false; GRA.stats = null;
  let buf = null;
  try { buf = await SRC.readMapFile(name, GRA.file); } catch (e) { /* нет файла */ }
  if (buf) {
    try {
      GRA.old = parseGrass(buf);
    } catch (e) {
      GRA.old = null;           // не наш контейнер — перезапишем своим
    }
  }
  grassInfo();
}

function grassInfo() {
  const el = $('grassinfo');
  if (!el) return;
  const bits = [];
  if (GRA.old) {
    const n = grassCount(GRA.old.cells);
    bits.push(n ? `в файле ${n} кустиков в ${GRA.old.cells.length} ячейках`
                : 'в файле пусто');
  } else {
    bits.push('файла нет — будет создан');
  }
  if (GRA.cells) {
    bits.push(`сгенерировано ${GRA.stats.placed} кустиков в ${GRA.cells.length} ячейках, ` +
      `скоплений ${GRA.stats.clumps}, набор ${GRA.stats.region}`);
    if (GRA.stats.onRoad) bits.push(`с дороги убрано ${GRA.stats.onRoad}`);
  }
  el.textContent = bits.join('\n');
}

/* Отрезки дорог для генератора: полотно должно остаться чистым.

   Берём проложенную сеть из levelroads.xml. Обрывы (AsCliff) пропускаем —
   это не дороги, и трава вдоль них у авторов растёт как везде. */
function grassRoadSegments() {
  if (typeof ROA === 'undefined' || !ROA.net) return null;
  const out = [];
  for (const [i, j] of ROA.net.links) {
    const a = ROA.net.nodes[i], b = ROA.net.nodes[j];
    if (a.cliff || b.cliff) continue;
    out.push([a.x, a.z, b.x, b.z]);
  }
  return out;
}

/* Расстановка. Тайлы обязательны: именно они говорят, где трава уместна,
   а где голый камень. */
function grassGenerate() {
  if (!S.n || !S.tiles) { msg('Растительность ставится по тайлам, а их нет.', 'bad'); return; }
  if (S.tilesMismatch) { msg('Сетка тайлов не совпадает с рельефом.', 'bad'); return; }

  const region = (typeof TIL !== 'undefined' && TIL.region) || 'region1';
  const side = S.tiles.side;
  const groups = tileGroupCache();          // группа каждой ячейки, кэш на карту
  const out = generateGrass(S.tiles, S.h, S.n, S.w, S.wn, {
    amount: grassAmount(),
    seed: S.brush.seed,
    region,
    groupOf: (r, c) => groups[r * side + c] || 'ground',
    roadSegments: grassRoadSegments(),
  });
  GRA.models = out.models;
  GRA.cells = out.cells;
  GRA.stats = { placed: out.placed, clumps: out.clumps, region, onRoad: out.onRoad };
  GRA.dirty = true;
  grassInfo();
  updatePending();
  draw();
  msg(`Растительность расставлена: ${out.placed} кустиков в ${out.cells.length} ячейках ` +
    `(${region}). Записывается по «Сохранить всё».`, 'ok');
}

/** Убрать всю растительность — записать пустой файл. */
function grassClear() {
  GRA.models = [];
  GRA.cells = [];
  GRA.stats = { placed: 0, clumps: 0, region: '—' };
  GRA.dirty = true;
  grassInfo();
  updatePending();
  draw();
  msg('Растительность убрана. Записывается по «Сохранить всё».', 'ok');
}

async function grassSave() {
  if (!GRA.dirty || !GRA.cells) return null;
  const bytes = buildGrass(GRA.models, GRA.cells, GRA.old);
  const res = await SRC.writeMapFile(S.name, GRA.file, bytes);
  if (!res.verified) throw new Error('grass.xml: записанное не совпало с отправленным');
  GRA.old = parseGrass(bytes.buffer.slice(bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength));
  GRA.dirty = false;
  grassInfo();
  return `растительность → grass.xml, ${GRA.stats.placed} кустиков, ` +
    `${(res.bytes / 1024).toFixed(0)} КБ` + (res.backupCreated ? ', бэкап создан' : '');
}

/* Показ на холсте: по кустику точка, на вкладке тайлов.

   Рисуем именно кустики, а не залитые ячейки: скопления иначе не отличить
   от сплошного ковра, а весь смысл ползунка в том, чтобы видеть разницу.

   Координаты держим в кэше: в авторской r2m1 кустиков 441 507, и разбирать
   вложенные списки на каждый кадр при перетаскивании карты нельзя. Если
   точек больше предела, показываем каждую k-ю — рисунок тот же, а рука не
   спотыкается. */
const GRASS_DRAW_MAX = 20000;

function grassPoints() {
  const cells = GRA.cells || (GRA.old && GRA.old.cells);
  if (!cells) { GRA.pts = null; GRA.ptsFor = null; return null; }
  if (GRA.ptsFor === cells) return GRA.pts;
  let n = 0;
  for (const c of cells) for (const s of c.subs) n += s.items.length;
  const pts = new Float32Array(n * 2);
  let k = 0;
  for (const c of cells) for (const s of c.subs) for (const it of s.items) {
    pts[k++] = it.x; pts[k++] = it.z;
  }
  GRA.pts = pts; GRA.ptsFor = cells;
  return pts;
}

function grassOverlay(ctx) {
  const pts = grassPoints();
  if (!pts || !pts.length || !S.n) return;
  const { zoom, px, py } = S.view;
  const cell = S.cell;
  const total = pts.length / 2;
  const step = Math.max(1, Math.ceil(total / GRASS_DRAW_MAX));
  const rad = Math.max(0.6, zoom * 0.22);
  const top = S.n - 1;
  ctx.fillStyle = 'rgba(126, 224, 122, .85)';
  for (let i = 0; i < total; i += step) {
    const x = px + (pts[i * 2] / cell) * zoom;
    const y = py + (top - pts[i * 2 + 1] / cell) * zoom;
    if (x < -4 || y < -4 || x > view.width + 4 || y > view.height + 4) continue;
    ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
}

function grassInit() {
  const gen = $('grassGen');
  if (gen) gen.addEventListener('click', grassGenerate);
  const clr = $('grassClear');
  if (clr) clr.addEventListener('click', grassClear);
  const amt = $('grassAmount');
  if (amt) {
    const show = () => { $('grassAmountV').textContent = amt.value; };
    amt.addEventListener('input', show);
    show();
  }
}

grassInit();
