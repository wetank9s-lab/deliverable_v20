// V20 P0-3：高阶版 H5 编辑器真实交互全量测试（禁止用 applyState 代替交互）
//
// 环境：Chromium(playwright-core) 固定视口 414×653 / DPR2 + vite dev 127.0.0.1:5180 + offline mock 5195（只读，不写入任何生产）。
// 全部步骤使用真实控件事件：键盘输入（keyboard.type / Input.insertText）、鼠标点击、滚轮滚动、真实输入框输入；
// 对 window.__editor.user() 只做「读取断言」，不使用 applyState 切换被测状态（默认状态从 URL ?state=default 进入）。
//
// 覆盖：任意文本输入与清空、字数统计（含 1,000+ 千分位）、情绪选择、语速调整、语调调整、发音人选择与搜索过滤、
//       取消/确认/遮罩/返回、参数修改与保留、编辑状态保持、生产业务（试听/配音/下载）模拟标记与零外发请求。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { chromeExe } from './_portable.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')
const H5 = process.env.H5_URL || 'http://127.0.0.1:5180'
const OUT = path.join(HERE, 'shots')
const REP = path.join(HERE, 'report')
fs.mkdirSync(OUT, { recursive: true })
fs.mkdirSync(REP, { recursive: true })

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const results = []
function rec(name, ok, detail) {
  results.push({ name, ok: !!ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' :: ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 160) : ''}`)
}
const E = (id) => `[data-eid="${id}"]`

async function main() {
  const health = await (await fetch('http://127.0.0.1:5195/api/health')).json().catch(() => null)
  rec('前置：离线 Mock 5195 可用（v19，production=false）', !!health && health.ok === true && health.production === false, health)
  const exe = chromeExe()
  if (!exe) throw new Error('未找到 Chromium 可执行文件，可设置 CHROME_PATH')
  const browser = await chromium.launch({ executablePath: exe, headless: true })
  const ctx = await browser.newContext({ viewport: { width: 414, height: 653 }, deviceScaleFactor: 2, locale: 'zh-CN' })
  const page = await ctx.newPage()
  const consoleErrors = []
  const pageErrors = []
  const requests = []
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200)) })
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 200)))
  page.on('request', (r) => requests.push({ url: r.url(), method: r.method(), type: r.resourceType() }))

  const st = () => page.evaluate(() => ({ current: window.__editor.current(), panel: window.__editor.panel(), user: window.__editor.user(), url: location.search }))
  const text = (sel) => page.locator(sel).first().evaluate((el) => (el.textContent || '').replace(/\s+/g, ' ').trim())
  const shot = async (name) => { await page.screenshot({ path: path.join(OUT, name), fullPage: false }) }

  await page.goto(`${H5}/?state=default`, { waitUntil: 'networkidle' })
  await page.waitForSelector(E('b37'), { timeout: 20000 })
  rec('初始：默认状态渲染完成', (await st()).current === 'default' && (await text(E('b31'))) === '0/5,000字' && (await text(E('b10'))) === '默认' && (await text(E('b7'))) === '小柔' && (await text(E('b14'))) === '1.0x')

  // ---------------- 1. 任意文本输入 + 字数统计 ----------------
  await page.locator(E('b37')).click()
  await page.keyboard.type('你好，世界！')
  await page.waitForTimeout(80)
  rec('输入：真实键盘输入中文 6 字，编辑器内容正确', (await text(E('b37'))) === '你好，世界！', await text(E('b37')))
  rec('字数：6 字 → 6/5,000字 + 保存态「正在保存文字...」', (await text(E('b31'))) === '6/5,000字' && (await text(E('b29'))) === '正在保存文字...', { c: await text(E('b31')), s: await text(E('b29')) })
  await page.keyboard.type(' ABC 123')
  rec('输入：追加 ASCII + 数字（含空格）字数统计正确', (await text(E('b37'))) === '你好，世界！ ABC 123' && (await text(E('b31'))) === '14/5,000字', await text(E('b31')))
  await page.keyboard.press('Enter')
  await page.keyboard.type('第二行')
  const edLen = await page.locator(E('b37')).evaluate((el) => el.textContent.length)
  rec('输入：换行后继续输入，字数统计与编辑器实际字符数一致', (await text(E('b31'))) === `${edLen.toLocaleString('en-US')}/5,000字` && edLen >= 17, { counter: await text(E('b31')), edLen })

  // 1,000+ 字：使用 CDP Input.insertText（真实输入事件，非 JS 注入 DOM）
  await page.keyboard.insertText('测'.repeat(1000))
  await page.waitForTimeout(120)
  const cnt1000 = await text(E('b31'))
  rec('字数：1,000+ 字使用千分位格式（n,nnn/5,000字）', /^1,0\d\d\/5,000字$/.test(cnt1000) && cnt1000 === `${(await page.locator(E('b37')).evaluate((el) => el.textContent.length)).toLocaleString('en-US')}/5,000字`, cnt1000)
  await page.keyboard.insertText('x'.repeat(4000))
  await page.waitForTimeout(120)
  rec('字数：超过上限仍如实统计（不截断输入，5,000+ 字显示实际字数）', /^5,0\d\d\/5,000字$/.test(await text(E('b31'))), await text(E('b31')))
  await shot('h5ed_01_text_long.png')

  // ---------------- 2. 清空（真实控件 + 键盘全选删除） ----------------
  await page.locator(E('b34')).click()
  await page.waitForTimeout(80)
  rec('清空：点击清空按钮 → 内容为空、0/5,000字、已保存态', (await text(E('b37'))) === '' && (await text(E('b31'))) === '0/5,000字' && (await text(E('b29'))) === '已经保存到云端')
  await page.locator(E('b37')).click()
  await page.keyboard.type('删除我ABC')
  await page.keyboard.press('Control+A')
  await page.keyboard.press('Backspace')
  await page.waitForTimeout(80)
  rec('清空：键盘全选删除 → 内容为空、0/5,000字', (await text(E('b37'))) === '' && (await text(E('b31'))) === '0/5,000字', await text(E('b31')))

  // 准备保留文本（后续所有面板操作都应保留）
  await page.locator(E('b37')).click()
  await page.keyboard.type('保留测试文本')
  const keepText = '保留测试文本'
  rec('准备：输入「保留测试文本」（6 字）', (await text(E('b37'))) === keepText && (await text(E('b31'))) === '6/5,000字', { t: await text(E('b37')), c: await text(E('b31')) })

  // ---------------- 3. 情绪选择 ----------------
  await page.locator(E('b9')).click()
  await page.waitForSelector('.van-popup .style-item', { timeout: 5000 })
  let s = await st()
  rec('情绪：点击顶部情绪入口 → 打开 emotion-picker（真实点击）', s.current === 'emotion-picker' && s.panel === 'emotion-picker' && /state=emotion-picker/.test(s.url), { current: s.current, url: s.url })
  rec('情绪：面板打开后编辑文本保持（restore 不丢失用户输入）', (await text(E('b37'))) === keepText)
  const emoCount = await page.locator('.van-popup .style-item').count()
  rec('情绪：面板含 17 个风格选项', emoCount === 17, emoCount)
  await page.locator('.van-popup .style-item', { hasText: '抒情' }).first().click()
  await page.waitForTimeout(60)
  const activeEmo = () => page.locator('.van-popup .style-item img.avatar.active').first().evaluate((el) => el.parentElement.textContent.trim())
  rec('情绪：点选「抒情」→ 面板选中态切换，顶部显示未提交仍为「默认」', (await activeEmo()) === '抒情' && (await text(E('b10'))) === '默认', { active: await activeEmo(), header: await text(E('b10')) })
  await shot('h5ed_02_emotion_selected.png')
  await page.locator('.van-popup .cancel').click()
  await page.waitForTimeout(200)
  s = await st()
  rec('情绪：取消 → 关闭面板返回编辑，参数未提交（顶部仍「默认」）、文本保留', s.current === 'default' && s.panel === null && s.user.emotion === null && (await text(E('b10'))) === '默认' && (await text(E('b37'))) === keepText, s)

  await page.locator(E('b9')).click()
  await page.waitForSelector('.van-popup .style-item')
  await page.locator('.van-popup .style-item', { hasText: '抒情' }).first().click()
  await page.locator('.van-popup .confirm').click()
  await page.waitForTimeout(250)
  s = await st()
  rec('情绪：重新打开 → 点选「抒情」→ 确认 → 顶部显示「抒情」，面板关闭', s.current === 'default' && s.user.emotion === '抒情' && (await text(E('b10'))) === '抒情' && s.panel === null, { user: s.user.emotion, header: await text(E('b10')) })
  await page.locator(E('b9')).click()
  await page.waitForSelector('.van-popup .style-item')
  rec('情绪：再次打开面板 → 当前已确认情绪「抒情」为选中态', (await activeEmo()) === '抒情', await activeEmo())
  await page.locator('.van-overlay').first().click({ position: { x: 10, y: 10 } })
  await page.waitForTimeout(200)
  s = await st()
  rec('情绪：点遮罩 → 放弃并返回编辑，已确认参数保留', s.current === 'default' && s.user.emotion === '抒情' && (await text(E('b10'))) === '抒情' && (await text(E('b37'))) === keepText)

  // ---------------- 4. 语速调整（滚轮 + 确认 / 取消） ----------------
  await page.locator(E('b12')).click()
  await page.waitForSelector('.van-popup li.van-picker-column__item')
  s = await st()
  const selSpeed = () => page.locator('.van-popup li.van-picker-column__item.van-picker-column__item--selected').evaluate((el) => el.textContent.trim())
  rec('语速：点击顶部语速入口 → 打开 speed-picker，当前选中 1.0', s.current === 'speed-picker' && (await selSpeed()) === '1.0', await selSpeed())
  const colBox = await page.locator('.van-popup .van-picker-column').boundingBox()
  await page.mouse.move(colBox.x + colBox.width / 2, colBox.y + colBox.height / 2)
  for (let i = 0; i < 4; i++) { await page.mouse.wheel(0, 100); await page.waitForTimeout(50) }
  rec('语速：滚轮向下 4 档 → 选中 1.2（真实滚轮交互），顶部仍未提交为 1.0x', (await selSpeed()) === '1.2' && (await text(E('b14'))) === '1.0x', { sel: await selSpeed(), header: await text(E('b14')) })
  const wrapT = await page.locator('.van-popup .van-picker-column__wrapper').evaluate((el) => el.style.transform)
  rec('语速：滚轮位置随选项移动（transform 对应 index=22）', /-858px/.test(wrapT), wrapT)
  await shot('h5ed_03_speed_selected.png')
  await page.locator('.van-popup .cancel').click()
  await page.waitForTimeout(200)
  s = await st()
  rec('语速：取消 → 不修改参数（顶部仍 1.0x），文本保留', s.current === 'default' && s.user.speed === null && (await text(E('b14'))) === '1.0x' && (await text(E('b37'))) === keepText, s.user.speed)

  await page.locator(E('b12')).click()
  await page.waitForSelector('.van-popup li.van-picker-column__item')
  await page.mouse.move(colBox.x + colBox.width / 2, colBox.y + colBox.height / 2)
  for (let i = 0; i < 4; i++) { await page.mouse.wheel(0, 100); await page.waitForTimeout(50) }
  await page.locator('.van-popup .confirm').click()
  await page.waitForTimeout(250)
  s = await st()
  rec('语速：选择 1.2 → 确认 → 顶部显示 1.2x', s.current === 'default' && s.user.speed === '1.2' && (await text(E('b14'))) === '1.2x', { user: s.user.speed, header: await text(E('b14')) })
  await page.locator(E('b12')).click()
  await page.waitForSelector('.van-popup li.van-picker-column__item')
  rec('语速：再次打开 → 选中态恢复为 1.2', (await selSpeed()) === '1.2', await selSpeed())
  await page.locator('.van-popup .cancel').click()
  await page.waitForTimeout(200)

  // ---------------- 5. 语调调整（展开第二行参数 + 滚轮） ----------------
  await page.locator(E('b17')).click()
  await page.waitForTimeout(150)
  const pitchVisible = await page.locator(E('b19')).evaluate((el) => getComputedStyle(el).display !== 'none')
  rec('语调：点击「更多参数」→ 第二行参数行展开（含语调入口 b21）', pitchVisible, await page.locator(E('b19')).getAttribute('style'))
  await page.locator(E('b21')).click()
  await page.waitForSelector('.van-popup li.van-picker-column__item')
  s = await st()
  rec('语调：点击语调入口 → 打开 pitch-picker（初始 0）', s.current === 'pitch-picker' && s.user.pitch === null, s.current)
  const pcolBox = await page.locator('.van-popup .van-picker-column').boundingBox()
  await page.mouse.move(pcolBox.x + pcolBox.width / 2, pcolBox.y + pcolBox.height / 2)
  for (let i = 0; i < 2; i++) { await page.mouse.wheel(0, 100); await page.waitForTimeout(50) }
  const selPitch = await page.locator('.van-popup li.van-picker-column__item.van-picker-column__item--selected').evaluate((el) => el.textContent.trim())
  rec('语调：滚轮向下 2 档 → 选中 +2', selPitch === '+2', selPitch)
  await page.locator('.van-popup .confirm').click()
  await page.waitForTimeout(300)
  s = await st()
  rec('语调：确认 → 用户参数 pitch=+2、顶部语调显示 +2，面板关闭并返回展开参数行状态', s.current === 'header-expanded' && s.panel === null && s.user.pitch === '+2' && (await text(E('b24'))) === '+2' && (await page.locator(E('b19')).evaluate((el) => getComputedStyle(el).display !== 'none')), { current: s.current, user: s.user.pitch, header: await text(E('b24')) })
  await page.locator(E('b17')).click()
  await page.waitForTimeout(150)
  rec('语调：点击「更多参数」收起 → 语调行隐藏但参数保留', await page.locator(E('b19')).evaluate((el) => getComputedStyle(el).display === 'none') && (await st()).current === 'default' && (await text(E('b24'))) === '+2')
  await page.locator(E('b17')).click()
  await page.waitForTimeout(150)
  await page.locator(E('b21')).click()
  await page.waitForSelector('.van-popup li.van-picker-column__item')
  const selPitch2 = await page.locator('.van-popup li.van-picker-column__item.van-picker-column__item--selected').evaluate((el) => el.textContent.trim())
  rec('语调：再次打开 → 选中态恢复为 +2', selPitch2 === '+2', selPitch2)
  await page.locator('.van-popup .cancel').click()
  await page.waitForTimeout(250)
  await page.locator(E('b17')).click()
  await page.waitForTimeout(200)
  s = await st()
  rec('语调：取消后返回展开态，收起回到默认态（参数保留）', s.current === 'default' && (await text(E('b24'))) === '+2', s.current)

  // ---------------- 6. 发音人选择（搜索过滤 + 点选 + 确认/取消） ----------------
  await page.locator(E('b5')).click()
  await page.waitForSelector('.van-popup .speakerlist .item')
  s = await st()
  const voiceTotal = await page.locator('.van-popup .speakerlist .item').count()
  rec('发音人：点击顶部发音人入口 → 打开 voice-picker（54 项列表）', s.current === 'voice-picker' && s.panel === 'voice-picker' && voiceTotal === 54, { current: s.current, total: voiceTotal })
  const vsearch = page.locator('.van-popup .speaker-search input')
  await vsearch.click()
  await page.keyboard.type('魔云')
  await page.waitForTimeout(120)
  const visibleNames = await page.locator('.van-popup .speakerlist .item').evaluateAll((els) => els.filter((e) => getComputedStyle(e).display !== 'none').map((e) => e.textContent.trim()))
  rec('发音人：搜索框真实输入「魔云」→ 本地过滤仅显示匹配项', visibleNames.length >= 1 && visibleNames.every((n) => n.includes('魔云')) && visibleNames.length < voiceTotal, visibleNames)
  await shot('h5ed_04_voice_search.png')
  await vsearch.fill('不存在的发音人zzz')
  await page.waitForTimeout(120)
  const emptyHint = await page.locator('.van-popup .env-voice-empty').count()
  rec('发音人：搜索无结果 → 显示本地筛选空态提示', emptyHint === 1 && /未找到匹配的发音人/.test(await text('.van-popup .env-voice-empty')))
  await vsearch.fill('')
  await page.waitForTimeout(120)
  const visibleAll = await page.locator('.van-popup .speakerlist .item').evaluateAll((els) => els.filter((e) => getComputedStyle(e).display !== 'none').length)
  rec('发音人：清空搜索 → 恢复全部 54 项', visibleAll === 54, visibleAll)
  await page.locator('.van-popup .speakerlist .item', { hasText: '魔云熙' }).first().click()
  await page.waitForTimeout(80)
  const activeVoice = await page.locator('.van-popup .speakerlist .item.active').first().evaluate((el) => el.textContent.trim())
  rec('发音人：点选「魔云熙」→ 面板选中态切换，顶部仍未提交（小柔）', activeVoice === '魔云熙' && (await text(E('b7'))) === '小柔', { active: activeVoice, header: await text(E('b7')) })
  await page.locator('.van-popup .confirm').click()
  await page.waitForTimeout(250)
  s = await st()
  rec('发音人：确认 → 顶部显示「魔云熙」', s.current === 'default' && s.user.voice === '魔云熙' && (await text(E('b7'))) === '魔云熙', { user: s.user.voice, header: await text(E('b7')) })

  await page.locator(E('b5')).click()
  await page.waitForSelector('.van-popup .speakerlist .item')
  const activeVoice2 = await page.locator('.van-popup .speakerlist .item.active').first().evaluate((el) => el.textContent.trim())
  rec('发音人：再次打开 → 当前「魔云熙」为选中态', activeVoice2 === '魔云熙', activeVoice2)
  await page.locator('.van-popup .speakerlist .item', { hasText: '魔晓梦' }).first().click()
  await page.locator('.van-popup .cancel').click()
  await page.waitForTimeout(200)
  s = await st()
  rec('发音人：另选「魔晓梦」后取消 → 参数仍为「魔云熙」', s.user.voice === '魔云熙' && (await text(E('b7'))) === '魔云熙' && s.current === 'default', s.user.voice)

  // ---------------- 7. 参数修改与保留（跨多次面板开关） ----------------
  s = await st()
  rec('保留：文本/情绪/语速/语调/发音人 全部保留（跨 6 次面板开关与确认/取消）',
    (await text(E('b37'))) === keepText && (await text(E('b31'))) === '6/5,000字' &&
    s.user.text === keepText && s.user.emotion === '抒情' && s.user.speed === '1.2' && s.user.pitch === '+2' && s.user.voice === '魔云熙' &&
    (await text(E('b10'))) === '抒情' && (await text(E('b14'))) === '1.2x' && (await text(E('b24'))) === '+2' && (await text(E('b7'))) === '魔云熙',
    (await st()).user)
  await shot('h5ed_05_params_kept.png')

  // ---------------- 8. 返回与编辑状态保持（浏览器返回 / 前进） ----------------
  await page.locator(E('b12')).click()
  await page.waitForSelector('.van-popup li.van-picker-column__item')
  rec('返回：打开语速面板后 URL 带 state=speed-picker 且历史新增一条', /state=speed-picker/.test((await st()).url))
  await page.goBack()
  await page.waitForTimeout(300)
  s = await st()
  rec('返回：浏览器返回 → 面板关闭回到编辑器，文本与全部参数保留',
    s.current === 'default' && s.panel === null && (await text(E('b37'))) === keepText &&
    (await text(E('b10'))) === '抒情' && (await text(E('b14'))) === '1.2x' && (await text(E('b7'))) === '魔云熙', s)
  await page.goForward()
  await page.waitForTimeout(300)
  s = await st()
  rec('返回：浏览器前进 → 语速面板按当前参数 1.2 选中态恢复', s.current === 'speed-picker' && s.panel === 'speed-picker' && (await page.locator('.van-popup li.van-picker-column__item--selected').textContent()).trim() === '1.2', s.current)
  await page.locator('.van-popup .cancel').click()
  await page.waitForTimeout(250)
  s = await st()
  rec('返回：面板内取消 → 回到编辑器，状态完整保留', s.current === 'default' && (await text(E('b37'))) === keepText && s.user.speed === '1.2')

  // ---------------- 9. 模拟标记（配音/试听/下载）与零网络 ———— ----------------
  await page.evaluate(() => {
    window.__simEvents = []
    window.addEventListener('editor:compose-blocked', (e) => window.__simEvents.push(e.detail || {}))
  })
  const reqBefore = requests.length
  await page.locator(E('b45')).click()
  await page.waitForTimeout(150)
  const toastText = await page.locator('#editor-sim-toast').textContent().catch(() => '')
  const simAttr = await page.evaluate(() => ['b44', 'b45', 'b47', 'b48'].map((id) => {
    const el = document.querySelector(`[data-eid="${id}"]`)
    return el ? el.getAttribute('data-simulated') : null
  }))
  const simEvents = await page.evaluate(() => window.__simEvents)
  rec('模拟：配音按钮带 data-simulated 标记且点击弹出明确「模拟」提示（不调用语音合成）',
    simAttr.every((v) => v === 'true') && /模拟/.test(toastText) && /不调用语音合成服务/.test(toastText) && simEvents.some((e) => e.simulated === true && e.eid === 'b45'),
    { toastText, simAttr, simEvents })
  await shot('h5ed_06_simulated_compose.png')
  await sleep(2200) // 等 toast 自动淡出
  const reqAfter = requests.slice(reqBefore)
  const external = requests.filter((r) => !/^http:\/\/127\.0\.0\.1:(5180|5195)\//.test(r.url))
  const apiCalls = requests.filter((r) => /\/api\//.test(r.url))
  rec('网络：整个交互过程零外部请求，未触发任何 /api/ 业务请求（不合成/不扣费/不上传）', external.length === 0 && apiCalls.length === 0 && reqAfter.length === 0, { external: external.length, apiCalls: apiCalls.length, afterSim: reqAfter })
  rec('控制台：无 console.error / 页面异常', consoleErrors.length === 0 && pageErrors.length === 0, { consoleErrors, pageErrors })

  // ---------------- 10. 采集 7 状态回归（只读，验证未破坏 V19 渲染） ----------------
  const stateChecks = []
  for (const sName of ['default', 'text', 'header-expanded', 'emotion-picker', 'pitch-picker', 'speed-picker', 'voice-picker']) {
    await page.goto(`${H5}/?state=${sName}`, { waitUntil: 'networkidle' })
    await page.waitForSelector(E('b37'), { timeout: 15000 })
    const info = await page.evaluate(() => ({ cur: window.__editor.current(), panel: window.__editor.panel(), txt: document.querySelector('[data-eid="b37"]').textContent, counter: document.querySelector('[data-eid="b31"]').textContent }))
    stateChecks.push({ state: sName, ok: info.cur === sName, panel: info.panel, textLen: info.txt.length, counter: info.counter })
  }
  rec('状态：7 个采集状态（?state=）逐一正常渲染，text 状态仍显示采集样本文本（18 字 / 采集计数器 16）',
    stateChecks.every((c) => c.ok) && stateChecks.find((c) => c.state === 'text').textLen === 18 && stateChecks.find((c) => c.state === 'text').counter === '16/5,000字',
    stateChecks)

  await browser.close()

  const failed = results.filter((r) => !r.ok)
  const summary = {
    at: new Date().toISOString(),
    env: { h5: H5, mock: 'http://127.0.0.1:5195', browser: exe, viewport: '414x653', dpr: 2 },
    total: results.length,
    passed: results.length - failed.length,
    failed: failed.length,
    verdict: failed.length === 0 ? 'PASS' : 'FAIL',
    steps: results,
    stateChecks,
    shots: fs.readdirSync(OUT).filter((f) => f.startsWith('h5ed_')),
  }
  fs.writeFileSync(path.join(REP, 'h5_editor_interactions.json'), JSON.stringify(summary, null, 2))
  console.log(`\n== h5_editor_interactions: ${summary.passed}/${summary.total} passed, verdict=${summary.verdict} ==`)
  if (failed.length) { console.log('FAILED:', failed.map((f) => f.name).join(' | ')); process.exit(1) }
}

main().catch((e) => { console.error('h5 editor interactions failed:', e); process.exit(1) })
