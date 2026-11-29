from PIL import Image, ImageFilter, ImageDraw
import os, sys
IMG='C:/Users/81802/Desktop/claude-test/新しい作業_20261125/img'
def L(n): return Image.open(os.path.join(IMG,n+'.webp')).convert('RGBA')
room=L('room')
base=room.crop((0,90,960,630)).resize((1536,864),Image.LANCZOS)
U=1536/320           # ゲーム座標1あたりの画素
def put(name, gx, gbottom, gh):
    s=L(name); h=round(gh*U); w=round(s.width*h/s.height)
    s=s.convert('RGBa').resize((w,h),Image.LANCZOS).convert('RGBA')
    cx=gx*U; by=(gbottom-30)*U
    sh=Image.new('RGBA',base.size,(0,0,0,0))
    ImageDraw.Draw(sh).ellipse((cx-w*0.36, by-12, cx+w*0.36, by+12), fill=(120,70,40,60))
    base.alpha_composite(sh.filter(ImageFilter.GaussianBlur(8)))
    base.alpha_composite(s,(round(cx-w/2), round(by-h)))
# ソファに3人（座る高さはゲームと同じ）
put('lumie_happy', 104, 182, 94)
put('noa_happy', 166, 180, 84)
put('gald_happy', 230, 182, 92)
# 手前のラグに3人（すこし小さく、足が切れない高さ）
put('pururu_happy', 74, 204, 66)
put('mii_happy', 134, 206, 76)
put('konoha_happy', 196, 206, 80)
# ミケは右手前に立つ（腰は下の端）
put('nurse_happy', 282, 214, 112)
out=sys.argv[1]
base.convert('RGB').save(out); print(out)
