#!/usr/bin/env python3
"""Cuts one layer out of a layered DDS texture (the form Path of Building ships the passive
tree's art in) and writes it as a plain one-layer DDS that ImageMagick can turn into a PNG.

Usage: dds-layer.py <in.dds> <layer, counted from 1> <out.dds>
       dds-layer.py <in.dds> info
"""
import struct
import sys

BLOCK = {71: 8, 72: 8, 77: 16, 78: 16, 98: 16, 99: 16}  # BC1, BC3, BC7: bytes per 4x4 block
PLAIN = {28: 4, 29: 4, 87: 4, 91: 4}  # RGBA and BGRA: bytes per pixel


def read(path):
    data = open(path, 'rb').read()
    if data[:4] != b'DDS ' or data[84:88] != b'DX10':
        sys.exit(f'{path}: not a DX10 DDS file')
    height, width = struct.unpack('<II', data[12:20])
    mips = max(1, struct.unpack('<I', data[28:32])[0])
    fmt, _dim, _misc, layers, _ = struct.unpack('<5I', data[128:148])
    return data, width, height, mips, fmt, layers


def level_size(fmt, w, h):
    if fmt in BLOCK:
        return max(1, (w + 3) // 4) * max(1, (h + 3) // 4) * BLOCK[fmt]
    if fmt in PLAIN:
        return w * h * PLAIN[fmt]
    sys.exit(f'pixel format {fmt} is not handled')


def main():
    data, width, height, mips, fmt, layers = read(sys.argv[1])
    if sys.argv[2] == 'info':
        print(f'{width}x{height} format {fmt} mips {mips} layers {layers}')
        return
    layer, out = int(sys.argv[2]), sys.argv[3]
    if not 1 <= layer <= layers:
        sys.exit(f'layer {layer} is outside 1..{layers}')
    chain = sum(level_size(fmt, max(1, width >> m), max(1, height >> m)) for m in range(mips))
    start = 148 + (layer - 1) * chain
    top = level_size(fmt, width, height)
    head = bytearray(data[:148])
    head[28:32] = struct.pack('<I', 1)   # one mip level
    head[140:144] = struct.pack('<I', 1)  # one layer
    open(out, 'wb').write(bytes(head) + data[start:start + top])


main()
