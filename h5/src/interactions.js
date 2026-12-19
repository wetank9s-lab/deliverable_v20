/**
 * 高阶版 H5 编辑器交互层（V20：补全真实控件交互；仍保持「推断」等级标注）
 *
 * 采集证据只包含 DOM / 几何 / 网络，不包含事件绑定；本层把真实控件事件映射到编辑器状态：
 *   - 文本输入（contenteditable input 事件）→ 字数统计 / 保存态；
 *   - 清空按钮 b34 / 粘贴按钮 b33（仅聚焦，不伪造剪贴板内容）；
 *   - 顶部参数入口 b5 发音人 / b9 情绪 / b12 语速 / b21 语调 → 打开对应采集面板；
 *   - 面板内真实点选：情绪 .style-item、语速/语调 li.van-picker-column__item、发音人 .speakerlist .item；
 *   - 语音面板搜索框真实输入过滤（本地筛选当前展示列表，不请求任何网络）；
 *   - 取消/遮罩 → 放弃本次选择并返回；确认 → 提交到编辑器参数并返回；
 *   - 试听/配音/下载为生产业务（合成、扣费、下载），离线重建不触发，仅给出明确的「模拟」提示与事件。
 *
 * 采集到的 eid 锚点（来自 ArticleHeader / ArticleContent / ArticleBottom 生成组件）：
 *   b5 发音人入口  b9 情绪入口  b12 语速入口  b17 更多参数（展开第二行）  b21 语调入口
 *   b33 粘贴  b34 清空  b37 编辑器  b31 字数  b29 保存态
 *   b44 试听  b45 配音  b47/b48 下载
 */

export const EDITOR_EID = 'b37'
export const COUNT_EID = 'b31'
export const SAVE_EID = 'b29'

const HEADER_ACTIONS = {
  b5: 'voice-picker',
  b9: 'emotion-picker',
  b12: 'speed-picker',
  b21: 'pitch-picker',
}

const CLOSE_SELECTOR = '.van-overlay, .confirm, .cancel'
const PICKER_ITEM_H = 44
const PICKER_CENTER_OFFSET = 110

/** 生产业务（语音合成/试听/下载）在本离线重建中的明确模拟标记 */
export const SIMULATED_ACTIONS = {
  b44: '试听（模拟）',
  b45: '配音合成（模拟）',
  b47: '下载（模拟）',
  b48: '下载（模拟）',
}

export function createViewState() {
  return {
    // 已确认的用户参数（null=未修改，沿用采集基线）
    text: null,
    emotion: null,
    speed: null,
    pitch: null,
    voice: null,
    // 当前面板内尚未确认的选择
    pending: {},
  }
}

function txt(el) {
  return ((el && el.textContent) || '').replace(/\s+/g, ' ').trim()
}

/** 面板打开/点选后，把「已确认参数 / 待确认选择」反映为面板真实选中态（不改变采集基线） */
export function applyPanelSelection(root, vs, panelName) {
  if (!panelName) return
  if (panelName === 'emotion-picker') {
    const chosen = vs.pending.emotion || vs.emotion
    if (!chosen) return
    root.querySelectorAll('.style-item').forEach((it) => {
      const img = it.querySelector('img.avatar')
      if (img) img.classList.toggle('active', txt(it) === chosen)
    })
    return
  }
  if (panelName === 'speed-picker' || panelName === 'pitch-picker') {
    const chosen = panelName === 'speed-picker'
      ? (vs.pending.speed != null ? vs.pending.speed : vs.speed)
      : (vs.pending.pitch != null ? vs.pending.pitch : vs.pitch)
    if (chosen == null) return
    const lis = Array.from(root.querySelectorAll('li.van-picker-column__item'))
    const idx = lis.findIndex((li) => txt(li) === String(chosen))
    if (idx < 0) return
    lis.forEach((li, i) => li.classList.toggle('van-picker-column__item--selected', i === idx))
    const wrap = root.querySelector('.van-picker-column__wrapper')
    if (wrap) {
      wrap.style.transform = `translate3d(0px, ${-(idx * PICKER_ITEM_H - PICKER_CENTER_OFFSET)}px, 0px)`
      wrap.style.transitionDuration = '0ms'
    }
    return
  }
  if (panelName === 'voice-picker') {
    const chosen = vs.pending.voice || vs.voice
    if (!chosen) return
    root.querySelectorAll('.speakerlist .item').forEach((it) => {
      it.classList.toggle('active', txt(it) === chosen)
    })
  }
}

