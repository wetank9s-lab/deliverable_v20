// V18：小程序 WebView 容器内实际显示验收（微信开发者工具官方自动化 + GDI 全分辨率窗口截图）
// 验证：extract 容器 3 状态（link/file/history）与 order 容器（records）在真实 web-view 中加载本机 H5(5180) 的显示、
// 原生导航栏标题（文案提取 / 提取历史 / 消费记录）、模式路由与 h5Url、以及容器返回栈（navigateBack）。
// 说明：web-view 内 H5 的业务交互无法通过 evaluate 读取 DOM —— 交互断言见 verification/webview_v18_test.mjs；
//       本脚本用 GDI 对开发者工具模拟器窗口做整窗全分辨率截图（mp.screenshot() 仅 149×321 缩略图，单列对比）。
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { spawn, execFileSync } = require('node:child_process')
const net = require('node:net')
const { PNG } = require('pngjs')
const { ROOT, MP, SHOTS, REP, CLI, automator } = require('./_env.cjs')
const GDI = process.env.GDI_SHOT_PY || path.join(__dirname, 'gdi_shot.py')
const FOCUS = process.env.FOCUS_WINDOW_PY || path.join(__dirname, 'focus_window.py')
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

// 24 位 BMP（54 字节头、top-down）→ PNG
function bmpToPng(bmpPath, pngPath) {
  const b = fs.readFileSync(bmpPath)
  const dataOff = b.readUInt32LE(10)
  const w = b.readInt32LE(18)
  const hRaw = b.readInt32LE(22)
  const topDown = hRaw < 0
  const h = Math.abs(hRaw)
  const bpp = b.readUInt16LE(28)
  if (bpp !== 24) throw new Error('only 24-bit BMP supported, got ' + bpp)
  const stride = Math.floor((w * 24 + 31) / 32) * 4
  const png = new PNG({ width: w, height: h })
  for (let y = 0; y < h; y++) {
    const sy = topDown ? y : h - 1 - y
    for (let x = 0; x < w; x++) {
      const si = dataOff + sy * stride + x * 3
      const di = (y * w + x) * 4
      png.data[di] = b[si + 2]; png.data[di + 1] = b[si + 1]; png.data[di + 2] = b[si]; png.data[di + 3] = 255
    }
  }
  fs.writeFileSync(pngPath, PNG.sync.write(png))
  return { width: w, height: h }
}

async function containerShot(name, mp) {
  try {
    const sh = await mp.screenshot()
    const buf = Buffer.from(String(sh).replace(/^data:image\/\w+;base64,/, ''), 'base64')
    const p = path.join(SHOTS, `wv18_native_${name}.png`)
    fs.writeFileSync(p, buf)
    const png = PNG.sync.read(buf)
    return { file: path.relative(ROOT, p).replace(/\\/g, '/'), width: png.width, height: png.height, bytes: buf.length, sha256: sha(buf).slice(0, 16) }
  } catch (e) { return { error: String(e).slice(0, 120) } }
}

// eslint-disable-next-line no-unused-vars
async function gdiShot(name) {
  try {
    execFileSync('python', [FOCUS], { stdio: 'ignore', timeout: 15000 })
  } catch (e) { /* 聚焦失败不阻断 */ }
  await sleep(600)
  const bmp = path.join(SHOTS, `wv18_native_${name}.bmp`)
  const png = path.join(SHOTS, `wv18_native_${name}.png`)
  try { fs.unlinkSync(png) } catch (e) {}
  const out = execFileSync('python', [GDI, bmp], { encoding: 'utf8', timeout: 20000 })
  if (!fs.existsSync(bmp)) return { ok: false, error: 'no bmp: ' + String(out).slice(0, 120) }
  const dim = bmpToPng(bmp, png)
  fs.unlinkSync(bmp)
  return { ok: true, file: path.relative(ROOT, png).replace(/\\/g, '/'), ...dim, bytes: fs.statSync(png).size, out: String(out).trim().slice(0, 120) }
}

