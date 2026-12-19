#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""V15 §7：把脱敏 HAR 转成离线 Mock fixtures + 统一资源索引。

规则（对应 V15 凭据保护前置）：
  - 只读取 network.sanitized.har（已脱敏），不读原始 HAR；
  - 再次做 JWT / token 扫描，发现即跳过该条目并记入 skipped；
  - 上报/埋点类接口（SdkReport / volceapplog / log）不生成 fixture（不重放生产行为）；
  - 只把 GET/POST 且响应为 application/json 的业务响应落为 fixture；
  - 静态资源不落 fixture，走 build_mp.py 已生成的 miniprogram/assets 索引；
  - 生成 manifest.json：请求(method+路径) -> fixture 文件；未匹配请求由 mock_server 直接 404 并记录。

产物：rebuild/current_live/mock/
  fixtures/*.json      脱敏响应体
  manifest.json        请求索引 + 不重放清单 + 缺失清单
  mock_server.mjs      Node 离线接口层（未匹配直接失败并记录 mock_miss.jsonl）
"""
import hashlib
import json
import os
import re
import glob
import sys
from urllib.parse import urlparse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools", "evidence"))
from capture_path import find_capture  # noqa: E402
PROJ = os.path.dirname(os.path.dirname(ROOT))  # 兼容展示用
CAP = find_capture()
OUT = os.path.join(ROOT, "mock")
JWT = re.compile(r"eyJ[A-Za-z0-9_\-]{8,}(?:\.[A-Za-z0-9_\-]*)*")
TOKEN = re.compile(r"(?:ww_token|token|access_token|Authorization)[=:]\s*[^&\s\"']+", re.I)
NO_REPLAY = re.compile(r"SdkReport|volceapplog|/log\b|report-online|mcs\.volceapplog", re.I)

os.makedirs(os.path.join(OUT, "fixtures"), exist_ok=True)

manifest = {
    "description": "魔音工坊 416 重建：脱敏 HAR → 离线 Mock（V15）",
    "source": "live_capture/**/network.sanitized.har",
    "policy": [
        "仅读取已脱敏 HAR；生成前二次扫描 JWT/token，命中即跳过",
        "上报/埋点接口不重放（SdkReport/volceapplog/log）",
        "静态资源走 miniprogram/assets 本地索引，不落 fixture",
        "未匹配请求由 mock_server 直接失败并写入 mock_miss.jsonl",
    ],
    "fixtures": {},
    "noReplay": [],
    "skippedSensitive": [],
    "staticAssets": {"dir": "../miniprogram/assets", "count": 0},
}

seen = {}
har_files = sorted(glob.glob(os.path.join(CAP, "**", "network.sanitized.har"), recursive=True))
for hf in har_files:
    try:
        har = json.load(open(hf, encoding="utf-8"))
    except Exception:
        continue
    for entry in har.get("log", {}).get("entries", []):
        req = entry.get("request", {})
        resp = entry.get("response", {})
        url = req.get("url", "") or ""
        method = (req.get("method") or "GET").upper()
        content = resp.get("content", {}) or {}
        mime = content.get("mimeType", "")
        text = content.get("text") or ""
        rel_hf = os.path.relpath(hf, CAP).replace("\\", "/")

        # 二次凭据扫描（含 URL / 正文）
        if JWT.search(url) or TOKEN.search(url) or JWT.search(text[:4000]):
            manifest["skippedSensitive"].append({"har": rel_hf, "host": urlparse(url).netloc})
            continue
        # 上报类不重放
        if NO_REPLAY.search(url):
            key = urlparse(url).path or url[:60]
            if key not in manifest["noReplay"]:
                manifest["noReplay"].append(key)
            continue
        # 只保留 JSON 业务响应
        if "json" not in mime.lower() or not text.strip():
            continue
        try:
            data = json.loads(text)
        except Exception:
            continue
        path = urlparse(url).path or "/"
        key = "%s %s" % (method, path)
        if key in seen:
            continue
        digest = hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]
        fname = "fixtures/%s_%s.json" % (method.lower(), digest)
        fp = os.path.join(OUT, fname)
        with open(fp, "w", encoding="utf-8") as f:
            json.dump({"key": key, "fixture": data}, f, ensure_ascii=False, indent=1)
        seen[key] = fname
        manifest["fixtures"][key] = {"file": fname, "sha256_16": digest,
                                     "from": rel_hf, "mime": mime}

