#!/usr/bin/env node
/**
 * V20 P0-2：两种独立运行配置（A 本地离线版 / B 合法真机测试版）的可移植自动化验证。
 *
 * 不依赖微信开发者工具、不依赖任何网络：
 *   1) 用真实生成器构建 B 版的两种状态到独立目录：
 *        - 未配置（受阻模式，使用仓库自带 env/device-test.json）
 *        - 已配置（临时 env 文件：https://api-test.example.com / https://h5-test.example.com，保留示例域名，非真实服务）
 *   2) 用 Node 桩（Page/wx/require）实例化真实生成的小程序页面 JS，验证：
 *        离线版行为与 V19 一致（环回地址来自 env.js）；受阻版全部给出明确受阻提示且不发起任何 wx.request；
 *        配置版只向白名单 HTTPS 主机发请求、忽略/拒绝白名单外地址；project.config.json urlCheck 符合各环境。
 *   3) 验证 build_env 的拒绝规则（生产域名 / http / 非白名单 / 缺字段 / production=true 等）。
 *   4) 验证 H5 api.js 在三种环境下的 resolveApiBase / isAllowedBase / 受阻抛错。
 *
 * 输出：verification/report/env_runtime.json
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')
const MP = path.join(ROOT, 'miniprogram')
const VAR = path.join(HERE, 'report', '_env_variants')
const PY = process.env.PYTHON || 'python'

const results = []
function rec(group, name, ok, detail) {
  results.push({ group, name, ok: !!ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} [${group}] ${name}${detail !== undefined ? ' :: ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 180) : ''}`)
}

function runPython(args, env) {
  const r = spawnSync(PY, args, { cwd: ROOT, env: { ...process.env, ...env }, encoding: 'utf8' })
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') }
}

/* ------------------------------------------------------------------ */
/* 1. 构建 B 版变体                                                     */
/* ------------------------------------------------------------------ */
fs.rmSync(VAR, { recursive: true, force: true })
fs.mkdirSync(VAR, { recursive: true })

const configuredEnvPath = path.join(VAR, 'env-device-configured.json')
const configuredEnvCfg = {
  mode: 'device-test',
  label: '合法真机测试版（验证用配置）',
  apiBase: 'https://api-test.example.com',
  webviewBase: 'https://h5-test.example.com',
  assetBase: 'https://h5-test.example.com',
  allowedHosts: ['api-test.example.com', 'h5-test.example.com'],
  urlCheck: true,
  production: false,
}
fs.writeFileSync(configuredEnvPath, JSON.stringify(configuredEnvCfg, null, 2))

const VAR_BLOCKED = path.join(VAR, 'mp-blocked')
const VAR_CONF = path.join(VAR, 'mp-configured')
const buildBlocked = runPython(['tools/build_mp.py'], { APP_ENV: 'device-test', MP_OUT: VAR_BLOCKED, APP_ENV_FILE: '' })
const buildConf = runPython(['tools/build_mp.py'], { APP_ENV: 'device-test', MP_OUT: VAR_CONF, APP_ENV_FILE: configuredEnvPath })
rec('build', 'device-test 未配置（受阻模式）构建成功', buildBlocked.code === 0, buildBlocked.out.split('\n').slice(-3).join(' | '))
rec('build', 'device-test 已配置（验证域名）构建成功', buildConf.code === 0, buildConf.out.split('\n').slice(-3).join(' | '))
rec('build', '离线版 miniprogram 已存在', fs.existsSync(path.join(MP, 'env.js')) && fs.existsSync(path.join(MP, 'env.json')))

function readEnv(mpDir) {
  return JSON.parse(fs.readFileSync(path.join(mpDir, 'env.json'), 'utf8'))
}
function readProjectConfig(mpDir) {
  return JSON.parse(fs.readFileSync(path.join(mpDir, 'project.config.json'), 'utf8'))
}
const envOffline = readEnv(MP)
const envBlocked = readEnv(VAR_BLOCKED)
const envConf = readEnv(VAR_CONF)
const pcOffline = readProjectConfig(MP)
const pcBlocked = readProjectConfig(VAR_BLOCKED)
const pcConf = readProjectConfig(VAR_CONF)

