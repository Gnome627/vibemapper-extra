"""Локальный HTTP-сервер редактора.

Только stdlib: инструмент должен запускаться без установки зависимостей.
Тяжёлое (кисти, отрисовка) живёт в браузере, сервер занимается файлами.

API:
    GET  /api/maps                      список карт
    GET  /api/map/<name>                метаданные карты (JSON)
    GET  /api/map/<name>/heights        displace.bin как есть (float32 LE)
    GET  /api/map/<name>/water          water.raw как есть (uint16 LE)
    POST /api/map/<name>/heights        записать рельеф (тело = float32 LE)
    POST /api/map/<name>/water          записать воду (тело = uint16 LE)
    POST /api/map/<name>/restore        откатить из бэкапа
    GET  /api/root/<path>               файл под data/ как есть
    POST /api/root/<path>               записать файл под data/ (?backup=1)
"""

from __future__ import annotations

import json
import mimetypes
import os
import posixpath
import re
import urllib.parse
from array import array
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from . import backup
from .format import (
    CELL_SIZE,
    MAX_HEIGHT,
    WATER_QUANT,
    WATER_TILE_CELLS,
    Heightmap,
    Watermap,
    grid_size_from_bytes,
)
from .level import Level, list_levels

STATIC_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")
NAME_RE = re.compile(r"^[A-Za-z0-9_.-]+$")
MAX_UPLOAD = 64 * 1024 * 1024


