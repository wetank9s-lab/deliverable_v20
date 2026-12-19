#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
V20：发布前置检查（只读，不修改工程、不发起网络请求）。

输出：verification/report/release_preflight.json + 控制台摘要。

检查项：
  1) project.config.json：AppID 是否仍为游客号、urlCheck（离线版须 false / 真机测试版须 true）、包体设置；
  2) 环境配置：env/offline.json 与 env/device-test.json 的构建校验结果；生成产物 miniprogram/env.js、
     miniprogram/env.json、h5/src/modules/env.generated.js 是否存在且与当前 APP_ENV 一致；
  3) 包体积：
     - 微信开发者工具真实分析结果（mp_evidence/V20_preview_info.json，由 cli.bat preview 生成）：
       主包与各分包编译后大小，对照实测主包上限 4096KB（测试 AppID）；
     - 磁盘字节统计（仅供参考，不等同于上传校验口径）；
  4) 源码/生成产物中仍写死环回地址的位置（V20 起统一由 env/*.json 注入，仅允许校验正则/文案/开发服务自身）；
  5) 关键构建产物是否存在（h5/dist 已裁剪、小程序页面、离线 Mock 等）；
  6) 汇总「由用户本人完成」的真机测试/发布授权事项。
"""
from __future__ import annotations

import datetime
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
tools_dir = os.path.join(ROOT, "tools")
if tools_dir not in sys.path:
    sys.path.insert(0, tools_dir)
import build_env  # noqa: E402

MP = os.path.join(ROOT, "miniprogram")
REP = os.path.join(ROOT, "verification", "report")
LOOP = re.compile(r"(127\.0\.0\.1|localhost)(:\d+)?")
MAIN_LIMIT_KB = 4096  # 测试 AppID 在微信开发者工具 preview 实测的主包源码上限
SKIP_DIRS = {"node_modules", ".git", "dist", "__pycache__", "report", "shots", "mp_evidence", "side-by-side"}


def dir_size(d):
    tot = 0
    n = 0
    for r, _, fs in os.walk(d):
        for f in fs:
            n += 1
            tot += os.path.getsize(os.path.join(r, f))
    return n, tot


def scan_loop_files(base):
    out = []
    bd = os.path.join(ROOT, base)
    if not os.path.isdir(bd):
        return out
    for r, ds, fs in os.walk(bd):
        ds[:] = [d for d in ds if d not in SKIP_DIRS and d != "node_modules"]
        for f in fs:
            if not f.endswith((".js", ".vue", ".json", ".html", ".wxml")):
                continue
            if f in ("services.json", "env.js", "env.json", "env.generated.js"):
                continue
            p = os.path.join(r, f)
            try:
                lines = open(p, encoding="utf-8", errors="ignore").read().splitlines()
            except Exception:
                continue
            for i, line in enumerate(lines, 1):
                st = line.strip()
                if st.startswith("//") or st.startswith("*"):
                    continue
                if LOOP.search(line):
                    out.append({"file": os.path.relpath(p, ROOT).replace("\\", "/"), "line": i, "text": st[:140]})
                    break
    return out


def main():
    rep = {"at": datetime.datetime.now().isoformat(timespec="seconds"), "root": ROOT}

    # 1) project.config.json
    pc_path = os.path.join(MP, "project.config.json")
    pc = json.load(open(pc_path, encoding="utf-8")) if os.path.exists(pc_path) else {}
    setting = pc.get("setting", {})
    appid = str(pc.get("appid", ""))
    rep["projectConfig"] = {
        "appid": appid,
        "isTourist": (not appid) or appid.lower() in ("touristappid", "wx0000000000000000"),
        "libVersion": pc.get("libVersion"),
        "urlCheck": setting.get("urlCheck"),
        "bigPackageSizeSupport": setting.get("bigPackageSizeSupport"),
        "minified": setting.get("minified"),
    }

    # 2) env configs & generated env files
    envs = {}
    for name in ("offline", "device-test"):
        e = build_env.load(name=name)
        envs[name] = {k: e.get(k) for k in ("mode", "label", "configured", "blockedReason", "apiBase", "webviewBase",
                                            "assetBase", "allowedHosts", "urlCheck", "production")}
    gen_js = os.path.join(MP, "env.js")
    gen_json = os.path.join(MP, "env.json")
    gen_h5 = os.path.join(ROOT, "h5", "src", "modules", "env.generated.js")
    cur_mode = None
    if os.path.exists(gen_json):
        try:
            cur_mode = json.load(open(gen_json, encoding="utf-8")).get("mode")
        except Exception:
            pass
    rep["env"] = {
        "configs": envs,
        "generated": {
            "miniprogramEnvJs": os.path.exists(gen_js),
            "miniprogramEnvJson": os.path.exists(gen_json),
            "h5EnvGenerated": os.path.exists(gen_h5),
            "currentBuildMode": cur_mode,
        },
        "deviceTestReady": bool(envs["device-test"]["configured"]),
        "notes": "device-test 受阻（configured=false）时生成产物会显示明确受阻提示且不发起任何网络请求（见 verification/env_runtime_test.mjs）。",
    }

    # 3) package sizes
    def pkg_sizes(pid, label):
        pkg = {"main": 0}
        total = 0
        files = 0
        d = os.path.join(ROOT, pid)
        for r, _, fs in os.walk(d):
            for f in fs:
                p = os.path.join(r, f)
                s = os.path.getsize(p)
                rel = os.path.relpath(p, d).replace(os.sep, "/")
                top = rel.split("/")[0]
                key = top if top.startswith("pkg-") else "main"
                pkg[key] = pkg.get(key, 0) + s
                total += s
                files += 1
        MiB = 1048576.0
        return {"label": label, "totalBytes": total, "totalMiB": round(total / MiB, 2), "files": files,
                "mainMiB": round(pkg["main"] / MiB, 2),
                "subpackagesMiB": {k: round(v / MiB, 2) for k, v in sorted(pkg.items(), key=lambda x: -x[1]) if k != "main"}}

    pv_path = os.path.join(ROOT, "mp_evidence", "V20_preview_info.json")
    preview = None
    if os.path.exists(pv_path):
        try:
            raw = json.load(open(pv_path, encoding="utf-8"))
            size = raw.get("size") or {}
            pkgs = size.get("packages") or []
            main = next((p for p in pkgs if p.get("name") == "main"), None)
            main_bytes = (main or {}).get("size") or 0
            preview = {
                "source": "mp_evidence/V20_preview_info.json",
                "tool": "微信开发者工具 cli.bat preview（编译 + 上传前校验，不实际发布）",
                "totalBytes": size.get("total") or size.get("totalSize") or 0,
                "mainBytes": main_bytes,
                "mainKB": round(main_bytes / 1024.0, 1),
                "mainLimitKB": MAIN_LIMIT_KB,
                "mainOK": 0 < main_bytes <= MAIN_LIMIT_KB * 1024,
                "packages": [{"name": p.get("name"), "bytes": p.get("size"), "KB": round((p.get("size") or 0) / 1024.0, 1)} for p in pkgs if p.get("name") != "TOTAL"],
                "rawKeys": sorted(size.keys()),
            }
        except Exception as e:  # pragma: no cover
            preview = {"error": str(e)}

    disk = pkg_sizes("miniprogram", "磁盘字节（非平台口径）")
    disk_note = "%d 文件 %.2f MiB，其中主包（非 pkg-* 目录）%.2f MiB；磁盘统计不等同于微信上传校验口径。" % (
        disk["files"], disk["totalMiB"], disk["mainMiB"])
    if preview and preview.get("mainOK"):
        disk_note += " 平台实际校验：主包 %s KB ≤ %d KB 上限，通过。" % (preview["mainKB"], MAIN_LIMIT_KB)
    rep["packageSize"] = {
        "disk": disk,
        "devtoolsPreview": preview,
        "notes": [
            disk_note,
            "历史：V19 主包约 14.71 MiB（内联 base64 去重 + 共享 WXSS 抽离 + WebP 压缩 + 资源归属调整后降至主包约 1 MiB 量级）。",
            "project.config.json 的 bigPackageSizeSupport 仅影响本地工具加载行为，不改变平台校验。",
        ],
    }

    # 4) loopback sources
    loop_files = []
    loop_files += scan_loop_files("custom_pages")
    loop_files += scan_loop_files("integration")
    loop_files += scan_loop_files("custom")
    loop_files += scan_loop_files("h5/src")
    loop_files += scan_loop_files("mock")
    src_loop = scan_loop_files("miniprogram")
    rep["loopbackSources"] = loop_files
    rep["loopbackInGeneratedMp"] = src_loop
    rep["loopbackSummary"] = (
        "V20 起业务地址统一来自 env/*.json 构建注入（miniprogram/env.js、h5/src/modules/env.generated.js）。"
        "上述 %d 处为源码中残留的环回字面量（校验正则/文案/本地服务自身默认值），生成的小程序包体内残留 %d 处。" % (len(loop_files), len(src_loop))
    )

    # 5) artifacts
    art = {
        "miniprogramAppJson": os.path.exists(os.path.join(MP, "app.json")),
        "miniprogramEnvJs": os.path.exists(gen_js),
        "h5DistIndex": os.path.exists(os.path.join(ROOT, "h5", "dist", "index.html")),
        "h5DistExtract": os.path.exists(os.path.join(ROOT, "h5", "dist", "extract.html")),
        "h5DistOrder": os.path.exists(os.path.join(ROOT, "h5", "dist", "order.html")),
        "h5DistPrunedAudit": os.path.exists(os.path.join(REP, "h5_dist_audit.json")),
        "mockServer": os.path.exists(os.path.join(ROOT, "mock", "mock_server.mjs")),
        "envConfigFiles": os.path.exists(os.path.join(ROOT, "env", "offline.json")) and os.path.exists(os.path.join(ROOT, "env", "device-test.json")),
        "liveCaptureEvidence": any(os.path.isdir(os.path.join(ROOT, *p)) for p in (
            ("evidence", "live_capture"), ("..", "live_capture"), ("..", "evidence", "live_capture"), ("..", "..", "live_capture"))),
    }
    rep["artifacts"] = art
    rep["distAudit"] = json.load(open(os.path.join(REP, "h5_dist_audit.json"), encoding="utf-8")) if art["h5DistPrunedAudit"] else None

    # 6) user actions
    rep["userActionsRequired"] = [
        "确认测试 AppID %s 归属本人/有开发权限；在微信开发者工具用本人微信扫码登录该账号（B 版真机测试前）。" % appid,
        "在微信公众平台（开发管理 → 开发设置）配置已 ICP 备案的 HTTPS 业务域名，并把平台下载的校验文件放到该域名根目录（HTTPS 可访问）。",
        "部署测试 API（可基于 mock/mock_server.mjs 在 HTTPS 反向代理后提供，禁止连接真实生产服务）与 H5 产物 h5/dist 到该 HTTPS 域名。",
        "编辑 env/device-test.json：填写 apiBase（测试 API，https://host[:port]）、webviewBase（业务域名/H5 地址）、需要时 assetBase、allowedHosts（对应主机名）；禁止填写生产域名。",
        "执行 APP_ENV=device-test python tools/build_mp.py 与 python tools/build_h5.py，再用开发者工具「预览」扫码（urlCheck=true 生效）。",
        "如需正式上传/提审：由账号管理员在开发者工具点击「上传」并填写版本信息（本环境不代为上传/提审/上线）。",
    ]
    core_ok = (not rep["projectConfig"]["isTourist"]) and all(
        art[k] for k in ("miniprogramAppJson", "miniprogramEnvJs", "mockServer", "envConfigFiles"))
    dist_ok = all(art[k] for k in ("h5DistIndex", "h5DistExtract", "h5DistOrder"))
    if core_ok and dist_ok:
        rep["verdict"] = "PREFLIGHT_OK_LOCAL_OFFLINE"
    elif core_ok:
        rep["verdict"] = "PREFLIGHT_BUILD_PENDING"
    else:
        rep["verdict"] = "PREFLIGHT_ATTENTION"

    os.makedirs(REP, exist_ok=True)
    with open(os.path.join(REP, "release_preflight.json"), "w", encoding="utf-8") as fh:
        json.dump(rep, fh, ensure_ascii=False, indent=1)
    print("appid=%s tourist=%s urlCheck=%s bigPackage=%s" % (appid, rep["projectConfig"]["isTourist"], setting.get("urlCheck"), setting.get("bigPackageSizeSupport")))
    if preview:
        print("devtools preview: total %d B / main %.1f KB (limit %d KB, ok=%s) / packages=%s" % (
            preview.get("totalBytes", 0), preview.get("mainKB", 0), MAIN_LIMIT_KB, preview.get("mainOK"),
            ", ".join("%s %.1fKB" % (p["name"], p["KB"]) for p in preview.get("packages", []))))
    print("disk: %s" % disk_note)
    print("env: offline configured=%s / device-test configured=%s / current build mode=%s" % (
        envs["offline"]["configured"], envs["device-test"]["configured"], cur_mode))
    print("loopback literals: source %d files / generated miniprogram %d files" % (len(loop_files), len(src_loop)))
    for x in loop_files[:20]:
        print("   -", x["file"], ":", x["line"], "|", x["text"])
    print("artifacts:", json.dumps(art, ensure_ascii=False))
    print("verdict:", rep["verdict"])
    return 0


if __name__ == "__main__":
    sys.exit(main())
