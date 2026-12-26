import cairocffi as c, io
from PIL import Image
def draw(n, rog=6):
    s=c.ImageSurface(c.FORMAT_ARGB32,n,n); x=c.Context(s); x.scale(n/32,n/32)
    r=rog; x.new_path(); x.arc(32-r,r,r,-1.5708,0); x.arc(32-r,32-r,r,0,1.5708); x.arc(r,32-r,r,1.5708,3.1416); x.arc(r,r,r,3.1416,4.7124); x.close_path()
    x.set_source_rgb(.27,.31,.333); x.fill()
    x.set_line_cap(c.LINE_CAP_ROUND)
    def l(a,b,y,col,w=3.6): x.set_source_rgb(*col); x.set_line_width(w); x.move_to(a,y); x.line_to(b,y); x.stroke()
    l(5.5,26.5,25.4,(.79,.62,.29)); B=(.36,.56,1)
    l(9,23,20.2,B); l(11.5,20.5,15,B); l(14,18,9.8,B)
    b=io.BytesIO(); s.write_to_png(b); return Image.open(b).convert('RGBA')
I=[draw(n) for n in (256,128,64,48,40,32,24,20,16)]
I[0].save('zasoby/meshpeek.ico',sizes=[i.size for i in I],append_images=I[1:]); I[0].save('zasoby/ikona.png')

# ikony strony: pełny kwadrat, bo iOS sam zaokrągla rogi
for n in (192,512): draw(n, .01).convert('RGB').save(f'web/ikona-{n}.png')
