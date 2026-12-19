#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
V19 P1-c：H5 生产产物裁剪与测试产物隔离门禁（在 `vite build` 之后运行）。

背景：
  h5/public/assets 里保留了采集阶段落盘的全部 316 个内容哈希资源（含 7 个高阶版状态
  的素材 + 采集索引），vite build 会把 public/ 原样拷进 dist/。其中相当一部分资源
  在 src/generated 的最终 CSS/组件里并没有被引用（采集过程拉取但未被最终样式使用）。
  同时交付需要明确：dist/ 只放生产运行时文件；截图/报告/测试夹具一律在 verification/。

做法：
  1) 读取 dist/*.html、dist/assets/*.js、dist/assets/*.css（以及 public/assets 下的
     css/svg 文本）拼成引用文本；
  2) 对 dist/assets 下每个「来自 public/assets 的同名副本」逐个检查文件名是否被引用，
     未被引用的删除（public/assets 原件保留，可随时重新构建）；
  3) 门禁：dist 不得出现测试产物特征（wv_/wv19_/native_/screenshot/*.map/*.full.css/
     report/verification 等），否则非零退出；
  4) 统计写 verification/report/h5_dist_audit.json 并打印摘要。
"""
from __future__ import annotations

import json
import os
import re
import shutil
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
H5 = os.path.join(ROOT, "h5")
DIST = os.path.join(H5, "dist")
PUBLIC_ASSETS = os.path.join(H5, "public", "assets")
REP = os.path.join(ROOT, "verification", "report")

TESTISH = re.compile(
    r"(^|/)(wv_|wv19_|wv18_|native_|h5_|screenshot|report|verification|\.full\.css$|.+\.map$)"
    r"|(^|/)(node_modules|__pycache__|\.DS_Store)(/|$)",
    re.I,
)


def read_text(p: str) -> str:
    try:
        with open(p, encoding="utf-8", errors="ignore") as f:
            return f.read()
    except Exception:
        return ""


def stat_dir(d: str):
    n = 0
    tot = 0
    for r, _, fs in os.walk(d):
        for f in fs:
            n += 1
            tot += os.path.getsize(os.path.join(r, f))
    return n, tot


def main():
    if not os.path.isdir(DIST):
        print("dist 不存在，先执行 vite build")
        return 2

    before = stat_dir(DIST)
    refs = ""
    for r, _, fs in os.walk(DIST):
        for f in fs:
            if f.lower().endswith((".html", ".js", ".css")):
                refs += read_text(os.path.join(r, f))
    # public 下的 css/svg 文本也纳入（svg 可能内嵌引用、iconfont.css 引用字体）
    for r, _, fs in os.walk(PUBLIC_ASSETS):
        for f in fs:
            if f.lower().endswith((".css", ".svg", ".json")):
                refs += read_text(os.path.join(r, f))

    removed = []
    kept = 0
    for r, _, fs in os.walk(os.path.join(DIST, "assets")):
        for f in fs:
            full = os.path.join(r, f)
            rel = os.path.relpath(full, DIST)
            # 只处理「public/assets 里也有同名副本」的采集资源；vite 产出的 js/css 不动
            if not os.path.exists(os.path.join(PUBLIC_ASSETS, os.path.relpath(full, os.path.join(DIST, "assets")))):
                continue
            base = f
            stem = os.path.splitext(base)[0]
            if base in refs or stem in refs:
                kept += 1
            else:
                removed.append((rel.replace("\\", "/"), os.path.getsize(full)))
                os.remove(full)

    # 清理空目录
    for r, ds, fs in os.walk(os.path.join(DIST, "assets"), topdown=False):
        if not os.listdir(r):
            os.rmdir(r)

    # 门禁：dist 不允许出现测试产物
    leftovers = []
    for r, ds, fs in os.walk(DIST):
        for f in fs:
            rel = os.path.relpath(os.path.join(r, f), DIST).replace("\\", "/")
            if TESTISH.search(rel):
                leftovers.append(rel)

    after = stat_dir(DIST)
    rep = {
        "at": __import__("datetime").datetime.now().isoformat(timespec="seconds"),
        "distFilesBefore": before[0],
        "distBytesBefore": before[1],
        "distFilesAfter": after[0],
        "distBytesAfter": after[1],
        "prunedPublicCopies": len(removed),
        "prunedBytes": sum(s for _, s in removed),
        "keptReferencedPublicAssets": kept,
        "testArtifactsInDist": leftovers,
        "distTopLevel": sorted(os.listdir(DIST)),
    }
    os.makedirs(REP, exist_ok=True)
    with open(os.path.join(REP, "h5_dist_audit.json"), "w", encoding="utf-8") as fh:
        json.dump(rep, fh, ensure_ascii=False, indent=1)
    print(
        "H5 dist 裁剪：公共资源副本 保留 %d / 删除 %d（%.2f MiB）；dist %d 文件 %.2f MiB → %d 文件 %.2f MiB；测试产物残留 %d"
        % (
            kept,
            len(removed),
            rep["prunedBytes"] / 1048576,
            before[0],
            before[1] / 1048576,
            after[0],
            after[1] / 1048576,
            len(leftovers),
        )
    )
    if leftovers:
        print("发现测试产物残留：", leftovers[:20])
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
