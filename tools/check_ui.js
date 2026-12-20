'use strict';
/* Сверка разметки и скриптов: вкладки и идентификаторы.

   Запуск из корня установки игры:
       node vibemapper/tools/check_ui.js

   Ловит ошибку, которая уже случилась при разбивке панели на вкладки:
   галочку texPreview убрали из index.html, а в app.js осталось
   $('texPreview').checked — и первый же мазок кистью тайлов падал с
   TypeError. Полноценно поднять app.js в node нельзя (там холст и
   WebGL-подобные вызовы), но такие висячие ссылки ловятся статически.

   Проверяем три вещи:

     1. каждый $('id') из скриптов есть в разметке;
     2. каждый раздел панели помечен вкладкой или сознательно общий;
     3. значения data-tab — только из числа существующих вкладок. */

const fs = require('fs');
const path = require('path');

const root = process.cwd();
const dir = path.join(__dirname, '..', 'static');
const html = fs.readFileSync(path.join(dir, 'classic.html'), 'utf8');

let bad = 0;
const check = (ok, what) => {
  console.log(`${ok ? 'OK  ' : 'СБОЙ'}  ${what}`);
  if (!ok) bad++;
};

// --------------------------------------------------------- идентификаторы

const inHtml = new Set();
for (const m of html.matchAll(/\bid="([^"]+)"/g)) inHtml.add(m[1]);

const scripts = fs.readdirSync(dir).filter(f => f.endsWith('.js'));
const missing = [];
const used = new Set();
for (const f of scripts) {
  const src = fs.readFileSync(path.join(dir, f), 'utf8');
  for (const m of src.matchAll(/\$\('([A-Za-z][\w-]*)'\)/g)) {
    used.add(m[1]);
    if (!inHtml.has(m[1])) missing.push(`${f}: $('${m[1]}')`);
  }
}
check(missing.length === 0,
  missing.length ? `висячие ссылки на разметку:\n      ${missing.join('\n      ')}`
                 : `все ${used.size} идентификаторов из скриптов есть в разметке`);

const orphan = [...inHtml].filter(id => !used.has(id) &&
  !['side', 'main', 'view', 'tabs', 'hud', 'legend', 'compass', 'msg',
    'pickWrap', 'tileExactBox'].includes(id));
if (orphan.length) console.log(`      к сведению: в разметке не используются скриптами — ${orphan.join(', ')}`);

// ---------------------------------------------------------------- вкладки

const tabs = [...html.matchAll(/<button data-tab="(\w+)"/g)].map(m => m[1]);
/* Порядок вкладок — по ходу работы над картой: земля, дороги по ней, вода,
   покрытие, объекты, свет. Вода стоит после дорог потому, что русло удобно
   топить уже вдоль проложенной трассы, а не наоборот. */
const WANT_TABS = 'relief,roads,water,tiles,objects,texture';
check(tabs.join(',') === WANT_TABS, `вкладки: ${tabs.join(', ')}`);

/* Разделы без data-tab видны на всех вкладках. Их должно быть немного и
   строго по делу: карта, отмена, сохранение. */
const secs = [...html.matchAll(/<div class="sec"([^>]*)>\s*(?:<label[^>]*>([^<]*)<)?/g)];
const common = [], byTab = {};
for (const m of secs) {
  const attr = m[1] || '';
  const title = (m[2] || '(без заголовка)').trim();
  const t = /data-tab="([^"]+)"/.exec(attr);
  if (!t) { common.push(title); continue; }
  for (const one of t[1].split(' ')) (byTab[one] || (byTab[one] = [])).push(title);
}
check(common.length <= 3, `общих разделов ${common.length}: ${common.join(' | ')}`);
for (const t of tabs) {
  check((byTab[t] || []).length > 0, `вкладка ${t}: ${(byTab[t] || []).join(' | ')}`);
}
const unknown = Object.keys(byTab).filter(t => !tabs.includes(t));
check(unknown.length === 0,
  unknown.length ? `data-tab со значением вне вкладок: ${unknown.join(', ')}`
                 : 'все data-tab указывают на существующие вкладки');

// ------------------------------------------- подсказки под значком «i»

