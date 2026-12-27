"""Check actual rendered pixels on the centered private X11 display."""
from pathlib import Path
import sys
from PIL import Image

folder = Path(sys.argv[1])
selected = sys.argv[2] if len(sys.argv) > 2 else None
checked = []


def check(name, points):
    if selected and selected != name:
        return
    with Image.open(folder / ('preview-' + name + '.png')) as shot:
        width, height = shot.size
        for x, y, rgb in points:
            actual = shot.getpixel((width // 2 + x, height // 2 + y))[:3]
            assert all(abs(v - expected) <= 12 for v, expected in zip(actual, rgb)), (
                name, x, y, actual, rgb)
    checked.append(name)


cream = (255, 244, 217)
blue = (22, 67, 120)
for shot in ('png', 'restarted'):
    check(shot, [(-250, -140, (246, 177, 50)), (250, -140, blue),
                 (0, 0, cream), (96, 0, blue)])
check('zoom', [(0, 0, cream), (96, 0, cream)])
check('pan', [(0, 0, blue), (96, 0, blue)])
check('jpeg', [(-95, -145, (6, 152, 106)), (95, -145, (130, 60, 203)), (0, 0, cream)])
check('local', [(-250, -140, (214, 56, 104)), (250, -140, (47, 145, 223)), (0, 0, cream)])
assert checked, 'Unknown preview shot'
if not selected:
    print('PASS actual GTK pixels for PNG, JPEG, draft snapshot, zoom, pan and restart')
