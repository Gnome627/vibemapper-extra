"""Zamer tsveta i uklona po gruppam taylov na originalnykh kartakh.

Zapusk iz kornya ustanovki igry:
    python vibemapper/tools/check_tilecolor.py

Otkuda berutsya chisla v tilecat.js i tiles.py. Dlya kazhdoy gruppy schitaem
sredniy tsvet dnevnogo laytmapa nad ee yacheykami i sredniy uklon relefa pod
nimi. Tsvet otnositelnyy: 1.0 - srednyaya yarkost karty, tak on ne zavisit
ot togo, kakaya karta svetlee.

Laytmap khranitsya severom vverkh, poetomu ego perevorachivaem, chtoby sovpast
s setkoy taylov i relefom.
"""
import os
import re
import io
import sys
import math
import collections

import numpy as np
from PIL import Image

sys.path.insert(0, os.getcwd())
from vibemapper.tilemap import Tilemap, tile_key
from vibemapper.tiles import visual_group, GROUPS

MAPS = ['r1m1', 'r1m3', 'r1m4', 'r2m1', 'r2m2', 'r3m1', 'r3m2', 'r4m1', 'r4m2']


def phys_classes(root):
    text = io.open(os.path.join(root, 'data', 'tiles', 'tilesprops.xml'),
                   encoding='cp1251').read()
    body = text[text.index('<tiles>'):]
    return {n.lower(): t.split('_')[0]
            for n, t in re.findall(r'<(\w+)\s+type="(\w+)"', body)}


def main():
    root = os.getcwd()
    phys = phys_classes(root)
    acc = collections.defaultdict(lambda: [np.zeros(3), 0])
    slope_acc = collections.defaultdict(lambda: [0.0, 0])
    per_tile = collections.defaultdict(lambda: [np.zeros(3), 0])

    for m in MAPS:
        md = os.path.join(root, 'data', 'maps', m)
        dds = [f for f in os.listdir(md)
               if f.lower().endswith('.dds') and 'lightmap' in f.lower()
               and 'day' in f.lower()]
        if not dds:
            continue
        A = np.asarray(Image.open(os.path.join(md, dds[0])).convert('RGB')).astype(np.float32)
        A = A[::-1]                       # laytmap severom vverkh
        tm = Tilemap.load(os.path.join(md, 'level.tile'))
        side = tm.side
        idx = np.array(tm.cells, dtype=np.uint32).reshape(side, side) & 0xFF
        names = [tile_key(p) for p in tm.palette]
        grp = [visual_group(n, phys.get(n, 'GROUND')) for n in names]

        k = A.shape[0] // side
        blk = A.reshape(side, k, side, k, 3).mean(axis=(1, 3))
        norm = blk.reshape(-1, 3).mean(axis=0)

        h = np.fromfile(os.path.join(md, 'displace.bin'), dtype='<f4')
        n = int(round(math.sqrt(h.size)))
        h = h.reshape(n, n)
        gx = np.gradient(h, axis=1) / 8.0
        gy = np.gradient(h, axis=0) / 8.0
        s4 = np.degrees(np.arctan(np.hypot(gx, gy))).reshape(side, 4, side, 4).mean(axis=(1, 3))

        for i, nm in enumerate(names):
            mk = idx == i
            if mk.sum() < 20:
                continue
            c = blk[mk].mean(axis=0) / norm
            a = per_tile[nm]
            a[0] += c * mk.sum()
            a[1] += mk.sum()
        for g in set(grp):
            ids = [i for i, x in enumerate(grp) if x == g]
            mk = np.isin(idx, ids)
            if mk.sum() < 20:
                continue
            a = acc[g]
            a[0] += blk[mk].mean(axis=0) / norm * mk.sum()
            a[1] += mk.sum()
            sa = slope_acc[g]
            sa[0] += s4[mk].mean() * mk.sum()
            sa[1] += mk.sum()

    total = sum(v[1] for v in acc.values())
    print('Tsvet dnevnogo laytmapa po gruppam taylov, %d kart, %d yacheek' % (len(MAPS), total))
    print('1.0 = srednyaya yarkost karty\n')
    print('%-8s %8s %6s   %6s %6s %6s   %8s %8s  %s'
          % ('gruppa', 'yacheek', 'dolya', 'R', 'G', 'B', 'yarkost', 'zelen', 'uklon'))
    for g in GROUPS:
        if g not in acc:
            continue
        s, c = acc[g]
        v = s / c
        lum = 0.299 * v[0] + 0.587 * v[1] + 0.114 * v[2]
        green = v[1] - (v[0] + v[2]) / 2
        sl = slope_acc[g][0] / slope_acc[g][1]
        print('%-8s %8d %5.1f%%   %6.3f %6.3f %6.3f   %8.3f %+8.3f  %5.1f'
              % (g, c, 100 * c / total, v[0], v[1], v[2], lum, green, sl))

    print('\nOtdelnye tayly, u kotorykh tsvet sporit s gruppoy:')
    for nm, (s, c) in sorted(per_tile.items()):
        v = s / c
        g = visual_group(nm, phys.get(nm, 'GROUND'))
        if g not in acc:
            continue
        gv = acc[g][0] / acc[g][1]
        lum = 0.299 * v[0] + 0.587 * v[1] + 0.114 * v[2]
        glum = 0.299 * gv[0] + 0.587 * gv[1] + 0.114 * gv[2]
        if abs(lum - glum) > 0.35:
            print('  %-24s gruppa %-7s yarkost %.2f, a u gruppy %.2f'
                  % (nm, g, lum, glum))


main()
