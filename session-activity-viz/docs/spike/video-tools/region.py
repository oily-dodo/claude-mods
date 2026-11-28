import sys, glob, os
exec(open(sys.argv[1]+'/diff.py').read().split('files = sorted')[0])
d = sys.argv[2]; x0,y0,x1,y1 = map(int, sys.argv[3:7])
files = sorted(glob.glob(d+'/d*.tif'))
vals = []
for f in files:
    w,h,spp,dd = load(f)
    mx = 0; tot = 0; n = 0
    for y in range(y0,y1):
        for x in range(x0,x1):
            s=(y*w+x)*spp; v=dd[s]+dd[s+1]+dd[s+2]; tot+=v; n+=1; mx=max(mx,v)
    vals.append((tot/n, mx))
for i,(m,mx) in enumerate(vals):
    if i>0 and (abs(m-vals[i-1][0])>6 or abs(mx-vals[i-1][1])>120): print('%4d %6.2fs mean %6.1f max %4d' % (i, i/30, m, mx))
