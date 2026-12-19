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
