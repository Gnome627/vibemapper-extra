"""Чтение и запись level.tile — карты тайлов ландшафта.

Формат разобран с нуля, официальной документации нет. Проверка на всех
одиннадцати картах установки — побайтовое совпадение при чтении и обратной
записи, `python -m vibemapper.selftest`.

Контейнер ecbnt
---------------

    смещение  что
    0         "ecbnt,t\\x0b"          сигнатура, 8 байт
    8         uint32                 число чанков (везде 3)
    12        3 x 16 байт            каталог: id, размер, смещение, флаги

Каталог кончается ровно там, где начинается первый чанк, а каждый следующий
чанк начинается там, где кончается предыдущий, — арифметика сходится на всех
картах, что и подтверждает разбор.

    id 0x0badf00d   данные тайлов
    id 0xf001       имя типа контейнера: "TILEMAP" в поле из 30 байт
    id 0xf002       версия, uint32 = 1

Чанк с данными
--------------

    uint32   сторона сетки тайлов (128 у четырёхкилометровых карт, 256 у восьми)
    строка   базовый каталог, везде "data\\tiles"
    uint32   сколько текстур в палитре карты
    строки   палитра: пути вида "region1\\rocks.dds"
    uint32[] сетка, сторона x сторона

Строка — это uint32 длины без нуля, потом байты, потом нулевой байт.

Сетка
-----

Ячейка тайла — 32 юнита мира, то есть 4 ячейки рельефа: сторона сетки
тайлов равна N/4, где N — сторона displace.bin. Порядок тот же, что у
рельефа: `cells[row * side + col]`, row вдоль Z, col вдоль X. Установлено
корреляцией класса тайла с уклоном на пяти картах — правильный вариант
даёт разделение уклона между травой и камнем 13-20 градусов, любой
разворот или транспонирование роняет его до нуля.

**Младший байт uint32 — индекс в палитре карты.** Проверено по плоскостям
байтов: младший байт принимает ровно значения 0..len(palette)-1.

Старшие байты почти всегда нули, но не совсем. На шести картах в сумме
20 ячеек из семисот тысяч несут ненулевой ТРЕТИЙ байт — 19 раз значение 1
и один раз 2 (r2m1). Байты 1 и 3 нулевые везде без исключений. Значит это
не флаг, а какое-то маленькое число: похоже на вариант или поворот, который
родной редактор почти нигде не выставлял.

Смысла мы ему не приписываем и сами никогда не ставим, но при записи
сохраняем как было — потому и работаем с ячейкой как с целым uint32, а не
с байтом.

Палитра во всех картах отсортирована побайтово, поэтому при записи мы её
тоже сортируем.

Текстовый вариант
-----------------

У отладочных карт (`t`, `t1`, `pl`, `zoo` — все названы не по шаблону rXmX)
level.tile лежит в старом текстовом виде: строка ``data\\tiles``, строка со
стороной сетки, дальше на каждую ячейку путь, табуляция, число, табуляция —
и никакой палитры. Ни одна игровая карта его не использует, поэтому такой
файл мы распознаём и внятно об этом сообщаем, но не читаем.
"""

import struct

SIGNATURE = b"ecbnt,t\x0b"
CHUNK_DATA = 0x0BADF00D
CHUNK_NAME = 0xF001
CHUNK_VERSION = 0xF002
NAME_FIELD = b"TILEMAP" + b"\x00" * 23   # 30 байт, одинаково на всех картах
VERSION_BLOB = struct.pack("<I", 1)
DEFAULT_BASE = "data\\tiles"

CELL = 32          # юнитов мира на ячейку тайла
CELLS_PER_TILE = 4  # ячеек рельефа на ячейку тайла


class TileFormatError(Exception):
    pass


def _read_string(buf, off):
    (n,) = struct.unpack_from("<I", buf, off)
    off += 4
    if off + n + 1 > len(buf):
        raise TileFormatError("строка вылезает за конец файла")
    s = buf[off:off + n].decode("cp1251")
    off += n
    if buf[off] != 0:
        raise TileFormatError("строка не закрыта нулём")
    return s, off + 1


def _write_string(out, s):
    b = s.encode("cp1251")
    out += struct.pack("<I", len(b))
    out += b
    out += b"\x00"


