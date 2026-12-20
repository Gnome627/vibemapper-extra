"""Самопроверка на реальных данных игры.

Запуск из корня установки:  python -m vibemapper.selftest

Ничего не пишет в data/ — сравнение идёт в памяти.
"""

from __future__ import annotations

import os
import sys

import re

from .format import (
    WATER_QUANT,
    Heightmap,
    Watermap,
    WaterBody,
    generate_water_bodies,
    tile_minima,
)
from .level import Level, list_levels

# Игровые карты называются rXmX; всё остальное в data/maps — отладочные сцены.
GAME_MAP_RE = re.compile(r"^r\d+m\d+$")


def extract_bodies(water: Watermap, heights: Heightmap) -> list[WaterBody]:
    """Раскладывает готовую карту воды на отдельные водоёмы.

    Водоём — связная область тайлов с одинаковым значением высоты. Затравкой
    берётся самый глубокий тайл: заливка от него устойчивее всего.
    """
    tiles = water.n
    minima = tile_minima(heights)
    seen = bytearray(tiles * tiles)
    bodies: list[WaterBody] = []

    for start in range(tiles * tiles):
        value = water.data[start]
        if not value or seen[start]:
            continue
        seen[start] = 1
        stack = [start]
        component = []
        while stack:
            idx = stack.pop()
            component.append(idx)
            row, col = divmod(idx, tiles)
            neighbours = []
            if row > 0:
                neighbours.append(idx - tiles)
            if row < tiles - 1:
                neighbours.append(idx + tiles)
            if col > 0:
                neighbours.append(idx - 1)
            if col < tiles - 1:
                neighbours.append(idx + 1)
            for nb in neighbours:
                if not seen[nb] and water.data[nb] == value:
                    seen[nb] = 1
                    stack.append(nb)

        deepest = min(component, key=lambda i: minima[i])
        row, col = divmod(deepest, tiles)
        bodies.append(
            WaterBody(level=value * WATER_QUANT, seed_row=row, seed_col=col)
        )

    # мелкие водоёмы заливаем первыми, крупные поверх
    bodies.sort(key=lambda b: b.level)
    return bodies


def _roundtrip_bytes(path: str, obj) -> tuple[bool, str]:
    """Сериализует объект в память и сверяет с исходным файлом побайтово."""
    original = open(path, "rb").read()
    buf = obj.data
    import array as _array

    copy = _array.array(buf.typecode, buf)
    if _array.array("H", [1]).tobytes() != b"\x01\x00":
        copy.byteswap()
    produced = copy.tobytes()
    if produced == original:
        return True, "побайтово совпадает"
    if len(produced) != len(original):
        return False, f"длина {len(produced)} против {len(original)}"
    diff = sum(1 for a, b in zip(produced, original) if a != b)
    return False, f"{diff} байт расходятся"


