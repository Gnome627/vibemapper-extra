"""Замер толщины возвышенностей: не иголки ли получаются.

Запуск:
    python vibemapper/tools/check_peaks.py [каталог_с_образцами]

Берёт маску высокого рельефа (выше 85-го процентиля высот) и считает по ней
преобразование расстояния: для каждой ячейки маски — насколько далеко до
ближайшей «не-возвышенности». Максимум этой величины внутри связной области
есть радиус наибольшей вписанной окружности, то есть полутолщина гребня.

Тонкие иглы дают полутолщину в одну-две ячейки. У нормальной горы это
значительно больше.

Требует numpy и scipy (есть в системном Python).
"""

from __future__ import annotations

import math
import os
import sys

import numpy as np
from scipy import ndimage

CELL = 8
GAME_MAPS = ["r1m1", "r1m2", "r1m3", "r1m4", "r2m1", "r2m2", "r3m1", "r3m2"]


def load(path: str) -> np.ndarray:
    a = np.fromfile(path, dtype="<f4")
    n = int(math.isqrt(a.size))
    return a.reshape(n, n)


def peak_stats(h: np.ndarray, pct: float = 85.0) -> dict:
    """Полутолщина возвышенностей в мировых юнитах."""
    thr = np.percentile(h, pct)
    mask = h >= thr
    if not mask.any():
        return {}
    dist = ndimage.distance_transform_edt(mask)

    lab, cnt = ndimage.label(mask)
    if cnt == 0:
        return {}
    # для каждой связной области — её максимальная вписанная полутолщина
    peaks = ndimage.maximum(dist, lab, range(1, cnt + 1))
    sizes = ndimage.sum(mask, lab, range(1, cnt + 1))
    peaks = np.asarray(peaks)
    sizes = np.asarray(sizes)

    big = peaks[sizes >= 8]          # мелкие крапины не считаем
    if big.size == 0:
        big = peaks

    return {
        "areas": int(cnt),
        "thick_med": float(np.median(big)) * CELL,
        "thick_p90": float(np.percentile(big, 90)) * CELL,
        "thick_max": float(big.max()) * CELL,
        # доля ячеек возвышенности, у которых до края не больше одной ячейки
        "needle_frac": float((dist[mask] <= 1.0).mean()) * 100,
    }


def show(label: str, st: dict) -> None:
    if not st:
        print(f"{label:22s} нет данных")
        return
    print(
        f"{label:22s} областей {st['areas']:5d}  "
        f"полутолщина: медиана {st['thick_med']:6.1f}  "
        f"p90 {st['thick_p90']:6.1f}  макс {st['thick_max']:6.1f} юн.  "
        f"| нитей {st['needle_frac']:5.1f}%"
    )


def main() -> int:
    root = os.getcwd()
    print("Полутолщина возвышенностей (выше 85-го процентиля высот).")
    print("«Нити» — доля ячеек, у которых до края возвышенности не больше 8 юнитов.\n")

    print("--- оригинальные карты ---")
    orig = []
    for m in GAME_MAPS:
        p = os.path.join(root, "data", "maps", m, "displace.bin")
        if not os.path.exists(p):
            continue
        st = peak_stats(load(p))
        orig.append(st)
        show(m, st)

    if orig:
        print()
        med = np.median([s["thick_med"] for s in orig])
        ndl = np.median([s["needle_frac"] for s in orig])
        print(f"{'ОРИГИНАЛ, медиана':22s} полутолщина {med:6.1f} юн.,  нитей {ndl:5.1f}%")

    sample_dir = sys.argv[1] if len(sys.argv) > 1 else None
    if not sample_dir:
        return 0

    print("\n--- образцы генератора ---")
    gen = {}
    for name, label in [("base.bin", "базовый рельеф"),
                        ("rim.bin", "обод карты")]:
        p = os.path.join(sample_dir, name)
        if not os.path.exists(p):
            continue
        st = peak_stats(load(p))
        gen[name] = st
        show(label, st)

    if orig and gen:
        print()
        target_med = np.median([s["thick_med"] for s in orig])
        target_ndl = np.median([s["needle_frac"] for s in orig])
        bad = 0
        # Обод — сплошная стена по замыслу, для него только нижняя граница.
        # Базовый рельеф проверяем с двух сторон: слишком тонко — иглы,
        # слишком толсто — те самые пузырчатые «блобы» из r4m1.
        checks = [
            ("base.bin", "базовый рельеф", target_med * 0.6, target_med * 2.5),
            ("rim.bin", "обод карты", target_med * 0.6, None),
        ]
        for name, label, lo_t, hi_t in checks:
            st = gen.get(name)
            if not st:
                continue
            ok_t = st["thick_med"] >= lo_t and (hi_t is None or st["thick_med"] <= hi_t)
            ok_n = st["needle_frac"] <= target_ndl * 1.6
            if not ok_t or not ok_n:
                bad += 1
            rng = f">= {lo_t:.1f}" if hi_t is None else f"{lo_t:.1f}..{hi_t:.1f}"
            print(
                f"  {'OK  ' if (ok_t and ok_n) else 'МИМО'} {label:18s} "
                f"полутолщина {st['thick_med']:5.1f} (нужно {rng}), "
                f"нитей {st['needle_frac']:4.1f}% (нужно <= {target_ndl * 1.6:.1f}%)"
            )
        print()
        if bad:
            print(f"СЛИШКОМ ТОНКО: {bad}")
            return 1
        print("Возвышенности по толщине сопоставимы с оригиналом.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