# V17：本地业务 Mock 匿名数据集（services.json）——全部为虚构测试数据，不含真实用户信息。
SERVICES = {
    "meta": {"version": "v19", "anonymous": True, "production": False,
             "note": "全部为离线 Mock 匿名测试数据；支付/兑换/充值/提现/会员开通/真实开票等生产操作禁止触发",
             "capabilities": {"mediaParsing": False, "durationValidation": "request-field-only",
                              "extraction": "mock-local", "invoicing": "mock-only"},
             "rules": {"extractLink": {"maxDurationSec": 1200}, "extractFile": {"formats": ["mp4"], "maxDurationSec": 1200}}},
    "extractLink": {
        "jobId": "ex-mock-0001", "platform": "示例平台", "sourceType": "link",
        "title": "示例链接内容（匿名测试）", "words": 186, "durationMs": 260,
        "text": "这是一段由离线 Mock 生成的示例提取文案，用于演示链接提取的加载完成态。"
                "实际产品中此处会返回目标链接对应的公开文案内容，重建工程不访问任何生产服务。",
        "truncated": False,
    },
    "extractFile": {
        "jobId": "ex-mock-0002", "platform": "本地上传", "sourceType": "file",
        "title": "示例音频转写（匿名测试）", "words": 428, "durationSec": 96, "durationMs": 520,
        "text": "这是离线 Mock 返回的文件转写示例文本。上传流程：选择文件 → 校验类型 → 模拟上传 → "
                "转写完成。整个过程只在本地 127.0.0.1:5195 完成，不上传真实文件。",
        "truncated": False,
    },
    "extractHistory": [
        {"id": "h-0001", "sourceType": "link", "sourceLabel": "链接", "title": "示例链接内容（匿名测试）",
         "excerpt": "这是一段由离线 Mock 生成的示例提取文案……", "words": 186, "createdAt": "2026-12-01 09:30"},
        {"id": "h-0002", "sourceType": "file", "sourceLabel": "文件", "title": "示例音频转写（匿名测试）",
         "excerpt": "这是离线 Mock 返回的文件转写示例文本……", "words": 428, "createdAt": "2026-11-28 18:05"},
    ],
    "videoParse": {
        "jobId": "vp-mock-0001", "platform": "示例平台", "title": "示例视频（匿名测试）",
        "author": "示例作者", "durationSec": 45, "coverText": "示例封面",
        "formats": [
            {"id": "video", "label": "视频（去水印）", "sizeText": "12.4 MB", "ext": "mp4"},
            {"id": "audio", "label": "音频（MP3）", "sizeText": "1.2 MB", "ext": "mp3"},
            {"id": "text", "label": "提取文案", "sizeText": "186 字", "ext": "txt"},
        ],
        "text": "这是一段由离线 Mock 返回的示例视频文案（匿名测试）。",
    },
    "wallet": {
        "accountLabel": "测试账号", "balanceFen": 1280, "balanceText": "¥12.80", "points": 320,
        "member": {"level": "非会员", "isVip": False},
        "coupons": [
            {"id": "c-0001", "name": "满 30 减 5 元券（示例）", "amountText": "¥5", "thresholdText": "满 30 元可用", "expireAt": "2026-12-31"},
            {"id": "c-0002", "name": "字数包 9 折券（示例）", "amountText": "9 折", "thresholdText": "指定字数包可用", "expireAt": "2027-01-15"},
        ],
        "entries": [
            {"id": "recharge", "name": "充值", "hint": "离线 Mock 不接入真实支付"},
            {"id": "withdraw", "name": "提现", "hint": "需实名与生产环境，重建工程不开放"},
            {"id": "coupons", "name": "优惠券", "hint": "查看模拟优惠券"},
            {"id": "bills", "name": "账单明细", "hint": "查看模拟流水"},
        ],
        "transactions": [
            {"id": "t-0001", "title": "标准版会员-月卡（模拟）", "amountText": "-¥19.90", "createdAt": "2026-11-02 10:20"},
            {"id": "t-0002", "title": "5 万字包（模拟）", "amountText": "-¥9.90", "createdAt": "2026-11-18 21:05"},
            {"id": "t-0003", "title": "测试退款（模拟）", "amountText": "+¥9.90", "createdAt": "2026-11-19 09:12"},
        ],
    },
    "vip": {
        "member": {"level": "非会员", "isVip": False, "expireAt": ""},
        "welfare": {"title": "新人专享福利（示例）", "subtitle": "离线 Mock 弹层，仅本地演示", "cta": "放弃福利"},
        "plans": [
            {"id": "vip_standard", "group": "standard", "name": "标准版", "priceText": "¥19.9", "unit": "/月",
             "badge": "", "features": ["示例权益 A：更多音色", "示例权益 B：更长文本"]},
            {"id": "vip_premium", "group": "premium", "name": "高级版", "priceText": "¥39.9", "unit": "/月",
             "badge": "推荐", "features": ["示例权益 A：更多音色", "示例权益 C：无水印导出", "示例权益 D：优先队列"]},
            {"id": "wordpack_5", "group": "wordpack", "name": "5 万字包", "priceText": "¥9.9", "unit": "/份",
             "badge": "", "features": ["5 万字（示例）", "长期有效（示例）"]},
            {"id": "wordpack_10", "group": "wordpack", "name": "10 万字包", "priceText": "¥15.9", "unit": "/份",
             "badge": "超值", "features": ["10 万字（示例）", "长期有效（示例）"]},
        ],
        "note": "页面只展示模拟套餐；不发起真实下单/支付/会员开通",
    },
    "orders": [
        {"id": "o-0001", "type": "member", "typeLabel": "会员", "title": "标准版会员-月卡（示例）",
         "amountText": "¥19.90", "amountFen": 1990, "status": "paid", "statusText": "已完成",
         "createdAt": "2026-11-02 10:20", "orderNo": "MOCK202611020001",
         "invoiceStatus": "invoiceable", "invoiceNo": "", "invoicedAt": ""},
        {"id": "o-0002", "type": "wordpack", "typeLabel": "字数包", "title": "5 万字包（示例）",
         "amountText": "¥9.90", "amountFen": 990, "status": "paid", "statusText": "已完成",
         "createdAt": "2026-11-18 21:05", "orderNo": "MOCK202611180002",
         "invoiceStatus": "invoiced", "invoiceNo": "MOCK-INV-202611200001", "invoicedAt": "2026-11-20 14:30"},
        {"id": "o-0003", "type": "other", "typeLabel": "其他", "title": "测试退款（示例）",
         "amountText": "-¥9.90", "amountFen": -990, "status": "refunded", "statusText": "已退款",
         "createdAt": "2026-11-19 09:12", "orderNo": "MOCK202611190003",
         "invoiceStatus": "other", "invoiceNo": "", "invoicedAt": ""},
    ],
    "cdk": {
        "hint": "离线 Mock 测试码：TEST-CDKO-0001（成功） / TEST-CDKO-0000（已使用）",
        "codes": {
            "TEST-CDKO-0001": {"message": "兑换成功（模拟）",
                               "reward": {"type": "wordpack", "name": "5 万字包（示例）", "words": 50000}},
        },
    },
    "speakers": [
        {"id": "s-001", "name": "魔云熙", "tags": ["温柔", "旁白", "磁性"], "gender": "女", "lang": "普通话",
         "intro": "示例发音人：适合旁白与情感类文案（离线 Mock 数据）", "color": "#7c5cff"},
        {"id": "s-002", "name": "星野", "tags": ["青年", "清爽"], "gender": "男", "lang": "普通话",
         "intro": "示例发音人：适合短视频口播", "color": "#3aa0ff"},
        {"id": "s-003", "name": "小满", "tags": ["活泼", "少女"], "gender": "女", "lang": "普通话",
         "intro": "示例发音人：适合带货与种草", "color": "#ff7aa8"},
        {"id": "s-004", "name": "阿澈", "tags": ["沉稳", "纪录片"], "gender": "男", "lang": "普通话",
         "intro": "示例发音人：适合纪录片与解说", "color": "#2bbf8a"},
        {"id": "s-005", "name": "川娃子", "tags": ["方言", "幽默"], "gender": "男", "lang": "四川话",
         "intro": "示例发音人：四川方言", "color": "#ff9f43"},
        {"id": "s-006", "name": "晚晴", "tags": ["知性", "新闻"], "gender": "女", "lang": "普通话",
         "intro": "示例发音人：适合新闻与资讯", "color": "#8e7cff"},
    ],
    "voiceDetail": {
        "emotions": ["平静", "温柔", "开心", "悲伤"],
        "styles": ["旁白", "短视频", "有声书", "客服"],
        "sampleText": "这是一段离线 Mock 的示例试听文本。",
        "works": [
            {"id": "w-001", "title": "示例作品：城市夜话（匿名）", "plays": 12000},
            {"id": "w-002", "title": "示例作品：清晨电台（匿名）", "plays": 8600},
        ],
    },
}

