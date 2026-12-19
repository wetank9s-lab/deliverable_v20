#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""V20：集中环境配置注入（两种独立运行配置）。

  env/<name>.json  ──规范化/校验──▶  miniprogram/env.js + miniprogram/env.json   （小程序运行时）
                                     h5/src/modules/env.generated.js            （H5 打包时内联）

环境：
  offline      本地离线完整版（A）：只允许环回 http（127.0.0.1/localhost），urlCheck=false，连接本地 Mock / 本地 H5。
  device-test  合法真机测试版（B）：只允许明确列入 allowedHosts 的 HTTPS 域名（测试环境，禁止生产域名后缀），
               urlCheck=true（走平台域名校验）；未配置域名时为「受阻模式」：configured=false，
               所有网络页面给出明确受阻提示，绝不静默回退到 Mock 或任何其他环境。

用法：
  python tools/build_env.py --env offline            写入小程序 + H5 环境文件
  python tools/build_env.py --env device-test --check  仅校验（0=已配置可用，3=合法但未配置/受阻，1=配置非法）
  python tools/build_env.py --env-file path.json --out-mp <dir> --out-h5 <dir>   测试用自定义配置
环境变量 APP_ENV 指定默认环境（默认 offline），build_mp.py / build_h5.py 会自动调用本模块。
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ENV_DIR = os.path.join(ROOT, "env")
MP_DIR = os.path.join(ROOT, "miniprogram")
H5_DIR = os.path.join(ROOT, "h5")

LOOPBACK_RE = re.compile(r"^http://(127\.0\.0\.1|localhost)(:\d{1,5})?$", re.I)
HTTPS_RE = re.compile(r"^https://([A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+)(:\d{1,5})?$")
DEFAULT_FORBIDDEN = ["moyin.com", "moyin.cn", "mobvoi.com"]

BLOCKED_REASON_DEVICE = (
    "受阻：真机测试版尚未配置授权 HTTPS 域名。请在 env/device-test.json 中填写 apiBase（测试 API）"
    "与 webviewBase（业务域名 / H5 地址），把它们的主机名加入 allowedHosts 后重新构建"
    "（APP_ENV=device-test python tools/build_mp.py && python tools/build_h5.py）。"
    "受阻模式不会连接本地 Mock 或任何其他环境。"
)


class EnvError(ValueError):
    pass


def env_name() -> str:
    return (os.environ.get("APP_ENV") or os.environ.get("MINIPROGRAM_ENV") or "offline").strip() or "offline"


def env_path(name: str) -> str:
    return os.path.join(ENV_DIR, name + ".json")


def _host(url: str) -> str:
    m = re.match(r"^[a-zA-Z]+://([^/:?#]+)", url or "")
    return (m.group(1) if m else "").lower()


def _in_forbidden(host: str, forbidden: list[str]) -> bool:
    h = host.lower()
    for suf in forbidden:
        s = str(suf).lower().lstrip(".")
        if h == s or h.endswith("." + s):
            return True
    return False