/* Пояснения при старте переезжают из панели под значок у заголовка раздела
   (buildHints в app.js). Значок вешается на первый label раздела, не считая
   галочек, — если такого label нет, пояснение просто исчезнет и никто не
   заметит.

   Разметку режем на разделы простым split: полноценный парсер тут не нужен,
   а зависимостей у проверок нет и заводить их не хочется. */
{
  const parts = html.split('<div class="sec"').slice(1);
  const noLabel = [];
  let withHints = 0, hints = 0;
  for (const part of parts) {
    const body = part.slice(0, part.indexOf('\n  </div>'));
    const title = (/<label[^>]*>([^<]*)/.exec(body) || [, '(без заголовка)'])[1].trim();
    const stat = (body.match(/<div class="hint"[^>]*>/g) || [])
      .filter(h => h.indexOf('id=') < 0);
    if (!stat.length) continue;
    hints += stat.length;
    withHints++;
    // label, который не галочка: именно к нему цепляется значок
    if (!/<label(?![^>]*class="chk")[^>]*>/.test(body)) noLabel.push(title);
  }
  check(parts.length > 5, `разделов в разметке: ${parts.length}`);
  check(noLabel.length === 0,
    noLabel.length ? `пояснения потеряются, у раздела нет заголовка: ${noLabel.join(', ')}`
                   : `${hints} пояснений в ${withHints} разделах — каждому есть куда прицепиться`);

  const app0 = fs.readFileSync(path.join(dir, 'app.js'), 'utf8');
  check(app0.includes('function buildHints()') && app0.includes('buildHints();'),
    'buildHints определён и вызывается при старте');
  check(app0.includes('label.firstChild.nodeValue = txt'),
    'заголовок кисти правится текстовым узлом — значок переживает смену вкладки');
}

// ------------------------------------------------ одно место сохранения

/* Главная претензия к редактору была «непонятно, куда жать, чтобы сохранить»:
   запись была размазана по вкладкам. Проверяем, что она снова не расползлась. */
{
  const app0 = fs.readFileSync(path.join(dir, 'app.js'), 'utf8');
  check(inHtml.has('pending') && inHtml.has('save'),
    'внизу панели есть кнопка записи и список несохранённого');
  const strays = ['tileSave', 'roadSave'].filter(id => inHtml.has(id));
  check(strays.length === 0,
    strays.length ? `запись снова расползлась по вкладкам: ${strays.join(', ')}`
                  : 'отдельных кнопок записи тайлов и дорог в разметке нет');
  const missing = ['pendingList', 'anyPending', 'updatePending']
    .filter(fn => !app0.includes('function ' + fn + '('));
  check(missing.length === 0,
    missing.length ? `нет функций: ${missing.join(', ')}` : 'список несохранённого собирается');

  const saveFn = app0.slice(app0.indexOf('async function save()'),
                            app0.indexOf('async function revert()'));
  const notSaved = ['saveHeights', 'saveWater', 'tileSave', 'roadSaveNet', 'grassSave',
    'sceneSave', 'worldSave'].filter(c => !saveFn.includes(c));
  check(notSaved.length === 0,
    notSaved.length ? `«Сохранить всё» не пишет: ${notSaved.join(', ')}`
                    : '«Сохранить всё» пишет рельеф, воду, тайлы, дороги, ' +
                      'растительность, объекты и природу');

  /* Кнопка записи включается ТАМ ЖЕ, где собирается список несохранённого.
     Пока это были две функции, модуль растительности звал updatePending,
     список обновлялся, а «Сохранить всё» оставалось серым. */
  const upd = app0.slice(app0.indexOf('function updatePending()'),
                         app0.indexOf('function updateButtons()'));
  check(upd.includes("disabled = SAVING || !anyPending()"),
    'кнопка записи включается внутри updatePending');
  const btnTwice = app0.split("$('save').disabled").length - 1;
  check(btnTwice <= 1, btnTwice <= 1
    ? 'состояние кнопки записи задаётся в одном месте'
    : `состояние кнопки записи задаётся в ${btnTwice} местах — разъедутся`);

  const modules = ['tileui.js', 'roadui.js', 'grassui.js', 'sceneui.js', 'worldui.js'];
  const silent = modules.filter(f => {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    return !src.includes('updatePending(') && !src.includes('updateButtons(');
  });
  check(silent.length === 0, silent.length
    ? `свои правки не показывают внизу панели: ${silent.join(', ')}`
    : 'каждый слой обновляет список несохранённого сам');

  const flags = ['dirtyHeights', 'dirtyWater', 'dirtyTiles', 'GRA.dirty', 'SCN.dirty',
    'WLD.dirty']
    .filter(f => !app0.slice(app0.indexOf('function pendingList()'),
                             app0.indexOf('function anyPending()')).includes(f));
  check(flags.length === 0,
    flags.length ? `в списке несохранённого не учтено: ${flags.join(', ')}`
                 : 'в списке несохранённого учтены все флаги правок');
}

// ------------------------------- список карт прячется, пока карт нет

