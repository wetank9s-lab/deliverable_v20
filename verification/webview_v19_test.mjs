// V19 验收：P0 遗留修复 + 多视口/安全区/软键盘 + 时长校验证据分层 + 小程序 WebView 外壳形态
// 复用 V18 的 99 项验收（verification/webview_v18_test.mjs，另行运行）；本脚本聚焦 V19 新增/变更项。
// 环境：Chromium(playwright-core) + vite dev 127.0.0.1:5180 + offline mock 127.0.0.1:5195，仅环回地址。
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { chromium } from 'playwright-core'
import { PNG } from 'pngjs'

import { ROOT, chromeExe } from './_portable.mjs'
const EXE = chromeExe()
const H5 = process.env.H5_URL || 'http://127.0.0.1:5180'
const MOCK = process.env.MOCK_URL || 'http://127.0.0.1:5195'
const OUT = path.join(ROOT, 'verification', 'shots')
const REP = path.join(ROOT, 'verification', 'report')
const FIX = path.join(ROOT, 'verification', 'fixtures')
for (const d of [OUT, REP, FIX]) fs.mkdirSync(d, { recursive: true })

const T = (id) => `[data-testid="${id}"]`
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const SHORT_MP4 = path.join(FIX, 'wv_demo_3s.mp4')
const LONG_MP4 = path.join(FIX, 'wv_long_21min.mp4')

