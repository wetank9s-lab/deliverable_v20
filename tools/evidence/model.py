#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
证据模型层：把每个状态的 elements.html 编译成统一的「场景模型」。

模型内容（全部来自采集，不含推断）：
  base      默认态的完整业务树（html/head 之外的 body 内容）
  panels    某状态新增的连续子树（面板/弹层），含插入位置（父节点选择器链）
  states    每个状态的可见性/文本/class 事实，用于验收比对

跨状态对齐说明：
  采集的 data-node 是按文档顺序临时编号，面板插入会改变其后所有编号，
  因此一律不使用编号对齐，改用「tag + class 序列的 LCS」求和，未匹配块即新增子树。
"""

from __future__ import annotations

import json
import os
import sys
from difflib import SequenceMatcher

sys.path.insert(0, os.path.dirname(__file__))
from parse import parse_elements, unwrap_document, Node  # noqa: E402

from capture_path import find_capture  # noqa: E402

CAP = find_capture()
SKIP_TAGS = {"#document", "html", "head", "meta", "link", "script", "style", "title", "base"}

# H5 状态 -> 采集目录
H5_STATES = ["default", "text", "header-expanded", "emotion-picker",
             "pitch-picker", "speed-picker", "voice-picker"]


_DOC_CACHE: dict = {}


def load_doc(kind: str, page: str, state: str) -> Node:
    """解析结果按 (kind, page, state) 缓存。

    节点身份（id(node)）是跨状态对齐与 eid 映射的锚点：调用方若各自重新解析，
    会得到两棵地址不同的树，id() 互不相等，所有绑定会静默失效。
    这里统一复用同一棵树，保证 id 稳定。节点树只读，不存在共享可变状态问题。
    """
    key = (kind, page, state)
    if key in _DOC_CACHE:
        return _DOC_CACHE[key]
    if kind == "h5":
        p = os.path.join(CAP, "h5", f"{page}__{state}", state, "elements.html")
    else:
        p = os.path.join(CAP, "pages", page.replace("/", "__").replace(".", "__"),
                         state, "elements.html")
        p = os.path.join(CAP, "pages", f"{page.replace('/', '__')}", state, "elements.html")
    r, meta = parse_elements(p)
    res = (unwrap_document(r), meta)
    _DOC_CACHE[key] = res
    return res


def body_of(doc: Node, kind: str) -> Node:
    """取 body 业务根：H5 为 <body class="sn-robot">，小程序为 <body is="pages/...">"""
    for n in doc.walk():
        if n.tag == "body":
            return n
    return doc


def flatten(root: Node) -> list[Node]:
    """文档顺序的业务节点（排除 head 类、排除采集隐藏属性造成的干扰）"""
    out = []
    for n in root.walk():
        if n.tag in SKIP_TAGS or n.tag == "#text":
            continue
        # 注意：data-capture-hidden 只表示「采集时不可见/尺寸为 0」，不代表节点不存在。
        # 折叠面板、隐藏行都在里面，重建必须保留，否则会丢结构。
        if n.tag in ("body",):
            continue
        out.append(n)
    return out


def sig(n: Node) -> tuple:
    return (n.tag, n.cls or "")


def align(base: list[Node], cur: list[Node]):
    """以 (tag, class) 序列做 LCS，返回 [(base_idx_range, cur_idx_range)] 与未匹配块。"""
    a = [sig(n) for n in base]
    b = [sig(n) for n in cur]
    sm = SequenceMatcher(None, a, b, autojunk=False)
    return sm.get_opcodes()


def sel_chain(n: Node) -> list[str]:
    """从 body 子级到 n 的选择器链（优先 class，其次 tag）。"""
    chain = []
    p = n
    while p is not None and p.tag not in ("body", "#document", "html"):
        cls = p.cls or ""
        chain.append(f"{p.tag}.{'.'.join(cls.split())}" if cls else p.tag)
        p = p.parent
    return list(reversed(chain))


def node_summary(n: Node) -> dict:
    return {
        "tag": n.tag,
        "cls": n.cls,
        "key": n.key(),
        "rect": list(n.rect_tuple()),
        "text": (n.text or "")[:200],
        "attrs": {k: v for k, v in n.attrs.items()
                  if k not in ("data-node", "data-sid", "data-rect",
                               "data-capture-hidden", "data-hidden")},
        "sel": sel_chain(n),
        "childCount": len(n.children),
    }


def build_h5_model() -> dict:
    base_doc, base_meta = load_doc("h5", "article", "default")
    base_body = body_of(base_doc, "h5")
    base_nodes = flatten(base_body)

    model = {
        "kind": "h5",
        "page": "article",
        "base": {
            "root": node_summary(base_body.children[0]) if base_body.children else None,
            "nodes": len(base_nodes),
            "meta": base_meta,
        },
        "states": {},
        "panels": {},
    }

    for st in H5_STATES:
        doc, meta = load_doc("h5", "article", st)
        body = body_of(doc, "h5")
        cur = flatten(body)

        if st == "default":
            model["states"][st] = {
                "nodes": len(cur),
                "visible": sum(1 for n in cur if n.rect_tuple()[2] > 0 and n.rect_tuple()[3] > 0),
                "panel": None,
                "overrides": [],
                "visibleTexts": sorted({(n.text or "").strip()
                                        for n in cur
                                        if (n.text or "").strip()
                                        and n.rect_tuple()[2] > 0 and n.rect_tuple()[3] > 0}),
                "meta": {k: meta.get(k) for k in ("lines", "nodes", "skipped")},
            }
            continue

        ops = align(base_nodes, cur)
        added_blocks = [(i1, j1, j2) for tag, i1, i2, j1, j2 in ops if tag in ("insert", "replace")]
        removed = sum(i2 - i1 for tag, i1, i2, j1, j2 in ops if tag in ("delete", "replace"))

        # --- 状态覆盖量（按 LCS 对齐结果逐对比较） ---
        overrides = []
        for tag, i1, i2, j1, j2 in ops:
            if tag not in ("equal", "replace"):
                continue
            if tag == "replace" and ((i2 - i1) != (j2 - j1) or (i2 - i1) > 3):
                continue  # 结构性替换视为新增子树，不做覆盖
            for off, (a, b) in enumerate(zip(base_nodes[i1:i2], cur[j1:j2])):
                d = {}
                if (a.cls or "") != (b.cls or ""):
                    d["cls"] = [a.cls, b.cls]
                if (a.text or "") != (b.text or ""):
                    d["text"] = [a.text, b.text]
                if (a.attrs.get("style") or "") != (b.attrs.get("style") or ""):
                    d["style"] = [a.attrs.get("style"), b.attrs.get("style")]
                if list(a.rect_tuple()) != list(b.rect_tuple()):
                    d["rect"] = [list(a.rect_tuple()), list(b.rect_tuple())]
                if d:
                    d["base_idx"] = i1 + off
                    d["sel"] = sel_chain(a)
                    d["tag"] = a.tag
                    overrides.append(d)

        panel = None
        if added_blocks:
            i1, j1, j2 = max(added_blocks, key=lambda b: b[2] - b[1])
            block_nodes = cur[j1:j2]
            block_set = {id(x) for x in block_nodes}
            # 顶层插入节点 = 父节点不在插入块内者（可能是多个兄弟：遮罩 + 弹层）
            tops = [n for n in block_nodes if n.parent is not None and id(n.parent) not in block_set]
            if tops:
                parent = tops[0].parent
                same_parent = [n for n in tops if n.parent is parent]
                idxs = [parent.children.index(n) for n in same_parent]
                rng = [min(idxs), max(idxs)]
                panel = {
                    "state": st,
                    "parentSel": sel_chain(parent),
                    "indexRange": rng,
                    "siblings": len(parent.children),
                    "topNodes": [node_summary(t) for t in same_parent],
                    "blockSize": len(block_nodes),
                    "subtreeSize": sum(1 for t in same_parent for _ in t.walk()),
                    "topClasses": sorted({c for n in block_nodes for c in n.classes()}),
                }
                model["panels"][st] = panel

        model["states"][st] = {
            "nodes": len(cur),
            "visible": sum(1 for n in cur if n.rect_tuple()[2] > 0 and n.rect_tuple()[3] > 0),
            "added": sum(j2 - j1 for _, j1, j2 in added_blocks),
            "removed": removed,
            "panel": st if panel else None,
            "overrides": overrides,
            "visibleTexts": sorted({(n.text or "").strip()
                                    for n in cur
                                    if (n.text or "").strip()
                                    and n.rect_tuple()[2] > 0 and n.rect_tuple()[3] > 0}),
        }

    return model


if __name__ == "__main__":
    m = build_h5_model()
    print(json.dumps({k: v for k, v in m.items() if k != "states"}, ensure_ascii=False, indent=1)[:4000])
    print("\n== states ==")
    for st, v in m["states"].items():
        print(f"{st:16s} nodes={v['nodes']:4d} vis={v['visible']:4d} added={v.get('added',0):4d} removed={v.get('removed',0):3d} panel={v.get('panel')}")
