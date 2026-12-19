/*
 * V17 离线 Mock 接口层（本地隔离，绝不向生产转发）。
 *
 * 组成：
 *   1) 既有快照 fixtures：GET/POST <path> 与 manifest.json fixtures key 完全匹配时返回脱敏响应体；
 *   2) V17 本地业务 Mock 服务（/api/*）：读取 services.json 的匿名测试数据，
 *      支持提取/上传/历史/视频解析/钱包/会员/消费记录/CDK/声音搜索与详情；
 *   3) 未匹配请求：404 { error:'MOCK_MISS', forwarded:false } 并写入 mock_miss.jsonl；
 *      任何情况下都不 createConnection/不 fetch 外部地址。
 *
 * 用法：node mock/mock_server.mjs [port]   （默认 5195，仅监听 127.0.0.1）
 */
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PORT = Number(process.argv[2] || 5195)
const manifest = JSON.parse(fs.readFileSync(path.join(HERE, 'manifest.json'), 'utf8'))
const services = JSON.parse(fs.readFileSync(path.join(HERE, 'services.json'), 'utf8'))
const MISS = path.join(HERE, 'mock_miss.jsonl')
const CALLS = path.join(HERE, 'mock_calls.jsonl')

const S = services

function send(res, code, body) {
  res.statusCode = code
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(body))
}

function readBody(req) {
  return new Promise((resolve) => {
    let raw = ''
    req.on('data', (c) => { raw += c; if (raw.length > 2_000_000) req.destroy() })
    req.on('end', () => {
      if (!raw) return resolve({})
      try { resolve(JSON.parse(raw)) } catch { resolve({ __raw: raw }) }
    })
    req.on('error', () => resolve({}))
  })
}

function isHttpUrl(u) {
  return typeof u === 'string' && /^https?:\/\/[^\s/]+\.?[^\s]*$/i.test(u.trim())
}

