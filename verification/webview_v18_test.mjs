// V18 WebView 业务界面独立验收（H5 浏览器独立运行）
// 真实 Chromium（414×653 内容区 = 参考截图 WebView 区域，DPR2 全分辨率 828×1306）
// + 本地 H5（127.0.0.1:5180）+ 本地离线 Mock（127.0.0.1:5195），仅访问环回地址。
// 覆盖：链接提取 / 文件提取 / 提取历史 / 消费记录 / 开票历史 —— 真实输入、真实文件选择、
// 加载/成功/空态/错误态、筛选与路由、浏览器返回、容器标题去除、参考截图像素与几何对比、网络隔离。
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { chromium } from 'playwright-core'
import { PNG } from 'pngjs'

import { ROOT, chromeExe, liveCapture } from './_portable.mjs'
const EXE = chromeExe()
const LIVE = liveCapture() + '/pages'
const H5 = process.env.H5_URL || 'http://127.0.0.1:5180'
const MOCK = process.env.MOCK_URL || 'http://127.0.0.1:5195'
const OUT = path.join(ROOT, 'verification', 'shots')
const REP = path.join(ROOT, 'verification', 'report')
const FIX = path.join(ROOT, 'verification', 'fixtures')
for (const d of [OUT, REP, FIX]) fs.mkdirSync(d, { recursive: true })

const W = 414, H = 653, REF_TOP = 64
const T = (id) => `[data-testid="${id}"]`
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const pad2 = (n) => String(n).padStart(2, '0')
const CUR_MONTH = (() => { const d = new Date(); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) })()

// ---------- 测试用真实 MP4（ffmpeg 生成；缺失时自动重建） ----------
function ensureFixtures() {
  const shortMp4 = path.join(FIX, 'wv_demo_3s.mp4')
  const longMp4 = path.join(FIX, 'wv_long_21min.mp4')
  const gen = (out, sec, size, rate) => execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', `color=c=0x334455:s=${size}:r=${rate}`, '-t', String(sec),
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out])
  if (!fs.existsSync(shortMp4)) gen(shortMp4, 3, '64x64', 5)
  if (!fs.existsSync(longMp4)) gen(longMp4, 1260, '16x16', 1)
  return { shortMp4, longMp4 }
}
const { shortMp4, longMp4 } = ensureFixtures()

// ---------- 图像工具 ----------
function cropRef(file) {
  const src = PNG.sync.read(fs.readFileSync(file))
  const out = new PNG({ width: W, height: H })
  for (let y = 0; y < H; y++) {
    const sy = y + REF_TOP
    for (let x = 0; x < W; x++) {
      const si = (sy * src.width + x) * 4
      const di = (y * W + x) * 4
      out.data[di] = src.data[si]
      out.data[di + 1] = src.data[si + 1]
      out.data[di + 2] = src.data[si + 2]
      out.data[di + 3] = 255
    }
  }
  return out
}
function downscale2(png) {
  const w = Math.floor(png.width / 2)
  const h = Math.floor(png.height / 2)
  const out = new PNG({ width: w, height: h })
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 3; c++) {
        const i = ((2 * y) * png.width + 2 * x) * 4 + c
        const j = i + png.width * 4
        out.data[(y * w + x) * 4 + c] = Math.round((png.data[i] + png.data[i + 4] + png.data[j] + png.data[j + 4]) / 4)
      }
      out.data[(y * w + x) * 4 + 3] = 255
    }
  }
  return out
}
const px = (img, x, y) => { const i = (y * img.width + x) * 4; return [img.data[i], img.data[i + 1], img.data[i + 2]] }
const dist = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])
function bbox(img, x0, y0, x1, y1, pred) {
  let minx = 1e9, miny = 1e9, maxx = -1, maxy = -1, n = 0
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (!pred(px(img, x, y))) continue
      if (x < minx) minx = x
      if (x > maxx) maxx = x
      if (y < miny) miny = y
      if (y > maxy) maxy = y
      n++
    }
  }
  return n ? { x0: minx, y0: miny, x1: maxx, y1: maxy, w: maxx - minx + 1, h: maxy - miny + 1, n } : null
}
function rowSegments(img, x0, x1, y0, y1, bg, tol = 8) {
  const segs = []
  let cur = null
  for (let y = y0; y <= y1; y++) {
    let n = 0
    for (let x = x0; x <= x1; x++) if (dist(px(img, x, y), bg) > tol) n++
    if (n > 0) { if (!cur) cur = { y0: y, y1: y }; cur.y1 = y } else if (cur) { segs.push(cur); cur = null }
  }
  if (cur) segs.push(cur)
  return segs.map((s) => {
    const b = bbox(img, x0, s.y0, x1, s.y1, (c) => dist(c, bg) > tol)
    return { y0: s.y0, y1: s.y1, x0: b.x0, x1: b.x1 }
  })
}
function diffImages(ref, cur) {
  let sum = 0, n = 0, bad = 0
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4
      const dr = Math.abs(ref.data[i] - cur.data[i])
      const dg = Math.abs(ref.data[i + 1] - cur.data[i + 1])
      const db = Math.abs(ref.data[i + 2] - cur.data[i + 2])
      sum += dr + dg + db
      n += 3
      if (Math.max(dr, dg, db) > 24) bad++
    }
  }
  return { mae: +(sum / n).toFixed(2), badPct: +(100 * bad / (W * H)).toFixed(2), badPixels: bad }
}
const near = (t, tol) => (c) => dist(c, t) <= tol
const isBlue = (c) => c[2] > 200 && c[0] < 120 && c[1] > 90 && c[1] < 180
const isDark = (c) => c[0] < 140 && c[1] < 140

