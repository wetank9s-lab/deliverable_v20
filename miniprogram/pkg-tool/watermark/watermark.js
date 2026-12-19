// V17 自建功能页：一键解析视频（原创设计 + 本地 Mock）
// 仅访问集中环境配置的本地 Mock / 已授权测试 API（env.js）；不解析真实第三方链接、不下载、不访问生产服务。
// V20：地址统一来自集中环境配置 env.js（tools/build_env.py 注入）
const env = require('../../env.js')
const OK_STATES = ['onekey-parse']

Page({
  data: {
    state: 'onekey-parse',
    url: '',
    busy: false,
    error: '',
    notice: '',
    result: null,
    helpVisible: false,
  },

  onLoad(query) {
    const want = (query && query.state) || 'onekey-parse'
    this.applyState(OK_STATES.indexOf(want) >= 0 ? want : 'onekey-parse')
  },

  applyState(name) {
    if (OK_STATES.indexOf(name) < 0) return false
    this.setData({ state: name })
    return true
  },

  onInput(e) {
    this.setData({ url: (e.detail && e.detail.value) || '', notice: '', error: '' })
  },

  onPaste() {
    wx.getClipboardData({
      success: (r) => this.setData({ url: r.data || '', notice: '', error: '' }),
      fail: () => this.setData({ notice: '读取剪贴板失败，请手动输入链接' }),
    })
  },

  onClear() {
    this.setData({ url: '', notice: '', error: '', result: null })
  },

  onHelp() { this.setData({ helpVisible: true }) },
  onCloseHelp() { this.setData({ helpVisible: false }) },
  noop() {},

  onParse() {
    const url = String(this.data.url || '').trim()
    if (!url) { this.setData({ notice: '请输入视频链接或图集链接', error: '', result: null }); return }
    if (!/^https?:\/\//i.test(url)) { this.setData({ notice: '链接格式不正确（需 http/https 开头）', error: '', result: null }); return }
    if (!env.configured || !env.apiBase) {
      this.setData({ busy: false, result: null, error: env.blockedReason || '当前环境未配置测试 API' })
      return
    }
    this.setData({ notice: '', busy: true, error: '', result: null })
    wx.request({
      url: env.apiBase + '/api/video/parse',
      method: 'POST',
      data: { url },
      header: { 'content-type': 'application/json' },
      success: (res) => {
        const d = res.data || {}
        if (res.statusCode === 200) {
          this.setData({ busy: false, result: d, error: '' })
        } else {
          this.setData({ busy: false, result: null, error: d.message || '解析失败（模拟）' })
        }
      },
      fail: () => this.setData({ busy: false, result: null, error: '无法连接' + (env.offline ? '本地 Mock 服务（' + env.apiBase + '）' : '测试 API（' + env.apiBase + '）') }),
    })
  },

  onPickFormat(e) {
    const id = (e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.id) || ''
    wx.showToast({ title: '离线 Mock 不提供真实下载：' + id, icon: 'none' })
  },

  onSave() {
    wx.showToast({ title: '演示模式：仅本地解析结果，无真实文件', icon: 'none' })
  },

  goBack() {
    if (getCurrentPages().length > 1) wx.navigateBack()
    else wx.reLaunch({ url: '/pkg-tool/tool/tool' })
  },

  measureAll() {
    return new Promise((resolve) => {
      const q = wx.createSelectorQuery().in(this)
      q.selectAll('.mn').fields({ rect: true, dataset: true, computedStyle: ['display'] }, (res) => {
        resolve((res || []).map((r) => ({
          eid: (r.dataset && r.dataset.eid) || '',
          x: Math.round(r.left * 100) / 100,
          y: Math.round(r.top * 100) / 100,
          w: Math.round(r.width * 100) / 100,
          h: Math.round(r.height * 100) / 100,
          display: (r.display || '').trim(),
        })))
      }).exec()
    })
  },
})
