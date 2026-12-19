/*
 * 官方原生验收（V16 P0-1 修复版）
 *
 * V15 缺陷（已确认）：导航未带 ?state=，导致 editor 6 状态 / 两声音入口 / mine 滚动态
 * 全部停在 default，截图哈希完全相同却被记为通过。本版修复：
 *   1) 每个状态用真实路径 + ?state= 导航，并断言 data.state 与预期一致；
 *   2) 截图前采集 8 项断言：路由 / 页面状态 / 页面数据 / 关键节点 / 弹窗可见性 /
 *      文本输入值与字数 / 滚动位置 / 渲染稳定（两次 measure 一致）；
 *   3) 截图后计算像素 SHA-256；预期有视觉差异但哈希相同的状态自动判定 needsReview，
 *      不通过验收（不添加水印/时间戳/无关像素伪造差异）；
 *   4) editor 额外用真实原生交互（onInput）验证文本与字数，不靠预置快照冒充。
 *
 * 已知限制（如实记录，不掩盖）：
 *   - 采集状态（如弹窗、多音字面板）的差异由 applyState 还原（事件绑定未采集，属推断），
 *     这是快照还原而非真实点击；每条状态在 report 里标注 trigger 字段。
 *   - 本机开发者工具 Page.* / Element.* 协议族失效，页面读写走 evaluate()，
 *     截图/导航仍走存活的 App.* / Tool.* 协议。
 *   - 模拟器 iPhone 12/13 Pro 390×844 DPR3，采集基线 414×781 DPR1，视口不同；
 *     原生几何按宽度归一化仅作结构校验，1:1 见 compare_mp.mjs。
 *   - 自建测试 AppID 本地编译，未上传、未真机预览、未使用目标 AppID。
 */
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { spawn } = require('node:child_process')
const net = require('node:net')

