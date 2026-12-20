# -*- coding: utf-8 -*-
"""Цвет лайтмапа под дорогой — сколько его от грунта, а сколько от колеи.

Запуск из корня установки игры:
    python vibemapper/tools/check_roadtint.py

Зачем вообще красить под дорогой
--------------------------------

Модель дороги в игре не самосветящаяся: её цвет умножается на лайтмап
ландшафта под ней. Оставишь под шоссе траву — асфальт позеленеет. В оригинале
под дорогой действительно светлее, и этот скрипт меряет, насколько.

ЧИСЛА ОТСЮДА В ГЕНЕРАТОР НЕ ИДУТ. Под просёлком получается яркость 1.48 от
средней по карте, и полоса такой яркости заметно белит дорогу: в лайтмапе
оригинала поверх грунта нарисована ещё и сама колея, а её в игре и так рисует
дорожная модель. Какой под дорогой грунт, спрашиваем у тайлмапа —
tools/check_undertiles.py, оттуда ROAD_STRIP и ROAD_SHAPE в static/texgen.js.
Здешний замер остаётся проверкой: цвет шоссе (1.016/1.160/1.435 к земле) почти
совпал с цветом техногенных тайлов (1.001/1.101/1.327), а тайлмап независимо
говорит, что под шоссе чаще всего именно техноген.

Что считаем
-----------

По девяти сюжетным картам берём точки на отрезках между узлами дорог и
смотрим дневной лайтмап: сам цвет (относительно среднего по карте) и
поперечный профиль яркости. Наборы делим на три семейства по имени —
шоссе, просёлок, обрыв.

Лайтмап хранится севером вверх, поэтому его переворачиваем, чтобы совпасть
с мировыми координатами.
"""

import collections
import io
import math
import os
import re
import sys

import numpy as np
from PIL import Image

sys.path.insert(0, os.getcwd())
from vibemapper.level import Level

MAPS = ['r1m1', 'r1m3', 'r1m4', 'r2m1', 'r2m2', 'r3m1', 'r3m2', 'r4m1', 'r4m2']
OFFSETS = list(range(-64, 65, 4))


def family(name):
    n = name.lower()
    if 'cliff' in n:
        return 'обрыв'
    if 'highway' in n or 'hightway' in n or n == 'r_road':
        return 'шоссе'
    return 'просёлок'


def read_nodes(md):
    p = os.path.join(md, 'levelroads.xml')
    if not os.path.exists(p) or os.path.getsize(p) < 200:
        return {}
    text = io.open(p, encoding='cp1251').read()
    out = {}
    for m in re.finditer(r'<RoadNode\b(.*?)/>', text, re.S):
        a = m.group(1)

        def g(k):
            r = re.search(k + r'="([^"]*)"', a)
            return r.group(1) if r else None

        org = (g('org') or '').split()
        if len(org) < 3:
            continue
        out[g('name')] = dict(rs=g('roadset'), fwd=g('FwdZLink'),
                              x=float(org[0]), z=float(org[2]))
    return out


def daylight(md):
    """Дневной лайтмап карты, перевёрнутый под мировые координаты."""
    names = [f for f in os.listdir(md)
             if f.lower().endswith('.dds') and 'lightmap' in f.lower()
             and ('daytime' in f.lower() or '_day' in f.lower())]
    if not names:
        return None
    img = Image.open(os.path.join(md, names[0])).convert('RGB')
    return np.asarray(img).astype(np.float32)[::-1]


