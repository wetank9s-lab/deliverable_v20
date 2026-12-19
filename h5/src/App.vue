<!--
  高阶版 H5 编辑器（m.moyin.com/#/article · 小程序 416 版本 web-view 内页面）

  证据来源：
    - 页面骨架 / class / 文本 / 内联样式：live_capture/h5/article__*/  (机械恢复)
    - 样式：同状态 styles.css（CSSOM 1275 条规则）              (机械恢复)
    - 资源：live_capture/assets 原始字节（按 URL 索引本地化）
    - 状态差异：tools/evidence/model.py 的 LCS 对齐结果          (证据重建)

  交互绑定：采集只记录 DOM 与几何，未记录事件绑定，故交互映射统一标注「推断」；
  凡采集到确定结果的（如展开参数行、状态切换），以 states.json 的真实差异驱动，
  不做手调样式。V20：补全真实控件交互（文本输入/清空/字数、情绪/语速/语调/发音人
  选择与确认/取消、参数保留、返回保持），生产业务（试听/配音/下载）保持「模拟」标记。
-->
<template>
  <PageShell>
    <component :is="panelComp" v-if="panelComp" :key="panelName" />
  </PageShell>
</template>

<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import PageShell from './generated/PageShell.vue'
import PanelEmotion from './generated/PanelEmotion.vue'
import PanelPitch from './generated/PanelPitch.vue'
import PanelSpeed from './generated/PanelSpeed.vue'
import PanelVoice from './generated/PanelVoice.vue'
import panelMeta from './generated/panels.json'
import rawStates from './generated/states.json'
import {
  COUNT_EID, EDITOR_EID, SAVE_EID, SIMULATED_ACTIONS,
  bindDelegated, createViewState, applyPanelSelection,
} from './interactions.js'

const PANELS = {
  'emotion-picker': PanelEmotion,
  'pitch-picker': PanelPitch,
  'speed-picker': PanelSpeed,
  'voice-picker': PanelVoice,
}

const states = rawStates
const activeState = ref('default')
const panelName = ref(null)
const panelComp = computed(() => (panelName.value ? PANELS[panelName.value] : null))

/** 用户编辑状态：已确认参数（null=未修改，沿用采集基线）+ 面板内待确认选择 */
const viewState = createViewState()

/** 基线快照：从采集值出发，每次切状态先复位再套覆盖，避免状态互相污染。 */
const pristine = new Map()
/** 当前面板是否由本页面 pushState 打开（用于关闭时 history.back 返回，而非离开页面） */
let panelPushed = false

function byEid(eid) {
  return document.querySelector(`[data-eid="${eid}"]`)
}

function snapshot() {
  pristine.clear()
  document.querySelectorAll('[data-eid]').forEach((el) => {
    const onlyText = !el.querySelector('*')
    pristine.set(el.dataset.eid, {
      cls: el.getAttribute('class'),
      style: el.getAttribute('style'),
      text: onlyText ? el.textContent : null,
      hasText: onlyText,
    })
  })
}

function restore() {
  for (const [eid, p] of pristine) {
    const el = byEid(eid)
    if (!el) continue
    if (p.cls === null) el.removeAttribute('class')
    else el.setAttribute('class', p.cls)
    if (p.style === null) el.removeAttribute('style')
    else el.setAttribute('style', p.style)
    if (p.hasText) el.textContent = p.text
  }
}

function setText(el, text) {
  if (!el.querySelector('*')) {
    el.textContent = text ?? ''
    return
  }
  // 含子元素时只替换直接文本节点，保留子结构（采集里 span 内嵌 span 的情形）
  const t = el.firstChild
  if (t && t.nodeType === 3) t.nodeValue = text ?? ''
}

/** 用户编辑状态覆盖到已复位/已套采集覆盖的 DOM 上（文字、字数、保存态、顶部参数显示） */
function applyUserState() {
  const ed = byEid(EDITOR_EID)
  if (ed && viewState.text !== null) ed.textContent = viewState.text
  if (viewState.voice !== null) {
    const el = byEid('b7')
    if (el) el.textContent = viewState.voice
  }
  if (viewState.emotion !== null) {
    const el = byEid('b10')
    if (el) el.textContent = viewState.emotion
  }
  if (viewState.speed !== null) {
    const el = byEid('b14')
    if (el) el.textContent = `${viewState.speed}x`
  }
  if (viewState.pitch !== null) {
    const el = byEid('b24')
    if (el) el.textContent = viewState.pitch
  }
  if (viewState.text !== null) syncCounter()
}

