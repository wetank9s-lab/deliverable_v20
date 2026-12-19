<template>
  <div class="wv-page wv-order" data-testid="order-page">
    <!-- 发票订单分段：可开票订单 / 已开票订单 / 其他订单（参考截图结构） -->
    <nav class="wv-tabs" role="tablist" aria-label="订单类型">
      <button
        v-for="t in TABS" :key="t.id" type="button" role="tab"
        class="wv-tab" :class="{ active: tab === t.id }" :aria-selected="tab === t.id"
        :data-testid="'tab-' + t.id" @click="switchTab(t.id)"
      >{{ t.label }}</button>
    </nav>

    <!-- 月份选择 -->
    <button type="button" class="wv-month" data-testid="btn-month" aria-label="选择月份" @click="openMonth">
      <span data-testid="month-label">{{ monthLabel }}</span>
      <svg class="wv-caret" viewBox="0 0 12 8" width="12" height="8" aria-hidden="true"><path d="M0.5 0.5h11L6 7.5Z" fill="currentColor" /></svg>
    </button>

    <div v-if="loading" class="wv-state wv-recstate" data-testid="state-loading">
      <span class="wv-spinner"></span><span>正在加载消费记录…</span>
    </div>
    <div v-else-if="error" class="wv-state wv-recstate" data-testid="state-error">
      <p class="wv-errmsg">{{ error }}</p>
      <button type="button" class="wv-pillbtn paste" data-testid="btn-retry" @click="load">重试</button>
    </div>
    <div v-else-if="items.length === 0" class="wv-recempty" data-testid="state-empty">
      <EmptyRecordsArt />
      <p class="wv-recempty-msg" data-testid="empty-title">没有找到 {{ monthLabelShort }} 的相关记录</p>
      <button type="button" class="wv-linkbtn" data-testid="btn-repick-month" @click="openMonth">重新选择时间</button>
    </div>
    <ul v-else class="wv-reclist" data-testid="state-success">
      <li v-for="o in items" :key="o.id" class="wv-card wv-orderitem" data-testid="order-item" @click="toggle(o.id)">
        <div class="wv-orderitem-top">
          <p class="wv-orderitem-title">{{ o.title }}</p>
          <span class="wv-orderitem-amount">{{ o.amountText }}</span>
        </div>
        <div class="wv-orderitem-sub">
          <span class="wv-chip">{{ o.typeLabel }}</span>
          <span>{{ o.createdAt }}</span>
          <span class="wv-orderitem-status">{{ o.statusText }}</span>
        </div>
        <div v-if="expanded === o.id" class="wv-orderdetail" data-testid="order-detail">
          <p>订单号：{{ o.orderNo }}</p>
          <p>下单时间：{{ o.createdAt }}</p>
          <p>金额：{{ o.amountText }}（{{ o.statusText }}）</p>
          <p v-if="o.invoiceStatus === 'invoiced'">发票号码：{{ o.invoiceNo }}（开票时间 {{ o.invoicedAt }}）</p>
          <p v-else-if="o.invoiceStatus === 'invoiceable'">该订单尚未开票</p>
          <p>本页仅展示本地模拟记录，不提供退款 / 支付 / 开票等生产操作。</p>
        </div>
        <div v-if="o.invoiceStatus === 'invoiceable' && expanded === o.id" class="wv-orderitem-actions">
          <button type="button" class="wv-minibtn" data-testid="btn-apply-invoice" @click.stop="applyInvoice">申请开票</button>
        </div>
      </li>
    </ul>

    <!-- 底部统计栏（参考截图：N 个订单，共 X.XX元 + 开票历史） -->
    <footer class="wv-recfoot" data-testid="order-foot">
      <p class="wv-recsum" data-testid="order-sum"><span class="wv-blue">{{ items.length }}</span> 个订单，共 <span class="wv-blue">{{ sumText }}</span>元</p>
      <button type="button" class="wv-recfoot-link" data-testid="btn-invoice-history" @click="goInvoices">开票历史</button>
    </footer>

    <p v-if="tip" class="wv-tip" data-testid="tip" role="status">{{ tip }}</p>

    <WvSheet v-if="monthOpen" title="选择月份" testid="month-sheet" @close="monthOpen = false">
      <div class="wv-months" role="listbox">
        <button
          v-for="m in MONTHS" :key="m.value" type="button" role="option"
          class="wv-month-opt" :class="{ active: m.value === month }"
          :data-testid="'month-opt-' + m.value" @click="pickMonth(m.value)"
        >{{ m.label }}</button>
      </div>
    </WvSheet>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { apiRequest, errorText, resolveApiBase } from '../api.js'
