#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
标记生成层：把证据树渲染成前端标记。

- 目标无关：H5 输出 HTML，小程序输出 WXML（通过 tagMap / 属性策略切换）。
- 每个节点附加稳定 `data-eid`（取自 base 文档序），作为状态覆盖与验收比对的锚点。
- 资源 URL 通过 resolver 改写为本地已入库字节；缺失的保持原样并记录。
- 不做任何视觉参数硬编码：class / style / 文本全部照抄采集值。
"""

from __future__ import annotations

import html as H

VOID = {"img", "link", "meta", "br", "hr", "input", "source"}

DROP_ATTRS = {"data-node", "data-sid", "data-rect", "data-capture-hidden", "data-hidden"}


def esc(s: str) -> str:
    return H.escape(s, quote=True)


def render(node, *, eid=None, tag_map=None, attr_filter=None, url_resolver=None,
           skip_tags=(), indent=0, out=None, extra_attrs=None):
    """渲染节点为标记字符串。返回 (markup, missing_assets)。"""
    out = [] if out is None else out
    missing = []
    _render(node, out, missing, eid_fn=eid, tag_map=tag_map or {},
            attr_filter=attr_filter, url_resolver=url_resolver,
            skip_tags=set(skip_tags), depth=indent, extra_attrs=extra_attrs or {})
    return "".join(out), missing


def _render(n, out, missing, eid_fn, tag_map, attr_filter, url_resolver, skip_tags, depth, extra_attrs):
    if n.tag in skip_tags:
        return
    pad = "  " * depth
    if n.tag == "#text":
        txt = (n.text or "").strip()
        if txt:
            out.append(f"{pad}{esc(txt)}\n")
        return
    tag = tag_map.get(n.tag, n.tag)

    attrs = []
    eid = eid_fn(n) if eid_fn else None
    if eid:
        attrs.append(f'data-eid="{esc(eid)}"')

    for k, v in n.attrs.items():
        if k in DROP_ATTRS:
            continue
        if attr_filter and not attr_filter(k, v, n):
            continue
        if k in ("src", "href", "srcset") and url_resolver:
            nv, ok = url_resolver(v)
            if not ok:
                missing.append(v)
            v = nv
        if k == "style" and not v:
            continue
        attrs.append(f'{k}="{esc(v)}"')

    for k, v in (extra_attrs.get(n, {}) or {}).items():
        attrs.append(f'{k}="{esc(v)}"')

    attr_s = (" " + " ".join(attrs)) if attrs else ""
    text = n.text or ""

    if tag in VOID:
        out.append(f"{pad}<{tag}{attr_s}>")
        if text.strip():
            out.append(esc(text))
        out.append("\n")
        return

    if not n.children:
        if text:
            out.append(f"{pad}<{tag}{attr_s}>{esc(text)}</{tag}>\n")
        else:
            out.append(f"{pad}<{tag}{attr_s}></{tag}>\n")
        return

    out.append(f"{pad}<{tag}{attr_s}>")
    if text:
        out.append(esc(text))
    out.append("\n")
    for c in n.children:
        _render(c, out, missing, eid_fn, tag_map, attr_filter, url_resolver,
                skip_tags, depth + 1, extra_attrs)
    out.append(f"{pad}</{tag}>\n")


def plain_text(n) -> str:
    return (n.text_content() or "").strip()
