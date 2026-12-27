# Rysuje ikonę programu i strony: klocek zerkający zza stołu drukarki.
import cairocffi as c, io, math
from PIL import Image
def draw(n, rog=6.5, skala=.84):
    s=c.ImageSurface(c.FORMAT_ARGB32,n,n); x=c.Context(s); x.scale(n/64,n/64)
    r=rog*2; x.new_path(); x.arc(64-r,r,r,-math.pi/2,0); x.arc(64-r,64-r,r,0,math.pi/2); x.arc(r,64-r,r,math.pi/2,math.pi); x.arc(r,r,r,math.pi,1.5*math.pi); x.close_path()
    x.set_source_rgb(.039,.039,.059); x.fill()
    if n<=24: skala=1.0   # w małej ikonie klocek zajmuje cały kafelek
    x.translate(32,32); x.scale(skala,skala); x.translate(-32,-31.5)
    def pol(p,h):
        x.set_source_rgb(*[int(h[i:i+2],16)/255 for i in (0,2,4)]); x.move_to(*p[0]); [x.line_to(*q) for q in p[1:]]; x.close_path(); x.fill()
    pol([(32,9),(55.4,22.5),(32,36),(8.6,22.5)],'ffb287'); pol([(8.6,22.5),(32,36),(32,50),(8.6,50)],'ff6b2b'); pol([(55.4,22.5),(32,36),(32,50),(55.4,50)],'b83c0c')
    def oko(a,b,rx,ry,h):
        x.save(); x.translate(a,b); x.scale(rx,ry); x.arc(0,0,1,0,2*math.pi); x.restore(); x.set_source_rgb(*h); x.fill()
    k=1.25 if n<=32 else 1   # większe oczy, żeby było je widać
    for a in (21.5,42.5): oko(a,41,3.5*k,5.2*k,(.039,.039,.059))
    if n>32:
        for a in (22.8,43.8): oko(a,38.9,1.4,1.4,(1,1,1))
    x.set_source_rgb(1,1,1); x.set_line_width(5); x.set_line_cap(c.LINE_CAP_ROUND); x.move_to(4 if n>24 else 5,52); x.line_to(60 if n>24 else 59,52); x.stroke()
    b=io.BytesIO(); s.write_to_png(b); return Image.open(b).convert('RGBA')
I=[draw(n) for n in (256,128,64,48,40,32,24,20,16)]
I[0].save('zasoby/meshpeek.ico',sizes=[i.size for i in I],append_images=I[1:]); I[0].save('zasoby/ikona.png')

# ikony strony: pełny kwadrat, bo iOS sam zaokrągla rogi
for n in (192,512): draw(n,.01,.76).convert('RGB').save(f'web/ikona-{n}.png')
