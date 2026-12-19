#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
C 线生成器：高阶版 H5（m.moyin.com/#/article）证据驱动重建。

输入：live_capture/h5/article__*/（7 个状态的真实 DOM / CSSOM / computed / 资源）
输出：rebuild/current_live/h5/src/generated/ 下的 Vue 组件 + 状态数据 + 资源索引

证据规则：
  * class / style / 文本 / 资源引用一律照抄采集值，不新增视觉参数；
  * 状态切换用「采集到的差异」表达（overrides 由 LCS 对齐得出），不手调样式；
  * 面板组件由其状态的新增子树还原，插入位置来自采集的父节点与索引；
  * 未采集到的交互绑定在 interactions.ts 中标注 推断，不冒充原始源码。
"""

from __future__ import annotations

import json
import os
import re
import shutil
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "evidence"))
from parse import Node  # noqa: E402
from model import load_doc, body_of, flatten, build_h5_model, H5_STATES  # noqa: E402
from markup import render, esc  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.environ.get("H5_OUT") or os.path.join(ROOT, "h5")


def _find_capture():
    """V20：采集证据目录可移植定位（LIVE_CAPTURE → <ROOT>/evidence/live_capture → ../live_capture → ../../live_capture）。"""
    for c in [os.environ.get("LIVE_CAPTURE"),
              os.path.join(ROOT, "evidence", "live_capture"),
              os.path.join(ROOT, "..", "live_capture"),
              os.path.join(ROOT, "..", "..", "live_capture")]:
        if c and os.path.isdir(os.path.join(c, "pages")) and os.path.isdir(os.path.join(c, "assets")):
            return os.path.abspath(c)
    raise SystemExit("找不到采集证据目录 live_capture（可用环境变量 LIVE_CAPTURE 指定）")


CAP = _find_capture()
GEN = os.path.join(OUT, "src", "generated")
ASSETS_OUT = os.path.join(OUT, "public", "assets")
sys.path.insert(0, os.path.join(ROOT, "tools"))
import build_env  # noqa: E402  V20：集中环境配置（APP_ENV=offline|device-test）

# 面板状态 -> 组件名
PANEL_COMPONENT = {
    "emotion-picker": "PanelEmotion",
    "pitch-picker": "PanelPitch",
    "speed-picker": "PanelSpeed",
    "voice-picker": "PanelVoice",
}

BANNER = """<!--
  由 tools/build_h5.py 从 live_capture 证据机械生成，请勿手改。
  证据等级：机械恢复（节点层级/class/文本/资源引用 1:1 来自运行时 DOM 快照）。
  重新生成：python tools/build_h5.py
