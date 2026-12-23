"""
Generates the game's pixel art into apps/client/public/art/.

Everything is drawn from code, so it can be tweaked and re-run:

    python3 tools/art/generate.py

Ships are drawn in greys so the game can tint them in each player's colour;
their engine glow is a separate, untinted layer. Planets and the background
are drawn in full colour. Sprites are tiny on purpose and are scaled up in
the game with nearest-neighbour filtering, which keeps the pixels sharp.

Needs Pillow and numpy.
"""

from __future__ import annotations

import math
import random
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parents[2] / "apps" / "client" / "public" / "art"

# 4x4 Bayer matrix for ordered dithering, normalised to 0..1.
BAYER = np.array([[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]) / 16.0


# ---- Ships ---------------------------------------------------------------------

def shade_mask(mask: np.ndarray, panel_lines: list[tuple[int, int, int, int]] = ()) -> np.ndarray:
    """Turn a boolean silhouette into a shaded grey sprite with a dark outline (RGBA)."""
    h, w = mask.shape
    img = np.zeros((h, w, 4), dtype=np.uint8)
    for y in range(h):
        for x in range(w):
            if mask[y, x]:
                above = y == 0 or not mask[y - 1, x]
                below = y == h - 1 or not mask[y + 1, x]
                v = 196
                if above:
                    v = 250
                elif below:
                    v = 120
                elif y < h / 2:
                    v = 214
                img[y, x] = (v, v, v, 255)
            else:
                # Outline: any neighbour inside the silhouette.
                near = any(
                    0 <= y + dy < h and 0 <= x + dx < w and mask[y + dy, x + dx]
                    for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1))
                )
                if near:
                    img[y, x] = (34, 38, 52, 255)
    for x0, y0, x1, y1 in panel_lines:
        for t in np.linspace(0, 1, max(abs(x1 - x0), abs(y1 - y0)) + 1):
            x = round(x0 + (x1 - x0) * t)
            y = round(y0 + (y1 - y0) * t)
            if mask[y, x]:
                img[y, x] = (104, 104, 104, 255)
    return img


def silhouette(size: int, polygons: list[list[tuple[float, float]]], circles=(), holes=()) -> np.ndarray:
    im = Image.new("1", (size, size), 0)
    d = ImageDraw.Draw(im)
    for poly in polygons:
        d.polygon(poly, fill=1)
    for cx, cy, r in circles:
        d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=1)
    for cx, cy, r in holes:
        d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=0)
    return np.array(im, dtype=bool)


def glow_layer(size: int, points: list[tuple[int, int]], color=(110, 230, 255)) -> np.ndarray:
    """Untinted engine glow and lights: a bright core pixel with a softer halo."""
    img = np.zeros((size, size, 4), dtype=np.uint8)
    for x, y in points:
        for dx, dy, a in ((0, 0, 255), (-1, 0, 150), (0, -1, 90), (0, 1, 90), (-2, 0, 60)):
            px, py = x + dx, y + dy
            if 0 <= px < size and 0 <= py < size and img[py, px, 3] < a:
                img[py, px] = (*color, a)
    return img


def save(arr: np.ndarray, name: str) -> None:
    Image.fromarray(arr, "RGBA").save(OUT / name)


