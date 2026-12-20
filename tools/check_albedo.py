"""Sverka sgenerirovannoy dnevnoy tekstury s originalom po tsvetu.

Zapusk iz kornya ustanovki igry:
    python vibemapper/tools/check_albedo.py <karta> <katalog s day.raw>

Merit dve veshchi, kotorye glaz chitaet kak "raznoobrazie":
  * kak zelen ubyvaet s uklonom (sklony dolzhny kamenet);
  * skolko raznitsy OSTAETSYA pri odinakovom uklone (pyatna zemli i travy).

Vtoroe u originala bolshe pervogo, poetomu odnimi pravilami po uklonu
kartinku ne spasti - nuzhna pyatnistost.
"""
import math, os, sys
import numpy as np
from PIL import Image

BANDS = [(0,3),(3,7),(7,15),(15,25),(25,40),(40,90)]

def field(mapdir):
    h = np.fromfile(os.path.join(mapdir,'displace.bin'), dtype='<f4')
    n = int(round(math.sqrt(h.size))); h = h.reshape(n,n)
    gx = np.gradient(h,axis=1)/8.; gy = np.gradient(h,axis=0)/8.
    return h, n, np.degrees(np.arctan(np.hypot(gx,gy)))

def rs(f,S):
    ir=(np.arange(S)*(f.shape[0]/S)).astype(int)
    ic=(np.arange(S)*(f.shape[1]/S)).astype(int)
    return f[np.ix_(ir,ic)][::-1,:]

def halflife(g):
    """Na skolki pikselyakh avtokorrelyatsiya zeleni padaet vdvoe = razmer pyatna."""
    prev = (0, 1.0)
    for d in range(1, 150):
        a, b = g[:, :-d], g[:, d:]
        c = ((a-a.mean())*(b-b.mean())).mean()/(a.std()*b.std())
        if c < 0.5:
            return prev[0] + (prev[1]-0.5)/(prev[1]-c)*(d-prev[0])
        prev = (d, c)
    return float('nan')

def metrics(a, sl, land, tag):
    R,G,B = a[...,0],a[...,1],a[...,2]
    lum = 0.299*R+0.587*G+0.114*B
    gn  = (G-(R+B)/2)/np.maximum(lum,1)
    print('  %s' % tag)
    out = {}
    for lo,hi in BANDS:
        mk = land&(sl>=lo)&(sl<hi)
        if mk.sum()<500: continue
        out[(lo,hi)] = (lum[mk].mean(), gn[mk].mean())
        print('    slope %2d-%2d  lum %6.1f  green %.4f' % (lo,hi,lum[mk].mean(),gn[mk].mean()))
    mk = land&(sl>=3)&(sl<15)
    patch = gn[mk].std()
    lpatch = lum[mk].std()
    hl = halflife(gn)
    print('    ALL land    lum %6.1f  green %.4f  sd %.4f' % (lum[land].mean(), gn[land].mean(), gn[land].std()))
    print('    pyatna: zelen sd %.4f  yarkost sd %5.1f  razmer (poluspad) %5.1f px'
          % (patch, lpatch, hl))
    out['all'] = (lum[land].mean(), gn[land].mean(), gn[land].std(), patch, lpatch, hl)
    return out

def main():
    name = sys.argv[1] if len(sys.argv)>1 else 'r1m1'
    gen  = sys.argv[2]
    root = os.getcwd()
    mapdir = os.path.join(root,'data','maps',name)
    h,n,slope = field(mapdir)

    orig = None
    for f in os.listdir(mapdir):
        lf = f.lower()
        if lf.endswith('.dds') and 'lightmap' in lf and ('day' in lf and 'daytime' in lf.replace('_','')):
            orig = os.path.join(mapdir,f)
    if orig is None:
        print('ne nashel dnevnoy lightmap v', mapdir); sys.exit(2)

    A = np.asarray(Image.open(orig).convert('RGB')).astype(np.float32)
    S = A.shape[0]
    sl = rs(slope,S)
    water = np.fromfile(os.path.join(mapdir,'water.raw'),dtype='<u2')
    wn = int(round(math.sqrt(water.size)))
    land = ~(rs(np.repeat(np.repeat(water.reshape(wn,wn)>0,4,0),4,1).astype(np.float32),S)>.5)

    B = np.fromfile(os.path.join(gen,'day.raw'),dtype=np.uint8).astype(np.float32)
    Sg = int(round(math.sqrt(B.size/3))); B = B.reshape(Sg,Sg,3)
    if Sg != S:
        print('razmery ne sovpali: original %d, sgenerirovano %d' % (S,Sg)); sys.exit(2)

    print('%s, dnevnaya tekstura %dx%d' % (name,S,S))
    o = metrics(A, sl, land, 'ORIGINAL')
    g = metrics(B, sl, land, 'GENERATOR')

    print('\n  raznitsa:')
    lo_o,_ = o[(0,3)]; hi_o,_ = o[(40,90)]
    lo_g,_ = g[(0,3)]; hi_g,_ = g[(40,90)]
    print('    padenie yarkosti ploskoe->krutoe: original %.2fx, generator %.2fx' % (hi_o/lo_o, hi_g/lo_g))
    print('    padenie zeleni  ploskoe->krutoe: original %.2fx, generator %.2fx'
          % (o[(40,90)][1]/o[(0,3)][1], g[(40,90)][1]/g[(0,3)][1]))
    print('    pyatnistost zeleni (pri 3-15deg): original %.4f, generator %.4f'
          % (o['all'][3], g['all'][3]))
    print('    pyatnistost yarkosti:             original %.1f, generator %.1f'
          % (o['all'][4], g['all'][4]))
    print('    razmer pyatna (poluspad):         original %.1f px, generator %.1f px'
          % (o['all'][5], g['all'][5]))
    print('    razbros yarkosti: original %.1f, generator %.1f'
          % (np.asarray(A).std(), np.asarray(B).std()))

main()
