// 重建工程入口（V20）：全部已采集页面 + 自建功能页，见 app.json 的 pages / subpackages
// 环境地址统一来自 env.js（tools/build_env.py 生成），不在业务代码中硬编码主机
const env = require('./env.js')
App({ globalData: { rebuilt: 'v20', appVersion: '416', mockBase: env.apiBase, webviewBase: env.webviewBase, envMode: env.mode, envConfigured: env.configured } })
