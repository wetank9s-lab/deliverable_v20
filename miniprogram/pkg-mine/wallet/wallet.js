// V17 自建功能页：我的钱包（原创设计 + 本地 Mock：GET /api/wallet）
// V20：API 地址统一来自集中环境配置 env.js（tools/build_env.py 注入）
const env = require('../../env.js')

Page({
  data: {
    state: 'wallet',
    loading: true,
    error: '',
    wallet: null,
    tab: 'coupons',
  },

  onLoad(query) {
    this.applyState((query && query.state) || 'wallet')
    this.loadWallet()
  },

  applyState(name) {
    if (name !== 'wallet') return false
    this.setData({ state: name })
    return true
  },

  loadWallet() {
    if (!env.configured || !env.apiBase) {
      this.setData({ loading: false, error: env.blockedReason || '当前环境未配置测试 API', wallet: null })
      return
    }
    this.setData({ loading: true, error: '' })
    wx.request({
      url: env.apiBase + '/api/wallet',
      method: 'GET',
      success: (res) => {
        if (res.statusCode === 200 && res.data) {
          this.setData({ loading: false, error: '', wallet: res.data })
        } else {
          this.setData({ loading: false, error: (res.data && res.data.message) || '钱包数据加载失败（模拟）', wallet: null })
        }
      },
      fail: () => this.setData({ loading: false, error: '无法连接' + (env.offline ? '本地 Mock 服务（' + env.apiBase + '）' : '测试 API（' + env.apiBase + '）'), wallet: null }),
    })
  },

  onTab(e) {
    const tab = (e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.tab) || 'coupons'
    this.setData({ tab })
  },

  onEntry(e) {
    const id = (e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.id) || ''
    if (id === 'coupons') { this.setData({ tab: 'coupons' }); return }
    if (id === 'bills') { this.setData({ tab: 'bills' }); return }
    if (id === 'recharge' || id === 'withdraw') {
      wx.showToast({ title: '离线重建不接入真实支付/提现（' + id + '）', icon: 'none' })
      return
    }
    wx.showToast({ title: '仅本地演示（' + id + '）', icon: 'none' })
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