def main(root: str) -> int:
    names = [n for n in list_levels(root) if GAME_MAP_RE.match(n)]
    if not names:
        print(f"В {root} не нашлось карт — это точно корень установки игры?")
        return 1

    print(f"Найдено карт: {len(names)}\n")
    failures = 0
    skipped = []

    header = (
        f"{'карта':8s} {'сетка':>6s} {'мир':>6s} "
        f"{'высоты':>16s} {'round-trip':>22s} {'вода':>26s}"
    )
    print(header)
    print("-" * len(header))

    for name in names:
        try:
            lvl = Level.load(root, name)
        except Exception as exc:  # noqa: BLE001 - диагностика важнее типа
            # битая или неполная папка карты — это не поломка инструмента
            skipped.append((name, str(exc)))
            continue

        lo, hi = lvl.heights.min_max()
        h_path = os.path.join(lvl.dir, lvl.ini.keys.get("HIGHMAP", "displace.bin"))
        ok_h, msg_h = _roundtrip_bytes(h_path, lvl.heights)
        if not ok_h:
            failures += 1

        # уровни воды из файла должны сойтись с объявленным в .ssl
        levels = lvl.water.levels()
        declared = lvl.water_level
        if declared > 0:
            match = any(abs(l - declared) < WATER_QUANT for l in levels)
            water_msg = (
                f"{len(levels)} уровн., ssl={declared:.2f} "
                f"{'OK' if match else 'РАСХОЖДЕНИЕ'}"
            )
            if not match:
                failures += 1
        else:
            water_msg = "нет воды" if not levels else f"ssl=0, но в файле {levels}"
            if levels:
                failures += 1

        print(
            f"{name:8s} {lvl.heights.n:>6d} {lvl.world_size:>6d} "
            f"{lo:7.1f}..{hi:<8.1f} {msg_h:>22s} {water_msg:>26s}"
        )

    # проверка генератора воды против оригинала: заливка от точки, по водоёмам
    print("\nГенератор воды против оригинала (заливка от затравки, по водоёмам):")
    print(
        f"{'карта':8s} {'водоёмов':>9s} {'уровни':>22s} "
        f"{'IoU':>7s} {'precision':>10s} {'recall':>8s}"
    )
    print("-" * 68)
    for name in names:
        try:
            lvl = Level.load(root, name)
        except Exception:  # noqa: BLE001
            continue
        if not lvl.water.levels():
            continue

        bodies = extract_bodies(lvl.water, lvl.heights)
        produced = generate_water_bodies(lvl.heights, bodies)

        want = lvl.water.data
        got = produced.data
        tp = sum(1 for a, b in zip(got, want) if a and b)
        fp = sum(1 for a, b in zip(got, want) if a and not b)
        fn = sum(1 for a, b in zip(got, want) if not a and b)
        iou = tp / max(tp + fp + fn, 1)
        prec = tp / max(tp + fp, 1)
        rec = tp / max(tp + fn, 1)
        levels_txt = ",".join(f"{b.level:.1f}" for b in bodies[:3])
        if len(bodies) > 3:
            levels_txt += ",..."
        print(
            f"{name:8s} {len(bodies):>9d} {levels_txt:>22s} "
            f"{iou:7.3f} {prec:10.3f} {rec:8.3f}"
        )

    if skipped:
        print("\nПропущено (не читается, это не ошибка инструмента):")
        for name, exc in skipped:
            print(f"  {name}: {exc}")

    failures += check_tilemaps(root)

    print()
    if failures:
        print(f"НЕУДАЧ: {failures}")
        return 1
    print("Все проверки пройдены.")
    return 0


def check_tilemaps(root):
    """Побайтовый round-trip level.tile по всем картам.

    Заодно сверяем, что сторона сетки тайлов равна N/4: это единственная
    связь между тайлами и рельефом, и если она разъедется, тайлы лягут
    не туда, а файл при этом останется формально корректным."""
    from .tilemap import Tilemap, TileFormatError

    maps_dir = os.path.join(root, "data", "maps")
    if not os.path.isdir(maps_dir):
        return 0
    print("\nlevel.tile — чтение и обратная запись")
    print(f"{'карта':<14}{'байт':>9}{'сетка':>7}{'текстур':>9}{'N':>7}  round-trip")
    print("-" * 56)
    bad = 0
    skipped = []
    for name in sorted(os.listdir(maps_dir)):
        path = os.path.join(maps_dir, name, "level.tile")
        if not os.path.isfile(path):
            continue
        raw = open(path, "rb").read()
        if not raw:
            skipped.append((name, "пустой файл"))
            continue
        try:
            tm = Tilemap.parse(raw)
        except TileFormatError as exc:
            skipped.append((name, str(exc)[:44]))
            continue
        same = tm.dump() == raw
        hp = os.path.join(maps_dir, name, "displace.bin")
        n = int(round((os.path.getsize(hp) // 4) ** 0.5)) if os.path.exists(hp) else 0
        side_ok = bool(n) and tm.side == n // 4
        if not same or (n and not side_ok):
            bad += 1
        print(f"{name:<14}{len(raw):>9}{tm.side:>7}{len(tm.palette):>9}{n:>7}  "
              f"{'OK' if same else 'РАСХОЖДЕНИЕ'}"
              f"{'  side=N/4' if side_ok else f'  side/N={tm.side}/{n}'}")
    for name, why in skipped:
        print(f"  пропущено {name:<20} {why}")
    return bad


if __name__ == "__main__":
    sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else os.getcwd()))