rec('env-file', 'offline env.js 生成内容正确', envOffline.mode === 'offline' && envOffline.configured === true && envOffline.apiBase === 'http://127.0.0.1:5195' && envOffline.webviewBase === 'http://127.0.0.1:5180' && envOffline.urlCheck === false && pcOffline.setting.urlCheck === false, envOffline)
rec('env-file', 'device-test 未配置 env.js 为受阻模式', envBlocked.mode === 'device-test' && envBlocked.configured === false && envBlocked.apiBase === '' && envBlocked.webviewBase === '' && /受阻/.test(envBlocked.blockedReason), envBlocked.blockedReason.slice(0, 60))
rec('env-file', 'device-test 未配置 project.config.json urlCheck=true（走平台域名校验）', pcBlocked.setting.urlCheck === true)
rec('env-file', 'device-test 已配置 env.js', envConf.configured === true && envConf.apiBase === 'https://api-test.example.com' && envConf.webviewBase === 'https://h5-test.example.com' && envConf.allowedHosts.includes('h5-test.example.com'), envConf)
rec('env-file', 'device-test 已配置 project.config.json urlCheck=true', pcConf.setting.urlCheck === true)

/* ------------------------------------------------------------------ */
/* 2. 小程序页面桩测试                                                  */
/* ------------------------------------------------------------------ */
function instantiate(mpDir, relJs, env, query) {
  const file = path.join(mpDir, relJs + '.js')
  const envResolved = path.resolve(path.dirname(file), '../../env.js')
  const envResolveOk = path.normalize(envResolved) === path.normalize(path.join(mpDir, 'env.js'))
  const code = fs.readFileSync(file, 'utf8')
  const calls = []
  const wx = {
    request(o) { calls.push({ url: o.url, method: o.method, data: o.data }) },
    getClipboardData(o) { o && o.success && o.success({ data: 'TEST-CDKO-0001' }) },
    showToast() {}, setNavigationBarTitle() {}, navigateBack() {}, reLaunch() {}, navigateTo() {},
    switchTab() {}, createSelectorQuery() { return { in() { return this }, selectAll() { return this }, fields() { return this }, exec() {} } },
  }
  let def = null
  const cache = {}
  function req(p) {
    if (/env\.js$/.test(p)) return env
    if (p === './data.js') {
      const dp = path.join(path.dirname(file), 'data.js')
      if (!cache[dp]) {
        const m = { exports: {} }
        new Function('module', 'exports', fs.readFileSync(dp, 'utf8'))(m, m.exports)
        cache[dp] = m.exports
      }
      return cache[dp]
    }
    throw new Error('unexpected require ' + p)
  }
  new Function('require', 'Page', 'wx', 'getCurrentPages', 'console', code)(
    req, (d) => { def = d }, wx, () => [{}], { warn() {}, log() {}, error() {} })
  if (!def) throw new Error('Page() not registered: ' + relJs)
  const page = Object.assign({}, def)
  page.data = JSON.parse(JSON.stringify(def.data || {}))
  page.setData = (o) => { Object.assign(page.data, o) }
  page._calls = calls
  return { page, calls, envResolveOk }
}

