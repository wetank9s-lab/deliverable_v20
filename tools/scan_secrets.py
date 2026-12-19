#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""V15 §9 凭据保护前置：扫描采集目录 + 交付目录，发现真实凭据即非零退出。

与 redact_secrets.py（清理）配合：本脚本只读、只报告，用于 regen / 打包前门禁。
规则：
  - JWT：eyJ 开头、含点的三段式或单段长串；
  - 带值 token 参数：ww_token=xxx / access_token=xxx / Authorization: Bearer xxx；
  - 手机号：1[3-9]xxxxxxxxx（11 位连续数字）；
  - 跳过二进制（图片/字体/音视频）与 node_modules。
退出码：0 = 干净；2 = 发现敏感信息（禁止交付）。
"""
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROJ = os.path.dirname(os.path.dirname(ROOT))
sys.path.insert(0, os.path.join(ROOT, "tools", "evidence"))
from capture_path import find_capture  # noqa: E402
_CAP = find_capture(required=False)
SCAN = [d for d in [_CAP, ROOT] if d]
SKIP_EXT = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".ico",
            ".woff", ".woff2", ".ttf", ".otf", ".eot", ".mp4", ".mp3",
            ".webm", ".zip", ".gz", ".bin"}
SKIP_DIR = {"node_modules", ".git", "side-by-side"}
RULES = {
    "JWT": re.compile(r"eyJ[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}"),
    "JWT-single": re.compile(r"\beyJ[A-Za-z0-9_\-]{30,}"),
    # 真实 token 是 JWT/随机串；文档示例里的 <JWT>/<REDACTED> 占位符以 < 开头，排除。
    # wechatCodeLogin- 是 V14 登录 URL 的固定前缀，其后才是真 token，故单独匹配其后段。
    "token-param": re.compile(
        r"(?:ww_token|access_token|refresh_token)=(?!wechatCodeLogin-<)(?:wechatCodeLogin-)?"
        r"[A-Za-z0-9][A-Za-z0-9._\-]{11,}"),
    "bearer": re.compile(r"Authorization\s*[:=]\s*Bearer\s+[A-Za-z0-9._\-]{12,}", re.I),
    # 手机号只认「独立字段值」：前后为引号/等号/冒号/&/空白，避免把资源 hash
    # 中恰巧出现的 11 位数字（如 ...d17696800314db6.png）误判为凭据。
    "phone": re.compile(r"(?<=[\"'=:&\[,\s])1[3-9]\d{9}(?=[\"'&,}\]\s])"),
    # V16 P1-3：用户标识字段（有真实值才算，排除占位符/空值/常见测试值）
    "user-id": re.compile(r"\"(?:userId|user_id|openid|unionid|wwid)\"\s*:\s*\"([A-Za-z0-9_\-]{8,})\""),
    "nickname": re.compile(r"\"(?:nickName|nickname|nick_name)\"\s*:\s*\"([^\"]{1,40})\""),
}
# 占位符不算命中
OK = ("<REDACTED", "REDACTED_JWT", "example", "13800138000")
# 用户字段白名单：占位符、文档示例、平台公开测试值
OK_USER = ("REDACTED", "example", "test", " anonymous", "anonymous", "user_", "openid_", "anon_", "wx6b79d2581cd08d33")

hits = []
scanned = 0
for base in SCAN:
    if not os.path.isdir(base):
        continue
    for dp, dirs, files in os.walk(base):
        dirs[:] = [d for d in dirs if d not in SKIP_DIR]
        for fn in files:
            if os.path.splitext(fn)[1].lower() in SKIP_EXT:
                continue
            p = os.path.join(dp, fn)
            try:
                txt = open(p, "rb").read().decode("utf-8")
            except (UnicodeDecodeError, OSError):
                continue
            scanned += 1
            for name, rx in RULES.items():
                for m in rx.finditer(txt):
                    val = m.group(0)
                    if any(o in val for o in OK):
                        continue
                    if name in ("user-id", "nickname"):
                        # 取捕获组的值做白名单判断
                        captured = m.group(1) if m.lastindex else val
                        if any(o in captured for o in OK_USER):
                            continue
                    # 命中处后面紧跟脱敏占位符 → 是已清理的文本，非真实凭据
                    tail = txt[m.end():m.end() + 24]
                    if "<REDACTED" in tail:
                        continue
                    hits.append((os.path.relpath(p, PROJ), name, val[:40]))

print("扫描文件 %d，命中 %d" % (scanned, len(hits)))
for rel, name, val in hits[:60]:
    print("  [%s] %s  %s" % (name, rel, val))
if len(hits) > 60:
    print("  ... 另有 %d 处" % (len(hits) - 60))
sys.exit(2 if hits else 0)
