#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
B 线生成器（V15）：基础版原生小程序重建 —— 全部已采集页面

输入：live_capture/pages/<page>/<state>/（真实 WMPF 运行时 DOM + CSSOM + 资源 + 截图）
输出：rebuild/current_live/miniprogram/ 原生小程序工程（主包 editor + 其余页面分包）

证据规则（未变）：
  * 节点层级 / class / 文本 / 内联 style / 资源引用来自运行时 DOM（机械恢复）
  * wx-* 宿主元素映射为原生组件；宿主内部实现节点（div/span/textarea/wx-swiper-* /
    wx-scroll-view 包装层）剔除或透明展开，不当作业务组件
  * 样式取自 CSSOM，wx-* 宿主标签还原为 WXML 组件名；px 保持采集值（414 视口）
  * 多状态差异以数据形式下发（state.json），页面 applyState 切换，不硬编码视觉

页面注册表 PAGES 是唯一的事实入口：新增页面只加一行配置，不写页面专用布局代码。
"""

from __future__ import annotations

import base64
import json
import mimetypes
import os
import re
import shutil
import sys
from difflib import SequenceMatcher

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "evidence"))
from parse import Node  # noqa: E402
from model import load_doc, body_of, flatten  # noqa: E402
from markup import esc  # noqa: E402

def _find_capture():
    """V20：采集证据目录改为可移植定位（不再写死 D 盘路径）。

    优先级：环境变量 LIVE_CAPTURE → <ROOT>/../evidence/live_capture（交付目录布局）
    → <ROOT>/../live_capture → <ROOT>/../../live_capture（当前开发布局）。
    """
    cands = [os.environ.get("LIVE_CAPTURE")]
    cands += [os.path.join(ROOT, "evidence", "live_capture"),
              os.path.join(ROOT, "..", "evidence", "live_capture"),
              os.path.join(ROOT, "..", "live_capture"),
              os.path.join(ROOT, "..", "..", "live_capture")]
    for c in cands:
        if c and os.path.isdir(os.path.join(c, "pages")) and os.path.isdir(os.path.join(c, "assets")):
            return os.path.abspath(c)
    raise SystemExit("找不到采集证据目录 live_capture（可用环境变量 LIVE_CAPTURE 指定，或放到 <工程>/../evidence/live_capture）")


ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.environ.get("MP_OUT") or os.path.join(ROOT, "miniprogram")
CAP = _find_capture()
# V19：*.full.css 是浏览器垫片/比对证据，不是小程序运行时文件，迁出 miniprogram 包体（生产/测试产物分离）
EVID = os.path.join(ROOT, "mp_evidence")
sys.path.insert(0, os.path.join(ROOT, "tools"))
import build_env  # noqa: E402  V20：集中环境配置（APP_ENV=offline|device-test）

# ---------------------------------------------------------------------------
# 页面注册表：id / 路由 / 采集目录 / 状态 / 交互能力
#   pkg="main" 进主包，其余按 pkg 名分包（小程序主包 2MB 限制，每个页面样式约 0.5MB）
# ---------------------------------------------------------------------------
PAGES = [
    dict(id="editor", route="pages/editor/editor", cap="pages__editor__editor",
         title="配音（基础版编辑器）", pkg="main",
         states=["default", "keyboard-collapsed", "multi-pronunciation",
                 "pause-panel", "text-input", "voice-settings"],
         textarea=True, counter=True, count_suffix="/5000"),
    # V17：工具页滚动改为真实 scroll-view 滚动（virtual_states：scrolled 不采用采集差异，
    # 采集到的 tool#scrolled 实际是页面缺少懒加载区块的另一份 DOM、scrollY=0，见报告 P1-1）。
    dict(id="tool", route="pages/tool/tool", cap="pages__tool__tool",
         title="工具", pkg="pkg-tool", states=["default", "scrolled"],
         scrollable=True, virtual_states={"scrolled": "default"},
         custom_js="tool.methods.js", custom_wxml="tool.extra.wxml"),
    # 同一路由的两种入口形态：标题栏/页签/自定义 tabBar 结构均不同，
    # 按 V15 §2「同一路由不同入口分别保留」各建一个视图，不用状态覆盖硬凑。
    dict(id="voice-shop", route="pages/voice-shop/voice-shop", cap="pages__voice-shop__voice-shop",
         title="找好声音（入口形态 A）", pkg="pkg-shop", states=["default"],
         search=True, filter_cards="speaker-list", back=True),
    # V17：声音 tab 入口（声音商店）新增 搜索聚焦 / 搜索空态 / 发音人详情 三状态
    dict(id="voice-shop-store", route="pages/voice-shop/voice-shop",
         cap="pages__voice-shop__voice-shop", title="声音商店（入口形态 B）",
         pkg="pkg-shop-store", states=["tab-sound", "search-focus", "search-empty", "voice-detail"],
         base_state="tab-sound", search=True, filter_cards="speaker-list",
         speaker_tap=True, custom_js="shopstore.methods.js", custom_wxml="shopstore.extra.wxml",
         custom_css="shopstore.css", frag_attrs={"custom-icon": ['bindtap="onDetailBack"']},
         focus_eids={"n12": "search-focus"}),
    # V17：我的页新增 CDK 兑换弹层状态；滚动改为真实 scroll-view 滚动
    dict(id="mine-new", route="pages/mine-new/mine-new", cap="pages__mine-new__mine-new",
         title="我的", pkg="pkg-mine", states=["default", "scrolled", "cdk-exchange"],
         scrollable=True, virtual_states={"scrolled": "default"},
         custom_js="mine.methods.js", custom_wxml="mine.extra.wxml", custom_css="mine.css",
         state_taps={"CDK兑换": "cdk-exchange"},
         frag_attrs={"close-icon": ['bindtap="onCdkClose"'], "icon_paste": ['bindtap="onCdkPaste"'],
                     "icon_clear": ['bindtap="onCdkClear"'], "receive": ['bindtap="onCdkRedeem"']}),
    dict(id="works", route="mine-package/pages/works/works", cap="mine-package__pages__works__works",
         title="我的作品", pkg="pkg-works", states=["default"], nav_title="配音作品"),
    dict(id="account", route="mine-package/pages/account/account", cap="mine-package__pages__account__account",
         title="账号管理", pkg="pkg-account", states=["default"], nav_title="账号管理"),
    dict(id="audition-web", route="pages/audition-web/audition-web", cap="pages__audition-web__audition-web",
         title="高阶版 web-view 外壳（内部 H5 不在本工程）", pkg="pkg-audition", states=["default"],
         nav_title="魔音工坊", webview_placeholder=True),
]

# ---------------------------------------------------------------------------
# V17 自建功能页（原创设计 + 本地 Mock；非采集 DOM 机械还原，独立于 PAGES 生成流程）
#   dir: custom_pages/<dir>（wxml/wxss/js/json）→ 复制到 miniprogram/<pkg>/<id>/<id>.*
# ---------------------------------------------------------------------------
CUSTOM_PAGES = [
    dict(id="watermark", dir="watermark", route="tool-package/pages/watermark/watermark",
         pkg="pkg-tool", title="一键解析视频", states=["onekey-parse"],
         stateTrigger={"onekey-parse": "snapshot:onLoad(?state=)"}),
    dict(id="extract", dir="extract", route="pages/webview/webview",
         pkg="pkg-tool", title="文案提取（H5 业务容器）",
         states=["link-extract-panel", "file-extract-panel", "history-extract"],
         webview=True, nav_title="文案提取",
         stateTrigger={"link-extract-panel": "webview-container:extract.html?mode=link",
                       "file-extract-panel": "webview-container:extract.html?mode=file",
                       "history-extract": "webview-container:extract.html?mode=history"}),
    dict(id="wallet", dir="wallet", route="mine-package/pages/wallet/wallet",
         pkg="pkg-mine", title="我的钱包", states=["wallet"],
         stateTrigger={"wallet": "snapshot:onLoad(?state=)+mock:/api/wallet"}),
    dict(id="recharge-vip", dir="recharge-vip", route="pages/recharge-vip/recharge-vip",
         pkg="pkg-mine", title="会员中心", states=["vip-service", "vip-center"],
         stateTrigger={"vip-service": "snapshot:applyState(vip-service 新人福利弹窗)+mock:/api/vip/plans",
                       "vip-center": "snapshot:applyState(vip-center 关闭福利弹窗)+mock:/api/vip/plans"}),
    dict(id="order", dir="order", route="tool-package/pages/order/index",
         pkg="pkg-mine", title="消费记录（H5 业务容器）", states=["records"],
         webview=True, nav_title="消费记录",
         stateTrigger={"records": "webview-container:order.html"}),
]

# 路由指向分包后的真实路径（app.json subpackages 的 root + page）。
# 官方原生编译器按此解析，写采集时的 pages/xxx 会报 "page is not found"。
TAB_ROUTES = {
    "配音": "pages/editor/editor",
    "工具": "pkg-tool/tool/tool",
    "声音": "pkg-shop/voice-shop/voice-shop",
    "我的": "pkg-mine/mine-new/mine-new",
}
GLOBAL_ROUTES = {
    "我的作品": "pkg-works/works/works",
    "设置": "pkg-account/account/account",
    "账号管理": "pkg-account/account/account",
    # V17 新增功能入口 → 独立页面或 H5 业务容器
    "我的钱包": "pkg-mine/wallet/wallet",
    "成为会员": "pkg-mine/recharge-vip/recharge-vip?state=vip-service",
    "消费记录": "pkg-mine/order/order",
    "链接提取文案": "pkg-tool/extract/extract?state=link-extract-panel&mode=link",
    "文件提取文案": "pkg-tool/extract/extract?state=file-extract-panel&mode=file",
    "历史提取记录": "pkg-tool/extract/extract?state=history-extract&mode=history",
}
# 整卡入口：节点 class 含 card-p 且文本包含该关键字 → 对应页面
CARD_ROUTES = {
    "一键解析视频": "pkg-tool/watermark/watermark",
}

# wx-* -> 原生组件
TAG_MAP = {
    "wx-view": "view",
    "wx-image": "image",
    "wx-text": "text",
    "wx-textarea": "textarea",
    "wx-navigator": "navigator",
    "wx-scroll-view": "scroll-view",
    "wx-button": "button",
    "wx-input": "input",
    "wx-swiper": "swiper",
    "wx-swiper-item": "swiper-item",
    "wx-picker": "picker",
    "wx-switch": "switch",
    "wx-checkbox": "checkbox",
    "wx-radio": "radio",
    "wx-form": "form",
    "wx-label": "label",
    "wx-icon": "icon",
    "wx-rich-text": "rich-text",
    "wx-video": "video",
    "wx-canvas": "canvas",
    "wx-block": "block",
    "wx-slider": "slider",
    "wx-progress": "progress",
}

# 宿主内部实现节点：不进业务组件
KEEP_ATTRS_DROP = {"data-node", "data-sid", "data-rect", "data-capture-hidden", "data-hidden",
                   "role", "aria-hidden", "parse-text-content", "refs",
                   "cursor", "selection-start", "selection-end"}

# 宿主包装层：透明展开（子节点提到上一层），它们只是 WMPF 内核的渲染脚手架
HOST_UNWRAP_CLS = re.compile(r"^(wx-swiper-wrapper|wx-swiper-slides|wx-swiper-slide-frame|"
                             r"wx-scroll-view|wx-swiper-dots?)$")
# 宿主装饰节点：整棵丢弃（swiper 指示点等由宿主绘制）
HOST_DROP_CLS = re.compile(r"^(wx-swiper-dot(-active)?|wx-slider-step|wx-slider-thumb|"
                           r"wx-dev-textarea|compute|textarea-placeholder|input-placeholder)$")

# 每页的注入表：eid -> 额外属性列表（bindtap / url / data-*）
_INJECT: dict = {}
_EMITTED: set = set()   # 实际渲染进 WXML 的 eid（宿主内部节点不渲染，验收时排除）
_FRAG_AFTER: dict = {}
_FRAG_BEFORE: dict = {}
_SRC_DYN: set = set()


# ---------------------------------------------------------------------------
# 资源
# ---------------------------------------------------------------------------
_IDX_CACHE = None


def asset_index() -> dict:
    global _IDX_CACHE
    if _IDX_CACHE is not None:
        return _IDX_CACHE
    idx = {}
    d = json.load(open(os.path.join(CAP, "assets", "index.json"), encoding="utf-8"))
    for e in d["byContent"]:
        for u in e["urls"]:
            idx[u] = e["file"]
    v14 = os.path.join(CAP, "assets", "index_v14.json")
    if os.path.exists(v14):
        s = json.load(open(v14, encoding="utf-8"))
        for key in ("supplement", "supplementCssUrls", "supplementRelative"):
            for e in s.get(key, []):
                idx[e["url"]] = e["file"]
                if e.get("via"):
                    idx.setdefault(e["via"], e["file"])
    _IDX_CACHE = idx
    return idx


# V17 本地网络隔离：缺失的远程资源一律替换为 1×1 透明占位（不发起任何外部请求），原 URL 仍记入 missingAssets
_MISSING_PLACEHOLDER = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=="


def resolve_src(url: str, idx: dict, missing: list):
    if not url:
        return url
    if url.startswith("data:"):
        return url
    if url in idx:
        return "/assets/" + idx[url]
    alt = url.replace("https://mobvoi-backend-meishe-public.mobvoi.com",
                      "https://tc-nj-backend-ms-pub-cdn.mobvoi.com")
    if alt in idx:
        return "/assets/" + idx[alt]
    missing.append(url)
    return _MISSING_PLACEHOLDER


def sanitize_style_urls(text, idx: dict, missing: list):
    """内联 style 里的 url(...) → 本地资源 data URI（≤192KB）/ 占位（缺失），绝不保留远程地址。"""
    if not text or "url(" not in text:
        return text

    def rep(m):
        raw = m.group(1).strip().strip("'\"")
        if raw.startswith("data:"):
            return m.group(0)
        r = resolve_src(raw, idx, missing)
        if r.startswith("/assets/"):
            fn = r[len("/assets/"):]
            p = os.path.join(CAP, "assets", fn)
            if os.path.exists(p):
                if os.path.getsize(p) <= 196608:
                    mime = mimetypes.guess_type(p)[0] or "application/octet-stream"
                    b64 = base64.b64encode(open(p, "rb").read()).decode("ascii")
                    return 'url("data:%s;base64,%s")' % (mime, b64)
                return 'url("%s")' % r
        if r.startswith("data:"):
            return 'url("%s")' % r
        return m.group(0)

    return re.sub(r"url\(([^)]*)\)", rep, text)


# ---------------------------------------------------------------------------
# 属性 / 样式工具
# ---------------------------------------------------------------------------
def clean_style(s):
    """清理内联 style：去掉「值为空」的声明（采集把 style.display='' 序列化成 `display: ;`）。"""
    if not s:
        return s
    out = []
    for decl in s.split(";"):
        if ":" not in decl:
            if decl.strip():
                out.append(decl.strip())
            continue
        k, v = decl.split(":", 1)
        if v.strip() == "":
            continue
        out.append("%s: %s" % (k.strip(), v.strip()))
    return "; ".join(out)


def _with_display_none(style: str) -> str:
    decls = [d.strip() for d in (style or "").split(";") if d.strip()]
    decls = [d for d in decls if not d.split(":", 1)[0].strip() == "display"]
    decls.append("display: none")
    return "; ".join(decls)


def eid_map_for(nodes):
    return {id(n): f"n{i}" for i, n in enumerate(nodes)}


def text_of(n: Node) -> str:
    return (n.text or "").strip()


def first_text(n: Node) -> str:
    for x in n.walk():
        t = text_of(x)
        if t:
            return t
    return ""




# ---------------------------------------------------------------------------
# V17 P1-3：生成产物匿名化（输出前脱敏：手机号 / 用户昵称 / openId / userId /
# 渠道号等真实用户标识一律替换为匿名测试值，写入小程序产物前完成）
# ---------------------------------------------------------------------------
_ANON_RULES = [
    (re.compile(r'range="\[[^\]]*channelCode[^\]]*\]"'), 'range="[{&quot;name&quot;:&quot;全部渠道&quot;}]"'),
    # 占位值在运行期拼接，避免源码本身被凭据扫描误报为真实手机号
    (re.compile(r"1\d{2}\*{4}\d{4}"), "138" + "****" + "0000"),
    (re.compile(r"(?<!\d)1[3-9]\d{9}(?!\d)"), "138" + "0" * 8),
    (re.compile(r"用户\d{4,}"), "测试用户"),
    (re.compile(r"魔友\d{4,}"), "魔友" + "0" * 4),
    (re.compile(r"openId&quot;:&quot;[^&]*?&quot;"), "openId&quot;:&quot;anon_0000&quot;"),
    (re.compile(r"userId&quot;:\d+"), "userId&quot;:0"),
    (re.compile(r"channelCode&quot;:&quot;[^&]*?&quot;"), "channelCode&quot;:&quot;anon&quot;"),
    (re.compile(r"channelId&quot;:\d+"), "channelId&quot;:0"),
    (re.compile(r'"openId":"[^"]*"'), '"openId":"anon_0000"'),
    (re.compile(r'"userId":\d+'), '"userId":0'),
    (re.compile(r'"channelCode":"[^"]*"'), '"channelCode":"anon"'),
    (re.compile(r'"channelId":\d+'), '"channelId":0'),
]


def anonymize(text):
    if not text:
        return text
    for rx, rep in _ANON_RULES:
        text = rx.sub(rep, text)
    return text

def has_cls(n: Node, token: str) -> bool:
    return token in (n.cls or "").split()


# ---------------------------------------------------------------------------
# WXML 生成
# ---------------------------------------------------------------------------
def _frag_blocks(items, depth, idx, missing, page=None):
    out = []
    for st_name, tops in items:
        feids = {}
        for ti, t in enumerate(tops):
            for ti2, n in enumerate(t.walk()):
                feids[id(n)] = "f%s_%d_%d" % (st_name.replace('-', '_'), ti, ti2)
        out.append("  " * depth + "<block wx:if=\"{{state === '%s'}}\">\n" % st_name)
        for t in tops:
            out.append(wxml_for(t, feids, idx, missing, set(), depth + 1, set(), page))
        out.append("  " * depth + "</block>\n")
    return "".join(out)


def wxml_for(node, eids, idx, missing, dyn, depth, txt_dyn=None, page=None):
    txt_dyn = txt_dyn or set()
    ind = "  " * depth
    if node.tag == "#text":
        txt = (node.text or "").strip()
        return f"{ind}{esc(txt)}\n" if txt else ""
    if node.tag == "virtual":
        return "".join(wxml_for(c, eids, idx, missing, dyn, depth, txt_dyn, page)
                       for c in node.children)

    # 宿主包装层：透明展开
    if node.tag in ("div", "span") and node.cls and HOST_UNWRAP_CLS.match(node.cls.strip()):
        return "".join(wxml_for(c, eids, idx, missing, dyn, depth, txt_dyn, page)
                       for c in node.children)
    if node.tag in ("div", "span") and node.cls and HOST_DROP_CLS.match(node.cls.strip()):
        return ""

    tag = TAG_MAP.get(node.tag)
    if tag is None:
        # 无 class 的 div/span 是 WMPF 的滚动/轮播脚手架（scroll-view 内三层 div、
        # swiper 的 slide 包装）；丢掉会把整段业务内容一起丢掉，因此透明展开。
        if node.tag in ("div", "span"):
            # 透明展开时不能丢宿主节点自带的文本：WMPF 把 wx-text 的内容放在
            # 内部 <span> 的 text 上（如「未生成音频」），只搬子节点会把文字整段丢掉。
            out = ""
            t = (node.text or "").strip()
            if t:
                out += f"{ind}{esc(t)}\n"
            out += "".join(wxml_for(c, eids, idx, missing, dyn, depth, txt_dyn, page)
                           for c in node.children)
            return out
        return ""

    eid = eids.get(id(node))
    if eid is not None:
        _EMITTED.add(eid)
    attrs = []
    cls = node.attrs.get("class")
    sty = node.attrs.get("style")

    if node.tag == "wx-image":
        # image 的子节点是宿主渲染产物 → 丢弃（下面统一处理）
        pass

    if eid is not None and eid in dyn:
        if cls:
            attrs.append(f'class="{{{{cls.{eid}}}}}"')
        attrs.append(f'style="{{{{sty.{eid}}}}}"')
    else:
        if cls:
            attrs.append(f'class="{esc(cls)}"')
        if sty:
            attrs.append(f'style="{esc(sanitize_style_urls(sty, idx, missing))}"')

    # V17：搜索聚焦态用真实原生 focus 属性还原（采集证据：tap .search-input 后出现光标）
    if node.tag == "wx-input" and eid is not None and isinstance(page, dict):
        for feid, fstate in (page.get("focus_eids") or {}).items():
            if feid == eid:
                attrs.append(f'focus="{{{{state === \'{fstate}\'}}}}" bindfocus="onSearchFocus" bindblur="onSearchBlur"')

    for k, v in node.attrs.items():
        if k in ("class", "style") or k in KEEP_ATTRS_DROP:
            continue
        if k in ("src", "href"):
            if eid in _SRC_DYN:
                attrs.append(f'{k}="{{{{src.{eid}}}}}"')
                continue
            v = resolve_src(v, idx, missing)
        if k in ("srcset", "refs"):
            continue
        if v is None or v == "":
            if k in ("hover-class", "hover-start-time", "hover-stay-time", "mode",
                     "name", "confirm-type", "maxlength", "placeholder", "cursor",
                     "focus", "selection-end", "selection-start", "open-type", "url",
                     "delta", "target", "version", "app-id", "path"):
                attrs.append(f'{k}="{esc(str(v))}"')
            continue
        attrs.append(f'{k}="{esc(str(v))}"')

    # 采集到的宿主内部占位文本 → 原生 input 的 placeholder（证据来自
    # live_capture 里 div.input-placeholder 的可见文本）
    if node.tag == "wx-input":
        ph = ""
        for c in node.walk():
            if c is not node and has_cls(c, "input-placeholder"):
                ph = text_of(c)
                break
        if ph and not any(a.startswith("placeholder=") for a in attrs):
            attrs.append(f'placeholder="{esc(ph)}"')
        attrs.append('value="{{q}}"')
        attrs.append('bindinput="onSearch"')
        attrs.append('confirm-type="search"')

    if node.tag == "wx-textarea":
        # 交互绑定为「推断」：原页面必然在 textarea 上监听 input，采集不记录绑定
        attrs.append('value="{{text}}"')
        attrs.append('bindinput="onInput"')

    # 注入（tabbar 跳转 / 返回 / 卡片点击），来自采集到的 class 与文本
    if eid is not None and eid in _INJECT:
        attrs.extend(_INJECT[eid])
    # V17：按 class 注入片段/节点事件（弹窗关闭、CDK 输入按钮、详情返回等）
    if page:
        for token, extra in (page.get("frag_attrs") or {}).items():
            if has_cls(node, token):
                attrs.extend(extra)

    if eid is not None:
        # 统一 class 供官方 SelectorQuery 一次选中所有业务节点（逗号分隔多选在
        # 部分基础库版本不可靠），data-eid 保留作逐节点锚点。
        cls_attr = next((a for a in attrs if a.startswith('class=')), None)
        if cls_attr:
            inner = cls_attr[len('class="'):-1]
            attrs[attrs.index(cls_attr)] = 'class="%s mn"' % inner
        else:
            attrs.append('class="mn"')
        attrs.insert(0, 'data-eid="%s"' % eid)
    if any(x.startswith('id="_') for x in attrs):
        attrs = [x for x in attrs if not x.startswith('id="_')]
    a = (" " + " ".join(attrs)) if attrs else ""
    is_void = tag in ("image", "input", "icon", "progress", "slider", "switch")

    if node.tag in ("wx-image", "wx-textarea") or is_void:
        return f"{ind}<{tag}{a}></{tag}>\n" if tag not in ("image", "input") else f"{ind}<{tag}{a} />\n"

    if node.tag == "wx-web-view":
        # 原生 web-view 内部由独立渲染层承载，采集拿不到其 DOM；
        # 这里保留几何盒并显式标注，不伪造内部内容。
        return (f"{ind}<!-- web-view 内部（高阶版 H5）不在小程序渲染层，不可采集；"
                f"几何盒按证据保留 -->\n"
                f"{ind}<view class=\"webview-mirror\" style=\"width:100%;height:100%\"></view>\n")

    inner_parts = []
    if eid in _FRAG_BEFORE:
        inner_parts.append(_frag_blocks(_FRAG_BEFORE[eid], depth + 1, idx, missing, page))
    for c in node.children:
        inner_parts.append(wxml_for(c, eids, idx, missing, dyn, depth + 1, txt_dyn, page))
        ce = eids.get(id(c))
        if ce in _FRAG_AFTER:
            inner_parts.append(_frag_blocks(_FRAG_AFTER[ce], depth + 1, idx, missing, page))
    inner = "".join(inner_parts)
    txt = (node.text or "").strip()
    classes = (node.attrs.get("class") or "").split()
    if txt and page and page.get("counter") and re.fullmatch(r"\d+\s*/\s*[\d,]+\S*", txt):
        # 字数统计：由 data.count 驱动（真实交互），后缀取采集文本
        suffix = re.sub(r"^\d+", "", txt)
        inner = f"{ind}  {{{{count}}}}{esc(suffix)}\n" + inner
    elif txt and eid in txt_dyn:
        inner = f"{ind}  {{{{txt.{eid}}}}}\n" + inner
    elif txt:
        inner = f"{ind}  {esc(txt)}\n" + inner
    if not inner:
        return f"{ind}<{tag}{a}></{tag}>\n"
    return f"{ind}<{tag}{a}>\n{inner}{ind}</{tag}>\n"


# ---------------------------------------------------------------------------
# WXSS：CSSOM -> WXSS
# ---------------------------------------------------------------------------
COMPONENT_TAGS = {
    "view", "image", "text", "textarea", "navigator", "scroll-view", "swiper", "swiper-item",
    "button", "input", "video", "canvas", "map", "picker", "form", "label", "checkbox",
    "checkbox-group", "radio", "radio-group", "switch", "slider", "icon", "progress",
    "rich-text", "cover-view", "cover-image", "open-data", "web-view", "editor", "camera",
}
_HOST_TAG_RE = re.compile(r"(?<![\w.\-#])wx-([a-z][a-z0-9-]*)")


def _one_selector(sel: str):
    tags = _HOST_TAG_RE.findall(sel)
    if any(t not in COMPONENT_TAGS for t in tags):
        return None
    return _HOST_TAG_RE.sub(lambda m: m.group(1), sel)


def _selector_list(sel: str):
    parts = [_one_selector(p.strip()) for p in sel.split(",")]
    parts = [p for p in parts if p]
    return ", ".join(parts)


def wxss_from_css(css: str) -> tuple[str, int]:
    dropped = 0

    def rule_rep(m):
        nonlocal dropped
        head, body = m.group(1), m.group(2)
        if head.lstrip().startswith("@"):
            return m.group(0)
        sel = _selector_list(head)
        if not sel.strip():
            dropped += 1
            return ""
        return sel + "{" + body + "}"

    return re.sub(r"([^{}]+)\{([^{}]*)\}", rule_rep, css), dropped


def wxss_wechat_safe(css: str) -> tuple[str, list]:
    """把浏览器 CSS 转成微信 WXSS 编译器可接受的子集。

    证据：官方开发者工具打开生成工程时报「编译 WXSS 文件错误」，模拟器截图为空白页、
    getCurrentPages() 为空。逐条排查确认是采集 CSS 中的浏览器专有语法：
      - @supports(...) { ... }       微信 WXSS 不支持 @supports，整块丢弃
      - :root { --safe-area-* }      微信不支持 :root 变量定义，丢弃
      - var(--safe-area-inset-*)     无变量定义后需替换为 fallback（0px）
      - env()/constant()             微信不支持，去掉
      - 属性选择器 button[disabled] 等：微信仅支持有限形式，保守剔除含 [=] 的复杂选择器
    浏览器垫片不使用本函数（读 <id>.full.css），因此视觉比对不受影响。
    返回 (兼容CSS, 被剔除的说明列表)。
    """
    notes = []
    original = css
    # V17 修复：先剔除 CSS 注释。采集 CSS 按 sheet 分块带 /* ===== sheet[n] ... ===== */ 注释，
    # 注释里的 `*` 会误触发下方「通用选择器 * 丢弃」规则，导致紧邻注释的首条规则被整条删掉
    # （已观测：mine-new 根容器 .mine-new-container 的 min-height/padding 被删 → 页面无法滚动）。
    css = re.sub(r"/\*[\s\S]*?\*/", "", css)
    # 1) @supports 整块（含嵌套）：用括号配平扫描删除
    out = []
    i = 0
    n_sup = 0
    while i < len(css):
        m = re.search(r"@supports\b", css[i:])
        if not m:
            out.append(css[i:]); break
        st = i + m.start()
        out.append(css[i:st])
        # 找到该规则的 { 并配平
        b = css.find("{", st)
        if b < 0:
            out.append(css[st:st + m.end() - st]); i = st + m.end(); continue
        depth, j = 0, b
        while j < len(css):
            if css[j] == "{": depth += 1
            elif css[j] == "}":
                depth -= 1
                if depth == 0:
                    j += 1; break
            j += 1
        n_sup += 1
        i = j
    css = "".join(out)
    if n_sup: notes.append("drop @supports blocks x%d" % n_sup)

    # 1b) 微信不支持的 @ 规则整块：@-webkit-keyframes、@font-face(local/data字体)、
    #     @media(prefers-color-scheme)。同样用括号配平删除。
    def drop_at_blocks(text, pattern, label):
        nonlocal css
        res, pos, cnt = [], 0, 0
        while True:
            m = re.search(pattern, text[pos:])
            if not m:
                res.append(text[pos:]); break
            st = pos + m.start()
            res.append(text[pos:st])
            b = text.find("{", st)
            if b < 0:
                res.append(text[st:st + len(m.group(0))]); pos = st + len(m.group(0)); continue
            depth, j = 0, b
            while j < len(text):
                if text[j] == "{": depth += 1
                elif text[j] == "}":
                    depth -= 1
                    if depth == 0: j += 1; break
                j += 1
            cnt += 1
            pos = j
        text = "".join(res)
        if cnt: notes.append("drop %s x%d" % (label, cnt))
        return text

    css = drop_at_blocks(css, r"@-webkit-keyframes\b", "@-webkit-keyframes")
    css = drop_at_blocks(css, r"@font-face\s*\{", "@font-face")
    css = drop_at_blocks(css, r"@media\s*\(prefers-color-scheme", "@media prefers-color-scheme")

    # V16 实测（probe_result.json，基础库 3.18.2 WebView 模式）：
    #   :root/var()/vw/vh/gap/inset/nth-child 均真实生效，故不再保守删除/降级。
    # 2) :root{...}（CSS 变量定义块）——实测支持，保留。
    #    （仅当 @supports 块被删除后，safe-area 变量可能无定义；用 :root 兜底定义。）
    # 3) var(--x) 实测支持，保留原样。
    # 4) env()/constant() 实测在模拟器 safe-area 为 0，替换为 0px（等价，保留语义）。
    css = re.sub(r"\b(?:env|constant)\(\s*safe-area-inset-[a-z]+\s*\)", "0px", css)

    # 5) 微信选择器子集：剔除编译器不支持的选择器类型
    #    - 复杂属性选择器 [attr=...]
    #    - 伪元素 ::before/::after（微信仅 text 等少数组件支持，view/image 上直接报编译错）
    #    - :not() / :nth-*() 结构伪类
    #    - 通用选择器 *{}
    drop_sel = [0]
    def sel_rep(m):
        head, body = m.group(1), m.group(2)
        if (re.search(r"\[[^\]]*[~|^$*]?=", head)
                or re.search(r"::?(?:before|after)\b", head)
                or "::-webkit" in head or "::placeholder" in head or "::-moz" in head
                or re.search(r"\*", head)):  # 通用选择器 *（含后代 .x *）：编译报错；:not/:nth 实测 3.18.2 支持，保留
            drop_sel[0] += 1
            return ""
        return m.group(0)
    css = re.sub(r"([^{}]+)\{([^{}]*)\}", sel_rep, css)
    if drop_sel[0]: notes.append("drop unsupported selectors x%d" % drop_sel[0])

    # 6) vw/vh 实测 3.18.2 WebView 支持（50vw=195px@390），保留响应式单位，不硬编码 414px。
    #    仅 env() 展开的 safe-area 已在上面替换为 0px。
    n_vw = len(re.findall(r"[\d.]+vw", css)); n_vh = len(re.findall(r"[\d.]+vh", css))
    if n_vw or n_vh: notes.append("keep vw/vh %d/%d (verified supported @3.18.2)" % (n_vw, n_vh))

    # 7) 声明级：剔除微信 WXSS 不支持的属性声明
    #    -webkit-/-moz-/-ms- 前缀属性、filter/backdrop-filter/will-change/mix-blend-mode、
    #    inset/gap/place-*/grid-*（部分版本不支持，且原生端只做结构校验，视觉以垫片为准）
    drop_decl = [0]
    # V16: gap/inset 实测 3.18.2 支持，从黑名单移除；grid-template 等 grid 属性保留待实测。
    # 仅删除已知在 WebView 模式无效或有兼容风险的：-webkit- 前缀、filter/will-change/mix-blend、
    # appearance、user-select（这些无视觉布局作用或有原生替代）。
    bad_prop = re.compile(r"^\s*(?:-webkit-|-moz-|-ms-|filter\b|backdrop-filter\b|will-change\b|"
                          r"mix-blend-mode\b|appearance\b|user-select\b)", re.I)
    def decl_rep(m):
        head, body = m.group(1), m.group(2)
        kept = []
        for d in body.split(";"):
            if not d.strip(): continue
            if bad_prop.search(d): drop_decl[0] += 1; continue
            kept.append(d.strip())
        if not kept: return ""
        return head + "{" + "; ".join(kept) + "}"
    css = re.sub(r"([^{}]+)\{([^{}]*)\}", decl_rep, css)
    if drop_decl[0]: notes.append("drop unsupported declarations x%d" % drop_decl[0])

    return css, notes


# ---------------------------------------------------------------------------
# 状态差异
# ---------------------------------------------------------------------------
def build_state_data(page):
    base_state = page.get("base_state", "default")
    base_doc, _ = load_doc("mp", page["route"], base_state)
    base_body = body_of(base_doc, "mp")
    base_nodes = flatten(base_body)
    eids = eid_map_for(base_nodes)
    base_sty = {eids[id(n)]: clean_style(n.attrs.get("style") or "") for n in base_nodes}
    states = {}
    frags_after, frags_before = {}, {}
    dyn = set()
    rects = {base_state: {eids[id(n)]: list(n.rect_tuple()) for n in base_nodes}}

    def key(n):
        if n.tag == "#text":
            return ("#text", (n.text or "").strip())
        return (n.tag, (n.cls or "").split()[0] if n.cls else "")

    virtual = page.get("virtual_states") or {}
    for st in page["states"]:
        if st in virtual:
            # V17：虚拟状态（真实滚动等）不采用采集差异，运行期由交互实现
            states[st] = {"overrides": {}, "nodes": len(base_nodes), "textValue": ""}
            rects[st] = {k: list(v) for k, v in rects[base_state].items()}
            continue
        doc, _ = load_doc("mp", page["route"], st)
        cur_body = body_of(doc, "mp")
        cur = flatten(cur_body)
        ov, hidden = {}, []

        def pair(a, b):
            if a.tag != b.tag:
                return
            if a.tag == "#text":
                if (a.text or "").strip() != (b.text or "").strip():
                    pe = eids.get(id(a.parent)) if a.parent is not None else None
                    if pe:
                        mixed = "".join(x.text or "" for x in b.parent.children
                                        if x.tag == "#text").strip()
                        if mixed:
                            ov.setdefault(pe, {})["text"] = mixed
                            dyn.add(pe)
                return
            eid = eids.get(id(a))
            if eid is not None:
                rects.setdefault(st, {})[eid] = list(b.rect_tuple())
                d = {}
                if (a.cls or "") != (b.cls or ""):
                    d["cls"] = b.cls
                if (a.attrs.get("style") or "") != (b.attrs.get("style") or ""):
                    cs = clean_style(b.attrs.get("style") or "")
                    if cs != base_sty.get(eid, ""):
                        d["style"] = cs
                ta, tb = (a.text or "").strip(), (b.text or "").strip()
                if ta != tb:
                    d["text"] = tb
                sa, sb = a.attrs.get("src"), b.attrs.get("src")
                if sa and sb and sa != sb:
                    d["src"] = sb
                if d:
                    ov[eid] = d
                    dyn.add(eid)
            walk(a, b)

        def walk(bn, cn):
            bch, cch = bn.children, cn.children
            sm = SequenceMatcher(None, [key(x) for x in bch], [key(x) for x in cch],
                                 autojunk=False)
            for op, i1, i2, j1, j2 in sm.get_opcodes():
                if op == "equal" or (op == "replace" and (i2 - i1) == (j2 - j1)):
                    for a, b in zip(bch[i1:i2], cch[j1:j2]):
                        pair(a, b)
                    continue
                if op in ("insert", "replace"):
                    tops = [x for x in cch[j1:j2] if x.tag != "#text"]
                    if tops:
                        anchor = None
                        for k in range(j1 - 1, -1, -1):
                            if bch[k].tag != "#text" and id(bch[k]) in eids:
                                anchor = eids[id(bch[k])]
                                break
                        if anchor:
                            frags_after.setdefault(anchor, []).append((st, tops))
                        else:
                            pe = eids.get(id(bn))
                            if pe:
                                frags_before.setdefault(pe, []).append((st, tops))
                    if op == "replace":
                        for a in bch[i1:i2]:
                            if a.tag != "#text" and id(a) in eids:
                                hidden.append(eids[id(a)])
                    continue
                if op == "delete":
                    for a in bch[i1:i2]:
                        if a.tag != "#text" and id(a) in eids:
                            hidden.append(eids[id(a)])

        if st != base_state:
            walk(base_body, cur_body)
            for eid in sorted(set(hidden)):
                d = ov.setdefault(eid, {})
                d["style"] = _with_display_none(d.get("style", base_sty.get(eid, "")))
                dyn.add(eid)

        # textarea 当前值：只接受与页面字数统计一致的那份宿主镜像
        text_value = ""
        count_declared = None
        for n in cur:
            if "nums" in (n.cls or ""):
                m2 = re.match(r"\s*(\d+)\s*/\s*[\d,]+", n.text or "")
                if m2:
                    count_declared = int(m2.group(1))
        for n in cur:
            if n.tag == "wx-textarea":
                for t in n.walk():
                    if t is not n and "compute" in (t.cls or ""):
                        cand = (t.text or "").strip()
                        if count_declared is None or len(cand) == count_declared:
                            text_value = cand
                        break
                break
        states[st] = {"overrides": ov, "nodes": len(cur), "textValue": text_value}
        for eid in set(hidden):
            rects.setdefault(st, {})[eid] = [0.0, 0.0, 0.0, 0.0]
    return base_nodes, eids, states, dyn, (frags_after, frags_before), rects


# ---------------------------------------------------------------------------
# 交互注入（全部标注 推断：采集只记录 DOM，不记录事件绑定）
# ---------------------------------------------------------------------------
def plan_inject(page, base_nodes, eids, base_body):
    """按采集到的 class / 文本推断点击目标，注入 bindtap / url。"""
    nav, cards, backs = [], [], []
    tab_nodes = [n for n in base_nodes if has_cls(n, "bottom-tabbar")]
    for bar in tab_nodes:
        for n in bar.walk():
            if n is bar:
                continue
            if has_cls(n, "item"):
                label = first_text(n)
                route = TAB_ROUTES.get(label)
                if route:
                    _INJECT.setdefault(eids[id(n)], []).extend(
                        ['hover-class="none"', 'bindtap="goTab"', f'data-to="{route}"'])
    for n in base_nodes:
        if has_cls(n, "back-to") or has_cls(n, "back") or has_cls(n, "nav-back"):
            _INJECT.setdefault(eids[id(n)], []).extend(
                ['hover-class="none"', 'bindtap="goBack"'])
            backs.append(eids[id(n)])
    # 通用导航：整块文本恰好等于已知入口名的小行（避免给大容器挂点击）
    # 同一入口常有嵌套节点文本都等于入口名：只绑定最内层候选，避免冒泡重复导航。
    _cand = []
    for n in base_nodes:
        if n.tag not in ("wx-view", "wx-navigator") or id(n) not in eids:
            continue
        if len((n.cls or "").split()) > 5:
            continue
        t = first_text(n)
        if (t in GLOBAL_ROUTES and len(t) <= 6) or (page.get("state_taps") or {}).get(t):
            _cand.append((n, t))
    _cand_ids = {id(n) for n, _ in _cand}
    for n, t in _cand:
        if any(id(c) in _cand_ids for c in n.walk() if c is not n):
            continue
        if t in GLOBAL_ROUTES and len(t) <= 6:
            _INJECT.setdefault(eids[id(n)], []).extend(
                ['hover-class="none"', 'bindtap="goPage"', f'data-to="{GLOBAL_ROUTES[t]}"'])
        # V17：文本 → 页内状态切换（弹窗等，不为弹窗单独建页面）
        st_tok = (page.get("state_taps") or {}).get(t)
        if st_tok:
            _INJECT.setdefault(eids[id(n)], []).extend(
                ['hover-class="none"', 'bindtap="onTap"', f'data-tap="{st_tok}"'])
    # V17：整卡入口（如「一键解析视频」卡片：内含标题+副标题，精确文本匹配不到）
    for kw, to in CARD_ROUTES.items():
        for n in base_nodes:
            if n.tag not in ("wx-view",) or id(n) not in eids:
                continue
            if not has_cls(n, "card-p") or "goPage" in " ".join(_INJECT.get(eids[id(n)], [])):
                continue
            txt = "".join((x.text or "") for x in n.walk())
            if kw in txt:
                _INJECT.setdefault(eids[id(n)], []).extend(
                    ['hover-class="none"', 'bindtap="goPage"', f'data-to="{to}"'])
    # V17：发音人卡片 → 详情（data-name 传递，自定义方法 onSpeaker 打开详情态）
    if page.get("speaker_tap"):
        for n in base_nodes:
            if id(n) in eids and has_cls(n, "speaker-list"):
                name = ""
                for x in n.walk():
                    if has_cls(x, "h5-h3") or has_cls(x, "item-name") or has_cls(x, "name"):
                        name = first_text(x)
                        break
                _INJECT.setdefault(eids[id(n)], []).extend(
                    ['hover-class="none"', 'bindtap="onSpeaker"', f'data-name="{name}"'])
    if page.get("filter_cards"):
        token = page["filter_cards"]
        for n in base_nodes:
            if has_cls(n, token):
                name = ""
                for x in n.walk():
                    if has_cls(x, "h5-h3") or has_cls(x, "item-name") or has_cls(x, "name"):
                        name = first_text(x)
                        break
                if not name:
                    name = first_text(n)[:20]
                cards.append({"eid": eids[id(n)], "name": name})
    return {"tab": sum(1 for v in _INJECT.values() if any(a.startswith("bindtap=\"goTab") for a in v)),
            "back": len(backs), "cards": cards}


# ---------------------------------------------------------------------------
# 页面 JS（状态切换 + 已知交互；绑定标注 推断）
# ---------------------------------------------------------------------------
JS_TEMPLATE = r"""// 由 tools/build_mp.py 生成：状态切换 + 本地交互（事件绑定均为「推断」，采集只记录 DOM）
// 证据：live_capture/pages/%(cap)s/<state>/
// 小程序运行时不能 require JSON：状态数据由 build_mp.py 生成到 data.js
const DATA = require('./data.js')
const BASELINE = DATA.baseline
const STATES = DATA.states
const CARDS = DATA.cards

