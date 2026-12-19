<template>
  <div class="wv-page wv-extract" data-testid="panel-link">
    <div class="wv-card wv-link-card">
      <textarea
        id="wv-link-url"
        v-model="url"
        class="wv-textarea"
        rows="5"
        maxlength="2000"
        :placeholder="PLACEHOLDER"
        aria-label="视频链接"
        data-testid="input-url"
        @input="onInput"
      ></textarea>
      <div class="wv-row-end">
        <button type="button" class="wv-pillbtn paste" data-testid="btn-paste" @click="pasteFromClipboard">粘贴</button>
        <button type="button" class="wv-pillbtn clear" data-testid="btn-clear" @click="clearAll">清空</button>
      </div>
    </div>

    <p v-if="notice" class="wv-inline-err" data-testid="inline-error">{{ notice }}</p>

    <button type="button" class="wv-cta" data-testid="btn-extract-link" :disabled="loading" @click="extract">
      {{ loading ? '提取中…' : '开始提取' }}
    </button>

    <div v-if="loading" class="wv-state" data-testid="state-loading">
      <span class="wv-spinner"></span><span>正在解析链接内容…</span>
    </div>
    <div v-else-if="error" class="wv-card wv-state wv-state-err" data-testid="state-error">
      <p class="wv-errmsg">{{ error }}</p>
      <button type="button" class="wv-pillbtn paste" data-testid="btn-retry" @click="extract">重新提取</button>
    </div>
    <article v-else-if="result" class="wv-card wv-result" data-testid="state-success">
      <div class="wv-result-head">
        <div>
          <h2 class="wv-result-title" data-testid="result-title">{{ result.title }}</h2>
          <p class="wv-result-meta">{{ result.platform }} · {{ result.words }} 字</p>
        </div>
        <button type="button" class="wv-pillbtn paste" data-testid="btn-copy" @click="copyText">复制</button>
      </div>
      <p class="wv-result-text" data-testid="result-text">{{ result.text }}</p>
      <p v-if="copyNotice" class="wv-toast" data-testid="copy-notice">{{ copyNotice }}</p>
    </article>
  </div>
</template>

<script setup>
import { ref } from 'vue'
import { apiRequest, errorText, resolveApiBase } from '../api.js'

// 参考产品（live_capture/pages/pages__tool__tool/link-extract-panel）输入框占位文案
const PLACEHOLDER = '目前支持以下视频链接：抖音，快手，西瓜视频，火山，哔哩哔哩，腾讯视频，今日头条，皮皮虾，美拍，网易云，陌陌，映客，阳光宽频，最右，皮皮搞笑，vue vlog，轻视频，腾讯微视，QQ看点，视频时长限20分钟以内'
const apiBase = resolveApiBase()

const url = ref('')
const loading = ref(false)
const error = ref('')
const result = ref(null)
const notice = ref('')
const copyNotice = ref('')

function onInput() { notice.value = '' }

async function pasteFromClipboard() {
  notice.value = ''
  try {
    if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') throw new Error('unsupported')
    const text = await navigator.clipboard.readText()
    if (!text || !text.trim()) { notice.value = '剪贴板为空，请先复制视频链接'; return }
    url.value = text.trim()
  } catch (e) {
    notice.value = '无法读取剪贴板，请长按输入框手动粘贴'
  }
}

function clearAll() {
  url.value = ''
  notice.value = ''
  error.value = ''
  result.value = null
  copyNotice.value = ''
}

async function extract() {
  error.value = ''
  result.value = null
  copyNotice.value = ''
  const u = url.value.trim()
  if (!u) { notice.value = '请输入需要提取的链接'; return }
  if (!/^https?:\/\//i.test(u)) { notice.value = '链接需以 http:// 或 https:// 开头'; return }
  notice.value = ''
  loading.value = true
  try {
    const res = await apiRequest('POST', '/api/extract/link', { body: { url: u }, base: apiBase })
    if (!res.ok) { error.value = errorText(res, '提取失败，请重试'); return }
    result.value = res.data
  } catch (e) {
    error.value = e.message
  } finally {
    loading.value = false
  }
}

async function copyText() {
  try {
    await navigator.clipboard.writeText((result.value && result.value.text) || '')
    copyNotice.value = '已复制到剪贴板'
  } catch (e) {
    copyNotice.value = '复制失败，请手动选择文本'
  }
}
</script>