-->
"""


def asset_index() -> dict:
    d = json.load(open(os.path.join(CAP, "assets", "index.json"), encoding="utf-8"))
    m = {}
    for e in d["byContent"]:
        for u in e["urls"]:
            m[u] = e["file"]
    # V14 补齐的资源（状态产物里出现但原始索引未收录的）
    v14 = os.path.join(CAP, "assets", "index_v14.json")
    if os.path.exists(v14):
        s = json.load(open(v14, encoding="utf-8"))
        for key in ("supplement", "supplementCssUrls", "supplementRelative"):
            for e in s.get(key, []):
                m[e["url"]] = e["file"]
                if e.get("via") and e["via"] != e["url"]:
                    m.setdefault(e["via"], e["file"])
    return m


def make_resolver(idx: dict, missing: list, prefix="/assets/"):
    def resolve(url: str):
        if not url:
            return url, True
        if url.startswith("data:"):
            return url, True
        if url in idx:
            return prefix + idx[url], True
        # 允许同一路径换 CDN 主机（已确认同源可用）
        alt = url.replace("https://mobvoi-backend-meishe-public.mobvoi.com",
                          "https://tc-nj-backend-ms-pub-cdn.mobvoi.com")
        if alt in idx:
            return prefix + idx[alt], True
        missing.append(url)
        return url, False
    return resolve


KEEP_EXT = (".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp", ".woff2", ".woff", ".ttf", ".otf")


def copy_iconfont():
    import shutil
    src = os.path.join(CAP, "assets", "iconfont")
    if not os.path.isdir(src):
        return 0
    dst = os.path.join(ASSETS_OUT, "iconfont")
    os.makedirs(dst, exist_ok=True)
    n = 0
    for f in os.listdir(src):
        shutil.copy2(os.path.join(src, f), os.path.join(dst, f))
        n += 1
    return n


def copy_assets(idx: dict):
    """只拷贝图像/字体（重建工程不需要线上 JS chunk）。"""
    os.makedirs(ASSETS_OUT, exist_ok=True)
    n = 0
    for url, f in idx.items():
        if not f.endswith(KEEP_EXT):
            continue
        src = os.path.join(CAP, "assets", f)
        dst = os.path.join(ASSETS_OUT, f)
        if os.path.exists(src) and not os.path.exists(dst):
            shutil.copy2(src, dst)
            n += 1
    return n


def inline_iconfont() -> str:
    """把 alicdn 图标字体样式内联为本地副本（字体走 /assets/iconfont/）。

    原页面用 @import 引入 //at.alicdn.com/t/font_3419968_...css（.moyin-icon_* 字形）。
    离线重建时内联同一份字节，字体路径改指本地，保证 .moyin-tool_icon_save 等图标可渲染。
    """
    p = os.path.join(CAP, "assets", "iconfont", "iconfont.css")
    if not os.path.exists(p):
        return "/* iconfont 缺失：.moyin-icon_* 字形不可用（如实记录，不替代） */"
    css = open(p, encoding="utf-8").read()
    return re.sub(r"url\(\s*['\"]?\./([^)'\"]+)['\"]?\s*\)",
                  lambda m: "url(/assets/iconfont/%s)" % m.group(1), css)


def localize_scoped_css(idx: dict, extra_map: dict[str, str]) -> str:
    """组件/应用样式：取自真实下载的 CSS chunk 字节，按作用域命中情况筛选。

    纳入条件（任一）：
      * 文件中出现的 data-v 哈希与状态 DOM 里的哈希有交集（该路由/组件的样式）
      * 文件包含 @font-face（字体声明，页面 263 个节点用 HarmonyOS_Sans_SC）
    只本地化 url()，其余字节保持原样；不写任何自造的视觉参数。
    """
    import glob
    need = set()
    for p in glob.glob(os.path.join(CAP, "h5", "article__*", "*", "elements.html")):
        s_ = open(p, encoding="utf-8", errors="ignore").read()
        need |= {m.group(1) for m in re.finditer(r"data-v-([0-9a-f]{8})", s_)}

    from urllib.parse import urljoin
    css_base = {}
    for url, fn in idx.items():
        if fn.endswith(".css"):
            css_base.setdefault(fn, url)

    picked, notes = [], []
    for f in glob.glob(os.path.join(CAP, "assets", "*.css")):
        raw = open(f, encoding="utf-8", errors="ignore").read()
        hashes = {m.group(1) for m in re.finditer(r"data-v-([0-9a-f]{8})", raw)}
        hit = hashes & need
        has_face = "@font-face" in raw
        if not hit and not has_face:
            continue
        picked.append((f, raw, len(hit), has_face))

    picked.sort(key=lambda t: (0 if t[3] else 1, -t[2], -len(t[1]), os.path.basename(t[0])))
    chunks = []
    for f, raw, hit, has_face in picked:
        base_url = css_base.get(os.path.basename(f), "")

        def _resolve(m, base_url=base_url):
            u = m.group(1).strip().strip("'\"")
            if not base_url or not u or u.startswith(("data:", "#", "http", "//")):
                return m.group(0)
            return "url(%s)" % urljoin(base_url, u)

        raw = re.sub(r"url\(([^)]+)\)", _resolve, raw)
        css_txt = re.sub(r"url\(([^)]+)\)", lambda m: localize_one(m, idx, extra_map), raw)
        css_txt = re.sub(
            r"@import\s+url\(\s*['\"]?[^)'\"]*(?:at\.alicdn\.com|\.bin|\.css)[^)'\"]*['\"]?\s*\)\s*;?",
            lambda _m: inline_iconfont(), css_txt, count=1)
        chunks.append(css_txt)
        notes.append("%s (data-v命中 %d, @font-face %s, %d bytes)"
                     % (os.path.basename(f), hit, "yes" if has_face else "no", len(raw)))
    if not chunks:
        return "/* 未找到组件作用域样式：DOM 中的 data-v-* 在已下载 CSS 中无匹配，缺口如实保留。 */\n"

    header = ("/* 组件/应用作用域样式：live_capture/assets 下的真实 CSS chunk 字节。\n"
              "   纳入依据：data-v 作用域命中 DOM 或含 @font-face；仅本地化 url()。\n"
              "   rem 单位依赖 html font-size 55.2px（414 宽 / 750 设计稿）。\n"
              "   来源：\n" + "\n".join("     - " + n for n in notes) + "\n*/\n")
    return header + "\n".join(chunks)


def localize_one(m, idx, extra_map):
    raw = m.group(1).strip().strip("'\"")
    if raw.startswith("data:") or raw.startswith("#"):
        return m.group(0)
    if raw.startswith("//"):
        for cand in ("https:" + raw, "http:" + raw):
            if cand in idx:
                return f"url(/assets/{idx[cand]})"
            if cand in extra_map:
                return f"url({extra_map[cand]})"
    if raw in extra_map:
        return f"url({extra_map[raw]})"
    if raw in idx:
        return f"url(/assets/{idx[raw]})"
    alt = raw.replace("https://mobvoi-backend-meishe-public.mobvoi.com",
                      "https://tc-nj-backend-ms-pub-cdn.mobvoi.com")
    if alt in idx:
        return f"url(/assets/{idx[alt]})"
    return m.group(0)


def localize_css(idx: dict, extra_map: dict[str, str]) -> tuple[str, list[str]]:
    css = open(os.path.join(CAP, "h5", "article__default", "default", "styles.css"),
               encoding="utf-8").read()
    missing = []

    def repl(m):
        raw = m.group(1).strip().strip("'\"")
        if raw.startswith("data:") or raw.startswith("#"):
            return m.group(0)
        if raw in extra_map:
            return f"url({extra_map[raw]})"
        if raw in idx:
            return f"url(/assets/{idx[raw]})"
        alt = raw.replace("https://mobvoi-backend-meishe-public.mobvoi.com",
                          "https://tc-nj-backend-ms-pub-cdn.mobvoi.com")
        if alt in idx:
            return f"url(/assets/{idx[alt]})"
        if alt in extra_map:
            return f"url({extra_map[alt]})"
        missing.append(raw)
        return m.group(0)

    css = re.sub(r"url\(([^)]+)\)", repl, css)
    return css, missing


def build_eids(base_nodes: list[Node]) -> dict:
    return {id(n): f"b{i}" for i, n in enumerate(base_nodes)}


def find_child(parent: Node, cls: str) -> Node | None:
    for c in parent.children:
        if cls in (c.cls or "").split():
            return c
    return None


def sfc_template(markup: str, roots: int = 1) -> str:
    return BANNER + "<template>\n" + markup + "</template>\n\n<script setup>\n</script>\n"


def main():
    # V20：按 APP_ENV（offline | device-test）注入 H5 集中环境配置（h5/src/modules/env.generated.js）
    ENV = build_env.load()
    build_env.write_h5(ENV, OUT)
    print("环境：%s（%s）configured=%s apiBase=%r webviewBase=%r assetBase=%r" % (
        ENV["label"], ENV["mode"], ENV["configured"], ENV["apiBase"], ENV["webviewBase"], ENV["assetBase"]))
    if not ENV["configured"]:
        print("  [受阻模式] " + ENV["blockedReason"])
    model = build_h5_model()
    idx = asset_index()

    # 额外补取：vant 图标字体（公开 CDN，正常渠道）
    extra_map = {}
    vant_dir = os.path.join(ASSETS_OUT, "_fonts")
    os.makedirs(vant_dir, exist_ok=True)
    for fn in ("vant-icon-f463a9.woff", "vant-icon-f463a9.ttf"):
        local = os.path.join(vant_dir, fn)
        if os.path.exists(local):
            extra_map[f"https://b.yzcdn.cn/vant/{fn}"] = f"/assets/_fonts/{fn}"

    copied = copy_assets(idx) + copy_iconfont()
    css, css_missing = localize_css(idx, extra_map)

    doc, _meta = load_doc("h5", "article", "default")
    body = body_of(doc, "h5")
    base_nodes = flatten(body)
    eids = build_eids(base_nodes)

    rc = find_child(body, "real-container")
    pa = find_child(rc, "page-audition")
    header = find_child(pa, "article-header")
    content = find_child(pa, "article-content")
    bottom = find_child(pa, "article-bottom")

    resolve = make_resolver(idx, [])

    os.makedirs(GEN, exist_ok=True)
    os.makedirs(os.path.join(OUT, "src", "styles"), exist_ok=True)

    # ---- 样式（CSSOM 全量，仅本地化 url） ----
    open(os.path.join(OUT, "src", "styles", "captured.css"), "w", encoding="utf-8").write(
        "/* 由 live_capture/h5/article__default/default/styles.css 直接落盘，仅改写 url()。\n"
        "   1275 条规则、4 个样式表、@font-face 均来自真实 CSSOM。\n"
        "   注意：V13 的 CSSOM 落盘只包含 vant 与基础/框架样式，不含组件作用域样式；\n"
        "   组件样式由 app-scoped.css（真实 CSS chunk 字节）补齐。 */\n" + css)

    # ---- 组件作用域样式（真实 CSS chunk） ----
    scoped = localize_scoped_css(idx, extra_map)
    open(os.path.join(OUT, "src", "styles", "app-scoped.css"), "w", encoding="utf-8").write(scoped)

    # ---- 各区块组件 ----
    missing_all = []
    sections = {
        "ArticleHeader": header,
        "ArticleContent": content,
        "ArticleBottom": bottom,
    }
    for name, node in sections.items():
        mk, miss = render(node, eid=lambda n: eids.get(id(n)),
                          url_resolver=resolve)
        missing_all += miss
        open(os.path.join(GEN, name + ".vue"), "w", encoding="utf-8").write(
            sfc_template(mk))

    # ---- 页面外壳（保留真实层级，面板宿主插在采集到的索引位置） ----
    pa_children = pa.children
    panel_idx = model["panels"]["emotion-picker"]["indexRange"][0] if "emotion-picker" in model["panels"] else 2
    def _attrs(node):
        out = []
        for k, v in node.attrs.items():
            if k in ("data-node", "data-sid", "data-rect", "data-capture-hidden", "data-hidden"):
                continue
            if k == "style" and not v:
                continue
            out.append('%s="%s"' % (k, esc(v)))
        return (" " + " ".join(out)) if out else ""
    shell_body = []
    shell_body.append('<div data-eid="%s"%s>\n' % (eids[id(rc)], _attrs(rc)))
    shell_body.append('  <div data-eid="%s"%s>\n' % (eids[id(pa)], _attrs(pa)))
    for i, ch in enumerate(pa_children):
        if i == panel_idx:
            shell_body.append("    <!-- 面板宿主：emotion/pitch/speed/voice 的采集插入位置（index %d of %d） -->\n" % (i, len(pa_children)))
            shell_body.append("    <slot />\n")
        if ch is header:
            shell_body.append("    <ArticleHeader />\n")
        elif ch is content:
            shell_body.append("    <ArticleContent />\n")
        elif ch is bottom:
            shell_body.append("    <ArticleBottom />\n")
        else:
            mk, miss = render(ch, eid=lambda n: eids.get(id(n)), url_resolver=resolve)
            missing_all += miss
            shell_body.append("".join("    " + ln + "\n" for ln in mk.rstrip("\n").split("\n")))
    shell_body.append("  </div>\n</div>\n")
    open(os.path.join(GEN, "PageShell.vue"), "w", encoding="utf-8").write(
        BANNER + "<template>\n" + "".join(shell_body) + "</template>\n\n"
        "<script setup>\n"
        "import ArticleHeader from './ArticleHeader.vue'\n"
        "import ArticleContent from './ArticleContent.vue'\n"
        "import ArticleBottom from './ArticleBottom.vue'\n"
        "</script>\n")

    # ---- 面板组件（新增子树） ----
    panel_info = {}
    for st, comp in PANEL_COMPONENT.items():
        p = model["panels"].get(st)
        if not p:
            continue
        state_doc, _ = load_doc("h5", "article", st)
        state_body = body_of(state_doc, "h5")
        rc2 = find_child(state_body, "real-container")
        pa2 = find_child(rc2, "page-audition")
        lo, hi = p["indexRange"]
        tops = pa2.children[lo:hi + 1]
        eid_map = {}
        for ti, t in enumerate(tops):
            for ti2, n in enumerate(t.walk()):
                eid_map[id(n)] = f"p{st.replace('-', '_')}_{ti}_{ti2}"
        mk, miss = render_tops(tops, eid_map, resolve)
        missing_all += miss
        open(os.path.join(GEN, comp + ".vue"), "w", encoding="utf-8").write(
            sfc_template(mk))
        panel_info[st] = {
            "component": comp,
            "parentSel": p["parentSel"],
            "indexRange": p["indexRange"],
            "nodes": p["subtreeSize"],
            "topCount": len(tops),
        }

    # ---- 状态数据（覆盖量，按 eid 锚定） ----
    states = {}
    for st, info in model["states"].items():
        ov = []
        for o in info.get("overrides", []):
            if "base_idx" not in o:
                continue
            if not any(k in o for k in ("cls", "style", "text")):
                continue  # 纯几何差异：属于布局结果，不作为状态数据下发
            eid = eids[id(base_nodes[o["base_idx"]])]
            entry = {"eid": eid}
            if "cls" in o:
                entry["cls"] = o["cls"][1]
            if "style" in o:
                entry["style"] = o["style"][1]
            if "text" in o:
                entry["text"] = o["text"][1]
            ov.append(entry)
        states[st] = {
            "nodes": info["nodes"],
            "visible": info["visible"],
            "panel": info.get("panel"),
            "overrides": ov,
            "visibleTexts": info["visibleTexts"],
        }

    open(os.path.join(GEN, "states.json"), "w", encoding="utf-8").write(
        json.dumps(states, ensure_ascii=False, indent=1))
    open(os.path.join(GEN, "panels.json"), "w", encoding="utf-8").write(
        json.dumps(panel_info, ensure_ascii=False, indent=1))
    open(os.path.join(GEN, "meta.json"), "w", encoding="utf-8").write(json.dumps({
        "generatedAt": "2026-12-13",
        "source": "live_capture/h5/article__<state>",
        "states": H5_STATES,
        "baseNodes": len(base_nodes),
        "assetsCopied": copied,
        "cssMissingUrls": css_missing,
        "markupMissingAssets": sorted(set(missing_all)),
        "evidence": "机械恢复（DOM）+ 机械恢复（CSSOM）",
    }, ensure_ascii=False, indent=1))

    print(f"assets copied {copied}; css url missing {len(css_missing)}; markup missing {len(set(missing_all))}")
    for st, v in states.items():
        print(f"  {st:16s} overrides={len(v['overrides']):3d} panel={v['panel']}")
    for st, v in panel_info.items():
        print(f"  panel {st:16s} -> {v['component']:12s} nodes={v['nodes']:4d} tops={v['topCount']}")


def sel_chain_of(n: Node) -> list[str]:
    chain = []
    p = n
    while p is not None and p.tag not in ("body", "#document", "html"):
        cls = p.cls or ""
        chain.append(f"{p.tag}.{'.'.join(cls.split())}" if cls else p.tag)
        p = p.parent
    return list(reversed(chain))


def render_tops(tops, eid_map, resolve):
    """多根渲染（遮罩 + 弹层是两个兄弟节点）。"""
    out, missing = [], []
    for t in tops:
        mk, miss = render(t, eid=lambda n: eid_map.get(id(n)), url_resolver=resolve)
        out.append(mk)
        missing += miss
    return "".join(out), missing


if __name__ == "__main__":
    main()
