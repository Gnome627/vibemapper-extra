'use strict';
/* Проверка создания новой карты: static/newmap.js и static/cp1251.js.

   Запуск из корня установки игры:
       node vibemapper/tools/check_newmap.js

   Карта создаётся во ВРЕМЕННОМ каталоге, а не в игре: туда кладутся копии
   data/weather.xml и data/posteffects.xml, и всё пишется в них. Игровые файлы
   только читаются.

   Проверяем ровно тот код, который работает в браузере, — поэтому подставляем
   свой SRC с теми же тремя методами, что нужны nmCreate: listMaps,
   readRootFile, writeRootFile.

   Главная проверка — сравнение с чистой картой `data/maps/1`, которая ставится
   вместе с игрой: пустые слои мы обязаны собрать байт в байт такими же. */

const fs = require('fs');
const os = require('os');
const path = require('path');

const root = process.cwd();
const V = f => require(path.join(__dirname, '..', 'static', f));

// newmap.js рассчитан на браузер: там глобальны и cp1251, и tilemap с tilecat
const { cp1251Encode, cp1251Decode } = V('cp1251.js');
const TM = V('tilemap.js');
const TC = V('tilecat.js');
global.cp1251Encode = cp1251Encode;
global.cp1251Decode = cp1251Decode;
global.serializeTilemap = TM.serializeTilemap;
global.blankTilemap = TM.blankTilemap;
const NM = V('newmap.js');
const { parseSsl } = V('source.js');

let bad = 0;
const check = (ok, message) => {
  if (!ok) bad++;
  console.log((ok ? 'OK    ' : 'СБОЙ  ') + message);
};

// ------------------------------------------------------- источник файлов