async function applyState(name, opts = {}) {
  const st = states[name]
  if (!st) return false
  activeState.value = name
  restore()
  panelName.value = st.panel && PANELS[st.panel] ? st.panel : null
  await nextTick()
  for (const o of st.overrides) {
    const el = byEid(o.eid)
    if (!el) continue
    if ('cls' in o) {
      if (o.cls === null) el.removeAttribute('class')
      else el.setAttribute('class', o.cls)
    }
    if ('style' in o) {
      if (o.style === null) el.removeAttribute('style')
      else el.setAttribute('style', o.style)
    }
    if ('text' in o) setText(el, o.text)
  }
  applyUserState()
  await nextTick()
  if (panelName.value) applyPanelSelection(document, viewState, panelName.value)
  if (opts.silent !== true) {
    const u = new URL(location.href)
    u.searchParams.set('state', name)
    if (opts.push) {
      history.pushState({ editorPanel: name }, '', u)
      panelPushed = true
    } else {
      history.replaceState(null, '', u)
    }
  }
  return true
}

/** 输入 → 字数与保存态（真实交互；字数格式与采集一致：n/5,000字） */
function syncCounter() {
  const ed = byEid(EDITOR_EID)
  const counter = byEid(COUNT_EID)
  const save = byEid(SAVE_EID)
  if (!ed || !counter) return
  const n = (ed.textContent || '').length
  counter.textContent = `${n.toLocaleString('en-US')}/5,000字`
  if (save) {
    save.setAttribute('class', 'moyin-tool_icon_saving update-time')
    save.textContent = n > 0 ? '正在保存文字...' : '已经保存到云端'
  }
}

function openPanel(stateName) {
  // 推断：四个参数入口分别打开对应采集弹层；采集证明弹层插入位置为 page-audition index 2
  viewState.pending = {}
  if (stateName === activeState.value) return
  applyState(stateName, { push: true })
}

/** 确认：把当前面板的待确认选择提交为用户参数 */
function commitUser() {
  const p = viewState.pending || {}
  if (p.emotion) viewState.emotion = p.emotion
  if (p.speed) viewState.speed = p.speed
  if (p.pitch) viewState.pitch = p.pitch
  if (p.voice) viewState.voice = p.voice
  viewState.pending = {}
  applyUserState()
}

/** 返回：关闭面板回到编辑器（若有历史记录则 history.back 触发 popstate 还原），保留输入与参数 */
function closePanel() {
  viewState.pending = {}
  if (panelPushed) {
    panelPushed = false
    history.back()
    return
  }
  applyState('default')
}

function onPopState() {
  panelPushed = false
  const st = new URLSearchParams(location.search).get('state') || 'default'
  applyState(states[st] ? st : 'default', { silent: true })
}

function toggleParamRow() {
  // 推断：顶部「宫格」按钮展开/收起第二行参数（语调）；采集到该行由 display:none → 可见
  const row = byEid('b19')
  if (!row) return
  const st = row.getAttribute('style') || ''
  const hidden = st ? /display\s*:\s*none/i.test(st) : getComputedStyle(row).display === 'none'
  applyState(hidden ? 'header-expanded' : 'default')
}

onMounted(() => {
  snapshot()
  bindDelegated({
    root: document,
    byEid,
    applyState,
    openPanel,
    toggleParamRow,
    syncCounter,
    getState: () => activeState.value,
    viewState,
    commitUser,
    closePanel,
  })
  window.addEventListener('popstate', onPopState)
  // 生产业务按钮的明确「模拟」标记（不改变任何视觉）
  Object.keys(SIMULATED_ACTIONS).forEach((eid) => {
    const el = byEid(eid)
    if (el) {
      el.setAttribute('data-simulated', 'true')
      el.setAttribute('title', '模拟：离线重建不调用生产服务（' + SIMULATED_ACTIONS[eid] + '）')
    }
  })
  const want = new URLSearchParams(location.search).get('state')
  applyState(want && states[want] ? want : 'default', { silent: true })
  // 供自动化验收读取（只暴露状态与用户参数副本，不暴露凭据；真实交互测试仍通过控件操作）
  window.__editor = {
    states: Object.keys(states),
    applyState,
    current: () => activeState.value,
    panel: () => panelName.value,
    panelMeta,
    user: () => ({ ...viewState, pending: { ...viewState.pending } }),
    simulated: SIMULATED_ACTIONS,
  }
})

watch(panelName, () => nextTick(() => {
  // 面板挂载后套用真实选中态（当前已确认参数 / 待确认选择）
  if (panelName.value) applyPanelSelection(document, viewState, panelName.value)
}))
</script>
