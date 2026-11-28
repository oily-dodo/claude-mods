import sys, struct
exec(open(sys.argv[1]+'/diff.py').read().split('files = sorted')[0])
d, out, cols, x0, y0, x1, y1, k = sys.argv[2], sys.argv[3], int(sys.argv[4]), *map(int, sys.argv[5:10])
idx = [int(x) for x in sys.argv[10:]]
cw, ch = (x1-x0)*k, (y1-y0)*k
rows = (len(idx)+cols-1)//cols
W, H = cols*(cw+3), rows*(ch+3)
img = bytearray(b'\xff'*W*H*3)
for n,i in enumerate(idx):
    w,h,spp,dd = load('%s/d%04d.tif' % (d, i))
    ox, oy = (n%cols)*(cw+3), (n//cols)*(ch+3)
    for y in range(ch):
        for x in range(cw):
            s=((y0+y//k)*w + x0+x//k)*spp; t=((oy+y)*W+ox+x)*3
            img[t:t+3]=dd[s:s+3]
ent = [(256,3,1,W),(257,3,1,H),(258,3,1,8),(259,3,1,1),(262,3,1,2),(273,4,1,8+2+12*9+4),(277,3,1,3),(278,3,1,H),(279,4,1,len(img))]
hdr = b'II*\x00' + struct.pack('<I', 8) + struct.pack('<H', len(ent))
for tag,typ,cnt,val in ent:
    hdr += struct.pack('<HHI', tag, typ, cnt) + (struct.pack('<HH', val, 0) if typ==3 else struct.pack('<I', val))
open(out,'wb').write(hdr+struct.pack('<I',0)+bytes(img))
