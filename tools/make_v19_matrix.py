# -*- coding: utf-8 -*-
"""V19：汇总 WebView 收尾、全量回归与交付优化结果 → verification/report/v19_webview_matrix.json

输入（均在 verification/report/ 下，由对应脚本产出）：
  webview_v18.json            H5 独立回归（V18 原 99 项，V19 修正 FAB 几何断言）
  webview_v19.json            V19 新增 44 项（FAB / Toast / 时长三层 / 多视口 / 安全区 / 软键盘 / 小程序外壳）
  webview_v18_native.json     容器内 V18 14 项
  webview_v19_native.json     容器内 V19 22 项（含提取历史详情、开票历史、返回栈）
  native.json                 原生 13 页 / 27 状态 / 11 交互
  integration.json            高阶版 H5 集成
  h5_dist_audit.json          H5 生产产物裁剪与测试产物隔离
  h5_dist_smoke.json          H5 生产产物静态托管冒烟
  media_audit.json            交付截图审计
  ../mp_evidence/wxss_dedupe.json  WXSS 内联去重明细
"""
import io
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REP = os.path.join(ROOT, 'verification', 'report')
MiB = 1048576.0


def load(name, base=REP):
    p = os.path.join(base, name)
    return json.load(io.open(p, encoding='utf-8')) if os.path.exists(p) else {}


def dir_bytes(d):
    tot = 0
    n = 0
    for r, _, fs in os.walk(d):
        for f in fs:
            n += 1
            tot += os.path.getsize(os.path.join(r, f))
    return n, tot


h18 = load('webview_v18.json')
h19 = load('webview_v19.json')
n18 = load('webview_v18_native.json')
n19 = load('webview_v19_native.json')
nat = load('native.json')
integ = load('integration.json')
audit = load('h5_dist_audit.json')
smoke = load('h5_dist_smoke.json')
media = load('media_audit.json')
dedupe = load('wxss_dedupe.json', os.path.join(ROOT, 'mp_evidence'))

# 包体积（V19 去重前实测：23,743,462 字节 / 196 文件）
BEFORE_TOTAL, BEFORE_FILES = 23743462, 196
mp_files, mp_bytes = dir_bytes(os.path.join(ROOT, 'miniprogram'))
pkg = {'main': 0}
for r, _, fs in os.walk(os.path.join(ROOT, 'miniprogram')):
    for f in fs:
        p = os.path.join(r, f)
        rel = os.path.relpath(p, os.path.join(ROOT, 'miniprogram')).replace(os.sep, '/')
        top = rel.split('/')[0]
        key = top if top.startswith('pkg-') else 'main'
        pkg[key] = pkg.get(key, 0) + os.path.getsize(p)

