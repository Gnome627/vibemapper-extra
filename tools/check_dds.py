"""Сверка кодировщика DDS сторонним декодером.

Запуск:
    node vibemapper/tools/check_dds.js <каталог>
    python vibemapper/tools/check_dds.py <каталог>

Читает записанные .dds через PIL и сравнивает с исходными пикселями. DXT1 —
сжатие с потерями, поэтому побайтового совпадения быть не может; проверяем,
что ошибка в пределах, нормальных для DXT1, и что заголовок читается.

Дополнительно сверяет заголовок с настоящим лайтмапом игры.
"""

from __future__ import annotations

import os
import struct
import sys

import numpy as np
from PIL import Image

SIZE = 256
# DXT1 даёт 5-6-5 бит на цвет, так что средняя ошибка в пару единиц — норма.
# Порог с запасом, но достаточно узкий, чтобы поймать сломанный кодировщик.
MAX_MEAN_ERR = 6.0
MAX_P99_ERR = 40.0


def header(path: str) -> dict:
    b = open(path, "rb").read(128)
    size, flags, h, w, pitch, depth, mips = struct.unpack("<7I", b[4:32])
    pf = struct.unpack("<8I", b[76:108])
    caps = struct.unpack("<5I", b[108:128])
    return {
        "magic": b[:4], "flags": flags, "h": h, "w": w, "pitch": pitch,
        "mips": mips, "pfFlags": pf[1], "fourCC": pf[2].to_bytes(4, "little"),
        "caps1": caps[0],
    }


def main() -> int:
    if len(sys.argv) < 2:
        print("нужен каталог с результатами check_dds.js")
        return 2
    d = sys.argv[1]
    bad = 0

    print("Сверка закодированных текстур с исходником (декодер — PIL)\n")
    print(f"{'картинка':12s} {'средняя ошибка':>15s} {'p99':>7s} {'макс':>6s}")
    print("-" * 44)
    for kind in ("gradient", "terrain", "checker"):
        raw_p = os.path.join(d, kind + ".raw")
        dds_p = os.path.join(d, kind + ".dds")
        if not os.path.exists(dds_p):
            print(f"{kind:12s} нет файла — сначала запустите check_dds.js")
            bad += 1
            continue

        src = np.frombuffer(open(raw_p, "rb").read(), dtype=np.uint8)
        src = src.reshape(SIZE, SIZE, 3).astype(float)
        got = np.asarray(Image.open(dds_p).convert("RGB")).astype(float)

        if got.shape != src.shape:
            print(f"{kind:12s} размер {got.shape} вместо {src.shape}")
            bad += 1
            continue

        err = np.abs(got - src)
        mean, p99, mx = err.mean(), np.percentile(err, 99), err.max()
        ok = mean <= MAX_MEAN_ERR and p99 <= MAX_P99_ERR
        if not ok:
            bad += 1
        print(f"{kind:12s} {mean:15.2f} {p99:7.1f} {mx:6.0f}  "
              f"{'OK' if ok else 'СЛИШКОМ ГРУБО'}")

    # заголовок против настоящего лайтмапа игры
    real = os.path.join(os.getcwd(), "data", "maps", "r1m1",
                        "lightmap_daytime_r1m1.dds")
    mine = os.path.join(d, "terrain.dds")
    if os.path.exists(real) and os.path.exists(mine):
        print("\nЗаголовок: наш против оригинального лайтмапа игры")
        a, b = header(mine), header(real)
        for key in ("magic", "flags", "pfFlags", "fourCC", "caps1"):
            same = a[key] == b[key]
            if not same:
                bad += 1
            print(f"  {key:9s} наш={a[key]!r:14} игра={b[key]!r:14} "
                  f"{'OK' if same else 'РАСХОЖДЕНИЕ'}")
        # мипы и pitch зависят от размера, сверяем правило, а не значение
        exp_mips = SIZE.bit_length()
        print(f"  {'mips':9s} наш={a['mips']} (ожидалось {exp_mips}), "
              f"у игры {b['mips']} для 1024")
        if a["mips"] != exp_mips:
            bad += 1
        if a["pitch"] != SIZE * SIZE // 2:
            print(f"  pitch неверный: {a['pitch']}")
            bad += 1

    print()
    if bad:
        print(f"НЕ СОШЛОСЬ: {bad}")
        return 1
    print("Кодировщик DDS даёт корректные файлы.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