function hasLoopbackInCode(mpDir) {
  const hits = []
  const LOOP_RX = /https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?/
  const walk = (d) => {
    for (const f of fs.readdirSync(d)) {
      const fp = path.join(d, f)
      const st = fs.statSync(fp)
      if (st.isDirectory()) { if (f !== 'assets' && f !== 'node_modules' && f !== 'common') walk(fp); continue }
      if (!/\.(js|wxml|json|wxss)$/.test(f)) continue
      const rel = path.relative(mpDir, fp).replace(/\\/g, '/')
      if (rel === 'env.js' || rel === 'env.json') continue
      const lines = fs.readFileSync(fp, 'utf8').split('\n')
      for (const line of lines) {
        const t = line.trim()
        if (!t || t.startsWith('//') || t.startsWith('*') || t.startsWith('/*') || t.startsWith('<!--')) continue
        if (!LOOP_RX.test(t)) continue
        // 允许：离线模式的"校验规则"（转义正则 / 白名单校验表达式），不是可请求的真实端点
        if (t.includes('127\\\\.0\\\\.0\\\\.1') || t.includes("p.host === '127.0.0.1'") || t.includes("p.host === 'localhost'")) continue
        hits.push(rel + ': ' + t.slice(0, 100))
        break
      }
    }
  }
  walk(mpDir)
  return hits
}

// ---- A. 离线版行为（与 V19 一致，但全部来自 env.js） ----
{
  const { page: ext, envResolveOk } = instantiate(MP, 'pkg-tool/extract/extract', envOffline, {})
  ext.onLoad({})
  rec('offline', 'extract 页面 require 路径解析到 miniprogram/env.js', envResolveOk)
  rec('offline', 'extract h5Url 来自配置', ext.data.h5Url === 'http://127.0.0.1:5180/extract.html?mode=link' && ext.data.blocked === false, ext.data.h5Url)

  const { page: ord } = instantiate(MP, 'pkg-mine/order/order', envOffline, {})
  ord.onLoad({})
  rec('offline', 'order h5Url 来自配置', ord.data.h5Url === 'http://127.0.0.1:5180/order.html' && ord.data.blocked === false, ord.data.h5Url)

  const { page: integ } = instantiate(MP, 'pkg-audition/integrated/integrated', envOffline, {})
  integ.onLoad({})
  rec('offline', 'integrated 默认 local-dev', integ.data.mode === 'local-dev' && integ.data.h5Url === 'http://127.0.0.1:5180/' && integ.data.blocked === false, { mode: integ.data.mode, url: integ.data.h5Url })
  integ.setData({ h5Url: '', mode: '', blocked: false, blockedReason: '' })
  integ.onLoad({ url: 'https://evil.example.com/' })
  rec('offline', 'integrated 拒绝任意外部 https URL', integ.data.mode === 'blocked' && integ.data.blocked === true && integ.data.h5Url === '' && /拒绝/.test(integ.data.blockedReason), integ.data.blockedReason)
  integ.onLoad({ url: 'http://localhost:5180/' })
  rec('offline', 'integrated 允许环回 localhost', integ.data.mode === 'local-dev' && integ.data.h5Url === 'http://localhost:5180/')

  const { page: wal } = instantiate(MP, 'pkg-mine/wallet/wallet', envOffline, {})
  wal.onLoad({})
  rec('offline', 'wallet API 来自配置', wal._calls.length === 1 && wal._calls[0].url === 'http://127.0.0.1:5195/api/wallet', wal._calls)

  const { page: vip } = instantiate(MP, 'pkg-mine/recharge-vip/recharge-vip', envOffline, {})
  vip.onLoad({ state: 'vip-center' })
  rec('offline', 'recharge-vip API 来自配置', vip._calls.length === 1 && vip._calls[0].url === 'http://127.0.0.1:5195/api/vip/plans', vip._calls)

  const { page: wm } = instantiate(MP, 'pkg-tool/watermark/watermark', envOffline, {})
  wm.onLoad({})
  wm.setData({ url: 'https://example.com/video/1001' })
  wm.onParse()
  rec('offline', 'watermark API 来自配置', wm._calls.length === 1 && wm._calls[0].url === 'http://127.0.0.1:5195/api/video/parse', wm._calls)

  const { page: mine } = instantiate(MP, 'pkg-mine/mine-new/mine-new', envOffline, {})
  mine.onLoad({ state: 'cdk-exchange' })
  mine.setData({ q: 'TEST-CDKO-0001' })
  mine.onCdkRedeem()
  rec('offline', 'mine-new CDK API 来自配置', mine._calls.length === 1 && mine._calls[0].url === 'http://127.0.0.1:5195/api/cdk/redeem', mine._calls)

  const { page: shop } = instantiate(MP, 'pkg-shop-store/voice-shop-store/voice-shop-store', envOffline, {})
  shop.onLoad({ state: 'tab-sound' })
  shop.onSearchBusiness({ detail: { value: '魔云熙' } })
  rec('offline', 'voice-shop-store 搜索 API 来自配置', shop._calls.length === 1 && shop._calls[0].url.startsWith('http://127.0.0.1:5195/api/voice/search?q='), shop._calls)

  const hits = hasLoopbackInCode(MP)
  rec('offline', '包内业务代码无硬编码环回端点（仅 env.js/校验逻辑）', hits.length === 0, hits)
}

