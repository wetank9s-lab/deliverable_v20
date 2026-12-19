#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""V20：同口径视觉回归对比（原生模拟器截图 / H5 截图均可）。

要求：两侧截图必须同设备、同视口、同 DPR、同截图尺寸；尺寸不一致直接判为 FAIL，不做缩放。
用法：
  python verification/visual_regression.py --baseline verification/report/baseline_v19/shots \
      --current verification/shots --prefix native_ \
      --out verification/report/visual_regression_native.json \
      --markdown verification/report/visual_regression_native.md
"""
from __future__ import annotations

import argparse
import json
import os
import sys

try:
    from PIL import Image, ImageChops
except Exception as e:  # pragma: no cover
    print("需要 Pillow：python -m pip install pillow（%s）" % e)
    sys.exit(2)


def diff_one(a_path: str, b_path: str, tol: int = 24) -> dict:
    a = Image.open(a_path).convert("RGB")
    b = Image.open(b_path).convert("RGB")
    if a.size != b.size:
        return {"ok": False, "reason": "size_mismatch", "a": a.size, "b": b.size}
    d = ImageChops.difference(a, b)
    px = d.load()
    w, h = a.size
    changed = 0
    big = 0
    total = 0
    bbox = [w, h, 0, 0]
    sum_abs = 0
    for y in range(h):
        for x in range(w):
            r, g, bl = px[x, y]
            m = max(r, g, bl)
            total += 1
            sum_abs += r + g + bl
            if m > 0:
                changed += 1
                if x < bbox[0]:
                    bbox[0] = x
                if y < bbox[1]:
                    bbox[1] = y
                if x > bbox[2]:
                    bbox[2] = x
                if y > bbox[3]:
                    bbox[3] = y
            if m > tol:
                big += 1
    if changed == 0:
        bbox = None
    return {
        "ok": True,
        "width": w, "height": h, "pixels": total,
        "changedPixels": changed, "changedRatio": round(changed / total, 5),
        "strongChangedPixels": big, "strongChangedRatio": round(big / total, 5),
        "meanAbsPerChannel": round(sum_abs / (total * 3), 3),
        "diffBBox": bbox,
        "identical": changed == 0,
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--baseline", required=True)
    ap.add_argument("--current", required=True)
    ap.add_argument("--prefix", default="")
    ap.add_argument("--tol", type=int, default=24)
    # 强差异像素占比阈值：超过即视为存在可见视觉变化（需人工复核），用于报告分级
    ap.add_argument("--strong-threshold", type=float, default=0.005)
    ap.add_argument("--out", required=True)
    ap.add_argument("--markdown", default="")
    args = ap.parse_args()

    base_files = sorted(f for f in os.listdir(args.baseline)
                        if f.endswith(".png") and f.startswith(args.prefix))
    cur_files = sorted(f for f in os.listdir(args.current)
                       if f.endswith(".png") and f.startswith(args.prefix))
    only_base = sorted(set(base_files) - set(cur_files))
    only_cur = sorted(set(cur_files) - set(base_files))
    rows = []
    for f in base_files:
        if f not in cur_files:
            continue
        r = diff_one(os.path.join(args.baseline, f), os.path.join(args.current, f), args.tol)
        r["name"] = f
        if r["ok"]:
            r["visibleChange"] = r["strongChangedRatio"] > args.strong_threshold
        else:
            r["visibleChange"] = True
        rows.append(r)

    same = [r for r in rows if r.get("identical")]
    visible = [r for r in rows if r.get("visibleChange")]
    size_bad = [r for r in rows if not r.get("ok")]
    summary = {
        "baseline": os.path.abspath(args.baseline),
        "current": os.path.abspath(args.current),
        "prefix": args.prefix,
        "compared": len(rows),
        "identical": len(same),
        "visibleChangeCount": len(visible),
        "sizeMismatchCount": len(size_bad),
        "onlyInBaseline": only_base,
        "onlyInCurrent": only_cur,
        "strongThreshold": args.strong_threshold,
        "states": rows,
    }
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    json.dump(summary, open(args.out, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print("同口径对比 %d 张：完全一致 %d，存在可见差异 %d，尺寸不一致 %d" % (
        len(rows), len(same), len(visible), len(size_bad)))
    for r in rows:
        if not r["ok"]:
            print("  SIZE-MISMATCH", r["name"], r.get("a"), r.get("b"))
        elif not r["identical"]:
            print("  %-46s changed %6.3f%%  strong %6.3f%%  meanAbs %.2f  bbox %s" % (
                r["name"], r["changedRatio"] * 100, r["strongChangedRatio"] * 100,
                r["meanAbsPerChannel"], r["diffBBox"]))
    if args.markdown:
        lines = [
            "# 同口径视觉回归（V19 基线 vs V20 优化后）",
            "",
            "- 基线目录：`%s`" % args.baseline,
            "- 当前目录：`%s`" % args.current,
            "- 对比口径：同设备 / 同视口 / 同 DPR / 同截图尺寸（尺寸不一致直接判失败，不缩放）",
            "- 强差异阈值：单通道差 > %d 的像素占比 > %.2f%% 记为「存在可见差异」" % (args.tol, args.strong_threshold * 100),
            "",
            "| 截图 | 尺寸 | 变化像素占比 | 强差异像素占比 | 平均绝对差 | 差异包围盒 | 结论 |",
            "|---|---|---:|---:|---:|---|---|",
        ]
        for r in rows:
            if not r["ok"]:
                lines.append("| %s | %s vs %s | - | - | - | - | 尺寸不一致 FAIL |" % (r["name"], r.get("a"), r.get("b")))
                continue
            verdict = "一致" if r["identical"] else ("可见差异(需复核)" if r["visibleChange"] else "仅像素级微差")
            lines.append("| %s | %dx%d | %.3f%% | %.3f%% | %.3f | %s | %s |" % (
                r["name"], r["width"], r["height"], r["changedRatio"] * 100,
                r["strongChangedRatio"] * 100, r["meanAbsPerChannel"], r["diffBBox"], verdict))
        open(args.markdown, "w", encoding="utf-8").write("\n".join(lines) + "\n")


if __name__ == "__main__":
    main()
