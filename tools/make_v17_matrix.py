# -*- coding: utf-8 -*-
"""V17：汇总所有验收报告 → verification/report/v17_coverage_matrix.json（机器可读覆盖矩阵）"""
import json, os, io
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REP = os.path.join(ROOT, 'verification', 'report')

def load(name):
    p = os.path.join(REP, name)
    return json.load(io.open(p, encoding='utf-8')) if os.path.exists(p) else {}

pages = json.load(io.open(os.path.join(ROOT, 'pages.index.json'), encoding='utf-8'))
native = load('native.json')
mpgeo = load('mp_geometry.json')
h5cmp = load('h5_compare.json')
h5mod = load('h5_modules.json')
integ = load('integration.json')
inter = load('interactions.json')
media = load('media_audit.json')

STATE_TRIGGER_DESC = {
    'editor': 'snapshot:applyState(?state=)，text-input 另含真实 onInput',
    'tool': 'default 快照；scrolled = 真实 scroll-view scrollTop',
    'voice-shop': '快照',
    'voice-shop-store': 'search-focus = 原生 input focus + bindfocus 事件；search-empty/voice-detail = 快照 + 动态层',
    'mine-new': 'scrolled = 真实 scroll-view scrollTop；cdk-exchange = 真实弹层片段 + onCdkRedeem mock',
    'watermark': '自建页（原创）；真实 onInput/onParse/onHelp 交互 + 本地 Mock',
    'extract': 'WebView 容器页；业务 UI 在 H5 extract.html?mode=link|file|history',
    'wallet': '自建页（原创）；真实 onTab/onEntry + 本地 Mock /api/wallet',
    'recharge-vip': '自建页（原创）；福利弹窗/分组/选择/放弃 真实事件 + 本地 Mock /api/vip/plans',
    'order': 'WebView 容器页；业务 UI 在 H5 order.html',
}

matrix = []
for info in pages:
    rec = {'id': info['id'], 'page': info['page'], 'compilePath': info.get('compilePath'), 'pkg': info.get('pkg'),
           'custom': bool(info.get('custom')), 'webview': bool(info.get('webview')), 'states': []}
    for st in info['states']:
        n = ((native.get('pages') or {}).get(info['id'], {}).get('states') or {}).get(st, {})
        geo = mpgeo.get(info['id'] + '__' + st, {})
        srec = {
            'state': st,
            'trigger': n.get('trigger'),
            'compiled': bool(n.get('compiled')),
            'nativeScreenshot': n.get('screenshot'),
            'pngSha256': n.get('sha256'),
            'pngPixelHash': (n.get('pixelHash') or {}).get('rgbaSha256'),
            'preShotHardFail': n.get('preShotHardFail') or [],
            'stateCheckOk': (n.get('stateCheck') or {}).get('ok'),
            'stateCheckFailed': (n.get('stateCheck') or {}).get('failed') or [],
            'hashCollision': bool(n.get('hashCollision')),
            'hashCollisionTransient': bool(n.get('hashCollisionTransient')),
            'geometry': n.get('geometry') or ('skipped' if geo.get('skipped') else None),
            'geometrySkipReason': n.get('geometrySkipReason') or geo.get('reason'),
            'shimGeometryCoverage': geo.get('coverage'),
            'shimExactRate': geo.get('exactRate'),
            'shimDisplayMatchRate': geo.get('displayMatchRate'),
            'triggerNote': STATE_TRIGGER_DESC.get(info['id']),
        }
        rec['states'].append(srec)
    matrix.append(rec)

out = {
    'generatedAt': '2026-12-18',
    'version': 'V17',
    'totals': {
        'miniprogramPages': len(pages),
        'miniprogramStates': sum(len(p['states']) for p in matrix),
        'miniprogramCustomPages': sum(1 for p in matrix if p['custom']),
        'miniprogramWebviewStates': native.get('summary', {}).get('webviewStates'),
        'h5CapturedStates': len(h5cmp) if isinstance(h5cmp, dict) else None,
        'h5ModuleChecks': h5mod.get('total'),
        'h5ModuleFailed': h5mod.get('failed'),
        'nativeInteractions': native.get('summary', {}).get('interactionsTotal'),
        'nativeInteractionFailures': native.get('summary', {}).get('interactionFailures'),
        'v16InteractionCases': inter.get('summary', {}).get('passed'),
        'integrationSteps': len(integ.get('steps', {})),
        'mediaPngTotal': media.get('pngTotal'),
        'mediaSuspects': len(media.get('suspects', [])),
    },
    'nativeSummary': native.get('summary'),
    'nativeNetworkIsolation': {
        'externalUrlHits': native.get('summary', {}).get('externalUrlHits'),
        'mockCallsDelta': native.get('summary', {}).get('mockCallsDelta'),
        'mockMissDelta': native.get('summary', {}).get('mockMissDelta'),
        'forwardedExternalRequests': (native.get('networkIsolation') or {}).get('forwardedExternalRequests'),
    },
    'h5Compare': {k: {
        'pixel': {'badRatio': (v.get('pixel') or {}).get('badRatio'), 'badPixels': (v.get('pixel') or {}).get('badPixels'), 'meanAbsDiff': (v.get('pixel') or {}).get('meanAbsDiff')},
        'geometry': {kk: (v.get('geometry') or {}).get(kk) for kk in ('evidenceCount', 'rebuiltCount', 'matched', 'exact', 'within1px', 'within2px', 'over2px', 'exactRatio', 'within2pxRatio')},
    } for k, v in (h5cmp.items() if isinstance(h5cmp, dict) else []) if isinstance(v, dict)},
    'h5Modules': {'failed': h5mod.get('failed'), 'total': h5mod.get('total'), 'verdict': h5mod.get('verdict'), 'screenshots': h5mod.get('screenshots')},
    'integration': {k: {'ok': v.get('ok')} for k, v in (integ.get('steps') or {}).items()},
    'interactionsV16': inter.get('summary'),
    'mediaAudit': {'pngTotal': media.get('pngTotal'), 'pngWithTextChunks': media.get('pngWithTextChunks'), 'suspects': len(media.get('suspects', [])), 'verdict': media.get('verdict')},
    'pages': matrix,
}
with io.open(os.path.join(REP, 'v17_coverage_matrix.json'), 'w', encoding='utf-8') as f:
    json.dump(out, f, ensure_ascii=False, indent=1)
print(json.dumps({k: out[k] for k in ('totals', 'nativeNetworkIsolation', 'h5Modules', 'integration', 'interactionsV16', 'mediaAudit')}, ensure_ascii=False))
print('h5Compare', json.dumps(out['h5Compare'], ensure_ascii=False)[:600])