class Tilemap:
    """Карта тайлов одного уровня."""

    def __init__(self, side, palette, cells, base=DEFAULT_BASE):
        self.side = side
        self.palette = list(palette)
        self.cells = cells            # list[int], side*side, uint32 как в файле
        self.base = base

    # ------------------------------------------------------------ чтение

    @classmethod
    def load(cls, path):
        with open(path, "rb") as f:
            return cls.parse(f.read())

    @classmethod
    def parse(cls, data):
        if data[:10] == b"data\\tiles":
            raise TileFormatError(
                "level.tile в старом текстовом виде — так сделаны только "
                "отладочные карты, игровые используют контейнер ecbnt")
        if data[:8] != SIGNATURE:
            raise TileFormatError("не контейнер ecbnt: %r" % data[:8])
        (count,) = struct.unpack_from("<I", data, 8)
        chunks = {}
        off = 12
        for _ in range(count):
            cid, size, pos, _flags = struct.unpack_from("<IIII", data, off)
            off += 16
            chunks[cid] = data[pos:pos + size]
        if CHUNK_DATA not in chunks:
            raise TileFormatError("нет чанка с данными тайлов")

        blob = chunks[CHUNK_DATA]
        (side,) = struct.unpack_from("<I", blob, 0)
        base, o = _read_string(blob, 4)
        (ntex,) = struct.unpack_from("<I", blob, o)
        o += 4
        palette = []
        for _ in range(ntex):
            s, o = _read_string(blob, o)
            palette.append(s)

        need = side * side * 4
        rest = len(blob) - o
        if rest != need:
            raise TileFormatError(
                "после палитры %d байт, а сетка %dx%d требует %d"
                % (rest, side, side, need))
        cells = list(struct.unpack_from("<%dI" % (side * side), blob, o))
        return cls(side, palette, cells, base)

    # ------------------------------------------------------------ запись

    def dump(self):
        blob = bytearray()
        blob += struct.pack("<I", self.side)
        _write_string(blob, self.base)
        blob += struct.pack("<I", len(self.palette))
        for s in self.palette:
            _write_string(blob, s)
        blob += struct.pack("<%dI" % len(self.cells), *self.cells)

        parts = [(CHUNK_DATA, bytes(blob)),
                 (CHUNK_NAME, NAME_FIELD),
                 (CHUNK_VERSION, VERSION_BLOB)]

        out = bytearray()
        out += SIGNATURE
        out += struct.pack("<I", len(parts))
        pos = 12 + 16 * len(parts)
        for cid, payload in parts:
            out += struct.pack("<IIII", cid, len(payload), pos, 0)
            pos += len(payload)
        for _cid, payload in parts:
            out += payload
        return bytes(out)

    def save(self, path):
        with open(path, "wb") as f:
            f.write(self.dump())

    # ------------------------------------------------------------ работа

    def index_at(self, row, col):
        """Индекс палитры в ячейке."""
        return self.cells[row * self.side + col] & 0xFF

    def set_index(self, row, col, idx):
        """Меняет индекс, сохраняя старшие байты — там у r1m1 есть флаг."""
        i = row * self.side + col
        self.cells[i] = (self.cells[i] & ~0xFF) | (idx & 0xFF)

    def name_at(self, row, col):
        """Имя текстуры без каталога и расширения, нижним регистром."""
        return tile_key(self.palette[self.index_at(row, col)])

    def counts(self):
        """Сколько ячеек у каждой текстуры палитры."""
        out = [0] * len(self.palette)
        for v in self.cells:
            out[v & 0xFF] += 1
        return out

    def remap(self, names):
        """Пересобирает палитру из списка путей и переиндексирует сетку.

        Палитра сортируется побайтово, как во всех оригинальных картах.
        Неиспользуемые текстуры выбрасываются: держать их в палитре можно,
        но оригиналы так не делают."""
        used = sorted({names[v & 0xFF] for v in self.cells})
        pos = {n: i for i, n in enumerate(used)}
        cells = []
        for v in self.cells:
            cells.append((v & ~0xFF) | pos[names[v & 0xFF]])
        self.palette = used
        self.cells = cells

    @classmethod
    def blank(cls, side, texture, base=DEFAULT_BASE):
        return cls(side, [texture], [0] * (side * side), base)


def tile_key(path):
    """'region1\\GROUND_WASTE.dds' -> 'ground_waste'."""
    tail = path.replace("/", "\\").split("\\")[-1]
    if "." in tail:
        tail = tail.rsplit(".", 1)[0]
    return tail.lower()