with open(os.path.join(OUT, "services.json"), "w", encoding="utf-8") as f:
    json.dump(SERVICES, f, ensure_ascii=False, indent=1)

manifest["localServices"] = {
    "file": "services.json",
    "anonymous": True,
    "production": False,
    "note": "V17/V18 本地业务 Mock：/api/* 全部由 mock_server.mjs 本地响应，未匹配 404，不转发生产",
    "endpoints": [
        "GET /api/health",
        "POST /api/extract/link", "POST /api/extract/file", "GET /api/extract/history",
        "POST /api/video/parse",
        "GET /api/wallet", "GET /api/vip/plans", "GET /api/order/list", "POST /api/cdk/redeem",
        "GET /api/voice/search", "GET /api/voice/detail",
    ],
}

# 静态资源计数
asset_dir = os.path.join(ROOT, "miniprogram", "assets")
if os.path.isdir(asset_dir):
    manifest["staticAssets"]["count"] = len([f for f in os.listdir(asset_dir) if os.path.isfile(os.path.join(asset_dir, f))])

with open(os.path.join(OUT, "manifest.json"), "w", encoding="utf-8") as f:
    json.dump(manifest, f, ensure_ascii=False, indent=1)

print("HAR 文件 %d，JSON fixtures %d，不重放接口 %d，敏感跳过 %d，静态资源 %d，本地服务端 %d" % (
    len(har_files), len(seen), len(manifest["noReplay"]),
    len(manifest["skippedSensitive"]), manifest["staticAssets"]["count"],
    len(manifest["localServices"]["endpoints"])))
