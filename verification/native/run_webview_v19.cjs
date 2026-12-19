// V19：小程序 WebView 容器内实际显示验收（在 V18 的 4 个状态基础上，补充提取历史详情、开票历史子页）
// 验证：extract 容器（link/file/history/history&id=）与 order 容器（records/records&view=invoices）在真实 web-view 中
// 加载本机 H5(5180) 的显示、原生导航标题（文案提取/提取历史/消费记录/开票历史）、h5Url 路由、返回栈；
// 交付 6 张整屏设备截图（非 149×321 缩略图）；H5 内无自绘导航/双层导航的断言见 verification/webview_v19_test.mjs（mp-shell 组）。
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { spawn } = require('node:child_process')
const net = require('node:net')
const { PNG } = require('pngjs')
const { ROOT, MP, SHOTS, REP, CLI, automator } = require('./_env.cjs')
const PORT = 9430
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex')

function waitPort(p, t) {
  const t0 = Date.now()
  return new Promise((res, rej) => {
    const tick = () => {
      const s = net.connect(p, '127.0.0.1')
      s.once('connect', () => { s.destroy(); res(true) })
      s.once('error', () => { s.destroy(); Date.now() - t0 > t ? rej(new Error('port timeout')) : setTimeout(tick, 600) })
    }
    tick()
  })
}

async function containerShot(name, mp) {
  try {
    const sh = await mp.screenshot()
    const buf = Buffer.from(String(sh).replace(/^data:image\/\w+;base64,/, ''), 'base64')
    const p = path.join(SHOTS, `wv19_native_${name}.png`)
    fs.writeFileSync(p, buf)
    const png = PNG.sync.read(buf)
    return { file: path.relative(ROOT, p).replace(/\\/g, '/'), width: png.width, height: png.height, bytes: buf.length, sha256: sha(buf).slice(0, 16) }
  } catch (e) { return { error: String(e).slice(0, 120) } }
}