def ships() -> None:
    s = 24
    defs = {
        # Facing right. Small and pointy.
        "interceptor": dict(
            polys=[
                [(5, 12), (10, 9), (17, 10), (21, 12), (17, 14), (10, 15)],
                [(7, 6), (12, 9), (10, 11)],
                [(7, 18), (12, 15), (10, 13)],
            ],
            lines=[(10, 12, 18, 12)],
            glow=[(4, 12), (6, 7), (6, 17)],
            lights=[(18, 12)],
        ),
        # A longer hull with two engine pods.
        "cruiser": dict(
            polys=[
                [(3, 10), (17, 9), (22, 12), (17, 15), (3, 14)],
                [(5, 5), (15, 6), (15, 9), (5, 9)],
                [(5, 15), (15, 15), (15, 18), (5, 19)],
            ],
            lines=[(6, 12, 19, 12), (9, 10, 9, 14)],
            glow=[(2, 12), (4, 7), (4, 17)],
            lights=[(19, 12)],
        ),
        # A heavy block with a bridge tower and keel.
        "dreadnought": dict(
            polys=[
                [(1, 8), (18, 7), (23, 12), (18, 17), (1, 16)],
                [(6, 3), (15, 3), (17, 7), (5, 7)],
                [(6, 17), (17, 17), (15, 21), (6, 21)],
            ],
            lines=[(4, 12, 20, 12), (8, 8, 8, 16), (13, 8, 13, 16)],
            glow=[(0, 10), (0, 14), (5, 5), (5, 19)],
            lights=[(20, 12), (10, 5)],
        ),
        # A squat fortress: a round core with four gun arms, no engines.
        "starbase": dict(
            polys=[
                [(10, 2), (14, 2), (14, 22), (10, 22)],
                [(2, 10), (22, 10), (22, 14), (2, 14)],
                [(8, 5), (16, 5), (19, 8), (19, 16), (16, 19), (8, 19), (5, 16), (5, 8)],
            ],
            lines=[(8, 8, 16, 16), (8, 16, 16, 8)],
            glow=[(12, 12), (11, 12)],
            lights=[(12, 3), (12, 20), (3, 12), (20, 12)],
        ),
        # Ancients: a crystalline star, clearly not a player ship.
        "ancient": dict(
            polys=[[
                (12 + 10 * math.cos(a) * (1 if i % 2 == 0 else 0.45), 12 + 10 * math.sin(a) * (1 if i % 2 == 0 else 0.45))
                for i, a in enumerate(np.linspace(0, 2 * math.pi, 12, endpoint=False))
            ]],
            lines=[(12, 4, 12, 20), (4, 12, 20, 12)],
            glow=[(12, 12)],
            lights=[],
            color=(190, 120, 255),
        ),
        # Guardians: a bigger, armoured star with a core.
        "guardian": dict(
            polys=[[
                (12 + 11 * math.cos(a) * (1 if i % 2 == 0 else 0.62), 12 + 11 * math.sin(a) * (1 if i % 2 == 0 else 0.62))
                for i, a in enumerate(np.linspace(math.pi / 8, 2 * math.pi + math.pi / 8, 16, endpoint=False))
            ]],
            lines=[(6, 6, 18, 18), (6, 18, 18, 6)],
            glow=[(12, 12), (11, 12)],
            lights=[],
            color=(255, 120, 90),
        ),
    }
    for name, d in defs.items():
        mask = silhouette(s, d["polys"])
        save(shade_mask(mask, d["lines"]), f"ship-{name}.png")
        glow = glow_layer(s, d["glow"], d.get("color", (110, 230, 255)))
        for x, y in d["lights"]:
            glow[y, x] = (255, 240, 170, 255)
        save(glow, f"ship-{name}-glow.png")

    # The Galactic Center's defence: a ring station, bigger canvas.
    s = 32
    mask = silhouette(
        s,
        polygons=[[(15, 1), (17, 1), (17, 31), (15, 31)], [(1, 15), (31, 15), (31, 17), (1, 17)]],
        circles=[(16, 16, 12)],
        holes=[(16, 16, 8)],
    )
    core = silhouette(s, polygons=[], circles=[(16, 16, 4)])
    save(shade_mask(mask | core, [(16, 12, 16, 20), (12, 16, 20, 16)]), "ship-gcds.png")
    save(glow_layer(s, [(16, 16), (16, 3), (16, 29), (3, 16), (29, 16)], (255, 200, 90)), "ship-gcds-glow.png")


# ---- Planets ---------------------------------------------------------------------

PLANET_PALETTES = {
    # dark → light
    "money": [(92, 44, 12), (170, 86, 20), (232, 150, 48), (255, 214, 120)],
    "science": [(80, 22, 58), (160, 48, 112), (230, 110, 170), (255, 190, 225)],
    "materials": [(52, 34, 22), (104, 70, 44), (160, 112, 74), (210, 166, 122)],
    "wild": [(70, 78, 96), (138, 148, 170), (204, 212, 226), (250, 252, 255)],
}


