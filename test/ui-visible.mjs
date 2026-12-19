/**
 * 0.10.0 门禁：错误可见、可读（R3 AC1/AC4/AC5 + BUG-05）。
 *
 * 只做一件事：把「看见多少」量出来，而不是断言元素存在。
 *  - 可见宽度的定义：元素的 clientWidth（不含 border / 滚动条）；
 *  - 可见文本的定义：用 Range 逐字取字形矩形，只统计落在元素裁剪框内的字。
 *    省略号截掉的字符，矩形会跑到框外，因此不会被算成「可见」。
 *
 * 期望（PRD v0.2 R3）：
 *  AC1 拒绝麦克风后，窗口内能读完一句完整的下一步；
 *  AC4 展开态状态行可见文本 ≥120px，或状态允许两行；
 *  AC5 断言「错误态可见」与「状态可见宽度 ≥120px」，用 Range 测量。
 *
 * 运行：node test/ui-visible.mjs
 * 浏览器解析顺序：VG_PLAYWRIGHT / VG_CHROME → require.resolve → 本机 ms-playwright 缓存。
 * 找不到浏览器时打印 skip 并以 0 退出（不伪造通过），stderr 里写清原因。
 *
 * 退出码：0 全过或跳过；1 有失败。
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const require = createRequire(import.meta.url)

/** 找 Playwright 模块：环境变量 → 正常解析 → npx 缓存。 */
function findPlaywright() {
  if (process.env.VG_PLAYWRIGHT && existsSync(process.env.VG_PLAYWRIGHT)) return process.env.VG_PLAYWRIGHT
  try {
    return require.resolve('playwright')
  } catch { /* 继续找缓存 */ }
  const npxCache = join(homedir(), '.npm', '_npx')
  if (existsSync(npxCache)) {
    for (const entry of readdirSync(npxCache)) {
      const candidate = join(npxCache, entry, 'node_modules', 'playwright', 'index.js')
      if (existsSync(candidate)) return candidate
    }
  }
  return null
}

/** 找 Chromium 可执行文件：环境变量 → ms-playwright 缓存里最新的。 */
function findChromium() {
  if (process.env.VG_CHROME && existsSync(process.env.VG_CHROME)) return process.env.VG_CHROME
  const cacheRoot = join(homedir(), 'Library', 'Caches', 'ms-playwright')
  if (!existsSync(cacheRoot)) return null
  const builds = readdirSync(cacheRoot).filter(name => name.startsWith('chromium-')).sort().reverse()
  for (const build of builds) {
    const candidate = join(cacheRoot, build, 'chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing')
    if (existsSync(candidate)) return candidate
  }
  return null
}

const playwrightPath = findPlaywright()
const chromiumPath = findChromium()
if (playwrightPath === null || chromiumPath === null) {
  console.log(`skip test/ui-visible.mjs（未验证，不是通过）：${playwrightPath === null ? '找不到 playwright' : '找不到 Chromium'}`)
  console.error('  可设 VG_PLAYWRIGHT=<playwright/index.js>、VG_CHROME=<chromium 可执行文件> 后重跑')
  process.exit(0)
}

const { chromium } = await import(playwrightPath).then(mod => mod.default ?? mod)
const browser = await chromium.launch({ executablePath: chromiumPath, headless: true, args: ['--autoplay-policy=no-user-gesture-required'] })
const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1280, height: 800 } })
const page = await context.newPage()

await page.setContent('<!doctype html><html><body style="margin:0;background:#eef0f4;height:100vh;font-family:-apple-system,BlinkMacSystemFont,\'PingFang SC\',sans-serif"></body></html>')
await page.addScriptTag({ content: `
  window.__VG_TEST__ = true
  window.__ModuleLoader__ = { load(spec) { window.__vgCaptured = spec } }
  const store = new Map()
  Object.defineProperty(window, 'localStorage', { configurable: true, value: {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => { store.set(key, String(value)) },
    removeItem: key => { store.delete(key) } } })
` })
await page.addScriptTag({ content: readFileSync(join(root, 'client.js'), 'utf8') })

let failures = 0
const results = []
/**
 * 记录一条断言。
 * @param {boolean} condition - 是否成立。
 * @param {string} label - 描述。
 * @param {any} [detail] - 失败事实。
 */
function check(condition, label, detail) {
  results.push({ label, ok: condition, detail })
  if (condition) { console.log('ok  ', label); return }
  failures += 1
  console.error('FAIL', label, detail === undefined ? '' : JSON.stringify(detail))
}

