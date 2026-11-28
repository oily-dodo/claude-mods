import sys
exec(open(sys.argv[1]+'/diff.py').read().split('files = sorted')[0])
d=sys.argv[2]
for i in map(int, sys.argv[3:]):
    w,h,spp,a = load('%s/d%04d.tif'%(d,i-1)); _,_,_,b = load('%s/d%04d.tif'%(d,i))
    pts=[(x,y) for y in range(h) for x in range(w) if sum(b[(y*w+x)*spp:(y*w+x)*spp+3])-sum(a[(y*w+x)*spp:(y*w+x)*spp+3])>150]
    if pts: print(i, len(pts), 'x', min(p[0] for p in pts), max(p[0] for p in pts), 'y', min(p[1] for p in pts), max(p[1] for p in pts))
