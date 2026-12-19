// V20 集中环境配置客户端：
//   env.generated.js 由 tools/build_env.py 从 env/<name>.json 生成（offline=本地离线版 / device-test=合法真机测试版）。
//   offline     → 只允许环回 http（127.0.0.1 / localhost），?api= 仅可指向环回地址；
//   device-test → 只允许 env.apiBase 且必须为 HTTPS + allowedHosts 白名单内的主机，?api= 参数被忽略；
//   未配置（受阻模式）→ 抛出明确的受阻提示，静默回退到任何其他地址被禁止。
import env from './env.generated.js'

export const H5_ENV = env
export const LOCAL_MOCK_BASE = env.apiBase || ''

const LOOPBACK_RE = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i

function isLoopback(raw) {
  return LOOPBACK_RE.test(raw)
}

/** 当前环境是否允许访问该 API 基地址（白名单 + 协议校验）。 */
export function isAllowedBase(raw) {
  const url = String(raw || '').replace(/\/+$/, '')
  if (!url) return false
  if (env.offline) return /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(url)
  if (!env.configured) return false
  if (!/^https:\/\//i.test(url)) return false
  const m = /^https:\/\/([^/:?#]+)(?::\d+)?$/i.exec(url)
  if (!m) return false
  const allow = (env.allowedHosts || []).map((h) => String(h).toLowerCase())
  return allow.includes(m[1].toLowerCase())
}

/**
 * 解析 API 基地址。
 * offline：允许 ?api= 指向环回地址（测试用），其他外部地址静默回退到本机 Mock（V19 行为保持）；
 * device-test：忽略 ?api=，只返回集中配置且通过白名单校验的地址；未配置返回 ''。
 */
export function resolveApiBase(search = (typeof location !== 'undefined' ? location.search : '')) {
  const def = String(env.apiBase || '').replace(/\/+$/, '')
  if (env.offline) {
    const q = new URLSearchParams(search)
    const raw = String(q.get('api') || def).replace(/\/+$/, '')
    if (!isLoopback(raw)) return def
    return raw
  }
  return isAllowedBase(def) ? def : ''
}

function blockedError(reason) {
  const err = new Error(reason || '受阻：当前环境未配置可用的测试 API 地址')
  err.code = 'ENV_BLOCKED'
  return err
}

export async function apiRequest(method, path, { body, timeoutMs = 8000, base } = {}) {
  const apiBase = base !== undefined ? String(base || '').replace(/\/+$/, '') : resolveApiBase()
  if (!env.configured) throw blockedError(env.blockedReason)
  if (!apiBase || !isAllowedBase(apiBase)) {
    throw blockedError('受阻：API 地址不在当前环境允许范围内（' + (apiBase || '空') + '）')
  }
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(apiBase + path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    })
    let data = null
    try { data = await res.json() } catch { data = null }
    return { ok: res.ok, status: res.status, data }
  } catch (e) {
    const timeoutMsg = env.offline ? '请求超时，请检查本地 Mock 服务是否启动' : '请求超时，请检查测试 API 是否可用'
    const netMsg = env.offline
      ? '无法连接本地 Mock 服务（请确认 ' + apiBase + ' 已启动）'
      : '无法连接测试 API（' + apiBase + '）'
    const err = new Error(e && e.name === 'AbortError' ? timeoutMsg : netMsg)
    err.code = 'NETWORK_ERROR'
    throw err
  } finally {
    clearTimeout(timer)
  }
}

export function errorText(res, fallback = '操作失败，请重试') {
  if (res && res.data && res.data.message) return res.data.message
  return fallback
}
