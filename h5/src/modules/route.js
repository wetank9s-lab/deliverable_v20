// V18：H5 内部轻量 query 路由（地址栏 query + History API）。
// 每个 H5 业务模块独立打包（extract.html / order.html 各自一份状态），仅用于模块内视图切换与浏览器返回。
import { reactive } from 'vue'

function readQuery() {
  const q = new URLSearchParams(typeof location !== 'undefined' ? location.search : '')
  const out = {}
  for (const [k, v] of q.entries()) out[k] = v
  return out
}

const state = reactive(readQuery())
let bound = false

function sync() {
  const next = readQuery()
  for (const k of Object.keys(state)) delete state[k]
  Object.assign(state, next)
}

/**
 * V19：是否运行在小程序 web-view 内。
 * 判定依据：微信小程序 web-view 的 UA 含 miniProgram，或 jweixin 注入 __wxjs_environment='miniprogram'。
 * 小程序容器已有原生导航栏（标题 + 返回），H5 内部据此隐藏自绘的子页标题栏，避免双层导航。
 */
export function isMiniProgramWebview() {
  if (typeof navigator !== 'undefined' && /miniProgram/i.test(navigator.userAgent || '')) return true
  return typeof window !== 'undefined' && window.__wxjs_environment === 'miniprogram'
}

/** 读取响应式 query 路由（首次调用时监听 popstate / 浏览器返回） */
export function useQueryRoute() {
  if (!bound && typeof window !== 'undefined') {
    bound = true
    window.addEventListener('popstate', sync)
  }
  return state
}

/**
 * 更新 query 并同步响应式路由。
 * replace=true 用于筛选条件（不堆历史）；replace=false 用于页面级跳转（可返回）。
 */
export function navigateQuery(patch, { replace = false } = {}) {
  const q = new URLSearchParams(location.search)
  for (const [k, v] of Object.entries(patch || {})) {
    if (v === null || v === undefined || v === '') q.delete(k)
    else q.set(k, v)
  }
  const qs = q.toString()
  const url = location.pathname + (qs ? '?' + qs : '') + location.hash
  if (replace) history.replaceState(null, '', url)
  else history.pushState(null, '', url)
  sync()
}