def planet(kind: str, seed: int) -> np.ndarray:
    size = 16
    r = 7.2
    rnd = random.Random(seed)
    pal = PLANET_PALETTES[kind]
    img = np.zeros((size, size, 4), dtype=np.uint8)
    light = np.array([-0.55, -0.6, 0.58])
    light /= np.linalg.norm(light)
    craters = [(rnd.uniform(-0.5, 0.5), rnd.uniform(-0.5, 0.5), rnd.uniform(0.12, 0.22)) for _ in range(3)]
    for y in range(size):
        for x in range(size):
            nx = (x + 0.5 - size / 2) / r
            ny = (y + 0.5 - size / 2) / r
            d2 = nx * nx + ny * ny
            if d2 > 1:
                continue
            nz = math.sqrt(1 - d2)
            lum = max(0.0, float(np.dot([nx, ny, nz], light))) * 0.9 + 0.15
            if kind == "money":
                # Gas giant bands.
                lum += 0.18 * math.sin(ny * 9 + nx * 1.5)
            elif kind == "materials":
                for cx, cy, cr in craters:
                    if (nx - cx) ** 2 + (ny - cy) ** 2 < cr * cr:
                        lum -= 0.3
            elif kind == "science":
                lum += 0.15 * math.sin((nx + ny) * 7)
            elif kind == "wild":
                lum += 0.12 * math.cos(nx * 6)
            level = lum * 3 + (BAYER[y % 4, x % 4] - 0.5) * 0.9
            c = pal[int(min(3, max(0, round(level))))]
            img[y, x] = (*c, 255)
    return img


def planets() -> None:
    for i, kind in enumerate(PLANET_PALETTES):
        save(planet(kind, 7 + i), f"planet-{kind}.png")
    # Ring drawn around advanced planets: they need a tech before they can be settled.
    s = 20
    ring = np.zeros((s, s, 4), dtype=np.uint8)
    for y in range(s):
        for x in range(s):
            nx = (x + 0.5 - s / 2) / 9.5
            ny = (y + 0.5 - s / 2) / 3.6
            if 0.72 < nx * nx + ny * ny < 1.0:
                ring[y, x] = (245, 245, 255, 255) if x % 3 else (150, 160, 190, 255)
    save(ring, "planet-ring.png")


# ---- Structures and discoveries -----------------------------------------------------

def orbital() -> None:
    """A ring station seen at an angle: the population square an Orbital adds."""
    s = 16
    img = np.zeros((s, s, 4), dtype=np.uint8)
    pal = [(40, 60, 70), (80, 120, 130), (150, 200, 205), (230, 250, 250)]
    for y in range(s):
        for x in range(s):
            nx = (x + 0.5 - s / 2) / 7.4
            ny = (y + 0.5 - s / 2) / 4.2
            d = nx * nx + ny * ny
            hub = (x + 0.5 - s / 2) ** 2 + (y + 0.5 - s / 2) ** 2 < 4.5
            if 0.5 < d <= 1.0 or hub:
                lum = 1.8 - ny * 0.9 - nx * 0.4 + (BAYER[y % 4, x % 4] - 0.5) * 0.9
                if hub:
                    lum += 0.6
                img[y, x] = (*pal[int(min(3, max(0, round(lum))))], 255)
    # Spokes.
    for x in (3, 12):
        img[8, x] = (*pal[1], 255)
    save(img, "planet-orbital.png")


