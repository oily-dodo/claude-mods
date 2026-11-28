import sys, glob
exec(open(sys.argv[1]+'/diff.py').read().split('files = sorted')[0])
d = sys.argv[2]; x0,y0,x1,y1 = map(int, sys.argv[3:7])
files = sorted(glob.glob(d+'/d*.tif'))
prev=None; out=[]
for i,f in enumerate(files):
    w,h,spp,dd = load(f)
    cur = [dd[((y*w+x)*spp)]+dd[((y*w+x)*spp)+1]+dd[((y*w+x)*spp)+2] for y in range(y0,y1) for x in range(x0,x1)]
    if prev:
        # pixels that got much brighter, and much darker
        up = sum(1 for a,b in zip(cur,prev) if a-b>150); dn = sum(1 for a,b in zip(cur,prev) if b-a>150)
        if up+dn>3: out.append('%4d %5.2fs up %3d down %3d' % (i, i/30, up, dn))
    prev=cur
print('\n'.join(out))
