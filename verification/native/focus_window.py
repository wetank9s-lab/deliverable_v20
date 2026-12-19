#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
把小程序窗口置前，让 Chromium 恢复合成，保证 CDP 截图是实时帧。
按窗口标题匹配（默认「魔音工坊配音助手」），可用 --title= 覆盖。
输出 hwnd，供后续原生点击复用。
"""
import ctypes
import sys
import time
from ctypes import wintypes

u = ctypes.windll.user32


def find_windows(keyword):
    hits = []
    EnumProc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

    def cb(h, l):
        if not u.IsWindowVisible(h):
            return True
        n = u.GetWindowTextLengthW(h)
        if n <= 0:
            return True
        buf = ctypes.create_unicode_buffer(n + 1)
        u.GetWindowTextW(h, buf, n + 1)
        if keyword in buf.value:
            r = wintypes.RECT()
            u.GetWindowRect(h, ctypes.byref(r))
            hits.append((h, buf.value, (r.left, r.top, r.right, r.bottom)))
        return True

    u.EnumWindows(EnumProc(cb), 0)
    return hits


def main():
    kw = "魔音工坊配音助手"
    for a in sys.argv[1:]:
        if a.startswith("--title="):
            kw = a.split("=", 1)[1]
    hits = find_windows(kw)
    if not hits:
        print("NO_WINDOW")
        return 2
    h, title, rect = hits[0]
    # 窗口若被最小化（RECT 落到 -32000），必须先恢复，否则 GDI 截到的是无效区域
    if u.IsIconic(h):
        u.ShowWindow(h, 9)  # SW_RESTORE
        time.sleep(0.4)
    u.SetForegroundWindow(h)
    time.sleep(0.15)
    r = wintypes.RECT()
    u.GetWindowRect(h, ctypes.byref(r))
    rect = (r.left, r.top, r.right, r.bottom)
    ok = u.GetForegroundWindow() == h
    if not ok:
        ktid = u.GetWindowThreadProcessId(u.GetForegroundWindow(), None)
        ttid = u.GetWindowThreadProcessId(h, None)
        u.AttachThreadInput(ktid, ttid, True)
        u.BringWindowToTop(h)
        u.SetForegroundWindow(h)
        u.AttachThreadInput(ktid, ttid, False)
        time.sleep(0.15)
        ok = u.GetForegroundWindow() == h
    print(f"HWND={h} TITLE={title} RECT={rect} FOREGROUND={ok}")
    return 0 if ok else 3


if __name__ == "__main__":
    sys.exit(main())