async function main() {
  const health = await (await fetch(`${MOCK}/api/health`)).json()
  if (!health.ok || health.version !== 'v19') throw new Error('mock v19 not running: ' + JSON.stringify(health))
  if (health.capabilities.mediaParsing !== false) throw new Error('mock capabilities mismatch: ' + JSON.stringify(health))
  for (const f of [SHORT_MP4, LONG_MP4]) if (!fs.existsSync(f)) throw new Error('missing fixture ' + f)

  const browser = await chromium.launch({ executablePath: EXE, headless: true })
  const ctx = await browser.newContext({ viewport: { width: 414, height: 653 }, deviceScaleFactor: 2, locale: 'zh-CN' })
  const page = await ctx.newPage()

  const consoleErrors = []
  const pageErrors = []
  const netConsoleLogs = []
  const filePosts = [] // 真实发往 /api/extract/file 的请求体（原样）
  const fileResps = [] // /api/extract/file 的响应（状态 + JSON）
  page.on('request', (r) => {
    if (r.method() === 'POST' && /\/api\/extract\/file/.test(r.url())) {
      let parsed = null
      try { parsed = JSON.parse(r.postData() || '{}') } catch (e) { parsed = { __raw: r.postData() } }
      filePosts.push(parsed)
    }
  })
  page.on('response', async (r) => {
    if (/\/api\/extract\/file/.test(r.url())) {
      try { fileResps.push({ status: r.status(), body: await r.json() }) } catch (e) { /* ignore */ }
    }
  })
  page.on('console', (m) => {
    if (m.type() !== 'error') return
    const t = m.text().slice(0, 240)
    if (/^Failed to load resource:/.test(t)) netConsoleLogs.push(t)
    else consoleErrors.push(t)
  })
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 240)))

  const checks = []
  const rec = (group, name, ok, detail) => {
    checks.push({ group, name, ok: !!ok, detail })
    console.log(`${ok ? 'OK  ' : 'FAIL'} [${group}] ${name}`, detail === undefined ? '' : JSON.stringify(detail).slice(0, 180))
    return !!ok
  }
  const waitT = (id, timeout = 9000, state = 'visible') => page.waitForSelector(T(id), { state, timeout })
  const txt = async (id) => ((await page.locator(T(id)).first().innerText()) || '').trim()
  const count = async (id) => page.locator(T(id)).count()
  const visible = async (id) => page.locator(T(id)).first().isVisible().catch(() => false)
  const waitNoLoading = () => page.waitForFunction(() => !document.querySelector('[data-testid="state-loading"]'), null, { timeout: 9000 })
  const goto = async (u) => { await page.goto(H5 + u, { waitUntil: 'domcontentloaded' }) }
  const rectOf = (sel) => page.evaluate((s) => {
    const el = document.querySelector(s)
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { x: +r.x.toFixed(1), y: +r.y.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1), right: +r.right.toFixed(1), bottom: +r.bottom.toFixed(1) }
  }, sel)
  const viewport = () => page.evaluate(() => ({ w: innerWidth, h: innerHeight }))
  const overflow = () => page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, sh: document.documentElement.scrollHeight, ch: document.documentElement.clientHeight }))
  const shots = {}
  const shot = async (name) => {
    const p = path.join(OUT, `wv_v19_${name}.png`)
    await page.screenshot({ path: p })
    const buf = fs.readFileSync(p)
    const png = PNG.sync.read(buf)
    shots[name] = {
      file: path.relative(ROOT, p).replace(/\\/g, '/'), width: png.width, height: png.height, bytes: buf.length,
      sha256: crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16), at: new Date().toISOString(),
    }
    return shots[name]
  }
  const setSab = (px) => page.evaluate((v) => document.documentElement.style.setProperty('--wv-sab', v + 'px'), px)

  // ============================================================
  // A. P0-1 提取历史右下角 +：完整可见 / 完整点击区域 / 安全区
  // ============================================================
  await goto('/extract.html?mode=history')
  await waitT('state-success')
  await sleep(200)
  {
    await page.evaluate(() => window.scrollTo(0, 0))
    const vp = await viewport()
    const fab = await rectOf(T('btn-add-extract'))
    const of = await overflow()
    const hit = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="btn-add-extract"]')
      const r = el.getBoundingClientRect()
      const cx = r.x + r.width / 2, cy = r.y + r.height / 2
      const pts = [[cx, cy], [cx - 19, cy], [cx + 19, cy], [cx, cy - 19], [cx, cy + 19], [cx - 14, cy - 14], [cx + 14, cy + 14], [cx - 14, cy + 14], [cx + 14, cy - 14]]
      return pts.map(([x, y]) => { const e = document.elementFromPoint(x, y); return !!(e && e.closest('[data-testid="btn-add-extract"]')) })
    })
    rec('fab', '414×653：+ 按钮完整在视口内（46×46，底边距 22，不再被裁切）',
      !!fab && Math.abs(fab.w - 46) <= 0.5 && Math.abs(fab.h - 46) <= 0.5 && fab.bottom <= vp.h - 20 && Math.abs(vp.h - fab.bottom - 22) <= 1 && fab.x >= 0 && fab.right <= vp.w,
      { fab, vp })
    rec('fab', '414×653：+ 按钮 9 点命中测试全部命中（完整圆形点击区域）', hit.every(Boolean), { pts: hit.length, passed: hit.filter(Boolean).length })
    rec('fab', '414×653：历史页无横向溢出', of.sw <= of.cw, of)
    await shot('fab_history_414')
    // 真实鼠标点击按钮中心 → 弹层打开 → 取消
    await page.mouse.click(fab.x + fab.w / 2, fab.y + fab.h / 2)
    await waitT('extract-sheet')
    rec('fab', '点击 + 中心 → 打开提取方式弹层', await visible('opt-link') && await visible('opt-file'))
    await shot('fab_sheet_414')
    await page.click(T('sheet-cancel'))
    await sleep(200)

    // 列表底部不被 FAB 遮挡：滚到底后最后一条记录底边在 FAB 顶边之上
    const lastClear = await page.evaluate(() => {
      window.scrollTo(0, document.documentElement.scrollHeight)
      const items = document.querySelectorAll('[data-testid="history-item"]')
      const last = items[items.length - 1].getBoundingClientRect()
      const fab = document.querySelector('[data-testid="btn-add-extract"]').getBoundingClientRect()
      return { lastBottom: +last.bottom.toFixed(1), fabTop: +fab.y.toFixed(1), ok: last.bottom <= fab.y - 8 }
    })
    rec('fab', '历史列表滚到底：最后一条记录不被 + 按钮遮挡（底部预留 ≥ 96px）', lastClear.ok, lastClear)
    await page.evaluate(() => window.scrollTo(0, 0))

    // 模拟底部安全区 34px
    await setSab(34)
    await sleep(150)
    const fabSab = await rectOf(T('btn-add-extract'))
    const hitSab = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="btn-add-extract"]')
      const r = el.getBoundingClientRect()
      return [[r.x + r.width / 2, r.bottom - 2], [r.x + 2, r.y + r.height / 2]].map(([x, y]) => { const e = document.elementFromPoint(x, y); return !!(e && e.closest('[data-testid="btn-add-extract"]')) })
    })
    rec('fab', '安全区 34px：+ 按钮上移（底边距 22+34=56），底部边缘仍可命中', !!fabSab && Math.abs(vp.h - fabSab.bottom - 56) <= 1 && hitSab.every(Boolean), { fab: fabSab, vp, hit: hitSab })
    await shot('fab_safearea_history_414')
    await setSab(0)

    // 小视口 320×480
    await page.setViewportSize({ width: 320, height: 480 })
    await sleep(250)
    const fabSm = await rectOf(T('btn-add-extract'))
    const ofSm = await overflow()
    rec('fab', '320×480：+ 按钮仍完整可见（底边距 22）且无横向溢出', !!fabSm && Math.abs(480 - fabSm.bottom - 22) <= 1 && fabSm.right <= 320 && ofSm.sw <= ofSm.cw, { fab: fabSm, overflow: ofSm })
    await shot('fab_history_320x480')
    await page.setViewportSize({ width: 414, height: 653 })
    await sleep(200)
  }

  // ============================================================
  // B. P0-2 消费记录开票提示（Toast）生命周期
  // ============================================================
  await goto('/order.html?tab=invoiceable&month=2026-11')
  await waitT('state-success')
  await sleep(150)
  {
    await page.locator(T('order-item')).first().click()
    await waitT('order-detail')
    await page.click(T('btn-apply-invoice'))
    await waitT('tip')
    const tip1 = await txt('tip')
    rec('toast', '申请开票 → 显示离线 Mock 提示', tip1.includes('离线 Mock 不接入真实开票'))
    await shot('toast_order_tip')

    // 立即切到「已开票订单」：提示必须立刻消失
    await page.click(T('tab-invoiced'))
    await sleep(60)
    const tipAfterTab = await count('tip')
    await waitNoLoading()
    await sleep(150)
    rec('toast', '切换分类（已开票订单）→ 提示立即清除（不残留）', tipAfterTab === 0 && (await count('tip')) === 0, { tipAfterTab })
    await page.locator(T('order-item')).first().click()
    await waitT('order-detail')
    await sleep(150)
    rec('toast', '已开票详情页：无任何残留提示（V18 截图残留修复）', (await count('tip')) === 0 && (await txt('order-detail')).includes('MOCK-INV-202611200001'))
    await shot('order_invoiced_detail')

    // 切到「其他订单」：无残留
    await page.click(T('tab-other'))
    await waitNoLoading()
    await sleep(150)
    rec('toast', '切换分类（其他订单）→ 无残留提示', (await count('tip')) === 0)
    await page.locator(T('order-item')).first().click()
    await waitT('order-detail')
    await sleep(150)
    await shot('order_other')
    await page.locator(T('order-item')).first().click()

    // 申请开票后立刻打开月份弹层 → 提示清除；选择月份 → 无残留
    await page.click(T('tab-invoiceable'))
    await waitNoLoading()
    await sleep(150)
    await page.locator(T('order-item')).first().click()
    await waitT('order-detail')
    await page.click(T('btn-apply-invoice'))
    await waitT('tip')
    await page.click(T('btn-month'))
    await waitT('month-sheet')
    const tipAfterOpenMonth = await count('tip')
    await page.click(T('month-opt-2026-12'))
    await waitT('state-empty')
    const tipAfterMonth = await count('tip')
    rec('toast', '申请开票后打开月份弹层/切换月份 → 提示清除', tipAfterOpenMonth === 0 && tipAfterMonth === 0, { tipAfterOpenMonth, tipAfterMonth })
    await shot('toast_month_switch_clean')

    // 申请开票后立刻进入开票历史 → 提示不跨页；返回后仍不出现（组件卸载清理定时器）
    await page.click(T('btn-repick-month'))
    await waitT('month-sheet')
    await page.click(T('month-opt-2026-11'))
    await waitT('state-success')
    await page.locator(T('order-item')).first().click()
    await waitT('order-detail')
    await page.click(T('btn-apply-invoice'))
    await waitT('tip')
    await page.click(T('btn-invoice-history'))
    await waitT('invoice-history-page')
    await waitNoLoading()
    const tipOnInv = await count('tip')
    rec('toast', '进入开票历史子页：无残余提示', tipOnInv === 0)
    await page.click(T('btn-inv-back'))
    await waitT('order-page')
    await waitNoLoading()
    await sleep(2400) // 超过原 2.2s 定时器，确认卸载清理后不会在返回时冒出
    const tipAfterBack = await count('tip')
    rec('toast', '返回消费记录并等待 2.4s：无延迟冒出的残留提示（定时器已随卸载清理）', tipAfterBack === 0, { tipAfterBack })

    // 自动消失（正常路径）
    await page.locator(T('order-item')).first().click()
    await waitT('order-detail')
    await page.click(T('btn-apply-invoice'))
    await waitT('tip')
    await sleep(2400)
    rec('toast', '提示 2.2s 后自动消失', (await count('tip')) === 0)
  }

  // ============================================================
  // C. P0-4 时长校验证据分层：客户端元数据解码 / Mock 字段校验 / 真实服务端媒体解析（未实现）
  // ============================================================
  await goto('/extract.html?mode=file')
  await waitT('panel-file')
  {
    // C1：客户端浏览器解码真实 MP4 元数据（ffmpeg 生成的真实容器）
    filePosts.length = 0; fileResps.length = 0
    await page.setInputFiles(T('input-file'), SHORT_MP4)
    await waitT('file-name')
    await page.waitForFunction(() => /00:0[23]/.test((document.querySelector('[data-testid="file-meta"]') || {}).textContent || ''), null, { timeout: 6000 })
    const shortMeta = await txt('file-meta')
    await page.click(T('btn-extract-file'))
    await waitT('state-success')
    await sleep(120)
    const p1 = filePosts[filePosts.length - 1]
    const r1 = fileResps[fileResps.length - 1]
    rec('duration-client', '客户端：浏览器解码真实 3s MP4 元数据（file-meta 显示 00:03），请求携带 durationSec≈3', /00:0[23]/.test(shortMeta) && p1 && Number(p1.durationSec) > 2 && Number(p1.durationSec) < 4, { meta: shortMeta, post: p1 })
    rec('duration-client', '客户端：成功响应来自 Mock，并标注 validation.mediaParsed=false（说明响应时长不是服务端解析媒体所得）', r1 && r1.status === 200 && r1.body && r1.body.validation && r1.body.validation.mediaParsed === false, { status: r1 && r1.status, validation: r1 && r1.body && r1.body.validation })

    await page.click(T('btn-file-remove'))
    await sleep(150)
    // 21 分钟真实 MP4 → 客户端拦截，不发请求
    const postsBefore = filePosts.length
    await page.setInputFiles(T('input-file'), LONG_MP4)
    await waitT('file-name')
    await page.waitForFunction(() => /2[01]:\d\d/.test((document.querySelector('[data-testid="file-meta"]') || {}).textContent || ''), null, { timeout: 8000 })
    await waitT('inline-error')
    const longMeta = await txt('file-meta')
    await page.click(T('btn-extract-file'))
    await sleep(350)
    rec('duration-client', '客户端：真实 21min MP4 → 显示 21:00 并前端拦截（请求增量 0）', /2[01]:\d\d/.test(longMeta) && (await txt('inline-error')).includes('文件时长超过 20 分钟') && filePosts.length === postsBefore, { meta: longMeta, postsDelta: filePosts.length - postsBefore, notice: await txt('inline-error') })
    await page.click(T('btn-file-remove'))
    await sleep(150)

    // C2：Mock 请求字段校验（伪造 .mp4，无真实媒体字节；改写请求字段 → Mock 422 字段校验）
    filePosts.length = 0; fileResps.length = 0
    await page.setInputFiles(T('input-file'), { name: 'wv_fake_no_media.mp4', mimeType: 'video/mp4', buffer: Buffer.alloc(2048, 7) })
    await waitT('file-name')
    await sleep(350)
    const fakeMeta = await txt('file-meta')
    let rewritten = null
    const target = '**/api/extract/file'
    await page.route(target, async (route) => {
      const req = route.request()
      const data = JSON.parse(req.postData() || '{}')
      data.durationSec = 1300
      rewritten = data
      await route.continue({ postData: JSON.stringify(data), headers: { ...req.headers(), 'content-type': 'application/json' } })
    })
    await page.click(T('btn-extract-file'))
    await waitT('state-error')
    await sleep(120)
    await page.unroute(target)
    const r2 = fileResps[fileResps.length - 1]
    const errDur = await txt('state-error')
    rec('duration-mock', 'Mock 字段校验：伪造 .mp4（无真实媒体）客户端不显示时长 → 请求字段改写 durationSec=1300 → Mock 422 DURATION_EXCEEDED', !/00:\d\d/.test(fakeMeta) && rewritten && rewritten.durationSec === 1300 && r2 && r2.status === 422 && r2.body.code === 'DURATION_EXCEEDED' && errDur.includes('文件时长超过 20 分钟'), { meta: fakeMeta, sent: rewritten, status: r2 && r2.status, code: r2 && r2.body && r2.body.code })
    rec('duration-mock', 'Mock 422 响应自证：validation.mediaParsed=false / durationSource=request-field（仅字段判断）', r2 && r2.body.validation && r2.body.validation.mediaParsed === false && r2.body.validation.durationSource === 'request-field', r2 && r2.body && r2.body.validation)

    // C3：真实服务端媒体解析——未实现。伪造 .mp4 只要字段 durationSec=3 就被 Mock 接受（证明未读取媒体字节）
    await page.click(T('btn-file-remove'))
    await sleep(150)
    fileResps.length = 0
    await page.setInputFiles(T('input-file'), { name: 'wv_fake_no_media.mp4', mimeType: 'video/mp4', buffer: Buffer.alloc(2048, 7) })
    await waitT('file-name')
    await sleep(350)
    await page.route(target, async (route) => {
      const req = route.request()
      const data = JSON.parse(req.postData() || '{}')
      data.durationSec = 3
      await route.continue({ postData: JSON.stringify(data), headers: { ...req.headers(), 'content-type': 'application/json' } })
    })
    await page.click(T('btn-extract-file'))
    await waitT('state-success')
    await sleep(120)
    await page.unroute(target)
    const r3 = fileResps[fileResps.length - 1]
    rec('duration-real-parse', '真实服务端媒体解析：未实现—伪造非媒体字节 + 字段 durationSec=3 仍被 Mock 200 接受（Mock 不读取文件字节）', r3 && r3.status === 200 && r3.body.validation && r3.body.validation.mediaParsed === false, { status: r3 && r3.status, validation: r3 && r3.body && r3.body.validation })
    rec('duration-real-parse', 'Mock 健康检查自述能力：mediaParsing=false / durationValidation=request-field-only', health.capabilities.mediaParsing === false && health.capabilities.durationValidation === 'request-field-only', health.capabilities)
  }

  // ============================================================
  // D. P0-5 多视口尺寸（保证布局、无溢出、固定元素完整可见）
  // ============================================================
  const VIEWPORTS = [
    [320, 568, 'se1'], [360, 640, 'android_s'], [375, 667, 'iphone8'],
    [390, 844, 'iphone14'], [414, 896, 'iphone11'], [430, 932, 'promax'],
  ]
  const vpResults = {}
  const vpShotFor = { '320x568': ['link', 'history'], '375x667': ['link', 'file', 'order'], '390x844': ['link', 'file', 'history', 'order', 'order_empty'], '430x932': ['link', 'history', 'order'] }
  for (const [w, h, label] of VIEWPORTS) {
    await page.setViewportSize({ width: w, height: h })
    await sleep(120)
    const r = { label }
    // 链接提取
    await goto('/extract.html?mode=link')
    await waitT('panel-link')
    let of = await overflow()
    const cta = await rectOf(T('btn-extract-link'))
    const card = await rectOf(T('panel-link') + ' .wv-card')
    r.link = { overflowX: of.sw <= of.cw, ctaIn: !!cta && cta.x >= 0 && cta.right <= w + 0.5 && cta.y >= 0, cta, cardIn: !!card && card.x >= 0 && card.right <= w + 0.5 }
    if ((vpShotFor[`${w}x${h}`] || []).includes('link')) { await shot(`vp_${w}x${h}_link`); r.link.shot = true }
    // 文件提取
    await goto('/extract.html?mode=file')
    await waitT('panel-file')
    of = await overflow()
    const fcard = await rectOf(T('panel-file') + ' .wv-card')
    const fcta = await rectOf(T('btn-extract-file'))
    r.file = { overflowX: of.sw <= of.cw, cardIn: !!fcard && fcard.x >= 0 && fcard.right <= w + 0.5, ctaIn: !!fcta && fcta.x >= 0 && fcta.right <= w + 0.5 }
    if ((vpShotFor[`${w}x${h}`] || []).includes('file')) await shot(`vp_${w}x${h}_file`)
    // 提取历史（列表 + FAB）
    await goto('/extract.html?mode=history')
    await waitT('state-success')
    await sleep(120)
    of = await overflow()
    const fab = await rectOf(T('btn-add-extract'))
    const filters = await page.evaluate(() => Array.from(document.querySelectorAll('.wv-filter')).map((e) => { const r = e.getBoundingClientRect(); return { x: +r.x.toFixed(1), right: +r.right.toFixed(1) } }))
    r.history = { overflowX: of.sw <= of.cw, fabIn: !!fab && fab.bottom <= h - 8 && fab.right <= w && Math.abs(h - fab.bottom - 22) <= 1, fab, filtersIn: filters.every((f) => f.x >= 0 && f.right <= w + 0.5) }
    if ((vpShotFor[`${w}x${h}`] || []).includes('history')) await shot(`vp_${w}x${h}_history`)
    // 消费记录（列表 + 底部统计栏）
    await goto('/order.html?tab=invoiceable&month=2026-11')
    await waitT('state-success')
    await sleep(120)
    of = await overflow()
    const foot = await rectOf(T('order-foot'))
    const tabs = await rectOf(T('order-page') + ' .wv-tabs')
    const sum = await rectOf(T('order-sum'))
    r.order = { overflowX: of.sw <= of.cw, footAtBottom: !!foot && Math.abs(foot.bottom - h) <= 1 && foot.x >= 0 && foot.right <= w + 0.5, tabsIn: !!tabs && tabs.x >= 0 && tabs.right <= w + 0.5, sumVisible: !!sum && sum.y >= 0 && sum.bottom <= h }
    if ((vpShotFor[`${w}x${h}`] || []).includes('order')) await shot(`vp_${w}x${h}_order`)
    // 消费记录空态
    await goto('/order.html?tab=invoiceable&month=2026-12')
    await waitT('state-empty')
    await sleep(120)
    of = await overflow()
    r.empty = { overflowX: of.sw <= of.cw, msg: await txt('empty-title') }
    if ((vpShotFor[`${w}x${h}`] || []).includes('order_empty')) await shot(`vp_${w}x${h}_order_empty`)
    const allOk = r.link.overflowX && r.link.ctaIn && r.link.cardIn && r.file.overflowX && r.file.cardIn && r.file.ctaIn && r.history.overflowX && r.history.fabIn && r.history.filtersIn && r.order.overflowX && r.order.footAtBottom && r.order.tabsIn && r.order.sumVisible && r.empty.overflowX && r.empty.msg === '没有找到 2026-12 的相关记录'
    vpResults[`${w}x${h}`] = r
    rec('viewports', `${w}×${h}（${label}）：链接/文件/历史/消费记录 无横向溢出，主按钮/FAB/底部统计栏完整可见`, allOk, { link: r.link.ctaIn && r.link.cardIn, file: r.file.cardIn && r.file.ctaIn, history: r.history.fabIn && r.history.filtersIn, order: r.order.footAtBottom && r.order.tabsIn && r.order.sumVisible })
  }
  // 恢复参考视口
  await page.setViewportSize({ width: 414, height: 653 })
  await sleep(120)

  // ============================================================
  // E. P0-5 底部安全区 34px（模拟 iPhone Home Indicator）
  // ============================================================
  await page.setViewportSize({ width: 390, height: 844 })
  await sleep(120)
  {
    await goto('/extract.html?mode=history')
    await waitT('state-success')
    await setSab(34)
    await sleep(150)
    const fab = await rectOf(T('btn-add-extract'))
    rec('safe-area', '历史页安全区 34px：+ 按钮底边距 = 22+34 = 56', !!fab && Math.abs(844 - fab.bottom - 56) <= 1, { fab })
    await shot('safearea_history_390x844')

    await goto('/order.html?tab=invoiceable&month=2026-11')
    await waitT('state-success')
    await setSab(34)
    await sleep(150)
    const foot = await rectOf(T('order-foot'))
    const sum = await rectOf(T('order-sum'))
    const barInfo = await page.evaluate(() => {
      const f = document.querySelector('[data-testid="order-foot"]')
      const cs = getComputedStyle(f)
      return { height: cs.height, paddingBottom: cs.paddingBottom, beforeH: getComputedStyle(f, '::before').height }
    })
    rec('safe-area', '消费记录安全区 34px：底部栏高度 63+34=97、底部留白 22+34=56、统计条本体 41px', !!foot && Math.abs(foot.bottom - 844) <= 1 && Math.abs(foot.h - 97) <= 1 && barInfo.paddingBottom === '56px' && barInfo.beforeH === '41px', { foot, barInfo })
    rec('safe-area', '消费记录安全区：统计文案仍在统计条垂直区间内（不被安全区挤出）', !!sum && sum.y >= foot.y && sum.bottom <= foot.y + 41 + 1, { sum, foot })
    await shot('safearea_order_390x844')

    // 弹层底部也包含安全区
    await page.click(T('btn-month'))
    await waitT('month-sheet')
    await sleep(320) // 等弹层上滑动画结束再量几何
    const sheet = await rectOf(T('month-sheet'))
    const sheetPb = await page.evaluate(() => getComputedStyle(document.querySelector('[data-testid="month-sheet"]')).paddingBottom)
    rec('safe-area', '月份弹层底部含 34px 安全区（贴合视口底边）', !!sheet && Math.abs(sheet.bottom - 844) <= 1 && sheetPb === '34px', { sheet, sheetPb })
    await shot('safearea_sheet_390x844')
    await page.click(T('sheet-cancel'))
    await sleep(100)
  }

  // ============================================================
  // F. P0-5 软键盘（视口高度收缩）后的页面行为
  // ============================================================
  {
    // 链接提取：输入 → 键盘弹出（844→430）→ 内容保持、主按钮仍可见可点、无溢出
    await page.setViewportSize({ width: 390, height: 844 })
    await goto('/extract.html?mode=link')
    await waitT('panel-link')
    await page.fill(T('input-url'), 'https://v.example.com/work/kb-1')
    await page.click(T('input-url'))
    await page.setViewportSize({ width: 390, height: 430 })
    await page.evaluate(() => window.dispatchEvent(new Event('resize')))
    await sleep(250)
    const kb = await page.evaluate(() => ({ active: document.activeElement && document.activeElement.getAttribute('data-testid'), value: document.querySelector('[data-testid="input-url"]').value, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }))
    const ctaKb = await rectOf(T('btn-extract-link'))
    await shot('keyboard_link_390x430')
    rec('keyboard', '链接页软键盘（844→430）：输入值保留、无横向溢出、主按钮仍在视口内', kb.value === 'https://v.example.com/work/kb-1' && kb.sw <= kb.cw && !!ctaKb && ctaKb.y >= 0 && ctaKb.bottom <= 430, { input: { active: kb.active, value: kb.value }, cta: ctaKb, overflowX: kb.sw <= kb.cw })
    await page.click(T('btn-extract-link'))
    await waitT('state-success')
    rec('keyboard', '链接页软键盘状态下点击开始提取 → 成功', (await count('state-success')) === 1)
    await shot('keyboard_link_success_390x430')

    // 提取历史：键盘收缩后 FAB 跟随视口上移，仍完整可点
    await page.setViewportSize({ width: 390, height: 844 })
    await goto('/extract.html?mode=history')
    await waitT('state-success')
    await page.setViewportSize({ width: 390, height: 430 })
    await page.evaluate(() => window.dispatchEvent(new Event('resize')))
    await sleep(250)
    const fabKb = await rectOf(T('btn-add-extract'))
    await shot('keyboard_history_390x430')
    rec('keyboard', '提取历史软键盘（844→430）：+ 按钮随视口上移且完整可见（底边距 22）', !!fabKb && Math.abs(430 - fabKb.bottom - 22) <= 1, { fab: fabKb })
    await page.mouse.click(fabKb.x + fabKb.w / 2, fabKb.y + fabKb.h / 2)
    await waitT('extract-sheet')
    await sleep(320) // 等弹层上滑动画结束再量几何
    const sheetKb = await rectOf(T('extract-sheet'))
    rec('keyboard', '提取历史软键盘下点击 + → 弹层贴合收缩后的视口底边', !!sheetKb && Math.abs(sheetKb.bottom - 430) <= 1, { sheet: sheetKb })
    await shot('keyboard_history_sheet_390x430')
    await page.click(T('sheet-cancel'))

    // 消费记录：底部统计栏贴合收缩后的视口底边，统计文案可见
    await page.setViewportSize({ width: 390, height: 844 })
    await goto('/order.html?tab=invoiceable&month=2026-11')
    await waitT('state-success')
    await page.setViewportSize({ width: 390, height: 430 })
    await page.evaluate(() => window.dispatchEvent(new Event('resize')))
    await sleep(250)
    const footKb = await rectOf(T('order-foot'))
    const sumKb = await rectOf(T('order-sum'))
    await shot('keyboard_order_390x430')
    rec('keyboard', '消费记录软键盘（844→430）：底部统计栏贴合视口底边且文案可见', !!footKb && Math.abs(footKb.bottom - 430) <= 1 && !!sumKb && sumKb.bottom <= 430 && sumKb.y >= 0, { foot: footKb, sum: sumKb })
    await page.setViewportSize({ width: 414, height: 653 })
    await sleep(120)
  }

  // ============================================================
  // G. 小程序 web-view 外壳形态：开票历史子页不渲染 H5 子页头（无双层导航）
  // ============================================================
  {
    const mpCtx = await browser.newContext({
      viewport: { width: 414, height: 653 }, deviceScaleFactor: 2, locale: 'zh-CN',
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.49(0x18003137) NetType/WIFI Language/zh_CN miniProgram/wx6b79d2581cd08d33',
    })
    const mp = await mpCtx.newPage()
    const mpShots = {}
    const mpShot = async (name) => {
      const p = path.join(OUT, `wv_v19_mp_${name}.png`)
      await mp.screenshot({ path: p })
      const buf = fs.readFileSync(p)
      const png = PNG.sync.read(buf)
      mpShots[name] = { file: path.relative(ROOT, p).replace(/\\/g, '/'), width: png.width, height: png.height, sha256: crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16) }
    }
    await mp.goto(H5 + '/order.html?view=invoices', { waitUntil: 'domcontentloaded' })
    await mp.waitForSelector(T('state-success'), { timeout: 9000 })
    const inv = { subhead: await mp.locator(T('inv-subhead')).count(), h1: await mp.locator(T('invoice-history-page') + ' h1,' + T('invoice-history-page') + ' header').count(), title: await mp.title(), items: await mp.locator(T('invoice-item')).count(), ua: (await mp.evaluate(() => navigator.userAgent)).includes('miniProgram') }
    rec('mp-shell', '小程序 web-view（UA 含 miniProgram）：开票历史隐藏 H5 子页头/标题 → 仅原生一层导航', inv.subhead === 0 && inv.h1 === 0 && inv.title === '开票历史' && inv.items === 1 && inv.ua, inv)
    await mpShot('invoice_history')
    await mp.goto(H5 + '/order.html?tab=invoiceable&month=2026-11', { waitUntil: 'domcontentloaded' })
    await mp.waitForSelector(T('state-success'), { timeout: 9000 })
    const recMp = { subhead: await mp.locator(T('order-page') + ' h1,' + T('order-page') + ' header').count(), title: await mp.title(), items: await mp.locator(T('order-item')).count() }
    rec('mp-shell', '小程序 web-view：消费记录无 H5 标题/导航，document.title=消费记录', recMp.subhead === 0 && recMp.title === '消费记录' && recMp.items === 1, recMp)
    await mp.goto(H5 + '/extract.html?mode=history&id=h-0001', { waitUntil: 'domcontentloaded' })
    await mp.waitForSelector(T('history-detail'), { timeout: 9000 })
    const detMp = { h1: await mp.locator(T('panel-history') + ' h1,' + T('panel-history') + ' header,' + T('panel-history') + ' nav').count(), title: await mp.title(), detail: (await mp.locator(T('detail-title')).innerText()).slice(0, 30) }
    rec('mp-shell', '小程序 web-view：提取历史详情仅内容区（‹ 返回列表 为正文链接不是导航栏），document.title=提取历史', detMp.h1 === 1 && detMp.title === '提取历史' && detMp.detail.length > 0, detMp)
    await mpShot('history_detail')
    // 浏览器独立运行（非小程序 UA）仍显示子页头，保证 H5 可独立使用
    const webCtx = await browser.newContext({ viewport: { width: 414, height: 653 }, deviceScaleFactor: 2, locale: 'zh-CN' })
    const web = await webCtx.newPage()
    await web.goto(H5 + '/order.html?view=invoices', { waitUntil: 'domcontentloaded' })
    await web.waitForSelector(T('state-success'), { timeout: 9000 })
    const webInv = { subhead: await web.locator(T('inv-subhead')).count(), back: await web.locator(T('btn-inv-back')).count() }
    rec('mp-shell', '浏览器独立运行（非小程序 UA）：开票历史保留 H5 子页头（返回 + 标题）', webInv.subhead === 1 && webInv.back === 1, webInv)
    await webCtx.close()
    await mpCtx.close()
    Object.assign(shots, mpShots)
  }

  // ============================================================
  // H. 控制台
  // ============================================================
  rec('console', '无未捕获页面异常', pageErrors.length === 0, pageErrors.slice(0, 3))
  rec('console', '无非预期 console.error', consoleErrors.length === 0, consoleErrors.slice(0, 3))
  rec('console', '网络错误日志仅来自 422 字段校验用例', netConsoleLogs.every((t) => /422/.test(t)), { count: netConsoleLogs.length, sample: netConsoleLogs.slice(0, 3) })

  await browser.close()
  const failed = checks.filter((c) => !c.ok)
  const report = {
    at: new Date().toISOString(), version: 'V19',
    tool: 'Chromium(playwright-core) + vite dev 127.0.0.1:5180 + offline mock 127.0.0.1:5195',
    mockHealth: health,
    checks, total: checks.length, failed: failed.length,
    groups: checks.reduce((m, c) => { m[c.group] = m[c.group] || { total: 0, failed: 0 }; m[c.group].total++; if (!c.ok) m[c.group].failed++; return m }, {}),
    viewports: vpResults,
    durationEvidence: {
      clientMediaDecode: '浏览器 <video preload=metadata> 解码 ffmpeg 生成的真实 MP4 容器（3s→00:03；21min→21:00 前端拦截）',
      mockRequestFieldValidation: 'POST /api/extract/file 仅按 JSON 字段 durationSec（及文件名 .mp4）校验，响应带 validation:{mediaParsed:false,durationSource:\'request-field\'}',
      realServerMediaParse: '未实现：Mock 不接收/不解析媒体字节（伪造 .mp4 + 字段 durationSec=3 也会返回 200），生产环境需由真实服务端解析上传文件',
    },
    screenshots: shots,
    consoleErrors, pageErrors, netConsoleLogs,
    verdict: failed.length === 0 ? 'PASS' : 'FAIL',
  }
  fs.writeFileSync(path.join(REP, 'webview_v19.json'), JSON.stringify(report, null, 1))
  console.log('\nV19 WebView:', JSON.stringify({ total: checks.length, failed: failed.length, verdict: report.verdict, groups: report.groups }))
  process.exit(failed.length ? 1 : 0)
}

main().catch((e) => { console.error('webview_v19_test failed:', e && e.stack || e); process.exit(2) })
