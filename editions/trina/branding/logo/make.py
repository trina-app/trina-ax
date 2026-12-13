#!/usr/bin/env python3
"""Writes every Trina AX logo and app icon file from one place, then renders the PNGs.

    python3 editions/trina/branding/logo/make.py <Geist-Variable.woff2|ttf>

Needs fontTools (pip install fonttools brotli) for the wordmark, rsvg-convert (brew install librsvg) for the PNGs and
macOS's iconutil for the desktop app's .icns.
The Geist font is ax.trina.app's (public/docs/assets/site-nav/Geist-Variable.woff2 in the website repository, OFL).
The web app's PNG icons and favicon.ico come from web/public/favicon.svg afterwards: bun web/scripts/make-icons.ts.
"""
import os, shutil, struct, subprocess, sys, tempfile, zlib
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..', '..'))
TOP = 'M16 19.028L11.497 13.85L2.528 11.25L11.497 8.65L16 3.472L20.503 8.65L29.472 11.25L20.503 13.85Z'
SIDES = ['M29.472 11.25L20.503 13.85L20.503 23.35L29.472 20.75Z', 'M11.497 13.85L2.528 11.25L2.528 20.75L11.497 23.35Z',
         'M16 19.028L11.497 13.85L11.497 23.35L16 28.528Z', 'M20.503 13.85L16 19.028L16 28.528L20.503 23.35Z']
# light = the primary mark (ink sides, Signal Orange top); dark = for dark backgrounds (paper sides, brighter orange)
COLOURS = {'light': ('#14110f', '#ff5b1f'), 'dark': ('#f6f2ea', '#ff6a33')}
# the app icon's light tile: brand paper, toned a little darker at the bottom so it still reads on a white home screen
TILE_TOP, TILE_BOTTOM, TILE_FLAT = '#fbf9f4', '#efe9de', '#f6f2ea'
GRADIENT = f'<linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="{TILE_TOP}"/><stop offset="1" stop-color="{TILE_BOTTOM}"/></linearGradient>'


def mark(theme):
    ink, top = COLOURS[theme]
    return ('<defs><mask id="m" maskUnits="userSpaceOnUse" x="-8" y="-8" width="48" height="48"><rect x="-8" y="-8" width="48" height="48" fill="#fff"/>'
            f'<path d="{TOP}" fill="#000" stroke="#000" stroke-width="3" stroke-linejoin="round"/><path d="M16 19.028L16 29.528" stroke="#000" stroke-width="1.65"/></mask></defs>'
            f'<g fill="{ink}" stroke="{ink}" stroke-width="0.25" stroke-linejoin="round" mask="url(#m)">' + ''.join(f'<path d="{d}"/>' for d in SIDES) +
            f'</g><path d="{TOP}" fill="{top}"/>')


def scaled(theme, s):
    return f'<g transform="translate(16 16) scale({s}) translate(-16 -16)">{mark(theme)}</g>'


def svg(body, box='0 0 32 32', extra=''):
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{box}"{extra}>{body}</svg>\n'


# a rounded tile (tabs, the web app, Windows tiles drawn by us): hairline edge so it holds on white
def rounded_tile(s):
    return svg(f'<defs>{GRADIENT}</defs><rect width="32" height="32" rx="7.2" fill="url(#bg)"/>'
               '<rect x=".25" y=".25" width="31.5" height="31.5" rx="6.95" fill="none" stroke="#14110f" stroke-opacity=".12" stroke-width=".5" data-edge=""/>' + scaled('light', s))


# a full-bleed square (iOS and the stores cut their own corners; an edge line would be cut too)
def square_tile(s):
    return svg(f'<defs>{GRADIENT}</defs><rect width="32" height="32" fill="url(#bg)"/>' + scaled('light', s))