// 装载插件与真实 dock
await page.evaluate(async () => {
  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState: value => [typeof value === 'function' ? value() : value, () => {}],
    useEffect: effect => { (window.__effects ||= []).push(effect()) },
    useRef: () => ({ current: null }),
    useCallback: fn => fn,
    useMemo: fn => fn(),
    Fragment: 'fragment',
  }
  const plugin = window.__vgCaptured.factory(name => {
    if (name === 'react') return React
    throw new Error(`unexpected require(${name})`)
  })
  const { VoiceChannel, attachDock, installStyles } = plugin.__test__
  const channel = new VoiceChannel({ sessions: {}, remote: {} })
  installStyles()
  attachDock({}, channel)
  window.__vg = { channel, call: document.querySelector('.vg-call'), pill: document.querySelector('.vg-pill') }
  channel.update({ phase: 'listening', duration: 8, micMuted: false, speakerMuted: false })
  await new Promise(resolve => setTimeout(resolve, 320))
})

/** 在页面里量可见文本与几何。 */
const MEASURE = `(selector) => {
  const el = document.querySelector(selector)
  if (el === null) return null
  const style = getComputedStyle(el)
  const rect = el.getBoundingClientRect()
  // 元素自身的裁剪框：clientLeft/clientTop 是 border 宽度，clientWidth 不含滚动条。
  const clipLeft = rect.left + el.clientLeft
  const clipTop = rect.top + el.clientTop
  const clipRight = clipLeft + el.clientWidth
  const clipBottom = clipTop + el.clientHeight
  const text = el.textContent ?? ''
  let visible = ''
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  let node = walker.nextNode()
  while (node !== null) {
    const value = node.nodeValue ?? ''
    for (let index = 0; index < value.length; index += 1) {
      range.setStart(node, index)
      range.setEnd(node, index + 1)
      const box = range.getBoundingClientRect()
      if (box.width === 0 && box.height === 0) continue
      const inside = box.left >= clipLeft - 0.6 && box.right <= clipRight + 0.6
        && box.top >= clipTop - 0.6 && box.bottom <= clipBottom + 0.6
      if (inside) visible += value[index]
    }
    node = walker.nextNode()
  }
  const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.5
  return {
    selector,
    text,
    textLength: text.length,
    visibleText: visible,
    visibleLength: visible.length,
    clientWidth: el.clientWidth,
    clientHeight: el.clientHeight,
    scrollWidth: el.scrollWidth,
    scrollHeight: el.scrollHeight,
    fontSize: style.fontSize,
    whiteSpace: style.whiteSpace,
    textOverflow: style.textOverflow,
    lines: Math.max(1, Math.round(el.clientHeight / lineHeight)),
    overflowY: style.overflowY,
  }
}`

const measure = selector => page.evaluate(`(${MEASURE})(${JSON.stringify(selector)})`)

/** 打印测量结果，便于报告里贴数字。 */
function info(label, data) {
  if (data === null) { console.log(`info  ${label}: 元素不存在`); return }
  console.log(`info  ${label}: 可见宽 ${data.clientWidth}px / 可见字 ${data.visibleLength}/${data.textLength} / 行数 ${data.lines} / 滚动宽 ${data.scrollWidth}`)
}

// ---------------------------------------------------------------- 用例 1
// R3 AC4 + AC5：展开态状态行可见宽度 ≥120px。
await page.evaluate(() => window.__vg.channel.update({ phase: 'listening', duration: 75, error: '' }))
await page.evaluate(() => {
  const { call } = window.__vg
  if (call.dataset.size !== 'full') call.querySelector('.vg-size').click()
})
await page.waitForTimeout(360)

const statusCompact = await measure('.vg-call[data-size="full"] .vg-status')
info('展开态状态行', statusCompact)
check(statusCompact !== null, 'AC4 · 展开态状态行存在')
check((statusCompact?.clientWidth ?? 0) >= 120, 'AC4 · 展开态状态行可见宽度 ≥120px', {
  actual: statusCompact?.clientWidth,
  fontSize: statusCompact?.fontSize,
  text: statusCompact?.text,
})

// 状态文字本身要能读出来（不是只剩「在听 …」）。
const statusVisible = statusCompact?.visibleText ?? ''
check(statusVisible.length > 0 && !statusVisible.includes('…'), 'AC5 · 状态可见文本没有被省略号吃掉', {
  visibleText: statusVisible,
  text: statusCompact?.text,
})

// ---------------------------------------------------------------- 用例 2
// R3 AC1 + AC3 + A-3：麦克风被拒绝后的长文案，必须能在窗口内读完、可重试、无英文阶段。
const MIC_DENIED = '麦克风没有授权：打开「系统设置 → 隐私与安全性 → 麦克风」勾选 DeepSeek Harness，然后点重试。'
// 先回到 compact：错误必须自己把窗口展开，不能靠上一条用例留下来的展开态。
await page.evaluate(() => {
  const { call } = window.__vg
  if (call.dataset.size !== 'compact') call.querySelector('.vg-size').click()
})
await page.waitForTimeout(200)
const sizeBeforeError = await page.evaluate(() => window.__vg.call.dataset.size)
await page.evaluate(text => {
  window.__vg.channel.update({ phase: 'error', duration: 0, error: text })
}, MIC_DENIED)
await page.waitForTimeout(360)

