"""Draw the coastline image the globe at /fly builds its terrain from.

Each pixel is the distance to the nearest coast: 128 is the shoreline, brighter
is inland, darker is out at sea, 10 levels per ~39 km pixel. The source is
land-50m.json (Natural Earth, public domain) from the world-atlas npm package.

  uv run --no-project --with pillow --with scipy python scripts/globe_land.py \\
      land-50m.json web/frontend/public/static/globe/land.png
"""
import json,sys
import numpy as np
from PIL import Image,ImageDraw
from scipy.ndimage import distance_transform_edt as edt
topo=json.load(open(sys.argv[1]));W,H=2048,1024;SS=2
sx,sy=topo['transform']['scale'];tx,ty=topo['transform']['translate']
arcs=[]
for a in topo['arcs']:
    x=y=0;o=[]
    for dx,dy in a:
        x+=dx;y+=dy;o.append((x*sx+tx,y*sy+ty))
    arcs.append(o)
def ring(r):
    o=[]
    for i in r:
        p=arcs[i] if i>=0 else arcs[~i][::-1]
        o+=p[1:] if o else p
    u=[o[0]]
    for x,y in o[1:]:
        px=u[-1][0]
        while x-px>180:x-=360
        while px-x>180:x+=360
        u.append((x,y))
    if abs(u[-1][0]-u[0][0])>180:   # circles a pole: Antarctica
        u+=[(u[-1][0],-90),(u[0][0],-90)]
    return u
def draw(r,f):
    u=ring(r)
    for k in(-360,0,360): d.polygon([((x+k+180)/360*W*SS,(90-y)/180*H*SS) for x,y in u],fill=f)
im=Image.new('L',(W*SS,H*SS),0);d=ImageDraw.Draw(im)
def geoms(g): return sum((geoms(x) for x in g['geometries']),[]) if g['type']=='GeometryCollection' else [g]
for g in geoms(topo['objects']['land']):
    for poly in ([g['arcs']] if g['type']=='Polygon' else g['arcs']):
        draw(poly[0],255)
        for h in poly[1:]: draw(h,0)
m=np.array(im)>127
m=np.pad(m,((0,0),(200,200)),mode='wrap')
s=(edt(m)-edt(~m))[:,200:-200][::SS*2,::SS*2]/(SS*2)   # 1024x512, in ~39km pixels
out=np.clip(128+s*10,0,255).astype('uint8')
Image.fromarray(out,'L').save(sys.argv[2],optimize=True)
print(out.shape,(s>0).mean())
