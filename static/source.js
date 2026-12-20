'use strict';
/* Откуда берутся файлы карты.

   Два режима, у обоих одинаковый интерфейс:

   - server: рядом работает python -m vibemapper, он сам нашёл папку игры.
     Ничего выбирать не нужно.

   - folder: пользователь один раз открывает папку игры прямо в браузере через
     File System Access API. Ровно этот режим используется в докере: контейнеру
     не нужно ничего монтировать, он отдаёт только статику, а файлы читаются и
     пишутся браузером напрямую с диска.

   Режим folder требует Chrome или Edge — в Firefox File System Access API нет.
   Проверка: window.showDirectoryPicker.

   Файлы игры все в windows-1251, а встроенный TextEncoder умеет только UTF-8,
   поэтому пишем через свой кодировщик из cp1251.js. До него запись текстовых
   файлов игры была невозможна в принципе — отсюда и деление интерфейса: байты
   отдаются и принимаются как есть, кодировку знает тот, кто их собирает. */

const CP1251 = 'windows-1251';

/** Разбор нужных ключей из <map>.ssl. */
function parseSsl(buf) {
  const text = new TextDecoder(CP1251).decode(buf);
  const keys = {};
  const re = /<Key\s+name="([^"]+)"\s*>([^<]*)<\/Key>/g;
  let m;
  while ((m = re.exec(text)) !== null) keys[m[1]] = m[2];
  return keys;
}

function metaFrom(keys, heightBytes, waterBytes) {
  const n = Math.round(Math.sqrt(heightBytes / 4));
  const waterN = waterBytes ? Math.round(Math.sqrt(waterBytes / 2)) : n / 4;
  const levelSize = keys && keys.LEVELSIZE ? +keys.LEVELSIZE : n / 16;
  return {
    n, waterN, levelSize,
    cellSize: 8,
    worldSize: n * 8,
    waterLevel: keys && keys.WATERLEVEL ? +keys.WATERLEVEL : 0,
    waterLevels: [],
  };
}

// ------------------------------------------------------------- сервер

