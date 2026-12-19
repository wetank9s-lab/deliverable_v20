/*
 * V20：原生验收脚本共享依赖解析（可移植；不依赖原电脑 D 盘固定路径）。
 * 依赖解析顺序：项目内 node_modules → 环境变量 → 常见安装位置。
 * 环境变量：WX_DEVTOOLS_CLI（微信开发者工具 cli 路径）、MINIPROGRAM_AUTOMATOR（可选）。
 */
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..', '..')

function firstExisting(cands) {
  for (const c of cands) { if (c && fs.existsSync(c)) return c }
  return null
}

function resolveModule(name) {
  try { return require(name) } catch (e) { /* fallthrough */ }
  const hit = firstExisting([
    name === 'miniprogram-automator' ? process.env.MINIPROGRAM_AUTOMATOR : null,
    path.join(ROOT, 'verification', 'node_modules', name),
    path.join(ROOT, 'node_modules', name),
  ])
  if (hit) return require(hit)
  throw new Error('缺少依赖 ' + name + '：请在 verification 目录执行 npm install（或设置 MINIPROGRAM_AUTOMATOR / 全局安装）')
}

const CLI = process.env.WX_DEVTOOLS_CLI || firstExisting([
  'C:/Program Files (x86)/Tencent/微信web开发者工具/cli.bat',
  'D:/Program Files (x86)/Tencent/微信web开发者工具/cli.bat',
  'C:/Program Files/Tencent/微信web开发者工具/cli.bat',
  '/Applications/wechatwebdevtools.app/Contents/MacOS/cli',
]) || 'C:/Program Files (x86)/Tencent/微信web开发者工具/cli.bat'

module.exports = {
  ROOT,
  MP: path.join(ROOT, process.env.MP_DIR || 'miniprogram'),
  SHOTS: path.join(ROOT, 'verification', 'shots'),
  REP: path.join(ROOT, 'verification', 'report'),
  CLI,
  automator: resolveModule('miniprogram-automator'),
  PNG: resolveModule('pngjs').PNG,
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
}
