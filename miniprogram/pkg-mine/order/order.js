// V17：消费记录 H5 业务容器（小程序侧仅负责容器/标题；业务状态在 /order.html 模块）
// V20：WebView 地址统一来自集中环境配置 env.js（tools/build_env.py 注入），源码不硬编码主机
const env = require('../../env.js')
const OK_STATES = ['records']
const OK_VIEWS = ['', 'invoices']

Page({
  data: {
    state: 'records',
    view: '',
    h5Url: '',
    h5Base: env.webviewBase || '',
    blocked: false,
    blockedReason: '',
    container: 'mini-program-web-view',
    navTitle: '消费记录',
  },

  onLoad(query) {
    const want = (query && query.state) || 'records'
    const view = query && query.view === 'invoices' ? 'invoices' : ''
    this._view = OK_VIEWS.indexOf(view) >= 0 ? view : ''
    this.applyState(OK_STATES.indexOf(want) >= 0 ? want : 'records')
  },

  applyState(name) {
    if (OK_STATES.indexOf(name) < 0) return false
    // V19：支持 ?view=invoices 深链直达开票历史子页（与 H5 路由 ?view=invoices 一致），原生标题同步为「开票历史」
    const view = this._view || ''
    const navTitle = view === 'invoices' ? '开票历史' : '消费记录'
    const base = env.configured && env.webviewBase ? env.webviewBase : ''
    const blocked = !base
    if (blocked) console.warn('[env] webview blocked:', env.blockedReason || 'webviewBase not configured')
    this.setData({
      state: name,
      view,
      navTitle,
      blocked,
      blockedReason: blocked ? (env.blockedReason || '受阻：当前环境未配置 WebView 业务域名') : '',
      h5Url: blocked ? '' : base + '/order.html' + (view === 'invoices' ? '?view=invoices' : ''),
    })
    this.syncTitle()
    return true
  },

  onShow() { this.syncTitle() },
  onReady() { this.syncTitle() },

  syncTitle() {
    const title = this.data.navTitle || '消费记录'
    if (typeof wx !== 'undefined' && wx.setNavigationBarTitle) wx.setNavigationBarTitle({ title })
  },

  onMessage(e) {
    const d = (e && e.detail && e.detail.data) || []
    const last = d[d.length - 1]
    if (last && last.action === 'back' && getCurrentPages().length > 1) wx.navigateBack()
  },

  onShareAppMessage() { return { title: '消费记录（本地重建）', path: '/pkg-mine/order/order' } },
})