const ServerSource = {
  mode: 'server',
  async listMaps() {
    const r = await fetch('/api/maps').then(x => x.json());
    return { maps: r.maps || [], root: r.root };
  },
  async loadMap(name) {
    const meta = await fetch('/api/map/' + name).then(x => x.json());
    if (meta.error) throw new Error(meta.error);
    const heights = await fetch(`/api/map/${name}/heights`).then(x => x.arrayBuffer());
    const water = await fetch(`/api/map/${name}/water`).then(x => x.arrayBuffer());
    return { meta, heights, water };
  },
  async saveHeights(name, buffer) {
    const res = await fetch(`/api/map/${name}/heights`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: buffer,
    }).then(x => x.json());
    if (res.error) throw new Error(res.error);
    return res;
  },
  async saveWater(name, buffer) {
    const res = await fetch(`/api/map/${name}/water`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: buffer,
    }).then(x => x.json());
    if (res.error) throw new Error(res.error);
    return res;
  },
  async revert(name) {
    const res = await fetch(`/api/map/${name}/restore`, { method: 'POST' })
      .then(x => x.json());
    if (res.error) throw new Error(res.error);
    return res;
  },
  async readMapFile(name, file) {
    const r = await fetch(`/api/map/${name}/file/${file}`);
    if (!r.ok) return null;
    return await r.arrayBuffer();
  },
  async readWeather() {
    const r = await fetch('/api/weather');
    if (!r.ok) return null;
    return await r.arrayBuffer();
  },
  async readTiles() {
    const r = await fetch('/api/tiles');
    if (!r.ok) return null;
    return await r.json();
  },
  async writeMapFile(name, file, buffer) {
    const res = await fetch(`/api/map/${name}/file/${file}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: buffer,
    }).then(x => x.json());
    if (res.error) throw new Error(res.error);
    return res;
  },
  /* Любой файл под data/ — этим создаётся новая карта. Сервер дальше data/
     не пускает и, если попросили, сам делает бэкап оригинала. */
  async readRootFile(rel) {
    const r = await fetch('/api/root/' + rel);
    if (!r.ok) return null;
    return new Uint8Array(await r.arrayBuffer());
  },
  async writeRootFile(rel, bytes, opts) {
    const q = opts && opts.backup ? '?backup=1' : '';
    const res = await fetch('/api/root/' + rel + q, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: bytes,
    }).then(x => x.json());
    if (res.error) throw new Error(res.error);
    if (!res.verified) throw new Error(rel + ': записанное не совпало с отправленным');
    return res;
  },
  canCreate() { return true; },
  whyNoCreate() { return ''; },
};

// -------------------------------------------------------------- папка

const BACKUP_DIR = 'vibemapper_backup';

const FolderSource = {
  mode: 'folder',
  root: null,          // каталог, который выбрал пользователь
  dataDir: null,       // каталог data, если до него удалось дотянуться
  mapsDir: null,       // каталог data/maps
  maps: new Map(),     // имя -> { dir, ssl }

  supported() { return typeof window.showDirectoryPicker === 'function'; },

  /* Пользователь может выбрать корень игры, папку data/maps или одну карту —
     разбираемся сами, чтобы не заставлять его угадывать нужный уровень.

     onPicked зовётся ровно в тот момент, когда папка уже выбрана, но обход ещё
     не начался: раньше показывать индикатор нельзя — диалог могут и закрыть. */
  async pick(onPicked) {
    const dir = await window.showDirectoryPicker({ mode: 'readwrite' });
    if (onPicked) await onPicked();
    this.root = dir;
    this.dataDir = null;
    this.mapsDir = null;
    this.maps.clear();

    let mapsDir = null;
    const names = new Set();
    for await (const [name, handle] of dir.entries()) {
      names.add(name);
      if (handle.kind === 'file' && name.toLowerCase().endsWith('.ssl')) mapsDir = dir;
    }

    /* Каталог data запоминаем отдельно от каталога карт: в нём лежат общие
       weather.xml и posteffects.xml, без которых новую карту не создать.
       Если открыли сразу data/maps или одну карту, до data не дотянуться —
       редактор тогда просто не покажет создание. */
    if (!mapsDir && names.has('data')) {
      const data = await dir.getDirectoryHandle('data');
      this.dataDir = data;
      mapsDir = await data.getDirectoryHandle('maps');
    }
    if (!mapsDir && names.has('maps')) {
      this.dataDir = dir;                 // открыли сам каталог data
      mapsDir = await dir.getDirectoryHandle('maps');
    }
    this.mapsDir = mapsDir;

    if (mapsDir) {
      // каталог с картами: X.ssl рядом с папкой X
      const ssls = new Map(), dirs = new Map();
      for await (const [name, handle] of mapsDir.entries()) {
        if (handle.kind === 'file' && name.toLowerCase().endsWith('.ssl')) {
          ssls.set(name.slice(0, -4), handle);
        } else if (handle.kind === 'directory') {
          dirs.set(name, handle);
        }
      }
      for (const [name, mapDir] of dirs) {
        let hasHeights = false;
        for await (const [f] of mapDir.entries()) if (f === 'displace.bin') hasHeights = true;
        if (hasHeights) this.maps.set(name, { dir: mapDir, ssl: ssls.get(name) || null });
      }
    } else if (names.has('displace.bin')) {
      // выбрана одна карта; .ssl лежит уровнем выше и недоступен
      this.maps.set(dir.name, { dir, ssl: null });
    }

    if (this.maps.size === 0) {
      throw new Error(
        'В выбранной папке не нашлось карт. Откройте корень игры, ' +
        'папку data\\maps или папку одной карты.');
    }
    return { maps: [...this.maps.keys()].sort(), root: dir.name };
  },

  async listMaps() {
    return { maps: [...this.maps.keys()].sort(), root: this.root ? this.root.name : null };
  },

  async _read(mapDir, file) {
    try {
      const h = await mapDir.getFileHandle(file);
      return await (await h.getFile()).arrayBuffer();
    } catch (e) {
      return null;
    }
  },

  async loadMap(name) {
    const entry = this.maps.get(name);
    if (!entry) throw new Error('карта не найдена: ' + name);

    const heights = await this._read(entry.dir, 'displace.bin');
    if (!heights) throw new Error('нет displace.bin в папке ' + name);
    let water = await this._read(entry.dir, 'water.raw');

    let keys = null;
    if (entry.ssl) keys = parseSsl(await (await entry.ssl.getFile()).arrayBuffer());
    const meta = metaFrom(keys, heights.byteLength, water ? water.byteLength : 0);

    if (!water) water = new ArrayBuffer(meta.waterN * meta.waterN * 2);
    meta.hasBackup = await this._hasBackup(entry.dir);
    return { meta, heights, water };
  },

  async _hasBackup(mapDir) {
    try {
      const b = await mapDir.getDirectoryHandle(BACKUP_DIR);
      for await (const [f] of b.entries()) if (f === 'displace.bin') return true;
    } catch (e) { /* нет каталога бэкапа */ }
    return false;
  },

  /* Копия оригинала делается один раз, при первой правке файла.
     Повторные сохранения её не трогают — иначе после второго сохранения
     откатываться было бы уже некуда. */
  async _ensureBackup(mapDir, file) {
    const backup = await mapDir.getDirectoryHandle(BACKUP_DIR, { create: true });
    try {
      await backup.getFileHandle(file);
      return false;                       // копия уже есть
    } catch (e) { /* копии нет, делаем */ }

    let src;
    try {
      src = await mapDir.getFileHandle(file);
    } catch (e) {
      return false;                       // исходника нет, копировать нечего
    }
    const data = await (await src.getFile()).arrayBuffer();
    const dst = await backup.getFileHandle(file, { create: true });
    const w = await dst.createWritable();
    await w.write(data);
    await w.close();
    return true;
  },

  async _write(name, file, buffer) {
    const entry = this.maps.get(name);
    if (!entry) throw new Error('карта не найдена: ' + name);
    const backupCreated = await this._ensureBackup(entry.dir, file);

    const h = await entry.dir.getFileHandle(file, { create: true });
    const w = await h.createWritable();
    await w.write(buffer);
    await w.close();

    // перечитываем с диска и сверяем побайтово
    const back = await (await h.getFile()).arrayBuffer();
    const a = new Uint8Array(buffer), b = new Uint8Array(back);
    let verified = a.length === b.length;
    if (verified) for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) { verified = false; break; }
    return { verified, backupCreated, bytes: a.length };
  },

  saveHeights(name, buffer) { return this._write(name, 'displace.bin', buffer); },
  saveWater(name, buffer) { return this._write(name, 'water.raw', buffer); },

  async revert(name) {
    const entry = this.maps.get(name);
    if (!entry) throw new Error('карта не найдена: ' + name);
    let backup;
    try {
      backup = await entry.dir.getDirectoryHandle(BACKUP_DIR);
    } catch (e) {
      throw new Error('бэкапа нет — эта карта ещё не правилась');
    }
    const restored = [];
    for (const file of ['displace.bin', 'water.raw']) {
      let src;
      try { src = await backup.getFileHandle(file); } catch (e) { continue; }
      const data = await (await src.getFile()).arrayBuffer();
      const dst = await entry.dir.getFileHandle(file, { create: true });
      const w = await dst.createWritable();
      await w.write(data);
      await w.close();
      restored.push(file);
    }
    if (!restored.length) throw new Error('в бэкапе нет файлов');
    return { restored };
  },

  /* .ssl лежит не в папке карты, а рядом с ней. В режиме, когда выбрана
     папка одной карты, до него не дотянуться — тогда возвращаем null,
     и генератор берёт параметры солнца по умолчанию. */
  async readMapFile(name, file) {
    const entry = this.maps.get(name);
    if (!entry) return null;
    if (file.endsWith('.ssl')) {
      if (!entry.ssl) return null;
      return await (await entry.ssl.getFile()).arrayBuffer();
    }
    return await this._read(entry.dir, file);
  },

  /* data/weather.xml лежит на два уровня выше папки карты. Дотянуться до
     него можно, только если пользователь открыл корень игры. */
  async readWeather() {
    if (!this.root) return null;
    try {
      const data = await this.root.getDirectoryHandle('data');
      const h = await data.getFileHandle('weather.xml');
      return await (await h.getFile()).arrayBuffer();
    } catch (e) {
      return null;
    }
  },

  /* Каталог тайлов лежит в data/tiles рядом с weather.xml — на два уровня
     выше папки карты, поэтому доступен только если открыт корень игры. */
  async readTiles() {
    if (!this.root) return null;
    try {
      const data = await this.root.getDirectoryHandle('data');
      const tiles = await data.getDirectoryHandle('tiles');
      const dec = new TextDecoder(CP1251);
      const read = async name => {
        const h = await tiles.getFileHandle(name);
        return dec.decode(await (await h.getFile()).arrayBuffer());
      };
      return { info: await read('tileinfo.xml'), props: await read('tilesprops.xml') };
    } catch (e) {
      return null;
    }
  },

  writeMapFile(name, file, buffer) { return this._write(name, file, buffer); },

  /* Файлы под data/ по пути вида 'data/maps/foo/level.tile'.

     Путь всегда начинается с data/, поэтому ходим не от корня игры, а от
     каталога data — его мы запомнили при выборе папки. Так режим работает и
     когда пользователь открыл сам каталог data, а не корень установки. */
  async _walk(rel, create) {
    if (!this.dataDir) return null;
    const parts = rel.split('/').filter(Boolean);
    if (parts.shift() !== 'data') return null;
    const file = parts.pop();
    let dir = this.dataDir;
    for (const part of parts) {
      try {
        dir = await dir.getDirectoryHandle(part, { create: !!create });
      } catch (e) {
        return null;
      }
    }
    return { dir, file };
  },

  async readRootFile(rel) {
    const at = await this._walk(rel, false);
    if (!at) return null;
    const buf = await this._read(at.dir, at.file);
    return buf ? new Uint8Array(buf) : null;
  },

  async writeRootFile(rel, bytes, opts) {
    const at = await this._walk(rel, true);
    if (!at) {
      throw new Error('не дотянуться до ' + rel +
        ' — откройте корень установки игры или папку data');
    }
    let backupCreated = false;
    if (opts && opts.backup) backupCreated = await this._ensureBackup(at.dir, at.file);

    const h = await at.dir.getFileHandle(at.file, { create: true });
    const w = await h.createWritable();
    await w.write(bytes);
    await w.close();

    const back = new Uint8Array(await (await h.getFile()).arrayBuffer());
    let verified = back.length === bytes.length;
    if (verified) {
      for (let i = 0; i < bytes.length; i++) {
        if (back[i] !== bytes[i]) { verified = false; break; }
      }
    }
    if (!verified) throw new Error(rel + ': записанное не совпало с отправленным');
    return { verified, backupCreated, bytes: bytes.length };
  },

  /* Создавать карту можно, если видно каталог data: там лежат и weather.xml,
     и posteffects.xml. Если пользователь открыл сразу data/maps или одну
     карту, дотянуться до них неоткуда — тогда объясняем, что открыть. */
  canCreate() { return !!this.dataDir; },
  whyNoCreate() {
    return 'Чтобы создавать карты, откройте корень установки игры или папку ' +
      'data: рядом с картами нужны data/weather.xml и data/posteffects.xml.';
  },

  /** Новая карта появилась на диске — добавляем её в список без перевыбора папки. */
  async registerMap(name) {
    if (!this.mapsDir) return;
    const dir = await this.mapsDir.getDirectoryHandle(name);
    let ssl = null;
    try { ssl = await this.mapsDir.getFileHandle(name + '.ssl'); } catch (e) { /* нет */ }
    this.maps.set(name, { dir, ssl });
  },
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { parseSsl, metaFrom };
}
