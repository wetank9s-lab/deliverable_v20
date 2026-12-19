  // V17 P1-1：工具页真实滚动（scroll-view，scroll-top 驱动，非 transform 位移）
  afterApplyState(name) {
    if (name === 'scrolled') this.setData({ scrollTopVal: 600 })
    else this.setData({ scrollTopVal: 0 })
  },
  onCustomLoad() {
    // onLoad 已 applyState；若直接以 ?state=scrolled 打开，afterApplyState 已设置滚动目标
    this.setData({ curScrollTop: 0 })
  },
