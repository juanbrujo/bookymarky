"""Generates the PNG icons (a bookmark ribbon) without dependencies. Usage: python3 scripts/icons.py public/icons"""
import struct, sys, zlib
from pathlib import Path

BG, FG = (0x0B, 0x0B, 0x0C), (0xC0, 0x6A, 0xFF)
SS = 3

def inside(x, y):  # coordinates 0..1; everything inside the maskable safe zone
    if not (0.34 <= x <= 0.66 and 0.24 <= y <= 0.76):
        return False
    return y <= 0.76 - 0.13 * (1 - abs(x - 0.5) / 0.16)

def png(size):
    rows = bytearray()
    for y in range(size):
        rows.append(0)
        for x in range(size):
            hit = sum(inside((x + (i + .5) / SS) / size, (y + (j + .5) / SS) / size) for i in range(SS) for j in range(SS)) / SS**2
            rows += bytes(round(b + (f - b) * hit) for b, f in zip(BG, FG))
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(bytes(rows), 9)) + chunk(b"IEND", b"")

out = Path(sys.argv[1])
for s in (180, 192, 512):
    (out / f"{s}.png").write_bytes(png(s))
