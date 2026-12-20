# -*- coding: utf-8 -*-
"""Что лежит под дорогами в оригинале: откуда взяты ROAD_STRIP и ROAD_SHAPE.

Запуск из корня установки игры:
    python vibemapper/tools/check_undertiles.py

Зачем
-----

Модель дороги в игре не самосветящаяся: её цвет умножается на лайтмап
ландшафта под ней. Оставишь под шоссе траву — асфальт позеленеет. Значит,
под дорогой надо положить тот грунт, по которому она идёт, — а какой именно,
честнее всего спросить у тайлмапа оригинала, а не у лайтмапа: в лайтмапе
поверх грунта нарисована ещё и сама колея, и повторять её текстурой значит
светить дорогой поверх дорожной модели (см. tools/check_roadtint.py, там тот
самый замер яркости).

Считаем две вещи по девяти сюжетным картам:

  1. состав — какие визуальные группы тайлов лежат под узлами дорог,
     против доли той же группы по всей карте;
  2. профиль — как доля целевой группы спадает по мере удаления от оси.

Первое даёт ROAD_STRIP (какую группу класть), второе — ROAD_SHAPE (полку и
спад экспоненты). Оба в static/texgen.js.

Ячейка тайла — 32 юнита, строка ячейки считается от z=0, как в редакторе.
"""

import collections
import io
import math
import os
import re
import sys

sys.path.insert(0, os.getcwd())
from vibemapper import tiles as T
from vibemapper.tilemap import Tilemap

MAPS = ['r1m1', 'r1m3', 'r1m4', 'r2m1', 'r2m2', 'r3m1', 'r3m2', 'r4m1', 'r4m2']
CELL = 32
OFFSETS = list(range(0, 81, 4))
WANT = {'dirt': 'ground', 'highway': 'tech'}     # что проверяем в профиле


def family(name):
    """Семейство набора — то же правило, что roadFamily в static/roads.js."""
    n = (name or '').lower()
    if 'cliff' in n:
        return 'cliff'
    if 'highway' in n or 'hightway' in n or n == 'r_road':
        return 'highway'
    return 'dirt'


def read_nodes(path):
    text = io.open(path, encoding='cp1251').read()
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


def main():
    root = os.getcwd()
    group = {}
    for t in T.load_catalogue(root):
        group[t['key']] = t['group']
        group[t['name'].lower()] = t['group']

    whole = collections.Counter()
    cells = 0
    under = collections.defaultdict(collections.Counter)
    hits = {k: [0] * len(OFFSETS) for k in WANT}
    probes = {k: [0] * len(OFFSETS) for k in WANT}

    for name in MAPS:
        md = os.path.join(root, 'data', 'maps', name)
        tile_path = os.path.join(md, 'level.tile')
        road_path = os.path.join(md, 'levelroads.xml')
        if not (os.path.exists(tile_path) and os.path.exists(road_path)):
            continue
        tm = Tilemap.load(tile_path)
        side = tm.side

        def at(x, z):
            r, c = int(z // CELL), int(x // CELL)
            if 0 <= r < side and 0 <= c < side:
                return group.get(tm.name_at(r, c), '?')
            return None

        for r in range(side):
            for c in range(side):
                whole[group.get(tm.name_at(r, c), '?')] += 1
                cells += 1

        nodes = read_nodes(road_path)
        for node in nodes.values():
            nxt = nodes.get(node['fwd'])
            if not nxt:
                continue
            fam = family(node['rs'])
            # состав: четыре пробы вдоль отрезка
            for t in (0.0, 0.25, 0.5, 0.75):
                g = at(node['x'] + (nxt['x'] - node['x']) * t,
                       node['z'] + (nxt['z'] - node['z']) * t)
                if g:
                    under[fam][g] += 1
            # профиль: поперёк середины отрезка, в обе стороны
            if fam not in WANT:
                continue
            dx, dz = nxt['x'] - node['x'], nxt['z'] - node['z']
            seg = math.hypot(dx, dz)
            if seg < 1:
                continue
            px, pz = -dz / seg, dx / seg
            mx, mz = (node['x'] + nxt['x']) / 2, (node['z'] + nxt['z']) / 2
            for i, d in enumerate(OFFSETS):
                for s in (1, -1):
                    g = at(mx + px * d * s, mz + pz * d * s)
                    if g:
                        probes[fam][i] += 1
                        if g == WANT[fam]:
                            hits[fam][i] += 1

    print('Состав тайлов под дорогой, в скобках доля группы по всей карте\n')
    for fam in ('dirt', 'highway', 'cliff'):
        cc = under[fam]
        total = sum(cc.values())
        if not total:
            continue
        print('   под %-9s (%d проб)' % (fam, total))
        for g, v in cc.most_common():
            print('      %-8s %5.1f%%   (по карте %4.1f%%)'
                  % (g, 100.0 * v / total, 100.0 * whole[g] / cells))
        print('')

    print('Доля целевой группы по расстоянию от оси, юниты — это ROAD_SHAPE\n')
    print('%-10s' % '', ' '.join('%5d' % d for d in OFFSETS))
    for fam in ('dirt', 'highway'):
        if not probes[fam][0]:
            continue
        v = [hits[fam][i] / probes[fam][i] for i in range(len(OFFSETS))]
        bg = whole[WANT[fam]] / float(cells)
        print('%-10s' % fam, ' '.join('%5.2f' % x for x in v),
              '  фон %.2f  (%s)' % (bg, WANT[fam]))
        # то же за вычетом фона и с единицей на оси: в этих числах живёт модель
        rel = [(x - bg) / (v[0] - bg) for x in v]
        print('%-10s' % '  отн.', ' '.join('%5.2f' % x for x in rel))
    return 0


sys.exit(main())