/* Пока папка игры не открыта, выпадающий список карт пуст — показывать его
   незачем, как и «создать карту»: без папки она всё равно не создастся.
   Проверяем, что оба скрыты в самой разметке (иначе мелькнут при загрузке)
   и что показывает их одна функция. */
{
  const app0 = fs.readFileSync(path.join(dir, 'app.js'), 'utf8');
  const hidden = id => new RegExp(`id="${id}"[^>]*style="display:none"`).test(html);
  check(hidden('maps') && hidden('newMapBox'),
    'список карт и создание карты скрыты в разметке до открытия папки');
  check(app0.includes('function showMapControls('),
    'показом этих двух управляет одна функция');
  const calls = app0.split('showMapControls(').length - 1;
  check(calls >= 3, `showMapControls вызывается в ${calls - 1} местах`);
  check(/function showFolderPrompt\(\) \{[\s\S]{0,200}showMapControls\(false\)/.test(app0),
    'при запросе папки список прячется');
}

// ------------------------------- кисть природы из world.xml

/* Вторая кисть на вкладке объектов: камни и растения из world.xml. Их
   правка должна ходить теми же путями, что и деревья, — отмена, список
   несохранённого, общая кнопка записи, — иначе где-нибудь потеряется. */
{
  const app0 = fs.readFileSync(path.join(dir, 'app.js'), 'utf8');
  const wui = fs.readFileSync(path.join(dir, 'worldui.js'), 'utf8');
  for (const id of ['natureGroup', 'natureCount', 'natureCountV', 'pNature', 'worldinfo']) {
    check(inHtml.has(id), `в разметке есть #${id}`);
  }
  check(/TAB_TOOLS\s*=\s*\{[\s\S]{0,800}objects:\s*\['trees',\s*'nature'\]/.test(app0),
    'на вкладке объектов два инструмента: деревья и природа');
  check(/tool === 'nature'[\s\S]{0,120}naturePaint\(/.test(app0),
    'мазок кистью природы уходит в naturePaint');
  check(/key === 'world'[\s\S]{0,400}worldInvalidate/.test(app0),
    'природа входит в отмену');
  check(/natureOverlay\(/.test(app0), 'точки природы рисуются на холсте');
  check(/world\.xml/.test(app0) && /WLD\.dirty/.test(app0),
    'world.xml есть в списке несохранённого');
  check(/worldLoadForMap/.test(app0), 'world.xml читается при открытии карты');

  // цвета точек: камни красные, растения синие
  const dot = /NATURE_DOT\s*=\s*\{([\s\S]{0,300}?)\};/.exec(wui);
  check(!!dot, 'цвета точек заданы одной таблицей');
  const stone = /stone:\s*\['rgba\((\d+),\s*(\d+),\s*(\d+)/.exec(dot[1]);
  const plant = /plant:\s*\['rgba\((\d+),\s*(\d+),\s*(\d+)/.exec(dot[1]);
  check(stone && +stone[1] > +stone[3] + 60, `камни красные: ${stone && stone[0]}`);
  check(plant && +plant[3] > +plant[1] + 60, `растения синие: ${plant && plant[0]}`);
}

// ------------------------------- превью текстуры на вкладке объектов

/* Сажая дерево, надо видеть, куда оно ложится — на траву или на камень.
   Поэтому превью текстуры включается и на вкладке объектов, галочкой.
   Решение «показывать или нет» должно быть В ОДНОМ месте: и рисование, и
   пересчёт превью смотрят на одну функцию, иначе холст покажет старое. */
{
  const tex = fs.readFileSync(path.join(dir, 'texui.js'), 'utf8');
  const app0 = fs.readFileSync(path.join(dir, 'app.js'), 'utf8');
  const scn = fs.readFileSync(path.join(dir, 'sceneui.js'), 'utf8');
  check(/id="objTexture"/.test(html), 'галочка «показывать текстуру» есть в разметке');
  check(/function texPreviewWanted\(/.test(tex), 'где показывать превью, решает одна функция');
  check(/texPreviewWanted\(\)[\s\S]{0,80}texDrawOverlay/.test(app0),
    'холст рисует текстуру по этой же функции');
  check(!/viewMode === 'texture'[\s\S]{0,60}texDrawOverlay/.test(app0),
    'старой прямой проверки вкладки в отрисовке не осталось');
  check(/function texUpdatePreview\(\) \{\s*if \(!texPreviewWanted\(\)/.test(tex),
    'пересчёт превью смотрит туда же');
  check(/objTexture'\)\.addEventListener/.test(tex), 'галочка перерисовывает холст');
  check(/wasTrees[\s\S]{0,300}texUpdatePreview\(\)/.test(app0),
    'после мазка деревьями превью обновляется — видно тень под новым лесом');
  check(/texPreviewWanted/.test(scn),
    'точки деревьев поверх текстуры обводятся, чтобы не сливаться с травой');
}

// ------------------------------- тень под объектами в текстуре

/* Деревья затемняют землю под собой. Пятно лежит в ПОКРЫТИИ, поэтому при
   любой правке деревьев покрытие надо пересчитать — иначе тень отстанет от
   леса на один мазок. */
{
  const tex = fs.readFileSync(path.join(dir, 'texui.js'), 'utf8');
  const scn = fs.readFileSync(path.join(dir, 'sceneui.js'), 'utf8');
  check(/id="texObjShade"/.test(html) && /id="texObjShadeV"/.test(html),
    'ползунок «Тень объектов» есть в разметке');
  check(/buildObjectShade\(/.test(tex) && /opts\.objShade/.test(tex),
    'покрытие строится с полем теней');
  check(/texShadeObjects/.test(tex) && /SCN\.trees/.test(tex),
    'объекты для теней берутся из сцены');
  check(/texObjShade[\s\S]{0,400}TEX\.dirtyAlbedo = true/.test(tex),
    'ползунок пересчитывает покрытие, а не только тени');
  const spots = (scn.match(/TEX\.dirtyAlbedo = true/g) || []).length;
  check(spots >= 3, `правка деревьев сбрасывает покрытие в ${spots} местах`);
  check(/function treePaint\([\s\S]{0,2000}TEX\.dirtyAlbedo = true/.test(scn),
    'мазок кистью деревьев помечает покрытие устаревшим');
}

// ------------------------------- скролл только у разделов вкладки

/* Панель разрезана на две части: #pane со скроллом (разделы текущей вкладки)
   и #foot, прижатый к низу (карта, отмена, сохранение, сообщения). Кнопка
   «Сохранить всё» не должна уезжать под низ длинной вкладки, поэтому важно,
   что ни один раздел с data-tab не попал в низ и наоборот. */
{
  const pane = html.indexOf('<div id="pane">');
  const foot = html.indexOf('<div id="foot">');
  check(pane > 0 && foot > pane, 'панель разрезана на #pane и #foot, низ последний');

  const inPane = [], inFoot = [];
  for (const m of secs) {
    const at = html.indexOf(m[0]);
    const title = (m[2] || '(без заголовка)').trim();
    (at < foot ? inPane : inFoot).push([title, /data-tab=/.test(m[1] || '')]);
  }
  check(inPane.every(s => s[1]) && inPane.length > 0,
    `в прокрутке только разделы вкладок (${inPane.length})`);
  check(inFoot.every(s => !s[1]),
    `внизу только общие разделы: ${inFoot.map(s => s[0]).join(' | ')}`);
  check(html.indexOf('<div id="msg">') > foot, 'сообщения тоже внизу');

  // сам скролл: он у #pane, а не у панели целиком
  const css = id => (new RegExp(`${id}\\s*\\{([^}]*)\\}`).exec(html) || [, ''])[1];
  check(/overflow\s*:\s*hidden/.test(css('#side')) && !/overflow-y\s*:\s*auto/.test(css('#side')),
    'панель целиком больше не прокручивается');
  check(/overflow-y\s*:\s*auto/.test(css('#pane')) && /min-height\s*:\s*0/.test(css('#pane')),
    'прокрутка у #pane, и он умеет сжиматься (min-height:0)');
  check(/flex\s*:\s*0 0 auto/.test(css('#foot')) && /max-height/.test(css('#foot')),
    'низ не растягивается и ограничен по высоте, чтобы не съесть инструменты');
}

// -------------------------------------------- вкладка = режим холста

const app = fs.readFileSync(path.join(dir, 'app.js'), 'utf8');
check(/function setTab\(tab\)/.test(app) && /setViewMode\(TAB_VIEW\[tab\] \|\| tab\)/.test(app),
  'setTab переключает и панель, и холст');
/* Вид обычно равен вкладке; исключение одно — вода рисуется холстом рельефа.
   Если исключений станет больше, это перестанет быть таблицей на один ключ,
   и проверку надо будет переписать, а не расширять список. */
const view = /const TAB_VIEW = \{([^}]*)\}/.exec(app);
check(view && view[1].replace(/\s/g, '').replace(/,$/, '') === "water:'relief'",
  view ? `таблица видов: {${view[1].trim()}}` : 'таблицы TAB_VIEW нет');
check(!/#viewmodes/.test(app), 'старого отдельного переключателя вида не осталось');

console.log(bad ? `\nпроблем: ${bad}` : '\nРазметка и скрипты сходятся.');
process.exit(bad ? 1 : 0);
