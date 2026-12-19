// V16 P0-5：高阶版 H5 集成页。
// V20：默认地址、URL 白名单与受阻提示统一由集中环境配置 env.js 决定（tools/build_env.py 注入）：
//   offline     → 仅允许环回 http://127.0.0.1|localhost（mode=local-dev），urlCheck=false；
//   device-test → 仅允许 allowedHosts 白名单内 HTTPS 业务域名（mode=configured），urlCheck=true；
//   未配置/不在白名单 → mode=blocked，显示受阻提示，绝不加载任意外部 URL、不静默回退其他环境。
const env = require('../../env.js')

function parseUrl(url) {
  const m = /^(https?):\/\/([^/:?#]+)(?::(\d+))?/i.exec(String(url || ''))
  return m ? { scheme: m[1].toLowerCase(), host: m[2].toLowerCase() } : null
}

function checkWebviewUrl(url) {
  if (!env.configured || !env.webviewBase) {
    return { ok: false, mode: 'blocked', reason: env.blockedReason || '受阻：当前环境未配置 WebView 业务域名' }
  }
  const p = parseUrl(url)
  if (!p) return { ok: false, mode: 'blocked', reason: '受阻：WebView 地址格式非法（需完整的 http/https 地址）' }
  if (env.offline) {
    if (p.scheme === 'http' && (p.host === '127.0.0.1' || p.host === 'localhost')) return { ok: true, mode: 'local-dev', reason: '' }
    return { ok: false, mode: 'blocked', reason: '受阻：本地离线版只允许环回地址（127.0.0.1 / localhost）的 WebView 地址，已拒绝：' + url }
  }
  const allow = (env.allowedHosts || []).map((h) => String(h).toLowerCase())
  if (p.scheme !== 'https') {
    return { ok: false, mode: 'blocked', reason: '受阻：真机测试版只允许 HTTPS 业务域名，已拒绝：' + url }
  }
  if (allow.indexOf(p.host) < 0) {
    return { ok: false, mode: 'blocked', reason: '受阻：' + p.host + ' 不在授权 HTTPS 业务域名白名单（allowedHosts）内，已拒绝：' + url }
  }
  return { ok: true, mode: 'configured', reason: '' }
}

Page({
  data: {
    h5Url: '',
    h5Base: env.webviewBase || '',
    // 集成状态：local-dev=本地 H5（offline，urlCheck:false）；configured=授权 HTTPS 业务域名；blocked=未配置/被白名单拒绝
    mode: 'blocked',
    blocked: false,
    blockedReason: '',
  },
  onLoad(query) {
    const def = env.configured && env.webviewBase ? env.webviewBase + '/' : ''
    const want = query && query.url ? String(query.url) : def
    const chk = checkWebviewUrl(want)
    if (chk.ok) {
      this.setData({ h5Url: want, mode: chk.mode, blocked: false, blockedReason: '' })
    } else {
      console.warn('[env] webview blocked:', chk.reason)
      this.setData({ h5Url: '', mode: 'blocked', blocked: true, blockedReason: chk.reason })
    }
  },
  // H5 → 小程序：高阶版通过 wx.miniProgram 返回时触发（web-view bindmessage 等价由 H5 postMessage）
  onMessage(e) {
    const d = (e && e.detail && e.detail.data) || []
    const last = d[d.length - 1]
    if (last && last.action === 'back') this.goBack()
  },
  goBack() {
    if (getCurrentPages().length > 1) wx.navigateBack()
    else wx.reLaunch({ url: '/pages/editor/editor' })
  },
  onShareAppMessage() { return { title: '魔音工坊高阶版（本地重建）', path: '/pkg-audition/integrated/integrated' } },
})