import { useQueryRoute, navigateQuery } from '../route.js'
import WvSheet from '../components/WvSheet.vue'
import EmptyRecordsArt from '../components/EmptyRecordsArt.vue'

// 参考产品（live_capture/pages/pages__mine-new__mine-new/records）：可开票订单 / 已开票订单 / 其他订单
const TABS = [
  { id: 'invoiceable', label: '可开票订单' },
  { id: 'invoiced', label: '已开票订单' },
  { id: 'other', label: '其他订单' },
]
const apiBase = resolveApiBase()
const route = useQueryRoute()

function pad2(n) { return String(n).padStart(2, '0') }
function currentMonth() {
  const d = new Date()
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1)
}
function monthLabelOf(value) {
  const [y, m] = value.split('-')
  return y + ' (' + Number(m) + '月)'
}
function buildMonths() {
  const list = []
  const now = new Date()
  for (let i = 0; i < 12; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
    const value = d.getFullYear() + '-' + pad2(d.getMonth() + 1)
    list.push({ value, label: monthLabelOf(value) })
  }
  return list
}

const tab = computed(() => (TABS.some((t) => t.id === route.tab) ? route.tab : 'invoiceable'))
const month = computed(() => (/^\d{4}-\d{2}$/.test(route.month || '') ? route.month : currentMonth()))
const monthLabel = computed(() => monthLabelOf(month.value))
const monthLabelShort = computed(() => month.value)
const MONTHS = computed(() => {
  const base = buildMonths()
  if (!base.some((m) => m.value === month.value)) base.unshift({ value: month.value, label: monthLabelOf(month.value) })
  return base
})

const items = ref([])
const loading = ref(false)
const error = ref('')
const expanded = ref('')
const monthOpen = ref(false)
const tip = ref('')
let tipTimer = null
let loadedKey = ''

const sumText = computed(() => {
  const fen = items.value.reduce((s, o) => s + (Number.isFinite(o.amountFen) ? o.amountFen : 0), 0)
  return (fen / 100).toFixed(2)
})

// V19：临时状态（开票提示）生命周期统一管理——切换分类/月份、重新加载、进入开票历史、卸载时立即清理，
// 避免上一操作的提示残留在下一页面（V18 order_invoiced_detail / order_other 截图残留问题的修复）。
function clearTip() {
  if (tipTimer) { clearTimeout(tipTimer); tipTimer = null }
  tip.value = ''
}
function openMonth() {
  clearTip()
  monthOpen.value = true
}
function switchTab(id) {
  clearTip()
  if (id === tab.value) return
  expanded.value = ''
  navigateQuery({ tab: id }, { replace: true })
}
function pickMonth(value) {
  clearTip()
  monthOpen.value = false
  expanded.value = ''
  navigateQuery({ month: value }, { replace: true })
}
function toggle(id) {
  expanded.value = expanded.value === id ? '' : id
}
function applyInvoice() {
  clearTip()
  tip.value = '离线 Mock 不接入真实开票（仅演示，不会产生真实开票）'
  tipTimer = setTimeout(() => { tip.value = ''; tipTimer = null }, 2200)
}
function goInvoices() {
  clearTip()
  try { sessionStorage.setItem('wvInvFromRecords', '1') } catch (e) { /* ignore */ }
  navigateQuery({ view: 'invoices' })
}

async function load() {
  clearTip()
  loading.value = true
  error.value = ''
  expanded.value = ''
  try {
    const qs = '?type=all&invoice=' + encodeURIComponent(tab.value) + '&month=' + encodeURIComponent(month.value)
    const res = await apiRequest('GET', '/api/order/list' + qs, { base: apiBase })
    if (!res.ok) { error.value = errorText(res, '消费记录加载失败'); items.value = []; return }
    items.value = (res.data && res.data.items) || []
  } catch (e) {
    error.value = e.message
    items.value = []
  } finally {
    loading.value = false
  }
}

function ensureLoad() {
  const key = tab.value + '|' + month.value
  if (key === loadedKey) return
  loadedKey = key
  load()
}

watch(() => [tab.value, month.value], ensureLoad)

onMounted(() => {
  // 规范化地址栏：缺省或非法参数写回当前默认（replace 不堆历史，可刷新/分享）
  if (route.tab !== tab.value || route.month !== month.value) {
    navigateQuery({ tab: tab.value, month: month.value }, { replace: true })
  }
  ensureLoad()
})

onBeforeUnmount(clearTip)
</script>
