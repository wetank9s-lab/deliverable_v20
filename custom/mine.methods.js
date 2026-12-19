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
