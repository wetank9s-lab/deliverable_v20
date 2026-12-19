#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
证据解析层：把 live_capture/*/elements.html（缩进树转储）还原为结构化节点树。

约束（见 rebuild/current_live/README.md）：
  - 运行时 DOM 快照 != WXML/Vue 源码。本解析只做「机械恢复」。
  - 不推断未采集到的节点；不合并不同入口形态。
  - 保留原始 class / 内联 style / 文本 / 资源引用 / 几何（data-rect）。

elements.html 由采集脚本生成，规则固定为：
  1) 每行一个元素，缩进（2 空格/层）表示父子关系；
  2) 有子元素的元素只写开始标签；叶子元素写 `<tag ...>文本</tag>` 或 `<tag ...></tag>`；
  3) `data-node` / `data-sid` / `data-rect` 为采集附加属性；
  4) `<style>` 为 raw text，可跨行，需读到 `</style>`；
  5) 文件外层可能再套一层 <html><head>..</head><body> 包装（H5 采集），实际文档在内层。
"""

from __future__ import annotations

import html
import json
import os
import re
from typing import Iterable

# 采集期附加属性，不是业务属性
CAPTURE_ATTRS = {"data-node", "data-sid", "data-rect", "data-capture-hidden", "data-hidden"}

RAW_TEXT_TAGS = {"style", "script", "textarea", "title"}
# 空元素：自闭合、不会成为父节点（采集里 <img ...> 后面紧跟文本行，若入栈会吞掉文本）
VOID_TAGS = {"img", "link", "meta", "br", "hr", "input", "source", "area", "base", "wbr"}

TAG_RE = re.compile(r"^<([a-zA-Z][\w:-]*)((?:\s+[\w:.-]+(?:=\"[^\"]*\"|='[^']*')?)*)\s*/?>")
ATTR_RE = re.compile(r"([\w:.-]+)(?:=\"([^\"]*)\"|='([^']*)')?")


class Node:
    __slots__ = ("i", "tag", "attrs", "text", "children", "parent", "depth",
                 "cls", "sid", "rect", "kind")

    def __init__(self, i, tag, attrs, text, depth, parent):
        self.i = i
        self.tag = tag
        self.attrs = attrs
        self.text = text
        self.children: list[Node] = []
        self.parent = parent
        self.depth = depth
        self.cls = attrs.get("class")
        self.sid = attrs.get("data-sid") or attrs.get("id")
        self.rect = attrs.get("data-rect")
        self.kind = "element"

    # ---- helpers -------------------------------------------------
    def classes(self) -> list[str]:
        return (self.cls or "").split()

    def business_attrs(self) -> dict:
        return {k: v for k, v in self.attrs.items() if k not in CAPTURE_ATTRS}

    def rect_tuple(self):
        if not self.rect:
            return (0.0, 0.0, 0.0, 0.0)
        try:
            p = [float(x) for x in self.rect.split(",")]
            while len(p) < 4:
                p.append(0.0)
            return tuple(p[:4])
        except ValueError:
            return (0.0, 0.0, 0.0, 0.0)

    def text_content(self) -> str:
        if self.text:
            return self.text
        return "".join(c.text_content() for c in self.children)

    def walk(self) -> Iterable["Node"]:
        yield self
        for c in self.children:
            yield from c.walk()

    def path(self) -> str:
        """按 data-node / data-sid 生成稳定路径，用于跨状态比对。"""
        parts = []
        n = self
        while n is not None and n.parent is not None:
            parts.append(n.key())
            n = n.parent
        return "/" + "/".join(reversed(parts))

    def key(self) -> str:
        if self.attrs.get("data-node") is not None:
            return "n" + self.attrs["data-node"]
        if self.attrs.get("data-sid"):
            return "s" + self.attrs["data-sid"]
        return f"{self.tag}#{self._index_in_parent()}"

    def _index_in_parent(self):
        if self.parent is None:
            return 0
        for i, c in enumerate(self.parent.children):
            if c is self:
                return i
        return 0

    def to_dict(self) -> dict:
        d = {
            "i": self.i,
            "tag": self.tag,
            "attrs": self.attrs,
            "text": self.text,
            "key": self.key(),
            "rect": list(self.rect_tuple()),
        }
        if self.children:
            d["children"] = [c.to_dict() for c in self.children]
        return d


def _parse_attrs(s: str) -> dict:
    out = {}
    for m in ATTR_RE.finditer(s):
        name = m.group(1)
        val = m.group(2) if m.group(2) is not None else (m.group(3) or "")
        out[name] = html.unescape(val)
    return out


