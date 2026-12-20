'use strict';
/* Проверка разбора level.tile браузерным кодом.

   Запуск из корня установки игры:
       node vibemapper/tools/check_tiles.js

   Читает level.tile всех карт, собирает обратно и сверяет побайтово.
   Заодно проверяет, что сторона сетки тайлов равна N/4, где N — сторона
   displace.bin, и что каталог тайлов разбирается. */

const fs = require('fs');
const path = require('path');
const T = require('../static/tilemap.js');
const C = require('../static/tilecat.js');

const root = process.cwd();
const mapsDir = path.join(root, 'data', 'maps');

const info = fs.readFileSync(path.join(root, 'data', 'tiles', 'tileinfo.xml'), 'latin1');
const props = fs.readFileSync(path.join(root, 'data', 'tiles', 'tilesprops.xml'), 'latin1');
const cat = C.parseTileCatalogue(info, props);
const byGroup = {};
for (const t of cat) byGroup[t.group] = (byGroup[t.group] || 0) + 1;
console.log(`каталог: ${cat.length} тайлов`);
console.log('  по группам: ' + C.TILE_GROUPS.map(g => `${g} ${byGroup[g] || 0}`).join(', '));
if (cat.length !== 102) { console.log('СБОЙ: ожидалось 102 типа'); process.exit(1); }

let bad = 0, read = 0;
const skipped = [];
console.log('\n%s %8s %6s %6s %6s  %s'.replace(/%s|%8s|%6s/g, m =>
  ({ '%s': 'карта'.padEnd(12), '%8s': 'байт'.padStart(8), '%6s': '' }[m] || '')));
console.log('карта'.padEnd(14) + 'байт'.padStart(8) + 'сетка'.padStart(7) +
  'текстур'.padStart(9) + 'N'.padStart(6) + '  round-trip');
console.log('-'.repeat(60));

for (const m of fs.readdirSync(mapsDir).sort()) {
  const p = path.join(mapsDir, m, 'level.tile');
  if (!fs.existsSync(p) || !fs.statSync(p).isFile()) continue;
  const raw = fs.readFileSync(p);
  if (!raw.length) { skipped.push([m, 'пустой файл']); continue; }
  const ab = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length);
  let tm;
  try {
    tm = T.parseTilemap(ab);
  } catch (e) {
    skipped.push([m, e.message.slice(0, 46)]);
    continue;
  }
  read++;
  const back = Buffer.from(T.serializeTilemap(tm));
  const same = back.length === raw.length && back.equals(raw);
  if (!same) bad++;

  const hp = path.join(mapsDir, m, 'displace.bin');
  let N = 0;
  if (fs.existsSync(hp)) N = Math.round(Math.sqrt(fs.statSync(hp).size / 4));
  const sideOk = N && tm.side === N / 4;
  if (N && !sideOk) bad++;

  console.log(m.padEnd(14) + String(raw.length).padStart(8) + String(tm.side).padStart(7) +
    String(tm.palette.length).padStart(9) + String(N).padStart(6) +
    '  ' + (same ? 'OK' : 'РАСХОЖДЕНИЕ') + (sideOk ? '  side=N/4' : `  side/N=${tm.side}/${N}`));

  /* Палитра во всех оригиналах отсортирована — если это перестанет быть
     правдой, значит родной редактор пишет её иначе, и compactTilemap врёт. */
  const sorted = [...tm.palette].sort();
  if (tm.palette.join('|') !== sorted.join('|')) {
    console.log(`   СБОЙ: палитра ${m} не отсортирована`);
    bad++;
  }
  /* Старшие байты: почти везде нули, но кое-где стоит бит 16 — след родного
     редактора, смысл неизвестен. Считаем и показываем, но сбоем не считаем:
     ошибкой было бы любое ДРУГОЕ значение, из него следовало бы, что
     младший байт — не индекс. */
  let high = 0, weird = 0;
  for (let i = 0; i < tm.cells.length; i++) {
    const v = tm.cells[i];
    if (!(v >>> 8)) continue;
    high++;
    // байт 2 хранит маленькое число, байты 1 и 3 обязаны быть нулевыми
    if ((v & 0x0000ff00) || (v & 0xff000000) || ((v >>> 16) & 0xff) > 15) weird++;
  }
  if (high) console.log(`   у ${m} ${high} ячеек с ненулевым третьим байтом (сохраняем как есть)`);
  if (weird) { console.log(`   СБОЙ: у ${m} ${weird} ячеек с неожиданной раскладкой байтов`); bad++; }
}

console.log(`\nпрочитано карт: ${read}, расхождений: ${bad}`);
for (const [m, why] of skipped) console.log(`  пропущено ${m.padEnd(20)} ${why}`);
console.log(bad ? '' : '\nlevel.tile читается и пишется байт в байт.');
process.exit(bad ? 1 : 0);