// ---- B1. 未配置（受阻模式） ----
{
  const reason = envBlocked.blockedReason
  const { page: ext } = instantiate(VAR_BLOCKED, 'pkg-tool/extract/extract', envBlocked, {})
  ext.onLoad({})
  rec('blocked', 'extract 显示受阻提示，不加载 web-view', ext.data.blocked === true && ext.data.h5Url === '' && ext.data.blockedReason === reason, ext.data.blockedReason.slice(0, 40))
  const { page: ord } = instantiate(VAR_BLOCKED, 'pkg-mine/order/order', envBlocked, {})
  ord.onLoad({})
  rec('blocked', 'order 显示受阻提示，不加载 web-view', ord.data.blocked === true && ord.data.h5Url === '' && ord.data.blockedReason === reason)
  const { page: integ } = instantiate(VAR_BLOCKED, 'pkg-audition/integrated/integrated', envBlocked, {})
  integ.onLoad({})
  rec('blocked', 'integrated 默认 blocked', integ.data.mode === 'blocked' && integ.data.blocked === true && integ.data.h5Url === '' && integ.data.blockedReason === reason)
  integ.onLoad({ url: 'https://h5-test.example.com/' })
  rec('blocked', 'integrated 未配置时拒绝任何 https URL', integ.data.mode === 'blocked' && integ.data.h5Url === '')
  const { page: wal } = instantiate(VAR_BLOCKED, 'pkg-mine/wallet/wallet', envBlocked, {})
  wal.onLoad({})
  rec('blocked', 'wallet 给出受阻提示且不发请求', wal.data.error === reason && wal.data.loading === false && wal._calls.length === 0, { err: (wal.data.error || '').slice(0, 30), calls: wal._calls.length })
  const { page: vip } = instantiate(VAR_BLOCKED, 'pkg-mine/recharge-vip/recharge-vip', envBlocked, {})
  vip.onLoad({ state: 'vip-center' })
  rec('blocked', 'recharge-vip 给出受阻提示且不发请求', vip.data.error === reason && vip._calls.length === 0)
  const { page: wm } = instantiate(VAR_BLOCKED, 'pkg-tool/watermark/watermark', envBlocked, {})
  wm.onLoad({})
  wm.setData({ url: 'https://example.com/video/1001' })
  wm.onParse()
  rec('blocked', 'watermark 给出受阻提示且不发请求', wm.data.error === reason && wm._calls.length === 0)
  const { page: mine } = instantiate(VAR_BLOCKED, 'pkg-mine/mine-new/mine-new', envBlocked, {})
  mine.onLoad({ state: 'cdk-exchange' })
  mine.setData({ q: 'TEST-CDKO-0001' })
  mine.onCdkRedeem()
  rec('blocked', 'mine-new CDK 给出受阻提示且不发请求', mine.data.cdkErr === reason && mine._calls.length === 0)
  const { page: shop } = instantiate(VAR_BLOCKED, 'pkg-shop-store/voice-shop-store/voice-shop-store', envBlocked, {})
  shop.onLoad({ state: 'tab-sound' })
  shop.onSearchBusiness({ detail: { value: '魔云熙' } })
  rec('blocked', 'voice-shop-store 搜索给出受阻提示且不发请求', shop.data.searchError === reason && shop._calls.length === 0)
  const hits = hasLoopbackInCode(VAR_BLOCKED)
  rec('blocked', '受阻版包内无任何环回地址', hits.length === 0, hits)
}

