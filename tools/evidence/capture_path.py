# -*- coding: utf-8 -*-
"""V20：采集证据目录（live_capture）的可移植定位。

优先级：
  1) 环境变量 LIVE_CAPTURE
  2) <工程>/evidence/live_capture   （交付目录布局，证据与代码同放但单独目录）
  3) <工程>/../evidence/live_capture
  4) <工程>/../live_capture
  5) <工程>/../../live_capture      （开发布局：projects/<id>/rebuild/current_live → projects/<id>/live_capture）
"""
from __future__ import annotations

import os


def find_capture(required: bool = True):
    here = os.path.dirname(os.path.abspath(__file__))          # tools/evidence
    root = os.path.dirname(os.path.dirname(here))              # 工程根
    cands = [
        os.environ.get("LIVE_CAPTURE"),
        os.path.join(root, "evidence", "live_capture"),
        os.path.join(root, "..", "evidence", "live_capture"),
        os.path.join(root, "..", "live_capture"),
        os.path.join(root, "..", "..", "live_capture"),
    ]
    for c in cands:
        if c and os.path.isdir(os.path.join(c, "pages")) and os.path.isdir(os.path.join(c, "assets")):
            return os.path.abspath(c)
    if required:
        raise SystemExit("找不到采集证据目录 live_capture（可用环境变量 LIVE_CAPTURE 指定，或放到 <工程>/evidence/live_capture）")
    return None
