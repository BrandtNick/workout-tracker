"""Render the code-native SVG logo into platform icons. Needs local Chrome."""
import base64
import json
import re
import struct
from chrome import Chrome, ROOT

public = ROOT / 'client/public'
svg = (public / 'icon.svg').read_text()
targets = {'icon-192.png': 192, 'icon-512.png': 512, 'icon-maskable-512.png': 512, 'apple-touch-icon.png': 180}
for file in public.glob('*.png'):
    match = re.fullmatch(r'(?:android-icon|apple-icon|ms-icon|favicon)-(\d+)x\d+\.png', file.name)
    if match:
        targets[file.name] = int(match.group(1))
targets.update({'apple-icon.png': 192, 'apple-icon-precomposed.png': 192})
browser = Chrome('.icon-build-profile', 512, 512)
try:
    uri = 'data:image/svg+xml;base64,' + base64.b64encode(svg.encode()).decode()
    for name, size in targets.items():
        data = browser.evaluate('''(async () => {
          const img = new Image(); img.src = ''' + json.dumps(uri) + '''; await img.decode();
          const canvas = document.createElement('canvas'); canvas.width = canvas.height = ''' + str(size) + ''';
          canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);
          return canvas.toDataURL('image/png').split(',')[1];
        })()''')
        (public / name).write_bytes(base64.b64decode(data))
    png = (public / 'favicon-32x32.png').read_bytes()
    (public / 'favicon.ico').write_bytes(struct.pack('<HHH', 0, 1, 1) + struct.pack('<BBBBHHII', 32, 32, 0, 0, 1, 32, len(png), 22) + png)
    print(f'Rendered {len(targets)} PNG icons and favicon.ico from icon.svg.')
finally:
    browser.close()
