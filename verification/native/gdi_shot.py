#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
用 Windows GDI 从屏幕 DC 截取小程序窗口矩形，作为 CDP 截图的真值对照。
保存为 BMP（不依赖 PIL）。
用法：gdi_shot.py <out.bmp> [--title=魔音工坊配音助手]
"""
import ctypes
import sys
from ctypes import wintypes

u = ctypes.windll.user32
gdi = ctypes.windll.gdi32


def find_window(keyword):
    hits = []
    EnumProc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

    def cb(h, l):
        if not u.IsWindowVisible(h):
            return True
        n = u.GetWindowTextLengthW(h)
        if n <= 0:
            return True
        b = ctypes.create_unicode_buffer(n + 1)
        u.GetWindowTextW(h, b, n + 1)
        if keyword in b.value:
            hits.append((h, b.value))
        return True

    u.EnumWindows(EnumProc(cb), 0)
    return hits


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else "reports/v13_gdi.bmp"
    kw = "魔音工坊配音助手"
    for a in sys.argv[2:]:
        if a.startswith("--title="):
            kw = a.split("=", 1)[1]
    hits = find_window(kw)
    if not hits:
        print("NO_WINDOW")
        return 2
    h, title = hits[0]
    u.SetForegroundWindow(h)
    ctypes.windll.kernel32.Sleep(500)

    r = wintypes.RECT()
    u.GetWindowRect(h, ctypes.byref(r))
    w, ht = r.right - r.left, r.bottom - r.top
    hdc_screen = u.GetDC(0)
    hdc_mem = gdi.CreateCompatibleDC(hdc_screen)
    hbmp = gdi.CreateCompatibleBitmap(hdc_screen, w, ht)
    gdi.SelectObject(hdc_mem, hbmp)
    gdi.BitBlt(hdc_mem, 0, 0, w, ht, hdc_screen, r.left, r.top, 0x00CC0020)

    class BITMAPINFOHEADER(ctypes.Structure):
        _fields_ = [
            ("biSize", ctypes.c_uint32),
            ("biWidth", ctypes.c_int32),
            ("biHeight", ctypes.c_int32),
            ("biPlanes", ctypes.c_uint16),
            ("biBitCount", ctypes.c_uint16),
            ("biCompression", ctypes.c_uint32),
            ("biSizeImage", ctypes.c_uint32),
            ("biXPelsPerMeter", ctypes.c_int32),
            ("biYPelsPerMeter", ctypes.c_int32),
            ("biClrUsed", ctypes.c_uint32),
            ("biClrImportant", ctypes.c_uint32),
        ]

    bi = BITMAPINFOHEADER()
    bi.biSize = ctypes.sizeof(BITMAPINFOHEADER)
    bi.biWidth = w
    bi.biHeight = -ht
    bi.biPlanes = 1
    bi.biBitCount = 24
    bi.biCompression = 0

    stride = ((w * 24 + 31) // 32) * 4
    img_size = stride * ht
    buf = ctypes.create_string_buffer(img_size)
    gdi.GetDIBits(hdc_mem, hbmp, 0, ht, buf, ctypes.byref(bi), 0)

    header = b"BM" + (54 + img_size).to_bytes(4, "little") + b"\x00" * 4 + (54).to_bytes(4, "little")
    bi_bytes = bytes(bi)
    with open(out, "wb") as f:
        f.write(header + bi_bytes + buf.raw[:img_size])

    gdi.DeleteObject(hbmp)
    gdi.DeleteDC(hdc_mem)
    u.ReleaseDC(0, hdc_screen)
    print(f"HWND={h} TITLE={title} SIZE={w}x{ht} OUT={out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