/** 语音面板搜索：按发音人名称本地过滤（真实输入框 input 事件；不发起网络请求） */
function filterVoiceList(popup, keyword) {
  const list = popup.querySelector('.speakerlist .list') || popup.querySelector('.speakerlist')
  if (!list) return
  const kw = String(keyword || '').trim().toLowerCase()
  let shown = 0
  list.querySelectorAll('.item').forEach((it) => {
    const hit = !kw || txt(it).toLowerCase().includes(kw)
    it.style.display = hit ? '' : 'none'
    if (hit) shown += 1
  })
  let empty = list.querySelector('.env-voice-empty')
  if (!shown) {
    if (!empty) {
      empty = document.createElement('div')
      empty.className = 'env-voice-empty'
      empty.style.cssText = 'padding:24px;text-align:center;color:#999;font-size:14px'
      list.appendChild(empty)
    }
    empty.textContent = '未找到匹配的发音人（本地演示：仅筛选当前展示列表，未请求网络）'
  } else if (empty) {
    empty.remove()
  }
}

function showSimToast(message) {
  let el = document.getElementById('editor-sim-toast')
  if (!el) {
    el = document.createElement('div')
    el.id = 'editor-sim-toast'
    el.setAttribute('role', 'status')
    el.style.cssText = 'position:fixed;left:50%;bottom:96px;transform:translateX(-50%);max-width:86%;' +
      'background:rgba(17,17,17,.86);color:#fff;padding:10px 16px;border-radius:8px;' +
      'font:13px/1.5 system-ui,sans-serif;z-index:9999;pointer-events:none;text-align:center'
    document.body.appendChild(el)
  }
  el.textContent = message
  el.style.opacity = '1'
  clearTimeout(el._t)
  el._t = setTimeout(() => { el.style.opacity = '0' }, 2000)
}