def normalize(raw: dict, source: str = "") -> dict:
    """校验并规范化配置；非法配置抛 EnvError，未配置的 device-test 返回 configured=False。"""
    if not isinstance(raw, dict):
        raise EnvError("环境配置必须是 JSON 对象")
    mode = str(raw.get("mode") or "").strip()
    if mode not in ("offline", "device-test"):
        raise EnvError("mode 只能是 offline 或 device-test，当前：%r" % mode)
    label = str(raw.get("label") or ("本地离线完整版（A）" if mode == "offline" else "合法真机测试版（B）"))
    api = str(raw.get("apiBase") or "").strip().rstrip("/")
    web = str(raw.get("webviewBase") or "").strip().rstrip("/")
    asset = str(raw.get("assetBase") or "").strip().rstrip("/")
    hosts = [str(h).strip().lower() for h in (raw.get("allowedHosts") or []) if str(h).strip()]
    forbidden = [str(s).strip().lower().lstrip(".") for s in (raw.get("forbiddenHostSuffixes") or DEFAULT_FORBIDDEN) if str(s).strip()]

    out = {
        "mode": mode, "label": label,
        "configured": True, "blockedReason": "",
        "offline": mode == "offline", "deviceTest": mode == "device-test",
        "apiBase": api, "webviewBase": web, "assetBase": asset,
        "allowedHosts": hosts, "urlCheck": False, "production": False,
        "source": source,
    }

    if mode == "offline":
        for key, val in (("apiBase", api), ("webviewBase", web)):
            if not val or not LOOPBACK_RE.match(val):
                raise EnvError("offline 环境 %s 必须是环回 http 地址（http://127.0.0.1:<port> 或 http://localhost:<port>），当前：%r" % (key, val))
        if asset and not LOOPBACK_RE.match(asset):
            raise EnvError("offline 环境 assetBase 只能是环回 http 地址或留空，当前：%r" % asset)
        for h in hosts:
            if h not in ("127.0.0.1", "localhost"):
                raise EnvError("offline 环境 allowedHosts 只允许 127.0.0.1 / localhost，当前含：%r" % h)
        out["allowedHosts"] = ["127.0.0.1", "localhost"]
        out["urlCheck"] = False
        out["production"] = False
        return out

    # ---- device-test ----
    out["urlCheck"] = True
    out["production"] = False
    if bool(raw.get("production")):
        raise EnvError("device-test 是测试环境，production 必须为 false（不连接真实生产服务）")
    if not hosts:
        if not (api or web or asset):
            # 未配置域名的模板状态：合法但受阻（configured=false），页面给出明确受阻提示
            out["configured"] = False
            out["blockedReason"] = BLOCKED_REASON_DEVICE
            out["allowedHosts"] = []
            return out
        raise EnvError("device-test 环境必须提供非空 allowedHosts（明确授权的 HTTPS 主机名列表）")
    for h in hosts:
        if h in ("127.0.0.1", "localhost") or re.match(r"^\d+\.\d+\.\d+\.\d+$", h):
            raise EnvError("device-test allowedHosts 不允许环回或 IP 地址：%r" % h)
        if _in_forbidden(h, forbidden):
            raise EnvError("allowedHosts 含生产域名（%r 命中禁止后缀 %s）；device-test 不得连接真实生产服务" % (h, forbidden))
    vals = {"apiBase": api, "webviewBase": web, "assetBase": asset}
    if not any(vals.values()):
        out["configured"] = False
        out["blockedReason"] = BLOCKED_REASON_DEVICE
        out["allowedHosts"] = hosts
        return out
    for key in ("apiBase", "webviewBase"):
        val = vals[key]
        if not val:
            raise EnvError("device-test 需同时配置 apiBase 与 webviewBase（当前缺少 %s）" % key)
        if not HTTPS_RE.match(val):
            raise EnvError("device-test %s 必须是明确的 HTTPS 域名地址（https://host[:port]，不带路径），当前：%r" % (key, val))
        h = _host(val)
        if _in_forbidden(h, forbidden):
            raise EnvError("device-test %s 指向生产域名 %r（命中禁止后缀），拒绝生成" % (key, h))
        if h not in hosts:
            raise EnvError("device-test %s 的主机 %r 不在 allowedHosts 白名单内：%s" % (key, h, hosts))
    if asset:
        if not HTTPS_RE.match(asset):
            raise EnvError("device-test assetBase 必须是 HTTPS 地址（不带路径）或留空，当前：%r" % asset)
        h = _host(asset)
        if _in_forbidden(h, forbidden):
            raise EnvError("device-test assetBase 指向生产域名 %r，拒绝生成" % h)
        if h not in hosts:
            raise EnvError("device-test assetBase 的主机 %r 不在 allowedHosts 白名单内" % h)
    out["production"] = False
    return out


