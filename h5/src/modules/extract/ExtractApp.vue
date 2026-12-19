<template>
  <!-- V18 文案提取 H5：按 route.mode 渲染三个独立页面（link / file / history）。
       不含自绘导航栏/标题（小程序容器原生导航栏已提供「文案提取」「提取历史」）。 -->
  <LinkExtractView v-if="mode === 'link'" />
  <FileExtractView v-else-if="mode === 'file'" />
  <HistoryView v-else />
</template>

<script setup>
import { computed, watchEffect } from 'vue'
import { useQueryRoute } from '../route.js'
import LinkExtractView from './LinkExtractView.vue'
import FileExtractView from './FileExtractView.vue'
import HistoryView from './HistoryView.vue'

const MODES = ['link', 'file', 'history']
const route = useQueryRoute()
// 路由：extract.html?mode=link（链接提取）| ?mode=file（文件提取）| ?mode=history（提取历史，含 &id= 详情）
const mode = computed(() => (MODES.includes(route.mode) ? route.mode : 'link'))

// 与参考产品一致：链接/文件提取标题「文案提取」，提取历史标题「提取历史」。
// 小程序 web-view 会用网页 document.title 作为原生导航栏标题，H5 内不再自绘标题，避免重复导航栏。
watchEffect(() => {
  if (typeof document !== 'undefined') document.title = mode.value === 'history' ? '提取历史' : '文案提取'
})
</script>