const errorText = await measure('.vg-call .vg-status')
const errorCard = await page.evaluate(() => {
  const call = window.__vg.call
  const retry = [...call.querySelectorAll('button')].filter(button => /重试|再试一次|打开系统设置/.test(button.textContent ?? ''))
  return {
    size: call.dataset.size,
    retryCount: retry.length,
    retryLabels: retry.map(button => button.textContent.trim()),
    fullText: call.textContent ?? '',
  }
})
info('错误态状态行', errorText)
check(errorCard.size === 'full', 'AC1 · 错误时自动展开成可读形态（不需要用户手动拉宽）', { size: errorCard.size, sizeBeforeError })
check((errorText?.visibleLength ?? 0) === (errorText?.textLength ?? -1),
  'AC1 · 错误文案整句可见（没有截断）', {
    visible: errorText?.visibleText,
    total: errorText?.textLength,
    width: errorText?.clientWidth,
  })
check(errorCard.retryCount > 0, 'AC2/A-3 · 错误卡里能直接点「重试」', { labels: errorCard.retryLabels })
check(!/\b(microphone|asr|tts|session|speech)\b|Error:|voice-global:/.test(errorCard.fullText),
  'AC3 · 窗口里不出现英文阶段 token', { sample: errorCard.fullText.slice(0, 120) })

// ---------------------------------------------------------------- 用例 3
// 长工具活动文本：可见宽度同样 ≥120px，且真的能看到内容。
const LONG_ACTIVITY = '正在运行命令: node test/pipeline.mjs --filter "通话面板可拖动，边听边打字"'
// 保证是展开态再量（若实现已改成错误自动展开，这里不会重复点）。
await page.evaluate(() => {
  const { call } = window.__vg
  if (call.dataset.size !== 'full') call.querySelector('.vg-size').click()
})
await page.waitForTimeout(220)
await page.evaluate(text => {
  window.__vg.channel.update({ phase: 'thinking', duration: 19, stage: 'sent', waitedMs: 12000, activity: text, error: '' })
}, LONG_ACTIVITY)
await page.waitForTimeout(320)
const activity = await measure('.vg-call[data-size="full"] .vg-status')
info('长活动文本状态行', activity)
check((activity?.clientWidth ?? 0) >= 120, 'AC4 · 长活动文本下状态可见宽度仍 ≥120px', {
  actual: activity?.clientWidth,
})
const activityFull = await page.evaluate(() => {
  const call = window.__vg.call
  const status = call.querySelector('.vg-status')
  return { title: status.title, aria: call.getAttribute('aria-label') }
})
check((activity?.visibleLength ?? 0) >= 8, 'AC5 · 单行长活动文本仍能看到开头（≥8 个字）', {
  visibleText: activity?.visibleText,
  visibleLength: activity?.visibleLength,
})
check(activityFull.title.includes('正在运行命令') && activityFull.title.includes('通话面板可拖动'),
  'AC5 · 完整长活动保留在状态 title，悬停可查看', activityFull.title)
check(activityFull.aria.includes('正在运行命令') && activityFull.aria.includes('通话面板可拖动'),
  'AC5 · 通话卡的 aria-label 保留完整活动文本', activityFull.aria)

// ---------------------------------------------------------------- 用例 4
// 中文原因可见：映射表要求「环节 + 厂商 + 原因」都能看见。
await page.evaluate(() => window.__vg.channel.update({
  phase: 'error', duration: 0, error: '识别 · 豆包 · 网络失败，请重试',
}))
await page.waitForTimeout(300)
const mapped = await measure('.vg-call .vg-status')
info('映射文案状态行', mapped)
const mappedVisible = mapped?.visibleText ?? ''
check(/识别/.test(mappedVisible) && /豆包/.test(mappedVisible) && /网络失败/.test(mappedVisible),
  'AC5 · 「环节 + 厂商 + 原因」三段都可见', { visibleText: mappedVisible })

await browser.close()

const total = results.length
const passed = results.filter(item => item.ok === true).length
console.log(`\n可见性门禁：${passed}/${total} 通过，${failures} 失败`)
if (failures > 0) {
  console.log('失败清单：')
  for (const item of results.filter(entry => entry.ok === false)) console.log(`  - ${item.label}`)
}
process.exit(failures === 0 ? 0 : 1)