class Handler(BaseHTTPRequestHandler):
    root: str = "."
    server_version = "vibemapper"

    # ------------------------------------------------------------ утилиты

    def log_message(self, fmt, *args):  # тише стандартного лога
        if "/api/" in (self.path or ""):
            super().log_message(fmt, *args)

    def _send(self, code: int, body: bytes, ctype: str) -> None:
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _json(self, obj, code: int = 200) -> None:
        self._send(
            code,
            json.dumps(obj, ensure_ascii=False).encode("utf-8"),
            "application/json; charset=utf-8",
        )

    def _error(self, code: int, message: str) -> None:
        self._json({"error": message}, code)

    def _read_body(self) -> bytes:
        length = int(self.headers.get("Content-Length") or 0)
        if length > MAX_UPLOAD:
            raise ValueError(f"тело запроса {length} байт — слишком много")
        return self.rfile.read(length)

    def _safe_map(self, name: str) -> str | None:
        return name if NAME_RE.match(name) else None

    # -------------------------------------------------------------- GET

    def do_GET(self) -> None:
        path = urllib.parse.urlparse(self.path).path
        try:
            if path.startswith("/api/"):
                self._api_get(path)
            else:
                self._static(path)
        except FileNotFoundError as exc:
            self._error(404, str(exc))
        except Exception as exc:  # noqa: BLE001 - показать пользователю
            self._error(500, f"{type(exc).__name__}: {exc}")

    do_HEAD = do_GET

    def _api_get(self, path: str) -> None:
        if path == "/api/weather":
            # data/weather.xml целиком: цвета освещения на все времена суток
            p = os.path.join(self.root, "data", "weather.xml")
            if not os.path.exists(p):
                self._error(404, "нет data/weather.xml")
                return
            with open(p, "rb") as fh:
                self._send(200, fh.read(), "application/octet-stream")
            return

        if path == "/api/tiles":
            # каталог тайлов: сами XML, разбирает их браузер тем же кодом,
            # что и в режиме папки — одна реализация на два режима
            out = {}
            for key, fname in (("info", "tileinfo.xml"), ("props", "tilesprops.xml")):
                p = os.path.join(self.root, "data", "tiles", fname)
                if not os.path.exists(p):
                    self._error(404, f"нет data/tiles/{fname}")
                    return
                with open(p, "rb") as fh:
                    out[key] = fh.read().decode("cp1251")
            self._json(out)
            return

        if path == "/api/maps":
            # без папки игры отдаём пустой список: браузер сам предложит
            # выбрать её через File System Access API
            maps = list_levels(self.root) if self.root else []
            self._json({
                "root": os.path.abspath(self.root) if self.root else None,
                "maps": maps,
            })
            return

        if path.startswith("/api/root/"):
            self._root_file(path[len("/api/root/"):])
            return

        parts = path.strip("/").split("/")
        # api/map/<name>[/heights|/water]
        if len(parts) >= 3 and parts[1] == "map":
            name = self._safe_map(parts[2])
            if not name:
                self._error(400, "недопустимое имя карты")
                return
            what = parts[3] if len(parts) > 3 else None

            if what == "file":
                self._map_file(name, parts[4] if len(parts) > 4 else "")
                return

            lvl = Level.load(self.root, name)

            if what is None:
                self._json(self._describe(lvl))
            elif what == "heights":
                self._send(200, self._raw(lvl.heights.data), "application/octet-stream")
            elif what == "water":
                self._send(200, self._raw(lvl.water.data), "application/octet-stream")
            else:
                self._error(404, f"нет такого ресурса: {what}")
            return

        self._error(404, "нет такого метода")

    @staticmethod
    def _raw(buf: array) -> bytes:
        """Массив в little-endian байтах, независимо от платформы."""
        copy = array(buf.typecode, buf)
        if array("H", [1]).tobytes() != b"\x01\x00":
            copy.byteswap()
        return copy.tobytes()

    def _describe(self, lvl: Level) -> dict:
        lo, hi = lvl.heights.min_max()
        return {
            "name": lvl.name,
            "n": lvl.heights.n,
            "cellSize": CELL_SIZE,
            "worldSize": lvl.world_size,
            "levelSize": lvl.heights.level_size,
            "maxHeight": MAX_HEIGHT,
            "minHeight": lo,
            "maxHeightUsed": hi,
            "waterLevel": lvl.water_level,
            "baseWaterLevel": lvl.base_water_level,
            "waterTileCells": WATER_TILE_CELLS,
            "waterQuant": WATER_QUANT,
            "waterN": lvl.water.n,
            "waterLevels": lvl.water.levels(),
            "waterTiles": lvl.water.tile_count(),
            "hasBackup": os.path.exists(
                backup.backup_path(
                    self.root,
                    os.path.join(lvl.dir, lvl.ini.keys.get("HIGHMAP", "displace.bin")),
                )
            ),
        }

    def _root_path(self, rel: str) -> str | None:
        """Абсолютный путь для `data/...`, или None, если путь недопустим.

        Пускаем только внутрь `data/`: этого хватает и для карт, и для общих
        weather.xml с posteffects.xml, а браузеру незачем уметь писать куда
        угодно на диске. Проверяем и по кускам пути, и по итоговому пути —
        одной проверки мало, символические ссылки никто не отменял.
        """
        rel = urllib.parse.unquote(rel)
        parts = [p for p in rel.replace("\\", "/").split("/") if p]
        if not parts or parts[0] != "data":
            return None
        for p in parts:
            if p in (".", "..") or not NAME_RE.match(p):
                return None
        full = os.path.abspath(os.path.join(self.root, *parts))
        base = os.path.abspath(os.path.join(self.root, "data"))
        if os.path.commonpath([full, base]) != base:
            return None
        return full

    def _root_file(self, rel: str) -> None:
        """Отдаёт файл под data/ как есть — байты не трогаем, кодировка чужая."""
        full = self._root_path(rel)
        if not full:
            self._error(400, f"недопустимый путь: {rel}")
            return
        if not os.path.isfile(full):
            self._error(404, f"нет файла {rel}")
            return
        with open(full, "rb") as fh:
            self._send(200, fh.read(), "application/octet-stream")

    def _save_root_file(self, rel: str, query: str) -> None:
        """Пишет файл под data/, при ?backup=1 — с копией оригинала.

        Каталоги создаём: новая карта — это как раз новая папка. Как и везде,
        после записи перечитываем и сверяем байты.
        """
        full = self._root_path(rel)
        if not full:
            self._error(400, f"недопустимый путь: {rel}")
            return
        body = self._read_body()
        want_backup = "backup=1" in (query or "")

        created = False
        if want_backup:
            created, _dest = backup.ensure_backup(self.root, full)
        os.makedirs(os.path.dirname(full), exist_ok=True)
        tmp = full + ".tmp"
        with open(tmp, "wb") as fh:
            fh.write(body)
        os.replace(tmp, full)

        with open(full, "rb") as fh:
            back = fh.read()
        self._json({
            "file": rel,
            "bytes": len(body),
            "verified": back == body,
            "backupCreated": created,
        })

    def _map_file(self, name: str, filename: str) -> None:
        """Отдаёт файл из папки карты как есть.

        Нужен для weatherdetail.xml и <map>.ssl: разбирает их браузер, так что
        кодировка тут не важна — байты уходят нетронутыми.
        """
        if not filename or not NAME_RE.match(filename):
            self._error(400, "недопустимое имя файла")
            return
        if filename == name + ".ssl":
            p = os.path.join(self.root, "data", "maps", filename)
        else:
            p = os.path.join(self.root, "data", "maps", name, filename)
        if not os.path.isfile(p):
            self._error(404, f"нет файла {filename}")
            return
        with open(p, "rb") as fh:
            self._send(200, fh.read(), "application/octet-stream")

    def _save_file(self, name: str, filename: str) -> None:
        """Пишет произвольный файл в папку карты — сейчас это лайтмапы .dds.

        Порядок тот же, что для рельефа: сначала бэкап оригинала, потом
        атомарная запись, потом перечитывание и сверка байт в байт.
        """
        if not filename or not NAME_RE.match(filename):
            self._error(400, "недопустимое имя файла")
            return
        body = self._read_body()
        if not body:
            self._error(400, "пустое тело запроса")
            return
        target = os.path.join(self.root, "data", "maps", name, filename)
        if not os.path.isdir(os.path.dirname(target)):
            self._error(404, f"нет папки карты {name}")
            return

        created, _ = backup.ensure_backup(self.root, target)
        tmp = target + ".tmp"
        with open(tmp, "wb") as fh:
            fh.write(body)
        os.replace(tmp, target)

        with open(target, "rb") as fh:
            back = fh.read()
        self._json({
            "file": filename,
            "bytes": len(body),
            "verified": back == body,
            "backupCreated": created,
        })

    def _static(self, path: str) -> None:
        if path in ("/", ""):
            path = "/index.html"
        clean = posixpath.normpath(urllib.parse.unquote(path)).lstrip("/")
        if clean.startswith(".."):
            raise FileNotFoundError("выход за пределы каталога")
        full = os.path.join(STATIC_DIR, clean.replace("/", os.sep))
        if not os.path.isfile(full):
            raise FileNotFoundError(f"нет файла {clean}")
        ctype, _ = mimetypes.guess_type(full)
        with open(full, "rb") as fh:
            body = fh.read()
        self._send(200, body, ctype or "application/octet-stream")

    # ------------------------------------------------------------- POST

    def do_POST(self) -> None:
        path = urllib.parse.urlparse(self.path).path
        try:
            if path.startswith("/api/root/"):
                self._save_root_file(path[len("/api/root/"):],
                                     urllib.parse.urlparse(self.path).query)
                return
            parts = path.strip("/").split("/")
            if len(parts) < 4 or parts[0] != "api" or parts[1] != "map":
                self._error(404, "нет такого метода")
                return
            name = self._safe_map(parts[2])
            if not name:
                self._error(400, "недопустимое имя карты")
                return
            what = parts[3]
            if what == "file":
                self._save_file(name, parts[4] if len(parts) > 4 else "")
                return

            lvl = Level.load(self.root, name)

            if what == "heights":
                self._save_heights(lvl)
            elif what == "water":
                self._save_water(lvl)
            elif what == "restore":
                self._restore(lvl)
            else:
                self._error(404, f"нет такого ресурса: {what}")
        except Exception as exc:  # noqa: BLE001
            self._error(500, f"{type(exc).__name__}: {exc}")

    def _save_heights(self, lvl: Level) -> None:
        body = self._read_body()
        n = grid_size_from_bytes(len(body), 4)
        if n != lvl.heights.n:
            self._error(
                400,
                f"прислана сетка {n}, а карта {lvl.name} рассчитана на {lvl.heights.n}",
            )
            return

        data = array("f")
        data.frombytes(body)
        if array("H", [1]).tobytes() != b"\x01\x00":
            data.byteswap()

        """Проверка диапазона.

        Отдельно ищем NaN: сравнения с NaN всегда ложны, поэтому проверкой
        вида `0 <= v <= MAX` он не ловится и спокойно уезжает на диск.
        min()/max() тоже не помогают — вернут они NaN или нет, зависит от
        его позиции в массиве.
        """
        nan_count = sum(1 for v in data if v != v)
        if nan_count:
            self._error(400, f"в рельефе {nan_count} значений NaN — запись отменена")
            return

        lo, hi = min(data), max(data)
        if not (0.0 <= lo and hi <= MAX_HEIGHT):
            self._error(
                400,
                f"высоты вне диапазона 0..{MAX_HEIGHT:.0f}: {lo}..{hi}",
            )
            return

        path = os.path.join(lvl.dir, lvl.ini.keys.get("HIGHMAP", "displace.bin"))
        made, dest = backup.ensure_backup(self.root, path)
        lvl.heights = Heightmap(n=n, data=data)
        lvl.save_heights()

        # перечитываем с диска и сверяем — запись в игровой формат должна быть точной
        check = Heightmap.load(path)
        ok = check.n == n and check.data == data
        self._json(
            {
                "saved": path,
                "verified": ok,
                "backupCreated": made,
                "backup": dest if made else None,
            },
            200 if ok else 500,
        )

    def _save_water(self, lvl: Level) -> None:
        body = self._read_body()
        n = grid_size_from_bytes(len(body), 2)
        if n != lvl.water.n:
            self._error(
                400,
                f"прислана сетка воды {n}, а карта {lvl.name} ждёт {lvl.water.n}",
            )
            return

        data = array("H")
        data.frombytes(body)
        if array("H", [1]).tobytes() != b"\x01\x00":
            data.byteswap()

        path = os.path.join(lvl.dir, lvl.ini.keys.get("DETMAP", "water.raw"))
        made, dest = backup.ensure_backup(self.root, path)
        lvl.water = Watermap(n=n, data=data)
        lvl.save_water()

        check = Watermap.load(path)
        ok = check.n == n and check.data == data
        self._json(
            {
                "saved": path,
                "verified": ok,
                "backupCreated": made,
                "backup": dest if made else None,
                "levels": check.levels(),
                "tiles": check.tile_count(),
            },
            200 if ok else 500,
        )

    def _restore(self, lvl: Level) -> None:
        restored = []
        for key, default in (("HIGHMAP", "displace.bin"), ("DETMAP", "water.raw")):
            path = os.path.join(lvl.dir, lvl.ini.keys.get(key, default))
            if backup.restore(self.root, path):
                restored.append(os.path.basename(path))
        self._json({"restored": restored})


def serve(root: str, host: str = "127.0.0.1", port: int = 8765) -> ThreadingHTTPServer:
    Handler.root = root
    httpd = ThreadingHTTPServer((host, port), Handler)
    return httpd
