// V16 P0-5：基础版 ↔ 高阶版 WebView 集成验收
// 条件：测试 AppID + urlCheck:false + 本地 H5(5180)。不绕过域名校验，生产需业务域名。
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { spawn } = require('node:child_process')
const net = require('node:net')
const { ROOT, MP, SHOTS, REP, CLI, automator } = require('./_env.cjs')
const PORT = 9429
const sleep = ms => new Promise(r => setTimeout(r, ms))
const sha = b => crypto.createHash('sha256').update(b).digest('hex')
function waitPort(p, t) {
  const t0 = Date.now(); return new Promise((res, rej) => {
    const tick = () => { const s = net.connect(p, '127.0.0.1'); s.once('connect',()=>{s.destroy();res(true)}); s.once('error',()=>{s.destroy();Date.now()-t0>t?rej(new Error('port timeout')):setTimeout(tick,600)}) }; tick()
  })
}
async function main() {
  const line = `"${CLI}" auto --project "${MP}" --auto-port ${PORT} --lang zh`
  const child = spawn(line, { shell: true, stdio: ['ignore','pipe','pipe'] })
  let log=''; child.stdout.on('data',d=>log+=d.toString()); child.stderr.on('data',d=>log+=d.toString())
  await waitPort(PORT, 150000).catch(()=>{throw new Error('auto port failed\n'+log.slice(-800))})
  await sleep(1500)
  const mp = await automator.connect({ wsEndpoint: `ws://127.0.0.1:${PORT}` })
  const t0=Date.now(); while(Date.now()-t0<30000){ try{const n=await mp.evaluate(()=>getCurrentPages?getCurrentPages().length:0);if(n>0)break}catch(e){} await sleep(600) }

  const result = { probedAt:new Date().toISOString(), appid:'wx6b79d2581cd08d33',
    conditions:{ urlCheck:false, h5:'http://127.0.0.1:5180/', note:'仅本地开发条件；生产需配置 web-view 业务域名(https)' },
    steps:{} }

  // 1) 基础版加载
  await mp.evaluate(()=>wx.reLaunch({url:'/pages/editor/editor?state=default'}))
  await sleep(900)
  const base = await mp.evaluate(()=>{const p=getCurrentPages().slice(-1)[0];return {route:p.route,state:p.data.state}})
  const bshot = await mp.screenshot()
  fs.writeFileSync(path.join(SHOTS,'integration_base_editor.png'), Buffer.from(String(bshot).replace(/^data:image\/\w+;base64,/,''),'base64'))
  result.steps.baseEditor = { ...base, ok: base.route==='pages/editor/editor', sha256: sha(Buffer.from(String(bshot).replace(/^data:image\/\w+;base64,/,''),'base64')) }

  // 2) 切换高阶版：navigateTo 集成页（保留返回栈）
  await mp.evaluate(()=>wx.navigateTo({url:'/pkg-audition/integrated/integrated'}))
  await sleep(5000) // 等 web-view 加载 H5
  const integ = await mp.evaluate(()=>{const p=getCurrentPages().slice(-1)[0];return {route:p.route,h5Url:p.data.h5Url,mode:p.data.mode,stack:getCurrentPages().length}})
  const ishot = await mp.screenshot()
  const ishBuf = Buffer.from(String(ishot).replace(/^data:image\/\w+;base64,/,''),'base64')
  fs.writeFileSync(path.join(SHOTS,'integration_higher_webview.png'), ishBuf)
  result.steps.higherWebview = { ...integ, ok: integ.route==='pkg-audition/integrated/integrated' && integ.mode==='local-dev' && integ.stack>=2, sha256: sha(ishBuf),
    note:'web-view 内容无法用 evaluate 读 DOM；加载状态需人工看截图 integration_higher_webview.png' }

  // 3) 页面返回：navigateBack 回基础版
  await mp.evaluate(()=>wx.navigateBack())
  await sleep(1200)
  const back = await mp.evaluate(()=>{const p=getCurrentPages().slice(-1)[0];return {route:p.route,state:p.data.state,stack:getCurrentPages().length}})
  result.steps.backToBase = { ...back, ok: back.route==='pages/editor/editor' }

  // 4) V17 业务 WebView：文案提取（3 模式 = 3 个 H5 内部状态入口）
  await mp.evaluate(()=>wx.navigateTo({url:'/pkg-tool/extract/extract?state=link-extract-panel'}))
  await sleep(4000)
  const ext = await mp.evaluate(()=>{const p=getCurrentPages().slice(-1)[0];return {route:p.route,state:p.data.state,h5Url:p.data.h5Url,mode:p.data.mode,container:p.data.container,stack:getCurrentPages().length}})
  const eshot = await mp.screenshot(); const eshBuf = Buffer.from(String(eshot).replace(/^data:image\/\w+;base64,/,''),'base64')
  fs.writeFileSync(path.join(SHOTS,'integration_extract_webview.png'), eshBuf)
  result.steps.extractWebview = { ...ext, ok: ext.route==='pkg-tool/extract/extract' && ext.mode==='link' && /127\.0\.0\.1:5180\/extract\.html\?mode=link/.test(ext.h5Url||'') && ext.stack>=2, sha256: sha(eshBuf),
    note:'web-view 内 H5 渲染不能通过 evaluate 读 DOM；业务状态与交互由 V18 验收 verification/webview_v18_test.mjs（H5 独立 99 项）+ verification/native/run_webview_v18.cjs（容器内显示 14 项）断言' }

  // 5) V17 业务 WebView：消费记录
  await mp.evaluate(()=>wx.navigateTo({url:'/pkg-mine/order/order?state=records'}))
  await sleep(4000)
  const ord = await mp.evaluate(()=>{const p=getCurrentPages().slice(-1)[0];return {route:p.route,state:p.data.state,h5Url:p.data.h5Url,container:p.data.container,stack:getCurrentPages().length}})
  const oshot = await mp.screenshot(); const oshBuf = Buffer.from(String(oshot).replace(/^data:image\/\w+;base64,/,''),'base64')
  fs.writeFileSync(path.join(SHOTS,'integration_order_webview.png'), oshBuf)
  result.steps.orderWebview = { ...ord, ok: ord.route==='pkg-mine/order/order' && /127\.0\.0\.1:5180\/order\.html/.test(ord.h5Url||'') && ord.stack>=2, sha256: sha(oshBuf),
    note:'消费记录 H5 模块由 V18 验收 verification/webview_v18_test.mjs 覆盖（三段标签/月份筛选/空态/错误重试/详情展开/开票历史子页）' }

  // 6) 连续返回：order -> extract -> editor
  await mp.evaluate(()=>wx.navigateBack()); await sleep(900)
  await mp.evaluate(()=>wx.navigateBack()); await sleep(900)
  const back2 = await mp.evaluate(()=>{const p=getCurrentPages().slice(-1)[0];return {route:p.route,state:p.data.state,stack:getCurrentPages().length}})
  result.steps.backFromBusinessWebviews = { ...back2, ok: back2.route==='pages/editor/editor' }

  result.verdict = Object.values(result.steps).every(s=>s.ok) ? 'PASS (local-dev conditions)' : 'NEEDS_REVIEW'
  fs.writeFileSync(path.join(REP,'integration.json'), JSON.stringify(result,null,2))
  console.log(JSON.stringify(result,null,2))
  try{await mp.disconnect()}catch(e){}; child.kill()
}
main().catch(e=>{console.error('integration probe failed:',e.message);process.exit(1)})
