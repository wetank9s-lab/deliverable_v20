#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""状态差异分析：确认 7 个 H5 状态之间节点键是否可对齐，输出差异摘要。"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
from parse import parse_elements, unwrap_document  # noqa: E402
from capture_path import find_capture  # noqa: E402

ROOT = find_capture()


def load_h5(state):
    p = os.path.join(ROOT, "h5", f"article__{state}", state, "elements.html")
    r, _ = parse_elements(p)
    doc = unwrap_document(r)
    return doc


def collect(doc):
    out = {}
    for n in doc.walk():
        if n.tag in ("#document", "html", "head", "meta", "link", "script", "style", "title"):
            continue
        out[n.key()] = {
            "tag": n.tag,
            "cls": n.cls,
            "rect": n.rect,
            "text": (n.text or "").strip(),
            "style": n.attrs.get("style"),
        }
    return out


def main():
    base = collect(load_h5("default"))
    print(f"base(default) 节点 {len(base)}")
    for st in ["text", "header-expanded", "emotion-picker", "pitch-picker", "speed-picker", "voice-picker"]:
        cur = collect(load_h5(st))
        added = set(cur) - set(base)
        removed = set(base) - set(cur)
        changed_cls = [k for k in set(base) & set(cur) if base[k]["cls"] != cur[k]["cls"]]
        changed_txt = [k for k in set(base) & set(cur) if base[k]["text"] != cur[k]["text"]]
        print(f"\n== {st}: {len(cur)} 节点 | 新增 {len(added)} 删除 {len(removed)} "
              f"class变 {len(changed_cls)} 文本变 {len(changed_txt)}")
        if added:
            tags = {}
            for k in added:
                tags[cur[k]["tag"]] = tags.get(cur[k]["tag"], 0) + 1
            print("   新增标签:", tags)
            sample = sorted(added, key=lambda k: int(k[1:]) if k[1:].isdigit() else 0)[:6]
            for k in sample:
                print("   +", k, cur[k]["tag"], cur[k]["cls"])
        if changed_cls:
            for k in changed_cls[:6]:
                print("   ~", k, base[k]["cls"], "=>", cur[k]["cls"])
        if changed_txt:
            for k in changed_txt[:8]:
                print("   t", k, repr(base[k]["text"])[:40], "=>", repr(cur[k]["text"])[:40])


if __name__ == "__main__":
    main()