/** V17 本地业务服务路由。返回 [status, payload] 或 null（未匹配）。 */
async function handleService(method, url, body) {
  const p = url.pathname
  const q = url.searchParams
  const simulate = q.get('simulate') || body.simulate || ''

  if (method === 'GET' && p === '/api/health') {
    // V19：明确声明 Mock 能力边界——不解析媒体字节、不做真实提取/开票（仅本地演示）
    return [200, {
      ok: true, mode: 'offline-mock', version: 'v19', production: false,
      capabilities: { mediaParsing: false, durationValidation: 'request-field-only', extraction: 'mock-local', invoicing: 'mock-only' },
    }]
  }

  // ---- 文案提取（链接 / 文件 / 历史）----
  if (method === 'POST' && p === '/api/extract/link') {
    const u = String(body.url || '').trim()
    if (simulate === 'error') return [500, { code: 'MOCK_ERROR', message: '模拟服务异常，请重试' }]
    if (!u) return [422, { code: 'INVALID_URL', message: '请输入需要提取的链接' }]
    if (!isHttpUrl(u)) return [422, { code: 'INVALID_URL', message: '链接格式不正确（需 http/https 开头）' }]
    if (/unsupported|\.exe($|\?)/i.test(u)) return [422, { code: 'UNSUPPORTED_LINK', message: '暂不支持该平台的链接' }]
    return [200, { ...S.extractLink, requestUrl: u.slice(0, 120) }]
  }
  if (method === 'POST' && p === '/api/extract/file') {
    const name = String(body.fileName || '').trim()
    if (simulate === 'error') return [500, { code: 'MOCK_ERROR', message: '模拟上传服务异常' }]
    if (!name) return [422, { code: 'NO_FILE', message: '请选择需要提取的文件' }]
    // V18 产品规则（参考截图）：仅支持 MP4 文件，文件时长限 20 分钟以内。
    // V19 边界说明：此处只按扩展名 + 请求 JSON 里的 durationSec 字段校验，不接收也不解析媒体字节；
    // 真实媒体的时长由客户端浏览器 <video> 元数据解码得到（见 FileExtractView），生产环境应由服务端真实解析文件。
    const V_FIELD = { mediaParsed: false, durationSource: 'request-field' }
    if (!/\.mp4$/i.test(name)) return [415, { code: 'UNSUPPORTED_FILE', message: '仅支持 MP4 格式文件（时长限 20 分钟以内）', validation: V_FIELD }]
    const dur = Number(body.durationSec)
    if (Number.isFinite(dur) && dur > 1200) return [422, { code: 'DURATION_EXCEEDED', message: '文件时长超过 20 分钟（上限 20:00），请裁剪后重试', validation: V_FIELD }]
    return [200, { ...S.extractFile, fileName: name, size: Number(body.size) || 0, durationSec: Number.isFinite(dur) && dur > 0 ? Math.round(dur) : S.extractFile.durationSec, validation: V_FIELD }]
  }
  if (method === 'GET' && p === '/api/extract/history') {
    if (simulate === 'error') return [500, { code: 'MOCK_ERROR', message: '模拟历史服务异常' }]
    if (q.get('empty') === '1') return [200, { items: [], total: 0, empty: true }]
    return [200, { items: S.extractHistory, total: S.extractHistory.length, empty: false }]
  }

  // ---- 一键解析视频 ----
  if (method === 'POST' && p === '/api/video/parse') {
    const u = String(body.url || '').trim()
    if (simulate === 'error') return [500, { code: 'MOCK_ERROR', message: '模拟解析服务异常，请稍后重试' }]
    if (!u) return [422, { code: 'INVALID_URL', message: '请输入视频或图集链接' }]
    if (!isHttpUrl(u)) return [422, { code: 'INVALID_URL', message: '链接格式不正确（需 http/https 开头）' }]
    if (/private|pay|vip-only/i.test(u)) return [403, { code: 'PARSE_BLOCKED', message: '该内容受权限或付费限制，离线重建不尝试绕过' }]
    return [200, { ...S.videoParse, requestUrl: u.slice(0, 120) }]
  }

  // ---- 钱包 / 会员 / 消费记录 / CDK ----
  if (method === 'GET' && p === '/api/wallet') {
    if (simulate === 'error') return [500, { code: 'MOCK_ERROR', message: '模拟钱包服务异常' }]
    return [200, S.wallet]
  }
  if (method === 'GET' && p === '/api/vip/plans') {
    if (simulate === 'error') return [500, { code: 'MOCK_ERROR', message: '模拟会员服务异常' }]
    return [200, S.vip]
  }
  if (method === 'GET' && p === '/api/order/list') {
    if (simulate === 'error') return [500, { code: 'MOCK_ERROR', message: '模拟消费记录服务异常' }]
    // V18：支持按开票状态(invoice=invoiceable|invoiced|other)与月份(month=YYYY-MM)筛选；原 type 筛选保持兼容
    const type = q.get('type') || 'all'
    const invoice = q.get('invoice') || 'all'
    const month = q.get('month') || ''
    let items = S.orders
    if (type !== 'all') items = items.filter((o) => o.type === type)
    if (invoice !== 'all') items = items.filter((o) => o.invoiceStatus === invoice)
    if (/^\d{4}-\d{2}$/.test(month)) items = items.filter((o) => String(o.createdAt || '').slice(0, 7) === month)
    return [200, { type, invoice, month, items, total: items.length, empty: items.length === 0 }]
  }
  if (method === 'POST' && p === '/api/cdk/redeem') {
    const code = String(body.code || '').trim().toUpperCase()
    if (simulate === 'error') return [500, { code: 'MOCK_ERROR', message: '模拟兑换服务异常' }]
    if (!code) return [422, { code: 'CDK_EMPTY', message: '请输入 CDK 兑换码' }]
    if (S.cdk.codes[code]) return [200, { ok: true, ...S.cdk.codes[code] }]
    if (code === 'TEST-CDKO-0000') return [409, { code: 'CDK_USED', message: '该兑换码已被使用（模拟）' }]
    return [422, { code: 'CDK_INVALID', message: '兑换码无效（离线 Mock 可用测试码 TEST-CDKO-0001）' }]
  }

  // ---- 发音人搜索与详情 ----
  if (method === 'GET' && p === '/api/voice/search') {
    if (simulate === 'error') return [500, { code: 'MOCK_ERROR', message: '模拟搜索服务异常' }]
    const kw = String(q.get('q') || '').trim().toLowerCase()
    const items = !kw ? S.speakers : S.speakers.filter((s) =>
      s.name.toLowerCase().includes(kw) || (s.tags || []).some((t) => t.toLowerCase().includes(kw)))
    return [200, { q: kw, items, total: items.length, empty: items.length === 0 }]
  }
  if (method === 'GET' && p === '/api/voice/detail') {
    if (simulate === 'error') return [500, { code: 'MOCK_ERROR', message: '模拟详情服务异常' }]
    const id = String(q.get('id') || '')
    const found = S.speakers.find((s) => s.id === id)
    if (!found) return [404, { code: 'SPEAKER_NOT_FOUND', message: '发音人不存在' }]
    return [200, { ...S.voiceDetail, ...found }]
  }

  if (p.startsWith('/api/')) {
    return [404, { error: 'MOCK_UNIMPLEMENTED', path: p, hint: '该接口未在离线 Mock 中实现，未转发生产', production: false }]
  }
  return null
}

const server = http.createServer(async (req, res) => {
  // CORS：允许本地 H5(5180)/开发者工具访问本机 Mock
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  if ((req.method || '').toUpperCase() === 'OPTIONS') { res.statusCode = 204; res.end(); return }

  const method = (req.method || 'GET').toUpperCase()
  const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`)
  const key = `${method} ${url.pathname}`
  try {
    const body = method === 'GET' ? {} : await readBody(req)
    const svc = await handleService(method, url, body)
    if (svc) {
      fs.appendFileSync(CALLS, JSON.stringify({ at: new Date().toISOString(), key: req.url, status: svc[0] }) + '\n')
      return send(res, svc[0], svc[1])
    }
    // 既有脱敏快照 fixtures（精确 key 匹配）
    const fx = manifest.fixtures[key]
    if (fx) {
      const payload = JSON.parse(fs.readFileSync(path.join(HERE, fx.file), 'utf8'))
      fs.appendFileSync(CALLS, JSON.stringify({ at: new Date().toISOString(), key, status: 200, source: 'fixture' }) + '\n')
      return send(res, 200, payload.fixture)
    }
    const line = JSON.stringify({ at: new Date().toISOString(), key, ip: req.socket.remoteAddress })
    fs.appendFileSync(MISS, line + '\n')
    return send(res, 404, { error: 'MOCK_MISS', key, forwarded: false, hint: '未匹配 Mock，请求未转发生产' })
  } catch (e) {
    return send(res, 500, { error: 'MOCK_INTERNAL', message: String((e && e.message) || e) })
  }
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`mock api listening on http://127.0.0.1:${PORT}  (fixtures=${Object.keys(manifest.fixtures).length}, localServices=v17, production=false)`)
})