nat_sum = nat.get('summary') or {}
sections = {
    'h5StandaloneV18': {'verdict': h18.get('verdict'), 'total': h18.get('total'), 'failed': h18.get('failed'), 'groups': h18.get('groups'),
                        'refCompare': {k: {'mae': v.get('mae'), 'badPct': v.get('badPct')} for k, v in (h18.get('refCompare') or {}).items()}},
    'h5StandaloneV19': {'verdict': h19.get('verdict'), 'total': h19.get('total'), 'failed': h19.get('failed'), 'groups': h19.get('groups'),
                        'durationEvidence': h19.get('durationEvidence'), 'screenshots': len(h19.get('screenshots') or {})},
    'containerV18': {'verdict': n18.get('verdict'), 'total': n18.get('total'), 'failed': n18.get('failed')},
    'containerV19': {'verdict': n19.get('verdict'), 'total': n19.get('total'), 'failed': n19.get('failed'),
                     'steps': {k: {'route': v.get('route'), 'state': v.get('state'), 'view': v.get('view'), 'navTitle': v.get('navTitle'),
                                   'h5Url': v.get('h5Url'), 'shot': (v.get('shot') or {}).get('file'),
                                   'size': [(v.get('shot') or {}).get('width'), (v.get('shot') or {}).get('height')]}
                               for k, v in (n19.get('steps') or {}).items() if isinstance(v, dict) and 'route' in v}},
    'nativeFull': {k: (nat.get('summary') or {}).get(k) for k in ('statesTotal', 'pagesTotal', 'interactionsTotal', 'verdict', 'hardFailStates', 'needsReviewCount', 'consoleErrorOrWarnCount', 'exceptionsCount', 'externalUrlHits')},
    'integration': {'verdict': integ.get('verdict'), 'appid': integ.get('appid'), 'conditions': integ.get('conditions')},
    'h5Dist': {'audit': audit, 'smoke': {'verdict': smoke.get('verdict'), 'total': smoke.get('total'), 'failed': smoke.get('failed')}},
    'wxssDedupe': {'sharedRules': dedupe.get('sharedRules'), 'sharedFile': dedupe.get('sharedFile'), 'sharedBytes': dedupe.get('sharedBytes'),
                   'removedRules': dedupe.get('removedRules'), 'removedChars': dedupe.get('removedChars'),
                   'pages': dedupe.get('pages'), 'removedFullCss': len(dedupe.get('removedFullCss') or [])},
    'packageSize': {
        'before': {'bytes': BEFORE_TOTAL, 'files': BEFORE_FILES, 'MiB': round(BEFORE_TOTAL / MiB, 2)},
        'after': {'bytes': mp_bytes, 'files': mp_files, 'MiB': round(mp_bytes / MiB, 2)},
        'savedBytes': BEFORE_TOTAL - mp_bytes, 'savedMiB': round((BEFORE_TOTAL - mp_bytes) / MiB, 2),
        'mainMiB': round(pkg['main'] / MiB, 2),
        'subpackagesMiB': {k: round(v / MiB, 2) for k, v in sorted(pkg.items(), key=lambda x: -x[1]) if k != 'main'},
        'assets': {'files': sum(1 for r, _, fs in os.walk(os.path.join(ROOT, 'miniprogram', 'assets')) for _ in fs),
                   'bytes': dir_bytes(os.path.join(ROOT, 'miniprogram', 'assets'))[1]},
        'evidenceOutOfPackageBytes': dir_bytes(os.path.join(ROOT, 'mp_evidence'))[1],
    },
    'wxssDedupeVerification': {
        'nativeStatesAfterDedupe': nat_sum.get('statesTotal'),
        'hardFailStates': nat_sum.get('hardFailStates'),
        'needsReviewCount': nat_sum.get('needsReviewCount'),
        'distinctPixelHashes': nat_sum.get('pngPixelHashStates'),
        'rgbaCollisionCount': nat_sum.get('rgbaCollisionCount'),
        'consoleErrorOrWarnCount': nat_sum.get('consoleErrorOrWarnCount'),
        'exceptionsCount': nat_sum.get('exceptionsCount'),
        'visualSpotCheck': [
            'verification/shots/native_voice-shop__default.png（pkg-shop：原 59 条 base64 规则全部移至 common，页面仍完整显示 ♡ / ▶ / 标签 / 筛选图标）',
            'verification/shots/native_voice-shop-store__tab-sound.png（pkg-shop-store：同样仅经 @import 加载共享规则，头像 / 会员限免标 / 图标完整）',
        ],
        'note': '真实开发者工具中对去重后的 miniprogram/ 重跑原生 13 页 27 状态 + 11 交互全部 PASS；子包页面通过 @import 主包 common 文件加载共享 base64 规则，视觉抽查正常。未做「去重前 vs 去重后」同口径自动像素 A/B（去重前原生批次为 149×321 缩略图，当前为 289×625 整屏，口径不同不作比较）。',
    },
    'mediaAudit': {'pngTotal': media.get('pngTotal'), 'suspects': len(media.get('suspects') or []), 'verdict': media.get('verdict')},
}

total = sum((s.get('total') or 0) for s in (h18, h19, n18, n19))
failed = sum((s.get('failed') or 0) for s in (h18, h19, n18, n19))
nat_sum = nat.get('summary') or {}
all_pass = (
    h18.get('verdict') == 'PASS' and h19.get('verdict') == 'PASS'
    and 'PASS' in str(n18.get('verdict')) and 'PASS' in str(n19.get('verdict'))
    and nat_sum.get('verdict') == 'PASS' and 'PASS' in str(integ.get('verdict'))
    and smoke.get('verdict') == 'PASS' and not audit.get('testArtifactsInDist')
    and failed == 0
)
sections['checksTotal'] = total
sections['checksFailed'] = failed
sections['nativeStates'] = nat_sum.get('statesTotal')
sections['nativeInteractions'] = nat_sum.get('interactionsTotal')
sections['verdict'] = 'PASS' if all_pass else 'REVIEW'
out = {'generatedAt': max(filter(None, [h19.get('at'), n19.get('at'), smoke.get('at'), nat.get('finishedAt')] or [''])), 'version': 'V19', **sections}
with io.open(os.path.join(REP, 'v19_webview_matrix.json'), 'w', encoding='utf-8') as f:
    json.dump(out, f, ensure_ascii=False, indent=1)
print(json.dumps({'verdict': out['verdict'], 'checksTotal': total, 'checksFailed': failed,
                  'h5_v18': [h18.get('total'), h18.get('failed')], 'h5_v19': [h19.get('total'), h19.get('failed')],
                  'native_v18': [n18.get('total'), n18.get('failed')], 'native_v19': [n19.get('total'), n19.get('failed')],
                  'states': nat_sum.get('statesTotal'), 'interactions': nat_sum.get('interactionsTotal'),
                  'integration': integ.get('verdict'), 'distSmoke': smoke.get('verdict'),
                  'pkg': [out['packageSize']['before']['bytes'], out['packageSize']['after']['bytes'], out['packageSize']['savedBytes']],
                  'dedupeVerify': out['wxssDedupeVerification']['nativeStatesAfterDedupe']}, ensure_ascii=False))
