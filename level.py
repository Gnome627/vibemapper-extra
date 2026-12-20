"""Разбор описания уровня `data/maps/<map>.ssl` и сборка карты целиком.

ВНИМАНИЕ: все файлы под data/ в кодировке windows-1251. Читаем и пишем
только в ней — движок всё равно распарсит файл как cp1251, поэтому запись
в UTF-8 не даст ошибки, а тихо испортит русский текст.
"""

from __future__ import annotations

import os
import re
from dataclasses import dataclass, field

from .format import (
    CELL_SIZE,
    PATCH_CELLS,
    Heightmap,
    Watermap,
)

ENCODING = "windows-1251"

_KEY_RE = re.compile(r'(<Key\s+name="([^"]+)"\s*>)([^<]*)(</Key>)', re.S)


@dataclass
class LevelIni:
    """Ключи из секции LEVEL файла .ssl, с сохранением исходного текста."""

    path: str
    raw: str
    keys: dict[str, str] = field(default_factory=dict)

    @classmethod
    def load(cls, path: str) -> "LevelIni":
        raw = open(path, "rb").read().decode(ENCODING)
        keys = {m.group(2): m.group(3) for m in _KEY_RE.finditer(raw)}
        return cls(path=path, raw=raw, keys=keys)

    def get_float(self, name: str, default: float = 0.0) -> float:
        try:
            return float(self.keys[name])
        except (KeyError, ValueError):
            return default

    def get_int(self, name: str, default: int = 0) -> int:
        try:
            return int(self.keys[name])
        except (KeyError, ValueError):
            return default

    def set_key(self, name: str, value: str) -> None:
        """Меняет значение ключа, не трогая остальной текст файла."""
        if name not in self.keys:
            raise KeyError(f"{self.path}: нет ключа {name}")

        def repl(m: re.Match) -> str:
            if m.group(2) != name:
                return m.group(0)
            return m.group(1) + value + m.group(4)

        new_raw, count = _KEY_RE.subn(repl, self.raw)
        if count == 0:
            raise KeyError(f"{self.path}: ключ {name} не заменился")
        self.raw = new_raw
        self.keys[name] = value

    def save(self) -> None:
        """Пишет обратно в cp1251, атомарно."""
        tmp = self.path + ".tmp"
        with open(tmp, "wb") as fh:
            fh.write(self.raw.encode(ENCODING))
        os.replace(tmp, self.path)


@dataclass
class Level:
    """Карта целиком: описание из .ssl плюс слои ландшафта."""

    name: str
    root: str                 # корень установки игры
    ini: LevelIni
    heights: Heightmap
    water: Watermap

    @property
    def dir(self) -> str:
        return os.path.join(self.root, "data", "maps", self.name)

    @property
    def water_level(self) -> float:
        return self.ini.get_float("WATERLEVEL")

    @property
    def base_water_level(self) -> float:
        return self.ini.get_float("BASEWATERLEVEL")

    @property
    def world_size(self) -> int:
        return self.heights.n * CELL_SIZE

    @classmethod
    def load(cls, root: str, name: str) -> "Level":
        ini = LevelIni.load(os.path.join(root, "data", "maps", f"{name}.ssl"))
        map_dir = os.path.join(root, "data", "maps", name)

        heights = Heightmap.load(
            os.path.join(map_dir, ini.keys.get("HIGHMAP", "displace.bin"))
        )

        declared = ini.get_int("LEVELSIZE") * PATCH_CELLS
        if declared and declared != heights.n:
            raise ValueError(
                f"{name}: LEVELSIZE={ini.get_int('LEVELSIZE')} обещает сетку "
                f"{declared}, а displace.bin содержит {heights.n}"
            )

        water_name = ini.keys.get("DETMAP", "water.raw")
        water_path = os.path.join(map_dir, water_name)
        if os.path.exists(water_path):
            water = Watermap.load(water_path)
            if water.heightmap_n != heights.n:
                raise ValueError(
                    f"{name}: {water_name} рассчитан на сетку "
                    f"{water.heightmap_n}, а рельеф {heights.n}"
                )
        else:
            water = Watermap.empty(heights.n)

        return cls(name=name, root=root, ini=ini, heights=heights, water=water)

    def save_heights(self) -> str:
        path = os.path.join(self.dir, self.ini.keys.get("HIGHMAP", "displace.bin"))
        self.heights.save(path)
        return path

    def save_water(self) -> str:
        path = os.path.join(self.dir, self.ini.keys.get("DETMAP", "water.raw"))
        self.water.save(path)
        return path


def list_levels(root: str) -> list[str]:
    """Имена карт, у которых есть и .ssl, и папка с displace.bin."""
    maps_dir = os.path.join(root, "data", "maps")
    if not os.path.isdir(maps_dir):
        return []
    names = []
    for entry in sorted(os.listdir(maps_dir)):
        if not entry.endswith(".ssl"):
            continue
        name = entry[:-4]
        if os.path.exists(os.path.join(maps_dir, name, "displace.bin")):
            names.append(name)
    return names
