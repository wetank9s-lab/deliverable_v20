<template>
  <!-- V18 消费记录 H5：按 route.view 渲染独立页面：records（消费记录/开票订单）/ invoices（开票历史）。
       不含自绘导航栏（容器原生导航栏标题「消费记录」）。 -->
  <OrderRecordsView v-if="view !== 'invoices'" />
  <InvoiceHistoryView v-else />
</template>

<script setup>
import { computed, watchEffect } from 'vue'
import { useQueryRoute } from '../route.js'
import OrderRecordsView from './OrderRecordsView.vue'
import InvoiceHistoryView from './InvoiceHistoryView.vue'

const route = useQueryRoute()
// 路由：order.html?tab=invoiceable|invoiced|other&month=YYYY-MM ；order.html?view=invoices（开票历史）
const view = computed(() => (route.view === 'invoices' ? 'invoices' : 'records'))

// web-view 以 document.title 作为原生导航栏标题：消费记录页「消费记录」，开票历史子页「开票历史」
watchEffect(() => {
  if (typeof document !== 'undefined') document.title = view.value === 'invoices' ? '开票历史' : '消费记录'
})
</script>
