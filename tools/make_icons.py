#!/usr/bin/env python3
"""Generate the Chrome Feedback extension icons (pure stdlib, no PIL).

Design: rounded blue square, white speech bubble with a tail, three dots.
Renders at 4x supersampling and downsamples for smooth edges.
"""
import math
import struct
import zlib
from pathlib import Path

BLUE = (37, 99, 235, 255)    # #2563EB
WHITE = (255, 255, 255, 255)
SAMPLES = 4                  # supersampling factor
SIZES = [16, 32, 48, 128]
OUT = Path(__file__).resolve().parent.parent / "extension" / "icons"


def sd_round_box(px, py, cx, cy, hw, hh, r):
    qx = abs(px - cx) - hw + r
    qy = abs(py - cy) - hh + r
    ox = max(qx, 0.0)
    oy = max(qy, 0.0)
    return math.hypot(ox, oy) + min(max(qx, qy), 0.0) - r


def sd_triangle(px, py, ax, ay, bx, by, cx, cy):
    # Inigo Quilez's 2D triangle SDF
    pax, pay = px - ax, py - ay
    pbx, pby = px - bx, py - by
    pcx, pcy = px - cx, py - cy

    def edge(ex, ey, fx, fy):
        return (ex * fy - ey * fx, ex * fx + ey * fy)

    e0 = edge(bx - ax, by - ay, pax, pay)
    e1 = edge(cx - bx, cy - by, pbx, pby)
    e2 = edge(ax - cx, ay - cy, pcx, pcy)
    v = [e0[0], e1[0], e2[0]]
    d = [e0[1], e1[1], e2[1]]
    q = [min(-v[0], 0.0), min(-v[1], 0.0), min(-v[2], 0.0)]
    dist = math.copysign(
        math.hypot(max(q[0], 0.0), max(q[1], 0.0), max(q[2], 0.0)),
        min(v[0], min(v[1], v[2])),
    )
    return -dist if (v[0] < 0 and v[1] < 0 and v[2] < 0) else dist


def smooth(d, feather=0.6):
    """SDF -> coverage in [0,1]."""
    return max(0.0, min(1.0, 0.5 - d / feather))


def render(size):
    n = size * SAMPLES
    img = bytearray(n * n * 4)

    for j in range(n):
        for i in range(n):
            x, y = i + 0.5, j + 0.5

            # background rounded square
            bg_d = sd_round_box(x, y, n / 2, n / 2, n / 2, n / 2, n * 0.22)
            bg = smooth(bg_d)

            # speech bubble: rounded body + triangular tail
            body_d = sd_round_box(x, y, n * 0.5, n * 0.4, n * 0.32, n * 0.24, n * 0.13)
            tail_d = sd_triangle(
                x, y,
                n * 0.30, n * 0.60, n * 0.46, n * 0.60, n * 0.30, n * 0.80,
            )
            bubble = smooth(min(body_d, tail_d))

            # three dots inside the bubble
            dots = 0.0
            for k in range(3):
                dx = n * (0.5 + (k - 1) * 0.17)
                d = math.hypot(x - dx, y - n * 0.4) - n * 0.045
                dots = max(dots, smooth(d))

            # composite: dots over bubble over background
            r, g, b, a = 0.0, 0.0, 0.0, 0.0
            for src, cov in ((BLUE, bg), (WHITE, bubble), (BLUE, dots)):
                if cov <= 0:
                    continue
                sr, sg, sb, sa = src
                sa = sa / 255.0 * cov
                out_a = sa + a * (1 - sa)
                if out_a > 0:
                    r = (sr * sa + r * a * (1 - sa)) / out_a
                    g = (sg * sa + g * a * (1 - sa)) / out_a
                    b = (sb * sa + b * a * (1 - sa)) / out_a
                a = out_a

            o = (j * n + i) * 4
            img[o:o + 4] = bytes((round(r), round(g), round(b), round(a * 255)))

    # box downsample
    out = bytearray(size * size * 4)
    for j in range(size):
        for i in range(size):
            acc = [0, 0, 0, 0]
            for sy in range(SAMPLES):
                for sx in range(SAMPLES):
                    o = ((j * SAMPLES + sy) * n + (i * SAMPLES + sx)) * 4
                    for c in range(4):
                        acc[c] += img[o + c]
            o = (j * size + i) * 4
            out[o:o + 4] = bytes(v // (SAMPLES * SAMPLES) for v in acc)
    return out


def write_png(path, size, rgba):
    def chunk(tag, data):
        c = struct.pack(">I", len(data)) + tag + data
        return c + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    raw = b"".join(
        b"\x00" + bytes(rgba[(y * size) * 4:(y * size + size) * 4])
        for y in range(size)
    )
    png = (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(raw, 9))
        + chunk(b"IEND", b"")
    )
    Path(path).write_bytes(png)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    for s in SIZES:
        write_png(OUT / f"icon{s}.png", s, render(s))
        print(f"wrote {OUT / f'icon{s}.png'}")


if __name__ == "__main__":
    main()
