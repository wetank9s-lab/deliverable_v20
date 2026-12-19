import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'node:path'
import fs from 'node:fs'

// V20：静态资源地址（assetBase）与运行环境来自集中环境配置 env/<APP_ENV>.json（与 tools/build_env.py 同一份）。
// offline（默认）：base './'（相对路径，可部署在任意子目录）；device-test 若配置了 assetBase（HTTPS 静态资源地址），
// 构建产物中的 JS/CSS/静态资源统一指向该地址。
const envName = process.env.APP_ENV || process.env.MINIPROGRAM_ENV || 'offline'
let envCfg = {}
try {
  envCfg = JSON.parse(fs.readFileSync(resolve(__dirname, '..', 'env', envName + '.json'), 'utf8'))
} catch (e) {
  envCfg = {}
}
const assetBase = String(envCfg.assetBase || '').trim()
const base = assetBase ? assetBase.replace(/\/+$/, '') + '/' : './'

export default defineConfig({
  plugins: [vue()],
  base,
  server: {
    host: '127.0.0.1',
    port: Number(process.env.H5_PORT || 5180),
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    assetsInlineLimit: 0,
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        extract: resolve(__dirname, 'extract.html'),
        order: resolve(__dirname, 'order.html'),
      },
    },
  },
})