def load(name: str = None, file: str = None) -> dict:
    name = name or env_name()
    file = file or os.environ.get("APP_ENV_FILE") or None
    p = file or env_path(name)
    if not os.path.exists(p):
        raise EnvError("找不到环境配置文件：%s（可选：env/offline.json、env/device-test.json）" % p)
    try:
        raw = json.load(open(p, encoding="utf-8"))
    except Exception as e:
        raise EnvError("环境配置不是合法 JSON：%s（%s）" % (p, e))
    ap = os.path.abspath(p)
    if ap.startswith(os.path.abspath(ROOT) + os.sep):
        rel = os.path.relpath(ap, ROOT).replace(os.sep, "/")
    else:
        rel = p.replace("\\", "/")
    env = normalize(raw, rel)
    env["envName"] = name if not file else os.path.splitext(os.path.basename(p))[0]
    return env


def _js_obj(env: dict) -> str:
    copy = {k: env[k] for k in (
        "mode", "label", "configured", "blockedReason", "offline", "deviceTest",
        "apiBase", "webviewBase", "assetBase", "allowedHosts", "urlCheck", "production", "source") if k in env}
    return json.dumps(copy, ensure_ascii=False, indent=2)


def write_mp(env: dict, out_dir: str = None) -> dict:
    out_dir = out_dir or MP_DIR
    os.makedirs(out_dir, exist_ok=True)
    banner = ("// 本文件由 tools/build_env.py 从 %s 自动生成，请勿手改。\n"
              "// 重新生成：python tools/build_env.py --env %s （或 APP_ENV=%s python tools/build_mp.py）\n"
              % (env.get("source") or "env/" + str(env.get("mode")), env.get("envName") or env.get("mode"), env.get("envName") or env.get("mode")))
    open(os.path.join(out_dir, "env.js"), "w", encoding="utf-8").write(
        banner + "module.exports = " + _js_obj(env) + ";\n")
    data = {k: env[k] for k in ("mode", "label", "configured", "blockedReason", "offline", "deviceTest",
                                "apiBase", "webviewBase", "assetBase", "allowedHosts", "urlCheck", "production")}
    data["source"] = env.get("source", "")
    json.dump(data, open(os.path.join(out_dir, "env.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    return data


def write_h5(env: dict, h5_dir: str = None) -> None:
    h5_dir = h5_dir or H5_DIR
    dst = os.path.join(h5_dir, "src", "modules", "env.generated.js")
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    banner = ("// 本文件由 tools/build_env.py 从 %s 自动生成，请勿手改。\n"
              "// 重新生成：python tools/build_env.py --env %s\n" % (env.get("source") or "env/offline.json", env.get("envName") or env.get("mode")))
    open(dst, "w", encoding="utf-8").write(banner + "const env = " + _js_obj(env) + ";\nexport default env;\n")


def main() -> None:
    ap = argparse.ArgumentParser(description="V20 集中环境配置注入")
    ap.add_argument("--env", default=None, help="环境名：offline | device-test（默认取 APP_ENV，未设置则 offline）")
    ap.add_argument("--env-file", default=None, help="自定义环境 JSON 文件路径（测试用）")
    ap.add_argument("--check", action="store_true", help="仅校验，不写文件；0=可用 3=合法但未配置(受阻) 1=配置非法")
    ap.add_argument("--out-mp", default=None)
    ap.add_argument("--out-h5", default=None)
    args = ap.parse_args()
    try:
        env = load(args.env, args.env_file)
    except EnvError as e:
        print("环境配置非法：" + str(e), file=sys.stderr)
        sys.exit(1)
    summary = {k: env[k] for k in ("mode", "label", "configured", "blockedReason", "apiBase", "webviewBase",
                                   "assetBase", "allowedHosts", "urlCheck", "production", "source")}
    if args.check:
        print(json.dumps(summary, ensure_ascii=False, indent=1))
        if not env["configured"]:
            print("\n[受阻] " + env["blockedReason"], file=sys.stderr)
            sys.exit(3)
        print("\n[OK] 环境配置合法且已启用：" + env["label"])
        return
    write_mp(env, args.out_mp)
    write_h5(env, args.out_h5)
    print(json.dumps(summary, ensure_ascii=False, indent=1))
    if not env["configured"]:
        print("\n[受阻模式] " + env["blockedReason"])


if __name__ == "__main__":
    main()
