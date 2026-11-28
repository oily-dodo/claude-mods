import sys
exec(open(sys.argv[1]+'/diff.py').read().split('files = sorted')[0])
import struct
d, out, cols = sys.argv[2], sys.argv[3], int(sys.argv[4])
idx = [int(x) for x in sys.argv[5:]]
frames = [load('%s/d%04d.tif' % (d, i)) for i in idx]
w, h, spp = frames[0][:3]
rows = (len(idx)+cols-1)//cols
W, H = cols*(w+4), rows*(h+4)
img = bytearray(b'\xff'*W*H*3)
for n,(fw,fh,fs,dd) in enumerate(frames):
    ox, oy = (n%cols)*(w+4), (n//cols)*(h+4)
    for y in range(fh):
        row = dd[y*fw*fs:(y+1)*fw*fs]
        for x in range(fw):
            t = ((oy+y)*W+ox+x)*3; s = x*fs
            img[t:t+3] = row[s:s+3]
ent = [(256,3,1,W),(257,3,1,H),(258,3,1,8),(259,3,1,1),(262,3,1,2),(273,4,1,8+2+12*9+4),(277,3,1,3),(278,3,1,H),(279,4,1,len(img))]
hdr = b'II*\x00' + struct.pack('<I', 8) + struct.pack('<H', len(ent))
for tag,typ,cnt,val in ent:
    hdr += struct.pack('<HHI', tag, typ, cnt) + (struct.pack('<HH', val, 0) if typ==3 else struct.pack('<I', val))
open(out,'wb').write(hdr+struct.pack('<I',0)+bytes(img))
