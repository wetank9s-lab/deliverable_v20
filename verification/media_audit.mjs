// V17 P1-3：交付截图审核（PNG 文本块扫描 + 敏感信息正则 + 人工复核联络表）
// 输出：verification/report/media_audit.json、audit_native_contact.png、audit_h5_contact.png
import fs from 'node:fs'
import path from 'node:path'
import { PNG } from 'pngjs'
import crypto from 'node:crypto'

import { ROOT } from './_portable.mjs'
const SHOTS = path.join(ROOT, 'verification', 'shots')
const REP = path.join(ROOT, 'verification', 'report')
const patterns = [
  ['phone', /(?<!\d)1[3-9]\d{9}(?!\d)/g],
  ['maskedPhone', /1\d{2}\*{4}\d{4}/g],
  ['token', /(?:ww_token|access_token|token|jwt|bearer)\s*[=:]\s*[A-Za-z0-9._-]{8,}/gi],
  ['openid', /o[A-Za-z0-9_-]{27}/g],
  ['email', /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g],
  ['idcard', /(?<!\d)\d{17}[\dXx](?!\d)/g],
]

function pngChunks(buf) {
  const out = []
  let off = 8
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off)
    const type = buf.toString('ascii', off + 4, off + 8)
    const data = buf.subarray(off + 8, off + 8 + len)
    out.push({ type, len, data })
    off += 12 + len
    if (type === 'IEND') break
  }
  return out
}

function collectTextChunks(chunks) {
  const texts = []
  for (const c of chunks) {
    if (c.type === 'tEXt' || c.type === 'iTXt' || c.type === 'zTXt') {
      texts.push({ type: c.type, len: c.len, text: c.data.toString('latin1').slice(0, 400) })
    }
  }
  return texts
}

function scanText(text) {
  const hits = []
  for (const [name, rx] of patterns) {
    rx.lastIndex = 0
    const m = text.match(rx)
    if (m) hits.push({ name, samples: m.slice(0, 3).map((x) => x.slice(0, 24)) })
  }
  return hits
}

function makeSheet(files, outFile, cols = 6, tw = 170) {
  const tiles = []
  for (const f of files) {
    const png = PNG.sync.read(fs.readFileSync(f))
    const th = Math.round((png.height * tw) / png.width)
    const tile = new PNG({ width: tw, height: th })
    for (let y = 0; y < th; y++) {
      for (let x = 0; x < tw; x++) {
        const sx = Math.min(png.width - 1, Math.floor((x * png.width) / tw))
        const sy = Math.min(png.height - 1, Math.floor((y * png.height) / th))
        const i = (sy * png.width + sx) * 4
        const k = (y * tw + x) * 4
        tile.data[k] = png.data[i]; tile.data[k + 1] = png.data[i + 1]; tile.data[k + 2] = png.data[i + 2]; tile.data[k + 3] = 255
      }
    }
    tiles.push({ name: path.basename(f), png: tile })
  }
  if (!tiles.length) return { file: null, tiles: 0 }
  const tileH = Math.max(...tiles.map((t) => t.png.height))
  const gap = 8
  const rows = Math.ceil(tiles.length / cols)
  const W = cols * (tw + gap) + gap
  const H = rows * (tileH + gap) + gap
  const sheet = new PNG({ width: W, height: H })
  sheet.data.fill(245)
  for (let i = 3; i < sheet.data.length; i += 4) sheet.data[i] = 255
  tiles.forEach((t, idx) => {
    const cx = gap + (idx % cols) * (tw + gap)
    const cy = gap + Math.floor(idx / cols) * (tileH + gap)
    PNG.bitblt(t.png, sheet, 0, 0, t.png.width, t.png.height, cx, cy)
  })
  const out = path.join(REP, outFile)
  fs.writeFileSync(out, PNG.sync.write(sheet))
  return { file: path.relative(ROOT, out).replace(/\\/g, '/'), width: W, height: H, tiles: tiles.length, names: tiles.map((t) => t.name) }
}

const all = fs.readdirSync(SHOTS).filter((f) => f.endsWith('.png'))
const files = all.map((f) => path.join(SHOTS, f))
const scan = []
for (const f of files) {
  const buf = fs.readFileSync(f)
  let png
  try { png = PNG.sync.read(buf) } catch (e) { scan.push({ file: path.basename(f), error: 'decode failed' }); continue }
  const chunks = pngChunks(buf)
  const texts = collectTextChunks(chunks)
  const raw = buf.toString('latin1')
  const hits = scanText(texts.map((t) => t.text).join('\n'))
  const rawHits = scanText(raw.replace(/[^\x20-\x7e]/g, ' ')).filter((h) => h.name === 'phone' || h.name === 'token' || h.name === 'idcard')
  scan.push({
    file: path.relative(ROOT, f).replace(/\\/g, '/'),
    size: [png.width, png.height],
    bytes: buf.length,
    sha256: crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16),
    textChunks: texts.length,
    textHits: hits,
    binaryTextHits: rawHits,
  })
}

const nativeFiles = files.filter((f) => /^native_.*\.png$/.test(path.basename(f)) && !/^wv18_/.test(path.basename(f)))
const integFiles = files.filter((f) => /^integration_.*\.png$/.test(path.basename(f)))
const h5SvcFiles = files.filter((f) => /^(h5svc_|wv_v18_|wv_v19_).*\.png$/.test(path.basename(f)))
const wv18NativeFiles = files.filter((f) => /^(wv18_native_|wv19_native_).*\.png$/.test(path.basename(f)))
const h5Files = files.filter((f) => /^h5_(?!svc_).*\.png$/.test(path.basename(f)))
const sheetNative = makeSheet([...nativeFiles, ...integFiles, ...wv18NativeFiles], 'audit_native_contact.png', 6, 170)
const sheetH5 = makeSheet([...h5SvcFiles, ...h5Files], 'audit_h5_contact.png', 4, 300)

const bad = scan.filter((s) => (s.textHits && s.textHits.length) || (s.binaryTextHits && s.binaryTextHits.length) || s.error)
const report = {
  at: new Date().toISOString(),
  policy: '交付 PNG 无文本块/敏感串；图片内文字 OCR 不可用 → 以人工复核联络表（audit_*_contact.png）逐张核对可见内容',
  pngTotal: files.length,
  pngWithTextChunks: scan.filter((s) => s.textChunks > 0).length,
  suspects: bad,
  contactSheets: { native: sheetNative, h5: sheetH5 },
  files: scan,
  verdict: bad.length === 0 ? 'PASS_NO_EMBEDDED_TEXT' : 'REVIEW_REQUIRED',
}
fs.writeFileSync(path.join(REP, 'media_audit.json'), JSON.stringify(report, null, 1))
console.log(JSON.stringify({ pngTotal: report.pngTotal, withText: report.pngWithTextChunks, suspects: bad.length, nativeSheet: sheetNative.file, nativeTiles: sheetNative.tiles, h5Sheet: sheetH5.file, h5Tiles: sheetH5.tiles }))