def wordmark(theme, font):
    """The site nav's logo (.logo in the website's base.css): a 26 px mark, 10 px gap, "Trina AX" in Geist 650 at 17 px,
    letter-spacing -0.03em, the words' cap height centred on the mark. Text as outlines, so no font is needed."""
    f = instantiateVariableFont(TTFont(font), {'wght': 650})
    gs, cmap, upm = f.getGlyphSet(), f.getBestCmap(), f['head'].unitsPerEm
    size = 17.0; k = size / upm; spacing = -0.03 * size
    x, parts = 0.0, []
    for ch in 'Trina AX':
        g = gs[cmap[ord(ch)]]
        pen = SVGPathPen(gs)
        g.draw(TransformPen(pen, (k, 0, 0, -k, x, 0)))
        if pen.getCommands(): parts.append(pen.getCommands())
        x += g.width * k + spacing
    width = 36 + x - spacing
    baseline = 13 + f['OS/2'].sCapHeight * k / 2
    ink = COLOURS[theme][0]
    return svg(f'<svg width="26" height="26" viewBox="0 0 32 32">{mark(theme)}</svg><path transform="translate(36 {baseline:.3f})" fill="{ink}" d="{" ".join(parts)}"/>',
               f'0 0 {width:.2f} 26')


def write(rel, text):
    p = os.path.join(ROOT, rel)
    with open(p, 'w') as fh: fh.write(text)
    return p


def png(src, out, w, h=None):
    subprocess.run(['rsvg-convert', '-w', str(w), '-h', str(h or w), os.path.join(ROOT, src), '-o', os.path.join(ROOT, out)], check=True)


def mac_icns():
    """The Mac app's .icns (electron-builder.config.ts mac.icon; DMG and Mac App Store): each size rendered from the SVG
    and packed by Apple's iconutil, which writes 16 and 32 px as ic04/ic05 (ARGB) and the rest as PNG. Not
    electron-builder's own converter: its icons tool put PNG data into icp4/icp5, which macOS reads as old 24-bit RGB,
    so System Settings' lists (16/32 pt at 1x) showed colourful noise. tests/unit/desktop-mac-icns.test.ts decodes it."""
    iconset = os.path.join(ROOT, 'desktop/build-resources/icon.iconset')
    shutil.rmtree(iconset, ignore_errors=True); os.makedirs(iconset)
    for size in (16, 32, 128, 256, 512):
        png('desktop/scripts/trina-icon.svg', f'desktop/build-resources/icon.iconset/icon_{size}x{size}.png', size)
        png('desktop/scripts/trina-icon.svg', f'desktop/build-resources/icon.iconset/icon_{size}x{size}@2x.png', size * 2)
    subprocess.run(['iconutil', '-c', 'icns', iconset, '-o', os.path.join(ROOT, 'desktop/build-resources/icon.icns')], check=True)
    shutil.rmtree(iconset)


