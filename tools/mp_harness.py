#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
小程序验收渲染器（V15，全页面）：把生成的 WXML/WXSS/状态数据装配成 414×781 的 HTML。

为什么这样验：
  WMPF 本身就是在 WebView 里把 WXML 渲染成 DOM（采集产物就是这套渲染的结果），
  因此「同一份 WXML/WXSS 经组件映射 + 宿主垫片渲染」与采集同源可比。
  这条路径替代的是「浏览器等价渲染验收」，**不替代**官方编译器语法校验；
  官方编译/模拟器结果单独由 verification/native/ 记录。

V15 变化：
  * 不再在 Python 里做绑定替换（那会让初始渲染与交互后渲染走两套逻辑），
    改由 runtime.js 在浏览器里按同一份 WXML 模板渲染 —— 交互后的画面与初始画面
    使用完全相同的渲染路径，避免「静态图对得上、点一下就不对」。
  * WXSS 只做组件标签映射，视觉全部来自采集 CSSOM。
  * 滚动状态按采集 metadata 的 scrollY 还原（我的页 scrolled 态）。
"""
from __future__ import annotations

import json
import os
import re
import shutil

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MP = os.path.join(ROOT, "miniprogram")
HARNESS = os.path.join(ROOT, "verification", "mp_harness")
EVID = os.path.join(ROOT, "mp_evidence")


def _find_capture() -> str:
    """V20：采集证据目录不再写死 D 盘；按环境变量与工程相对位置查找。"""
    cands = [
        os.environ.get("LIVE_CAPTURE"),
        os.path.join(ROOT, "evidence", "live_capture"),
        os.path.join(ROOT, "..", "live_capture"),
        os.path.join(ROOT, "..", "..", "live_capture"),
    ]
    for c in cands:
        if c and os.path.isdir(os.path.join(c, "pages")) and os.path.isdir(os.path.join(c, "assets")):
            return os.path.abspath(c)
    return os.path.join(ROOT, "..", "live_capture")


CAP = _find_capture()

HTML_TAG = {"image": "img", "page": "body"}


def page_dir(info) -> str:
    """页面在工程里的物理目录：主包 pages/<id>，分包 <pkg>/<id>。"""
    if info["pkg"] == "main":
        return os.path.join(MP, "pages", info["id"])
    return os.path.join(MP, info["pkg"], info["id"])


def css_to_html_tags(css: str) -> str:
    def one(sel: str) -> str:
        for k, v in HTML_TAG.items():
            sel = re.sub(r"(?<![\w.\-#])%s(?![\w-])" % re.escape(k), v, sel)
        return sel

    def rep(m):
        head, body = m.group(1), m.group(2)
        if head.lstrip().startswith("@"):
            return m.group(0)
        return ", ".join(one(s.strip()) for s in head.split(",")) + "{" + body + "}"

    return re.sub(r"([^{}]+)\{([^{}]*)\}", rep, css)


def capture_meta(cap_name: str, state: str) -> dict:
    p = os.path.join(CAP, "pages", cap_name, state, "metadata.json")
    if not os.path.exists(p):
        return {}
    return json.load(open(p, encoding="utf-8"))


def main():
    index = json.load(open(os.path.join(ROOT, "pages.index.json"), encoding="utf-8"))
    os.makedirs(HARNESS, exist_ok=True)
    build = os.path.join(HARNESS, "build")
    if os.path.isdir(build):
        shutil.rmtree(build)
    os.makedirs(build)

    # 资源：/assets/... 与 /<pkg>/assets/... 在 http 根下解析；V20 资源归属优化后分包各自持有 assets
    dst_assets = os.path.join(HARNESS, "assets")
    if os.path.isdir(dst_assets):
        shutil.rmtree(dst_assets)
    if os.path.isdir(os.path.join(MP, "assets")):
        shutil.copytree(os.path.join(MP, "assets"), dst_assets)
    else:
        os.makedirs(dst_assets, exist_ok=True)
    for name in sorted(os.listdir(MP)):
        sub = os.path.join(MP, name, "assets")
        if name.startswith("pkg-") and os.path.isdir(sub):
            dsub = os.path.join(HARNESS, name, "assets")
            if os.path.isdir(dsub):
                shutil.rmtree(dsub)
            os.makedirs(os.path.dirname(dsub), exist_ok=True)
            shutil.copytree(sub, dsub)

    states_out = []
    skipped_custom = []
    for info in index:
        # V17：自建功能页（原创设计，无采集 DOM/状态数据，独立 WXML 模板）不走「采集证据等价渲染」垫片，
        # 由原生验收 + 独立 H5 浏览器回归覆盖（见 V17_DELIVERY.md）。
        if info.get("custom"):
            skipped_custom.append(info["id"])
            continue
        src = page_dir(info)
        pid = info["id"]
        outd = os.path.join(build, pid)
        os.makedirs(outd, exist_ok=True)

        # 垫片优先用完整 CSS（含 @supports/:root 等浏览器语法），与原生 WXSS 子集分开；
        # 浏览器垫片是等价渲染验收，不需要受微信编译器限制。
        # V19：*.full.css 已迁出小程序包体，优先读 mp_evidence/<id>/（旧位置兜底）
        full = os.path.join(ROOT, "mp_evidence", pid, pid + ".full.css")
        if not os.path.exists(full):
            full = os.path.join(src, pid + ".full.css")
        css_src = full if os.path.exists(full) else os.path.join(src, pid + ".wxss")
        wxss = open(css_src, encoding="utf-8").read()
        meta_cands = [os.path.join(EVID, pid, "build_meta.json"), os.path.join(src, "build_meta.json")]
        meta_path = next((p for p in meta_cands if os.path.exists(p)), meta_cands[-1])
        meta = json.load(open(meta_path, encoding="utf-8"))
        # @font-face 保持 CDN 地址（真机要求 https）；垫片换成本地镜像，保证比对同一套字形
        css = css_to_html_tags(wxss)
        for remote, local in (meta.get("fontLocalMirror") or {}).items():
            css = css.replace(remote, local)
        open(os.path.join(outd, "page.css"), "w", encoding="utf-8").write(css)

        # 字体本地镜像：WXSS 保留 CDN 地址（真机要求 https），垫片换成本地文件，
        # 否则比对时字体加载失败会回落系统字体、把字体差异误算成布局差异
        for remote, local in (meta.get("fontLocalMirror") or {}).items():
            f = local.replace("/assets/", "")
            srcf = os.path.join(CAP, "assets", f)
            dstf = os.path.join(dst_assets, f)
            if os.path.exists(srcf) and not os.path.exists(dstf):
                shutil.copy2(srcf, dstf)

        for f in (pid + ".wxml", pid + ".js", "data.js"):
            shutil.copy2(os.path.join(src, f), os.path.join(outd, f))

        env_json_path = os.path.join(MP, "env.json")
        env_json = json.load(open(env_json_path, encoding="utf-8")) if os.path.exists(env_json_path) else {}
        for st in info["states"]:
            cm = capture_meta(info["cap"], st)
            scroll_y = ((cm.get("viewport") or {}).get("scrollY")) or 0
            html = f"""<!doctype html>