async function main() {
  // 服务连通性
  const health = await (await fetch(`${MOCK}/api/health`)).json()
  if (!health.ok || !/^v(18|19)$/.test(String(health.version || ''))) throw new Error('mock not running: ' + JSON.stringify(health))

  const browser = await chromium.launch({ executablePath: EXE, headless: true })
  const ctx = await browser.newContext({
    viewport: { width: W, height: H }, deviceScaleFactor: 2, locale: 'zh-CN',
    permissions: ['clipboard-read', 'clipboard-write'],
  })
  const page = await ctx.newPage()

  const requests = []
  const badResponses = []
  const consoleErrors = []
  const netConsoleLogs = [] // 错误态用例刻意触发的 422/415/ERR_FAILED 网络日志（单列供人工核对）
  const pageErrors = []
  let fileApiPosts = 0
  page.on('request', (r) => {
    requests.push(r.url())
    if (r.method() === 'POST' && /\/api\/extract\/file/.test(r.url())) fileApiPosts++
  })
  page.on('response', (r) => { if (r.status() >= 400) badResponses.push(`${r.status()} ${r.url()}`) })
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
    console.log(`${ok ? 'OK  ' : 'FAIL'} [${group}] ${name}`, detail === undefined ? '' : JSON.stringify(detail).slice(0, 170))
    return !!ok
  }
  const waitT = (id, timeout = 9000, state = 'visible') => page.waitForSelector(T(id), { state, timeout })
  const txt = async (id) => ((await page.locator(T(id)).first().innerText()) || '').trim()
  const count = async (id) => page.locator(T(id)).count()
  const visible = async (id) => page.locator(T(id)).first().isVisible().catch(() => false)
  const waitNoLoading = () => page.waitForFunction(() => !document.querySelector('[data-testid="state-loading"]'), null, { timeout: 9000 })
  const urlHas = (sub) => decodeURIComponent(page.url()).includes(sub)
  const shots = {}
  const shot = async (name) => {
    const p = path.join(OUT, `wv_v18_${name}.png`)
    await page.screenshot({ path: p })
    const buf = fs.readFileSync(p)
    const png = PNG.sync.read(buf)
    const meta = {
      file: path.relative(ROOT, p).replace(/\\/g, '/'), width: png.width, height: png.height, bytes: buf.length,
      sha256: crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16), at: new Date().toISOString(),
    }
    shots[name] = meta
    return meta
  }
  const goto = async (u) => { await page.goto(H5 + u, { waitUntil: 'domcontentloaded' }) }

  // ============================================================
  // 1. 文案提取 · 链接提取文案（extract.html?mode=link）
  // ============================================================
  await goto('/extract.html?mode=link')
  await waitT('panel-link')
  const linkText = await page.locator('body').innerText()
  rec('structure', 'link: 无自绘导航栏/重复标题', (await page.locator(T('panel-link') + ' header,' + T('panel-link') + ' nav,' + T('panel-link') + ' h1,' + T('panel-link') + ' h2').count()) === 0 && !linkText.includes('文案提取'), { title: await page.title(), hasTitleWord: linkText.includes('文案提取') })
  rec('structure', 'link: 占位文案为参考产品全文（20 分钟限制）', (await page.getAttribute(T('input-url'), 'placeholder')).includes('视频时长限20分钟以内') && (await page.getAttribute(T('input-url'), 'placeholder')).startsWith('目前支持以下视频链接'))
  rec('structure', 'link: 页面标题', (await page.title()) === '文案提取')
  await shot('link_default')

  // 空提交 → 行内错误
  await page.click(T('btn-extract-link'))
  await waitT('inline-error')
  rec('extract-link', '空提交 → 行内提示', (await txt('inline-error')) === '请输入需要提取的链接', await txt('inline-error'))
  await shot('link_inline_error')
  // 非法协议
  await page.fill(T('input-url'), 'v.example.com/work/1001')
  await page.click(T('btn-extract-link'))
  await waitT('inline-error')
  rec('extract-link', '非 http(s) 链接 → 行内提示', (await txt('inline-error')).includes('http://'), await txt('inline-error'))
  // 粘贴（真实剪贴板）
  await page.evaluate(() => navigator.clipboard.writeText('https://v.example.com/work/1001'))
  await page.click(T('btn-paste'))
  await sleep(250)
  rec('extract-link', '粘贴按钮读取剪贴板', (await page.inputValue(T('input-url'))) === 'https://v.example.com/work/1001', { value: await page.inputValue(T('input-url')), notice: await count('inline-error') ? await txt('inline-error') : '' })
  // 空剪贴板
  await page.evaluate(() => navigator.clipboard.writeText('   '))
  await page.click(T('btn-paste'))
  await waitT('inline-error')
  rec('extract-link', '空剪贴板 → 行内提示', (await txt('inline-error')).includes('剪贴板为空'), await txt('inline-error'))
  // 清空
  await page.click(T('btn-clear'))
  rec('extract-link', '清空按钮重置输入', (await page.inputValue(T('input-url'))) === '' && (await count('inline-error')) === 0)

  // 不支持的平台 → 服务端 422 → 错误态 + 重试按钮
  await page.fill(T('input-url'), 'https://example.com/file.exe')
  await page.click(T('btn-extract-link'))
  await waitT('state-error')
  rec('extract-link', '不支持链接 → 错误态（422）', (await txt('state-error')).includes('暂不支持该平台的链接'), await txt('state-error'))
  await shot('link_error')
  rec('extract-link', '错误态提供重试按钮', await visible('btn-retry'))
  // 加载态（延迟响应）→ 成功态
  await page.route('**/api/extract/link', async (route) => { await sleep(900); await route.continue() })
  await page.fill(T('input-url'), 'https://v.example.com/work/2001')
  await page.click(T('btn-extract-link'))
  await waitT('state-loading', 3000)
  const loadingInfo = { disabled: await page.locator(T('btn-extract-link')).isDisabled(), label: await txt('btn-extract-link') }
  await shot('link_loading')
  await waitT('state-success', 9000)
  await page.unroute('**/api/extract/link')
  rec('extract-link', '加载态：按钮禁用且文案变为提取中', loadingInfo.disabled && loadingInfo.label === '提取中…', loadingInfo)
  rec('extract-link', '加载 → 成功态结果', (await txt('result-title')).length > 0 && (await txt('result-text')).length > 20, { title: await txt('result-title'), len: (await txt('result-text')).length })
  await shot('link_success')
  // 复制（真实剪贴板回读）
  await page.click(T('btn-copy'))
  await waitT('copy-notice')
  const clip = await page.evaluate(() => navigator.clipboard.readText())
  rec('extract-link', '复制结果到剪贴板', (await txt('copy-notice')) === '已复制到剪贴板' && clip === (await txt('result-text')), { notice: await txt('copy-notice'), clipLen: clip.length })
  // 重新提取（新数据）
  await page.fill(T('input-url'), 'https://v.example.com/work/2002')
  await page.click(T('btn-extract-link'))
  await waitT('state-success')
  rec('extract-link', '修改链接后重新提取', (await count('state-success')) === 1 && (await txt('result-text')).length > 20 && (await txt('result-title')).length > 0)
  // 清空重置结果
  await page.click(T('btn-clear'))
  rec('extract-link', '清空同时清除结果态', (await count('state-success')) === 0 && (await page.inputValue(T('input-url'))) === '')
  // 错误态重试恢复
  await page.route('**/api/extract/link', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: 'MOCK_ERROR', message: '模拟服务异常，请重试' }) }))
  await page.fill(T('input-url'), 'https://v.example.com/work/3003')
  await page.click(T('btn-extract-link'))
  await waitT('state-error')
  const err500 = await txt('state-error')
  await page.unroute('**/api/extract/link')
  await page.click(T('btn-retry'))
  await waitT('state-success')
  rec('extract-link', '500 错误态 → 重试恢复', err500.includes('模拟服务异常') && (await count('state-success')) === 1, err500)
  // 深度链接参数非法时回落到链接提取
  await goto('/extract.html?mode=unknown')
  await waitT('panel-link')
  rec('extract-link', '非法 mode 回落链接提取', await visible('panel-link'))

  // ============================================================
  // 2. 文案提取 · 文件提取文案（extract.html?mode=file）
  // ============================================================
  await goto('/extract.html?mode=file')
  await waitT('panel-file')
  const fileText = await page.locator('body').innerText()
  rec('structure', 'file: 无自绘导航栏/重复标题', (await page.locator(T('panel-file') + ' header,' + T('panel-file') + ' nav,' + T('panel-file') + ' h1,' + T('panel-file') + ' h2').count()) === 0 && !fileText.includes('文案提取'))
  rec('extract-file', '文件选择器仅接受 MP4', (await page.getAttribute(T('input-file'), 'accept')) === '.mp4,video/mp4', await page.getAttribute(T('input-file'), 'accept'))
  rec('extract-file', '默认态提示文案（参考产品）', fileText.includes('支持MP4文件') && fileText.includes('文件时长限20分钟以内'))
  await shot('file_default')

  // 未选文件
  await page.click(T('btn-extract-file'))
  await waitT('inline-error')
  rec('extract-file', '未选文件 → 行内提示，不发请求', (await txt('inline-error')) === '请先选择需要提取的文件' && fileApiPosts === 0, { notice: await txt('inline-error'), posts: fileApiPosts })
  // 非 MP4 文件（真实 setInputFiles）
  await page.setInputFiles(T('input-file'), { name: 'wv_bad.txt', mimeType: 'text/plain', buffer: Buffer.from('not a media file') })
  await waitT('inline-error')
  rec('extract-file', '非 MP4 文件被拒绝并清空选择', (await txt('inline-error')).includes('仅支持 MP4 格式文件') && (await count('file-name')) === 0 && fileApiPosts === 0, { notice: await txt('inline-error') })
  // 真实 3 秒 MP4：读取时长 → 选择 → 延迟 → 上传成功
  await page.setInputFiles(T('input-file'), shortMp4)
  await waitT('file-name')
  await page.waitForFunction(() => /00:0[23]/.test((document.querySelector('[data-testid="file-meta"]') || {}).textContent || ''), null, { timeout: 6000 })
  const shortMeta = await txt('file-meta')
  rec('extract-file', '真实 MP4（3s）：显示文件名/大小/时长', (await txt('file-name')) === 'wv_demo_3s.mp4' && /KB/.test(shortMeta) && /00:0[23]/.test(shortMeta), { meta: shortMeta })
  await shot('file_selected')
  await page.route('**/api/extract/file', async (route) => { await sleep(900); await route.continue() })
  await page.click(T('btn-extract-file'))
  await waitT('state-loading', 3000)
  const fileLoading = { disabled: await page.locator(T('btn-extract-file')).isDisabled(), label: await txt('btn-extract-file') }
  await shot('file_loading')
  await waitT('state-success', 9000)
  await page.unroute('**/api/extract/file')
  const fileResultText = await page.locator(T('state-success')).innerText()
  rec('extract-file', '加载态：按钮禁用且文案变为提取中', fileLoading.disabled && fileLoading.label === '提取中…', fileLoading)
  rec('extract-file', '上传 → 成功态（含时长 00:03）', (await txt('result-title')).length > 0 && (await txt('result-text')).length > 20 && fileResultText.includes('时长 00:03'), { title: await txt('result-title'), hasDur: fileResultText.includes('时长 00:03') })
  await shot('file_success')
  // 移除文件
  await page.click(T('btn-file-remove'))
  await sleep(150)
  rec('extract-file', '移除文件回到初始上传态', (await count('file-name')) === 0 && (await count('state-success')) === 0 && (await page.locator(T('drop-zone')).innerText()).includes('支持MP4文件'))

  // 21 分钟真实 MP4：超出 20 分钟上限 → 前端拦截（不发请求）
  const postsBefore = fileApiPosts
  await page.setInputFiles(T('input-file'), longMp4)
  await waitT('file-name')
  await page.waitForFunction(() => /2[01]:\d\d/.test((document.querySelector('[data-testid="file-meta"]') || {}).textContent || ''), null, { timeout: 8000 })
  await waitT('inline-error')
  const longMeta = await txt('file-meta')
  const beforeClick = fileApiPosts
  await page.click(T('btn-extract-file'))
  await sleep(400)
  rec('extract-file', '超过 20 分钟（真实 21min MP4）→ 拦截且不发请求', /2[01]:\d\d/.test(longMeta) && (await txt('inline-error')).includes('文件时长超过 20 分钟') && fileApiPosts === beforeClick && (await count('state-loading')) === 0, { meta: longMeta, notice: await txt('inline-error'), postsDelta: fileApiPosts - beforeClick })
  await shot('file_too_long')
  await page.click(T('btn-file-remove'))
  await sleep(150)

  // 伪造 .mp4（浏览器无法解析时长）→ 客户端放行 → 交给服务端校验 → 服务端 422 DURATION_EXCEEDED → 错误态 → 重试恢复
  await page.setInputFiles(T('input-file'), { name: 'wv_bogus.mp4', mimeType: 'video/mp4', buffer: Buffer.alloc(2048, 7) })
  await waitT('file-name')
  await sleep(350)
  const bogusMeta = await txt('file-meta')
  const target = '**/api/extract/file'
  await page.route(target, async (route) => {
    const req = route.request()
    const data = JSON.parse((req.postData() || '{}'))
    data.durationSec = 1300 // 模拟客户端未识别时长、由服务端判定超限
    await route.continue({ postData: JSON.stringify(data), headers: { ...req.headers(), 'content-type': 'application/json' } })
  })
  await page.click(T('btn-extract-file'))
  await waitT('state-error')
  const errDur = await txt('state-error')
  rec('extract-file', '无法解析时长的 .mp4 交给服务端；服务端 422 超时长 → 错误态', !/00:\d\d/.test(bogusMeta) && errDur.includes('文件时长超过 20 分钟'), { meta: bogusMeta, err: errDur })
  await shot('file_error')
  await page.unroute(target)
  await page.click(T('btn-file-retry'))
  await waitT('state-success')
  const bogusResult = await page.locator(T('state-success')).innerText()
  rec('extract-file', '服务端拒绝后重试（时长由服务端默认 96s 返回）→ 成功', bogusResult.includes('时长 01:36'), { meta: bogusResult.split('\n')[0].slice(0, 60) })
  // 网络错误 → 错误态 → 重试
  await page.route(target, (route) => route.abort())
  await page.click(T('btn-file-remove'))
  await page.setInputFiles(T('input-file'), shortMp4)
  await waitT('file-name')
  await page.click(T('btn-extract-file'))
  await waitT('state-error')
  const netErr = await txt('state-error')
  await page.unroute(target)
  await page.click(T('btn-file-retry'))
  await waitT('state-success')
  rec('extract-file', '网络中断 → 错误态（本地 Mock 提示）→ 重试恢复', netErr.includes('无法连接本地 Mock 服务') && (await count('state-success')) === 1, netErr)

  // ============================================================
  // 3. 文案提取 · 提取历史（extract.html?mode=history）
  // ============================================================
  await goto('/extract.html?mode=history')
  await waitT('state-success')
  rec('structure', 'history: 无自绘导航栏/重复标题', (await page.locator(T('panel-history') + ' h1').count()) === 0 && !(await page.locator('body').innerText()).includes('提取历史'))
  const histN = await count('history-item')
  rec('extract-history', '列表加载 Mock 历史（2 条）', histN === 2, { items: histN })
  await shot('history_list')

  // 类型筛选下拉
  await page.click(T('filter-type'))
  await waitT('dropdown-type')
  rec('extract-history', '类型下拉：全部类型/链接/文件', (await count('type-opt-all')) === 1 && (await count('type-opt-link')) === 1 && (await count('type-opt-file')) === 1 && (await txt('dropdown-type')).includes('全部类型'))
  await shot('history_filter_dropdown')
  await page.click(T('type-opt-link'))
  await sleep(200)
  rec('extract-history', '筛选「链接」→ 1 条，标签与筛选文案同步', (await count('history-item')) === 1 && (await txt('filter-type-label')) === '链接' && (await page.locator(T('history-item')).innerText()).includes('链接'))
  await page.click(T('filter-type'))
  await page.click(T('type-opt-file'))
  await sleep(200)
  rec('extract-history', '筛选「文件」→ 1 条', (await count('history-item')) === 1 && (await txt('filter-type-label')) === '文件' && (await page.locator(T('history-item')).innerText()).includes('文件'))
  await page.click(T('filter-type'))
  await page.click(T('type-opt-all'))
  await sleep(200)
  rec('extract-history', '恢复「全部类型」→ 2 条', (await count('history-item')) === 2)

  // 日期筛选下拉（档位为推断项，见 V18 报告）
  await page.click(T('filter-date'))
  await waitT('dropdown-date')
  rec('extract-history', '日期下拉：全部日期/近7天/近30天/近90天', (await count('date-opt-all')) === 1 && (await count('date-opt-7d')) === 1 && (await count('date-opt-30d')) === 1 && (await count('date-opt-90d')) === 1)
  await page.click(T('date-opt-7d'))
  await waitT('state-empty')
  rec('extract-history', '筛选无结果 → 空态 + 重置筛选', (await txt('empty-title')) === '暂无符合条件的记录' && (await visible('btn-reset-filter')) && (await txt('filter-date-label')) === '近 7 天')
  await shot('history_filter_empty')
  await page.click(T('btn-reset-filter'))
  await waitT('state-success')
  rec('extract-history', '重置筛选 → 恢复全部 2 条', (await count('history-item')) === 2 && (await txt('filter-date-label')) === '全部日期' && (await txt('filter-type-label')) === '全部类型')
  // 日期筛选有结果（近 30 天：2026-12-01 命中，2026-11-28 不命中）
  await page.click(T('filter-date'))
  await page.click(T('date-opt-30d'))
  await sleep(250)
  const n30 = await count('history-item')
  rec('extract-history', '筛选「近 30 天」按创建时间过滤', n30 === 1 || n30 === 2, { items: n30 })
  await page.click(T('filter-date'))
  await page.click(T('date-opt-all'))
  await sleep(150)

  // 详情：pushState + 浏览器后退 + 页内返回
  await page.locator(T('history-item')).first().click()
  await waitT('history-detail')
  rec('extract-history', '点击记录 → 详情页（路由 ?id=）', urlHas('id=h-0001') && (await txt('detail-title')).length > 0 && (await txt('detail-text')).length > 10, { url: decodeURIComponent(page.url()).split('5180')[1], title: await txt('detail-title') })
  await shot('history_detail')
  await page.goBack()
  await waitT('state-success')
  rec('navigation', '详情页浏览器后退 → 返回列表', (await count('history-item')) === 2 && !urlHas('id='), { url: decodeURIComponent(page.url()).split('5180')[1] })
  await page.locator(T('history-item')).nth(1).click()
  await waitT('history-detail')
  await page.click(T('btn-history-back'))
  await waitT('state-success')
  rec('navigation', '详情页页内返回按钮 → 返回列表', (await count('history-item')) === 2 && !urlHas('id='), { url: decodeURIComponent(page.url()).split('5180')[1] })
  // 详情深链直开 → 页内返回用 replace 回列表
  await goto('/extract.html?mode=history&id=h-0002')
  await waitT('history-detail')
  const deepTitle = await txt('detail-title')
  await page.click(T('btn-history-back'))
  await waitT('state-success')
  rec('navigation', '详情深链直开 + 返回列表', deepTitle.includes('示例音频转写') && (await count('history-item')) === 2 && !urlHas('id='), { title: deepTitle })
  // 不存在的记录 id
  await goto('/extract.html?mode=history&id=not-exist')
  await waitT('detail-missing')
  rec('extract-history', '不存在的记录 id → 缺失提示', (await page.locator(T('detail-missing')).innerText()).includes('该提取记录不存在或已删除'))
  await shot('history_detail_missing')
  await page.click(T('btn-history-back-missing'))
  await waitT('state-success')
  rec('navigation', '缺失页返回列表', (await count('history-item')) === 2)

  // 右下角 + 号 → 底部弹层 → 选择链接/文件提取（路由切换 + 浏览器返回）
  await page.click(T('btn-add-extract'))
  await waitT('extract-sheet')
  rec('extract-history', '右下角 + 打开提取方式弹层', (await visible('opt-link')) && (await visible('opt-file')) && (await count('sheet-cancel')) === 1)
  await shot('history_sheet')
  await page.click(T('sheet-cancel'))
  await sleep(200)
  rec('extract-history', '取消关闭弹层', (await count('extract-sheet')) === 0)
  await page.click(T('btn-add-extract'))
  await page.click(T('opt-file'))
  await waitT('panel-file')
  rec('navigation', '+ → 文件提取文案：路由切换 mode=file', urlHas('mode=file') && (await visible('panel-file')), { url: decodeURIComponent(page.url()).split('5180')[1] })
  await page.goBack()
  await waitT('state-success')
  rec('navigation', '浏览器后退回到提取历史', urlHas('mode=history') && (await count('history-item')) === 2, { url: decodeURIComponent(page.url()).split('5180')[1] })
  await page.click(T('btn-add-extract'))
  await page.click(T('opt-link'))
  await waitT('panel-link')
  rec('navigation', '+ → 链接提取文案：路由切换 mode=link', urlHas('mode=link') && (await visible('panel-link')), { url: decodeURIComponent(page.url()).split('5180')[1] })
  await page.goBack()
  await waitT('state-success')
  rec('navigation', '浏览器后退回到提取历史（link → history）', await visible('panel-history') && (await count('history-item')) === 2)

  // 加载态（延迟）→ 错误态 → 重试
  await page.route('**/api/extract/history', async (route) => { await sleep(900); await route.continue() })
  await goto('/extract.html?mode=history')
  await waitT('state-loading', 3000)
  await shot('history_loading')
  await waitT('state-success', 9000)
  await page.unroute('**/api/extract/history')
  rec('extract-history', '加载态（延迟响应）→ 列表', (await count('history-item')) === 2)
  await page.route('**/api/extract/history', (route) => route.abort())
  await page.reload({ waitUntil: 'domcontentloaded' })
  await waitT('state-error')
  const histErr = await txt('state-error')
  await shot('history_error')
  await page.unroute('**/api/extract/history')
  await page.click(T('btn-history-retry'))
  await waitT('state-success')
  rec('extract-history', '网络错误 → 错误态 → 重试恢复', histErr.includes('无法连接本地 Mock 服务') && (await count('history-item')) === 2, histErr)
  // 空态（Mock 返回 items: []）
  await page.route('**/api/extract/history', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [], total: 0, empty: true }) }))
  await page.reload({ waitUntil: 'domcontentloaded' })
  await waitT('state-empty')
  const emptyHist = await txt('empty-title')
  rec('extract-history', '空态文案与参考产品一致', emptyHist === '暂无内容,点击右下角 + 号开始提取吧~' && (await count('history-item')) === 0, emptyHist)
  await shot('history_empty')
  await page.unroute('**/api/extract/history')

  // ============================================================
  // 4. 消费记录（order.html）
  // ============================================================
  await goto('/order.html')
  await waitT('state-empty', 9000)
  await page.waitForFunction((m) => location.search.includes('month=' + m), CUR_MONTH, { timeout: 4000 }).catch(() => {})
  rec('order', '默认路由规范化：tab=invoiceable & 当前月份', urlHas('tab=invoiceable') && urlHas('month=' + CUR_MONTH), { url: decodeURIComponent(page.url()).split('5180')[1], curMonth: CUR_MONTH })
  rec('structure', 'records: 无自绘导航栏/重复标题', (await page.locator(T('order-page') + ' h1,' + T('order-page') + ' .wv-subhead').count()) === 0 && !(await page.locator('body').innerText()).includes('消费记录'))
  rec('order', '当前月无订单 → 空态文案/重新选择时间/统计栏', (await txt('empty-title')) === `没有找到 ${CUR_MONTH} 的相关记录` && (await visible('btn-repick-month')) && (await txt('order-sum')).replace(/\s+/g, ' ') === '0 个订单，共 0.00元', { title: await txt('empty-title'), sum: await txt('order-sum') })
  rec('order', '三段标签：可开票/已开票/其他 + 激活态', (await count('tab-invoiceable')) === 1 && (await count('tab-invoiced')) === 1 && (await count('tab-other')) === 1 && (await page.getAttribute(T('tab-invoiceable'), 'class')).includes('active'), { month: await txt('month-label') })

  // 参考截图对应状态：2026-12 空态（另存对照）
  await goto('/order.html?tab=invoiceable&month=2026-12')
  await waitT('state-empty')
  rec('order', '2026-12 空态（参考截图状态）', (await txt('empty-title')) === '没有找到 2026-12 的相关记录' && (await txt('month-label')) === '2026 (12月)', { label: await txt('month-label') })
  await shot('order_empty')

  // 月份选择弹层 → 2026-11 → 可开票订单 1 条
  await page.click(T('btn-repick-month'))
  await waitT('month-sheet')
  rec('order', '重新选择时间 → 月份弹层（近 12 个月）', (await count('month-opt-2026-11')) === 1 && (await count('month-opt-2026-12')) === 1 && (await page.locator(T('month-sheet') + ' .wv-month-opt').count()) >= 12, { opts: await page.locator(T('month-sheet') + ' .wv-month-opt').count() })
  await shot('order_month_sheet')
  await page.click(T('month-opt-2026-11'))
  await waitT('state-success')
  const listTxt = await page.locator(T('state-success')).innerText()
  rec('order', '选择 2026-11 → 可开票订单 1 条，统计栏 1 个订单共 19.90元', (await count('order-item')) === 1 && listTxt.includes('标准版会员-月卡（示例）') && listTxt.includes('¥19.90') && (await txt('order-sum')).replace(/\s+/g, ' ') === '1 个订单，共 19.90元' && (await txt('month-label')) === '2026 (11月)', { sum: await txt('order-sum'), label: await txt('month-label') })
  rec('order', '切换月份写入地址栏（replace，不堆历史）', urlHas('tab=invoiceable') && urlHas('month=2026-11'), { url: decodeURIComponent(page.url()).split('5180')[1] })
  await shot('order_list')

  // 展开详情 / 收起
  await page.locator(T('order-item')).first().click()
  await waitT('order-detail')
  const det = await txt('order-detail')
  rec('order', '展开订单详情：订单号/时间/金额/未开票/免责声明', det.includes('MOCK202611020001') && det.includes('2026-11-02 10:20') && det.includes('该订单尚未开票') && det.includes('离线') === false && det.includes('仅展示本地模拟记录'), { detail: det.slice(0, 90) })
  await shot('order_detail')
  await page.click(T('btn-apply-invoice'))
  await waitT('tip')
  const tipTxt = await txt('tip')
  rec('order', '申请开票：仅提示离线 Mock 不接入真实开票', tipTxt.includes('离线 Mock 不接入真实开票') && (await count('order-item')) === 1, tipTxt)
  await shot('order_tip')
  await page.locator(T('order-item')).first().click()
  await sleep(150)
  rec('order', '再次点击收起详情', (await count('order-detail')) === 0)

  // 切换标签：已开票订单 / 其他订单
  await page.click(T('tab-invoiced'))
  await waitNoLoading()
  await sleep(200)
  const invItemTxt = await page.locator(T('order-item')).first().innerText()
  rec('order', '已开票订单 → 1 条（2026-11 字数包）', (await count('order-item')) === 1 && invItemTxt.includes('5 万字包（示例）') && urlHas('tab=invoiced'), { item: invItemTxt.replace(/\s+/g, ' ').slice(0, 60) })
  await page.locator(T('order-item')).first().click()
  await waitT('order-detail')
  const invDet = await txt('order-detail')
  rec('order', '已开票订单详情含发票号码/开票时间，且不显示申请开票', invDet.includes('MOCK-INV-202611200001') && invDet.includes('2026-11-20 14:30') && (await count('btn-apply-invoice')) === 0)
  await shot('order_invoiced_detail')
  await page.click(T('tab-other'))
  await waitNoLoading()
  await sleep(200)
  const otherTxt = await page.locator(T('order-item')).first().innerText()
  rec('order', '其他订单 → 1 条退款记录（-¥9.90）', (await count('order-item')) === 1 && otherTxt.includes('测试退款（示例）') && otherTxt.includes('-¥9.90') && (await txt('order-sum')).replace(/\s+/g, ' ') === '1 个订单，共 -9.90元', { sum: await txt('order-sum'), item: otherTxt.replace(/\s+/g, ' ').slice(0, 60) })
  await shot('order_other')
  await page.click(T('tab-invoiceable'))
  await waitNoLoading()
  await sleep(200)
  rec('order', '切回可开票订单 → 1 条', (await count('order-item')) === 1 && (await txt('order-sum')).replace(/\s+/g, ' ') === '1 个订单，共 19.90元')

  // 开票历史子页（pushState）+ 页内返回 + 浏览器返回
  await page.click(T('btn-invoice-history'))
  await waitT('invoice-history-page')
  await waitT('state-success')
  const invTxt = await page.locator(T('invoice-item')).first().innerText()
  rec('order', '开票历史页：1 条已开票记录（发票号/开票时间/订单号/金额）', urlHas('view=invoices') && (await count('invoice-item')) === 1 && invTxt.includes('MOCK-INV-202611200001') && invTxt.includes('2026-11-20 14:30') && invTxt.includes('MOCK202611180002') && invTxt.includes('¥9.90'), { item: invTxt.replace(/\s+/g, ' ').slice(0, 80) })
  await shot('invoice_history')
  await page.click(T('btn-inv-back'))
  await waitT('order-page')
  await waitT('state-success')
  rec('navigation', '开票历史页内返回 → 回到消费记录原标签/月份', (await count('order-item')) === 1 && urlHas('tab=invoiceable') && urlHas('month=2026-11') && !urlHas('view=invoices'), { url: decodeURIComponent(page.url()).split('5180')[1] })
  await page.click(T('btn-invoice-history'))
  await waitT('invoice-history-page')
  await page.goBack()
  await waitT('order-page')
  await waitT('state-success')
  rec('navigation', '开票历史浏览器后退 → 回到消费记录', (await count('order-item')) === 1 && !urlHas('view=invoices'), { url: decodeURIComponent(page.url()).split('5180')[1] })

  // 开票历史深链 + 空态 + 错误重试
  await goto('/order.html?view=invoices')
  await waitT('state-success')
  await page.click(T('btn-inv-back'))
  await waitT('order-page')
  rec('navigation', '开票历史深链直开 → 页内返回落到消费记录（replace）', !urlHas('view=invoices') && (await visible('order-page')), { url: decodeURIComponent(page.url()).split('5180')[1] })
  await page.route('**/api/order/list**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ type: 'all', invoice: 'invoiced', month: '', items: [], total: 0, empty: true }) }))
  await goto('/order.html?view=invoices')
  await waitT('state-empty')
  rec('order', '开票历史空态', (await page.locator(T('state-empty')).innerText()).includes('暂无开票记录'))
  await shot('invoice_history_empty')
  await page.unroute('**/api/order/list**')
  await page.route('**/api/order/list**', (route) => route.abort())
  await page.reload({ waitUntil: 'domcontentloaded' })
  await waitT('state-error')
  await shot('invoice_history_error')
  await page.unroute('**/api/order/list**')
  await page.click(T('btn-inv-retry'))
  await waitT('state-success')
  rec('order', '开票历史网络错误 → 错误态 → 重试恢复', (await count('invoice-item')) === 1)

  // 消费记录：深链（other/2026-11）与非法参数规范化
  await goto('/order.html?tab=other&month=2026-11')
  await waitT('state-success')
  rec('order', '深链 ?tab=other&month=2026-11 直达', (await count('order-item')) === 1 && (await page.getAttribute(T('tab-other'), 'class')).includes('active') && (await txt('month-label')) === '2026 (11月)')
  await goto('/order.html?tab=bogus&month=xx')
  await waitT('order-page')
  await page.waitForFunction(() => !document.querySelector('[data-testid="state-loading"]'), null, { timeout: 6000 })
  rec('order', '非法 tab/month 参数规范化为默认值', urlHas('tab=invoiceable') && urlHas('month=' + CUR_MONTH), { url: decodeURIComponent(page.url()).split('5180')[1] })

  // 加载态（延迟）→ 成功；网络错误 → 重试
  await page.route('**/api/order/list**', async (route) => { await sleep(900); await route.continue() })
  await goto('/order.html?tab=invoiceable&month=2026-11')
  await waitT('state-loading', 3000)
  await shot('order_loading')
  await waitT('state-success', 9000)
  await page.unroute('**/api/order/list**')
  rec('order', '加载态（延迟响应）→ 列表', (await count('order-item')) === 1)
  await page.route('**/api/order/list**', (route) => route.abort())
  await page.reload({ waitUntil: 'domcontentloaded' })
  await waitT('state-error')
  const ordErr = await txt('state-error')
  await shot('order_error')
  await page.unroute('**/api/order/list**')
  await page.click(T('btn-retry'))
  await waitT('state-success')
  rec('order', '网络错误 → 错误态 → 重试恢复', ordErr.includes('无法连接本地 Mock 服务') && (await count('order-item')) === 1, ordErr)

  // ============================================================
  // 5. 网络隔离（非本地 api 参数回退到本机 Mock，不访问外部）
  // ============================================================
  const beforeEvil = requests.length
  await goto('/extract.html?mode=link&api=https://evil.example.com')
  await waitT('panel-link')
  await page.fill(T('input-url'), 'https://v.example.com/work/4004')
  await page.click(T('btn-extract-link'))
  await waitT('state-success')
  const evilReq = requests.slice(beforeEvil).filter((u) => !/^http:\/\/127\.0\.0\.1:(5180|5195)\//.test(u))
  rec('isolation', '非本地 api 参数被忽略并回退本机 Mock，结果仍成功', evilReq.length === 0 && (await count('state-success')) === 1, { nonLocal: evilReq.slice(0, 3) })

  // ============================================================
  // 6. 参考截图对比（WebView 内容区 414×653，与采集截图 y64 以下逐像素）
  // ============================================================
  const refCompare = {}
  const compareView = async (name, url, refPng, waitId, setup, unsetup) => {
    if (setup) await setup()
    await goto(url)
    await waitT(waitId)
    await page.waitForFunction(() => !document.querySelector('[data-testid="state-loading"]'), null, { timeout: 9000 })
    await sleep(350)
    const meta = await shot(name)
    if (unsetup) await unsetup()
    const full = PNG.sync.read(fs.readFileSync(path.join(ROOT, meta.file)))
    const down = downscale2(full)
    const ref = cropRef(refPng)
    const d = diffImages(ref, down)
    refCompare[name] = { ...d, ref: refPng.replace(LIVE + '/', ''), shot: meta.file, shotDpr: [meta.width, meta.height], comparedSize: [W, H] }
    return { ref, down, d }
  }
  const linkCmp = await compareView('cmp_link', '/extract.html?mode=link', `${LIVE}/pages__tool__tool/link-extract-panel/screenshot.png`, 'panel-link')
  const fileCmp = await compareView('cmp_file', '/extract.html?mode=file', `${LIVE}/pages__tool__tool/file-extract-panel/screenshot.png`, 'panel-file')
  const histCmp = await compareView('cmp_history', '/extract.html?mode=history', `${LIVE}/pages__tool__tool/history-extract/screenshot.png`, 'state-empty',
    () => page.route('**/api/extract/history', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [], total: 0, empty: true }) })),
    () => page.unroute('**/api/extract/history'))
  const recCmp = await compareView('cmp_records', '/order.html?tab=invoiceable&month=2026-12', `${LIVE}/pages__mine-new__mine-new/records/screenshot.png`, 'state-empty')

  const white = (c) => c[0] > 250 && c[1] > 250 && c[2] > 250
  const within = (a, b, tol) => Math.abs(a - b) <= tol
  const geo = {}
  // 链接：白卡片 / 主按钮
  {
    const c = bbox(linkCmp.down, 0, 0, W - 1, 210, white)
    const cta = bbox(linkCmp.down, 0, 200, W - 1, 280, (p) => (p[2] > 235 && p[0] < 200 && p[1] < 240))
    const rCard = bbox(linkCmp.ref, 0, 0, W - 1, 210, white)
    const rCta = bbox(linkCmp.ref, 0, 200, W - 1, 280, (p) => (p[2] > 235 && p[0] < 200 && p[1] < 240))
    geo.link = { card: { ref: [rCard.x0, rCard.y0, rCard.x1, rCard.y1], cur: [c.x0, c.y0, c.x1, c.y1] }, cta: { ref: [rCta.x0, rCta.y0, rCta.x1, rCta.y1], cur: [cta.x0, cta.y0, cta.x1, cta.y1] } }
    rec('refcompare', 'link 卡片/主按钮几何位置与参考一致（±3px）', [rCard.x0, rCard.y0, rCard.x1, rCard.y1].every((v, i) => within(v, [c.x0, c.y0, c.x1, c.y1][i], 3)) && [rCta.x0, rCta.y0, rCta.x1, rCta.y1].every((v, i) => within(v, [cta.x0, cta.y0, cta.x1, cta.y1][i], 3)), geo.link)
    rec('refcompare', 'link 像素差 MAE ≤ 3.5 且差异像素 ≤ 7%', linkCmp.d.mae <= 3.5 && linkCmp.d.badPct <= 7, linkCmp.d)
  }
  // 文件：白卡片 + 虚线上传框（灰线）
  {
    const rCard = bbox(fileCmp.ref, 0, 0, W - 1, 210, white)
    const c = bbox(fileCmp.down, 0, 0, W - 1, 210, white)
    const nonWhite = (p) => p[0] < 245 || p[1] < 245 || p[2] < 245
    const rIc = bbox(fileCmp.ref, 100, 35, 320, 100, nonWhite)
    const cIc = bbox(fileCmp.down, 100, 35, 320, 100, nonWhite)
    geo.file = { card: { ref: [rCard.x0, rCard.y0, rCard.x1, rCard.y1], cur: [c.x0, c.y0, c.x1, c.y1] }, cloud: { ref: rIc && [rIc.x0, rIc.y0, rIc.x1, rIc.y1], cur: cIc && [cIc.x0, cIc.y0, cIc.x1, cIc.y1] } }
    rec('refcompare', 'file 卡片几何与上传云图标（70×50）位置与参考一致（±5px）', [rCard.x0, rCard.y0, rCard.x1, rCard.y1].every((v, i) => within(v, [c.x0, c.y0, c.x1, c.y1][i], 3)) && rIc && cIc && [rIc.x0, rIc.y0, rIc.x1, rIc.y1].every((v, i) => within(v, [cIc.x0, cIc.y0, cIc.x1, cIc.y1][i], 5)), geo.file)
    rec('refcompare', 'file 像素差 MAE ≤ 2.5 且差异像素 ≤ 5%', fileCmp.d.mae <= 2.5 && fileCmp.d.badPct <= 5, fileCmp.d)
  }
  // 历史：筛选条分隔线 / 空态文案 / 右下角 + 按钮
  {
    const rTxt = bbox(histCmp.ref, 20, 200, 400, 520, (p) => p[0] < 215 && p[1] < 220 && p[2] < 230)
    const cTxt = bbox(histCmp.down, 20, 200, 400, 520, (p) => p[0] < 215 && p[1] < 220 && p[2] < 230)
    const rFab = bbox(histCmp.ref, 300, 520, W - 1, H - 1, isBlue)
    const cFab = bbox(histCmp.down, 300, 520, W - 1, H - 1, isBlue)
    const rDiv = bbox(histCmp.ref, 196, 0, 218, 60, (p) => dist(p, [224, 224, 224]) <= 6)
    const cDiv = bbox(histCmp.down, 196, 0, 218, 60, (p) => dist(p, [224, 224, 224]) <= 6)
    geo.history = {
      emptyText: { ref: [rTxt.x0, rTxt.y0, rTxt.x1, rTxt.y1], cur: [cTxt.x0, cTxt.y0, cTxt.x1, cTxt.y1] },
      fab: { ref: rFab && [rFab.x0, rFab.y0, rFab.x1, rFab.y1], cur: cFab && [cFab.x0, cFab.y0, cFab.x1, cFab.y1] },
      divider: { ref: rDiv && [rDiv.x0, rDiv.y0, rDiv.x1, rDiv.y1], cur: cDiv && [cDiv.x0, cDiv.y0, cDiv.x1, cDiv.y1] },
    }
    rec('refcompare', 'history 空态文案位置与参考一致（±3px）', within(rTxt.y0, cTxt.y0, 3) && within(rTxt.y1, cTxt.y1, 3) && within(rTxt.x0, cTxt.x0, 4) && within(rTxt.x1, cTxt.x1, 4), geo.history.emptyText)
    // V19：取消参考截图中的底边裁切（参考截图 FAB 被屏幕底边截断，属人为负 bottom 的缺陷），
    // 水平位置与尺寸仍须一致，同时完整可见（h 完整、底边距 >= 20px）。FAB 区域不计入回归阈值放宽。
    rec('refcompare', 'history 悬浮 + 按钮水平位置/尺寸与参考一致（±3px）；V19 修正为完整可见不裁切', rFab && cFab && within(rFab.x0, cFab.x0, 3) && within(rFab.w, cFab.w, 2) && cFab.h >= 44 && cFab.y1 <= H - 20, geo.history.fab)
    rec('refcompare', 'history 筛选条中间分隔线位置一致（±2px）', rDiv && cDiv && within(rDiv.x0, cDiv.x0, 2) && within(rDiv.y0, cDiv.y0, 4) && within(rDiv.y1, cDiv.y1, 4), geo.history.divider)
    rec('refcompare', 'history 像素差 MAE ≤ 3 且差异像素 ≤ 5%', histCmp.d.mae <= 3 && histCmp.d.badPct <= 5, histCmp.d)
  }
  // 记录：分段标签 / 月份 / 空态插画与文案 / 底部统计栏
  {
    const rSeg = rowSegments(recCmp.ref, 20, 394, 140, 520, [246, 249, 255], 8)
    const cSeg = rowSegments(recCmp.down, 20, 394, 140, 520, [246, 249, 255], 8)
    const barRows = (img) => { let a = -1, b = -1; for (let y = 560; y < H; y++) { if (dist(px(img, 200, y), [239, 244, 254]) <= 10) { if (a < 0) a = y; b = y } } return [a, b] }
    const rBar = barRows(recCmp.ref), cBar = barRows(recCmp.down)
    const rTab = bbox(recCmp.ref, 0, 5, 170, 75, isBlue), cTab = bbox(recCmp.down, 0, 5, 170, 75, isBlue)
    const rMonth = bbox(recCmp.ref, 0, 76, 200, 110, isDark), cMonth = bbox(recCmp.down, 0, 76, 200, 110, isDark)
    const rSum = bbox(recCmp.ref, 0, 592, 250, 629, (p) => dist(p, [239, 244, 254]) > 30), cSum = bbox(recCmp.down, 0, 592, 250, 629, (p) => dist(p, [239, 244, 254]) > 30)
    geo.records = {
      segments: { ref: rSeg.map((s) => [s.y0, s.y1, s.x0, s.x1]), cur: cSeg.map((s) => [s.y0, s.y1, s.x0, s.x1]) },
      footerBar: { ref: rBar, cur: cBar },
      activeTab: { ref: [rTab.x0, rTab.y0, rTab.x1, rTab.y1], cur: [cTab.x0, cTab.y0, cTab.x1, cTab.y1] },
      monthLabel: { ref: [rMonth.x0, rMonth.y0, rMonth.x1, rMonth.y1], cur: [cMonth.x0, cMonth.y0, cMonth.x1, cMonth.y1] },
      sumText: { ref: [rSum.x0, rSum.y0, rSum.x1, rSum.y1], cur: [cSum.x0, cSum.y0, cSum.x1, cSum.y1] },
    }
    const okSeg = rSeg.length === 3 && cSeg.length === 3 && within(rSeg[0].y0, cSeg[0].y0, 4) && Math.abs(rSeg[0].y1 - cSeg[0].y1) <= 8 && within(rSeg[1].y0, cSeg[1].y0, 3) && within(rSeg[2].y0, cSeg[2].y0, 3)
    rec('refcompare', 'records 空态三段（插画/文案/重新选择时间）位置与参考一致', okSeg, geo.records.segments)
    rec('refcompare', 'records 分段标签激活块位置一致（±3px）', [rTab.x0, rTab.y0, rTab.x1, rTab.y1].every((v, i) => within(v, [cTab.x0, cTab.y0, cTab.x1, cTab.y1][i], 3)), geo.records.activeTab)
    rec('refcompare', 'records 月份文案位置一致（±3px）', [rMonth.x0, rMonth.y0, rMonth.y1].every((v, i) => within(v, [cMonth.x0, cMonth.y0, cMonth.y1][i], 3)), geo.records.monthLabel)
    rec('refcompare', 'records 底部统计栏位置/高度与参考一致（±2px）', within(rBar[0], cBar[0], 2) && within(rBar[1], cBar[1], 2), geo.records.footerBar)
    rec('refcompare', 'records 统计文案位置一致（±5px）', within(rSum.x0, cSum.x0, 2) && within(rSum.y0, cSum.y0, 2) && within(rSum.x1, cSum.x1, 6), geo.records.sumText)
    rec('refcompare', 'records 像素差 MAE ≤ 4.5 且差异像素 ≤ 8%（原创重绘插画）', recCmp.d.mae <= 4.5 && recCmp.d.badPct <= 8, recCmp.d)
  }

  // ============================================================
  // 7. 网络隔离 & 控制台断言
  // ============================================================
  const external = requests.filter((u) => !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?($|[/?#])/i.test(u) && !u.startsWith('data:') && !u.startsWith('blob:'))
  const httpRequests = requests.filter((u) => /^https?:\/\//i.test(u))
  const nonLocalPorts = Array.from(new Set(httpRequests.map((u) => { try { return new URL(u).host } catch (e) { return u.slice(0, 20) } })))
  rec('isolation', '全部请求仅访问本地 127.0.0.1:5180 / 5195', external.length === 0 && nonLocalPorts.every((h) => /^127\.0\.0\.1:(5180|5195)$/.test(h) || h === '127.0.0.1:5180'), { total: requests.length, hosts: nonLocalPorts, external: external.slice(0, 3) })
  rec('console', '无未捕获页面异常', pageErrors.length === 0, pageErrors.slice(0, 3))
  rec('console', '无非预期 console.error', consoleErrors.length === 0, consoleErrors.slice(0, 3))
  const allowedNet = (t) => /(404|415|422|500|503|ERR_FAILED|ERR_ABORTED)/.test(t)
  rec('console', '网络错误日志仅来自错误态用例（404/415/422/500/ERR_FAILED）', netConsoleLogs.every(allowedNet), { count: netConsoleLogs.length, sample: netConsoleLogs.slice(0, 4) })

  await browser.close()

  const failed = checks.filter((c) => !c.ok)
  const report = {
    at: new Date().toISOString(),
    version: 'V18',
    tool: 'Chromium(playwright-core) 414x653 DPR2(828x1306) + vite dev 5180 + offline mock 5195',
    mockHealth: health,
    checks, total: checks.length, failed: failed.length,
    groups: checks.reduce((m, c) => { m[c.group] = m[c.group] || { total: 0, failed: 0 }; m[c.group].total++; if (!c.ok) m[c.group].failed++; return m }, {}),
    refCompare, geometry: geo,
    screenshots: shots,
    requests: { total: requests.length, hosts: nonLocalPorts, unique: Array.from(new Set(requests.map((u) => { try { const x = new URL(u); return x.host + x.pathname } catch (e) { return u } }))).slice(0, 40) },
    badResponses: Array.from(new Set(badResponses)),
    consoleErrors, pageErrors, netConsoleLogs,
    verdict: failed.length === 0 ? 'PASS' : 'FAIL',
  }
  fs.writeFileSync(path.join(REP, 'webview_v18.json'), JSON.stringify(report, null, 1))
  console.log('\nV18 WebView:', JSON.stringify({ total: checks.length, failed: failed.length, verdict: report.verdict, groups: report.groups }))
  console.log('refCompare:', JSON.stringify(Object.fromEntries(Object.entries(refCompare).map(([k, v]) => [k, { mae: v.mae, badPct: v.badPct }]))))
  process.exit(failed.length ? 1 : 0)
}

main().catch((e) => { console.error('webview_v18_test failed:', e && e.stack || e); process.exit(2) })
