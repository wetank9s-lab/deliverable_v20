// V17 自建功能页：会员中心（原创设计 + 本地 Mock：GET /api/vip/plans）
// 不发起真实下单/支付/会员开通；「立即开通」仅本地提示。
// V20：API 地址统一来自集中环境配置 env.js（tools/build_env.py 注入）
const env = require('../../env.js')
const OK_STATES = ['vip-service', 'vip-center']
const GROUPS = [
  { id: 'premium', label: '高级版' },
  { id: 'standard', label: '标准版' },
  { id: 'wordpack', label: '字数包' },
]

Page({
  data: {
    state: 'vip-center',
    loading: true,
    error: '',
    vip: null,
    groups: GROUPS,
    selectedGroup: 'premium',
    plans: [],
    selectedPlan: null,
    showWelfare: false,
  },

  onLoad(query) {
    const want = (query && query.state) || 'vip-center'
    this.applyState(OK_STATES.indexOf(want) >= 0 ? want : 'vip-center')
    this.loadPlans()
  },

  applyState(name) {
    if (OK_STATES.indexOf(name) < 0) return false
    this.setData({ state: name, showWelfare: name === 'vip-service' })
    return true
  },

  loadPlans() {
    if (!env.configured || !env.apiBase) {
      this.setData({ loading: false, error: env.blockedReason || '当前环境未配置测试 API', vip: null, plans: [] })
      return
    }
    this.setData({ loading: true, error: '' })
    wx.request({
      url: env.apiBase + '/api/vip/plans',
      method: 'GET',
      success: (res) => {
        if (res.statusCode === 200 && res.data) {
          const vip = res.data
          const plans = (vip.plans || []).filter((p) => p.group === this.data.selectedGroup)
          this.setData({
            loading: false, error: '', vip, plans,
            selectedPlan: plans[0] || null,
          })
        } else {
          this.setData({ loading: false, error: (res.data && res.data.message) || '会员套餐加载失败（模拟）' })
        }
      },
      fail: () => this.setData({ loading: false, error: '无法连接' + (env.offline ? '本地 Mock 服务（' + env.apiBase + '）' : '测试 API（' + env.apiBase + '）') }),
    })
  },

  onGroup(e) {
    const id = (e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.id) || 'premium'
    const plans = ((this.data.vip && this.data.vip.plans) || []).filter((p) => p.group === id)
    this.setData({ selectedGroup: id, plans, selectedPlan: plans[0] || null })
  },

  onSelectPlan(e) {
    const id = (e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.id) || ''
    const hit = (this.data.plans || []).find((p) => p.id === id)
    if (hit) this.setData({ selectedPlan: hit })
  },

  onGiveUpWelfare() { this.applyState('vip-center') },

  onCompare() {
    const features = ((this.data.vip && this.data.vip.plans) || [])
      .filter((p) => p.group === 'standard' || p.group === 'premium')
      .map((p) => p.name + '：' + p.features.length + ' 项示例权益')
    wx.showModal({ title: '权益对比（本地 Mock）', content: features.join('\n'), showCancel: false })
  },

  onBuy() {
    const p = this.data.selectedPlan
    wx.showToast({ title: '离线 Mock 不发起真实下单/支付/会员开通' + (p ? '（' + p.name + '）' : ''), icon: 'none' })
  },

  noop() {},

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
