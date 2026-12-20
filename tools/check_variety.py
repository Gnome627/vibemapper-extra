"""Насколько часто в оригинале меняется разновидность тайла внутри группы.

Вопрос простой: если художник кладёт траву, он кладёт одну и ту же
текстуру травы большим пятном или чередует соседние?

Считаем по парам соседних ячеек одной визуальной группы: доля пар, где
текстура разная. И среднюю длину прогона одинаковой текстуры вдоль строки.

Запуск: python vibemapper/tools/check_variety.py
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, ROOT)

from vibemapper.tilemap import Tilemap, TileFormatError, tile_key
from vibemapper.tiles import load_catalogue, visual_group


def main():
    cat = {t["key"]: t for t in load_catalogue(ROOT)}
    maps_dir = os.path.join(ROOT, "data", "maps")
    print(f"{'карта':<10}{'группа':<9}{'текстур':>8}{'ячеек':>8}"
          f"{'смен':>8}{'прогон':>8}")
    print("-" * 51)
    totals = {}
    for name in sorted(os.listdir(maps_dir)):
        path = os.path.join(maps_dir, name, "level.tile")
        if not os.path.isfile(path) or not os.path.getsize(path):
            continue
        try:
            tm = Tilemap.load(path)
        except TileFormatError:
            continue
        grp = []
        for p in tm.palette:
            k = tile_key(p)
            t = cat.get(k)
            grp.append(t["group"] if t else visual_group(k, "GROUND"))
        side = tm.side
        g = [grp[c & 0xFF] for c in tm.cells]
        idx = [c & 0xFF for c in tm.cells]

        per_group = {}
        for r in range(side):
            for c in range(side):
                i = r * side + c
                per_group.setdefault(g[i], [0, 0, 0, set()])
                st = per_group[g[i]]
                st[0] += 1
                st[3].add(idx[i])
                for j in (i + 1 if c + 1 < side else None,
                          i + side if r + 1 < side else None):
                    if j is None or g[j] != g[i]:
                        continue
                    st[1] += 1
                    if idx[j] != idx[i]:
                        st[2] += 1
        for gr, st in sorted(per_group.items()):
            cells, pairs, diff, texs = st
            if len(texs) < 2 or cells < 200:
                continue
            rate = diff / pairs if pairs else 0
            run = 1 / rate if rate else float("inf")
            print(f"{name:<10}{gr:<9}{len(texs):>8}{cells:>8}"
                  f"{rate:>8.3f}{run:>8.1f}")
            a = totals.setdefault(gr, [0, 0])
            a[0] += diff
            a[1] += pairs
    print("-" * 51)
    print("итого по всем картам:")
    for gr, (diff, pairs) in sorted(totals.items()):
        rate = diff / pairs if pairs else 0
        run = 1 / rate if rate else float("inf")
        print(f"  {gr:<9} смен {rate:.3f}   средний прогон {run:.1f} ячеек")


main()