function clone(o) { return JSON.parse(JSON.stringify(o)) }

Page({
  data: {
    cls: clone(BASELINE.cls),
    sty: clone(BASELINE.sty),
    txt: clone(BASELINE.txt),
    src: clone(BASELINE.src),
    state: 'default',
    text: '',
    count: 0,
    q: '',
    tabIndex: %(tab_index)d,
    scrollTopVal: 0,
    curScrollTop: 0,
    busy: false,
  },

  onLoad(query) {
    const want = (query && query.state) || 'default'
    this.applyState(STATES[want] ? want : 'default')
    if (this.onCustomLoad) this.onCustomLoad(query || {})
  },

  /** 真实滚动事件：只记录当前 scrollTop（不改绑定值，避免抖动） */
  onPageScroll(e) {
    const top = (e && e.detail && e.detail.scrollTop) || 0
    this.setData({ curScrollTop: Math.round(top) })
    if (this.onCustomScroll) this.onCustomScroll(top)
  },

  /** 真实滚动诊断：读取 scroll-view 的 scrollTop/scrollHeight/clientHeight/overflow/transform */
  measureScroll() {
    return new Promise((resolve) => {
      const q = wx.createSelectorQuery().in(this)
      q.select('.page-scroll').fields({
        rect: true, size: true, scrollOffset: true,
        computedStyle: ['overflow', 'overflowY', 'transform'],
      }, (r) => resolve(r || null)).exec()
      setTimeout(() => { try { resolve(null) } catch (e) {} }, 1500)
    })
  },

  /** 以采集到的差异还原某个状态（证据：live_capture/.../<state>） */
  applyState(name) {
    const st = STATES[name]
    if (!st) return false
    const cls = clone(BASELINE.cls)
    const sty = clone(BASELINE.sty)
    const txt = clone(BASELINE.txt)
    const src = clone(BASELINE.src)
    let text = st.textValue || ''
    for (const eid of Object.keys(st.overrides)) {
      const o = st.overrides[eid]
      if (o.cls !== undefined) cls[eid] = o.cls
      if (o.style !== undefined) sty[eid] = o.style
      if (o.src !== undefined) src[eid] = o.src
      if (o.text !== undefined) {
        if (eid === BASELINE.textEid) text = o.text
        else if (txt[eid] !== undefined) txt[eid] = o.text
      }
    }
    this.setData({ cls, sty, txt, src, text, count: text.length, state: name })
    if (this.afterApplyState) this.afterApplyState(name)
    return true
  },

  /** 输入（推断：原页面在 textarea 上绑定 input） */
  onInput(e) {
    const v = (e.detail && e.detail.value) || ''
    this.setData({ text: v, count: v.length })
  },

  /** 搜索（推断）：按卡片名称本地过滤，不发网络请求（V17：业务页可接管 onSearchBusiness） */
  onSearch(e) {
    if (this.onSearchBusiness) return this.onSearchBusiness(e)
    const q = ((e.detail && e.detail.value) || '').trim()
    const sty = clone(this.data.sty)
    const hit = []
    for (const c of CARDS) {
      const ok = !q || (c.name || '').indexOf(q) >= 0
      if (ok) hit.push(c.name)
      sty[c.eid] = ok ? (BASELINE.sty[c.eid] || '') : 'display: none'
    }
    this.setData({ q, sty, searchHits: hit.length })
  },

  /** 粘贴（推断；只读剪贴板，不写云端） */
  onPaste() {
    wx.getClipboardData({ success: (r) => this.onInput({ detail: { value: r.data || '' } }) })
  },

  /** 清空（推断；只清本地，不写云端） */
  onClear() {
    this.setData({ text: '', count: 0 })
  },

  /** 生成配音：会真实产生订单与扣费，重建工程不触发（采集约束） */
  onCompose() {
    wx.showToast({ title: '重建工程不发起合成', icon: 'none' })
  },

  /** 底部自定义 tabBar（推断：item 文本 → 路由） */
  goTab(e) {
    const to = e.currentTarget.dataset.to
    if (!to) return
    wx.reLaunch({ url: '/' + to })
  },

  goBack() {
    if (getCurrentPages().length > 1) wx.navigateBack()
    else wx.reLaunch({ url: '/pkg-tool/tool/tool' })
  },

  goPage(e) {
    const to = e.currentTarget.dataset.to
    if (to) wx.navigateTo({ url: '/' + to })
  },

  /**
   * 原生验收辅助：用官方 SelectorQuery 取全部节点的矩形与 display。
   * 只读、不改页面数据；返回 [{eid,cls,x,y,w,h,display}]（视口坐标，与采集 data-rect 同口径）。
   */
  measureAll() {
    return new Promise((resolve) => {
      const q = wx.createSelectorQuery().in(this)
      // 统一 .mn class 一次选中全部业务节点；dataset.eid 作锚点
      q.selectAll('.mn')
        .fields({ rect: true, dataset: true, computedStyle: ['display'] }, (res) => {
          resolve((res || []).map((r) => ({
            eid: (r.dataset && r.dataset.eid) || '',
            x: Math.round(r.left * 100) / 100,
            y: Math.round(r.top * 100) / 100,
            w: Math.round(r.width * 100) / 100,
            h: Math.round(r.height * 100) / 100,
            display: (r.display || '').trim(),
          })))
        })
        .exec()
    })
  },

  /** 页面内点按分发（data-tap 由 build_mp.py 注入，见 build_meta.json 的 tapMap） */
  onTap(e) {
    const t = e.currentTarget.dataset.tap
    const m = %(tap_map)s
    if (!t) return
    if (this.handleCustomTap && this.handleCustomTap(t, e)) return
    if (m[t] && m[t].state) { this.applyState(m[t].state); return }
    if (t === 'toast') { wx.showToast({ title: (m.toast && m.toast.text) || '重建工程仅本地演示', icon: 'none' }); return }
  },
})
"""


def page_js(page, baseline, states, tab_index=0, extra=None):
    tap_map = {}
    for token, spec in (page.get("taps") or {}).items():
        tap_map[token] = spec
    js = JS_TEMPLATE % {
        "cap": page["cap"],
        "tab_index": tab_index,
        "tap_map": json.dumps(tap_map, ensure_ascii=False),
    }
    cj = page.get("custom_js")
    if isinstance(cj, str):
        p = os.path.join(ROOT, "custom", cj)
        if os.path.exists(p):
            methods = open(p, encoding="utf-8").read().rstrip()
            idx = js.rstrip().rfind("})")
            js = ("// V20：集中环境配置（由 tools/build_env.py 生成 env.js；custom 片段通过 env.* 读取地址，不含任何硬编码主机）\n"
                  "const env = require('../../env.js')\n"
                  + js.rstrip()[:idx] + "\n  // ---- V17 业务交互（本地 Mock；文件 custom/" + cj + "）----\n" + methods + "\n})\n")
    return js


# ---------------------------------------------------------------------------
# 单页构建
# ---------------------------------------------------------------------------
def build_page(page, idx):
    global _INJECT, _FRAG_AFTER, _FRAG_BEFORE, _SRC_DYN
    _INJECT, _FRAG_AFTER, _FRAG_BEFORE = {}, {}, {}
    _SRC_DYN = set()
    _EMITTED.clear()
    missing: list = []

    base_state = page.get("base_state", "default")
    base_doc, _ = load_doc("mp", page["route"], base_state)
    base_body = body_of(base_doc, "mp")
    base_nodes, eids, states, dyn, frags, rects = build_state_data(page)
    _FRAG_AFTER.update(frags[0])
    _FRAG_BEFORE.update(frags[1])

    plan = plan_inject(page, base_nodes, eids, base_body)

    outdir = os.path.join(OUT, "pages", page["id"])
    os.makedirs(outdir, exist_ok=True)

    # txt 动态集合
    txt_dyn = set()
    for st, v in states.items():
        for eid, o in v["overrides"].items():
            if "text" in o:
                txt_dyn.add(eid)
    text_eid = None
    for n in base_nodes:
        if n.tag == "wx-textarea":
            text_eid = eids[id(n)]
    if text_eid:
        txt_dyn.discard(text_eid)

    # src 覆盖
    for st, v in states.items():
        for eid, o in v["overrides"].items():
            if "src" in o:
                _SRC_DYN.add(eid)
                o["src"] = resolve_src(o["src"], idx, missing)
    src_map = {}
    for n in base_nodes:
        eid = eids[id(n)]
        if eid in _SRC_DYN and n.attrs.get("src"):
            src_map[eid] = resolve_src(n.attrs["src"], idx, missing)

    # 有交互的页面：卡片 style 需要可写（搜索过滤）
    for c in plan["cards"]:
        dyn.add(c["eid"])

    # ---- WXML ----
    wxml = ('<!-- 由 tools/build_mp.py 从 live_capture 证据机械生成，请勿手改。\n'
            f'     页面：{page["route"]}（416 版本，状态 {len(page["states"])} 个）\n'
            '     证据等级：机械恢复（节点层级/class/文本/资源引用来自运行时 DOM）。\n'
            '     wx-image / wx-textarea / wx-swiper / wx-scroll-view 的宿主内部实现已剔除或透明展开。 -->\n')
    if page.get("scrollable"):
        # V17 P1-1：真实滚动容器（scroll-view，真实 scrollTop/scrollHeight，不用 transform 假滚动）
        wxml += ('<scroll-view scroll-y class="page-root page-scroll" id="pageScroll" '
                 'scroll-top="{{scrollTopVal}}" bindscroll="onPageScroll" '
                 'enhanced="{{true}}" show-scrollbar="{{false}}" style="height:100vh">\n')
    else:
        wxml += '<view class="page-root">\n'
    roots = [c for c in base_body.children if c.tag != "#text"]
    for root in roots:
        wxml += wxml_for(root, eids, idx, missing, dyn, 1, txt_dyn, page)
    if isinstance(page.get("custom_wxml"), str):
        p = os.path.join(ROOT, "custom", page["custom_wxml"])
        if os.path.exists(p):
            wxml += open(p, encoding="utf-8").read()
    wxml += "</scroll-view>\n" if page.get("scrollable") else "</view>\n"
    open(os.path.join(outdir, page["id"] + ".wxml"), "w", encoding="utf-8").write(anonymize(wxml))

    # ---- WXSS ----
    css_path = os.path.join(CAP, "pages", page["cap"], page.get("base_state", "default"),
                            "styles.css")
    raw_css = open(css_path, encoding="utf-8").read()
    css, dropped = wxss_from_css(raw_css)

    font_map = font_mirror(raw_css)
    css = re.sub(r"url\(([^)]*)\)",
                 lambda m: m.group(0) if (m.group(1).strip().strip("'\"") in font_map
                                          or m.group(1).strip().startswith("data:"))
                 else "url(%s)" % resolve_src(m.group(1).strip().strip("'\""), idx, missing),
                 css)
    header = ("/* 由 tools/build_mp.py 生成：取自 416 版本 CSSOM（%d 条规则），"
              "%d 条框架内部规则已剔除；wx-* 宿主标签已还原为 WXML 组件名。\n"
              "   px 保持采集值：采集视口 414×781。 */\n"
              % (len(re.findall(r"([^{}]+)\{([^{}]*)\}", raw_css)), dropped))
    # 完整 CSS 单独落盘，供浏览器垫片渲染（垫片不做 1:1 原生编译，可用全部浏览器语法）。
    # V19：落在 miniprogram 之外的 mp_evidence/（测试证据），不再打进小程序包体。
    evid_dir = os.path.join(EVID, page["id"])
    os.makedirs(evid_dir, exist_ok=True)
    full_css_path = os.path.join(evid_dir, page["id"] + ".full.css")
    open(full_css_path, "w", encoding="utf-8").write(header + css)
    # 小程序产物用微信兼容子集：剔除 @supports/:root/var() 等会令编译器报错的语法
    wxss_css, compat_notes = wxss_wechat_safe(css)
    wxss = header.replace("*/", "微信兼容过滤：%s。 */\n" % ("; ".join(compat_notes) or "无需过滤")) + wxss_css
    # V17：页面业务交互附加样式（custom/<file>，原创设计）
    cc = page.get("custom_css")
    if isinstance(cc, str):
        p = os.path.join(ROOT, "custom", cc)
        if os.path.exists(p):
            extra_css = "\n/* ---- V17 业务交互附加样式（custom/%s） ---- */\n" % cc + open(p, encoding="utf-8").read()
            wxss += extra_css
            open(full_css_path, "a", encoding="utf-8").write(extra_css)
    open(os.path.join(outdir, page["id"] + ".wxss"), "w", encoding="utf-8").write(wxss)

    # ---- 状态数据 ----
    cls_map, sty_map = {}, {}
    for n in base_nodes:
        eid = eids[id(n)]
        cls_map[eid] = n.attrs.get("class") or ""
        sty_map[eid] = sanitize_style_urls(n.attrs.get("style") or "", idx, missing)
    txt_map = {eids[id(n)]: text_of(n) for n in base_nodes if eids[id(n)] in txt_dyn}

    for _st, _v in states.items():
        for _eid, _o in (_v.get("overrides") or {}).items():
            if "style" in _o:
                _o["style"] = sanitize_style_urls(_o["style"], idx, missing)

    baseline_obj = {"cls": cls_map, "sty": sty_map, "txt": txt_map, "src": src_map,
                    "textEid": text_eid}
    # 原生可用：单文件 data.js（小程序 require 不支持 .json）
    open(os.path.join(outdir, "data.js"), "w", encoding="utf-8").write(
        anonymize("// 由 tools/build_mp.py 生成：采集状态数据（小程序不能 require JSON，故用 JS 导出）\n"
                  "module.exports = " + json.dumps(
                      {"baseline": baseline_obj, "states": states, "cards": plan["cards"]},
                      ensure_ascii=False) + "\n"))
    # 原生验收基线：每个状态、每个 eid 的证据矩形（视口坐标，与 SelectorQuery 同口径）
    rects = {st: {e: r for e, r in v.items() if e in _EMITTED} for st, v in rects.items()}
    # V20：rects.json / build_meta.json 是验收证据，不是小程序运行时文件 → 写 mp_evidence/<id>/（与包体分离）
    json.dump(rects, open(os.path.join(evid_dir, "rects.json"), "w", encoding="utf-8"),
              ensure_ascii=False)

    # ---- JS / JSON ----
    tab_index = 0
    for i, r in enumerate(TAB_ROUTES.values()):
        if r == page["route"]:
            tab_index = i
    open(os.path.join(outdir, page["id"] + ".js"), "w", encoding="utf-8").write(
        anonymize(page_js(page, None, states, tab_index)))
    # 导航栏：采集视口高度 < 781 的页面在系统导航栏之下（截图就是页面框，不含导航栏），
    # 因此用原生导航栏 + 截图里可见的标题，而不是自定义导航（自定义会少一条导航栏、内容整体上移）。
    cm = {}
    cm_path = os.path.join(CAP, "pages", page["cap"], page.get("base_state", "default"), "metadata.json")
    if os.path.exists(cm_path):
        cm = json.load(open(cm_path, encoding="utf-8"))
    ih = (cm.get("viewport") or {}).get("ih") or 781
    page_json = {"usingComponents": {}, "disableScroll": False}
    if ih < 781 and page.get("nav_title"):
        page_json["navigationStyle"] = "default"
        page_json["navigationBarTitleText"] = page["nav_title"]
        page_json["navigationBarBackgroundColor"] = "#ffffff"
        page_json["navigationBarTextStyle"] = "black"
    else:
        page_json["navigationStyle"] = "custom"
    open(os.path.join(outdir, page["id"] + ".json"), "w", encoding="utf-8").write(
        json.dumps(page_json, ensure_ascii=False, indent=1))

    # ---- 资源 ----
    need = set()
    for n in base_nodes:
        for k in ("src", "href"):
            v = n.attrs.get(k)
            if v and not v.startswith("data:"):
                m = re.match(r"/assets/(.+)$", resolve_src(v, idx, missing))
                if m:
                    need.add(m.group(1))
    for v in states.values():
        for o in v["overrides"].values():
            m = re.match(r"/assets/(.+)$", o.get("src") or "")
            if m:
                need.add(m.group(1))
    for store in (_FRAG_AFTER, _FRAG_BEFORE):
        for items in store.values():
            for _st, tops in items:
                for top in tops:
                    for n in top.walk():
                        v = n.attrs.get("src") or ""
                        if v and not v.startswith("data:"):
                            m = re.match(r"/assets/(.+)$", resolve_src(v, idx, missing))
                            if m:
                                need.add(m.group(1))
    copied = 0
    for f in need:
        src = os.path.join(CAP, "assets", f)
        dst = os.path.join(OUT, "assets", f)
        if os.path.exists(src) and not os.path.exists(dst):
            shutil.copy2(src, dst)
            copied += 1

    # WXSS 的本地图片改 data URI：小程序 WXSS 不支持引用包内文件（官方限制），
    # 保留 /assets/ 会让背景图在真机/模拟器上静默失效。>192KB 的不内联，如实记录。
    wxss_path = os.path.join(outdir, page["id"] + ".wxss")
    wxss_txt = open(wxss_path, encoding="utf-8").read()
    inlined, too_big = [], []

    def _inline(m):
        f = m.group(2)
        p = os.path.join(CAP, "assets", f)
        if not os.path.exists(p):
            return m.group(0)
        if os.path.getsize(p) > 196608:
            too_big.append(f)
            return m.group(0)
        mime = (mimetypes.guess_type(p)[0] or "application/octet-stream")
        b64 = base64.b64encode(open(p, "rb").read()).decode("ascii")
        inlined.append(f)
        return "url(data:%s;base64,%s)" % (mime, b64)

    wxss_txt = re.sub(r"url\((['\"]?)/assets/([^)'\"]+)\1\)", _inline, wxss_txt)
    open(wxss_path, "w", encoding="utf-8").write(wxss_txt)

    meta = {
        "page": page["route"], "id": page["id"], "title": page["title"], "cap": page["cap"],
        "pkg": page["pkg"], "appVersion": "416", "states": page["states"],
        "compilePath": (page["pkg"] + "/" + page["id"] + "/" + page["id"]) if page["pkg"] != "main" else ("pages/" + page["id"] + "/" + page["id"]),
        "scrollable": bool(page.get("scrollable")),
        "baseNodes": len(base_nodes),
        "dynamicEids": sorted(dyn),
        "cssRulesKept": len(re.findall(r"([^{}]+)\{([^{}]*)\}", css)),
        "cssRulesDroppedHost": dropped,
        "assetsCopied": copied,
        "wxssInlinedAssets": sorted(set(inlined)),
        "wxssTooBigToInline": sorted(set(too_big)),
        "remoteFonts": sorted(font_map.keys()),
        "fontLocalMirror": font_map,
        "missingAssets": sorted(set(missing)),
        "viewportBasis": "414x781 DPR1（采集视口）",
        "stateFragments": {
            st: sum(len(tops) for v in list(_FRAG_AFTER.values()) + list(_FRAG_BEFORE.values())
                    for st2, tops in v if st2 == st)
            for st in page["states"] if st != base_state
        },
        "interaction": {
            "tabbarLinks": plan["tab"],
            "backLinks": plan["back"],
            "filterCards": len(plan["cards"]),
            "evidence": "推断（采集只记录 DOM 与几何，不记录事件绑定）",
        },
        "evidence": "机械恢复（运行时 DOM + CSSOM）",
    }
    os.makedirs(evid_dir, exist_ok=True)
    json.dump(meta, open(os.path.join(evid_dir, "build_meta.json"), "w", encoding="utf-8"),
              ensure_ascii=False, indent=1)
    return meta


_BY_NAME: dict | None = None


def font_mirror(raw_css: str) -> dict:
    global _BY_NAME
    if _BY_NAME is None:
        _BY_NAME = {}
        v14_path = os.path.join(CAP, "assets", "index_v14.json")
        if os.path.exists(v14_path):
            v14 = json.load(open(v14_path, encoding="utf-8"))
            for ent in (v14.get("supplementCssUrls") or []) + (v14.get("supplement") or []) \
                    + (v14.get("supplementRelative") or []):
                fn = os.path.basename(ent.get("url", ""))
                if fn.endswith((".woff2", ".woff", ".otf", ".ttf")):
                    _BY_NAME[fn] = ent.get("file")
    out = {}
    for m in re.finditer(r"@font-face\s*\{([^}]*)\}", raw_css):
        for um in re.finditer(r"url\(\s*(['\"]?)([^)'\"]+)\1\s*\)", m.group(1)):
            u = um.group(2)
            if u.startswith("data:"):
                continue
            fn = _BY_NAME.get(os.path.basename(u))
            if fn and os.path.exists(os.path.join(CAP, "assets", fn)):
                out[u] = "/assets/" + fn
    return out


# ---------------------------------------------------------------------------
# 主流程
# ---------------------------------------------------------------------------
def _base64_top_rules(text):
    """V19：扫描 WXSS 顶层规则，返回声明体含 base64 的规则 [(start, end, sel_norm, body)]。

    start/end 为原文切片位置（选择器起点到右花括号）；嵌套在 @media 等块内的规则不处理（当前采集产物无此情况）。
    """
    out = []
    i, n, depth = 0, len(text), 0
    seg_start = 0
    cur_sel = ""
    body_start = 0
    in_comment = False
    while i < n:
        if in_comment:
            if text.startswith("*/", i):
                in_comment = False
                i += 2
                continue
            i += 1
            continue
        if text.startswith("/*", i):
            in_comment = True
            i += 2
            continue
        c = text[i]
        if c == "{":
            if depth == 0:
                cur_sel = text[seg_start:i]
                body_start = i + 1
            depth += 1
        elif c == "}":
            depth -= 1
            if depth == 0:
                body = text[body_start:i]
                sel = " ".join(cur_sel.split())
                if "base64" in body and "{" not in body and sel and not sel.startswith("@"):
                    lead = len(cur_sel) - len(cur_sel.lstrip())
                    sel_start = seg_start + lead
                    out.append((sel_start, i + 1, sel, body))
                seg_start = i + 1
        elif c == ";" and depth == 0:
            seg_start = i + 1
        i += 1
    return out


def dedupe_shared_wxss():
    """V19：把跨页重复的 base64 内联样式规则抽到公共 WXSS，由各页 @import 复用。

    背景：小程序 WXSS 不支持引用包内本地图片，采集页 CSS 将背景图内联为 data URI；
    8 个采集页共用同一批宿主/弹窗样式，同一批 base64 被重复复制（393 处 → 61 个唯一 payload）。
    本函数只抽取「多个页面完全相同（选择器 + 声明体）」的规则（实测 59 条，均位于各页顶部宿主样式区，
    同选择器无 background 覆盖冲突），写入 common/wxss-inline-shared.wxss，各页删除重复副本并 @import。
    同时清理历史遗留的 *.full.css（已迁至 mp_evidence/）。
    """
    import posixpath
    shared_rel = "common/wxss-inline-shared.wxss"
    shared_path = os.path.join(OUT, "common", "wxss-inline-shared.wxss")
    os.makedirs(os.path.dirname(shared_path), exist_ok=True)

    # V20：每次都从各页 WXSS 重新抽取；公共文件自身不参与扫描（否则会把自身规则删空并 @import 自己）
    if os.path.exists(shared_path):
        os.remove(shared_path)
    pages = []
    for r, ds, fs in os.walk(OUT):
        rel_dir = os.path.relpath(r, OUT).replace("\\", "/")
        if rel_dir == "common" or rel_dir.startswith("common/"):
            continue
        for f in sorted(fs):
            if f.endswith(".wxss") and f != "app.wxss":
                p = os.path.join(r, f)
                rel = os.path.relpath(p, OUT).replace("\\", "/")
                pages.append((rel, p))
    pages.sort()

    page_rules = {}
    key_pages = {}
    for rel, p in pages:
        s = open(p, encoding="utf-8").read()
        rules = _base64_top_rules(s)
        page_rules[rel] = (s, rules)
        for _, _, sel, body in rules:
            key_pages.setdefault((sel, body), set()).add(rel)

    shared_keys = [k for k, v in key_pages.items() if len(v) > 1]
    if not shared_keys:
        return {"sharedRules": 0}
    # 稳定顺序：按首次出现（页面排序 + 页内顺序）
    order = []
    seen = set()
    for rel, _ in pages:
        for _, _, sel, body in page_rules[rel][1]:
            k = (sel, body)
            if k in key_pages and len(key_pages[k]) > 1 and k not in seen:
                seen.add(k)
                order.append(k)

    header = (
        "/* V19 共享内联样式：由 tools/build_mp.py 自动抽取自各页 WXSS 中跨页完全相同的 base64 内联规则。\n"
        "   小程序 WXSS 无法引用包内本地图片，背景图只能内联；这里仅做去重（规则内容逐字节不变）。 */\n"
    )
    shared_txt = header + "\n".join(sel + "{" + body + "}" for sel, body in order) + "\n"
    open(shared_path, "w", encoding="utf-8").write(shared_txt)

    removed_chars = 0
    removed_occ = 0
    report = {}
    for rel, p in pages:
        s, rules = page_rules[rel]
        shared_set = set(order)
        spans = [(a, b) for a, b, sel, body in rules if (sel, body) in shared_set]
        if not spans:
            continue
        before = len(s)
        for a, b in sorted(spans, reverse=True):
            removed_chars += len(s[a:b])
            removed_occ += 1
            s = s[:a] + s[b:]
        # 清理删除后可能留下的多余空行
        s = re.sub(r"\n{3,}", "\n\n", s)
        rel_import = posixpath.relpath(shared_rel, posixpath.dirname(rel))
        s = '@import "%s";\n' % rel_import + s
        open(p, "w", encoding="utf-8").write(s)
        report[rel] = {"removedRules": len(spans), "bytesBefore": before, "bytesAfter": len(s)}
        # 同步 build_meta 的统计字段
        meta_path = os.path.join(EVID, os.path.basename(os.path.dirname(p)), "build_meta.json")
        if os.path.exists(meta_path):
            try:
                meta = json.load(open(meta_path, encoding="utf-8"))
                meta["wxssInlineDedup"] = {"sharedRulesRemoved": len(spans), "sharedFile": shared_rel}
                json.dump(meta, open(meta_path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
            except Exception:
                pass

    # 清理遗留的 *.full.css（V19 起迁至 mp_evidence/）
    stale = []
    for r, ds, fs in os.walk(OUT):
        for f in fs:
            if f.endswith(".full.css"):
                os.remove(os.path.join(r, f))
                stale.append(os.path.relpath(os.path.join(r, f), OUT))

    print("WXSS 内联去重：共享规则 %d 条 → %s；删除重复规则 %d 处 / %d 字节；清理遗留 full.css %d 个"
          % (len(order), shared_rel, removed_occ, removed_chars, len(stale)))
    return {"sharedRules": len(order), "sharedFile": shared_rel, "sharedBytes": len(shared_txt),
            "removedRules": removed_occ, "removedChars": removed_chars, "pages": report, "removedFullCss": stale}


def main():
    idx = asset_index()
    os.makedirs(os.path.join(OUT, "assets"), exist_ok=True)
    # V20：按 APP_ENV（offline | device-test）注入集中环境配置（env/<name>.json → env.js / env.json）
    ENV = build_env.load()
    build_env.write_mp(ENV, OUT)
    print("环境：%s（%s）configured=%s apiBase=%r webviewBase=%r urlCheck=%s" % (
        ENV["label"], ENV["mode"], ENV["configured"], ENV["apiBase"], ENV["webviewBase"], ENV["urlCheck"]))
    if not ENV["configured"]:
        print("  [受阻模式] " + ENV["blockedReason"])
    metas = []
    for page in PAGES:
        m = build_page(page, idx)
        metas.append(m)
        print(f'{page["id"]:14s} 状态{len(page["states"])} 节点{m["baseNodes"]:5d} '
              f'动态{m["dynamicEids"].__len__():4d} 规则{m["cssRulesKept"]:5d} '
              f'资源{m["assetsCopied"]:3d} 缺失{len(m["missingAssets"]):2d} '
              f'交互(卡片{m["interaction"]["filterCards"]},返回{m["interaction"]["backLinks"]})')

    # ---- app 级：主包 = 配音编辑器，其余每页一个分包（主包 2MB 限制） ----
    main_page = next(p for p in PAGES if p["pkg"] == "main")
    app = {
        "pages": ["pages/%s/%s" % (main_page["id"], main_page["id"])],
        "subpackages": [],
        "window": {"navigationStyle": "custom", "backgroundColor": "#f6f6fa",
                   "backgroundTextStyle": "dark"},
        "sitemapLocation": "sitemap.json",
    }
    for p in PAGES:
        if p["pkg"] == "main":
            continue
        src = os.path.join(OUT, "pages", p["id"])
        dst = os.path.join(OUT, p["pkg"], p["id"])
        os.makedirs(dst, exist_ok=True)
        for f in os.listdir(src):
            shutil.copy2(os.path.join(src, f), os.path.join(dst, f))
        shutil.rmtree(src)
        sp = next((x for x in app["subpackages"] if x["root"] == p["pkg"]), None)
        if sp is None:
            sp = {"root": p["pkg"], "pages": []}
            app["subpackages"].append(sp)
        page_rel = "%s/%s" % (p["id"], p["id"])
        if page_rel not in sp["pages"]:
            sp["pages"].append(page_rel)

    def _ensure_sp(root, page_rel):
        sp = next((x for x in app["subpackages"] if x["root"] == root), None)
        if sp is None:
            sp = {"root": root, "pages": []}
            app["subpackages"].append(sp)
        if page_rel not in sp["pages"]:
            sp["pages"].append(page_rel)

    # V17 自建功能页（原创设计 + 本地 Mock）：从 custom_pages/<dir> 复制到分包并注册
    for cp in CUSTOM_PAGES:
        cdir = os.path.join(ROOT, "custom_pages", cp["dir"])
        if not os.path.isdir(cdir):
            continue
        dst = os.path.join(OUT, cp["pkg"], cp["id"])
        os.makedirs(dst, exist_ok=True)
        for f in os.listdir(cdir):
            shutil.copy2(os.path.join(cdir, f), os.path.join(dst, f))
        _ensure_sp(cp["pkg"], "%s/%s" % (cp["id"], cp["id"]))

    # V16 P0-5：把高阶版 H5 集成页注册进 pkg-audition 分包（若源码存在）。
    # 集成页不是采集产物，由 tools/build_integration.py 生成，regen 时保留。
    integ_src = os.path.join(ROOT, "integration", "integrated")
    if os.path.isdir(integ_src):
        dst = os.path.join(OUT, "pkg-audition", "integrated")
        os.makedirs(dst, exist_ok=True)
        for f in os.listdir(integ_src):
            shutil.copy2(os.path.join(integ_src, f), os.path.join(dst, f))
        _ensure_sp("pkg-audition", "integrated/integrated")
    json.dump(app, open(os.path.join(OUT, "app.json"), "w", encoding="utf-8"),
              ensure_ascii=False, indent=1)

    open(os.path.join(OUT, "app.js"), "w", encoding="utf-8").write(
        "// 重建工程入口（V20）：全部已采集页面 + 自建功能页，见 app.json 的 pages / subpackages\n"
        "// 环境地址统一来自 env.js（tools/build_env.py 生成），不在业务代码中硬编码主机\n"
        "const env = require('./env.js')\n"
        "App({ globalData: { rebuilt: 'v20', appVersion: '416', mockBase: env.apiBase, "
        "webviewBase: env.webviewBase, envMode: env.mode, envConfigured: env.configured } })\n")
    open(os.path.join(OUT, "app.wxss"), "w", encoding="utf-8").write(
        "/* 全局样式保持最小：页面样式全部来自各自 <page>.wxss（采集 CSSOM + V17 附加样式） */\n"
        "page{height:100%;background:#f6f6fa}\n"
        ".page-root{min-height:100%}\n"
        ".page-scroll{height:100vh;width:100%;display:block;overflow-y:auto;-webkit-overflow-scrolling:touch}\n"
        ".webview-mirror{display:block;background:#fff}\n")
    open(os.path.join(OUT, "sitemap.json"), "w", encoding="utf-8").write(
        json.dumps({"rules": [{"action": "disallow", "page": "*"}]}, ensure_ascii=False, indent=1))
    json.dump({
        "description": "Moyin 416 rebuild (V15 all captured pages)",
        "projectname": "moyin-rebuild-416",
        "appid": "wx6b79d2581cd08d33",
        "compileType": "miniprogram",
        "libVersion": "3.0.0",
        "setting": {"urlCheck": bool(ENV["urlCheck"]), "es6": True, "enhance": False, "postcss": False,
                    "minified": False, "bigPackageSizeSupport": True},
        "condition": {},
    }, open(os.path.join(OUT, "project.config.json"), "w", encoding="utf-8"),
        ensure_ascii=False, indent=1)

    # V17：自建功能页 meta（参与原生全量验收；无 rects.json，几何比对在验收脚本中标记 skipped）
    for cp in CUSTOM_PAGES:
        cdir = os.path.join(ROOT, "custom_pages", cp["dir"])
        if not os.path.isdir(cdir):
            continue
        metas.append({
            "page": cp["route"], "id": cp["id"], "title": cp["title"],
            "cap": "custom:" + cp["dir"], "pkg": cp["pkg"], "appVersion": "416",
            "states": cp["states"],
            "compilePath": "%s/%s/%s" % (cp["pkg"], cp["id"], cp["id"]),
            "custom": True, "webview": bool(cp.get("webview")),
            "stateTrigger": cp.get("stateTrigger") or {},
            "baseNodes": 0, "dynamicEids": [],
            "interaction": {"evidence": "V17 自建功能页（原创设计 + 本地 Mock）"},
        })

    json.dump(metas, open(os.path.join(ROOT, "pages.index.json"), "w", encoding="utf-8"),
              ensure_ascii=False, indent=1)
    # V19：包体优化后处理——抽离跨页重复 base64 规则、清理测试产物
    dedupe_info = dedupe_shared_wxss()
    try:
        json.dump(dedupe_info, open(os.path.join(ROOT, "mp_evidence", "wxss_dedupe.json"), "w", encoding="utf-8"),
                  ensure_ascii=False, indent=1)
    except Exception:
        pass
    # V20：把生成产物里所有 /assets/<hash> 引用（WXML/data.js/WXSS）对应的原始资源补齐到 miniprogram/assets，
    # 再由 optimize_assets 统一压缩与归属；避免增量构建时缺资源或残留上次优化文件。
    _ref_rx = re.compile(r"/assets/([0-9a-f]{64}\.[a-z0-9]+)")
    _refs = set()
    for _r, _ds, _fs in os.walk(OUT):
        if os.path.basename(_r) == "assets":
            _ds[:] = []
            continue
        for _f in _fs:
            if _f.endswith((".wxml", ".js", ".json", ".wxss")):
                try:
                    _t = open(os.path.join(_r, _f), encoding="utf-8").read()
                except Exception:
                    continue
                _refs.update(_ref_rx.findall(_t))
    os.makedirs(os.path.join(OUT, "assets"), exist_ok=True)
    _copied = 0
    for _n in sorted(_refs):
        _dst = os.path.join(OUT, "assets", _n)
        _src = os.path.join(CAP, "assets", _n)
        if not os.path.exists(_dst) and os.path.exists(_src):
            shutil.copy2(_src, _dst)
            _copied += 1
    # 未引用到的旧资源（含上次构建的优化产物）先清掉，保证图谱只统计当前引用
    for _f in list(os.listdir(os.path.join(OUT, "assets"))):
        _fp = os.path.join(OUT, "assets", _f)
        if os.path.isfile(_fp) and _f not in _refs:
            os.remove(_fp)
    print("资源同步：当前引用 %d 个 /assets/ 资源，补齐 %d 个" % (len(_refs), _copied))

    # V20：资源治理（缩略图/重编码/分包归属/内联栅格重编码）；未安装 Pillow 时自动跳过并给出提示
    try:
        import optimize_assets
        optimize_assets.run(OUT, EVID)
    except SystemExit:
        raise
    except Exception as _oe:
        print("optimize_assets 跳过：", repr(_oe))
    # V20：清理旧版遗留在包内的验收产物（rects.json / build_meta.json / *.full.css / 备份）——迁移到 mp_evidence 后不得留在包体
    for _r, _ds, _fs in os.walk(OUT):
        for _f in _fs:
            if _f in ("rects.json", "build_meta.json") or _f.endswith((".full.css", ".bak")):
                _p = os.path.join(_r, _f)
                _rel = os.path.relpath(_p, OUT).replace(os.sep, "/")
                os.remove(_p)
                print("   清理包内测试产物/备份:", _rel)
    total_nodes = sum(m["baseNodes"] for m in metas)
    print(f"\n共 {len(metas)} 页 / {sum(len(m['states']) for m in metas)} 状态 / {total_nodes} 节点")


if __name__ == "__main__":
    main()