def monolith() -> None:
    """A tall obelisk with a glowing seam."""
    w, h = 9, 20
    img = np.zeros((h, w, 4), dtype=np.uint8)
    for y in range(1, h):
        half = 2 + (y > 3) + (y > 15)
        for x in range(w // 2 - half, w // 2 + half + 1):
            left = x < w // 2
            v = 70 if left else 120
            if y == 1 or x == w // 2 - half:
                v = 160 if left else 60
            img[y, x] = (v, v - 6, v + 18, 255)
    for y in range(4, 16):
        img[y, w // 2] = (255, 214, 120, 255) if y % 3 else (255, 245, 200, 255)
    img[0, w // 2] = (255, 245, 200, 255)
    save(img, "structure-monolith.png")


def discovery() -> None:
    """A face-down discovery tile: a gold hex chip with a star mark."""
    s = 14
    img = np.zeros((s, s, 4), dtype=np.uint8)
    cx = cy = (s - 1) / 2
    for y in range(s):
        for x in range(s):
            dx, dy = abs(x - cx), abs(y - cy)
            # Pointy-top hexagon.
            inside = dx <= 6.0 and dy <= 7.0 - dx * 0.577
            if not inside:
                continue
            edge = dx > 5.0 or dy > 6.0 - dx * 0.577
            lum = 2 - (y - cy) / 6 + (BAYER[y % 4, x % 4] - 0.5) * 0.8
            pal = [(70, 46, 12), (150, 104, 30), (224, 174, 64), (255, 232, 150)]
            img[y, x] = (*pal[int(min(3, max(0, round(lum))))], 255) if not edge else (40, 26, 8, 255)
    for x, y in ((6, 3), (7, 3), (6, 4), (7, 4), (6, 9), (7, 9), (6, 10), (7, 10), (3, 6), (3, 7), (4, 6), (4, 7), (9, 6), (9, 7), (10, 6), (10, 7), (5, 5), (8, 5), (5, 8), (8, 8), (6, 6), (7, 6), (6, 7), (7, 7)):
        img[y, x] = (255, 252, 230, 255)
    save(img, "discovery.png")


# ---- Action icons ----------------------------------------------------------------

# One letter per pixel: K outline, W white, G grey, D dark grey, Y gold, O orange,
# B blue, C cyan, P pink, V violet, L green, R brown.
ICON_COLORS = {
    "K": (14, 18, 30), "W": (244, 248, 255), "G": (166, 176, 196), "D": (92, 102, 126),
    "Y": (240, 205, 84), "O": (240, 140, 60), "B": (74, 122, 214), "C": (110, 230, 255),
    "P": (236, 116, 172), "V": (150, 104, 224), "L": (104, 208, 120), "R": (146, 92, 52),
}

ICONS = {
    # A sector tile with a compass star on it.
    "explore": """
.......KK.......
.....KKBBKK.....
...KKBBBBBBKK...
.KKBBBBWWBBBBKK.
.KBBBBBWWBBBBBK.
.KBBBBKWWKBBBBK.
.KBBKKWWWWKKBBK.
.KBWWWWYYWWWWBK.
.KBWWWWYYWWWWBK.
.KBBKKWWWWKKBBK.
.KBBBBKWWKBBBBK.
.KBBBBBWWBBBBBK.
.KKBBBBWWBBBBKK.
...KKBBBBBBKK...
.....KKBBKK.....
.......KK.......""",
    # A flag planted on a world.
    "influence": """
....KK..........
....KWKKKK......
....KWYYYYKKK...
....KWYYYYYYYK..
....KWYYYOOYYK..
....KWOOYYYYK...
....KWYYKKKK....
....KWKK........
....KWK.........
..KKKWKKKKKK....
.KVVKWKVVVVVKK..
KVVPPKPPVVVVVVK.
KVPPVVVVVVVPVVK.
KVVVVVVVVPPPVVK.
.KVVVVVVVVVVVK..
..KKKKKKKKKKK...""",
    # A flask with something fizzing in it.
    "research": """
.....KKKKKK.....
.....KGWWGK.....
......KWGK......
......KWGK..C...
......KWGK......
.....KKWGKK..C..
.....KWGGDK.....
....KWGGGGDK....
....KWLLLLLK....
...KWLLWLLLLK...
...KLLLLLLWLK...
..KLLWLLLLLLLK..
..KLLLLLWLLLLK..
..KLLLLLLLLLLK..
..KKLLLLLLLLKK..
....KKKKKKKK....""",
    # A ship part slotted in, going up.
    "upgrade": """
.......KK.......
......KLLK......
.....KLLLLK.....
....KLLWWLLK....
...KLLWLLWLLK...
..KLLLLLLLLLLK..
..KKKKLLLLKKKK..
.....KLLLLK.....
.....KLLLLK.....
.....KKKKKK.....
.KKKKKKKKKKKKKK.
.KGKGKGKGKGKGKK.
.KDDDDDDDDDDDDK.
.KDYYDDCCDDPPDK.
.KDDDDDDDDDDDDK.
.KKKKKKKKKKKKKK.""",
    # A hammer.
    "build": """
................
...KKKKKKK......
..KWWGGGGGK.....
.KWGGGGGGGDKK...
.KGGGGGGGGDGDK..
.KGGGGGGGGDGDK..
.KDDDDDDDDDKK...
..KKKKORKKK.....
.....KORRK......
......KORRK.....
.......KORRK....
........KORRK...
.........KORRK..
..........KORRK.
...........KRRK.
............KK..""",
    # A ship under way.
    "move": """
................
................
.......KKK......
.......KGGKK....
..CC..KKGGGGKK..
.....KDGGGGGGGK.
CCC.KOKWWWWCCGGK
...KYOKWWWWCCWGK
...KYOKGGGGGGGGK
CCC.KOKGGGGGGGK.
.....KDGGGGGKK..
..CC..KKGGKK....
.......KGKK.....
.......KK.......
................
................""",
}


def icons() -> None:
    for name, art in ICONS.items():
        rows = art.strip("\n").split("\n")
        assert len(rows) == 16 and all(len(r) == 16 for r in rows), name
        img = np.zeros((16, 16, 4), dtype=np.uint8)
        for y, row in enumerate(rows):
            for x, ch in enumerate(row):
                if ch != ".":
                    img[y, x] = (*ICON_COLORS[ch], 255)
        save(img, f"action-{name}.png")


# ---- Background ---------------------------------------------------------------

def value_noise(w: int, h: int, cell: int, rnd: np.random.Generator) -> np.ndarray:
    gw, gh = w // cell + 2, h // cell + 2
    grid = rnd.random((gh, gw))
    ys, xs = np.mgrid[0:h, 0:w]
    gx, gy = xs / cell, ys / cell
    x0, y0 = gx.astype(int), gy.astype(int)
    fx, fy = gx - x0, gy - y0
    fx = fx * fx * (3 - 2 * fx)
    fy = fy * fy * (3 - 2 * fy)
    a = grid[y0, x0] * (1 - fx) + grid[y0, x0 + 1] * fx
    b = grid[y0 + 1, x0] * (1 - fx) + grid[y0 + 1, x0 + 1] * fx
    return a * (1 - fy) + b * fy


def background() -> None:
    w, h = 480, 300
    rnd = np.random.default_rng(42)
    n = sum(value_noise(w, h, c, rnd) * wgt for c, wgt in ((96, 0.55), (40, 0.3), (16, 0.15)))
    n2 = sum(value_noise(w, h, c, rnd) * wgt for c, wgt in ((120, 0.6), (48, 0.4)))
    base = np.array([5, 7, 13], dtype=float)
    purple = np.array([46, 20, 70], dtype=float)
    teal = np.array([10, 44, 62], dtype=float)
    img = np.zeros((h, w, 3), dtype=float)
    bayer = np.tile(BAYER, (h // 4 + 1, w // 4 + 1))[:h, :w]
    # Quantised nebula: a few hard-edged bands, dithered, so it reads as pixel art.
    p = np.clip((n - 0.45) * 2.6, 0, 1)
    t = np.clip((n2 - 0.5) * 2.4, 0, 1)
    p = np.floor(p * 3 + bayer) / 3
    t = np.floor(t * 3 + bayer) / 3
    img[:] = base
    img += purple[None, None, :] * p[..., None] * 0.75
    img += teal[None, None, :] * t[..., None] * 0.7
    out = np.clip(img, 0, 255).astype(np.uint8)
    # No stars here: the game draws them live (apps/client/src/Starfield.ts).
    Image.fromarray(out, "RGB").save(OUT / "background.png")


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    ships()
    planets()
    orbital()
    monolith()
    discovery()
    icons()
    background()
    print(f"Wrote art to {OUT}")