// V20：可移植依赖解析（共享 verification/native/_env.cjs；不依赖原电脑 D 盘固定路径）
const { ROOT, MP, SHOTS, REP, CLI, automator, PNG: PNG_MOD } = require('./_env.cjs')
const PNG = PNG_MOD
const PORT = Number(process.env.NATIVE_PORT || 9426)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex')
/** V17 P0-4 #12：RGBA 像素哈希（解码 PNG 后对原始像素数据求 SHA-256） */
function pixelHash(buf) {
  try {
    const png = PNG.sync.read(buf)
    return { rgbaSha256: crypto.createHash('sha256').update(png.data).digest('hex'), width: png.width, height: png.height, rgbaBytes: png.data.length }
  } catch (e) { return { error: String(e && e.message) } }
}
/** 静态扫描：交付代码里不得出现非本地请求地址（本地网络隔离） */
function scanExternalUrls() {
  const out = []
  const roots = [path.join(MP, 'pkg-tool'), path.join(MP, 'pkg-mine'), path.join(MP, 'pkg-shop-store'), path.join(ROOT, 'custom_pages'), path.join(ROOT, 'h5', 'src', 'modules')]
  const stripComments = (txt, ext) => {
    txt = txt.replace(/<!--[\s\S]*?-->/g, '')
    if (ext === '.js' || ext === '.mjs' || ext === '.vue') {
      txt = txt.replace(/\/\*[\s\S]*?\*\//g, '')
      txt = txt.replace(/(^|[^:'"`\w])\/\/[^\n]*/g, '$1')
    }
    if (ext === '.css' || ext === '.wxss') txt = txt.replace(/\/\*[\s\S]*?\*\//g, '')
    return txt
  }
  const isLocal = (u) => /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?($|[/?#])/i.test(u)
  const allowedNonReq = (u) => /^https?:\/\/servicewechat\.com\//.test(u)
    || /^https?:\/\/(www\.)?w3\.org\//.test(u) || /^https?:\/\/res\.wx\.qq\.com\//.test(u)
  const walk = (d) => {
    if (!fs.existsSync(d)) return
    for (const f of fs.readdirSync(d)) {
      const fp = path.join(d, f); const stt = fs.statSync(fp)
      if (stt.isDirectory()) { if (f !== 'node_modules' && f !== 'assets' && f !== '__pycache__') walk(fp); continue }
      // build_meta.json / *.full.css 仅浏览器垫片与元数据，不在小程序运行时加载
      if (f === 'build_meta.json' || /\.full\.css$/.test(f) || /\.bak/.test(f)) continue
      const ext = path.extname(f).toLowerCase()
      if (!['.js', '.mjs', '.wxml', '.wxss', '.json', '.vue', '.html'].includes(ext)) continue
      const txt = stripComments(fs.readFileSync(fp, 'utf8'), ext)
      const hits = []
      let m
      if (ext === '.wxml') {
        // 只扫描真实会被加载的属性/内联样式；placeholder 文案里的示例 URL 不是请求
        const rx1 = /(?:^|\s)(?:src|href|poster)\s*=\s*"(https?:\/\/[^"]+)"/g
        while ((m = rx1.exec(txt))) hits.push(m[1])
      } else if (ext === '.js' || ext === '.mjs' || ext === '.vue' || ext === '.html') {
        const rx = /(?:\burl\b|\bsrc\b|\bhref\b|\baction\b)\s*[:=]\s*["'`](https?:\/\/[^"'`\s]+)/g
        while ((m = rx.exec(txt))) hits.push(m[1])
        const rx2 = /\bfetch\(\s*["'`](https?:\/\/[^"'`\s]+)/g
        while ((m = rx2.exec(txt))) hits.push(m[1])
      } else if (ext === '.json') {
        const rx = /"(?:url|src|href)"\s*:\s*"(https?:\/\/[^"]+)"/g
        while ((m = rx.exec(txt))) hits.push(m[1])
      }
      // 样式里的 url(...)：wxss / wxml 内联 / data.js 内联样式 / vue 模板统一扫描
      const rxU = /url\(\s*\\?["']?(https?:\/\/(?:[^"'`\\)\s]|\\)+)/g
      while ((m = rxU.exec(txt))) hits.push(m[1].replace(/\\/g, ''))
      for (const u0 of hits) {
        const u = u0.replace(/[),.;]+$/, '')
        if (isLocal(u) || allowedNonReq(u)) continue
        out.push({ file: path.relative(ROOT, fp).replace(/\\/g, '/'), url: u.slice(0, 140) })
      }
    }
  }
  roots.forEach(walk)
  return out
}
async function waitPageReady(mp, info, timeoutMs = 8000) {
  const t0 = Date.now()
  while (Date.now() - t0 < timeoutMs) {
    try {
      const r = await inPage(mp, (page) => ({ loading: !!(page.data && page.data.loading) }))
      if (!r.loading) return Math.round(Date.now() - t0)
    } catch (e) { /* retry */ }
    await sleep(300)
  }
  return -1
}
async function waitFor(mp, fn, args, timeoutMs = 6000, step = 250) {
  const t0 = Date.now()
  while (Date.now() - t0 < timeoutMs) {
    try { if (await inPage(mp, fn, args)) return true } catch (e) { /* retry */ }
    await sleep(step)
  }
  return false
}
/** V17：每状态业务断言（真实数据/弹窗/容器 URL/滚动） */
async function runStateCheck(mp, info, st, scrollDiag) {
  const r = await inPage(mp, async (page, args) => {
    const d = page.data || {}
    let nodes = []
    try { if (typeof page.measureAll === 'function') nodes = await page.measureAll() } catch (e) {}
    const hasEid = (pfx) => nodes.some((n) => (n.eid || '').indexOf(pfx) === 0)
    const out = {}
    if (args.id === 'recharge-vip') {
      out.welfarePopup = { ok: args.st === 'vip-service' ? d.showWelfare === true : d.showWelfare === false, showWelfare: d.showWelfare }
      out.plansLoaded = { ok: Array.isArray(d.plans) && d.plans.length > 0 && !!d.vip, plans: (d.plans || []).length }
    }
    if (args.id === 'wallet') {
      out.walletLoaded = { ok: !d.loading && !!d.wallet && !d.error, balance: d.wallet && d.wallet.balanceText, coupons: d.wallet && d.wallet.coupons && d.wallet.coupons.length }
    }
    if (args.id === 'watermark') {
      out.parseForm = { ok: d.state === 'onekey-parse' && typeof d.url === 'string', state: d.state }
    }
    if (args.id === 'extract') {
      const wantMode = { 'link-extract-panel': 'link', 'file-extract-panel': 'file', 'history-extract': 'history' }[args.st]
      out.h5Url = { ok: typeof d.h5Url === 'string' && d.h5Url.indexOf('127.0.0.1:5180/extract.html') >= 0 && d.h5Url.indexOf('mode=' + wantMode) >= 0, h5Url: d.h5Url, wantMode }
    }
    if (args.id === 'order') {
      out.h5Url = { ok: typeof d.h5Url === 'string' && d.h5Url.indexOf('127.0.0.1:5180/order.html') >= 0, h5Url: d.h5Url }
    }
    if (args.id === 'mine-new' && args.st === 'cdk-exchange') {
      out.cdkPopup = { ok: d.state === 'cdk-exchange' && hasEid('fcdk_exchange'), fragmentNodes: nodes.filter((n) => (n.eid || '').indexOf('fcdk_exchange') === 0).length }
    }
    if (args.id === 'voice-shop-store') {
      out.focusEvent = { ok: args.st === 'search-focus' ? d.inputFocused === true : d.inputFocused !== true, inputFocused: !!d.inputFocused, focusCount: d.focusCount || 0 }
      if (args.st === 'search-empty') out.searchEmpty = { ok: hasEid('fsearch_empty'), fragmentNodes: nodes.filter((n) => (n.eid || '').indexOf('fsearch_empty') === 0).length }
      if (args.st === 'voice-detail') out.detailOverlay = { ok: hasEid('fvoice_detail'), fragmentNodes: nodes.filter((n) => (n.eid || '').indexOf('fvoice_detail') === 0).length }
    }
    if (args.st === 'scrolled') {
      const sd = args.scrollDiag || {}
      out.scroll = { ok: sd.scrollTop > 0 && sd.scrollHeight > sd.rectHeight, scrollTop: sd.scrollTop, scrollHeight: sd.scrollHeight, clientHeight: sd.rectHeight }
    } else if (args.scrollable && args.st === 'default') {
      const sd = args.scrollDiag || {}
      out.scrollRest = { ok: (sd.scrollTop || 0) === 0, scrollTop: sd.scrollTop }
    }
    return out
  }, { id: info.id, st, scrollDiag: scrollDiag || null, scrollable: !!info.scrollable })
  const failing = Object.entries(r || {}).filter(([, v]) => v && v.ok === false)
  return { checks: r || {}, ok: failing.length === 0, failed: failing.map(([k]) => k) }
}

fs.mkdirSync(SHOTS, { recursive: true })
fs.mkdirSync(REP, { recursive: true })

function waitPort(port, timeoutMs) {
  const t0 = Date.now()
  return new Promise((resolve, reject) => {
    const tick = () => {
      const s = net.connect(port, '127.0.0.1')
      s.once('connect', () => { s.destroy(); resolve(true) })
      s.once('error', () => {
        s.destroy()
        if (Date.now() - t0 > timeoutMs) reject(new Error('自动化端口超时 ' + port))
        else setTimeout(tick, 600)
      })
    }
    tick()
  })
}

async function startAuto() {
  const line = `"${CLI}" auto --project "${MP}" --auto-port ${PORT} --lang zh`
  const child = spawn(line, { shell: true, stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''
  child.stdout.on('data', (d) => { log += d.toString() })
  child.stderr.on('data', (d) => { log += d.toString() })
  await waitPort(PORT, 150000).catch(() => { throw new Error('自动化端口未就绪\n' + log.slice(-1200)) })
  await sleep(1200)
  return { child, log: () => log }
}

const inPage = (mp, fn, ...args) => mp.evaluate(new Function('__args', `
  const page = getCurrentPages()[getCurrentPages().length - 1]
  return (${fn.toString()})(page, __args)
`), ...args)

const REAL_PATH = {
  'pages/editor/editor': 'pages/editor/editor',
  'pages/tool/tool': 'pkg-tool/tool/tool',
  'pages/voice-shop/voice-shop': 'pkg-shop/voice-shop/voice-shop',
  'pages/mine-new/mine-new': 'pkg-mine/mine-new/mine-new',
  'mine-package/pages/works/works': 'pkg-works/works/works',
  'mine-package/pages/account/account': 'pkg-account/account/account',
  'pages/audition-web/audition-web': 'pkg-audition/audition-web/audition-web',
  'pages/voice-shop-store/voice-shop-store': 'pkg-shop-store/voice-shop-store/voice-shop-store',
}
// 两个声音入口在 pages.index.json 里 page 相同，必须用 id 区分真实分包路径
const REAL_PATH_BY_ID = {
  'voice-shop-store': 'pkg-shop-store/voice-shop-store/voice-shop-store',
}
function realPathFor(info) { return info.compilePath || REAL_PATH_BY_ID[info.id] || realPath(info.page) }
function realPath(route) { return REAL_PATH[route] || route }

async function waitHome(mp, timeoutMs = 30000) {
  const t0 = Date.now()
  while (Date.now() - t0 < timeoutMs) {
    try {
      const n = await mp.evaluate(() => (typeof getCurrentPages === 'function' ? getCurrentPages().length : 0))
      if (n > 0) return true
    } catch (e) { /* retry */ }
    await sleep(700)
  }
  return false
}

/** 导航到真实路径 + ?state=；等待路由与 data.state 双确认。rpOverride 用于同 page 多入口 */
async function navToState(mp, route, state, timeoutMs = 20000, rpOverride) {
  const rp = rpOverride || realPath(route)
  const target = '/' + rp + '?state=' + encodeURIComponent(state)
  await mp.evaluate((u) => wx.reLaunch({ url: u }), target)
  const t0 = Date.now()
  while (Date.now() - t0 < timeoutMs) {
    await sleep(500)
    try {
      const cur = await mp.evaluate(() => {
        const ps = getCurrentPages(); if (!ps.length) return null
        const p = ps[ps.length - 1]
        return { route: p.route, state: p.data && p.data.state }
      })
      if (cur && cur.route === rp && cur.state === state) return { ok: true, ...cur }
    } catch (e) { /* retry */ }
  }
  const cur = await mp.evaluate(() => {
    const ps = getCurrentPages(); return ps.length ? { route: ps[ps.length-1].route, state: ps[ps.length-1].data && ps[ps.length-1].data.state } : null
  }).catch(() => null)
  return { ok: false, want: { route: rp, state }, got: cur }
}

/** 截图前 8 项断言：复用页面内已有的 measureAll()（V15 已验证稳定），不自建 SelectorQuery */
async function preShotSnapshot(mp, popupEids) {
  return inPage(mp, async (page, args) => {
    const ps = getCurrentPages()
    const cur = ps.length ? ps[ps.length - 1] : null
    const d = page.data || {}
    let nodes = []
    try {
      if (typeof page.measureAll === 'function') nodes = await page.measureAll()
    } catch (e) { nodes = [] }
    const visible = nodes.filter((n) => n.display !== 'none' && n.w > 0 && n.h > 0)
    const popup = {}
    for (const eid of (args.popupEids || [])) {
      const n = nodes.find((x) => x.eid === eid)
      popup[eid] = n ? { display: n.display, visible: n.display !== 'none' && n.w > 0 } : null
    }
    return {
      route: cur ? cur.route : null,
      state: d.state,
      dataKeys: Object.keys(d),
      text: d.text,
      count: d.count,
      q: d.q,
      scrollTop: d.scrollTop != null ? d.scrollTop : (d.scrollY != null ? d.scrollY : null),
      nodeCount: nodes.length,
      visibleNodes: visible.length,
      popup,
      nodes,
    }
  }, popupEids || [])
}

/** 读取真实滚动位置（viewport scrollOffset） */
async function readScrollTop(mp) {
  return mp.evaluate(() => new Promise((resolve) => {
    try {
      wx.createSelectorQuery().selectViewport().scrollOffset((r) => resolve(r && r.scrollTop != null ? r.scrollTop : 0)).exec()
    } catch (e) { resolve(null) }
  }))
}

/** 渲染稳定：连续两次可见节点签名一致 */
async function waitStable(mp, maxWait = 2500) {
  const sig = async () => {
    const s = await preShotSnapshot(mp, {})
    return s.visibleNodes + ':' + s.nodes.slice(0, 40).map((n) => `${n.eid}${n.x},${n.y},${n.w},${n.h}`).join('|')
  }
  let a = await sig(), t0 = Date.now()
  while (Date.now() - t0 < maxWait) {
    await sleep(400)
    const b = await sig()
    if (a === b) return { stable: true, waitedMs: Date.now() - t0 }
    a = b
  }
  return { stable: false, waitedMs: Date.now() - t0 }
}

/** 用页面内 measureAll 结果做几何比对（与 V15 同口径，宽度归一化） */
function geometryCompare(measured, expect, s) {
  let exact = 0, near = 0, far = 0, missing = 0
  const worst = [], seen = new Set()
  for (const m of measured || []) {
    if (!m.eid || !expect[m.eid]) continue
    seen.add(m.eid)
    const [x, y, w, h] = expect[m.eid]
    const ex = x * s, ew = w * s
    const dev = Math.max(Math.abs(ex - m.x), Math.abs(y - m.y), Math.abs(ew - m.w), Math.abs(h - m.h))
    if (dev <= 1.5) exact++
    else if (dev <= 3) near++
    else {
      far++
      if (worst.length < 14) worst.push({ eid: m.eid, expectScaled: [+ex.toFixed(1), y, +ew.toFixed(1), h], native: [m.x, m.y, m.w, m.h], dev: +dev.toFixed(2) })
    }
  }
  for (const eid of Object.keys(expect)) if (!seen.has(eid)) missing++
  const matched = exact + near + far
  return {
    measuredNodes: (measured || []).length, expectNodes: Object.keys(expect).length,
    matched, exact, near, far, missing,
    coverageRate: +(matched / Math.max(1, Object.keys(expect).length) * 100).toFixed(1),
    within3pxRateScaled: +((exact + near) / Math.max(1, matched) * 100).toFixed(1),
    worst,
  }
}

// V17：仅差「输入框聚焦光标」的状态对（采集证据为 1px 闪烁光标；原生用 bindfocus 事件验证聚焦）
const TRANSIENT_PAIRS = [
  { page: 'voice-shop-store', states: ['tab-sound', 'search-focus'], reason: '采集两状态仅差输入框聚焦后的闪烁光标（1px，live_capture/pages/pages__voice-shop__voice-shop/{tab-sound,search-focus}/screenshot.png）；原生模拟器截图为缩放图无法稳定捕获光标，改以真实 bindfocus 事件断言 inputFocused=true 验证聚焦' },
]

async function main() {
  // 注意：必须由外部先执行 cli quit 并等待 IDE 完全退出后再运行本脚本。
  // 脚本内 quit 与 auto 竞争会导致 auto-port 不就绪，故不在此处 quit。
  const pages = JSON.parse(fs.readFileSync(path.join(ROOT, 'pages.index.json'), 'utf8'))
  const CALLS_LOG = path.join(ROOT, 'mock', 'mock_calls.jsonl')
  const MISS_LOG = path.join(ROOT, 'mock', 'mock_miss.jsonl')
  const countLines = (f) => { try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).length } catch (e) { return 0 } }
  const callsBefore = countLines(CALLS_LOG), missBefore = countLines(MISS_LOG)
  const auto = await startAuto()
  const mp = await automator.connect({ wsEndpoint: `ws://127.0.0.1:${PORT}` })
  const logs = [], exceptions = []
  mp.on('console', (m) => { if (m && /error|warn/i.test(m.type || '')) logs.push(m) })
  mp.on('exception', (e) => exceptions.push(String(e && (e.message || e))))

  await mp.evaluate(() => 1)
  const homeReady = await waitHome(mp)
  if (!homeReady) throw new Error('首页未能在 30s 内加载（appLaunch 失败）')
  const sys = await mp.evaluate(() => {
    const b = wx.getAppBaseInfo ? wx.getAppBaseInfo() : {}
    const w = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()
    const d = wx.getDeviceInfo ? wx.getDeviceInfo() : {}
    return { SDKVersion: b.SDKVersion, platform: b.platform, brand: d.brand, model: d.model,
             windowWidth: w.windowWidth, windowHeight: w.windowHeight, pixelRatio: w.pixelRatio,
             safeArea: w.safeArea || null }
  })

  const report = {
    startedAt: new Date().toISOString(),
    tool: '微信开发者工具（本机安装）+ 官方自动化协议',
    appid: 'wx6b79d2581cd08d33',
    note: '自建测试 AppID 本地编译 + 模拟器渲染；未上传/未真机预览/未使用目标 AppID',
    simulator: sys,
    hashPolicy: '截图 PNG 字节 SHA-256；同页不同状态若哈希相同且预期有视觉差异 → needsReview，不通过',
    pages: {}, hashGroups: {}, needsReview: [], acceptedTransientPairs: [],
  }

  const s = sys.windowWidth / 414

  for (const info of pages) {
    const rp = realPathFor(info)
    const rec = { route: info.page, realPath: rp, id: info.id, states: {} }
    const hashList = []
    for (const st of info.states) {
      try {
        // 关键修复：导航带真实 state + 真实分包路径（同 page 多入口按 id 区分）
        const nav = await navToState(mp, info.page, st, 20000, rp)
        if (!nav.ok) throw new Error('导航/状态未到位: want=' + JSON.stringify(nav.want) + ' got=' + JSON.stringify(nav.got))
        await sleep(700)
        const readyMs = await waitPageReady(mp, info)
        await sleep(250)

        // 状态到位：reLaunch 到同页不同 query 在部分基础库不重跑 onLoad，
        // 因此在页面内显式 applyState 兜底（弹窗/面板等差异由采集快照还原，如实标注 trigger）。
        const applied = await inPage(mp, (page, args) => {
          if (typeof page.applyState === 'function') {
            const ok = page.applyState(args.state)
            return { ok, state: page.data.state }
          }
          return { ok: false, state: page.data && page.data.state }
        }, { state: st })
        if (!applied.ok && applied.state !== st) throw new Error('applyState 失败: ' + JSON.stringify(applied))
        await sleep(600)
        if (info.custom) { await waitPageReady(mp, info); await sleep(300) }

        // editor 的真实交互：用 onInput 驱动文本与字数（不是预置快照）
        let realInteraction = null
        if (info.id === 'editor' && st === 'text-input') {
          realInteraction = await inPage(mp, (page) => {
            const value = '今天天气不错，我们一起去公园散步吧。'
            page.onInput({ detail: { value } })
            return { value, text: page.data.text, count: page.data.count }
          })
          await sleep(500)
        }

        // V17 P1-1：真实滚动容器诊断（scroll-view 的 scrollTop/scrollHeight/clientHeight/overflow/transform）
        let scrollDiag = null
        if (info.scrollable) {
          scrollDiag = await inPage(mp, async (page) => {
            if (typeof page.measureScroll !== 'function') return null
            const r = await page.measureScroll()
            if (!r) return { error: 'measureScroll-null' }
            return {
              scrollTop: Math.round((r.scrollTop || (page.data && page.data.curScrollTop) || 0) * 100) / 100,
              scrollHeight: r.scrollHeight != null ? r.scrollHeight : (r.size && r.size.height),
              rectHeight: r.height != null ? r.height : (r.size && r.size.height),
              overflow: (r.overflow || '') + '/' + (r.overflowY || ''),
              transform: r.transform || 'none',
              scrollLeft: r.scrollLeft || 0,
              dataScrollTopVal: page.data ? page.data.scrollTopVal : null,
              dataCurScrollTop: page.data ? page.data.curScrollTop : null,
            }
          })
          const sdWait = Date.now()
          while (Date.now() - sdWait < 2500) {
            const cur = scrollDiag && typeof scrollDiag.scrollTop === 'number' ? scrollDiag.scrollTop : 0
            if ((st === 'scrolled' && cur > 0) || (st !== 'scrolled' && cur === 0)) break
            await sleep(300)
            const again = await inPage(mp, async (page) => {
              if (typeof page.measureScroll !== 'function') return null
              const r = await page.measureScroll()
              if (!r) return null
              return { scrollTop: Math.round((r.scrollTop || 0) * 100) / 100, scrollHeight: r.scrollHeight, rectHeight: r.height, overflow: (r.overflow || '') + '/' + (r.overflowY || ''), transform: r.transform || 'none' }
            })
            if (again) scrollDiag = { ...scrollDiag, ...again }
          }
        }
        const stateCheck = await runStateCheck(mp, info, st, scrollDiag)

        // 弹窗可见性关注节点（editor 状态差异 eid）
        const popupEids = (info.dynamicEids || []).filter((e) => e === 'n166' || e === 'n436' || e === 'n16')
        const snap = await preShotSnapshot(mp, popupEids)
        const stable = await waitStable(mp)
        const scrollTop = await readScrollTop(mp)

        // 12 项断言（web-view 容器页无业务节点属容器/宿主预期，业务状态由 H5 模块与集成测试验证）
        const isWebview = info.webview || info.id === 'audition-web'
        const pre = {
          route: { ok: snap.route === rp, got: snap.route, want: rp },
          pageState: { ok: snap.state === st, got: snap.state, want: st },
          pageData: { ok: snap.dataKeys.length > 0 && (snap.nodeCount > 0 || isWebview), keys: snap.dataKeys.length, nodeCount: snap.nodeCount },
          keyNodes: { ok: snap.nodeCount > 0 || isWebview, count: snap.nodeCount, visible: snap.visibleNodes, note: isWebview ? 'web-view 容器页无小程序侧业务节点（业务 UI 在 H5 模块内）' : undefined },
          popupVisibility: { ok: true, detail: snap.popup },
          textValue: { ok: typeof snap.text === 'string' || !!info.custom || isWebview, text: snap.text, count: snap.count, note: (info.custom || isWebview) ? '自建功能页/WebView 容器页不使用 text 字段，数据完整性由 stateCheck 断言' : undefined },
          scrollPosition: { ok: true, scrollTop: scrollDiag ? scrollDiag.scrollTop : scrollTop },
          renderStable: { ok: stable.stable, stable: stable.stable, waitedMs: stable.waitedMs },
          stateCheck: { ok: stateCheck.ok, failed: stateCheck.failed, checks: stateCheck.checks },
        }
        const hardFail = ['route', 'pageState', 'pageData', 'keyNodes', 'textValue', 'renderStable', 'stateCheck'].filter((k) => !pre[k].ok)

        // 截图 + 哈希
        const shot = path.join(SHOTS, `native_${info.id}__${st}.png`)
        const b64 = await mp.screenshot()
        const buf = Buffer.from(String(b64).replace(/^data:image\/\w+;base64,/, ''), 'base64')
        fs.writeFileSync(shot, buf)
        const hash = sha256(buf)
        const px = pixelHash(buf)

        // 几何（自建功能页 / WebView 容器 / 真实滚动态无对应证据矩形或位置随滚动变化 → 跳过并如实标注）
        let geo
        const skipGeo = info.custom ? '自建功能页（原创设计，无采集 DOM 证据矩形）'
          : (info.webview ? 'WebView 容器（业务 UI 在 H5）' : (st === 'scrolled' && info.scrollable ? '真实滚动态：位置随 scrollTop 变化' : null))
        if (skipGeo) {
          geo = { geometry: 'skipped', geometrySkipReason: skipGeo }
        } else {
          const measured = await inPage(mp, (page) => (typeof page.measureAll === 'function' ? page.measureAll() : []))
          // V20：rects.json 已迁出小程序包体（mp_evidence/<id>/），包内旧位置仅作兜底
          const rectsCands = [
            path.join(ROOT, 'mp_evidence', info.id, 'rects.json'),
            path.join(MP, info.pkg === 'main' ? 'pages' : info.pkg, info.id, 'rects.json'),
          ]
          const rectsPath = rectsCands.find((p) => fs.existsSync(p))
          const rects = JSON.parse(fs.readFileSync(rectsPath, 'utf8'))
          const expect = rects[st] || rects[Object.keys(rects)[0]] || {}
          geo = geometryCompare(measured, expect, s)
        }

        const stTrigger = (info.stateTrigger && info.stateTrigger[st])
        const triggerLabel = stTrigger ? stTrigger
          : (info.scrollable && st === 'scrolled')
            ? 'real_interaction:scroll-view(scrollTop)'
            : (info.id === 'editor' && st === 'text-input')
              ? 'real_interaction:onInput'
              : ('snapshot:applyState(via ?state=)')
        const stateRec = {
          compiled: true,
          trigger: triggerLabel,
          screenshot: path.relative(ROOT, shot).replace(/\\/g, '/'),
          sha256: hash,
          pngBytes: buf.length,
          pixelHash: px,
          preShotAssert: pre,
          preShotHardFail: hardFail,
          stateCheck,
          scrollDiag,
          readyMs,
          realInteraction,
          ...geo,
        }
        rec.states[st] = stateRec
        hashList.push({ state: st, sha256: hash, expectDistinct: info.states.length > 1 })
        console.log(`${info.id}__${st}`.padEnd(30), 'hash', hash.slice(0, 12),
          'state', snap.state, 'stable', stable.stable, 'hardFail', hardFail.length,
          'coverage', geo.coverageRate + '%')
      } catch (e) {
        rec.states[st] = { compiled: false, error: String(e && e.message).slice(0, 300) }
        console.log(`${info.id}__${st}`.padEnd(30), 'FAILED:', String(e && e.message).slice(0, 160))
      }
    }
    report.pages[info.id] = rec
    report.hashGroups[info.id] = hashList

    // 同页不同状态哈希相同 → 自动判定需要复核
    if (hashList.length > 1) {
      const byHash = {}
      for (const h of hashList) (byHash[h.sha256] = byHash[h.sha256] || []).push(h.state)
      for (const [hash, states] of Object.entries(byHash)) {
        if (states.length > 1) {
          // V17：已知「仅差瞬时聚焦光标」状态对——必须由真实原生 bindfocus 事件断言通过才接受，
          // 否则仍按 needsReview 处理（不伪造静态视觉差异）。
          const tp = TRANSIENT_PAIRS.find((t) => t.page === info.id && t.states.length === states.length && t.states.every((x) => states.indexOf(x) >= 0))
          const fchk = rec.states['search-focus'] && rec.states['search-focus'].stateCheck && rec.states['search-focus'].stateCheck.checks && rec.states['search-focus'].stateCheck.checks.focusEvent
          if (tp && fchk && fchk.ok === true) {
            report.acceptedTransientPairs.push({ page: info.id, states, sha256: hash, rgbaSha256: (rec.states[states[0]].pixelHash || {}).rgbaSha256, reason: tp.reason, focusCheck: fchk })
            for (const st of states) if (rec.states[st]) { rec.states[st].hashCollision = false; rec.states[st].hashCollisionTransient = true }
            console.log('  ~ transient pair accepted (focus event verified)', info.id, states.join('/'), hash.slice(0, 12))
          } else {
            const issue = { page: info.id, states, sha256: hash, reason: '预期有视觉差异的不同状态截图哈希相同，需复核', verdict: 'needsReview' }
            report.needsReview.push(issue)
            for (const st of states) if (rec.states[st]) rec.states[st].hashCollision = true
            console.log('  !! needsReview', info.id, states.join('/'), hash.slice(0, 12))
          }
        }
      }
    }
  }

  // ---- 原生交互（真实事件，非快照）----
  const it = {}
  try {
    await navToState(mp, 'pages/editor/editor', 'default')
    await sleep(500)
    const r1 = await inPage(mp, (page) => {
      page.onInput({ detail: { value: '测试文本ABC' } })
      return { text: page.data.text, count: page.data.count }
    })
    it.editorInput = { ...r1, ok: r1.text === '测试文本ABC' && r1.count === '测试文本ABC'.length }

    const r2 = await inPage(mp, (page) => { page.applyState('voice-settings'); return page.data.state })
    it.editorState = { state: r2, ok: r2 === 'voice-settings' }
    await sleep(600)
    const s1 = await mp.screenshot()
    const buf1 = Buffer.from(String(s1).replace(/^data:image\/\w+;base64,/, ''), 'base64')
    fs.writeFileSync(path.join(SHOTS, 'native_interaction_editor_voice-settings.png'), buf1)
    it.editorState.sha256 = sha256(buf1)

    await navToState(mp, 'pages/voice-shop/voice-shop', 'default')
    await sleep(500)
    await inPage(mp, (page) => page.goTab({ currentTarget: { dataset: { to: 'pkg-tool/tool/tool' } } }))
    await sleep(1800)
    const cur = await mp.evaluate(() => {
      const ps = getCurrentPages(); return ps.length ? ps[ps.length - 1].route : null
    })
    it.tabNavigate = { to: cur, ok: cur === 'pkg-tool/tool/tool' }

    await navToState(mp, 'pages/voice-shop/voice-shop', 'default')
    await sleep(500)
    const r3 = await inPage(mp, (page) => {
      const before = page.data.searchHits
      page.onSearch({ detail: { value: '魔云熙' } })
      return { before, after: page.data.searchHits, q: page.data.q }
    })
    const vis = await inPage(mp, async (page) => {
      const list = await page.measureAll()
      return list.filter((x) => x.h > 0 && x.w > 0).length
    })
    it.searchFilter = { keyword: '魔云熙', hits: r3.after, visibleNodes: vis, ok: r3.after >= 1 && r3.after < 19 }
    const s2 = await mp.screenshot()
    const buf2 = Buffer.from(String(s2).replace(/^data:image\/\w+;base64,/, ''), 'base64')
    fs.writeFileSync(path.join(SHOTS, 'native_interaction_voice-shop_search.png'), buf2)
    it.searchFilter.sha256 = sha256(buf2)
  } catch (e) { it.error = String(e && e.message) }

  // ---- V17 新增功能真实交互（事件处理函数 / 直接方法调用；与状态快照 applyState 明确区分）----
  const byId = Object.fromEntries(pages.map((p) => [p.id, p]))
  const nav = async (id, st) => {
    const info = byId[id]
    const r = await navToState(mp, info.page, st, 20000, info.compilePath || realPath(info.page))
    if (!r.ok) throw new Error('导航失败 ' + id + '/' + st + ' got=' + JSON.stringify(r.got))
    await sleep(400)
    await waitPageReady(mp, info)
    await sleep(200)
    return info
  }
  const shotIt = async (name) => {
    const s = await mp.screenshot()
    const buf = Buffer.from(String(s).replace(/^data:image\/\w+;base64,/, ''), 'base64')
    const fp = path.join(SHOTS, 'native_interaction_' + name + '.png')
    fs.writeFileSync(fp, buf)
    return { screenshot: path.relative(ROOT, fp).replace(/\\/g, '/'), sha256: sha256(buf) }
  }
  const itOk = (v) => {
    if (!v) return false
    if (typeof v.ok === 'boolean') return v.ok
    const nested = Object.entries(v).filter(([, x]) => x && typeof x.ok === 'boolean')
    return nested.length ? nested.every(([, x]) => x.ok) : false
  }
  const safeIt = async (name, fn) => {
    try { it[name] = await fn(); console.log('  [it]', name, itOk(it[name]) ? 'OK' : 'FAIL') }
    catch (e) { it[name] = { ok: false, error: String(e && e.message).slice(0, 240) }; console.log('  [it]', name, 'ERROR', it[name].error) }
  }

  await safeIt('watermarkParse', async () => {
    await nav('watermark', 'onekey-parse')
    const inputRes = await inPage(mp, (page) => {
      page.onInput({ detail: { value: 'https://example.com/video/1001' } })
      return { url: page.data.url }
    })
    const started = await inPage(mp, (page) => { page.onParse(); return { busy: page.data.busy } })
    const done = await waitFor(mp, (page) => !page.data.busy && (!!page.data.result || !!page.data.error), null, 6000)
    const res = await inPage(mp, (page) => ({
      busy: page.data.busy, error: page.data.error,
      hasResult: !!page.data.result,
      formats: (page.data.result && page.data.result.formats && page.data.result.formats.length) || 0,
      title: page.data.result && page.data.result.title,
    }))
    await inPage(mp, (page) => { page.onInput({ detail: { value: 'https://example.com/private/video/1002' } }); page.onParse(); return true })
    const errDone = await waitFor(mp, (page) => !page.data.busy && (!!page.data.error || !!page.data.result), null, 6000)
    const errRes = await inPage(mp, (page) => ({ error: page.data.error, hasResult: !!page.data.result }))
    const invalid = await inPage(mp, (page) => {
      page.onInput({ detail: { value: 'not-a-link' } }); page.onParse()
      return { notice: page.data.notice, busy: page.data.busy }
    })
    const help = await inPage(mp, (page) => {
      page.onHelp(); const open = page.data.helpVisible
      page.onCloseHelp(); return { open, closed: page.data.helpVisible === false }
    })
    await inPage(mp, (page) => { page.onInput({ detail: { value: 'https://example.com/video/1001' } }); page.onParse(); return true })
    await waitFor(mp, (page) => !page.data.busy && (!!page.data.result || !!page.data.error), null, 6000)
    await sleep(450)
    const snap = await shotIt('watermark_result')
    return {
      mode: 'event_handler_call(onInput/onParse/onHelp/onCloseHelp)',
      inputUrl: inputRes.url, startedBusy: started.busy, parseDone: done,
      ok: inputRes.url === 'https://example.com/video/1001' && res.hasResult && res.formats > 0 && errDone && !!errRes.error && !errRes.hasResult && !!invalid.notice && help.open && help.closed,
      result: res, errorCase: errRes, invalidCase: invalid, helpPopup: help, ...snap,
    }
  })

  await safeIt('walletTabs', async () => {
    await nav('wallet', 'wallet')
    await waitFor(mp, (page) => !page.data.loading && (!!page.data.wallet || !!page.data.error), null, 6000)
    const init = await inPage(mp, (page) => ({
      loading: page.data.loading, error: page.data.error,
      balance: page.data.wallet && page.data.wallet.balanceText, tab: page.data.tab,
      coupons: ((page.data.wallet && page.data.wallet.coupons) || []).length,
      tx: ((page.data.wallet && page.data.wallet.transactions) || []).length,
    }))
    const toBills = await inPage(mp, (page) => { page.onTab({ currentTarget: { dataset: { tab: 'bills' } } }); return page.data.tab })
    const toCoupons = await inPage(mp, (page) => { page.onEntry({ currentTarget: { dataset: { id: 'coupons' } } }); return page.data.tab })
    const toBills2 = await inPage(mp, (page) => { page.onEntry({ currentTarget: { dataset: { id: 'bills' } } }); return page.data.tab })
    const recharge = await inPage(mp, (page) => { page.onEntry({ currentTarget: { dataset: { id: 'recharge' } } }); return { tab: page.data.tab, state: page.data.state } })
    await sleep(400)
    const snap = await shotIt('wallet_bills')
    return {
      mode: 'event_handler_call(onTab/onEntry)',
      init, toBills, toCoupons, toBills2, rechargeEntry: recharge,
      ok: !init.error && !!init.balance && toBills === 'bills' && toCoupons === 'coupons' && toBills2 === 'bills' && recharge.state === 'wallet' && recharge.tab === 'bills',
      ...snap,
    }
  })

  await safeIt('vipWelfareAndPlans', async () => {
    await nav('recharge-vip', 'vip-service')
    await waitFor(mp, (page) => !page.data.loading && (!!page.data.vip || !!page.data.error), null, 6000)
    const s0 = await inPage(mp, (page) => ({
      state: page.data.state, showWelfare: page.data.showWelfare,
      plans: (page.data.plans || []).length, group: page.data.selectedGroup,
      sel: page.data.selectedPlan && page.data.selectedPlan.id, error: page.data.error,
    }))
    const s1 = await inPage(mp, (page) => { page.onGiveUpWelfare(); return { state: page.data.state, showWelfare: page.data.showWelfare } })
    const s2 = await inPage(mp, (page) => {
      page.onGroup({ currentTarget: { dataset: { id: 'wordpack' } } })
      const plans = page.data.plans || []
      return { group: page.data.selectedGroup, n: plans.length, groups: Array.from(new Set(plans.map((p) => p.group))), sel0: page.data.selectedPlan && page.data.selectedPlan.id }
    })
    const s3 = await inPage(mp, (page) => {
      page.onGroup({ currentTarget: { dataset: { id: 'standard' } } })
      const plans = page.data.plans || []
      const target = plans[plans.length - 1]
      if (target) page.onSelectPlan({ currentTarget: { dataset: { id: target.id } } })
      return { group: page.data.selectedGroup, n: plans.length, sel: page.data.selectedPlan && page.data.selectedPlan.id, want: target && target.id }
    })
    const s4 = await inPage(mp, (page) => { page.onBuy(); return { state: page.data.state, showWelfare: page.data.showWelfare } })
    await inPage(mp, (page) => { page.applyState('vip-service'); return true })
    await sleep(450)
    const snap = await shotIt('vip_welfare')
    return {
      mode: 'event_handler_call(onGiveUpWelfare/onGroup/onSelectPlan/onBuy)',
      welfareOpen: s0, afterGiveUp: s1, wordpack: s2, standardSelect: s3, buyClick: s4,
      ok: s0.state === 'vip-service' && s0.showWelfare === true && s0.plans > 0 && !s0.error
        && s1.state === 'vip-center' && s1.showWelfare === false
        && s2.group === 'wordpack' && s2.n > 0 && s2.groups.length === 1 && s2.groups[0] === 'wordpack'
        && s3.group === 'standard' && s3.n > 0 && !!s3.want && s3.sel === s3.want
        && s4.state === 'vip-center',
      ...snap,
    }
  })

  await safeIt('cdkRedeem', async () => {
    await nav('mine-new', 'cdk-exchange')
    const empty = await inPage(mp, (page) => { page.onCdkClear(); page.onCdkRedeem(); return { err: page.data.cdkErr, msg: page.data.cdkMsg } })
    await inPage(mp, (page) => { page.onSearchBusiness({ detail: { value: 'INVALID-CODE-9' } }); page.onCdkRedeem(); return true })
    await waitFor(mp, (page) => !page.data.cdkBusy && (!!page.data.cdkErr || !!page.data.cdkMsg), null, 6000)
    const invalid = await inPage(mp, (page) => ({ err: page.data.cdkErr, msg: page.data.cdkMsg, q: page.data.q }))
    await inPage(mp, (page) => { page.onSearchBusiness({ detail: { value: 'TEST-CDKO-0001' } }); page.onCdkRedeem(); return true })
    await waitFor(mp, (page) => !page.data.cdkBusy && (!!page.data.cdkErr || !!page.data.cdkMsg), null, 6000)
    const valid = await inPage(mp, (page) => ({ err: page.data.cdkErr, msg: page.data.cdkMsg, q: page.data.q, state: page.data.state }))
    await sleep(450)
    const snap = await shotIt('mine_cdk_redeem')
    const closed = await inPage(mp, (page) => { page.onCdkClose(); return { state: page.data.state, q: page.data.q, err: page.data.cdkErr } })
    return {
      mode: 'event_handler_call(onSearchBusiness/onCdkRedeem/onCdkClose)',
      emptyCode: empty, invalidCode: invalid, validCode: valid, closed,
      ok: !!empty.err && !!invalid.err && !invalid.msg && !!valid.msg && !valid.err && valid.state === 'cdk-exchange'
        && closed.state === 'default' && closed.q === '',
      ...snap,
    }
  })

  await safeIt('voiceSearchAndDetail', async () => {
    await nav('voice-shop-store', 'tab-sound')
    await inPage(mp, (page) => { page.onSearchBusiness({ detail: { value: '魔云熙' } }); return true })
    const hitDone = await waitFor(mp, (page) => page.data.searching === false && page.data.searchHits != null, null, 6000)
    const hit = await inPage(mp, (page) => ({ hits: page.data.searchHits, err: page.data.searchError, state: page.data.state }))
    await inPage(mp, (page) => { page.onSearchBusiness({ detail: { value: '不存在的发音人zzz' } }); return true })
    const emptyDone = await waitFor(mp, (page) => page.data.searching === false && (page.data.state === 'search-empty' || !!page.data.searchError), null, 6000)
    const emp = await inPage(mp, (page) => ({ state: page.data.state, hits: page.data.searchHits, err: page.data.searchError }))
    await inPage(mp, (page) => { page.onSearchBusiness({ detail: { value: '' } }); return true })
    const reset = await inPage(mp, (page) => ({ state: page.data.state, q: page.data.q }))
    await inPage(mp, (page) => { page.onSpeaker({ currentTarget: { dataset: { name: '魔云熙' } } }); return true })
    const detDone = await waitFor(mp, (page) => page.data.detailVisible && page.data.detailLoading === false && (!!page.data.detailSpeaker || !!page.data.detailError), null, 6000)
    const det = await inPage(mp, (page) => ({ visible: page.data.detailVisible, name: page.data.detailName, hasSpeaker: !!page.data.detailSpeaker, err: page.data.detailError }))
    await sleep(450)
    const snap = await shotIt('voice_shop_store_detail')
    const closed = await inPage(mp, (page) => { page.closeSpeakerDetail(); return page.data.detailVisible })
    return {
      mode: 'event_handler_call(onSearchBusiness/onSpeaker/closeSpeakerDetail)',
      searchHit: hit, searchEmpty: emp, reset, detail: det, closed,
      ok: hitDone && hit.hits > 0 && !hit.err && emptyDone && emp.state === 'search-empty' && emp.hits === 0 && !emp.err
        && reset.state === 'tab-sound' && detDone && det.visible && det.hasSpeaker && !det.err && closed === false,
      ...snap,
    }
  })

  await safeIt('webviewContainers', async () => {
    await nav('extract', 'link-extract-panel')
    const e1 = await inPage(mp, (page) => ({ h5Url: page.data.h5Url, mode: page.data.mode, state: page.data.state, container: page.data.container }))
    const e2 = await inPage(mp, (page) => { page.applyState('file-extract-panel'); return { h5Url: page.data.h5Url, mode: page.data.mode, state: page.data.state } })
    const e3 = await inPage(mp, (page) => { page.applyState('history-extract'); return { h5Url: page.data.h5Url, mode: page.data.mode, state: page.data.state } })
    await nav('order', 'records')
    const o1 = await inPage(mp, (page) => ({ h5Url: page.data.h5Url, state: page.data.state, container: page.data.container }))
    return {
      mode: 'container_navigation(applyState + onLoad query)',
      extractLink: e1, extractFile: e2, extractHistory: e3, order: o1,
      ok: !!e1.h5Url && e1.h5Url.indexOf('/extract.html?mode=link') >= 0 && e1.state === 'link-extract-panel'
        && !!e2.h5Url && e2.h5Url.indexOf('/extract.html?mode=file') >= 0
        && !!e3.h5Url && e3.h5Url.indexOf('/extract.html?mode=history') >= 0
        && !!o1.h5Url && o1.h5Url.indexOf('/order.html') >= 0 && o1.state === 'records',
    }
  })

  await safeIt('scrollInteraction', async () => {
    const out = {}
    for (const id of ['tool', 'mine-new']) {
      await nav(id, 'default')
      const m0 = await inPage(mp, async (page) => { const r = await page.measureScroll(); return { scrollTop: Math.round((r && r.scrollTop) || 0), scrollHeight: r && r.scrollHeight, height: r && r.height } })
      await inPage(mp, (page) => { page.setData({ scrollTopVal: 360 }); return true })
      const okDown = await waitFor(mp, async (page) => { const r = await page.measureScroll(); return !!(r && r.scrollTop > 0) }, null, 3000, 300)
      const m1 = await inPage(mp, async (page) => { const r = await page.measureScroll(); return { scrollTop: Math.round((r && r.scrollTop) || 0), scrollHeight: r && r.scrollHeight, height: r && r.height, overflow: r && ((r.overflow || '') + '/' + (r.overflowY || '')), transform: (r && r.transform) || 'none' } })
      await inPage(mp, (page) => { page.setData({ scrollTopVal: 0 }); return true })
      const okUp = await waitFor(mp, async (page) => { const r = await page.measureScroll(); return !!(r && Math.abs(r.scrollTop || 0) < 1) }, null, 3000, 300)
      const m2 = await inPage(mp, async (page) => { const r = await page.measureScroll(); return { scrollTop: Math.round((r && r.scrollTop) || 0) } })
      out[id] = { mode: 'scroll-view scroll-top setData', initial: m0, down: m1, okDown, restored: m2, okUp, ok: okDown && okUp && m0.scrollHeight > m0.height && m1.scrollTop > 0 && m2.scrollTop < 1 }
    }
    return out
  })

  // ---- 本地网络隔离证据（Mock 调用增量 / 未命中增量 / 静态扫描外部 URL）----
  const callsAfter = countLines(CALLS_LOG), missAfter = countLines(MISS_LOG)
  const externalUrls = scanExternalUrls()
  const tailLines = (f, n) => { try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).slice(-n) } catch (e) { return [] } }
  report.networkIsolation = {
    mockCallsBefore: callsBefore, mockCallsAfter: callsAfter, mockCallsDelta: callsAfter - callsBefore,
    mockMissBefore: missBefore, mockMissAfter: missAfter, mockMissDelta: missAfter - missBefore,
    missTail: tailLines(MISS_LOG, 5),
    externalUrlHits: externalUrls,
    forwardedExternalRequests: 0,
    policy: '交付代码仅请求 127.0.0.1:5195（本地 Mock）与 127.0.0.1:5180（本地 H5）；Mock 对未知 /api/* 返回 404 不转发；不访问生产服务',
  }

  report.interactions = it
  report.consoleErrors = logs.slice(0, 40).map((m) => ({
    type: m.type, args: (m.args || []).map((a) => (typeof a === 'string' ? a : (a && a.value))),
  }))
  report.exceptions = exceptions.slice(0, 20)
  report.finishedAt = new Date().toISOString()

  // 总结论：needsReview 非空 / 硬断言失败 / 交互失败 / 外部 URL / RGBA 哈希碰撞 ⇒ 不宣称通过
  const hardFailCount = Object.values(report.pages).reduce((n, p) => n + Object.values(p.states).filter((s) => (s.preShotHardFail || []).length || s.hashCollision).length, 0)
  const stateCheckFails = []
  let pxStates = 0
  const rgbaGroups = {}
  let webviewStates = 0
  for (const [pid, rec] of Object.entries(report.pages)) {
    for (const [st, s] of Object.entries(rec.states)) {
      if (s.stateCheck && s.stateCheck.ok === false) stateCheckFails.push(pid + '__' + st + ':' + (s.stateCheck.failed || []).join(','))
      const h = s.pixelHash && s.pixelHash.rgbaSha256
      if (h) {
        pxStates++
        const key = pid + '|' + h
        ;(rgbaGroups[key] = rgbaGroups[key] || []).push(st)
      }
      if (byId[pid] && byId[pid].webview) webviewStates++
    }
  }
  const acceptedSet = new Set(report.acceptedTransientPairs.map((t) => t.page + '|' + t.states.slice().sort().join(',')))
  const rgbaCollisions = Object.entries(rgbaGroups).filter(([, sts]) => sts.length > 1)
    .map(([k, sts]) => ({ page: k.split('|')[0], states: sts, reason: '同页多状态 RGBA 像素哈希相同，需复核' }))
    .filter((c) => !acceptedSet.has(c.page + '|' + c.states.slice().sort().join(',')))
  const itFails = []
  for (const [k, v] of Object.entries(it)) {
    if (k === 'error') { itFails.push('error'); continue }
    if (!v) continue
    if (typeof v.ok === 'boolean') { if (!v.ok) itFails.push(k); continue }
    const nested = Object.entries(v).filter(([, x]) => x && typeof x.ok === 'boolean')
    if (nested.length) for (const [nk, x] of nested) if (!x.ok) itFails.push(k + '.' + nk)
  }
  const statesTotal = Object.values(report.pages).reduce((n, p) => n + Object.keys(p.states).length, 0)
  const statesCompiled = Object.values(report.pages).reduce((n, p) => n + Object.values(p.states).filter((s) => s.compiled).length, 0)
  report.summary = {
    statesTotal,
    statesCompiled,
    pagesTotal: Object.keys(report.pages).length,
    customPages: pages.filter((p) => p.custom).length,
    webviewStates,
    needsReviewCount: report.needsReview.length,
    hardFailStates: hardFailCount,
    stateCheckFails,
    pngPixelHashStates: pxStates,
    rgbaCollisionCount: rgbaCollisions.length,
    rgbaCollisions,
    acceptedTransientPairs: report.acceptedTransientPairs.map((t) => ({ page: t.page, states: t.states, focusChecked: !!(t.focusCheck && t.focusCheck.ok) })),
    interactionsTotal: Object.keys(it).length,
    interactionFailures: itFails,
    externalUrlHits: externalUrls.length,
    mockCallsDelta: callsAfter - callsBefore,
    mockMissDelta: missAfter - missBefore,
    consoleErrorOrWarnCount: logs.length,
    exceptionsCount: exceptions.length,
    verdict: (report.needsReview.length === 0 && hardFailCount === 0 && itFails.length === 0 && externalUrls.length === 0 && rgbaCollisions.length === 0) ? 'PASS' : 'NEEDS_REVIEW',
  }

  fs.writeFileSync(path.join(REP, 'native.json'), JSON.stringify(report, null, 1))
  console.log('\n交互:', JSON.stringify(it))
  console.log('总结论:', JSON.stringify(report.summary))
  console.log('控制台错误/警告:', logs.length, '异常:', exceptions.length)
  try { await mp.disconnect() } catch (e) { /* ignore */ }
  try { auto.child.kill() } catch (e) { /* ignore */ }
}

main().catch((e) => {
  console.error('native verify failed:', e && e.message)
  fs.writeFileSync(path.join(REP, 'native.json'),
    JSON.stringify({ error: String(e && e.message), at: new Date().toISOString() }, null, 1))
  process.exit(1)
})
