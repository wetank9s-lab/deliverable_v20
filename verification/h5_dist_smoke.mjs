// V19 P1-c：H5 生产产物（h5/dist，经 prune_h5_dist.py 裁剪）冒烟验证
// 1) 内置静态服务器直接托管 h5/dist（不依赖 vite dev/preview）；
// 2) 高阶版 7 个状态：与 5180 dev 渲染做像素对比，收集失败请求 / 404 / console.error / pageerror；
// 3) 文案提取 extract.html、消费记录 order.html：无资源加载失败、页面确实挂载出内容；
// 4) 报告写 verification/report/h5_dist_smoke.json。
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import crypto from 'node:crypto'
import { chromium } from 'playwright-core'
import { PNG } from 'pngjs'

import { ROOT, chromeExe } from './_portable.mjs'
const DIST = path.join(ROOT, 'h5', 'dist')
const REP = path.join(ROOT, 'verification', 'report')
const EXE = chromeExe()
const DEV = 'http://127.0.0.1:5180/'
const STATES = ['default', 'text', 'header-expanded', 'emotion-picker', 'pitch-picker', 'speed-picker', 'voice-picker']
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.gif': 'image/gif',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf', '.json': 'application/json',
}

function serveDist() {
  const srv = http.createServer((req, res) => {
    try {
      const u = new URL(req.url, 'http://x')
      let p = decodeURIComponent(u.pathname)
      if (p === '/') p = '/index.html'
      const full = path.normalize(path.join(DIST, p))
      if (!full.startsWith(DIST)) { res.writeHead(403); res.end(); return }
      if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) { res.writeHead(404); res.end('not found'); return }
      res.writeHead(200, { 'content-type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store' })
      fs.createReadStream(full).pipe(res)
    } catch (e) { res.writeHead(500); res.end(String(e)) }
  })
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv)))
}

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex').slice(0, 16)
function diffPct(a, b) {
  const A = PNG.sync.read(a), B = PNG.sync.read(b)
  if (A.width !== B.width || A.height !== B.height) return { sameSize: false, badPct: 100, mae: 99 }
  let bad = 0, sum = 0
  const n = A.width * A.height
  for (let i = 0; i < n; i++) {
    const o = i * 4
    const d = (Math.abs(A.data[o] - B.data[o]) + Math.abs(A.data[o + 1] - B.data[o + 1]) + Math.abs(A.data[o + 2] - B.data[o + 2])) / 3
    sum += d
    if (d > 12) bad++
  }
  return { sameSize: true, badPct: +(bad * 100 / n).toFixed(2), mae: +(sum / n).toFixed(2) }
}

async function load(page, url) {
  const fails = [], errs = [], perrs = []
  const onResp = (r) => { if (r.status() >= 400) fails.push({ status: r.status(), url: r.url() }) }
  const onFail = (r) => fails.push({ failed: r.failure() ? r.failure().errorText : 'failed', url: r.url() })
  const onConsole = (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 200)) }
  const onErr = (e) => perrs.push(String(e).slice(0, 200))
  page.on('response', onResp); page.on('requestfailed', onFail); page.on('console', onConsole); page.on('pageerror', onErr)
  await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 }).catch((e) => perrs.push('goto:' + String(e).slice(0, 120)))
  await page.waitForTimeout(400)
  page.off('response', onResp); page.off('requestfailed', onFail); page.off('console', onConsole); page.off('pageerror', onErr)
  return { fails, errs, perrs }
}