def png_rgba(path):
    """The pixels of an 8-bit RGBA PNG as rsvg-convert writes it (non-interlaced), as bytes, row by row from the top."""
    data = open(path, 'rb').read()
    at, idat, w, h = 8, b'', 0, 0
    while at < len(data):
        n, kind = struct.unpack('>I4s', data[at:at + 8])
        if kind == b'IHDR':
            w, h, depth, ctype, _, _, interlace = struct.unpack('>IIBBBBB', data[at + 8:at + 21])
            assert (depth, ctype, interlace) == (8, 6, 0), path
        elif kind == b'IDAT': idat += data[at + 8:at + 8 + n]
        at += 12 + n
    raw, out, stride = zlib.decompress(idat), bytearray(), w * 4
    prev = bytearray(stride)
    for y in range(h):
        f, row = raw[y * (stride + 1)], bytearray(raw[y * (stride + 1) + 1:(y + 1) * (stride + 1)])
        for i in range(stride):
            a = row[i - 4] if i >= 4 else 0; b = prev[i]; c = prev[i - 4] if i >= 4 else 0
            if f == 1: row[i] = (row[i] + a) & 255
            elif f == 2: row[i] = (row[i] + b) & 255
            elif f == 3: row[i] = (row[i] + (a + b) // 2) & 255
            elif f == 4:
                p = a + b - c; pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                row[i] = (row[i] + (a if pa <= pb and pa <= pc else b if pb <= pc else c)) & 255
        out += row; prev = row
    return w, h, bytes(out)


def win_ico():
    """The Windows app's .ico (electron-builder.config.ts win.icon and the NSIS installer, uninstaller and header
    icons): each size rendered from the SVG, 16 to 128 px as 32-bit BMP with an AND mask and 256 px as PNG, the classic
    layout every Windows path reads. Not electron-builder's own converter: its icons tool wrote seven PNG entries scaled
    with a ringing filter (pixels outside the tile at alpha 1..5, white or black), which Windows drew as a dark ring and
    specks around the tile. tests/unit/desktop-win-ico.test.ts decodes it."""
    entries = []
    with tempfile.TemporaryDirectory() as tmp:
        for size in (16, 20, 24, 32, 40, 48, 64, 96, 128, 256):
            out = os.path.join(tmp, f'{size}.png')
            png('desktop/scripts/trina-icon.svg', out, size)
            if size == 256:
                entries.append((size, open(out, 'rb').read())); continue
            w, h, px = png_rgba(out)
            xor = bytearray(); mask = bytearray()
            mask_stride = ((w + 31) // 32) * 4
            for y in reversed(range(h)):  # BMP rows go bottom up
                bits = bytearray(mask_stride)
                for x in range(w):
                    r, g, b, a = px[(y * w + x) * 4:(y * w + x) * 4 + 4]
                    xor += bytes((b, g, r, a)) if a else b'\0\0\0\0'
                    if not a: bits[x // 8] |= 0x80 >> (x % 8)
                mask += bits
            header = struct.pack('<IiiHHIIiiII', 40, w, h * 2, 1, 32, 0, len(xor) + len(mask), 0, 0, 0, 0)
            entries.append((size, header + bytes(xor) + bytes(mask)))
    ico = struct.pack('<HHH', 0, 1, len(entries)); at = 6 + 16 * len(entries); body = b''
    for size, data in entries:
        ico += struct.pack('<BBBBHHII', size % 256, size % 256, 0, 0, 1, 32, len(data), at); at += len(data); body += data
    with open(os.path.join(ROOT, 'desktop/build-resources/icon.ico'), 'wb') as fh: fh.write(ico + body)


def main():
    font = sys.argv[1]
    L = 'editions/trina/branding/logo'
    for t in COLOURS:
        write(f'{L}/mark-{t}.svg', svg(mark(t)))
        write(f'{L}/wordmark-{t}.svg', wordmark(t, font))
        for size in (512, 1024): png(f'{L}/mark-{t}.svg', f'{L}/mark-{t}-{size}.png', size)
    import re
    box = re.search(r'viewBox="0 0 ([\d.]+) 26"', open(os.path.join(ROOT, f'{L}/wordmark-light.svg')).read())
    ratio = 26 / float(box.group(1))
    for t in COLOURS:
        for w in (512, 1024): png(f'{L}/wordmark-{t}.svg', f'{L}/wordmark-{t}-{w}.png', w, round(w * ratio))
    write(f'{L}/app-icon.svg', rounded_tile(0.78))
    write(f'{L}/app-icon-square.svg', square_tile(0.83))
    for size in (512, 1024): png(f'{L}/app-icon-square.svg', f'{L}/app-icon-{size}.png', size)  # store uploads (Play's 512 px icon)

    # the web app's tab and installed icon (web/scripts/make-icons.ts renders the PNGs and favicon.ico from it)
    write('web/public/favicon.svg', rounded_tile(0.88))
    # the desktop app: macOS icon grid (an 824 px tile with 184 px corners on 1024), the mark at 0.82 of the tile
    write('desktop/scripts/trina-icon.svg',
          '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">\n'
          '<!-- The desktop app\'s icon (Trina edition), written by editions/trina/branding/logo/make.py: the macOS icon grid (an 824 px\n'
          '     tile with 184 px corners on a 1024 px canvas), the light tile with a hairline edge, the mark at 0.82 of the tile.\n'
          '     make.py packs it into desktop/build-resources/icon.icns (iconutil) and icon.ico. -->\n'
          f'<defs>{GRADIENT}</defs>\n'
          '<rect x="100" y="100" width="824" height="824" rx="184" fill="url(#bg)"/>\n'
          '<rect x="101.5" y="101.5" width="821" height="821" rx="182.5" fill="none" stroke="#14110f" stroke-opacity=".12" stroke-width="3"/>\n'
          f'<g transform="translate(100 100) scale(25.75)">{scaled("light", 0.82)}</g>\n</svg>\n')
    png('desktop/scripts/trina-icon.svg', 'desktop/build-resources/icon.png', 1024)
    mac_icns()
    win_ico()
    # Linux (electron-builder.config.ts linux.icon): the same icon at each size the hicolor icon theme looks up; GNOME's
    # lookup stops at 512, so a lone 1024 px picture showed a generic gear (QA TC-5353). The .deb adds the SVG as scalable.
    for size in (16, 24, 32, 48, 64, 128, 256, 512):
        png('desktop/scripts/trina-icon.svg', f'desktop/build-resources/linux-icons/{size}x{size}.png', size)

    # phones (mobile/app.config.ts): iOS icon full-bleed; Android adaptive foreground (mark only) on adaptive-background;
    # the launch screen's mark (light) and its dark-mode twin. The notification icon stays the white silhouette.
    # No dark icon tile, ever (owner 2026-11-16): mobile/app.config.ts gives iOS this icon.png as its dark and tinted
    # appearances too, else iOS 18+ darkens it into a black tile in Notification Center and the Dark home screen.
    # tests/unit/brand-light-icons.test.ts samples every icon file written here.
    M = 'editions/trina/branding/mobile'
    write(f'{M}/icon.svg', square_tile(0.83)); png(f'{M}/icon.svg', f'{M}/icon.png', 1024)
    write(f'{M}/adaptive-icon.svg', svg(scaled('light', 0.5))); png(f'{M}/adaptive-icon.svg', f'{M}/adaptive-icon.png', 1024)
    write(f'{M}/adaptive-background.svg', svg(f'<defs>{GRADIENT}</defs><rect width="32" height="32" fill="url(#bg)"/>')); png(f'{M}/adaptive-background.svg', f'{M}/adaptive-background.png', 1024)
    write(f'{M}/splash-icon.svg', svg(scaled('light', 1))); png(f'{M}/splash-icon.svg', f'{M}/splash-icon.png', 1024)
    write(f'{M}/splash-icon-dark.svg', svg(scaled('dark', 1))); png(f'{M}/splash-icon-dark.svg', f'{M}/splash-icon-dark.png', 1024)

    # Microsoft Store tiles: the square icon, and the wide tile
    S = 'editions/trina/microsoft-store/build-resources'
    write(f'{S}/wide-tile.svg', svg(f'<defs>{GRADIENT}</defs><rect width="62" height="30" fill="url(#bg)"/><svg x="16" y="0" width="30" height="30" viewBox="0 0 32 32">{scaled("light", 0.64)}</svg>', '0 0 62 30'))
    for name, size in [('LargeTile', 310), ('LargeTile.scale-200', 620), ('SmallTile', 71), ('SmallTile.scale-200', 142), ('Square150x150Logo', 150),
                       ('Square150x150Logo.scale-200', 300), ('Square44x44Logo', 44), ('Square44x44Logo.scale-200', 88), ('Square44x44Logo.targetsize-256', 256),
                       ('StoreLogo', 50), ('StoreLogo.scale-200', 100)]:
        png(f'{M}/icon.svg', f'{S}/appx/{name}.png', size)
    png(f'{S}/wide-tile.svg', f'{S}/appx/Wide310x150Logo.png', 310, 150)
    png(f'{S}/wide-tile.svg', f'{S}/appx/Wide310x150Logo.scale-200.png', 620, 300)


if __name__ == '__main__':
    main()