/* Тот же интерфейс, что у ServerSource и FolderSource, только поверх fs. */
function fileSource(base) {
  return {
    async listMaps() {
      const dir = path.join(base, 'data', 'maps');
      if (!fs.existsSync(dir)) return { maps: [] };
      return { maps: fs.readdirSync(dir).filter(f => !f.endsWith('.ssl')) };
    },
    async readRootFile(rel) {
      const p = path.join(base, rel.replace(/\//g, path.sep));
      if (!fs.existsSync(p)) return null;
      return new Uint8Array(fs.readFileSync(p));
    },
    async writeRootFile(rel, bytes, opts) {
      const p = path.join(base, rel.replace(/\//g, path.sep));
      fs.mkdirSync(path.dirname(p), { recursive: true });
      let backupCreated = false;
      if (opts && opts.backup && fs.existsSync(p)) {
        const bdir = path.join(path.dirname(p), 'vibemapper_backup');
        fs.mkdirSync(bdir, { recursive: true });
        const dest = path.join(bdir, path.basename(p));
        if (!fs.existsSync(dest)) { fs.copyFileSync(p, dest); backupCreated = true; }
      }
      fs.writeFileSync(p, Buffer.from(bytes));
      const back = new Uint8Array(fs.readFileSync(p));
      if (back.length !== bytes.length) throw new Error(rel + ': длина не сошлась');
      return { verified: true, backupCreated, bytes: bytes.length };
    },
  };
}

// ------------------------------------------------- разбор XML без зависимостей

/* Полноценный парсер тут не нужен, а тянуть зависимость в проект без
   зависимостей — тем более. Проверяем то, что реально ломается при генерации:
   объявленную кодировку, баланс тегов и один корневой элемент. */
function xmlWellFormed(text) {
  const body = text.replace(/<\?[\s\S]*?\?>/g, '').replace(/<!--[\s\S]*?-->/g, '');
  const stack = [];
  let roots = 0;
  const re = /<(\/?)([A-Za-z_][\w.-]*)([^>]*?)(\/?)>/g;
  let m;
  while ((m = re.exec(body)) !== null) {
    const [, closing, tag, attrs, selfClose] = m;
    if (closing) {
      if (stack.pop() !== tag) return `закрывается ${tag}, а открыт ${stack.at(-1)}`;
      if (!stack.length) roots++;
    } else if (selfClose || /\/$/.test(attrs)) {
      if (!stack.length) roots++;
    } else {
      stack.push(tag);
    }
  }
  if (stack.length) return 'не закрыт ' + stack.join(', ');
  if (roots !== 1) return `корневых элементов ${roots}`;
  return null;
}

function attrsOf(tagText) {
  const out = {};
  const re = /([\w.-]+)="([^"]*)"/g;
  let m;
  while ((m = re.exec(tagText)) !== null) out[m[1]] = m[2];
  return out;
}

// ------------------------------------------------------------------ прогон

async function main() {
  if (!fs.existsSync(path.join(root, 'data', 'weather.xml'))) {
    console.log('запускать из корня установки игры');
    return 1;
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vibemapper_newmap_'));
  try {
    for (const rel of ['data/weather.xml', 'data/posteffects.xml']) {
      const dst = path.join(tmp, rel.replace(/\//g, path.sep));
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(path.join(root, rel.replace(/\//g, path.sep)), dst);
    }
    fs.mkdirSync(path.join(tmp, 'data', 'maps'), { recursive: true });

    const catalogue = TC.parseTileCatalogue(
      cp1251Decode(fs.readFileSync(path.join(root, 'data', 'tiles', 'tileinfo.xml'))),
      cp1251Decode(fs.readFileSync(path.join(root, 'data', 'tiles', 'tilesprops.xml'))));
    const roadsXml = new Uint8Array(
      fs.readFileSync(path.join(__dirname, '..', 'static', 'roads_full.xml')));

    const SRC = fileSource(tmp);
    const report = await NM.nmCreate(SRC, {
      name: 'testmap', levelSize: 32, region: 'region1', catalogue, roadsXml,
    });

    const mapDir = path.join(tmp, 'data', 'maps', 'testmap');
    const files = fs.readdirSync(mapDir).sort();
    const read = f => new Uint8Array(fs.readFileSync(path.join(mapDir, f)));
    console.log(`      файлов в карте: ${files.length}, всего ` +
      `${(report.totalBytes / 1048576).toFixed(1)} МБ`);

    // ------------------------------------------------------ набор файлов

    /* Обязательный минимум — то, что есть у ВСЕХ 19 карт установки. Список
       посчитан пересечением их папок, а не выдуман. */
    const must = ['colormap.raw', 'displace.bin', 'dynamicscene.xml', 'grass.xml',
      'level.tile', 'levelroads.xml', 'passmap.raw', 'water.raw', 'world.xml'];
    let miss = must.filter(f => !files.includes(f));
    check(!miss.length, miss.length ? 'не хватает: ' + miss.join(', ')
      : 'есть всё, что есть у каждой карты игры');

    const extra = ['roads.xml', 'triggers.xml', 'weatherdetail.xml', 'level.cliff',
      'cliffpos.xml', 'normalmap.bin', 'shoreline.bin', 'QuestStates.xml',
      'object_names.xml', 'strings.xml'];
    miss = extra.filter(f => !files.includes(f));
    check(!miss.length, miss.length ? 'не хватает: ' + miss.join(', ')
      : 'есть служебные файлы рабочей карты');

    const lm = files.filter(f => f.startsWith('lightmap_'));
    check(lm.length === 4, 'четыре лайтмапа-заглушки: ' + lm.join(', '));

    // ---------------------------------------------- сверка с чистой картой 1

    /* Чистая карта `1` — 64x64 ячейки, LEVELSIZE=4. Наши генераторы на том же
       размере обязаны выдать те же байты. */
    const one = path.join(root, 'data', 'maps', '1');
    if (fs.existsSync(one)) {
      const orig = f => new Uint8Array(fs.readFileSync(path.join(one, f)));
      const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
      const pairs = [
        ['colormap.raw', NM.nmColormap(64)],
        ['passmap.raw', NM.nmPassmap(512)],
        ['shoreline.bin', NM.nmShoreline()],
        ['grass.xml', NM.nmGrass()],
        ['displace.bin', NM.nmHeights(64)],
      ];
      const wrong = pairs.filter(([f, got]) => !same(orig(f), got)).map(([f]) => f);
      check(!wrong.length, wrong.length ? 'разошлись с картой `1`: ' + wrong.join(', ')
        : 'пустые слои совпали с картой `1` байт в байт: '
          + pairs.map(([f]) => f).join(', '));

      /* Нормали — особый случай.

         В карте `1` они нулевые везде, КРОМЕ внешней кромки сетки: там у
         вершины нет соседа и родной редактор оставил мусор. Мы кладём нули и
         туда. Что ноль означает именно «ровно», проверено на r4m1: у нулевых
         вершин средний уклон 0.1°, у ненулевых 21.1°. */
      const want = orig('normalmap.bin'), got = NM.nmNormalmap(64);
      const head = want.length === got.length
        && want.subarray(0, 64).every((v, i) => v === got[i]);
      check(head, `нормали: длина и заголовок совпали с картой \`1\` (${got.length} байт)`);
      const n1 = 64, off = 64, count = (n1 + 1) * (n1 + 1);
      let diff = 0, inner = 0;
      for (let i = 0; i < count; i++) {
        let d = false;
        for (let k = 0; k < 4; k++) if (want[off + i * 4 + k] !== got[off + i * 4 + k]) d = true;
        if (!d) continue;
        diff++;
        if ((i / (n1 + 1) | 0) < n1 - 1 && i % (n1 + 1) < n1 - 1) inner++;
      }
      check(inner === 0, inner ? `нормали разошлись внутри карты в ${inner} вершинах`
        : `нормали совпали везде, кроме кромки (${diff} вершин из ${count} — край сетки)`);
    } else {
      check(false, 'нет data/maps/1 — не с чем сверять пустые слои');
    }

    // ----------------------------------------------------------- размеры

    const n = report.n, world = report.worldSize;
    const size = f => fs.statSync(path.join(mapDir, f)).size;
    check(size('displace.bin') === n * n * 4, `рельеф ${n} x ${n}, ${size('displace.bin')} байт`);
    check(size('water.raw') === (n / 4) ** 2 * 2, 'вода по сетке n/4');
    check(size('colormap.raw') === n * n * 4, 'цвет вершин по сетке рельефа');
    check(size('passmap.raw') === (world / 16) ** 2,
      `проходимость по ячейке 16 юнитов (${size('passmap.raw')} байт)`);
    check(size('normalmap.bin') === 60 + 4 + (n + 1) ** 2 * 4 + 34,
      `нормали по сетке (n+1)^2 (${size('normalmap.bin')} байт)`);

    const h = new Float32Array(read('displace.bin').buffer.slice(0));
    check(h.every(v => v === NM.NM_FLAT_HEIGHT),
      `рельеф ровный на высоте ${NM.NM_FLAT_HEIGHT}`);

    // ------------------------------------------------------- XML и cp1251

    const broken = [];
    for (const f of files) {
      if (!f.toLowerCase().endsWith('.xml') || f === 'grass.xml') continue;
      const raw = read(f);
      const text = cp1251Decode(raw);
      if (!/encoding="windows-1251"/.test(text.slice(0, 80))) {
        broken.push(f + ': не объявлена windows-1251');
      }
      const err = xmlWellFormed(text);
      if (err) broken.push(f + ': ' + err);
      // ровно то, ради чего писался кодировщик: русский пережил запись
      const again = cp1251Encode(text);
      if (again.length !== raw.length || !again.every((v, i) => v === raw[i])) {
        broken.push(f + ': cp1251 не сходится обратно');
      }
    }
    check(!broken.length, broken.length ? broken.join('; ')
      : `все ${files.filter(f => f.endsWith('.xml')).length - 1} XML разбираются, `
        + 'объявлены в cp1251 и сходятся обратно байт в байт');

    const ru = files.filter(f => f.endsWith('.xml') && f !== 'grass.xml'
      && /[А-Яа-я]/.test(cp1251Decode(read(f))));
    check(ru.length >= 5,
      `русские комментарии записаны в cp1251 в ${ru.length} файлах: ` + ru.slice(0, 4).join(', '));

    // ------------------------------------------------------------- .ssl

    const sslRaw = new Uint8Array(fs.readFileSync(path.join(tmp, 'data', 'maps', 'testmap.ssl')));
    const keys = parseSsl(sslRaw);
    check(keys.LEVELNAME === 'testmap', 'LEVELNAME — имя карты, а не Untitled');
    check(keys.WEATHERTYPE === 'testmap_clear', 'WEATHERTYPE указывает на свою погоду');
    check(+keys.LEVELSIZE * 16 === n, 'LEVELSIZE сходится с рельефом');
    check(Math.abs(+keys.MAXSAFEX - (world - 40)) < 0.01,
      'безопасная зона обрезана по краю карты');
    check(keys.PATH === 'data\\maps\\testmap', 'PATH указывает на свою папку');
    check(!xmlWellFormed(cp1251Decode(sslRaw)), '.ssl разбирается как XML');

    const tm = TM.parseTilemap(read('level.tile').buffer);
    check(tm.side === n / 4 && tm.palette.length === 1,
      `тайлмап ${tm.side}x${tm.side}, один тайл: ${tm.palette[0]}`);
    const again = TM.serializeTilemap(tm);
    check(again.length === size('level.tile'), 'тайлмап читается и пишется без потерь');

    // --------------------------------------------------- погода и эффекты

    const wText = cp1251Decode(fs.readFileSync(path.join(tmp, 'data', 'weather.xml')));
    check(!xmlWellFormed(wText), 'weather.xml остался целым XML');
    const item = /\t<WeatherItem\s+class="WeatherClear"\s+name="testmap_clear"[\s\S]*?<\/WeatherItem>/
      .exec(wText);
    check(!!item, 'в weather.xml появилась погода testmap_clear');
    if (item) {
      const pe = attrsOf(/<PostEffect\b[\s\S]*?\/>/.exec(item[0])[0]);
      const want = NM.nmPostNames('testmap');
      const got = [pe.sunrise, pe.day, pe.sunset, pe.night];
      check(got.join() === want.join(), 'погода ссылается на свои постэффекты: ' + got.join(', '));
      check(/<Sky\b/.test(item[0]) && /<Fog\b/.test(item[0]),
        'цвета неба и тумана скопированы из штатной Weather_Clear');
    }

    const pText = cp1251Decode(fs.readFileSync(path.join(tmp, 'data', 'posteffects.xml')));
    check(!xmlWellFormed(pText), 'posteffects.xml остался целым XML');
    miss = NM.nmPostNames('testmap').filter(x => pText.indexOf(`Name="${x}"`) < 0);
    check(!miss.length, miss.length ? 'нет постэффектов: ' + miss.join(', ')
      : 'все четыре постэффекта на месте');
    const model = /<Model\s+Name="wDay_testmap">[\s\S]*?<\/Model>/.exec(pText);
    check(model && (model[0].match(/<Unit\b/g) || []).length === 11,
      'у постэффекта 11 параметров, как у оригинальных');

    const wd = cp1251Decode(read('weatherdetail.xml'));
    const lmNames = [...wd.matchAll(/LightmapTexture="([^"]+)"/g)].map(m => m[1]).sort();
    check(lmNames.join() === lm.slice().sort().join(),
      'weatherdetail называет ровно те лайтмапы, что лежат в папке');

    // ------------------------------------------------------------- DDS

    const dds = read('lightmap_dayTime_testmap.dds');
    const dv = new DataView(dds.buffer, dds.byteOffset, dds.byteLength);
    const headOk = String.fromCharCode(...dds.subarray(0, 4)) === 'DDS '
      && String.fromCharCode(...dds.subarray(84, 88)) === 'DXT1';
    check(headOk && dv.getUint32(16, true) === 1024 && dv.getUint32(28, true) === 11
      && dds.length === 699192,
      `лайтмап-заглушка 1024 DXT1, 11 мипов, ${dds.length} байт `
      + '(у оригиналов ровно столько же)');
    const origLm = path.join(root, 'data', 'maps', 'r1m1', 'lightmap_dayTime_r1m1.dds');
    if (fs.existsSync(origLm)) {
      const oh = new Uint8Array(fs.readFileSync(origLm)).subarray(0, 128);
      const diff = oh.reduce((s, v, i) => s + (v === dds[i] ? 0 : 1), 0);
      check(diff === 0, diff ? `заголовок разошёлся с оригиналом в ${diff} байтах`
        : 'заголовок совпал с оригинальным лайтмапом байт в байт');
    }

    // ------------------------------------------------ повторное создание

    let refused = false;
    try {
      await NM.nmCreate(SRC, { name: 'testmap', levelSize: 32, catalogue, roadsXml });
    } catch (e) { refused = true; }
    check(refused, refused ? 'повторное создание отклонено — ничего не затёрто'
      : 'второе создание с тем же именем не отказало');

    const before = fs.readFileSync(path.join(tmp, 'data', 'weather.xml'));
    refused = false;
    try {
      await NM.nmCreate(SRC, { name: 'bad name!', levelSize: 32, catalogue, roadsXml });
    } catch (e) { refused = true; }
    const after = fs.readFileSync(path.join(tmp, 'data', 'weather.xml'));
    check(refused && before.equals(after), 'отказ по имени не тронул общие файлы игры');

    // кодировщик обязан отказываться, а не подменять символ вопросом
    let threw = false;
    try { cp1251Encode('карта 日'); } catch (e) { threw = true; }
    check(threw, 'на символе не из cp1251 кодировщик отказывает, а не портит файл');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  console.log(bad ? `\nпроблем: ${bad}` : '\nНовая карта собирается целиком.');
  return bad ? 1 : 0;
}

main().then(code => process.exit(code), err => {
  console.error(err);
  process.exit(1);
});
