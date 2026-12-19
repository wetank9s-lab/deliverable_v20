// V20：集中环境配置（由 tools/build_env.py 生成 env.js；custom 片段通过 env.* 读取地址，不含任何硬编码主机）
const env = require('../../env.js')
// 由 tools/build_mp.py 生成：状态切换 + 本地交互（事件绑定均为「推断」，采集只记录 DOM）
// 证据：live_capture/pages/pages__voice-shop__voice-shop/<state>/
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

  // ---- V17 业务交互（本地 Mock；文件 custom/shopstore.methods.js）----
  /** 搜索接管：本地 Mock 搜索（加载 / 成功过滤 / 空态 / 错误） */
  onSearchBusiness(e) {
    const q = String((e && e.detail && e.detail.value) || '').trim()
    if (!q) {
      this.setData({ q: '', searching: false, searchError: '', searchHits: null })
      if (this.data.state !== 'voice-detail' && this.data.state !== 'tab-sound') this.applyState('tab-sound')
      return
    }
    this.setData({ q, searching: true, searchError: '', searchHits: null })
    if (!env.configured || !env.apiBase) {
      this.setData({ searching: false, searchError: env.blockedReason || '当前环境未配置测试 API', searchHits: 0 })
      return
    }
    wx.request({
      url: env.apiBase + '/api/voice/search?q=' + encodeURIComponent(q),
      method: 'GET',
      success: (res) => {
        const d = res.data || {}
        const items = (res.statusCode === 200 && Array.isArray(d.items)) ? d.items : []
        if (res.statusCode !== 200) {
          this.setData({ searching: false, searchError: d.message || '搜索失败（模拟）', searchHits: 0 })
          return
        }
        if (!items.length) {
          this.applyState('search-empty')
          this.setData({ searching: false, searchError: '', searchHits: 0 })
          return
        }
        // 命中：恢复列表并只显示命中发音人（按 mock items 名称过滤）
        const names = items.map((x) => x.name)
        if (this.data.state !== 'tab-sound') this.applyState('tab-sound')
        const sty = JSON.parse(JSON.stringify(this.data.sty || {}))
        let hit = 0
        for (const c of CARDS) {
          const ok = names.some((n) => c.name.indexOf(n) >= 0 || n.indexOf(c.name) >= 0)
          if (ok) hit++
          sty[c.eid] = ok ? (BASELINE.sty[c.eid] || '') : 'display: none'
        }
        this.setData({ sty, searching: false, searchError: '', searchHits: hit })
      },
      fail: () => this.setData({ searching: false, searchError: '无法连接' + (env.offline ? '本地 Mock 搜索服务（' + env.apiBase + '）' : '测试 API（' + env.apiBase + '）'), searchHits: 0 }),
    })
  },
  onSearchRetry() {
    if (this.data.q) this.onSearchBusiness({ detail: { value: this.data.q } })
  },

  /** 发音人详情：查本地 Mock（搜索→详情），动态弹层（原创设计）；不替换证据态 voice-detail */
  onSpeaker(e) {
    const name = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.name) || ''
    if (!name) return
    this.setData({ detailVisible: true, detailLoading: true, detailError: '', detailSpeaker: null, detailName: name })
    if (!env.configured || !env.apiBase) {
      this.setData({ detailLoading: false, detailError: env.blockedReason || '当前环境未配置测试 API' })
      return
    }
    const base = env.apiBase
    wx.request({
      url: base + '/api/voice/search?q=' + encodeURIComponent(name),
      method: 'GET',
      success: (r1) => {
        const items = (r1.data && r1.data.items) || []
        const hit = items.find((x) => x.name === name) || items[0]
        if (!hit) { this.setData({ detailLoading: false, detailError: '发音人不存在（本地 Mock）' }); return }
        wx.request({
          url: base + '/api/voice/detail?id=' + encodeURIComponent(hit.id),
          method: 'GET',
          success: (r2) => {
            if (r2.statusCode !== 200 || !r2.data) {
              this.setData({ detailLoading: false, detailError: (r2.data && r2.data.message) || '详情加载失败（本地 Mock）' })
              return
            }
            this.setData({ detailLoading: false, detailError: '', detailSpeaker: r2.data })
          },
          fail: () => this.setData({ detailLoading: false, detailError: '无法连接' + (env.offline ? '本地 Mock 详情服务（' + env.apiBase + '）' : '测试 API（' + env.apiBase + '）') }),
        })
      },
      fail: () => this.setData({ detailLoading: false, detailError: '无法连接' + (env.offline ? '本地 Mock 搜索服务（' + env.apiBase + '）' : '测试 API（' + env.apiBase + '）') }),
    })
  },
  closeSpeakerDetail() { this.setData({ detailVisible: false }) },
  onDetailBack() { this.applyState('tab-sound'); this.setData({ detailVisible: false }) },
  noop() {},

  /** V17：搜索框聚焦/失焦真实事件（search-focus 状态 = 原生 input 聚焦，证据仅差闪烁光标） */
  onSearchFocus() { this.setData({ inputFocused: true, focusCount: (this.data.focusCount || 0) + 1 }) },
  onSearchBlur() { this.setData({ inputFocused: false }) },
})
