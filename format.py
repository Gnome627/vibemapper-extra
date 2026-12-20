"""Чтение и запись бинарных форматов ландшафта HTA / Ex Machina.

Спецификация форматов — в FORMAT.md рядом с этим файлом.

Только stdlib: инструмент должен запускаться без установки зависимостей.
"""

from __future__ import annotations

import math
import os
from array import array
from dataclasses import dataclass

# --- константы движка, выведенные из данных игры (см. FORMAT.md) ---

CELL_SIZE = 8              # мировых юнитов на ячейку карты высот
WATER_TILE_CELLS = 4       # ячеек высот на сторону тайла воды
WATER_TILE_SIZE = CELL_SIZE * WATER_TILE_CELLS   # 32 мировых юнита
WATER_QUANT = 0.12         # квант высоты воды в мировых юнитах
MAX_HEIGHT = 2500.0        # потолок движка
PATCH_CELLS = 16           # ячеек на патч; N = LEVELSIZE * PATCH_CELLS

_LITTLE_ENDIAN = array("H", [1]).tobytes() == b"\x01\x00"


def _read_array(path: str, typecode: str, item_size: int) -> array:
    """Читает сырой массив, приводя порядок байт к little-endian."""
    size = os.path.getsize(path)
    if size % item_size:
        raise ValueError(
            f"{path}: размер {size} не кратен {item_size} байт — это не сырой массив"
        )
    buf = array(typecode)
    with open(path, "rb") as fh:
        buf.fromfile(fh, size // item_size)
    if not _LITTLE_ENDIAN:
        buf.byteswap()
    return buf


def _write_array(path: str, buf: array) -> None:
    """Пишет сырой массив в little-endian, атомарно через временный файл."""
    if not _LITTLE_ENDIAN:
        buf = array(buf.typecode, buf)
        buf.byteswap()
    tmp = path + ".tmp"
    with open(tmp, "wb") as fh:
        buf.tofile(fh)
    os.replace(tmp, path)


def grid_size_from_bytes(size: int, item_size: int) -> int:
    """Сторона квадратной сетки по размеру файла. Бросает, если не квадрат."""
    count = size // item_size
    if count == 0:
        raise ValueError("файл пустой")
    n = math.isqrt(count)
    if n * n != count:
        raise ValueError(f"{count} элементов — не квадрат, файл повреждён")
    return n


# ---------------------------------------------------------------- рельеф


@dataclass
class Heightmap:
    """Карта высот: N x N значений float32, значение — мировая высота Y.

    Индексация h[row * n + col], где row = z // 8, col = x // 8.
    Строка это Z, а +Z — север (levelinfo.xml), поэтому при отрисовке
    «строка 0 сверху» север окажется внизу.
    """

    n: int
    data: array          # typecode 'f', длина n*n

    @property
    def world_size(self) -> int:
        """Сторона уровня в мировых юнитах."""
        return self.n * CELL_SIZE

    @property
    def level_size(self) -> int:
        """Значение LEVELSIZE из .ssl, соответствующее этой сетке."""
        return self.n // PATCH_CELLS

    def at(self, row: int, col: int) -> float:
        return self.data[row * self.n + col]

    def at_world(self, x: float, z: float) -> float:
        """Высота в мировой точке (x, z), с обрезкой по краям карты."""
        col = min(max(int(x // CELL_SIZE), 0), self.n - 1)
        row = min(max(int(z // CELL_SIZE), 0), self.n - 1)
        return self.data[row * self.n + col]

    def min_max(self) -> tuple[float, float]:
        return min(self.data), max(self.data)

    @classmethod
    def load(cls, path: str) -> "Heightmap":
        data = _read_array(path, "f", 4)
        return cls(n=grid_size_from_bytes(len(data) * 4, 4), data=data)

    @classmethod
    def flat(cls, n: int, height: float = 255.0) -> "Heightmap":
        return cls(n=n, data=array("f", [height]) * (n * n))

    def save(self, path: str) -> None:
        if len(self.data) != self.n * self.n:
            raise ValueError(
                f"длина данных {len(self.data)} не совпадает с n={self.n}"
            )
        _write_array(path, self.data)


# ------------------------------------------------------------------ вода


@dataclass
class Watermap:
    """Карта воды: (N/4) x (N/4) значений uint16.

    Хранимое значение — высота поверхности воды в квантах по 0.12 юнита.
    Ноль означает «в этом тайле воды нет». У каждого тайла своя высота,
    поэтому на карте могут сосуществовать водоёмы на разных уровнях
    (в оригинальном r1m3 их три).
    """

    n: int               # сторона сетки тайлов = N/4
    data: array          # typecode 'H', длина n*n

    @property
    def heightmap_n(self) -> int:
        return self.n * WATER_TILE_CELLS

    def height_at(self, row: int, col: int) -> float:
        """Высота воды в тайле в мировых юнитах; 0.0 — воды нет."""
        return self.data[row * self.n + col] * WATER_QUANT

    def set_height(self, row: int, col: int, world_height: float) -> None:
        self.data[row * self.n + col] = encode_water_height(world_height)

    def tile_count(self) -> int:
        """Сколько тайлов содержат воду."""
        return sum(1 for v in self.data if v)

    def levels(self) -> list[float]:
        """Различные уровни воды, присутствующие на карте, в мировых юнитах."""
        return sorted({v * WATER_QUANT for v in self.data if v})

    @classmethod
    def load(cls, path: str) -> "Watermap":
        data = _read_array(path, "H", 2)
        return cls(n=grid_size_from_bytes(len(data) * 2, 2), data=data)

    @classmethod
    def empty(cls, heightmap_n: int) -> "Watermap":
        n = heightmap_n // WATER_TILE_CELLS
        return cls(n=n, data=array("H", [0]) * (n * n))

    def save(self, path: str) -> None:
        if len(self.data) != self.n * self.n:
            raise ValueError(
                f"длина данных {len(self.data)} не совпадает с n={self.n}"
            )
        _write_array(path, self.data)


def encode_water_height(world_height: float) -> int:
    """Мировая высота -> квант uint16. Ноль означает «воды нет»."""
    if world_height <= 0.0:
        return 0
    q = int(round(world_height / WATER_QUANT))
    if not 0 < q <= 0xFFFF:
        raise ValueError(
            f"высота воды {world_height} вне диапазона uint16 "
            f"(максимум {0xFFFF * WATER_QUANT:.2f} юнитов)"
        )
    return q


# --------------------------------------------------- генерация воды


def tile_minima(heights: Heightmap) -> array:
    """Минимальная высота рельефа в каждом тайле воды (4x4 ячейки).

    Считается один раз и переиспользуется для любого числа водоёмов.
    """
    hn = heights.n
    h = heights.data
    tiles = hn // WATER_TILE_CELLS
    out = array("f", [0.0]) * (tiles * tiles)
    for trow in range(tiles):
        base_row = trow * WATER_TILE_CELLS
        row_slices = [
            h[(base_row + dr) * hn:(base_row + dr + 1) * hn]
            for dr in range(WATER_TILE_CELLS)
        ]
        out_base = trow * tiles
        for tcol in range(tiles):
            c0 = tcol * WATER_TILE_CELLS
            c1 = c0 + WATER_TILE_CELLS
            out[out_base + tcol] = min(
                min(row[c0:c1]) for row in row_slices
            )
    return out


def _flood(minima: array, tiles: int, level: float, seed: int) -> list[int]:
    """Связная область тайлов ниже ``level``, содержащая тайл ``seed``.

    4-связность — та же, что воспроизводит оригинальные карты.
    """
    if minima[seed] >= level:
        return []
    seen = bytearray(tiles * tiles)
    seen[seed] = 1
    stack = [seed]
    out = []
    while stack:
        idx = stack.pop()
        out.append(idx)
        row, col = divmod(idx, tiles)
        if row > 0:
            nb = idx - tiles
            if not seen[nb] and minima[nb] < level:
                seen[nb] = 1
                stack.append(nb)
        if row < tiles - 1:
            nb = idx + tiles
            if not seen[nb] and minima[nb] < level:
                seen[nb] = 1
                stack.append(nb)
        if col > 0:
            nb = idx - 1
            if not seen[nb] and minima[nb] < level:
                seen[nb] = 1
                stack.append(nb)
        if col < tiles - 1:
            nb = idx + 1
            if not seen[nb] and minima[nb] < level:
                seen[nb] = 1
                stack.append(nb)
    return out


def _margin(
    water: array, minima: array, tiles: int, quant: int, level: float
) -> list[int]:
    """Сухие тайлы, примыкающие к воде уровня ``quant``: полоса запаса.

    Тайл воды 32 юнита против 8 у рельефа, и минимум тайла считается по его
    4x4 вершинам, тогда как поверхность внутри тайла натянута ещё и на
    вершины соседа. Поэтому у самой границы грунт бывает ниже уровня, а тайл
    числится сухим — в игре это дыра в воде вдоль берега. Авторы заводили
    воду на тайл под сушу; дилатация на 1 тайл выводит recall по оригиналам
    в 1.0 (см. FORMAT.md). Связность 8, чтобы закрыть и угловой случай.

    Источником считается только настоящая вода — тайл уровня ``quant`` с
    минимумом ниже ``level``. Тайлы самой полосы источниками не работают,
    иначе она расползалась бы при повторном проходе.

    Возвращает индексы, не трогая ``water``: найденные тайлы не должны
    участвовать в поиске.
    """
    out = []
    for row in range(tiles):
        for col in range(tiles):
            idx = row * tiles + col
            if water[idx]:
                continue
            near = False
            for drow in (-1, 0, 1):
                nrow = row + drow
                if not 0 <= nrow < tiles:
                    continue
                for dcol in (-1, 0, 1):
                    ncol = col + dcol
                    if not 0 <= ncol < tiles:
                        continue
                    nb = nrow * tiles + ncol
                    if water[nb] == quant and minima[nb] < level:
                        near = True
                        break
                if near:
                    break
            if near:
                out.append(idx)
    return out


@dataclass
class WaterBody:
    """Один водоём: уровень поверхности и точка, из которой он разливается."""

    level: float          # мировая высота поверхности
    seed_row: int         # координаты затравки в тайлах
    seed_col: int


def generate_water_bodies(
    heights: Heightmap,
    bodies: list[WaterBody],
    minima: array | None = None,
) -> Watermap:
    """Строит карту воды заливкой от точки для каждого водоёма.

    Правило выведено из оригинальных карт (см. FORMAT.md): тайл заливается,
    если минимальная высота рельефа в нём ниже уровня воды И он связан с
    затравкой. Связность и есть отсечение «лишней воды под землёй» —
    изолированные впадины ниже уровня остаются сухими.

    Водоёмы применяются по порядку; более поздний перекрывает более ранний
    в пересечении.
    """
    water = Watermap.empty(heights.n)
    if minima is None:
        minima = tile_minima(heights)
    tiles = water.n
    levels: dict[int, float] = {}
    for body in bodies:
        quant = encode_water_height(body.level)
        seed = body.seed_row * tiles + body.seed_col
        for idx in _flood(minima, tiles, body.level, seed):
            water.data[idx] = quant
        levels[quant] = max(levels.get(quant, 0.0), body.level)

    # Полоса запаса — когда все водоёмы уже разлиты, по одному проходу на
    # уровень. Уровни идём по возрастанию, чтобы результат не зависел от
    # порядка водоёмов там, где два разных уровня делят один сухой тайл.
    for quant in sorted(levels):
        for idx in _margin(water.data, minima, tiles, quant, levels[quant]):
            water.data[idx] = quant
    return water


def generate_water(
    heights: Heightmap,
    level: float,
    min_component_tiles: int = 4,
) -> Watermap:
    """Один уровень воды на всю карту: заливает все впадины ниже ``level``.

    Компоненты мельче ``min_component_tiles`` отбрасываются как лужи.
    Удобно для быстрого «залить всё до уровня»; для карты с несколькими
    водоёмами на разных высотах нужен ``generate_water_bodies``.
    """
    minima = tile_minima(heights)
    water = Watermap.empty(heights.n)
    tiles = water.n
    quant = encode_water_height(level)
    seen = bytearray(tiles * tiles)
    for start in range(tiles * tiles):
        if seen[start] or minima[start] >= level:
            continue
        component = _flood(minima, tiles, level, start)
        for idx in component:
            seen[idx] = 1
        if len(component) >= min_component_tiles:
            for idx in component:
                water.data[idx] = quant
    # запас под берег — отдельным проходом, когда все водоёмы уже разлиты
    for idx in _margin(water.data, minima, tiles, quant, level):
        water.data[idx] = quant
    return water