def parse_elements(path: str, inner: str | None = None) -> tuple[Node, dict]:
    """解析 elements.html，返回 (虚拟根节点, 元信息)。

    H5 采集的外包装里再套了一层 <html>，且外层 head/body 未缩进，
    因此顶层可能存在多个互不嵌套的根（外层 html / head / body / 内层 html），
    统一挂在 tag='#document' 的虚拟根下，由 document_root() 选取真实文档。
    """
    with open(path, encoding="utf-8") as f:
        raw = f.read()

    lines = raw.split("\n")
    root = Node(0, "#document", {}, None, -1, None)
    stack: list[Node] = []
    counter = 0
    raw_text_tag = None
    raw_text_buf: list[str] = []
    raw_text_node = None
    meta = {"path": path, "lines": len(lines), "skipped": 0}

    for ln in lines:
        line = ln.rstrip("\r")
        stripped = line.strip()

        if raw_text_tag:
            if f"</{raw_text_tag}>" in stripped:
                head = stripped.split(f"</{raw_text_tag}>")[0]
                raw_text_buf.append(head)
                raw_text_node.text = "\n".join(raw_text_buf)
                raw_text_tag = None
                raw_text_node = None
                raw_text_buf = []
            else:
                raw_text_buf.append(stripped)
            continue

        if not stripped:
            continue
        if stripped.startswith("<!--") or stripped.startswith("<!doctype") or stripped.startswith("<!"):
            meta["skipped"] += 1
            continue

        indent = len(line) - len(line.lstrip(" "))
        depth = indent // 2

        if stripped.startswith("</"):
            # 结束标签：弹出栈，直到匹配
            name = stripped[2:].split(">")[0].strip()
            for k in range(len(stack) - 1, -1, -1):
                if stack[k].tag == name:
                    del stack[k:]
                    break
            continue

        m = TAG_RE.match(stripped)
        if not m:
            # 混合内容：元素与文本并列（如 <div class="style-item"><img/>默认</div>）
            # 采集脚本把文本单独成行，这里还原为 #text 子节点并保持源序。
            if stack:
                tn = Node(counter, "#text", {}, html.unescape(stripped), depth, stack[-1])
                counter += 1
                stack[-1].children.append(tn)
                meta["textNodes"] = meta.get("textNodes", 0) + 1
            else:
                meta["skipped"] += 1
            continue

        tag = m.group(1)
        attrs = _parse_attrs(m.group(2) or "")
        rest = stripped[m.end():]

        text = None
        has_children = False
        raw_seed = None
        if rest.startswith("</"):
            text = ""
        elif rest:
            close = f"</{tag}>"
            if rest.endswith(close):
                text = html.unescape(rest[: -len(close)])
            elif tag in RAW_TEXT_TAGS:
                # <style> 内容跨行：进入 raw text 模式，把本行剩余内容作为起始缓冲
                has_children = True
                raw_seed = rest
            else:
                # 文本与子节点混排（采集脚本不会产生，保守处理为文本）
                text = html.unescape(rest)
        else:
            has_children = True

        while stack and stack[-1].depth >= depth:
            stack.pop()
        parent = stack[-1] if stack else root
        node = Node(counter, tag, attrs, text, depth, parent)
        counter += 1
        parent.children.append(node)

        if has_children and tag in VOID_TAGS:
            pass
        elif has_children and tag not in RAW_TEXT_TAGS:
            stack.append(node)
        elif has_children and tag in RAW_TEXT_TAGS:
            stack.append(node)
            raw_text_tag = tag
            raw_text_node = node
            raw_text_buf = [raw_seed] if raw_seed else []

    meta["nodes"] = counter
    return root, meta


def unwrap_document(root: Node) -> Node:
    """返回真实文档节点。

    - H5：内层 `<html class="app-container-html">`（外层包装 html/head/body 丢弃）。
    - 小程序：唯一个 `<html>` 根。
    """
    if root is None:
        return root
    candidates = [n for n in root.walk() if n.tag == "html"]
    for n in candidates:
        cls = n.cls or ""
        if "app-container-html" in cls:
            return n
    if candidates:
        candidates.sort(key=lambda n: n.depth)
        return candidates[0]
    return root


def find(root: Node, pred) -> list[Node]:
    return [n for n in root.walk() if pred(n)]


def by_class(root: Node, cls: str) -> list[Node]:
    return [n for n in root.walk() if cls in n.classes()]


def dump_tree(node: Node, depth=0, limit=6, lines=None):
    lines = [] if lines is None else lines
    txt = (node.text or "").strip()
    if len(txt) > 40:
        txt = txt[:40] + "…"
    lines.append(f"{'  ' * depth}<{node.tag} class='{node.cls or ''}' rect={node.rect}> {txt}")
    if depth < limit:
        for c in node.children:
            dump_tree(c, depth + 1, limit, lines)
    return lines


if __name__ == "__main__":
    import sys
    p = sys.argv[1]
    r, meta = parse_elements(p)
    if "--unwrap" in sys.argv:
        r = unwrap_document(r)
    print(json.dumps(meta, ensure_ascii=False))
    print("\n".join(dump_tree(r, limit=3)[:60]))
