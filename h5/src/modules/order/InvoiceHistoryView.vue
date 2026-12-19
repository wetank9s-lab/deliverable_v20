<template>
  <div class="wv-page wv-order wv-invoices" data-testid="invoice-history-page">
    <!-- V19：小程序 web-view 内由原生导航栏提供「开票历史」标题与返回，隐藏 H5 子页头，避免双层导航；
         浏览器独立运行时保留子页头（返回 + 标题）。 -->
    <header v-if="!inMiniProgram" class="wv-subhead" data-testid="inv-subhead">
      <button type="button" class="wv-backlink" data-testid="btn-inv-back" @click="backToRecords">‹ 返回</button>
      <h1 class="wv-subtitle">开票历史</h1>
    </header>

    <div v-if="loading" class="wv-state wv-recstate" data-testid="state-loading">
      <span class="wv-spinner"></span><span>正在加载开票历史…</span>
    </div>
    <div v-else-if="error" class="wv-state wv-recstate" data-testid="state-error">
      <p class="wv-errmsg">{{ error }}</p>
      <button type="button" class="wv-pillbtn paste" data-testid="btn-inv-retry" @click="load">重试</button>
    </div>
    <div v-else-if="items.length === 0" class="wv-recempty" data-testid="state-empty">
      <p class="wv-recempty-msg">暂无开票记录</p>
    </div>
    <ul v-else class="wv-reclist" data-testid="state-success">
      <li v-for="o in items" :key="o.id" class="wv-card wv-orderitem" data-testid="invoice-item" style="cursor: default">
        <div class="wv-orderitem-top">
          <p class="wv-orderitem-title">{{ o.title }}</p>
          <span class="wv-orderitem-amount">{{ o.amountText }}</span>
        </div>
        <div class="wv-orderdetail wv-invdetail">
          <p>发票号码：{{ o.invoiceNo || '—' }}</p>
          <p>开票时间：{{ o.invoicedAt || '—' }}</p>
          <p>订单号：{{ o.orderNo }}</p>
          <p>开票金额：{{ o.amountText }}</p>
        </div>
      </li>
    </ul>
  </div>
</template>

<script setup>
import { onMounted, ref } from 'vue'
import { apiRequest, errorText, resolveApiBase } from '../api.js'
import { useQueryRoute, navigateQuery, isMiniProgramWebview } from '../route.js'

const apiBase = resolveApiBase()
const route = useQueryRoute()
const inMiniProgram = isMiniProgramWebview()
const items = ref([])
const loading = ref(false)
const error = ref('')

async function load() {
  loading.value = true
  error.value = ''
  try {
    const res = await apiRequest('GET', '/api/order/list?type=all&invoice=invoiced', { base: apiBase })
    if (!res.ok) { error.value = errorText(res, '开票历史加载失败'); items.value = []; return }
    items.value = (res.data && res.data.items) || []
  } catch (e) {
    error.value = e.message
    items.value = []
  } finally {
    loading.value = false
  }
}

function backToRecords() {
  let fromRecords = false
  try {
    fromRecords = sessionStorage.getItem('wvInvFromRecords') === '1'
    sessionStorage.removeItem('wvInvFromRecords')
  } catch (e) { /* ignore */ }
  if (fromRecords && route.view === 'invoices') history.back()
  else navigateQuery({ view: null }, { replace: true })
}

onMounted(load)
</script>
