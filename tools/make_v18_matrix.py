# -*- coding: utf-8 -*-
"""V18：汇总 WebView 独立验收结果 → verification/report/v18_webview_matrix.json
输入：webview_v18.json（H5 独立 99 项 + 参考像素对比）、webview_v18_native.json（容器内显示）、media_audit.json、pages.index.json
"""
import io
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REP = os.path.join(ROOT, 'verification', 'report')


def load(name):
    p = os.path.join(REP, name)
    return json.load(io.open(p, encoding='utf-8')) if os.path.exists(p) else {}


h5 = load('webview_v18.json')
nat = load('webview_v18_native.json')
media = load('media_audit.json')

# 小程序容器（原生页）↔ 内部 H5 页面 / 路由 / 业务视图 清单（与 V18 交付报告 §2 一致）
CONT = [
    {'container': 'pkg-tool/extract/extract', 'title': '文案提取', 'states': ['link-extract-panel'],
     'h5': 'http://127.0.0.1:5180/extract.html?mode=link', 'h5View': '链接提取文案（LinkExtractView）', 'apis': ['POST /api/extract/link']},
    {'container': 'pkg-tool/extract/extract', 'title': '文案提取', 'states': ['file-extract-panel'],
     'h5': 'http://127.0.0.1:5180/extract.html?mode=file', 'h5View': '文件提取文案（FileExtractView）', 'apis': ['POST /api/extract/file']},
    {'container': 'pkg-tool/extract/extract', 'title': '提取历史', 'states': ['history-extract'],
     'h5': 'http://127.0.0.1:5180/extract.html?mode=history[&id=<记录id>]', 'h5View': '提取历史（HistoryView：列表 / 筛选 / 详情 / + 弹层）', 'apis': ['GET /api/extract/history']},
    {'container': 'pkg-mine/order/order', 'title': '消费记录', 'states': ['records'],
     'h5': 'http://127.0.0.1:5180/order.html?tab=invoiceable|invoiced|other&month=YYYY-MM',
     'h5View': '消费记录（OrderRecordsView：三段标签 / 月份选择 / 详情 / 申请开票提示）', 'apis': ['GET /api/order/list?type=all&invoice=&month=']},
    {'container': 'pkg-mine/order/order', 'title': '开票历史（网页标题）', 'states': ['records（H5 内部路由 view=invoices）'],
     'h5': 'http://127.0.0.1:5180/order.html?view=invoices', 'h5View': '开票历史（InvoiceHistoryView）', 'apis': ['GET /api/order/list?type=all&invoice=invoiced']},
    {'container': 'pkg-audition/integrated/integrated', 'title': '高阶版配音', 'states': ['integrated'],
     'h5': 'http://127.0.0.1:5180/', 'h5View': '高阶版编辑器 H5（V13 已验收，V18 不整改）', 'apis': ['本地 Mock（只读素材/发音人）']},
    {'container': 'pkg-audition/audition-web/audition-web', 'title': '（无 web-view）', 'states': ['default'],
     'h5': '—', 'h5View': '空 page-root，无实际 web-view 节点（采集 WXML 佐证）', 'apis': []},
]

out = {
    'generatedAt': nat.get('at') or h5.get('at'),
    'version': 'V18',
    'containers': CONT,
    'h5Standalone': {
        'verdict': h5.get('verdict'), 'total': h5.get('total'), 'failed': h5.get('failed'),
        'groups': h5.get('groups'), 'tool': h5.get('tool'),
        'refCompare': {k: {'mae': v.get('mae'), 'badPct': v.get('badPct'), 'ref': v.get('ref'), 'shot': v.get('shot'), 'shotDpr': v.get('shotDpr')}
                       for k, v in (h5.get('refCompare') or {}).items()},
        'geometry': h5.get('geometry'),
        'screenshots': len(h5.get('screenshots') or {}),
    },
    'containerDisplay': {
        'verdict': nat.get('verdict'), 'total': nat.get('total'), 'failed': nat.get('failed'), 'tool': nat.get('tool'),
        'steps': {k: {'route': v.get('route'), 'state': v.get('state'), 'mode': v.get('mode'), 'navTitle': v.get('navTitle'),
                      'h5Url': v.get('h5Url'), 'shot': (v.get('shot') or {}).get('file'), 'size': [(v.get('shot') or {}).get('width'), (v.get('shot') or {}).get('height')]}
                  for k, v in (nat.get('steps') or {}).items() if isinstance(v, dict) and 'route' in v},
    },
    'mediaAudit': {'pngTotal': media.get('pngTotal'), 'suspects': len(media.get('suspects') or []), 'verdict': media.get('verdict')},
    'checksTotal': (h5.get('total') or 0) + (nat.get('total') or 0),
    'checksFailed': (h5.get('failed') or 0) + (nat.get('failed') or 0),
}
out['verdict'] = 'PASS' if out['checksFailed'] == 0 and out['h5Standalone']['verdict'] == 'PASS' and 'PASS' in str(out['containerDisplay']['verdict']) else 'REVIEW'
with io.open(os.path.join(REP, 'v18_webview_matrix.json'), 'w', encoding='utf-8') as f:
    json.dump(out, f, ensure_ascii=False, indent=1)
print(json.dumps({'verdict': out['verdict'], 'checksTotal': out['checksTotal'], 'checksFailed': out['checksFailed'],
                  'refCompare': {k: [v['mae'], v['badPct']] for k, v in out['h5Standalone']['refCompare'].items()},
                  'container': out['containerDisplay']['verdict'], 'media': out['mediaAudit']}, ensure_ascii=False))