async function main() {
  const srv = await serveDist()
  const base = `http://127.0.0.1:${srv.address().port}/`
  const browser = await chromium.launch({ executablePath: EXE, headless: true })
  const checks = []
  const rec = (group, name, ok, detail) => { checks.push({ group, name, ok: !!ok, detail }); console.log((ok ? 'OK   ' : 'FAIL ') + `[${group}] ${name} ` + (detail !== undefined ? JSON.stringify(detail) : '')) }

  // ---- 高阶版 7 状态 ----
  const ctx = await browser.newContext({ viewport: { width: 414, height: 781 }, deviceScaleFactor: 1 })
  const page = await ctx.newPage()
  for (const st of STATES) {
    const r1 = await load(page, `${base}?state=${st}`)
    const shotDist = await page.screenshot()
    const htmlLen = await page.evaluate(() => document.querySelector('#app') ? document.querySelector('#app').innerHTML.length : 0)
    const dev = await ctx.newPage()
    await dev.goto(`${DEV}?state=${st}`, { waitUntil: 'networkidle', timeout: 30000 }).catch(() => {})
    await dev.waitForTimeout(400)
    const shotDev = await dev.screenshot()
    await dev.close()
    const d = diffPct(shotDev, shotDist)
    rec('advanced-h5', `state=${st}: dist 与 dev 渲染一致（badPct<=0.5%）`, d.sameSize && d.badPct <= 0.5, { ...d, distSha: sha(shotDist), devSha: sha(shotDev) })
    rec('advanced-h5', `state=${st}: 无失败请求 / 404 / console.error / pageerror`, r1.fails.length === 0 && r1.errs.length === 0 && r1.perrs.length === 0, { fails: r1.fails.slice(0, 5), errs: r1.errs.slice(0, 3), perrs: r1.perrs.slice(0, 3) })
    rec('advanced-h5', `state=${st}: #app 已挂载`, htmlLen > 200, { htmlLen })
  }
  await ctx.close()

  // ---- 文案提取 / 消费记录 ----
  const page2 = await browser.newPage({ viewport: { width: 390, height: 844 } })
  const rEx = await load(page2, `${base}extract.html?mode=history`)
  const exInfo = await page2.evaluate(() => ({ len: document.body.innerText.length, h1: (document.querySelector('h1') || {}).textContent || '', fab: !!document.querySelector('[data-testid="btn-add-extract"]') }))
  rec('services', 'extract.html: 无失败资源请求/异常，页面挂载出提取历史', rEx.fails.length === 0 && rEx.errs.length === 0 && rEx.perrs.length === 0 && exInfo.len > 30, { exInfo, fails: rEx.fails.slice(0, 5), errs: rEx.errs.slice(0, 3), perrs: rEx.perrs.slice(0, 3) })
  const rOr = await load(page2, `${base}order.html`)
  const orInfo = await page2.evaluate(() => ({ len: document.body.innerText.length, text: document.body.innerText.slice(0, 60).replace(/\n/g, ' | ') }))
  rec('services', 'order.html: 无失败资源请求/异常，页面挂载出消费记录', rOr.fails.length === 0 && rOr.errs.length === 0 && rOr.perrs.length === 0 && orInfo.len > 30, { orInfo, fails: rOr.fails.slice(0, 5), errs: rOr.errs.slice(0, 3), perrs: rOr.perrs.slice(0, 3) })
  await page2.close()

  await browser.close()
  srv.close()
  const failed = checks.filter((c) => !c.ok)
  const report = {
    at: new Date().toISOString(), version: 'V19', servedFrom: 'h5/dist (static, pruned)',
    distFiles: fs.readdirSync(DIST).length, checks, total: checks.length, failed: failed.length,
    verdict: failed.length === 0 ? 'PASS' : 'NEEDS_REVIEW',
  }
  fs.mkdirSync(REP, { recursive: true })
  fs.writeFileSync(path.join(REP, 'h5_dist_smoke.json'), JSON.stringify(report, null, 1))
  console.log('\nH5 dist smoke:', JSON.stringify({ total: report.total, failed: report.failed, verdict: report.verdict }))
  process.exit(failed.length ? 1 : 0)
}
main().catch((e) => { console.error('h5_dist_smoke failed:', e && e.message || e); process.exit(2) })
