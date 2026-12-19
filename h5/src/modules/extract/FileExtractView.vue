<template>
  <div class="wv-page wv-extract" data-testid="panel-file">
    <div class="wv-card wv-file-card">
      <div class="wv-upload" data-testid="drop-zone" role="button" aria-label="选择 MP4 文件" @click="pickFile">
        <template v-if="!file">
          <CloudUploadIcon />
          <div class="wv-upload-lines">
            <p class="wv-upload-line">支持MP4文件</p>
            <p class="wv-upload-line">文件时长限20分钟以内</p>
          </div>
        </template>
        <template v-else>
          <div class="wv-file-row">
            <div class="wv-file-chip">
              <span class="wv-file-ico">MP4</span>
              <div class="wv-file-info">
                <p class="wv-file-name" data-testid="file-name">{{ file.name }}</p>
                <p class="wv-file-meta" data-testid="file-meta">{{ fileMeta }}</p>
              </div>
            </div>
            <button type="button" class="wv-pillbtn gray" data-testid="btn-file-remove" @click.stop="clearFile">移除</button>
          </div>
        </template>
      </div>
      <input ref="fileInput" type="file" accept=".mp4,video/mp4" class="wv-hidden" data-testid="input-file" @change="onFileChange" />
      <p v-if="notice" class="wv-inline-err" data-testid="inline-error">{{ notice }}</p>
    </div>

    <button type="button" class="wv-cta" data-testid="btn-extract-file" :disabled="loading" @click="extract">
      {{ loading ? '提取中…' : '开始提取' }}
    </button>

    <div v-if="loading" class="wv-state" data-testid="state-loading">
      <span class="wv-spinner"></span><span>正在上传并转写文件…</span>
    </div>
    <div v-else-if="error" class="wv-card wv-state wv-state-err" data-testid="state-error">
      <p class="wv-errmsg">{{ error }}</p>
      <button type="button" class="wv-pillbtn paste" data-testid="btn-file-retry" @click="extract">重试</button>
    </div>
    <article v-else-if="result" class="wv-card wv-result" data-testid="state-success">
      <h2 class="wv-result-title" data-testid="result-title">{{ result.title }}</h2>
      <p class="wv-result-meta">{{ result.fileName || file?.name }} · {{ result.words }} 字 · 时长 {{ formatDuration(result.durationSec) }}</p>
      <p class="wv-result-text" data-testid="result-text">{{ result.text }}</p>
    </article>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue'
import { apiRequest, errorText, resolveApiBase } from '../api.js'
import CloudUploadIcon from '../components/CloudUploadIcon.vue'

// 已确认产品需求（参考截图 + 采集证据）：仅支持 MP4 文件，文件时长限 20 分钟以内
const MAX_SECONDS = 20 * 60
const MSG_NO_FILE = '请先选择需要提取的文件'
const MSG_TYPE = '仅支持 MP4 格式文件（时长限 20 分钟以内）'
const MSG_DURATION = '文件时长超过 20 分钟（上限 20:00），请裁剪后重试'

const apiBase = resolveApiBase()
const file = ref(null)
const fileInput = ref(null)
const durationSec = ref(null)
const durationKnown = ref(false)
const loading = ref(false)
const error = ref('')
const result = ref(null)
const notice = ref('')

const fileMeta = computed(() => {
  if (!file.value) return ''
  const parts = [formatSize(file.value.size)]
  if (durationKnown.value && durationSec.value != null) parts.push(formatDuration(durationSec.value))
  return parts.join(' · ')
})

function formatSize(n) {
  if (!n && n !== 0) return ''
  return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'
}
function formatDuration(sec) {
  const s = Number(sec)
  if (!Number.isFinite(s) || s < 0) return '--:--'
  const m = Math.floor(s / 60)
  const r = Math.round(s % 60)
  return String(m).padStart(2, '0') + ':' + String(r).padStart(2, '0')
}

function pickFile() {
  if (loading.value) return
  if (fileInput.value) fileInput.value.click()
}

function readVideoDuration(f) {
  return new Promise((resolve) => {
    let done = false
    const finish = (v) => { if (!done) { done = true; resolve(v) } }
    try {
      const objectUrl = URL.createObjectURL(f)
      const video = document.createElement('video')
      const cleanup = () => { try { URL.revokeObjectURL(objectUrl) } catch (e) { /* ignore */ } }
      video.preload = 'metadata'
      video.onloadedmetadata = () => {
        const d = Number(video.duration)
        cleanup()
        finish(Number.isFinite(d) && d > 0 ? d : null)
      }
      video.onerror = () => { cleanup(); finish(null) }
      setTimeout(() => { cleanup(); finish(null) }, 3000)
      video.src = objectUrl
    } catch (e) {
      finish(null)
    }
  })
}

async function onFileChange(e) {
  notice.value = ''
  error.value = ''
  result.value = null
  durationSec.value = null
  durationKnown.value = false
  const f = (e.target.files && e.target.files[0]) || null
  if (!f) { file.value = null; return }
  const isMp4 = /\.mp4$/i.test(f.name) || f.type === 'video/mp4'
  if (!isMp4) {
    file.value = null
    if (fileInput.value) fileInput.value.value = ''
    notice.value = MSG_TYPE
    return
  }
  file.value = f
  const d = await readVideoDuration(f)
  if (d == null) return // 浏览器无法解析元数据（如伪造测试文件）：交给服务端校验
  durationSec.value = d
  durationKnown.value = true
  if (d > MAX_SECONDS) notice.value = MSG_DURATION
}

function clearFile() {
  file.value = null
  durationSec.value = null
  durationKnown.value = false
  notice.value = ''
  error.value = ''
  result.value = null
  if (fileInput.value) fileInput.value.value = ''
}

async function extract() {
  error.value = ''
  result.value = null
  if (!file.value) { notice.value = MSG_NO_FILE; return }
  if (durationSec.value != null && durationSec.value > MAX_SECONDS) { notice.value = MSG_DURATION; return }
  notice.value = ''
  loading.value = true
  try {
    const body = { fileName: file.value.name, size: file.value.size }
    if (durationSec.value != null) body.durationSec = durationSec.value
    const res = await apiRequest('POST', '/api/extract/file', { body, base: apiBase })
    if (!res.ok) { error.value = errorText(res, '文件提取失败'); return }
    result.value = res.data
  } catch (e) {
    error.value = e.message
  } finally {
    loading.value = false
  }
}
</script>