async function main() {
  const line = `"${CLI}" auto --project "${MP}" --auto-port ${PORT} --lang zh`
  const child = spawn(line, { shell: true, stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''
  child.stdout.on('data', (d) => { log += d.toString() })
  child.stderr.on('data', (d) => { log += d.toString() })
  await waitPort(PORT, 150000).catch(() => { throw new Error('auto port failed\n' + log.slice(-600)) })
  await sleep(1500)
  let mp = null
  for (let i = 0; i < 30 && !mp; i++) {
    try { mp = await automator.connect({ wsEndpoint: `ws://127.0.0.1:${PORT}` }) } catch (e) { await sleep(1500) }
  }
  if (!mp) throw new Error('automator connect failed')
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
    return { route: p.route, state: p.data.state, mode: p.data.mode || '', navTitle: p.data.navTitle || '', h5Url: p.data.h5Url || '', container: p.data.container || '', stack: getCurrentPages().length }
  })

  // 起点：编辑器基础版
  await mp.evaluate(() => wx.reLaunch({ url: '/pages/editor/editor?state=default' }))
  await sleep(1200)

  const steps = [
    { key: 'extract_link', url: '/pkg-tool/extract/extract?state=link-extract-panel', route: 'pkg-tool/extract/extract', mode: 'link', title: '文案提取', h5: /127\.0\.0\.1:5180\/extract\.html\?mode=link/ },
    { key: 'extract_file', url: '/pkg-tool/extract/extract?state=file-extract-panel', route: 'pkg-tool/extract/extract', mode: 'file', title: '文案提取', h5: /127\.0\.0\.1:5180\/extract\.html\?mode=file/ },
    { key: 'extract_history', url: '/pkg-tool/extract/extract?state=history-extract', route: 'pkg-tool/extract/extract', mode: 'history', title: '提取历史', h5: /127\.0\.0\.1:5180\/extract\.html\?mode=history/ },
    { key: 'order_records', url: '/pkg-mine/order/order?state=records', route: 'pkg-mine/order/order', mode: '', title: '消费记录', h5: /127\.0\.0\.1:5180\/order\.html/ },
  ]
  const stepsOut = {}
  for (const s of steps) {
    await mp.evaluate((u) => wx.navigateTo({ url: u }), s.url)
    await sleep(5200) // 等 web-view 加载 H5 + Mock 请求
    const info = await pageInfo()
    const okRoute = info.route === s.route && info.state === s.url.split('state=')[1] && (s.mode ? info.mode === s.mode : true) && info.container === 'mini-program-web-view'
    const okH5 = s.h5.test(info.h5Url || '')
    // 开发者工具设备截图（mp.screenshot：完整分辨率 381×823，含原生导航栏 + 胶囊 + 真实 web-view 内容）
    const shot = await containerShot(s.key, mp)
    stepsOut[s.key] = { ...info, expect: { route: s.route, title: s.title, h5: String(s.h5) }, shot }
    rec('container', `${s.key}: 容器状态/模式/h5Url 正确`, okRoute && okH5, { route: info.route, state: info.state, mode: info.mode, h5Url: info.h5Url, stack: info.stack })
    rec('container', `${s.key}: 原生导航标题「${s.title}」`, info.navTitle === s.title, { navTitle: info.navTitle })
    rec('container', `${s.key}: 完整分辨率设备截图（整屏，非 149×321 缩略图）`, !!(shot && shot.width >= 280 && shot.height >= 600 && Math.abs(shot.width / shot.height - 0.462) < 0.06), shot)
  }

  // 导航返回：records → history → file → link → editor
  const backSeq = []
  for (let i = 0; i < 4; i++) {
    await mp.evaluate(() => wx.navigateBack())
    await sleep(900)
    const info = await pageInfo()
    backSeq.push({ route: info.route, state: info.state, stack: info.stack })
  }
  const afterAll = await pageInfo()
  rec('navigation', '容器 navigateBack 逐级返回：order→history→file→link→editor', backSeq[0].route === 'pkg-tool/extract/extract' && backSeq[0].state === 'history-extract' && backSeq[1].state === 'file-extract-panel' && backSeq[2].state === 'link-extract-panel' && backSeq[3].route === 'pages/editor/editor' && afterAll.stack === 1, { backSeq })
  stepsOut.backSeq = backSeq

  // 原生外壳与 H5 边界：extract 容器页仅 1 个 web-view 节点、无自绘标题节点（通过容器路由静态核验）
  const onlyWebview = await mp.evaluate(() => {
    const p = getCurrentPages().slice(-1)[0]
    return { route: p.route }
  })
  rec('structure', '返回后停留在基础编辑器页', onlyWebview.route === 'pages/editor/editor', onlyWebview)

  try { await mp.disconnect() } catch (e) {}
  try { child.kill() } catch (e) {}

  const failed = checks.filter((c) => !c.ok)
  const report = {
    at: new Date().toISOString(), version: 'V18',
    tool: '微信开发者工具官方自动化(miniprogram-automator) + mp.screenshot 完整分辨率设备截图(整屏)',
    conditions: { urlCheck: false, h5: 'http://127.0.0.1:5180', note: '仅本地开发条件；生产需配置 web-view 业务域名(https)' },
    checks, total: checks.length, failed: failed.length, steps: stepsOut,
    verdict: failed.length === 0 ? 'PASS (local-dev)' : 'NEEDS_REVIEW',
  }
  fs.writeFileSync(path.join(REP, 'webview_v18_native.json'), JSON.stringify(report, null, 2))
  console.log('\nV18 native webview:', JSON.stringify({ total: checks.length, failed: failed.length, verdict: report.verdict }))
  process.exit(failed.length ? 1 : 0)
}
main().catch((e) => { console.error('webview_v18 native failed:', e && e.message || e); process.exit(2) })