export function bindDelegated({ root, byEid, applyState, openPanel, toggleParamRow, syncCounter, getState, viewState, commitUser, closePanel }) {
  root.addEventListener('click', (ev) => {
    const el = ev.target
    if (!(el instanceof Element)) return

    // ---- 面板内选项（真实点选；先于关闭逻辑判断）----
    const popup = el.closest('.van-popup')
    if (popup) {
      const styleItem = el.closest('.style-item')
      if (styleItem) {
        viewState.pending.emotion = txt(styleItem)
        applyPanelSelection(root, viewState, getState())
        return
      }
      const pickerLi = el.closest('li.van-picker-column__item')
      if (pickerLi) {
        const v = txt(pickerLi)
        if (getState() === 'speed-picker') viewState.pending.speed = v
        else if (getState() === 'pitch-picker') viewState.pending.pitch = v
        applyPanelSelection(root, viewState, getState())
        return
      }
      const speaker = el.closest('.speakerlist .item')
      if (speaker) {
        viewState.pending.voice = txt(speaker)
        applyPanelSelection(root, viewState, getState())
        return
      }
    }

    // ---- 面板关闭：遮罩 / 取消（放弃本次选择） / 确认（提交本次选择）----
    if (el.closest(CLOSE_SELECTOR)) {
      const isConfirm = !!el.closest('.confirm')
      if (isConfirm) commitUser()
      else viewState.pending = {}
      closePanel()
      return
    }

    // 从事件目标向上收集 data-eid 祖先：点击入口内的文本/图标子节点（如 b7/b10/b14/b24）时仍命中外层可操作入口
    const chain = []
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      if (n.dataset && n.dataset.eid) chain.push(n.dataset.eid)
      if (n === document.body) break
    }
    const eid = chain.find((id) => HEADER_ACTIONS[id] || id === 'b17' || id === 'b34' || id === 'b33' || SIMULATED_ACTIONS[id])
    if (!eid) return

    if (HEADER_ACTIONS[eid]) {
      openPanel(HEADER_ACTIONS[eid])
      return
    }
    if (eid === 'b17') {
      toggleParamRow()
      return
    }
    if (eid === 'b34') {
      // 清空：只清本地视图（真实应用中会触发云端保存；离线重建不写入任何生产/云端）
      const ed = byEid(EDITOR_EID)
      if (ed) ed.textContent = ''
      viewState.text = ''
      syncCounter()
      return
    }
    if (eid === 'b33') {
      // 粘贴：读取剪贴板需要用户手势与权限，重建工程不伪造内容，仅聚焦编辑器
      const ed = byEid(EDITOR_EID)
      if (ed) ed.focus()
      return
    }
    if (SIMULATED_ACTIONS[eid]) {
      // 试听 / 配音 / 下载属于生产业务（真实合成/扣费/文件生成）：离线重建不触发网络或文件写入，只给出模拟标记
      const action = SIMULATED_ACTIONS[eid]
      window.dispatchEvent(new CustomEvent('editor:compose-blocked', { detail: { eid, action, simulated: true } }))
      showSimToast('模拟：离线重建不调用' + (eid === 'b45' ? '语音合成服务（不扣费、不上传）' : '生产服务') + ' · ' + action)
      return
    }
  })

  // ---- 语速 / 语调滚轮：真实滚动（鼠标滚轮 / 触摸滑动）切换选项 ----
  const movePicker = (column, delta) => {
    const st = getState()
    const key = st === 'speed-picker' ? 'speed' : (st === 'pitch-picker' ? 'pitch' : null)
    if (!key) return
    const lis = Array.from(column.querySelectorAll('li.van-picker-column__item'))
    if (!lis.length) return
    const curVal = viewState.pending[key] != null ? viewState.pending[key] : viewState[key]
    let idx = lis.findIndex((li) => txt(li) === String(curVal))
    if (idx < 0) idx = lis.findIndex((li) => li.classList.contains('van-picker-column__item--selected'))
    if (idx < 0) return
    const nxt = Math.max(0, Math.min(lis.length - 1, idx + delta))
    viewState.pending[key] = txt(lis[nxt])
    applyPanelSelection(root, viewState, st)
  }
  root.addEventListener('wheel', (ev) => {
    const col = ev.target instanceof Element ? ev.target.closest('.van-picker-column') : null
    if (!col) return
    ev.preventDefault()
    if (!ev.deltaY) return
    movePicker(col, ev.deltaY > 0 ? 1 : -1)
  }, { passive: false })

  let touchY = null
  root.addEventListener('touchstart', (ev) => {
    const t = ev.touches && ev.touches[0]
    touchY = t ? t.clientY : null
  }, { passive: true })
  root.addEventListener('touchend', (ev) => {
    if (touchY == null) return
    const t = ev.changedTouches && ev.changedTouches[0]
    const dy = t ? t.clientY - touchY : 0
    touchY = null
    const col = ev.target instanceof Element ? ev.target.closest('.van-picker-column') : null
    if (!col) return
    const steps = Math.round(-dy / PICKER_ITEM_H)
    if (steps) movePicker(col, steps)
  })

  // ---- 文本输入 → 字数 / 保存态 ----
  root.addEventListener('input', (ev) => {
    const el = ev.target
    if (!(el instanceof Element)) return
    if (el.dataset && el.dataset.eid === EDITOR_EID) {
      viewState.text = el.textContent || ''
      syncCounter()
      return
    }
    if (el.matches && el.matches('.speaker-search input')) {
      const popup = el.closest('.van-popup')
      if (popup) filterVoiceList(popup, el.value)
    }
  })
}