def main():
    root = os.getcwd()
    colour = collections.defaultdict(lambda: [np.zeros(3), 0])
    per_set = collections.defaultdict(lambda: [np.zeros(3), 0])
    profile = collections.defaultdict(lambda: [np.zeros(len(OFFSETS)), 0])

    for name in MAPS:
        md = os.path.join(root, 'data', 'maps', name)
        A = daylight(md)
        if A is None:
            continue
        L = A.shape[0]
        world = Level.load(root, name).world_size
        mean = A.reshape(-1, 3).mean(0)
        lum = A.mean(2)
        lum_mean = lum.mean()
        nodes = read_nodes(md)

        for node in nodes.values():
            nxt = nodes.get(node['fwd'])
            if not nxt:
                continue
            fam = family(node['rs'])
            # цвет: три пробы вдоль отрезка
            for t in (0.25, 0.5, 0.75):
                x = node['x'] + (nxt['x'] - node['x']) * t
                z = node['z'] + (nxt['z'] - node['z']) * t
                ix, iz = int(x / world * L), int(z / world * L)
                if not (0 <= ix < L and 0 <= iz < L):
                    continue
                colour[fam][0] += A[iz, ix] / mean
                colour[fam][1] += 1
                per_set[node['rs']][0] += A[iz, ix] / mean
                per_set[node['rs']][1] += 1
            # профиль: поперёк середины отрезка
            dx, dz = nxt['x'] - node['x'], nxt['z'] - node['z']
            seg = math.hypot(dx, dz)
            if seg < 1:
                continue
            px, pz = -dz / seg, dx / seg
            mx, mz = (node['x'] + nxt['x']) / 2, (node['z'] + nxt['z']) / 2
            row = np.zeros(len(OFFSETS))
            ok = True
            for i, d in enumerate(OFFSETS):
                ix = int((mx + px * d) / world * L)
                iz = int((mz + pz * d) / world * L)
                if not (0 <= ix < L and 0 <= iz < L):
                    ok = False
                    break
                row[i] = lum[iz, ix] / lum_mean
            if ok:
                profile[fam][0] += row
                profile[fam][1] += 1

    print('Цвет лайтмапа под дорогой, 1.0 — среднее по карте\n')
    print('%-10s %7s %7s %7s %7s %9s' % ('семейство', 'проб', 'R', 'G', 'B', 'яркость'))
    ground = None
    for fam, (s, c) in colour.items():
        if not c:
            continue
        v = s / c
        print('%-10s %7d %7.3f %7.3f %7.3f %9.3f' % (fam, c, v[0], v[1], v[2], v.mean()))

    # то же в отношении к цвету голой земли — в этих единицах TILE_RATIO
    GROUND = np.array([1.109, 1.039, 1.054])   # замер группы «земля», tiles.py
    print('\nВ отношении к голой земле, для сверки с TILE_RATIO:\n')
    for fam, (s, c) in colour.items():
        if not c or fam == 'обрыв':
            continue
        v = (s / c) / GROUND
        print('   %-10s [%.3f, %.3f, %.3f]' % (fam, v[0], v[1], v[2]))

    print('\nПоперечный профиль яркости, 1.0 — среднее по карте\n')
    print('%-10s %6s' % ('', 'проб'), ' '.join('%5d' % d for d in OFFSETS[::2]))
    for fam, (s, c) in profile.items():
        if c < 50:
            continue
        v = s / c
        print('%-10s %6d' % (fam, c), ' '.join('%5.2f' % v[i]
                                               for i in range(0, len(OFFSETS), 2)))

    print('\nОтносительная сила полосы (ширину модель берёт не отсюда)\n')
    print('%-10s' % '', ' '.join('%5d' % d for d in OFFSETS[len(OFFSETS) // 2::4]))
    for fam, (s, c) in profile.items():
        if c < 50 or fam == 'обрыв':
            continue
        v = s / c
        peak = v[len(OFFSETS) // 2] - 1
        if peak <= 0:
            continue
        rel = [(v[i] - 1) / peak for i in range(len(OFFSETS) // 2, len(OFFSETS), 4)]
        print('%-10s' % fam, ' '.join('%5.2f' % x for x in rel))

    print('\nПо наборам (проб не меньше 150):\n')
    for rs, (s, c) in sorted(per_set.items(), key=lambda kv: -kv[1][1]):
        if c < 150:
            continue
        v = s / c
        print('   %-24s %6d  %.3f %.3f %.3f  яркость %.3f  %s'
              % (rs, c, v[0], v[1], v[2], v.mean(), family(rs)))
    return 0


sys.exit(main())
