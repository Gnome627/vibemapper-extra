"""Вторая половина сверки JS и Python: см. check_water.js.

Запуск из корня установки игры:
    python vibemapper/tools/check_water.py <каталог_с_выводом_node>
"""

from __future__ import annotations

import os
import re
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from vibemapper.format import Heightmap, generate_water  # noqa: E402
from vibemapper.level import list_levels  # noqa: E402

GAME_MAP = re.compile(r"^r\d+m\d+$")


def water_level(root: str, name: str) -> float:
    raw = open(os.path.join(root, "data", "maps", f"{name}.ssl"), "rb").read()
    m = re.search(rb'<Key\s+name="WATERLEVEL"\s*>([^<]*)</Key>', raw)
    return float(m.group(1)) if m else 0.0


def main() -> int:
    if len(sys.argv) < 2:
        print("нужен каталог с выводом node", file=sys.stderr)
        return 2
    js_dir = sys.argv[1]
    root = os.getcwd()

    names = [n for n in list_levels(root) if GAME_MAP.match(n)]
    bad = 0
    print(f"{'карта':7s} {'уровень':>8s} {'py тайлов':>10s} {'js тайлов':>10s}  вердикт")
    print("-" * 52)
    for name in names:
        level = water_level(root, name)
        h = Heightmap.load(os.path.join(root, "data", "maps", name, "displace.bin"))
        py = generate_water(h, level, 4)
        py_bytes = py.data.tobytes()

        js_path = os.path.join(js_dir, name + ".bin")
        if not os.path.exists(js_path):
            print(f"{name:7s} {level:8.2f} {'':>10s} {'':>10s}  нет файла от node")
            bad += 1
            continue
        js_bytes = open(js_path, "rb").read()

        py_tiles = py.tile_count()
        js_tiles = sum(1 for i in range(0, len(js_bytes), 2) if js_bytes[i] or js_bytes[i + 1])
        same = py_bytes == js_bytes
        if not same:
            bad += 1
        print(
            f"{name:7s} {level:8.2f} {py_tiles:10d} {js_tiles:10d}  "
            f"{'побайтово совпадает' if same else 'РАСХОЖДЕНИЕ'}"
        )

    print()
    if bad:
        print(f"РАСХОЖДЕНИЙ: {bad}")
        return 1
    print("JS и Python дают идентичный результат на всех картах.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
