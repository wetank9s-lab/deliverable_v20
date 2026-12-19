/*
 * 小程序浏览器等价渲染运行时（V15）
 *
 * 职责：按生成的 WXML 模板 + 采集状态数据渲染 DOM，并驱动页面 JS 的真实交互。
 * 原则：
 *   - 不实现 WXML 语法全集，只实现生成器实际输出的子集（插值、wx:if、block、常用组件）。
 *   - 页面 JS 就是 miniprogram/ 里那份文件，不复制、不改写；require 由本运行时提供。
 *   - 组件标签与 WXSS 作者写法保持一致（view/text/image→img/scroll-view/slider…），
 *     因此 `.voice-list .h5-dl` 这类选择器与真机命中一致。
 *   - 宿主盒模型垫片（runtime.css）只补 WMPF 的默认 display，不写任何业务视觉。
 */
(function () {
  const CFG = window.__MP || {}
  const ROUTES = {
    'pages/editor/editor': 'editor',
    'pages/tool/tool': 'tool',
    'pages/voice-shop/voice-shop': 'voice-shop',
    'pages/mine-new/mine-new': 'mine-new',
    'mine-package/pages/works/works': 'works',
    'mine-package/pages/account/account': 'account',
    'pages/audition-web/audition-web': 'audition-web',
  }

  const cache = {}
  const log = []

  function fetchJSON(name) {
    if (!cache[name]) {
      cache[name] = fetch(CFG.base + name).then((r) => {
        if (!r.ok) throw new Error('404 ' + name)
        return r.json()
      })
    }
    return cache[name]
  }

  // ---- require 垫片：页面 JS 里的 require('./baseline.json') ----
  const values = {}
  // V20：集中环境配置 env.js（小程序里为 miniprogram/env.js；垫片由 HTML 注入 CFG.env，同一份数据）
  if (CFG.env) {
    values['../env.js'] = CFG.env
    values['env.js'] = CFG.env
    values['../../env.js'] = CFG.env
  }
  window.require = function (p) {
    const key = p.replace(/^\.\//, '')
    if (!(key in values)) throw new Error('require 未预载：' + p)
    return values[key]
  }

  // ---- wx 垫片：只记录，不触网 ----
  const wx = {
    _calls: log,
    showToast(o) { log.push(['showToast', o && o.title]); toast(o && o.title) },
    getClipboardData(o) { log.push(['getClipboardData']); o && o.success && o.success({ data: '本地剪贴板模拟文本' }) },
    reLaunch(o) { log.push(['reLaunch', o.url]); go(o.url) },
    navigateTo(o) { log.push(['navigateTo', o.url]); go(o.url) },
    navigateBack() { log.push(['navigateBack']); history.back() },
    switchTab(o) { log.push(['switchTab', o.url]); go(o.url) },
    setNavigationBarTitle() {},
  }
  window.wx = wx

  function go(url) {
    const route = String(url || '').replace(/^\//, '').split('?')[0]
    const id = ROUTES[route]
    if (id) location.href = id + '__default.html'
  }

  function toast(text) {
    if (!text) return
    let el = document.getElementById('mp-toast')
    if (!el) {
      el = document.createElement('div')
      el.id = 'mp-toast'
      el.style.cssText = 'position:fixed;left:50%;top:60%;transform:translate(-50%,-50%);' +
        'background:rgba(17,17,17,.82);color:#fff;padding:12px 18px;border-radius:8px;' +
        'font:14px/1.4 system-ui;z-index:99;pointer-events:none'
      document.body.appendChild(el)
    }
    el.textContent = text
    el.style.opacity = '1'
    clearTimeout(el._t)
    el._t = setTimeout(() => { el.style.opacity = '0' }, 1400)
  }

  // ---- WXML -> HTML ----
  const TAGMAP = {
    view: 'view', text: 'text', image: 'img', navigator: 'navigator',
    'scroll-view': 'scroll-view', swiper: 'swiper', 'swiper-item': 'swiper-item',
    button: 'button', textarea: 'textarea', input: 'input', slider: 'slider',
    block: 'div', 'rich-text': 'div', picker: 'div',
  }
  const DROP_ATTR = /^(hover-class|hover-start-time|hover-stay-time|bindtap|bindinput|catchtap|open-type|delta|target|version|app-id|path|mode|confirm-type|placeholder-class|placeholder-style|maxlength|focus|name|data-to|data-tap)$/

  function lookup(expr, data) {
    let v = data
    for (const part of expr.split('.')) {
      if (v == null) return ''
      v = v[part]
    }
    return v == null ? '' : v
  }

  function bindOf(expr) {
    // 返回 [kind, eid]；kind 用于 setData 增量更新
    let m = /^(cls|sty|txt|src)\.(\w+)$/.exec(expr)
    if (m) return [m[1], m[2]]
    if (expr === 'count' || expr === 'text' || expr === 'q' || expr === 'state') return [expr, null]
    return [null, null]
  }

  function subst(str, data) {
    return str.replace(/\{\{([^}]+)\}\}/g, (all, expr) => {
      const v = lookup(expr.trim(), data)
      return v === '' || v == null ? '' : String(v)
    })
  }

  // 先按 state 过滤 <block wx:if="{{state === 'x'}}">
  function filterBlocks(src, state) {
    let out = ''
    let i = 0
    while (true) {
      const start = src.indexOf('<block wx:if=', i)
      if (start < 0) { out += src.slice(i); break }
      out += src.slice(i, start)
      const gt = src.indexOf('>', start)
      const cond = /state === '([\w-]+)'/.exec(src.slice(start, gt))
      let depth = 1
      let j = gt + 1
      while (depth > 0) {
        const nextOpen = src.indexOf('<block', j)
        const nextClose = src.indexOf('</block>', j)
        if (nextClose < 0) { j = src.length; break }
        if (nextOpen >= 0 && nextOpen < nextClose) { depth++; j = nextOpen + 6 }
        else { depth--; j = nextClose + 8 }
      }
      const inner = src.slice(gt + 1, j - 8)
      if (!cond || cond[1] === state) out += filterBlocks(inner, state)
      i = j
    }
    return out
  }

  function attrsOf(raw) {
    const out = []
    const re = /([\w:.-]+)(?:="([^"]*)")?/g
    let m
    while ((m = re.exec(raw))) out.push([m[1], m[2] === undefined ? '' : m[2]])
    return out
  }

  function render(src, data) {
    src = src.replace(/<!--[\s\S]*?-->/g, '')
    src = filterBlocks(src, data.state)

    let html = ''
    let i = 0
    const tagRe = /<(\/?)([a-z][\w-]*)((?:\s+[^>]*?)?)(\/?)>/g
    let m
    while ((m = tagRe.exec(src))) {
      // 标签之间的文本
      const between = src.slice(i, m.index)
      if (between.trim()) html += between.replace(/\{\{([^}]+)\}\}/g, (all, expr) => {
        const [kind] = bindOf(expr.trim())
        const v = lookup(expr.trim(), data)
        const encoded = v === '' || v == null ? '' : String(v)
        return kind ? `<span data-bind="${kind}">${encoded}</span>` : encoded
      })
      i = tagRe.lastIndex
      const closing = m[1] === '/'
      const name = m[2]
      const rawAttrs = m[3] || ''
      const selfClose = m[4] === '/'
      const tag = TAGMAP[name] || name
      if (closing) { html += `</${tag}>`; continue }

      const attrs = []
      let eid = null
      const binds = []
      let textValue = null
      for (const [k, v] of attrsOf(rawAttrs)) {
        if (k === 'class' || k === 'style') {
          const b = /\{\{(cls|sty|txt|src)\.(\w+)\}\}/.exec(v)
          if (b) {
            eid = b[2]
            binds.push(b[1])
            attrs.push(`${k}="${subst(v, data).replace(/"/g, '&quot;')}"`)
          } else {
            attrs.push(`${k}="${subst(v, data).replace(/"/g, '&quot;')}"`)
          }
          continue
        }
        if (DROP_ATTR.test(k)) { attrs.push(`${k}="${v.replace(/"/g, '&quot;')}"`); continue }
        if (k === 'value' && name === 'textarea') { textValue = lookup(v.replace(/[{}]/g, '').trim(), data); continue }
        if (k === 'value' && name === 'input') { attrs.push(`value="${subst(v, data).replace(/"/g, '&quot;')}"`); continue }
        if (k === 'src') { attrs.push(`src="${subst(v, data)}"`); continue }
        attrs.push(v === '' ? k : `${k}="${v.replace(/"/g, '&quot;')}"`)
      }
      if (eid) attrs.push(`data-eid="${eid}"`, `data-binds="${binds.join(' ')}"`)
      if (name === 'image') {
        const mode = /mode="([^"]*)"/.exec(rawAttrs)
        const fit = mode && mode[1] === 'scaleToFill' ? 'fill' : 'contain'
        attrs.push(`style="object-fit:${fit}"`)
      }
      if (name === 'slider') {
        const at = (k, d) => {
          const mm = new RegExp(k + '="([^"]*)"').exec(rawAttrs)
          return mm ? mm[1] : d
        }
        const v = parseFloat(at('value', '0'))
        const mn = parseFloat(at('min', '0'))
        const mx = parseFloat(at('max', '100'))
        const pct = mx === mn ? 0 : ((v - mn) / (mx - mn)) * 100
        attrs.push(`style="--sl-pct:${pct.toFixed(2)}%;--sl-active:${at('active-color', '#006EFF')};` +
          `--sl-bg:${at('background-color', '#E9EEF7')};--sl-block-color:${at('block-color', '#006EFF')};` +
          `--sl-block:${at('block-size', '16')}px"`)
      }
      const a = attrs.length ? ' ' + attrs.join(' ') : ''
      if (selfClose || ['img', 'input'].includes(tag)) {
        html += `<${tag}${a}>`
        continue
      }
      if (name === 'textarea') {
        html += `<textarea${a}>${textValue == null ? '' : String(textValue)}</textarea>`
        // 文本域内容已内联，跳过源里的占位内容（生成器里 textarea 无子节点）
        continue
      }
      html += `<${tag}${a}>`
    }
    html += src.slice(i)
    return html
  }

  // ---- 增量更新（setData 后不重建结构，保住输入焦点） ----
  function patch(data) {
    document.querySelectorAll('[data-eid]').forEach((el) => {
      const eid = el.getAttribute('data-eid')
      const binds = el.getAttribute('data-binds') || ''
      if (!binds) return
      if (binds.includes('cls')) el.setAttribute('class', data.cls[eid] || '')
      if (binds.includes('sty')) el.setAttribute('style', data.sty[eid] || '')
      if (binds.includes('src')) el.setAttribute('src', data.src[eid] || '')
      if (binds.includes('txt')) el.textContent = data.txt[eid] != null ? data.txt[eid] : ''
    })
    document.querySelectorAll('[data-bind="text"]').forEach((el) => { el.textContent = data.text || '' })
    document.querySelectorAll('[data-bind="count"]').forEach((el) => { el.textContent = String(data.count == null ? 0 : data.count) })
    const ta = document.querySelector('textarea')
    if (ta && ta.value !== (data.text || '') && document.activeElement !== ta) ta.value = data.text || ''
    document.querySelectorAll('[data-bind="q"]').forEach((el) => { if (el.value !== (data.q || '')) el.value = data.q || '' })
  }

  // ---- 事件委托 ----
  function bindEvents(getData) {
    document.addEventListener('click', (e) => {
      const t = e.target.closest('[bindtap]')
      if (!t) return
      const fn = t.getAttribute('bindtap')
      const page = window.__page
      if (!page || typeof page[fn] !== 'function') return
      const ds = {}
      for (const a of Array.from(t.attributes)) {
        if (a.name.startsWith('data-')) ds[a.name.slice(5).replace(/-(\w)/g, (_, c) => c.toUpperCase())] = a.value
      }
      page[fn]({ type: 'tap', currentTarget: { dataset: ds }, target: { dataset: ds } })
    }, true)
    document.addEventListener('input', (e) => {
      const t = e.target
      if (!t.hasAttribute || !t.hasAttribute('bindinput')) return
      const fn = t.getAttribute('bindinput')
      const page = window.__page
      if (!page || typeof page[fn] !== 'function') return
      page[fn]({ type: 'input', detail: { value: t.value }, currentTarget: { dataset: {} } })
    }, true)
  }

  // ---- 启动 ----
  async function boot() {
    // 与原生同一份数据：data.js（module.exports）
    const src = await fetch(CFG.base + 'data.js').then((r) => {
      if (!r.ok) throw new Error('404 data.js')
      return r.text()
    })
    const mod = { exports: {} }
    // eslint-disable-next-line no-new-func
    new Function('module', 'exports', src)(mod, mod.exports)
    values['./data.js'] = mod.exports
    values['data.js'] = mod.exports

    const wxml = await fetch(CFG.base + CFG.id + '.wxml').then((r) => r.text())

    let pageDef = null
    window.Page = (def) => { pageDef = def }
    await new Promise((resolve, reject) => {
      const s = document.createElement('script')
      s.src = CFG.base + CFG.id + '.js'
      s.onload = resolve
      s.onerror = reject
      document.head.appendChild(s)
    })
    if (!pageDef) throw new Error('页面 JS 未注册 Page()')

    const page = Object.assign({}, pageDef)
    page.data = JSON.parse(JSON.stringify(pageDef.data))
    page.setData = (obj) => {
      Object.assign(page.data, obj)
      if (page.data.state !== curState) {
        curState = page.data.state
        paint()
      } else {
        patch(page.data)
      }
    }
    page.selectComponent = () => null
    window.__page = page

    let curState = null
    function paint() {
      const app = document.getElementById('app')
      app.innerHTML = render(wxml, page.data)
      const ta = app.querySelector('textarea')
      if (ta) ta.value = page.data.text || ''
      if (CFG.scrollY) { window.scrollTo(0, CFG.scrollY); var __pr = document.querySelector('.page-root'); if (__pr && __pr.scrollHeight > __pr.clientHeight) __pr.scrollTop = CFG.scrollY }
    }

    bindEvents(() => page.data)
    if (typeof page.onLoad === 'function') page.onLoad({ state: CFG.state })
    else { page.data.state = CFG.state; paint() }
    if (typeof page.onShow === 'function') page.onShow()

    window.__mp = {
      page, cfg: CFG, log,
      applyState: (s) => page.applyState(s),
      data: () => page.data,
      calls: () => log.slice(),
      text: () => (document.getElementById('app').innerText || '').replace(/\s+/g, ' ').trim(),
    }
    document.documentElement.setAttribute('data-ready', '1')
  }

  boot().catch((err) => {
    document.body.innerHTML = '<pre style="color:#b00;padding:16px;font:13px/1.5 monospace">' +
      'harness boot failed: ' + (err && err.message) + '</pre>'
    console.error(err)
  })
})()