// ---- B2. 已配置（白名单 HTTPS 测试域名） ----
{
  const { page: ext } = instantiate(VAR_CONF, 'pkg-tool/extract/extract', envConf, {})
  ext.onLoad({})
  rec('configured', 'extract 使用 HTTPS 业务域名', ext.data.h5Url === 'https://h5-test.example.com/extract.html?mode=link' && ext.data.blocked === false, ext.data.h5Url)
  const { page: ord } = instantiate(VAR_CONF, 'pkg-mine/order/order', envConf, {})
  ord.onLoad({ view: 'invoices' })
  rec('configured', 'order 使用 HTTPS 业务域名', ord.data.h5Url === 'https://h5-test.example.com/order.html?view=invoices' && ord.data.blocked === false, ord.data.h5Url)
  const { page: integ } = instantiate(VAR_CONF, 'pkg-audition/integrated/integrated', envConf, {})
  integ.onLoad({})
  rec('configured', 'integrated 默认 configured', integ.data.mode === 'configured' && integ.data.h5Url === 'https://h5-test.example.com/' && integ.data.blocked === false)
  integ.onLoad({ url: 'https://h5-test.example.com/sub/path' })
  rec('configured', 'integrated 白名单内 https URL 允许', integ.data.mode === 'configured' && integ.data.h5Url === 'https://h5-test.example.com/sub/path')
  integ.onLoad({ url: 'https://evil.example.com/' })
  rec('configured', 'integrated 白名单外域名被拒绝', integ.data.mode === 'blocked' && integ.data.blocked === true && integ.data.h5Url === '' && /白名单/.test(integ.data.blockedReason))
  integ.onLoad({ url: 'http://h5-test.example.com/' })
  rec('configured', 'integrated 非 HTTPS 被拒绝', integ.data.mode === 'blocked' && integ.data.blocked === true && integ.data.h5Url === '')
  const { page: wal } = instantiate(VAR_CONF, 'pkg-mine/wallet/wallet', envConf, {})
  wal.onLoad({})
  rec('configured', 'wallet 请求 HTTPS 测试 API', wal._calls.length === 1 && wal._calls[0].url === 'https://api-test.example.com/api/wallet', wal._calls)
  const { page: mine } = instantiate(VAR_CONF, 'pkg-mine/mine-new/mine-new', envConf, {})
  mine.onLoad({ state: 'cdk-exchange' })
  mine.setData({ q: 'TEST-CDKO-0001' })
  mine.onCdkRedeem()
  rec('configured', 'mine-new CDK 请求 HTTPS 测试 API', mine._calls.length === 1 && mine._calls[0].url === 'https://api-test.example.com/api/cdk/redeem', mine._calls)
  const { page: wm } = instantiate(VAR_CONF, 'pkg-tool/watermark/watermark', envConf, {})
  wm.onLoad({})
  wm.setData({ url: 'https://example.com/video/1001' })
  wm.onParse()
  rec('configured', 'watermark 请求 HTTPS 测试 API', wm._calls.length === 1 && wm._calls[0].url === 'https://api-test.example.com/api/video/parse')
  const { page: shop } = instantiate(VAR_CONF, 'pkg-shop-store/voice-shop-store/voice-shop-store', envConf, {})
  shop.onLoad({ state: 'tab-sound' })
  shop.onSearchBusiness({ detail: { value: '魔云熙' } })
  rec('configured', 'voice-shop-store 搜索请求 HTTPS 测试 API', shop._calls.length === 1 && shop._calls[0].url.startsWith('https://api-test.example.com/api/voice/search?q='))
  const { page: vip } = instantiate(VAR_CONF, 'pkg-mine/recharge-vip/recharge-vip', envConf, {})
  vip.onLoad({ state: 'vip-center' })
  rec('configured', 'recharge-vip 请求 HTTPS 测试 API', vip._calls.length === 1 && vip._calls[0].url === 'https://api-test.example.com/api/vip/plans')
  const hits = hasLoopbackInCode(VAR_CONF)
  rec('configured', '测试版包内无任何环回地址', hits.length === 0, hits)
}

