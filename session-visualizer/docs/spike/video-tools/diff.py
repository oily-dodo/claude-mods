import struct, sys, os, glob
def load(p):
    b = open(p,'rb').read()
    le = b[:2] == b'II'; E = '<' if le else '>'
    off = struct.unpack(E+'I', b[4:8])[0]
    n = struct.unpack(E+'H', b[off:off+2])[0]
    tags = {}
    for i in range(n):
        e = b[off+2+12*i: off+14+12*i]
        tag, typ, cnt = struct.unpack(E+'HHI', e[:8])
        val = struct.unpack(E+('H' if typ==3 else 'I'), e[8:10] if typ==3 else e[8:12])[0]
        tags[tag] = (typ, cnt, val, e[8:12])
    w, h = tags[256][2], tags[257][2]
    spp = tags.get(277, (0,0,3))[2]
    typ, cnt, val, raw = tags[273]
    if cnt == 1: offs = [val]
    else: offs = list(struct.unpack(E+str(cnt)+'I', b[val:val+4*cnt]))
    typ2, cnt2, val2, raw2 = tags[279]
    if cnt2 == 1: lens = [val2]
    else: lens = list(struct.unpack(E+str(cnt2)+'I', b[val2:val2+4*cnt2]))
    data = b''.join(b[o:o+l] for o,l in zip(offs,lens))
    return w, h, spp, data
files = sorted(glob.glob(os.path.join(sys.argv[1], 'd*.tif')))
prev = None; rows = []
for i, f in enumerate(files):
    w, h, spp, d = load(f)
    # grayscale-ish: sum of rgb, sampled every 2 px
    g = [d[k]+d[k+1]+d[k+2] for k in range(0, len(d)-2, spp*2)]
    if prev is not None and len(prev) == len(g):
        diffs = [abs(a-b) for a,b in zip(g, prev)]
        big = sum(1 for x in diffs if x > 90)
        rows.append((i, i/30, sum(diffs)/len(diffs), big))
    prev = g
print('w h spp', w, h, spp, 'frames', len(files))
for r in rows: print('%4d %6.2f %7.2f %6d' % r)
