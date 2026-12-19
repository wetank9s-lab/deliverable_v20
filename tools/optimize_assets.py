#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""V20 资源治理优化器（P0-1）

在 build_mp.py 生成页面之后运行（也可单独运行），对生成产物做「不降低可用性」的资源优化：
  1. 依据资源引用图谱（tools/resource_graph.py：各页各状态的显示矩形）计算每张图片的实际显示尺寸；
  2. 以固定 DPR=3（与开发者工具验收机型 iPhone 12/13 Pro 一致）为清晰度目标，把 800×800 的
     头像/装饰图等比缩到「显示所需像素」的缩略图，按内容类型重新编码（不透明→JPEG/WebP，带透明→WebP/PNG）；
  3. 不删除任何被引用的图片、不用占位图；隐藏/未显示状态的图片保留原始像素尺寸，仅重编码；
  4. 资源归属：仅被单个分包使用的资源下沉到 `<pkg>/assets/`；主包页面使用或跨分包共享的资源保留在主包 `assets/`
     （不复制共享资源）；
  5. WXSS / WXML / data.js 中的内联 base64 栅格图（Pillow 可解码）在保持像素尺寸不变的前提下重编码为
     更小的 WebP/JPEG（SVG 与已很小的内联图保持原样）；
  6. 写出 `mp_evidence/asset_optimization.json` 清单（旧文件→新文件、字节、哈希、像素、格式、显示尺寸、页面）。