/* ------------------------------------------------------------------ */
/* 3. build_env 拒绝规则                                                */
/* ------------------------------------------------------------------ */
{
  const cases = [
    ['offline 使用 https 地址被拒绝', { mode: 'offline', apiBase: 'https://api-test.example.com', webviewBase: 'http://127.0.0.1:5180', allowedHosts: ['127.0.0.1'] }, 1],
    ['device-test 生产域名 apiBase 被拒绝', { mode: 'device-test', apiBase: 'https://api.moyin.com', webviewBase: 'https://h5-test.example.com', allowedHosts: ['api.moyin.com', 'h5-test.example.com'] }, 1],
    ['device-test 生产域名子域被拒绝', { mode: 'device-test', apiBase: 'https://api-test.mobvoi.com', webviewBase: 'https://h5-test.example.com', allowedHosts: ['api-test.mobvoi.com', 'h5-test.example.com'] }, 1],
    ['device-test http 地址被拒绝', { mode: 'device-test', apiBase: 'http://api-test.example.com', webviewBase: 'https://h5-test.example.com', allowedHosts: ['api-test.example.com', 'h5-test.example.com'] }, 1],
    ['device-test 主机不在 allowedHosts 被拒绝', { mode: 'device-test', apiBase: 'https://api-test.example.com', webviewBase: 'https://h5-test.example.com', allowedHosts: ['h5-test.example.com'] }, 1],
    ['device-test 仅配置 apiBase 被拒绝', { mode: 'device-test', apiBase: 'https://api-test.example.com', webviewBase: '', allowedHosts: ['api-test.example.com'] }, 1],
    ['device-test 未配置域名且白名单为空：合法但受阻（不放行）', { mode: 'device-test', apiBase: '', webviewBase: '', allowedHosts: [] }, 3],
    ['device-test production=true 被拒绝', { mode: 'device-test', apiBase: 'https://api-test.example.com', webviewBase: 'https://h5-test.example.com', allowedHosts: ['api-test.example.com', 'h5-test.example.com'], production: true }, 1],
    ['device-test assetBase 非 https 被拒绝', { mode: 'device-test', apiBase: 'https://api-test.example.com', webviewBase: 'https://h5-test.example.com', assetBase: 'http://h5-test.example.com', allowedHosts: ['api-test.example.com', 'h5-test.example.com'] }, 1],
    ['未知 mode 被拒绝', { mode: 'production', apiBase: '', webviewBase: '' }, 1],
    ['device-test 仓库默认文件：合法但未配置（受阻）', null, 3],
    ['offline 仓库默认文件：合法可用', null, 0],
    ['device-test 验证用配置：合法可用', configuredEnvCfg, 0],
  ]
  let i = 0
  for (const [name, cfg, expectCode] of cases) {
    i++
    const args = ['tools/build_env.py', '--check']
    if (cfg) {
      const p = path.join(VAR, `env-case-${i}.json`)
      fs.writeFileSync(p, JSON.stringify(cfg))
      args.push('--env-file', p)
    } else {
      args.push('--env', expectCode === 0 ? 'offline' : 'device-test')
    }
    const r = runPython(args, { APP_ENV_FILE: '' })
    rec('validation', name, r.code === expectCode, `exit=${r.code} expect=${expectCode} ` + (r.out.split('\n').find((l) => /非法|受阻|OK/.test(l)) || '').slice(0, 100))
  }
}

