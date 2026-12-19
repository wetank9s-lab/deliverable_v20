// V20：集中环境配置（由 tools/build_env.py 生成 env.js；custom 片段通过 env.* 读取地址，不含任何硬编码主机）
const env = require('../../env.js')
// 由 tools/build_mp.py 生成：状态切换 + 本地交互（事件绑定均为「推断」，采集只记录 DOM）
// 证据：live_capture/pages/pages__mine-new__mine-new/<state>/
// 小程序运行时不能 require JSON：状态数据由 build_mp.py 生成到 data.js
const DATA = require('./data.js')
const BASELINE = DATA.baseline
const STATES = DATA.states
const CARDS = DATA.cards

function clone(o) { return JSON.parse(JSON.stringify(o)) }

Page({
  data: {
    cls: clone(BASELINE.cls),
    sty: clone(BASELINE.sty),
    txt: clone(BASELINE.txt),
    src: clone(BASELINE.src),
    state: 'default',
    text: '',
    count: 0,
    q: '',
    tabIndex: 0,
    scrollTopVal: 0,
    curScrollTop: 0,
    busy: false,
  },

  onLoad(query) {
    const want = (query && query.state) || 'default'
    this.applyState(STATES[want] ? want : 'default')
    if (this.onCustomLoad) this.onCustomLoad(query || {})
  },

  /** 真实滚动事件：只记录当前 scrollTop（不改绑定值，避免抖动） */
  onPageScroll(e) {
    const top = (e && e.detail && e.detail.scrollTop) || 0
    this.setData({ curScrollTop: Math.round(top) })
    if (this.onCustomScroll) this.onCustomScroll(top)
  },

  /** 真实滚动诊断：读取 scroll-view 的 scrollTop/scrollHeight/clientHeight/overflow/transform */
  measureScroll() {
    return new Promise((resolve) => {
      const q = wx.createSelectorQuery().in(this)
      q.select('.page-scroll').fields({
        rect: true, size: true, scrollOffset: true,
        computedStyle: ['overflow', 'overflowY', 'transform'],
      }, (r) => resolve(r || null)).exec()
      setTimeout(() => { try { resolve(null) } catch (e) {} }, 1500)
    })
  },

  /** 以采集到的差异还原某个状态（证据：live_capture/.../<state>） */
  applyState(name) {
    const st = STATES[name]
    if (!st) return false
    const cls = clone(BASELINE.cls)
    const sty = clone(BASELINE.sty)
    const txt = clone(BASELINE.txt)
    const src = clone(BASELINE.src)
    let text = st.textValue || ''
    for (const eid of Object.keys(st.overrides)) {
      const o = st.overrides[eid]
      if (o.cls !== undefined) cls[eid] = o.cls
      if (o.style !== undefined) sty[eid] = o.style
      if (o.src !== undefined) src[eid] = o.src
      if (o.text !== undefined) {
        if (eid === BASELINE.textEid) text = o.text
        else if (txt[eid] !== undefined) txt[eid] = o.text
      }
    }
    this.setData({ cls, sty, txt, src, text, count: text.length, state: name })
    if (this.afterApplyState) this.afterApplyState(name)
    return true
  },

  /** 输入（推断：原页面在 textarea 上绑定 input） */
  onInput(e) {
    const v = (e.detail && e.detail.value) || ''
    this.setData({ text: v, count: v.length })
  },

  /** 搜索（推断）：按卡片名称本地过滤，不发网络请求（V17：业务页可接管 onSearchBusiness） */
  onSearch(e) {
    if (this.onSearchBusiness) return this.onSearchBusiness(e)
    const q = ((e.detail && e.detail.value) || '').trim()
    const sty = clone(this.data.sty)
    const hit = []
    for (const c of CARDS) {
      const ok = !q || (c.name || '').indexOf(q) >= 0
      if (ok) hit.push(c.name)
      sty[c.eid] = ok ? (BASELINE.sty[c.eid] || '') : 'display: none'
    }
    this.setData({ q, sty, searchHits: hit.length })
  },

  /** 粘贴（推断；只读剪贴板，不写云端） */
  onPaste() {
    wx.getClipboardData({ success: (r) => this.onInput({ detail: { value: r.data || '' } }) })
  },

  /** 清空（推断；只清本地，不写云端） */
  onClear() {
    this.setData({ text: '', count: 0 })
  },

  /** 生成配音：会真实产生订单与扣费，重建工程不触发（采集约束） */
  onCompose() {
    wx.showToast({ title: '重建工程不发起合成', icon: 'none' })
  },

  /** 底部自定义 tabBar（推断：item 文本 → 路由） */
  goTab(e) {
    const to = e.currentTarget.dataset.to
    if (!to) return
    wx.reLaunch({ url: '/' + to })
  },

  goBack() {
    if (getCurrentPages().length > 1) wx.navigateBack()
    else wx.reLaunch({ url: '/pkg-tool/tool/tool' })
  },

  goPage(e) {
    const to = e.currentTarget.dataset.to
    if (to) wx.navigateTo({ url: '/' + to })
  },

  /**
   * 原生验收辅助：用官方 SelectorQuery 取全部节点的矩形与 display。
   * 只读、不改页面数据；返回 [{eid,cls,x,y,w,h,display}]（视口坐标，与采集 data-rect 同口径）。
   */
  measureAll() {
    return new Promise((resolve) => {
      const q = wx.createSelectorQuery().in(this)
      // 统一 .mn class 一次选中全部业务节点；dataset.eid 作锚点
      q.selectAll('.mn')
        .fields({ rect: true, dataset: true, computedStyle: ['display'] }, (res) => {
          resolve((res || []).map((r) => ({
            eid: (r.dataset && r.dataset.eid) || '',
            x: Math.round(r.left * 100) / 100,
            y: Math.round(r.top * 100) / 100,
            w: Math.round(r.width * 100) / 100,
            h: Math.round(r.height * 100) / 100,
            display: (r.display || '').trim(),
          })))
        })
        .exec()
    })
  },

  /** 页面内点按分发（data-tap 由 build_mp.py 注入，见 build_meta.json 的 tapMap） */
  onTap(e) {
    const t = e.currentTarget.dataset.tap
    const m = {}
    if (!t) return
    if (this.handleCustomTap && this.handleCustomTap(t, e)) return
    if (m[t] && m[t].state) { this.applyState(m[t].state); return }
    if (t === 'toast') { wx.showToast({ title: (m.toast && m.toast.text) || '重建工程仅本地演示', icon: 'none' }); return }
  },

  // ---- V17 业务交互（本地 Mock；文件 custom/mine.methods.js）----
  // V17 P1-1：我的页真实滚动 + P1-2 行内滚动诊断
  afterApplyState(name) {
    if (name === 'scrolled') this.setData({ scrollTopVal: 600 })
    else this.setData({ scrollTopVal: 0 })
    if (name === 'cdk-exchange') this.setData({ q: '', cdkErr: '', cdkMsg: '' })
  },

  /** 文本入口 → 页内弹层状态（如 CDK兑换） */
  handleCustomTap(t) {
    if (t === 'cdk-exchange') { this.applyState('cdk-exchange'); return true }
    return false
  },

  /** 输入接管：CDK 弹层输入框复用 q；其它输入不做本地过滤 */
  onSearchBusiness(e) {
    const v = (e && e.detail && e.detail.value) || ''
    if (this.data.state === 'cdk-exchange') {
      this.setData({ q: v, cdkErr: '', cdkMsg: '' })
    }
  },

  onCdkClose() { this.applyState('default'); this.setData({ q: '', cdkErr: '', cdkMsg: '' }) },
  onCdkPaste() {
    wx.getClipboardData({
      success: (r) => this.setData({ q: r.data || '', cdkErr: '', cdkMsg: '' }),
      fail: () => this.setData({ cdkErr: '读取剪贴板失败' }),
    })
  },
  onCdkClear() { this.setData({ q: '', cdkErr: '', cdkMsg: '' }) },

  /** CDK 兑换（仅本地 Mock / 已配置的测试 API，不触发任何生产兑换） */
  onCdkRedeem() {
    const code = String(this.data.q || '').trim()
    if (!code) { this.setData({ cdkErr: '请输入CDK兑换码', cdkMsg: '' }); return }
    if (!env.configured || !env.apiBase) {
      this.setData({ cdkBusy: false, cdkErr: env.blockedReason || '当前环境未配置测试 API', cdkMsg: '' })
      return
    }
    this.setData({ cdkBusy: true, cdkErr: '', cdkMsg: '' })
    wx.request({
      url: env.apiBase + '/api/cdk/redeem',
      method: 'POST',
      data: { code },
      header: { 'content-type': 'application/json' },
      success: (res) => {
        const d = res.data || {}
        if (res.statusCode === 200 && d.ok) {
          this.setData({ cdkBusy: false, cdkErr: '', cdkMsg: (d.message || '兑换成功（模拟）') + (d.reward ? '：' + d.reward.name : '') })
        } else {
          this.setData({ cdkBusy: false, cdkErr: d.message || '兑换失败（模拟）', cdkMsg: '' })
        }
      },
      fail: () => this.setData({ cdkBusy: false, cdkErr: '无法连接' + (env.offline ? '本地 Mock 服务（' + env.apiBase + '）' : '测试 API（' + env.apiBase + '）'), cdkMsg: '' }),
    })
  },
})
