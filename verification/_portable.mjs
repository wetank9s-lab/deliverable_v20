// V20：验收脚本共享的可移植路径解析（不依赖任何原电脑固定路径）。
// 环境变量：
//   CHROME_PATH / PLAYWRIGHT_CHROMIUM_EXECUTABLE  指定 Chromium/Chrome 可执行文件
//   LIVE_CAPTURE                                  指定采集证据目录（含 pages/ 与 assets/）
//   H5_URL / MOCK_URL                             指定 H5 开发服务与离线 Mock 地址
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const ROOT = path.resolve(HERE, '..')

export function findChrome() {
  const cands = [process.env.CHROME_PATH, process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE]
  const bases = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'ms-playwright') : '',
    process.env.HOME ? path.join(process.env.HOME, '.cache', 'ms-playwright') : '',
    process.env.HOME ? path.join(process.env.HOME, 'Library', 'Caches', 'ms-playwright') : '',
  ].filter(Boolean)
  for (const base of bases) {
    if (!fs.existsSync(base)) continue
    let dirs = []
    try { dirs = fs.readdirSync(base).filter((x) => /^chromium/.test(x)).sort().reverse() } catch (e) { /* ignore */ }
    for (const d of dirs) {
      for (const rel of [
        'chrome-win64/chrome.exe', 'chrome-win/chrome.exe',
        'chrome-linux/chrome', 'chrome-linux64/chrome',
        'chrome-mac/Chromium.app/Contents/MacOS/Chromium',
        'chrome-mac/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
        'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
      ]) {
        cands.push(path.join(base, d, rel))
      }
    }
  }
  cands.push(
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  )
  return cands.find((p) => p && fs.existsSync(p)) || null
}

export function chromeExe() {
  const e = findChrome()
  if (!e) throw new Error('未找到 Chromium/Chrome：请设置环境变量 CHROME_PATH，或在 verification 目录执行 npx playwright install chromium')
  return e
}

export function findCapture() {
  const cands = [
    process.env.LIVE_CAPTURE,
    path.join(ROOT, 'evidence', 'live_capture'),
    path.join(ROOT, '..', 'evidence', 'live_capture'),
    path.join(ROOT, '..', 'live_capture'),
    path.join(ROOT, '..', '..', 'live_capture'),
  ]
  for (const c of cands) {
    if (c && fs.existsSync(path.join(c, 'pages'))) return path.resolve(c)
  }
  return null
}

export function liveCapture(fwd = true) {
  const c = findCapture()
  if (!c) throw new Error('未找到 live_capture 采集证据：请设置环境变量 LIVE_CAPTURE 或将其放到 <工程>/evidence/live_capture')
  return fwd ? c.replace(/\\/g, '/') : c
}
