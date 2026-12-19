// V17：文案提取 H5 业务容器（小程序侧仅负责容器/标题/模式路由；业务状态在 /extract.html）
// V20：WebView 地址统一来自集中环境配置 env.js（tools/build_env.py 注入），源码不硬编码主机
const env = require('../../env.js')
const STATE_MODE = {
  'link-extract-panel': 'link',
  'file-extract-panel': 'file',
  'history-extract': 'history',
}

Page({
  data: {
    state: 'link-extract-panel',
    mode: 'link',
    h5Url: '',
    h5Base: env.webviewBase || '',
    blocked: false,
    blockedReason: '',
    container: 'mini-program-web-view',
    navTitle: '文案提取',
  },

  onLoad(query) {
    const st = query && STATE_MODE[query.state] ? query.state : 'link-extract-panel'
    // V19：支持 &id=<记录id> 深链直达提取历史详情（与 H5 路由 ?mode=history&id= 一致）
    const id = query && query.id ? String(query.id) : ''
    this._id = /^[A-Za-z0-9_-]{1,40}$/.test(id) ? id : ''
    this.applyState(st, query && query.mode)
  },

  applyState(name, modeOverride) {
    if (!STATE_MODE[name]) return false
    const mode = (modeOverride && ['link', 'file', 'history'].indexOf(modeOverride) >= 0) ? modeOverride : STATE_MODE[name]
    // V18：与参考产品一致，链接/文件提取标题为「文案提取」，提取历史为「提取历史」（H5 内不再自绘标题，避免重复导航栏）
    const navTitle = mode === 'history' ? '提取历史' : '文案提取'
    const id = mode === 'history' && this._id ? '&id=' + encodeURIComponent(this._id) : ''
    // 环境未配置（如真机测试版未填 HTTPS 业务域名）→ 受阻提示，不加载任何 web-view、不静默回退其他环境
    const base = env.configured && env.webviewBase ? env.webviewBase : ''
    const blocked = !base
    if (blocked) console.warn('[env] webview blocked:', env.blockedReason || 'webviewBase not configured')
    this.setData({
      state: name,
      mode,
      navTitle,
      blocked,
      blockedReason: blocked ? (env.blockedReason || '受阻：当前环境未配置 WebView 业务域名') : '',
      h5Url: blocked ? '' : base + '/extract.html?mode=' + mode + id,
    })
    this.syncTitle()
    return true
  },

  onShow() { this.syncTitle() },
  onReady() { this.syncTitle() },

  // V18：原生导航标题（链接/文件提取=「文案提取」，提取历史=「提取历史」）。onLoad 内直接调用会被页面 json 默认标题覆盖，
  // 因此在 onShow/onReady 与 applyState 后统一同步一次。
  syncTitle() {
    const title = this.data.navTitle || '文案提取'
    if (typeof wx !== 'undefined' && wx.setNavigationBarTitle) wx.setNavigationBarTitle({ title })
  },

  onMessage(e) {
    const d = (e && e.detail && e.detail.data) || []
    const last = d[d.length - 1]
    if (last && last.action === 'back' && getCurrentPages().length > 1) wx.navigateBack()
  },

  onShareAppMessage() { return { title: '文案提取（本地重建）', path: '/pkg-tool/extract/extract' } },
})