<html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>WMPF 等价渲染 · {info['page']} · {st}</title>
<link rel="stylesheet" href="runtime.css">
<link rel="stylesheet" href="build/{pid}/page.css">
</head><body>
<div id="app"></div>
<script>window.__MP={{id:"{pid}",state:"{st}",base:"build/{pid}/",scrollY:{scroll_y},env:{json.dumps(env_json, ensure_ascii=False)}}}</script>
<script src="runtime.js"></script>
</body></html>"""
            name = f"{pid}__{st}.html"
            open(os.path.join(HARNESS, name), "w", encoding="utf-8").write(html)
            states_out.append({"page": pid, "state": st, "file": name,
                               "title": info["title"], "scrollY": scroll_y})

    # 索引页
    rows = "\n".join(
        f'<li><a href="{s["file"]}">{s["title"]} · {s["state"]}'
        f'{"  (scrollY=" + str(s["scrollY"]) + ")" if s["scrollY"] else ""}</a></li>'
        for s in states_out)
    open(os.path.join(HARNESS, "index.html"), "w", encoding="utf-8").write(
        '<!doctype html><meta charset="utf-8"><title>重建工程 · 全部页面状态</title>'
        '<style>body{font:14px/1.7 system-ui;padding:24px;max-width:760px}'
        'a{color:#0757d9;text-decoration:none}li{margin:2px 0}</style>'
        f'<h2>魔音工坊 416 · 证据重建（{len(states_out)} 个页面状态）</h2><ol>{rows}</ol>')

    json.dump(states_out, open(os.path.join(HARNESS, "states.json"), "w", encoding="utf-8"),
              ensure_ascii=False, indent=1)
    print(f"harness: {len(states_out)} 个状态 -> {HARNESS}（跳过自建功能页 {len(skipped_custom)} 个: {','.join(skipped_custom)}）")


if __name__ == "__main__":
    main()