async function main() {
  // 静态核验容器 WXML 只有 1 个 web-view、无自绘标题节点（杜绝双层导航的结构性前提）
  const staticChecks = {}
  for (const rel of ['pkg-tool/extract/extract.wxml', 'pkg-mine/order/order.wxml']) {
    const s = fs.readFileSync(path.join(MP, rel), 'utf8')
    staticChecks[rel] = { webviewCount: (s.match(/<web-view\b/g) || []).length, textNodes: (s.match(/>[^<{]*[\u4e00-\u9fa5][^<{]*</g) || []).length }
  }

  const line = `"${CLI}" auto --project "${MP}" --auto-port ${PORT} --lang zh`
  const child = spawn(line, { shell: true, stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''
  child.stdout.on('data', (d) => { log += d.toString() })
  child.stderr.on('data', (d) => { log += d.toString() })
  await waitPort(PORT, 150000).catch(() => { throw new Error('auto port failed\n' + log.slice(-600)) })
  await sleep(1500)
  const mp = await automator.connect({ wsEndpoint: `ws://127.0.0.1:${PORT}` })
  const t0 = Date.now()
  while (Date.now() - t0 < 30000) {
    try { const n = await mp.evaluate(() => (getCurrentPages ? getCurrentPages().length : 0)); if (n > 0) break } catch (e) { /* not ready */ }
    await sleep(600)
  }

  const checks = []
  const rec = (group, name, ok, detail) => {
    checks.push({ group, name, ok: !!ok, detail })
    console.log(`${ok ? 'OK  ' : 'FAIL'} [${group}] ${name}`, detail === undefined ? '' : JSON.stringify(detail).slice(0, 200))
  }
  const pageInfo = () => mp.evaluate(() => {
    const p = getCurrentPages().slice(-1)[0]
    return { route: p.route, state: p.data.state, mode: p.data.mode || '', view: p.data.view || '', navTitle: p.data.navTitle || '', h5Url: p.data.h5Url || '', container: p.data.container || '', stack: getCurrentPages().length }
  })

  await mp.evaluate(() => wx.reLaunch({ url: '/pages/editor/editor?state=default' }))
  await sleep(1200)

  const steps = [
    { key: 'extract_link', url: '/pkg-tool/extract/extract?state=link-extract-panel', route: 'pkg-tool/extract/extract', state: 'link-extract-panel', mode: 'link', title: '文案提取', h5: /127\.0\.0\.1:5180\/extract\.html\?mode=link$/ },
    { key: 'extract_file', url: '/pkg-tool/extract/extract?state=file-extract-panel', route: 'pkg-tool/extract/extract', state: 'file-extract-panel', mode: 'file', title: '文案提取', h5: /127\.0\.0\.1:5180\/extract\.html\?mode=file$/ },
    { key: 'extract_history', url: '/pkg-tool/extract/extract?state=history-extract', route: 'pkg-tool/extract/extract', state: 'history-extract', mode: 'history', title: '提取历史', h5: /127\.0\.0\.1:5180\/extract\.html\?mode=history$/ },
    { key: 'extract_history_detail', url: '/pkg-tool/extract/extract?state=history-extract&mode=history&id=h-0001', route: 'pkg-tool/extract/extract', state: 'history-extract', mode: 'history', title: '提取历史', h5: /127\.0\.0\.1:5180\/extract\.html\?mode=history&id=h-0001$/ },
    { key: 'order_records', url: '/pkg-mine/order/order?state=records', route: 'pkg-mine/order/order', state: 'records', mode: '', view: '', title: '消费记录', h5: /127\.0\.0\.1:5180\/order\.html$/ },
    { key: 'order_invoices', url: '/pkg-mine/order/order?state=records&view=invoices', route: 'pkg-mine/order/order', state: 'records', mode: '', view: 'invoices', title: '开票历史', h5: /127\.0\.0\.1:5180\/order\.html\?view=invoices$/ },
  ]
  const stepsOut = {}
  for (const s of steps) {
    await mp.evaluate((u) => wx.navigateTo({ url: u }), s.url)
    await sleep(5200) // 等 web-view 加载 H5 + Mock 请求
    const info = await pageInfo()
    const okRoute = info.route === s.route && info.state === s.state && (s.mode ? info.mode === s.mode : true) && (s.view !== undefined ? info.view === s.view : true) && info.container === 'mini-program-web-view'
    const okH5 = s.h5.test(info.h5Url || '')
    const shot = await containerShot(s.key, mp)
    stepsOut[s.key] = { ...info, expect: { route: s.route, state: s.state, title: s.title, h5: String(s.h5) }, shot }
    rec('container', `${s.key}: 容器状态/模式/h5Url 正确`, okRoute && okH5, { route: info.route, state: info.state, mode: info.mode, view: info.view, h5Url: info.h5Url, stack: info.stack })
    rec('container', `${s.key}: 原生导航标题「${s.title}」`, info.navTitle === s.title, { navTitle: info.navTitle })
    rec('container', `${s.key}: 整屏设备截图（含原生导航栏 + 真实 web-view 渲染）`, !!(shot && shot.width >= 280 && shot.height >= 600 && Math.abs(shot.width / shot.height - 0.462) < 0.08), shot)
  }

  // 页面栈（顶层在下）：editor(1) → link(2) → file(3) → history(4) → history_detail(5) → order_records(6) → order_invoices(7)
  // 返回测试 1：开票历史(7) navigateBack → 消费记录(6)
  await mp.evaluate(() => wx.navigateBack())
  await sleep(1600)
  const backFromInvoices = await pageInfo()
  rec('navigation', '容器返回：开票历史 navigateBack → 消费记录（栈 7→6，标题/URL 复位）', backFromInvoices.route === 'pkg-mine/order/order' && backFromInvoices.h5Url === 'http://127.0.0.1:5180/order.html' && backFromInvoices.navTitle === '消费记录' && backFromInvoices.stack === 6, backFromInvoices)

  // 返回测试 2：消费记录(6) navigateBack → 提取历史详情(5)（返回栈保持进入顺序）
  await mp.evaluate(() => wx.navigateBack())
  await sleep(1600)
  const backFromOrder = await pageInfo()
  rec('navigation', '容器返回：消费记录 navigateBack → 提取历史详情（栈 6→5，&id=h-0001 保持）', backFromOrder.route === 'pkg-tool/extract/extract' && backFromOrder.state === 'history-extract' && /id=h-0001$/.test(backFromOrder.h5Url) && backFromOrder.navTitle === '提取历史' && backFromOrder.stack === 5, backFromOrder)

  // 逐级返回：history_detail(5) → history(4) → file(3) → link(2) → editor(1)
  const backSeq = []
  for (let i = 0; i < 4; i++) {
    await mp.evaluate(() => wx.navigateBack())
    await sleep(1200)
    const info = await pageInfo()
    backSeq.push({ route: info.route, state: info.state, stack: info.stack })
  }
  const afterAll = await pageInfo()
  rec('navigation', '容器 navigateBack 逐级返回：history_detail→history→file→link→editor（5→1）', backSeq[0].route === 'pkg-tool/extract/extract' && backSeq[0].state === 'history-extract' && backSeq[0].stack === 4 && backSeq[1].state === 'file-extract-panel' && backSeq[2].state === 'link-extract-panel' && backSeq[3].route === 'pages/editor/editor' && afterAll.stack === 1, { backSeq, afterAll })
  stepsOut.backFromInvoices = backFromInvoices
  stepsOut.backFromOrder = backFromOrder
  stepsOut.backSeq = backSeq

  // 结构：容器页无自绘标题文本、仅 1 个 web-view
  const staticOk = Object.values(staticChecks).every((v) => v.webviewCount === 1 && v.textNodes === 0)
  rec('structure', '容器 WXML 结构：extract/order 各仅 1 个 web-view、无自绘中文标题节点（单层导航）', staticOk, staticChecks)

  try { await mp.disconnect() } catch (e) {}
  try { child.kill() } catch (e) {}

  const failed = checks.filter((c) => !c.ok)
  const report = {
    at: new Date().toISOString(), version: 'V19',
    tool: '微信开发者工具官方自动化(miniprogram-automator) + mp.screenshot 整屏设备截图',
    conditions: { urlCheck: false, h5: 'http://127.0.0.1:5180', note: '仅本地开发条件；生产需配置 web-view 业务域名(https)并在真机预览' },
    staticChecks, checks, total: checks.length, failed: failed.length, steps: stepsOut,
    verdict: failed.length === 0 ? 'PASS (local-dev)' : 'NEEDS_REVIEW',
  }
  fs.writeFileSync(path.join(REP, 'webview_v19_native.json'), JSON.stringify(report, null, 2))
  console.log('\nV19 native webview:', JSON.stringify({ total: checks.length, failed: failed.length, verdict: report.verdict }))
  process.exit(failed.length ? 1 : 0)
}
main().catch((e) => { console.error('webview_v19 native failed:', e && e.message || e); process.exit(2) })