/* ------------------------------------------------------------------ */
/* 4. H5 api.js 三环境单元测试（复制模块到临时目录，不改动工作区产物）       */
/* ------------------------------------------------------------------ */
{
  const apiSrc = fs.readFileSync(path.join(ROOT, 'h5', 'src', 'modules', 'api.js'), 'utf8')
  const mk = (name, env) => {
    const d = path.join(VAR, 'h5-' + name, 'modules')
    fs.mkdirSync(d, { recursive: true })
    fs.writeFileSync(path.join(d, 'api.js'), apiSrc)
    fs.writeFileSync(path.join(d, 'env.generated.js'), 'const env = ' + JSON.stringify(env) + ';\nexport default env;\n')
    return import(pathToFileURL(path.join(d, 'api.js')).href)
  }
  const modOff = await mk('offline', { ...envOffline })
  rec('h5', 'offline resolveApiBase 默认环回', modOff.resolveApiBase('') === 'http://127.0.0.1:5195')
  rec('h5', 'offline ?api= 外部地址回退本地 Mock', modOff.resolveApiBase('?api=https://evil.example.com') === 'http://127.0.0.1:5195')
  rec('h5', 'offline ?api= 环回地址允许（V18/V19 行为）', modOff.resolveApiBase('?api=http://127.0.0.1:6000') === 'http://127.0.0.1:6000')
  rec('h5', 'offline isAllowedBase 校验', modOff.isAllowedBase('http://127.0.0.1:5195') === true && modOff.isAllowedBase('https://evil.example.com') === false)

  const modBlocked = await mk('blocked', { ...envBlocked })
  rec('h5', 'blocked resolveApiBase 返回空', modBlocked.resolveApiBase('') === '' && modBlocked.resolveApiBase('?api=http://127.0.0.1:5195') === '')
  let blockedErr = null
  try { await modBlocked.apiRequest('GET', '/api/wallet') } catch (e) { blockedErr = e }
  rec('h5', 'blocked apiRequest 抛明确受阻错误（不发 fetch）', !!blockedErr && blockedErr.code === 'ENV_BLOCKED' && blockedErr.message === envBlocked.blockedReason, blockedErr && blockedErr.message.slice(0, 40))

  const modConf = await mk('configured', { ...envConf })
  rec('h5', 'configured resolveApiBase 使用 HTTPS 配置', modConf.resolveApiBase('') === 'https://api-test.example.com')
  rec('h5', 'configured ?api= 参数被忽略', modConf.resolveApiBase('?api=https://evil.example.com') === 'https://api-test.example.com' && modConf.resolveApiBase('?api=http://127.0.0.1:5195') === 'https://api-test.example.com')
  rec('h5', 'configured isAllowedBase 白名单 + https 校验', modConf.isAllowedBase('https://api-test.example.com') === true && modConf.isAllowedBase('http://api-test.example.com') === false && modConf.isAllowedBase('https://evil.example.com') === false)
  let badBaseErr = null
  try { await modConf.apiRequest('GET', '/api/x', { base: 'https://evil.example.com' }) } catch (e) { badBaseErr = e }
  rec('h5', 'configured 白名单外 base 被拒绝', !!badBaseErr && badBaseErr.code === 'ENV_BLOCKED', badBaseErr && badBaseErr.message)
}

const failed = results.filter((r) => !r.ok)
const summary = {
  at: new Date().toISOString(),
  total: results.length,
  passed: results.length - failed.length,
  failed: failed.length,
  verdict: failed.length === 0 ? 'PASS' : 'FAIL',
  results,
}
fs.writeFileSync(path.join(HERE, 'report', 'env_runtime.json'), JSON.stringify(summary, null, 2))
console.log(`\n== env_runtime: ${summary.passed}/${summary.total} passed, verdict=${summary.verdict} ==`)
if (failed.length) { console.log('FAILED:', failed.map((f) => f.name).join(' | ')); process.exit(1) }
