<template>
  <div class="wv-page wv-history" data-testid="panel-history">
    <header class="wv-filterbar">
      <button
        type="button" class="wv-filter"
        :class="{ open: openFilter === 'type', 'active-filter': typeId !== 'all' }"
        data-testid="filter-type" @click="toggleFilter('type')"
      >
        <span class="wv-filter-label" data-testid="filter-type-label">{{ typeOpt.label }}</span>
      </button>
      <i class="wv-filter-divider" aria-hidden="true"></i>
      <button
        type="button" class="wv-filter"
        :class="{ open: openFilter === 'date', 'active-filter': dateId !== 'all' }"
        data-testid="filter-date" @click="toggleFilter('date')"
      >
        <span class="wv-filter-label" data-testid="filter-date-label">{{ dateOpt.label }}</span>
      </button>

      <div v-if="openFilter" class="wv-dropdown-mask" data-testid="dropdown-mask" @click="openFilter = ''"></div>
      <div v-if="openFilter === 'type'" class="wv-dropdown" data-testid="dropdown-type" role="listbox">
        <button
          v-for="o in TYPE_OPTS" :key="o.id" type="button" role="option"
          class="wv-dropdown-item" :class="{ active: typeId === o.id }"
          :data-testid="'type-opt-' + o.id" @click="pickType(o.id)"
        ><span>{{ o.label }}</span><span v-if="typeId === o.id" class="wv-check">✓</span></button>
      </div>
      <div v-if="openFilter === 'date'" class="wv-dropdown" data-testid="dropdown-date" role="listbox">
        <button
          v-for="o in DATE_OPTS" :key="o.id" type="button" role="option"
          class="wv-dropdown-item" :class="{ active: dateId === o.id }"
          :data-testid="'date-opt-' + o.id" @click="pickDate(o.id)"
        ><span>{{ o.label }}</span><span v-if="dateId === o.id" class="wv-check">✓</span></button>
      </div>
    </header>

    <!-- 提取记录详情（route: ?mode=history&id=h-0001） -->
    <section v-if="detail" class="wv-card wv-histdetail" data-testid="history-detail">
      <button type="button" class="wv-backlink" data-testid="btn-history-back" @click="backToList">‹ 返回列表</button>
      <h2 class="wv-result-title" data-testid="detail-title">{{ detail.title }}</h2>
      <p class="wv-result-meta">{{ detail.sourceLabel }} · {{ detail.words }} 字 · {{ detail.createdAt }}</p>
      <p class="wv-result-text" data-testid="detail-text">{{ detail.excerpt }}</p>
    </section>
    <section v-else-if="detailMissing" class="wv-histempty" data-testid="detail-missing">
      <p class="wv-histempty-text">该提取记录不存在或已删除</p>
      <button type="button" class="wv-linkbtn" data-testid="btn-history-back-missing" @click="backToList">返回列表</button>
    </section>

    <template v-else>
      <div v-if="loading" class="wv-state wv-histstate" data-testid="state-loading">
        <span class="wv-spinner"></span><span>正在加载提取历史…</span>
      </div>
      <div v-else-if="error" class="wv-state wv-histstate" data-testid="state-error">
        <p class="wv-errmsg">{{ error }}</p>
        <button type="button" class="wv-pillbtn paste" data-testid="btn-history-retry" @click="load">重试</button>
      </div>
      <div v-else-if="filtered.length === 0" class="wv-histempty" data-testid="state-empty">
        <template v-if="filtersActive">
          <p class="wv-histempty-filtered" data-testid="empty-title">暂无符合条件的记录</p>
          <button type="button" class="wv-linkbtn" data-testid="btn-reset-filter" @click="resetFilters">重置筛选</button>
        </template>
        <p v-else class="wv-histempty-text" data-testid="empty-title">暂无内容,点击右下角 + 号开始提取吧~</p>
      </div>
      <ul v-else class="wv-histlist" data-testid="state-success">
        <li v-for="it in filtered" :key="it.id" class="wv-card wv-histitem" data-testid="history-item" @click="openDetail(it)">
          <div class="wv-histitem-top">
            <span class="wv-chip">{{ it.sourceLabel }}</span>
            <span class="wv-histitem-date">{{ it.createdAt }}</span>
          </div>
          <p class="wv-histitem-title">{{ it.title }}</p>
          <p class="wv-histitem-sub">{{ it.excerpt }} · {{ it.words }} 字</p>
        </li>
      </ul>
    </template>

    <!-- 右下角 +：开始提取（选择链接 / 文件提取路由） -->
    <button type="button" class="wv-fab" data-testid="btn-add-extract" aria-label="开始提取" @click="sheetOpen = true">
      <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 4.5v15M4.5 12h15" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round" /></svg>
    </button>
    <WvSheet v-if="sheetOpen" testid="extract-sheet" @close="sheetOpen = false">
      <button type="button" class="wv-sheet-opt" data-testid="opt-link" @click="goExtract('link')">
        <span class="wv-sheet-ico">
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M10 14a4.2 4.2 0 0 0 6 0l3-3a4.2 4.2 0 0 0-6-6l-1.2 1.2M14 10a4.2 4.2 0 0 0-6 0l-3 3a4.2 4.2 0 0 0 6 6l1.2-1.2" fill="none" stroke="#3583fb" stroke-width="2" stroke-linecap="round" /></svg>
        </span><span>链接提取文案</span>
      </button>
      <button type="button" class="wv-sheet-opt" data-testid="opt-file" @click="goExtract('file')">
        <span class="wv-sheet-ico">
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M7 3.5h7l4 4V20a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1Z" fill="none" stroke="#3583fb" stroke-width="2" stroke-linejoin="round" /><path d="M14 3.5V8h4" fill="none" stroke="#3583fb" stroke-width="2" stroke-linejoin="round" /></svg>
        </span><span>文件提取文案</span>
      </button>
    </WvSheet>
  </div>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { apiRequest, errorText, resolveApiBase } from '../api.js'
