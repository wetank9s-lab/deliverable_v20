// 垫片静态服务：并发安全（Node http + 流式读取），替代 python -m http.server
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), process.argv[2] || 'mp_harness')
const PORT = Number(process.argv[3] || 5192)
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.otf': 'font/otf',
  '.ttf': 'font/ttf',
}

http
  .createServer((req, res) => {
    const u = decodeURIComponent(req.url.split('?')[0])
    const fp = path.join(ROOT, u === '/' ? '/default.html' : u)
    if (!fp.startsWith(ROOT)) {
      res.writeHead(403).end()
      return
    }
    fs.stat(fp, (err, st) => {
      if (err || !st.isFile()) {
        res.writeHead(404, { 'content-type': 'text/plain' }).end('not found')
        return
      }
      res.writeHead(200, {
        'content-type': MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream',
        'content-length': st.size,
        'cache-control': 'no-store',
      })
      fs.createReadStream(fp).pipe(res)
    })
  })
  .listen(PORT, '127.0.0.1', () => console.log('serve', ROOT, '->', PORT))