前置：pip install pillow（见 tools/requirements.txt）。未安装 Pillow 时只跳过压缩（不会破坏构建）。
"""
from __future__ import annotations

import base64
import hashlib
import io
import json
import os
import re
import shutil
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import resource_graph  # noqa: E402

DPR = 3                      # 验收机型 iPhone 12/13 Pro (390×844 DPR3)，资源按 3x 提供
MIN_KEEP_BYTES = 12 * 1024   # 小图标不重编码（避免无意义改动）
JPEG_Q = 84
WEBP_Q_OPAQUE = 84
WEBP_Q_ALPHA = 86
INLINE_WEBP_Q = 86

SELF_TEST_NAMES = ("build_meta.json", "rects.json")


def _sha(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def _has_real_alpha(im) -> bool:
    if im.mode not in ("RGBA", "LA", "PA") and not (im.mode == "P" and "transparency" in im.info):
        return False
    rgba = im.convert("RGBA")
    al = rgba.split()[3]
    hist = al.histogram()
    total = im.size[0] * im.size[1]
    return sum(hist[:250]) > total * 0.004


def _encode_best(im, allow_webp=True):
    """返回 (bytes, ext, desc)。不透明→JPEG/WebP 择优；透明→WebP/PNG 择优。"""
    from PIL import Image
    opaque_candidates = []
    if _has_real_alpha(im):
        buf = io.BytesIO()
        im.save(buf, "WEBP", quality=WEBP_Q_ALPHA, method=6)
        webp = buf.getvalue()
        buf = io.BytesIO()
        png = im if im.mode in ("RGBA", "P") else im.convert("RGBA")
        png.save(buf, "PNG", optimize=True)
        pngb = buf.getvalue()
        if allow_webp and len(webp) < len(pngb):
            return webp, ".webp", "webp-q%d(alpha)" % WEBP_Q_ALPHA
        return pngb, ".png", "png-optimize(alpha)"
    # 不透明：JPEG vs WebP（仅当 WebP 明显更小才用 WebP）
    rgb = im.convert("RGB")
    buf = io.BytesIO()
    rgb.save(buf, "JPEG", quality=JPEG_Q, optimize=True)
    jpg = buf.getvalue()
    best = (jpg, ".jpg", "jpeg-q%d" % JPEG_Q)
    if allow_webp:
        buf = io.BytesIO()
        rgb.save(buf, "WEBP", quality=WEBP_Q_OPAQUE, method=6)
        wp = buf.getvalue()
        if len(wp) < len(jpg) * 0.75:
            best = (wp, ".webp", "webp-q%d" % WEBP_Q_OPAQUE)
    return best


def _inline_re(quote_ok=True):
    return re.compile(r'(data:(image/[\w.+-]+);\s*base64,)([A-Za-z0-9+/=]+)')


# V19 遗留：3 个 >192KB 未内联的 WXSS 背景（原图存在于 live_capture/assets，但生成产物既未内联也未复制）。
# 显示依据来自采集 CSSOM：.vip-pop{width:176px; background-size:contain}、.qr-popup{width:350px;height:456px;background-size:cover}、
# .audio.ing（列表音频播放态小动图）。按 3x DPR 目标像素压缩后内联为 data URI（WebP），彻底消除缺失引用。
LEGACY_WXSS = {
    "2ca5256609cf95199510bfb21a01ce67ea2ecf164da080b9bd094794b99a7422.png": {"box": (528, 760), "fit": "contain",
        "why": ".vip-discount .vip-pop width:176px contain（176×251 CSS → 528×753 @3x）"},
    "ce7d2b7039790b23c076c3adb0a1996c67470e290e609dd4352cca5d6fc35822.png": {"box": (1050, 1368), "fit": "cover",
        "why": ".qr-popup-container .qr-popup 350×456 cover（→1050×1368 @3x）"},
    "f8fbcb163afc8130c5d9e0dd98578e262da5e63e1ce7fd548124ac94b480c3ba.gif": {"box": (120, 120), "fit": "cover",
        "animate": True, "why": ".audio.ing 播放态小动图（→120×120 动画 WebP）"},
}


def _find_capture():
    ROOT = os.path.dirname(HERE)
    cands = [os.environ.get("LIVE_CAPTURE")]
    cands += [os.path.join(ROOT, "evidence", "live_capture"), os.path.join(ROOT, "..", "evidence", "live_capture"),
              os.path.join(ROOT, "..", "live_capture"), os.path.join(ROOT, "..", "..", "live_capture")]
    for c in cands:
        if c and os.path.isdir(os.path.join(c, "assets")):
            return os.path.abspath(c)
    return None


def _inline_legacy_wxss(mp: str, manifest: dict):
    from PIL import Image
    cap = _find_capture()
    out = {"items": [], "replacedUrls": 0}
    if not cap:
        out["skipped"] = "capture-dir-not-found"
        return out
    rx_legacy = re.compile(r"url\(\s*(['\"]?)/assets/([0-9a-f]{64}\.[a-z0-9]+)\1\s*\)")
    # 先计算每个遗留资源的内联 data URI（一次）
    uris = {}
    for name, spec in LEGACY_WXSS.items():
        src = os.path.join(cap, "assets", name)
        if not os.path.exists(src):
            out["items"].append({"name": name, "status": "source-missing"})
            continue
        raw = open(src, "rb").read()
        im = Image.open(src)
        W, H = im.size
        bw, bh = spec["box"]
        scale = min(1.0, max(bw / W, bh / H)) if spec["fit"] == "cover" else min(1.0, bw / W, bh / H)
        tw, th = max(1, int(round(W * scale))), max(1, int(round(H * scale)))
        buf = io.BytesIO()
        if spec.get("animate") and getattr(im, "n_frames", 1) > 1:
            frames, durs = [], []
            for i in range(im.n_frames):
                im.seek(i)
                durs.append(im.info.get("duration", 40))
                frames.append(im.convert("RGBA").resize((tw, th), Image.LANCZOS))
            frames[0].save(buf, "WEBP", save_all=True, append_images=frames[1:], duration=durs, loop=0,
                           quality=76, method=4)
            mime, codec = "image/webp", "animated-webp-q76(%d frames)" % len(frames)
        else:
            work = im.resize((tw, th), Image.LANCZOS) if scale < 0.999 else im
            data, ext, desc = _encode_best(work)
            buf = io.BytesIO(data)
            mime, codec = "image/" + ext.lstrip("."), desc
        data = buf.getvalue()
        b64 = base64.b64encode(data).decode("ascii")
        uris[name] = "url(data:%s;base64,%s)" % (mime, b64)
        out["items"].append({"name": name, "bytesOrig": len(raw), "bytesNew": len(data), "pxOrig": [W, H],
                             "pxNew": [tw, th], "mime": mime, "codec": codec, "why": spec["why"],
                             "dataUriChars": len(b64)})
    for d, ds, fs in os.walk(mp):
        if os.path.basename(d) == "assets":
            ds[:] = []
            continue
        for f in fs:
            if not f.endswith(".wxss"):
                continue
            p = os.path.join(d, f)
            t = open(p, encoding="utf-8").read()
            if "/assets/" not in t:
                continue
            cnt = [0]

            def rep(m):
                nm = m.group(2)
                if nm in uris:
                    cnt[0] += 1
                    return uris[nm]
                return m.group(0)

            nt = rx_legacy.sub(rep, t)
            if cnt[0]:
                open(p, "w", encoding="utf-8").write(nt)
                out["replacedUrls"] += cnt[0]
                out.setdefault("files", {})[os.path.relpath(p, mp).replace(os.sep, "/")] = cnt[0]
    return out


def run(mp: str | None = None, evid: str | None = None, verbose: bool = True):
    ROOT = os.path.dirname(HERE)
    mp = mp or os.path.join(ROOT, "miniprogram")
    evid = evid or os.path.join(ROOT, "mp_evidence")
    try:
        from PIL import Image  # noqa: F401
    except Exception as e:  # pragma: no cover
        print("optimize_assets: Pillow 未安装，跳过压缩（pip install -r tools/requirements.txt）:", e)
        return {"skipped": True, "reason": "pillow-missing"}

    import io as _io
    from PIL import Image

    graph = resource_graph.build_graph(mp, evid)
    assets = graph["assets"]
    manifest = {
        "generatedBy": "tools/optimize_assets.py",
        "dpr": DPR,
        "jpegQuality": JPEG_Q,
        "webpQualityOpaque": WEBP_Q_OPAQUE,
        "webpQualityAlpha": WEBP_Q_ALPHA,
        "policy": "按采集几何的显示尺寸×DPR=3 等比缩放；不删除被引用资源、不用占位图；隐藏状态资源保留原像素尺寸",
        "files": {},
        "inline": {},
        "packages": {},
        "before": {"assetsBytes": sum(v["bytes"] for v in assets.values()), "assetsCount": len(assets)},
    }

    # 清理旧的分包 assets 目录，重建；主包 assets 中未被引用的旧文件先清掉
    stale_dirs = [d for d in os.listdir(mp) if os.path.isdir(os.path.join(mp, d, "assets")) and d.startswith("pkg-")]
    for d in stale_dirs:
        shutil.rmtree(os.path.join(mp, d, "assets"))
    ref_rx = re.compile(r"/assets/([0-9a-f]{64}\.[a-z0-9]+)")
    referenced = set()
    for dd, ds, ff in os.walk(mp):
        if os.path.basename(dd) == "assets":
            ds[:] = []
            continue
        for x in ff:
            if x.endswith((".wxml", ".js", ".json", ".wxss")):
                try:
                    referenced.update(ref_rx.findall(open(os.path.join(dd, x), encoding="utf-8").read()))
                except Exception:
                    pass
    for f in list(os.listdir(os.path.join(mp, "assets"))):
        fp = os.path.join(mp, "assets", f)
        if os.path.isfile(fp) and f not in referenced:
            os.remove(fp)
    # 仅保留被引用的资源进入图谱；LEGACY_WXSS 由 _inline_legacy_wxss 专门内联（不在包内留文件）
    assets = {k: v for k, v in assets.items() if k in referenced and k not in LEGACY_WXSS}
    graph["assets"] = assets

    new_files = {}      # 目标相对路径(如 assets/xxx.jpg 或 pkg-tool/assets/xxx.jpg) -> bytes
    mapping = {}        # 旧文件名 -> (新相对路径, ext)
    for name, info in assets.items():
        srcp = os.path.join(mp, info["file"])
        raw = open(srcp, "rb").read()
        im = Image.open(_io.BytesIO(raw))
        im.load()
        W, H = im.size
        maxW, maxH = info.get("maxDisplayW") or 0, info.get("maxDisplayH") or 0
        first_screen = bool(info.get("firstScreen"))
        visible = maxW > 0 and maxH > 0
        if visible:
            bw, bh = maxW * DPR, maxH * DPR
            scale = min(1.0, max(bw / W, bh / H))
        else:
            scale = 1.0
        tw, th = max(1, int(-(-W * scale // 1))), max(1, int(-(-H * scale // 1)))
        # 小图且不需要缩放 → 原样保留
        if scale >= 0.999 and len(raw) <= MIN_KEEP_BYTES:
            data, ext, desc = raw, os.path.splitext(name)[1].lower(), "keep-original"
        else:
            work = im
            if scale < 0.999:
                work = im.resize((tw, th), Image.LANCZOS)
            data, ext, desc = _encode_best(work)
            if len(data) >= len(raw) * 0.95:
                data, ext, desc = raw, os.path.splitext(name)[1].lower(), "keep-original(no-gain)"
        new_name = _sha(data) + ext
        owner = info.get("owner") or "main"
        if owner == "main":
            rel = "assets/" + new_name
        else:
            rel = owner + "/assets/" + new_name
        new_files[rel] = data
        mapping[name] = "/" + rel
        manifest["files"][name] = {
            "newFile": "/" + rel,
            "newSha256": _sha(data),
            "origBytes": len(raw),
            "newBytes": len(data),
            "origWidth": W, "origHeight": H,
            "newWidth": tw if scale < 0.999 else W, "newHeight": th if scale < 0.999 else H,
            "format": ext.lstrip("."),
            "codec": desc,
            "displayCssPx": [maxW, maxH] if visible else [0, 0],
            "scale": round(scale, 4),
            "pages": info.get("pages"),
            "packages": info.get("packages"),
            "owner": owner,
            "firstScreen": first_screen,
            "crossPackage": info.get("crossPackage"),
            "authorization": info.get("authorization"),
        }

    # ---- 写新资源文件 ----
    for rel, data in new_files.items():
        dst = os.path.join(mp, rel.replace("/", os.sep))
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        open(dst, "wb").write(data)
    # 删除旧 assets（全部来自本次图谱的原始资源；新文件使用新的哈希名）
    asset_dir = os.path.join(mp, "assets")
    kept = {rel[len("assets/"):] for rel in new_files if rel.startswith("assets/")}
    removed = []
    for f in os.listdir(asset_dir):
        fp = os.path.join(asset_dir, f)
        if os.path.isfile(fp) and f not in kept:
            os.remove(fp)
            removed.append(f)
    if os.path.isdir(asset_dir):
        for dd in os.listdir(asset_dir):
            if os.path.isdir(os.path.join(asset_dir, dd)) and not os.listdir(os.path.join(asset_dir, dd)):
                os.rmdir(os.path.join(asset_dir, dd))

    # ---- 重写引用：/assets/<old> -> /<new> ----
    old_re = re.compile(r"/assets/([0-9a-f]{64}\.[a-z0-9]+)")
    rewritten = {}

    def _rewrite_text(text):
        cnt = [0]

        def rep(m):
            old = m.group(1)
            if old in mapping:
                cnt[0] += 1
                return mapping[old]
            return m.group(0)

        return old_re.sub(rep, text), cnt[0]

    for d, _, fs in os.walk(mp):
        if os.path.sep + "assets" in d.replace("/", os.sep) and os.path.basename(d) == "assets":
            continue
        for f in fs:
            if not f.endswith((".wxml", ".js", ".json", ".wxss")):
                continue
            p = os.path.join(d, f)
            t = open(p, encoding="utf-8").read()
            nt, c = _rewrite_text(t)
            if c:
                open(p, "w", encoding="utf-8").write(nt)
                rewritten[os.path.relpath(p, mp).replace(os.sep, "/")] = c

    # ---- 内联 base64 栅格图重编码（仅栅格；SVG 保持原样；像素尺寸不变）----
    inline_cache = {}
    inline_stats = {"occurrences": 0, "changed": 0, "origChars": 0, "newChars": 0, "skipped": 0}
    rx = _inline_re()

    def _opt_payload(mime: str, b64: str):
        key = mime + "|" + b64
        if key in inline_cache:
            return inline_cache[key]
        inline_stats["occurrences"] += 1
        inline_stats["origChars"] += len(b64)
        try:
            raw = base64.b64decode(b64 + "==")
        except Exception:
            inline_stats["skipped"] += 1
            inline_cache[key] = None
            return None
        if mime in ("image/svg+xml", "image/gif"):
            inline_stats["skipped"] += 1
            inline_cache[key] = None
            return None
        try:
            im = Image.open(_io.BytesIO(raw))
            im.load()
        except Exception:
            inline_stats["skipped"] += 1
            inline_cache[key] = None
            return None
        try:
            data, ext, desc = _encode_best(im)
        except Exception:
            inline_stats["skipped"] += 1
            inline_cache[key] = None
            return None
        nb = base64.b64encode(data).decode("ascii")
        if len(nb) >= len(b64) * 0.85:
            inline_cache[key] = None
            inline_stats["skipped"] += 1
            return None
        return ("image/" + ext.lstrip("."), nb, len(raw), len(data), desc, im.size)

    inline_manifest = {}
    for d, ds, fs in os.walk(mp):
        if os.path.basename(d) == "assets":
            ds[:] = []
            continue
        for f in fs:
            if not f.endswith((".wxss", ".js", ".wxml", ".json")):
                continue
            p = os.path.join(d, f)
            t = open(p, encoding="utf-8").read()
            if "base64," not in t:
                continue

            def _rep(m):
                mime, b64 = m.group(2), m.group(3)
                r = _opt_payload(mime, b64)
                if r is None:
                    return m.group(0)
                newmime, nb, raw_len, new_len, desc, dims = r
                inline_stats["newChars"] += len(nb)
                inline_stats["changed"] += 1
                k = desc + "|" + str(tuple(dims))
                e = inline_manifest.setdefault(k, {"fromBytes": raw_len, "toBytes": new_len, "count": 0})
                e["count"] += 1
                return "data:" + newmime + ";base64," + nb

            nt = rx.sub(_rep, t)
            if nt != t:
                open(p, "w", encoding="utf-8").write(nt)

    manifest["inline"] = {
        "stats": inline_stats,
        "groups": inline_manifest,
        "note": "WXSS/WXML/data.js 内联栅格图重编码为 WebP/JPEG（像素尺寸不变，SVG/GIF 保持原样）",
    }

    # ---- V20：修复 V19 遗留的 3 个 >192KB 未内联 WXSS 背景（原图在 live_capture/assets 存在，但包内既未内联也未复制，
    #      真机/模拟器上会静默失效）。按显示尺寸压缩为 WebP（GIF→动画 WebP）后真正内联为 data URI。 ----
    legacy = _inline_legacy_wxss(mp, manifest)
    manifest["legacyWxssInlined"] = legacy
    manifest["rewritten"] = rewritten
    manifest["removedOldAssets"] = len(removed)
    manifest["rewrittenOrMovedFiles"] = {k: v["newFile"] for k, v in manifest["files"].items() if v["newFile"] != "/assets/" + k}

    # ---- 包体统计 ----
    def dir_bytes(p):
        t = 0
        for dd, _, ff in os.walk(p):
            for x in ff:
                t += os.path.getsize(os.path.join(dd, x))
        return t

    def pkg_of(rel):
        parts = rel.split("/")
        if parts[0] == "assets" or parts[0] == "pages" or parts[0] == "common":
            return "main"
        if parts[0].startswith("pkg-"):
            return parts[0]
        return "main"

    sizes = {}
    for d, _, ff in os.walk(mp):
        for x in ff:
            p = os.path.join(d, x)
            rel = os.path.relpath(p, mp).replace(os.sep, "/")
            k = pkg_of(rel)
            sizes[k] = sizes.get(k, 0) + os.path.getsize(p)
    manifest["packages"] = {k: {"bytes": v, "MiB": round(v / 1048576, 2)} for k, v in sorted(sizes.items(), key=lambda kv: -kv[1])}
    manifest["after"] = {"miniprogramBytes": dir_bytes(mp), "miniprogramMiB": round(dir_bytes(mp) / 1048576, 2)}
    os.makedirs(evid, exist_ok=True)
    json.dump(manifest, open(os.path.join(evid, "asset_optimization.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    if verbose:
        b = manifest["before"]["assetsBytes"] / 1048576
        a = manifest["after"]["miniprogramMiB"]
        print("资源优化：%d 个文件 %.2f MiB → miniprogram %.2f MiB；内联栅格 %d 处 → %d 处改写（base64 %d→%d 字符）" % (
            len(assets), b, a, inline_stats["occurrences"], inline_stats["changed"],
            inline_stats["origChars"], inline_stats["newChars"]))
        for k, v in manifest["packages"].items():
            print("   %-16s %8d B  %5.2f MiB" % (k, v["bytes"], v["MiB"]))
    return manifest


if __name__ == "__main__":
    run()
