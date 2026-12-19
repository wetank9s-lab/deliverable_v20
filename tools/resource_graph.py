#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""V20 资源引用图谱（P0-1）

扫描生成后的小程序工程（miniprogram/），把每个图片资源的：
  文件大小 / 内容哈希(SHA-256) / 像素尺寸 / 引用页面 / 所属分包 /
  实际显示尺寸(CSS px，来自采集 rects.json 的各状态几何) / 是否首屏必需 /
  是否可独立加载 / 资源授权情况
整理为 reports/resource_graph.json（+ .md 摘要）。

同时统计 WXSS 内联 base64 资源（data URI）与测试产物（build_meta.json / rects.json）。
用法：python tools/resource_graph.py [--out reports/resource_graph.json] [--mp miniprogram]
"""
from __future__ import annotations

import argparse
import base64
import collections
import hashlib
import io
import json
import os
import re
import struct
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

AUTH_CAPTURE = {
    "source": "live_capture/assets（V16 用户授权采集，V17 已确认接受采集成果并授权界面复用）",
    "authorized": True,
    "note": "仅用于本工程界面复原、视觉验收与测试；不含真实用户身份凭据或私人数据（产物已匿名化）",
}
AUTH_ORIGINAL = {
    "source": "V17 原创设计（自建 H5 模块 / 空态 SVG）",
    "authorized": True,
    "note": "原创素材，随工程一并交付",
}


def sha256_bytes(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def image_info(b: bytes):
    """返回 (mime, w, h, hasAlpha)；支持 PNG/JPEG/GIF/WEBP；SVG/其他返回 None 尺寸。"""
    if b[:8] == b"\x89PNG\r\n\x1a\n" and len(b) >= 26:
        w, h = struct.unpack(">II", b[16:24])
        ct = b[25]
        return "image/png", w, h, ct in (4, 6)
    if b[:2] == b"\xff\xd8":
        i = 2
        n = len(b)
        while i < n - 9:
            if b[i] != 0xFF:
                i += 1
                continue
            m = b[i + 1]
            if m in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
                h, w = struct.unpack(">HH", b[i + 5:i + 9])
                return "image/jpeg", w, h, False
            if m in (0xD8, 0xD9, 0x01) or 0xD0 <= m <= 0xD7:
                i += 2
                continue
            ln = struct.unpack(">H", b[i + 2:i + 4])[0]
            i += 2 + ln
        return "image/jpeg", None, None, False
    if b[:6] in (b"GIF87a", b"GIF89a"):
        w, h = struct.unpack("<HH", b[6:10])
        return "image/gif", w, h, True
    if b[:4] == b"RIFF" and b[8:12] == b"WEBP":
        try:
            from PIL import Image
            im = Image.open(io.BytesIO(b))
            return "image/webp", im.size[0], im.size[1], ("A" in im.mode) or ("transparency" in im.info)
        except Exception:
            return "image/webp", None, None, None
    if b.lstrip()[:4] == b"<svg" or b"<svg" in b[:200]:
        m = re.search(rb'viewBox="[^"]*?\s([\d.]+)\s([\d.]+)"', b[:400])
        if m:
            return "image/svg+xml", float(m.group(1)), float(m.group(2)), True
        m = re.search(rb'width="([\d.]+)"[^>]*height="([\d.]+)"', b[:400])
        if m:
            return "image/svg+xml", float(m.group(1)), float(m.group(2)), True
        return "image/svg+xml", None, None, True
    return "application/octet-stream", None, None, None


def load_js_module(path: str):
    t = open(path, encoding="utf-8").read()
    i = t.find("{")
    return json.loads(t[i:])


def page_dirs(mp: str):
    pidx = json.load(open(os.path.join(os.path.dirname(mp), "pages.index.json"), encoding="utf-8"))
    out = []
    for p in pidx:
        if p["pkg"] == "main":
            d = os.path.join(mp, "pages", p["id"])
        else:
            d = os.path.join(mp, p["pkg"], p["id"])
        out.append((p, d, p["pkg"]))
    return out


def _iter_asset_files(mp: str):
    """发现 miniprogram/assets 与 miniprogram/pkg-*/assets 下的资源文件。"""
    out = []
    base = os.path.join(mp, "assets")
    if os.path.isdir(base):
        for f in sorted(os.listdir(base)):
            fp = os.path.join(base, f)
            if os.path.isfile(fp):
                out.append(("assets/" + f, fp))
    for d in sorted(os.listdir(mp)):
        ad = os.path.join(mp, d, "assets")
        if d.startswith("pkg-") and os.path.isdir(ad):
            for f in sorted(os.listdir(ad)):
                fp = os.path.join(ad, f)
                if os.path.isfile(fp):
                    out.append((d + "/assets/" + f, fp))
    return out


def build_graph(mp: str, evid: str | None = None):
    evid = evid or os.path.join(os.path.dirname(mp), "mp_evidence")
    files = {}
    for rel_asset, fp in _iter_asset_files(mp):
        f = os.path.basename(rel_asset)
        if f in files:
            continue
        b = open(fp, "rb").read()
        mime, w, h, alpha = image_info(b)
        files[f] = {
            "file": rel_asset,
            "name": f,
            "bytes": len(b),
            "sha256": sha256_bytes(b),
            "mime": mime,
            "width": w,
            "height": h,
            "hasAlpha": alpha,
            "refs": [],
        }
    by_name = {f: files[f] for f in files}
    by_sha = {v["sha256"]: v for v in files.values()}

    pages = page_dirs(mp)
    page_usage = collections.defaultdict(lambda: {"pages": set(), "states": collections.defaultdict(float),
                                                 "maxW": 0.0, "maxH": 0.0, "firstScreen": False, "kinds": set()})
    inline_payloads = collections.defaultdict(lambda: {"files": set(), "selectors": []})

    for p, d, pkg in pages:
        pid = p["id"]
        states = p.get("states") or ["default"]
        base_state = states[0]
        wxml = open(os.path.join(d, pid + ".wxml"), encoding="utf-8").read()
        data_path = os.path.join(d, "data.js")
        data = load_js_module(data_path) if os.path.exists(data_path) else {}
        rects_path = os.path.join(evid, pid, "rects.json")
        if not os.path.exists(rects_path):
            rects_path = os.path.join(d, "rects.json")
        rects = json.load(open(rects_path, encoding="utf-8")) if os.path.exists(rects_path) else {}
        baseline = data.get("baseline") or {}
        sty = baseline.get("sty") or {}
        st_src = baseline.get("src") or {}
        ov_states = data.get("states") or {}

        # 1) <image data-eid="nX" ... src="/assets/f.ext">
        img_eids = collections.defaultdict(set)   # name -> set(eid)
        for m in re.finditer(r"<image\b[^>]*?>", wxml):
            tag = m.group(0)
            em = re.search(r'data-eid="([^"]+)"', tag)
            sm = re.search(r'src="((?:/[a-z0-9-]+)?/assets/([0-9a-f]{64}\.[a-z0-9]+))"', tag)
            if sm:
                nm = sm.group(2)
                if em:
                    img_eids[nm].add(em.group(1))
                else:
                    img_eids[nm].add("")
        # data.js src map (动态 src)
        for eid, v in st_src.items():
            m = re.search(r"/assets/([0-9a-f]{64}\.[a-z0-9]+)$", v or "")
            if m:
                img_eids[m.group(1)].add(eid)
        # 2) inline style background url("/assets/...")
        bg_eids = collections.defaultdict(set)
        sty_by_state = [sty] + [((ov_states.get(s) or {}).get("overrides") or {}) for s in states if s != base_state]
        for st_map in sty_by_state:
            for eid, st in (st_map or {}).items():
                if not st or ("/assets/" not in st and "url(" not in st):
                    continue
                for m in re.finditer(r'/assets/([0-9a-f]{64}\.[a-z0-9]+)', st):
                    bg_eids[m.group(1)].add(eid)

        for nm in set(list(img_eids) + list(bg_eids)):
            if nm not in by_name:
                continue
            ent = by_name[nm]
            u = page_usage[nm]
            u["pages"].add(pid)
            u["pkg"] = pkg
            eids = img_eids.get(nm, set()) | bg_eids.get(nm, set())
            if nm in img_eids:
                u["kinds"].add("image")
            if nm in bg_eids:
                u["kinds"].add("background")
            for st in states:
                rmap = rects.get(st) or {}
                vis = False
                for eid in eids:
                    r = rmap.get(eid)
                    if r and r[2] > 0 and r[3] > 0:
                        vis = True
                        # 记录每个状态下的显示几何（取最大宽高）
                        rec = ent["refs"]
                        rec.append({"page": pid, "pkg": pkg, "state": st, "eid": eid,
                                    "rect": [round(x, 1) for x in r], "kind": "image" if eid in img_eids.get(nm, set()) else "background"})
                        u["maxW"] = max(u["maxW"], r[2])
                        u["maxH"] = max(u["maxH"], r[3])
                        if st == base_state:
                            u["firstScreen"] = True
                        u["states"][st] = max(u["states"][st], r[2], r[3])
                if not vis and st == base_state:
                    pass

        # 3) WXSS inline payloads
        wxss = open(os.path.join(d, pid + ".wxss"), encoding="utf-8").read()
        for m in re.finditer(r'url\(\s*["\']?data:([\w.+-]+/[\w.+-]+);\s*base64,([A-Za-z0-9+/=]+)', wxss):
            try:
                raw = base64.b64decode(m.group(2) + "==")
            except Exception:
                continue
            h = sha256_bytes(raw)
            s = m.start()
            lb = wxss.rfind("{", 0, s)
            sel = ""
            if lb >= 0:
                sel = wxss[max(0, wxss.rfind("}", 0, s) + 1):lb]
                sel = " ".join(sel.split())[-120:]
            ip = inline_payloads[h]
            ip["raw"] = len(raw)
            ip["files"].add(pid)
            ip["mime"] = m.group(1)
            if len(ip["selectors"]) < 4 and sel not in ip["selectors"]:
                ip["selectors"].append(sel)
            if "info" not in ip:
                mi, w, hh, alpha = image_info(raw)
                ip["info"] = {"mime": mi, "width": w, "height": hh, "hasAlpha": alpha}

    # 汇总 graph
    # 计算每个资源的包归属与跨包情况
    owner = {}
    for nm, u in page_usage.items():
        pid2pkg = {p["id"]: pkg2 for p, d, pkg2 in pages}
        pk = sorted({pid2pkg[pg] for pg in u["pages"]})
        files[nm]["pages"] = sorted(u["pages"])
        files[nm]["packages"] = pk
        files[nm]["crossPackage"] = len(pk) > 1
        files[nm]["usedByMain"] = "main" in pk
        files[nm]["maxDisplayW"] = round(u["maxW"], 1)
        files[nm]["maxDisplayH"] = round(u["maxH"], 1)
        files[nm]["statesVisible"] = sorted(u["states"].keys())
        files[nm]["firstScreen"] = bool(u["firstScreen"])
        files[nm]["kinds"] = sorted(u["kinds"])
        # 独立加载：不是主包首屏必需（可放在所属分包 / 非首屏状态按需显示）
        main_first = any(pg == "editor" for pg in u["pages"]) and u["firstScreen"]
        files[nm]["independentLoad"] = not main_first
        # 归属建议：主包页面用 → main；跨分包共享 → main（避免复制）；否则所属分包
        if "main" in pk or len(pk) > 1:
            files[nm]["owner"] = "main"
        else:
            files[nm]["owner"] = pk[0]
        files[nm]["authorization"] = AUTH_CAPTURE

    # 测试产物统计
    artifacts = {}
    for p, d, pkg in pages:
        for fn in ("build_meta.json", "rects.json"):
            fp = os.path.join(d, fn)
            if os.path.exists(fp):
                artifacts[os.path.relpath(fp, mp).replace(os.sep, "/")] = os.path.getsize(fp)

    inline_list = []
    for h, ip in sorted(inline_payloads.items(), key=lambda kv: -kv[1]["raw"]):
        inline_list.append({
            "sha256_12": h[:12], "bytes": ip["raw"], "b64chars": (ip["raw"] + 2) // 3 * 4,
            "mime": ip["mime"], "info": ip.get("info"), "pages": sorted(ip["files"]),
            "selectors": ip["selectors"], "authorization": AUTH_CAPTURE,
        })

    total_assets = sum(v["bytes"] for v in files.values())
    graph = {
        "generatedBy": "tools/resource_graph.py",
        "miniprogram": os.path.relpath(mp, ROOT).replace(os.sep, "/"),
        "summary": {
            "assetFiles": len(files),
            "assetBytes": total_assets,
            "assetMiB": round(total_assets / 1048576, 2),
            "inlinePayloadOccurrences": len(inline_list),
            "inlineRawBytes": sum(x["bytes"] for x in inline_list),
            "inlineB64Chars": sum(x["b64chars"] for x in inline_list),
            "testArtifactFiles": len(artifacts),
            "testArtifactBytes": sum(artifacts.values()),
            "firstScreenAssets": sum(1 for v in files.values() if v.get("firstScreen")),
            "crossPackageAssets": sum(1 for v in files.values() if v.get("crossPackage")),
        },
        "assets": files,
        "inlinePayloads": inline_list,
        "testArtifacts": artifacts,
    }
    return graph


def write_md(graph, path):
    s = graph["summary"]
    rows = sorted(graph["assets"].values(), key=lambda v: -v["bytes"])
    lines = []
    lines.append("# V20 资源引用图谱（自动生成）\n")
    lines.append("- 生成器：`tools/resource_graph.py`（对生成后的 `miniprogram/` 扫描，结合 `pages.index.json` 与各页 `rects.json` 几何）")
    lines.append("- 资源文件：%d 个 / %.2f MiB；首屏必需：%d；跨分包共享：%d" % (s["assetFiles"], s["assetMiB"], s["firstScreenAssets"], s["crossPackageAssets"]))
    lines.append("- WXSS 内联 base64：%d 处 / 原始 %.2f MiB / base64 %.2f MiB" % (
        s["inlinePayloadOccurrences"], s["inlineRawBytes"] / 1048576, s["inlineB64Chars"] / 1048576))
    lines.append("- 测试产物（build_meta.json / rects.json）：%d 个 / %d B（V20 起迁出包体）\n" % (s["testArtifactFiles"], s["testArtifactBytes"]))
    lines.append("| 资源 | 大小(KB) | 像素 | 显示尺寸(414 基准 CSS px) | 页面(状态) | 归属 | 首屏 | 可独立加载 | 授权 |")
    lines.append("|---|---:|---|---|---|---|---|---|---|")
    for v in rows[:60]:
        pages = ", ".join("%s(%s)" % (p, "/".join(v.get("statesVisible") or [])) for p in v.get("pages", []))
        disp = "%s×%s" % (v.get("maxDisplayW"), v.get("maxDisplayH"))
        lines.append("| `%s` | %.1f | %s×%s | %s | %s | %s | %s | %s | 用户授权采集 |" % (
            v["name"][:16], v["bytes"] / 1024, v.get("width"), v.get("height"), disp, pages[:80],
            v.get("owner"), "是" if v.get("firstScreen") else "否", "是" if v.get("independentLoad") else "否"))
    lines.append("\n> 完整数据（含每个状态/eid/矩形、内联 payload、测试产物清单）见 `%s`。" % os.path.relpath(path, os.path.dirname(os.path.dirname(os.path.abspath(__file__)))).replace(os.sep, "/"))
    open(os.path.splitext(path)[0] + ".md" if path.endswith(".json") else path, "w", encoding="utf-8").write("\n".join(lines) + "\n")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--mp", default=os.path.join(ROOT, "miniprogram"))
    ap.add_argument("--out", default=os.path.join(os.path.dirname(ROOT), "reports", "resource_graph.json"))
    ap.add_argument("--markdown", default=None)
    a = ap.parse_args()
    g = build_graph(a.mp)
    os.makedirs(os.path.dirname(a.out), exist_ok=True)
    json.dump(g, open(a.out, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    md = a.markdown or (os.path.join(os.path.dirname(ROOT), "reports", "resource_graph.md"))
    write_md(g, a.out) if not a.markdown else write_md(g, a.markdown)
    print(json.dumps(g["summary"], ensure_ascii=False))


if __name__ == "__main__":
    main()