import { useQueryRoute, navigateQuery } from '../route.js'
import WvSheet from '../components/WvSheet.vue'

const TYPE_OPTS = [
  { id: 'all', label: '全部类型' },
  { id: 'link', label: '链接' },
  { id: 'file', label: '文件' },
]
// 日期筛选档位为按业务关系推断（参考截图仅展示「全部日期」入口）
const DATE_OPTS = [
  { id: 'all', label: '全部日期' },
  { id: '7d', label: '近 7 天' },
  { id: '30d', label: '近 30 天' },
  { id: '90d', label: '近 90 天' },
]
const DAYS = { '7d': 7, '30d': 30, '90d': 90 }

const apiBase = resolveApiBase()
const route = useQueryRoute()

const items = ref([])
const loading = ref(false)
const error = ref('')
const loaded = ref(false)
const typeId = ref('all')
const dateId = ref('all')
const openFilter = ref('')
const sheetOpen = ref(false)
let pushedDetail = false

const typeOpt = computed(() => TYPE_OPTS.find((o) => o.id === typeId.value) || TYPE_OPTS[0])
const dateOpt = computed(() => DATE_OPTS.find((o) => o.id === dateId.value) || DATE_OPTS[0])
const filtersActive = computed(() => typeId.value !== 'all' || dateId.value !== 'all')
const detail = computed(() => (route.id ? items.value.find((it) => it.id === route.id) || null : null))
const detailMissing = computed(() => !!route.id && loaded.value && !loading.value && !error.value && !detail.value)

const filtered = computed(() => items.value.filter((it) => {
  if (typeId.value !== 'all' && it.sourceType !== typeId.value) return false
  if (dateId.value !== 'all') {
    const t = new Date(String(it.createdAt || '').replace(' ', 'T')).getTime()
    if (!Number.isFinite(t)) return false
    if (Date.now() - t > DAYS[dateId.value] * 86400000) return false
  }
  return true
}))

function toggleFilter(name) {
  openFilter.value = openFilter.value === name ? '' : name
}
function pickType(id) {
  typeId.value = id
  openFilter.value = ''
}
function pickDate(id) {
  dateId.value = id
  openFilter.value = ''
}
function resetFilters() {
  typeId.value = 'all'
  dateId.value = 'all'
  openFilter.value = ''
}

function openDetail(it) {
  if (!it || !it.id) return
  pushedDetail = true
  navigateQuery({ id: it.id })
}
function backToList() {
  if (route.id) {
    if (pushedDetail) history.back()
    else navigateQuery({ id: null }, { replace: true })
  }
}
function goExtract(mode) {
  sheetOpen.value = false
  navigateQuery({ mode, id: null })
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const res = await apiRequest('GET', '/api/extract/history', { base: apiBase })
    if (!res.ok) { error.value = errorText(res, '历史记录加载失败'); items.value = []; return }
    items.value = (res.data && res.data.items) || []
  } catch (e) {
    error.value = e.message
    items.value = []
  } finally {
    loading.value = false
    loaded.value = true
  }
}

watch(() => route.id, (id) => { if (!id) pushedDetail = false })

onMounted(load)
</script>
