/**
 * Browser smoke test for the phone-style call window.
 *
 * The pipeline simulation has no DOM, so the window's own rendering, drag,
 * mute controls, collapse behavior and cleanup are exercised here in a real
 * headless Chromium: client.js is loaded with the module-loader stub, the real
 * `attachDock` builds its DOM, and the script drives channel snapshots.
 *
 * Run with `npm run test:ui`.
 *
 * Playwright 与 Chromium 按下面的顺序解析，不依赖任何一台机器的绝对路径：
 *   模块   —— VG_PLAYWRIGHT → 本仓库 node_modules → npx 缓存里装过的那份
 *   浏览器 —— VG_CHROME → Playwright 自带的 executablePath() → ms-playwright 缓存
 * 两个都拿不到时报告 skip（退出码 0，本地可以接受）；CI 里出现 skip 直接判失败。
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'
import { homedir, tmpdir } from 'node:os'

const here = dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)
const RELEASE = `v${JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf8')).version}`

/** 这个 smoke 覆盖的检查项；跳过时逐条列出来，避免「没跑」被当成「通过」。 */
const COVERAGE = [
  '通话窗口渲染（展开档 / 紧凑档 / 胶囊）',
  '状态条拖动换位',
  '麦克风与播放静音开关',
  '收起 / 展开',
  '卸载后的 DOM 与样式清理',
]

/**
 * 报告跳过并退出。本地允许 skip，CI 用 `^skipped:` 把它判成失败。
 * @param {string} reason - 为什么没跑起来。
 * @returns {never}
 */
function skip(reason) {
  console.log(`skipped: ${reason}`)
  console.log('')
  console.log('UI smoke 汇总')
  console.log('  通过: 0 项')
  console.log(`  跳过: ${COVERAGE.length} 项（未验证，不代表通过）`)
  for (const item of COVERAGE) console.log(`    - ${item}`)
  process.exit(0)
}

/**
 * 找一份能 require 的 Playwright。
 * @returns {string | null} 模块路径；找不到返回 null。
 */
function resolvePlaywright() {
  const candidates = []
  if (process.env.VG_PLAYWRIGHT) candidates.push(process.env.VG_PLAYWRIGHT)
  for (const id of ['playwright', 'playwright-core']) {
    try { candidates.push(require.resolve(id)) } catch { /* 本仓库没装 */ }
  }
  // 最后退回 npx 缓存：以前硬编码的就是这个位置，只是不写死用户名和哈希
  const npxRoot = join(homedir(), '.npm', '_npx')
  if (existsSync(npxRoot)) {
    let entries = []
    try { entries = readdirSync(npxRoot) } catch { entries = [] }
    for (const entry of entries) {
      const candidate = join(npxRoot, entry, 'node_modules', 'playwright')
      if (existsSync(candidate)) candidates.push(candidate)
    }
  }
  for (const candidate of candidates) {
    try {
      require(candidate)
      return candidate
    } catch { /* 换下一个 */ }
  }
  return null
}

/**
 * 找一只能启动的 Chromium。
 * @param {{ executablePath?: () => string }} chromium - Playwright 的 chromium 通道。
 * @returns {string | null} 可执行文件路径；让 Playwright 自己决定时返回 null。
 */
function resolveChromium(chromium) {
  if (process.env.VG_CHROME) return process.env.VG_CHROME
  try {
    const bundled = chromium.executablePath()
    if (bundled && existsSync(bundled)) return bundled
  } catch { /* 没装浏览器 */ }
  const roots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    join(homedir(), 'Library', 'Caches', 'ms-playwright'),
    join(homedir(), '.cache', 'ms-playwright'),
  ].filter(Boolean)
  const relative = [
    'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
    'chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
    'chrome-linux/chrome',
    'chrome-linux64/chrome',
  ]
  for (const root of roots) {
    if (!existsSync(root)) continue
    let dirs = []
    try { dirs = readdirSync(root).filter(name => name.startsWith('chromium-')) } catch { continue }
    dirs.sort((a, b) => (Number(b.split('-').pop()) || 0) - (Number(a.split('-').pop()) || 0))
    for (const dir of dirs) {
      for (const rel of relative) {
        const candidate = join(root, dir, rel)
        if (existsSync(candidate)) return candidate
      }
    }
  }
  return null
}

const PLAYWRIGHT = resolvePlaywright()
if (PLAYWRIGHT === null) {
  skip('Playwright 未安装（npm install 或 set VG_PLAYWRIGHT）')
}

let chromium
try {
  ({ chromium } = require(PLAYWRIGHT))
} catch (error) {
  skip(`Playwright 装上了但加载失败（${String(error?.message ?? error).split('\n')[0]}）`)
}

const CHROME = resolveChromium(chromium)

// Screenshots go to a temp directory by default so a run never dirties the
// work tree; VG_SHOTS=docs refreshes the committed images on purpose.
const SCREENSHOT_DIR = process.env.VG_SHOTS ?? mkdtempSync(join(tmpdir(), 'vg-ui-shots-'))
if (process.env.VG_SHOTS) mkdirSync(SCREENSHOT_DIR, { recursive: true })

let browser
try {
  const launchOptions = { headless: true, args: ['--autoplay-policy=no-user-gesture-required'] }
  if (CHROME) launchOptions.executablePath = CHROME
  browser = await chromium.launch(launchOptions)
} catch (error) {
  skip(`Chromium 起不来（${String(error?.message ?? error).split('\n')[0]}）`)
}

let failures = 0
/**
 * Assert one browser-side result.
 * @param {boolean} condition - whether it held.
 * @param {string} label - description.
 * @param {any} [detail] - printed on failure.
 */
function check(condition, label, detail) {
  if (condition) {
    console.log('ok  ', label)
    return
  }
  failures += 1
  console.error('FAIL', label, detail === undefined ? '' : JSON.stringify(detail))
}

const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1280, height: 800 } })
const page = await context.newPage()
await page.setContent(`<!doctype html><html><body style="margin:0;background:#eef0f4;height:100vh">
  <div style="position:absolute;inset:0;display:flex">
    <aside style="width:280px;background:#f6f6f7;border-right:1px solid rgba(0,0,0,.07);padding:78px 12px;font:14px -apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif;color:#1d1d20">
      <div style="height:38px;border:1px solid rgba(0,0,0,.1);border-radius:10px;background:#fff;display:grid;place-items:center">＋ 新对话</div>
      <div style="height:32px;margin-top:6px;display:flex;align-items:center;gap:8px;padding:0 9px;border-radius:8px;color:#1c7d57">语音通话</div>
    </aside>
    <main style="flex:1;background:#fff"></main>
  </div>
</body></html>`)
await page.addScriptTag({ content: `
  window.__VG_TEST__ = true
  window.__vgCaptured = null
  window.__ModuleLoader__ = { load(spec) { window.__vgCaptured = spec } }
  // about:blank has an opaque origin, so a Map-backed localStorage keeps the
  // window-geometry persistence test meaningful.
  try {
    const store = new Map()
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: {
        getItem: key => (store.has(key) ? store.get(key) : null),
        setItem: (key, value) => { store.set(key, String(value)) },
        removeItem: key => { store.delete(key) },
      },
    })
  } catch { /* the real browser keeps its own localStorage */ }
` })
await page.addScriptTag({ content: readFileSync(join(here, '..', 'client.js'), 'utf8') })

const result = await page.evaluate(async () => {
  const spec = window.__vgCaptured
  // Load the plugin once for the scenarios below, then expose the same stub so
  // the settings preview can render a page component with its hooks.
  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState: value => [typeof value === 'function' ? value() : value, () => {}],
    // Run mount effects on the spot so tests see the first paint's behavior.
    useEffect: effect => { const cleanup = effect(); window.__vgEffects.push(cleanup) },
    useRef: () => ({ current: null }),
    useCallback: fn => fn,
    useMemo: fn => fn(),
    Fragment: 'fragment',
  }
  window.__vgReactShim = React
  window.__vgEffects = []
  const plugin = spec.factory(name => {
    if (name === 'react') return React
    throw new Error(`unexpected require(${name})`)
  })
  window.__vgPlugin = plugin
  window.__vgReactStub = React
  const { VoiceChannel, attachDock, installStyles } = plugin.__test__
  const channel = new VoiceChannel({ sessions: {}, remote: {} })
  const disposeStyles = installStyles()
  const dispose = attachDock({}, channel)
  const call = document.querySelector('.vg-call')
  const pill = document.querySelector('.vg-pill')
  const bar = call.querySelector('.vg-bar')
  const scene = call.querySelector('.vg-scene')
  const controls = [...document.querySelectorAll('.vg-action')]
  const out = {}
  const visible = element => element !== null && !element.hidden
  const cardBox = () => call.getBoundingClientRect().toJSON()
  const stored = () => {
    try { return JSON.parse(localStorage.getItem('dsh.voice-global.window') ?? '{}') } catch { return {} }
  }

  out.idleHidden = !visible(call) && !visible(pill)
  channel.update({ phase: 'listening', duration: 83, micMuted: false, speakerMuted: false })
  out.listeningVisible = visible(call)
  out.status = call.querySelector('.vg-status').textContent
  out.timer = call.querySelector('.vg-timer').textContent
  out.timerVisible = call.querySelector('.vg-timer') !== null && call.querySelector('.vg-timer').getBoundingClientRect().height > 8
  out.animationMode = call.dataset.mode
  out.rect = cardBox()
  out.size = call.dataset.size
  out.pinned = call.dataset.pinned
  out.barIcons = bar.querySelectorAll('.vg-ibtn').length
  out.barButtonLabels = [...bar.querySelectorAll('button')].map(button => button.getAttribute('aria-label'))
  out.hasBarTitle = bar.querySelector('.vg-title') !== null
  const layerNode = call.parentElement
  const layerStyle = getComputedStyle(layerNode)
  out.layer = {
    position: layerStyle.position,
    pointerEvents: layerStyle.pointerEvents,
    zIndex: layerStyle.zIndex,
    top: layerStyle.top,
    width: layerNode.getBoundingClientRect().width,
    windowWidth: window.innerWidth,
  }
  const callStyle = getComputedStyle(call)
  out.card = { position: callStyle.position, pointerEvents: callStyle.pointerEvents, boxSizing: callStyle.boxSizing }

  // The card follows the host theme instead of its own night/paper switch.
  out.skinInitial = call.dataset.skin
  document.documentElement.dataset.theme = 'dark'
  await new Promise(resolve => setTimeout(resolve, 20))
  out.skinDark = call.dataset.skin
  document.documentElement.dataset.theme = 'light'
  await new Promise(resolve => setTimeout(resolve, 20))
  out.skinLight = call.dataset.skin
  delete document.documentElement.dataset.theme
  await new Promise(resolve => setTimeout(resolve, 20))

  // Size switch: compact bar → full card with the transcript → back.
  call.querySelector('.vg-size').click()
  out.sizeAfterExpand = call.dataset.size
  out.expandedShowsScene = getComputedStyle(scene).display !== 'none'
  out.fullStatus = call.querySelector('.vg-status').textContent
  call.querySelector('.vg-size').click()
  out.sizeAfterCollapse = call.dataset.size
  out.compactHidesScene = getComputedStyle(scene).display === 'none'
  call.querySelector('.vg-size').click()

  // More menu: the bar has the three buttons of the confirmed card; pin and
  // collapse keep their behavior inside the ⋯ menu.
  out.pinnedDefault = stored().pinned !== false
  const menu = call.querySelector('.vg-menu')
  const more = call.querySelector('.vg-more')
  out.menuHiddenDefault = menu.hidden === true && more.getAttribute('aria-expanded') === 'false'
  more.click()
  out.menuOpened = menu.hidden === false && more.getAttribute('aria-expanded') === 'true'
  out.menuOpenItems = [...menu.querySelectorAll('button')].filter(button => !button.hidden).map(button => button.textContent.trim())
  out.menuPinnedHasPin = !menu.querySelector('.vg-pin').hidden
  out.menuFocusInMenu = menu.contains(document.activeElement)
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  out.menuEscClosed = menu.hidden === true && more.getAttribute('aria-expanded') === 'false' && document.activeElement === more

  // Collapse to the pill from the menu and come back.
  more.click()
  call.querySelector('.vg-min').click()
  out.collapsed = !visible(call) && visible(pill)
  out.pillTimer = pill.querySelector('.vg-pill-time').textContent
  out.pillStatus = pill.querySelector('.vg-pill-name').textContent
  pill.click()
  out.expandedAgain = visible(call) && !visible(pill)

  // Controls: mic / speaker / hang, all readable.
  controls[0].click()
  out.micMuted = channel.getSnapshot().micMuted === true && controls[0].classList.contains('on')
  out.controlCount = controls.length
  out.micLabel = controls[0].querySelector('.vg-action-label')?.textContent ?? ''
  controls[1].click()
  out.speakerMuted = channel.getSnapshot().speakerMuted === true && controls[1].classList.contains('on')
  controls[1].click()
  const micRect = controls[0].getBoundingClientRect()
  const hangRect = call.querySelector('.vg-action.hang').getBoundingClientRect()
  out.sameControlRow = Math.abs(micRect.top - hangRect.top) <= 4
  channel.update({ userText: '预识别还能再提前吗？', assistantText: '可以，把预识别静音调到 150 毫秒。' })
  out.sceneText = scene.textContent
  out.sceneHeight = scene.getBoundingClientRect().height

  // Timer follows the channel clock.
  channel.update({ duration: 125 })
  out.timerUpdated = call.querySelector('.vg-timer').textContent === '02:05'

  // A turn running from any client shows the working label; the timer is the
  // single time display in the single-line bar.
  channel.update({ phase: 'speaking', agentActive: true, agentMs: 32000, activity: '' })
  out.analyzingStatus = call.querySelector('.vg-status').textContent

  // While a tool runs, the single-line status names the activity; its full
  // text stays available in the tooltip when the line has to ellipsize.
  channel.update({ phase: 'thinking', stage: 'sent', waitedMs: 19000, activity: '正在写文件 package.json', agentActive: false, agentMs: 0 })
  out.workingStatus = call.querySelector('.vg-status').textContent
  out.workingTitle = call.querySelector('.vg-status').title
  out.workingWhiteSpace = getComputedStyle(call.querySelector('.vg-status')).whiteSpace

  // Auto-mute shows its own label and status while the mic stays off.
  channel.update({ phase: 'listening', micMuted: false, autoMuted: true })
  out.autoMuteLabel = controls[0].querySelector('.vg-action-label').textContent
  out.autoMuteStatus = call.querySelector('.vg-status').textContent
  channel.update({ phase: 'speaking', micMuted: false, autoMuted: false })
  out.styleInstalled = document.querySelector('style[data-plugin-css="dsh-voice-global/ui"]') !== null
  window.__vgSmoke = { channel, call, pill, controls, scene, dispose, disposeStyles }
  return out
})

check(result.idleHidden, 'idle leaves the call window and pill hidden')
check(result.listeningVisible, 'starting a call shows the window')
check(result.status === '在听', 'the compact bar shows the short status', result.status)
check(result.timerVisible, 'the call timer stays visible in the bar')
check(result.timer === '01:23', 'the timer formats the call duration', result.timer)
check(result.animationMode === 'listening', 'the window carries the visual mode', result.animationMode)
check(result.size === 'compact' && result.rect.width <= 300 && result.rect.height <= 96,
  'a call opens as the compact bar', { size: result.size, rect: result.rect })
check(result.pinned === 'true', 'a call opens pinned to the bottom-right corner', result.pinned)
check(result.layer.position === 'fixed' && result.layer.pointerEvents === 'none' && Math.abs(result.layer.width - result.layer.windowWidth) <= 1,
  'the call layer covers the viewport without swallowing clicks', result.layer)
check(result.card.position === 'absolute' && result.card.pointerEvents === 'auto' && result.card.boxSizing === 'border-box',
  'the card is positioned and clickable inside the layer', result.card)
check(result.barIcons === 3 && result.hasBarTitle === false,
  'the bar carries three buttons and no title, as in the confirmed card', result.barIcons)
check(result.barButtonLabels?.join('/') === '展开对话/更多/挂断',
  'the three bar buttons are expand, more and hang up', result.barButtonLabels)
check(result.skinInitial === 'day' && result.skinDark === 'night' && result.skinLight === 'day',
  'the card follows the host theme', { initial: result.skinInitial, dark: result.skinDark, light: result.skinLight })
check(result.sizeAfterExpand === 'full' && result.expandedShowsScene, 'the size control expands the transcript',
  { size: result.sizeAfterExpand, scene: result.expandedShowsScene })
check(result.fullStatus.includes('在听 · 直接说话'), 'the expanded card keeps the fuller status', result.fullStatus)
check(result.sizeAfterCollapse === 'compact' && result.compactHidesScene, 'the size control collapses back to the bar',
  { size: result.sizeAfterCollapse, scene: result.compactHidesScene })
check(result.menuHiddenDefault && result.menuOpened && result.menuFocusInMenu,
  'the more menu opens and moves keyboard focus into it', { open: result.menuOpened, focus: result.menuFocusInMenu })
check(result.menuOpenItems?.join('/') === '收起成胶囊' && result.menuPinnedHasPin === false,
  'a pinned card shows only collapse in the menu', result.menuOpenItems)
check(result.menuEscClosed, 'Escape closes the menu and returns focus to 更多')
check(result.collapsed, 'the minimize control collapses to the pill')
check(result.pillTimer === '01:23', 'the pill keeps the timer', result.pillTimer)
check(result.pillStatus === '在听', 'the pill names the call state', result.pillStatus)
check(result.expandedAgain, 'clicking the pill restores the window')
check(result.micMuted, 'the microphone control mutes the channel')
check(result.speakerMuted, 'the speaker control mutes playback')
check(result.controlCount === 3 && result.sameControlRow, 'mic, speaker and hang-up share one row',
  { controls: result.controlCount, sameRow: result.sameControlRow })
check(result.sceneText.includes('150') && result.sceneHeight > 60, 'the transcript is always visible and readable', { text: result.sceneText, height: result.sceneHeight })
check(result.timerUpdated, 'the clock updates from the channel snapshot', result.timerUpdated)
check(result.analyzingStatus.includes('深度求索') && !/已提交|已说完|AI 正在说话|，用时/.test(result.analyzingStatus),
  'the window mirrors the main-chat working status', result.analyzingStatus)
check(result.workingStatus.includes('深度求索') && result.workingStatus.includes('写文件')
  && result.workingWhiteSpace === 'nowrap',
  'the single-line status names the current tool work', result.workingStatus)
check(result.workingTitle === result.workingStatus && /正在写文件 package\.json/.test(result.workingTitle),
  'the full long activity stays available as the tooltip', result.workingTitle)
check(result.autoMuteLabel === '自动静音' && result.autoMuteStatus.includes('自动静音'),
  'auto-mute is visible on the mic control and status', { label: result.autoMuteLabel, status: result.autoMuteStatus })
check(result.styleInstalled, 'the plugin stylesheet is installed once')

// Drag with a real pointer: the bar is the window handle. Wait out the
// entrance animation so the measured rectangle is the settled one. The card
// is in the full size here so the drag target is the wide bar.
await page.waitForTimeout(320)
const settled = await page.evaluate(() => {
  const rect = window.__vgSmoke.call.getBoundingClientRect()
  return { width: rect.width, height: rect.height, size: window.__vgSmoke.call.dataset.size }
})
check(settled.size === 'full' && Math.round(settled.width) === 300
  && settled.height > 120 && settled.height < 300,
  'the expanded card is content-height, not the old fixed 300px box', settled)
const adaptive = await page.evaluate(() => {
  const { call, channel } = window.__vgSmoke
  const before = call.getBoundingClientRect().height
  const assistantText = channel.getSnapshot().assistantText
  channel.update({ assistantText: '' })
  const empty = call.getBoundingClientRect().height
  channel.update({ assistantText })
  const restored = call.getBoundingClientRect().height
  return { before, empty, restored }
})
check(adaptive.empty < adaptive.before - 10 && Math.abs(adaptive.restored - adaptive.before) < 1,
  'the full card height follows its transcript content', adaptive)
const box = await page.locator('.vg-bar').boundingBox()
const beforeDrag = await page.evaluate(() => {
  const rect = window.__vgSmoke.call.getBoundingClientRect()
  return { left: rect.left, top: rect.top }
})
await page.mouse.move(box.x + 90, box.y + box.height / 2)
await page.mouse.down()
await page.mouse.move(box.x + 90 - 60, box.y + box.height / 2 + 24, { steps: 6 })
await page.mouse.up()
const afterDrag = await page.evaluate(() => {
  const rect = window.__vgSmoke.call.getBoundingClientRect()
  const stored = (() => {
    try { return JSON.parse(localStorage.getItem('dsh.voice-global.window') ?? '{}') } catch { return null }
  })()
  return { left: rect.left, top: rect.top, stored, pinned: window.__vgSmoke.call.dataset.pinned }
})
check(
  Math.abs((afterDrag.left - beforeDrag.left) + 60) <= 2 && Math.abs(afterDrag.stored.y - (beforeDrag.top + 24)) <= 2,
  'the bar drags the window',
  { beforeDrag, afterDrag },
)
check(afterDrag.pinned === 'false', 'dragging unpins the card so it stays where it was dropped', afterDrag.pinned)
check(Number.isFinite(afterDrag.stored?.x) && Number.isFinite(afterDrag.stored?.y),
  'the dragged position is remembered', afterDrag.stored)

const repinned = await page.evaluate(() => {
  const { call } = window.__vgSmoke
  const menu = call.querySelector('.vg-menu')
  const more = call.querySelector('.vg-more')
  more.click()
  const items = [...menu.querySelectorAll('button')].filter(button => !button.hidden)
  const pin = call.querySelector('.vg-pin')
  const visibleBefore = !pin.hidden
  pin.click()
  const rect = call.getBoundingClientRect()
  return {
    visibleBefore,
    itemCount: items.length,
    pinned: call.dataset.pinned,
    menuHidden: menu.hidden,
    focusMore: document.activeElement === more,
    bottomGap: Math.round(window.innerHeight - rect.bottom),
    rightGap: Math.round(window.innerWidth - rect.right),
  }
})
check(repinned.visibleBefore && repinned.itemCount === 2 && repinned.pinned === 'true'
  && repinned.menuHidden && repinned.focusMore,
  'an unpinned card offers pin in the menu and pins back to the corner', repinned)
check(repinned.bottomGap === 24 && repinned.rightGap === 24,
  'a pinned content-height card sits 24px from the bottom-right corner', repinned)

const finalState = await page.evaluate(() => {
  const { channel, call, pill } = window.__vgSmoke
  const visible = element => element !== null && !element.hidden
  const out = {}
  channel.update({ phase: 'error', error: '麦克风没有授权', duration: 130 })
  out.errorVisible = visible(call) && call.dataset.mode === 'error'
  out.errorText = call.querySelector('.vg-status').textContent
  channel.update({ phase: 'idle' })
  out.idleAgain = !visible(call) && !visible(pill)
  // If the sidebar slot is unavailable, the fallback entry must be reachable.
  window.dispatchEvent(new Event('voice-global:entry-failed'))
  channel.update({ phase: 'idle' })
  const fallback = window.__vgSmoke.call.parentElement.querySelector('.vg-fallback')
  out.fallbackVisible = fallback !== null && !fallback.hidden
  channel.update({
    phase: 'thinking', stage: 'sent', duration: 207, waitedMs: 32000,
    micMuted: false, speakerMuted: false,
    agentActive: true, agentMs: 32000, activity: '',
    userText: '预识别再提前一点，识别这一段还能压吗？',
    assistantText: '可以，把预识别静音从 250 调到 150，识别等待大概能降到 0.5 秒。',
  })
  return out
})
check(finalState.errorVisible && finalState.errorText === '麦克风没有授权', 'an error keeps the window open and readable', finalState.errorText)
check(finalState.idleAgain, 'hanging up hides the window again')
check(finalState.fallbackVisible, 'a missing sidebar slot reveals the fallback entry')

// D-2 vs D-3 on the real attachDock DOM: before submission ("transcribing")
// the AI row stays empty; "正在想…" only appears after submission.
const transcribingDom = await page.evaluate(() => {
  const { channel, call } = window.__vgSmoke
  const scene = call.querySelector('.vg-scene')
  const aiRow = scene.querySelector('.vg-row.ai')
  const aiVisible = () => getComputedStyle(aiRow).display !== 'none'
  const aiText = () => aiRow.querySelector('.vg-text')?.textContent ?? ''
  channel.update({
    phase: 'thinking', stage: 'transcribing', recording: false, duration: 8,
    waitedMs: 0, autoMuted: false, agentActive: false, activity: '', speakingKind: '',
    error: '', userText: '帮我约一下周三下午三点吧，你帮我看看合不合适。', assistantText: '',
  })
  const transcribing = {
    status: call.querySelector('.vg-status').textContent,
    aiVisible: aiVisible(),
    aiText: aiText(),
    sceneText: scene.textContent.replace(/\s+/g, ' ').trim(),
  }
  channel.update({ phase: 'thinking', stage: 'queued', recording: false, duration: 10, waitedMs: 0 })
  const queued = {
    status: call.querySelector('.vg-status').textContent,
    aiVisible: aiVisible(),
    aiText: aiText(),
  }
  channel.update({
    phase: 'thinking', stage: 'sent', duration: 12, waitedMs: 0, autoMuted: true,
    agentActive: true, agentMs: 0, activity: '读日志',
  })
  const sent = {
    status: call.querySelector('.vg-status').textContent,
    aiVisible: aiVisible(),
    aiText: aiText(),
    tagHidden: aiRow.querySelector('.vg-tag')?.hidden,
  }
  return { transcribing, queued, sent }
})
check(transcribingDom.transcribing.status === '正在识别…'
  && transcribingDom.transcribing.aiVisible === false
  && !transcribingDom.transcribing.sceneText.includes('正在想'),
'D-2 DOM: transcribing shows "正在识别…" with no AI "正在想…" row',
transcribingDom.transcribing)
check(transcribingDom.queued.status === '等上一轮回答完' && transcribingDom.queued.aiVisible === false,
  'D-2 DOM: queued (recognized, not submitted yet) still has no AI "正在想…" row',
  transcribingDom.queued)
check(transcribingDom.sent.status.includes('深度求索') && transcribingDom.sent.aiVisible === true
  && transcribingDom.sent.aiText === '正在想…' && transcribingDom.sent.tagHidden === true,
'D-3 DOM: after submission the AI "正在想…" placeholder appears',
transcribingDom.sent)


// Render the real sidebar entry component into a DSH-like sidebar preview.
const sidebarResult = await page.evaluate(() => {
  const plugin = window.__vgPlugin
  const React = window.__vgReactStub
  const SVG_NS = 'http://www.w3.org/2000/svg'
  const render = (node, parent) => {
    if (node === null || node === undefined || node === false) return
    if (typeof node === 'string' || typeof node === 'number') {
      parent.appendChild(document.createTextNode(String(node)))
      return
    }
    if (Array.isArray(node)) {
      for (const child of node) render(child, parent)
      return
    }
    if (typeof node !== 'object' || node.type === undefined) return
    const { type, props } = node
    const children = node.children ?? props?.children ?? []
    if (typeof type === 'function') {
      render(type(props ?? {}), parent)
      return
    }
    const element = (type === 'svg' || type === 'path')
      ? document.createElementNS(SVG_NS, type)
      : document.createElement(type)
    for (const [key, value] of Object.entries(props ?? {})) {
      if (key === 'children' || value === undefined || value === null || key === 'onClick') continue
      if (key === 'className') element.setAttribute('class', String(value))
      else if (key === 'style' && typeof value === 'object') Object.assign(element.style, value)
      else if (key === 'htmlFor') element.setAttribute('for', String(value))
      else element.setAttribute(key.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`), String(value))
    }
    render(children, element)
    parent.appendChild(element)
  }

  const hostContent = React.createElement('div', {
    style: {
      height: '38px', display: 'grid', placeItems: 'center', border: '.5px solid rgba(0,0,0,.1)',
      borderRadius: '10px', background: '#fff', fontSize: '14px', fontWeight: '500',
    },
  }, '＋ 新对话')

  const activeChannel = {
    getSnapshot: () => ({ phase: 'listening', duration: 201 }),
    subscribe: () => () => {},
    start: () => {},
    stop: () => {},
  }
  const entry = plugin.__test__.makeSidebarEntry(activeChannel)

  const preview = document.createElement('div')
  preview.className = 'vg-sidebar-preview'
  preview.style.cssText = 'position:fixed;left:24px;top:24px;display:flex;gap:20px;z-index:99999;padding:16px;background:#fff;border-radius:14px;box-shadow:0 10px 30px rgba(0,0,0,.12)'
  const expanded = document.createElement('div')
  expanded.style.cssText = 'width:280px;background:#f6f6f7;border:1px solid rgba(0,0,0,.06);border-radius:10px;padding:10px 8px;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;color:#1d1d20'
  const rail = document.createElement('div')
  rail.style.cssText = 'width:56px;height:120px;background:#f6f6f7;border:1px solid rgba(0,0,0,.06);border-radius:10px;padding:10px 8px;display:flex;flex-direction:column;align-items:center;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif'
  render(entry({ children: hostContent, wide: true }), expanded)
  render(entry({ children: null, wide: false }), rail)
  preview.appendChild(expanded)
  preview.appendChild(rail)
  document.body.appendChild(preview)

  const expandedButton = expanded.querySelector('.vg-side-entry')
  const railButton = rail.querySelector('.vg-side-entry')
  return {
    hasButtons: expandedButton !== null && railButton !== null,
    label: expanded.querySelector('.vg-side-label')?.textContent ?? '',
    release: expanded.querySelector('.vg-release')?.textContent ?? '',
    buttonTitle: expandedButton?.getAttribute('title') ?? '',
    time: expanded.querySelector('.vg-side-time')?.textContent ?? '',
    railClass: railButton?.className ?? '',
    dot: expanded.querySelector('.vg-side-dot') !== null,
  }
})

check(sidebarResult.hasButtons, 'the sidebar entry renders with the host content')
check(sidebarResult.label === '语音通话', 'the sidebar entry shows its label', sidebarResult.label)
check(sidebarResult.release === RELEASE, 'the sidebar entry shows the release badge from package.json', sidebarResult.release)
check(sidebarResult.buttonTitle === `打开语音通话窗口 · ${RELEASE}`,
  'the sidebar tooltip carries the release label', sidebarResult.buttonTitle)
check(sidebarResult.time === '03:21', 'the sidebar entry shows the live call time', sidebarResult.time)
check(sidebarResult.dot, 'the sidebar entry marks an active call')
check(sidebarResult.railClass.includes('rail'), 'the collapsed rail renders the icon-only variant', sidebarResult.railClass)
await page.locator('.vg-sidebar-preview').screenshot({ path: join(SCREENSHOT_DIR, 'ui-sidebar.png') })

// The settings page is covered by test/settings-real-react.mjs, which mounts it
// on real React + ReactDOM and clicks through the three tabs. The hand-rolled
// hook stand-in this file uses cannot carry the page's own state (a tab click
// re-renders nothing), so the three assertions that used to live here were
// removed rather than weakened; the rest of the smoke run is unchanged.
await page.evaluate(() => document.querySelector('.vg-sidebar-preview').remove())

// Render the real composer control into a DSH-like composer card: the entry
// that replaces the retired voice-call button. Idle it is a phone button; once
// a call starts it fills the composer row with the same three-part panel the
// floating call window shows.
const composerResult = await page.evaluate(async () => {
  const plugin = window.__vgPlugin
  const React = window.__vgReactShim
  const render = (node, parent) => {
    if (node === null || node === undefined || node === false) return
    if (typeof node === 'string' || typeof node === 'number') {
      parent.appendChild(document.createTextNode(String(node)))
      return
    }
    if (Array.isArray(node)) {
      for (const child of node) render(child, parent)
      return
    }
    if (typeof node !== 'object' || node.type === undefined) return
    const { type, props } = node
    const children = node.children ?? props?.children ?? []
    if (typeof type === 'function') {
      render(type(props ?? {}), parent)
      return
    }
    const element = (type === 'svg' || type === 'path')
      ? document.createElementNS('http://www.w3.org/2000/svg', type)
      : document.createElement(type)
    for (const [key, value] of Object.entries(props ?? {})) {
      if (key === 'children' || value === undefined || value === null || key === 'onClick' || key === 'onMouseDown') continue
      if (key === 'className') element.setAttribute('class', String(value))
      else if (key === 'style' && typeof value === 'object') Object.assign(element.style, value)
      else element.setAttribute(key.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`), String(value))
    }
    render(children, element)
    parent.appendChild(element)
  }
  // A DSH-like composer card: the row the host fills with the activity slot.
  // Other previews (sidebar, call window) are still mounted and overlap the
  // canvas; lift the composer cards above them instead of hiding them, because
  // the captures below still need those previews on screen.
  const makeRow = (label) => {
    const card = document.createElement('div')
    card.className = 'vg-composer-preview'
    card.style.cssText = 'position:fixed;left:24px;top:24px;z-index:2147483646;width:calc(100vw - 48px);max-width:900px;box-sizing:border-box;padding:8px 8px 6px;background:var(--dsw-alias-bg-elevated,#fff);color:var(--dsw-alias-label-primary,#1d1d20);border:1px solid rgba(0,0,0,.08);border-radius:16px;box-shadow:0 10px 30px rgba(0,0,0,.10);font-family:-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif'
    const trailing = document.createElement('div')
    trailing.style.cssText = 'display:flex;align-items:center;gap:12px;min-width:0;font-size:13px'
    const model = document.createElement('span')
    model.textContent = 'DeepSeek V4.1 Flash (261017)'
    model.style.cssText = 'flex:none;color:#6a6a72;font-size:13px'
    trailing.appendChild(model)
    card.appendChild(trailing)
    const caption = document.createElement('span')
    caption.textContent = label
    caption.style.cssText = 'display:block;margin-top:6px;font-size:11px;color:#9a9aa2'
    card.appendChild(caption)
    document.body.appendChild(card)
    return { card, trailing }
  }

  const states = {}
  const cases = [
    ['idle', { phase: 'idle', duration: 0 }, '空闲'],
    ['live', { phase: 'listening', duration: 83, micMuted: false, speakerMuted: false,
      userText: '预识别再提前一点，识别这一段还能压吗？',
      assistantText: '可以，把预识别静音从 250 调到 150，识别等待大概能降到 0.5 秒。' }, '通话中'],
    ['autoMuted', { phase: 'listening', duration: 12, micMuted: false, autoMuted: true,
      userText: '帮我看一下。' }, '自动静音'],
    ['error', { phase: 'error', error: 'microphone · NotAllowedError' }, '出错'],
  ]
  for (const [name, snapshot, label] of cases) {
    const channel = {
      getSnapshot: () => snapshot,
      subscribe: () => () => {},
      start: () => {},
      stop: () => {},
      toggleMicMute: () => {},
      toggleSpeakerMute: () => {},
    }
    const reported = []
    const Entry = plugin.__test__.makeComposerEntry(() => channel)
    const { card, trailing } = makeRow(label)
    // The host renders the activity seat as a flex-none box; the panel inside
    // still asks for the full row so it reads like the floating call window.
    const slot = document.createElement('span')
    slot.style.cssText = 'min-width:0;flex:1 1 auto;display:flex;flex-direction:column'
    // locked=false mirrors the real composer: the call window is the one place
    // that disables controls, the in-composer panel stays live.
    render(Entry({ locked: false, onActiveChange: value => reported.push(value), channel, startCall: () => {} }), slot)
    trailing.appendChild(slot)
    const button = slot.querySelector('.vg-entry-btn')
    const panelEl = slot.querySelector('.vg-panel')
    // Mirror the host: the expanded activity seat is flex:1 inside a wrapping row.
    slot.className = panelEl !== null ? 'vg-seat-expanded' : 'vg-seat'
    slot.style.cssText = panelEl !== null
      ? 'flex:1;min-width:0;display:flex;flex-direction:column'
      : 'flex:none;align-items:center;display:flex'
    states[name] = {
      button: button !== null,
      panel: panelEl !== null,
      label: button?.getAttribute('aria-label') ?? '',
      buttonTitle: button?.getAttribute('title') ?? '',
      claimed: reported.some(value => value === true),
      title: panelEl?.querySelector('.vg-panel-title')?.textContent ?? '',
      status: panelEl?.querySelector('.vg-panel-status')?.textContent ?? '',
      time: panelEl?.querySelector('.vg-panel-time')?.textContent ?? '',
      who: [...(panelEl?.querySelectorAll('.vg-panel-who') ?? [])].map(n => n.textContent),
      text: [...(panelEl?.querySelectorAll('.vg-panel-text') ?? [])].map(n => n.textContent),
      controls: panelEl?.querySelectorAll('.vg-panel-btn').length ?? 0,
      micAuto: panelEl?.querySelector('.vg-panel-btn')?.getAttribute('data-auto-muted') === 'true',
      micMutedLook: (() => {
        const btn = panelEl?.querySelector('.vg-panel-btn')
        if (!btn) return false
        // Either the pressed state or the auto style has to read as "muted".
        return btn.getAttribute('aria-pressed') === 'true' || btn.classList.contains('auto')
      })(),
      hang: panelEl?.querySelector('.vg-panel-btn.hang')?.textContent ?? '',
      error: panelEl?.querySelector('.vg-panel-status')?.textContent ?? '',
      panelWidth: panelEl?.getBoundingClientRect().width ?? 0,
      // A real expanded seat is the row minus the seat paddings; measure the
      // slot itself after the host-style class is applied.
      expandedWidth: panelEl?.parentElement?.getBoundingClientRect().width ?? 1,
      // Controls must sit inside the panel box, not spill under it.
      controlsInside: (() => {
        const box = panelEl?.getBoundingClientRect()
        const row = panelEl?.querySelector('.vg-panel-controls')?.getBoundingClientRect()
        if (box === undefined || row === undefined || row === null) return false
        return row.left >= box.left - 1 && row.right <= box.right + 1 && row.bottom <= box.bottom + 1
      })(),
      // The frame itself must be painted: an undefined custom property silently
      // collapses border/background/separators, which is how 0.8.1 shipped a
      // panel that looked untouched in the app.
      frame: (() => {
        if (panelEl === null) return null
        const cs = getComputedStyle(panelEl)
        const scene = panelEl.querySelector('.vg-panel-scene')
        return {
          border: cs.borderTopWidth,
          background: cs.backgroundColor,
          divider: scene ? getComputedStyle(scene).borderTopWidth : null,
          textColor: getComputedStyle(panelEl.querySelector('.vg-panel-text') ?? panelEl).color,
        }
      })(),
      // Speaker differentiation: the AI label must be visually heavier than 你.
      whoAi: (() => {
        const you = panelEl?.querySelector('.vg-panel-row:not(.ai) .vg-panel-who')
        const ai = panelEl?.querySelector('.vg-panel-row.ai .vg-panel-who')
        if (!you || !ai) return null
        const a = getComputedStyle(you); const b = getComputedStyle(ai)
        return { youColor: a.color, aiColor: b.color, youWeight: a.fontWeight, aiWeight: b.fontWeight }
      })(),
      card: card,
    }
  }
  window.__vgComposerCards = cases.map(([, , label]) => document.querySelectorAll('.vg-composer-preview')[cases.findIndex(([, , l]) => l === label)])
  return {
    states,
    idleButtonHeight: document.querySelector('.vg-composer-preview .vg-entry-btn')?.getBoundingClientRect().height ?? 0,
    iconSize: document.querySelector('.vg-composer-preview .vg-entry-ico svg')?.getBoundingClientRect().height ?? 0,
  }
})
const composerStates = composerResult.states
check(composerStates.idle?.button === true && composerStates.idle?.panel === false,
  'an idle composer shows only the phone button')
check(composerStates.idle?.label.includes('开始'), 'the idle button starts the call', composerStates.idle?.label)
check(composerStates.idle?.buttonTitle === `开始语音通话 · ${RELEASE}`,
  'the idle phone button tooltip carries the release label', composerStates.idle?.buttonTitle)
check(composerStates.idle?.claimed === false, 'an idle call leaves the composer row alone')
check(composerStates.live?.panel === true && composerStates.live?.button === false,
  'a live call replaces the row with the call panel')
check(composerStates.live?.claimed === true, 'a live call asks the host to expand the composer')
check(composerStates.live?.title === `语音通话 ${RELEASE}`,
  'the panel keeps the call window title with the package release', composerStates.live?.title)
check(composerStates.live?.time === '01:23', 'the panel shows the running clock', composerStates.live?.time)
// Replies belong to the conversation transcript the host renders; showing them
// here too made every answer appear twice.
check(composerStates.live?.who?.join(',') === '你', 'the panel shows only your utterance', composerStates.live?.who)
check(!(composerStates.live?.text ?? []).some(line => String(line).includes('150')),
  'the panel does not repeat the reply', composerStates.live?.text)
check(composerStates.live?.controls === 3 && (composerStates.live?.hang ?? '').includes('挂断'),
  'the panel carries mute, speaker and hang-up', { controls: composerStates.live?.controls, hang: composerStates.live?.hang })
// The host only gives the seat room by switching it to the expanded class
// (flex:1) once onActiveChange(true) lands; here the seat is measured with
// that class applied, which is what a live call renders into.
// The real panel is absolutely positioned across the input card, so in this
// simplified harness it is at least as wide as the seat it belongs to (never
// narrower than the row that hosted it).
check((composerStates.live?.panelWidth ?? 0) >= (composerStates.live?.expandedWidth ?? 1) * 0.9,
  'the panel spans at least the full composer row',
  { panel: composerStates.live?.panelWidth, seat: composerStates.live?.expandedWidth })
const frame = composerStates.live?.frame
check(frame !== null && frame !== undefined && frame.border !== '0px',
  'the panel paints its own frame', frame?.border)
check(frame?.divider !== '0px', 'the panel draws its section dividers', frame?.divider)
check(frame?.textColor !== 'rgba(0, 0, 0, 0)', 'the panel resolves its text colour', frame?.textColor)
check(composerStates.live?.controlsInside === true,
  'the three controls sit inside the call panel', composerStates.live?.controlsInside)
// The panel no longer renders an AI row, so there is nothing to colour apart.
check(composerStates.autoMuted?.micAuto === true && composerStates.autoMuted?.micMutedLook === true,
  'an auto-muted call shows the microphone as muted',
  { auto: composerStates.autoMuted?.micAuto, look: composerStates.autoMuted?.micMutedLook })
check(composerStates.error?.panel === true && (composerStates.error?.error ?? '').includes('microphone'),
  'a failed call explains itself in the panel', composerStates.error?.error)
check(composerResult.idleButtonHeight > 20 && composerResult.idleButtonHeight <= 30,
  'the idle button keeps the composer control height', composerResult.idleButtonHeight)
check(composerResult.iconSize === 18, 'the phone glyph is 18px, like the neighbouring icons', composerResult.iconSize)
await page.waitForTimeout(320)
await page.evaluate(() => {
  // The panel fades in; settle every animation before the capture so the
  // buttons are painted at full opacity.
  for (const animation of document.getAnimations()) {
    if ((animation.animationName ?? '') === 'vgIn') {
      animation.pause()
      animation.currentTime = 480
    }
  }
  document.querySelectorAll('.vg-composer-preview').forEach((card, index) => {
    card.style.top = `${24 + index * 210}px`
  })
})
const preview = page.locator('.vg-composer-preview').first()
await preview.evaluate(el => el.style.top = '24px')
await page.screenshot({ path: join(SCREENSHOT_DIR, 'ui-composer.png'), clip: await page.evaluate(() => {
  const cards = [...document.querySelectorAll('.vg-composer-preview')]
  const first = cards[0].getBoundingClientRect()
  const last = cards[cards.length - 1].getBoundingClientRect()
  return { x: first.x - 8, y: first.y - 8, width: first.width + 16, height: last.bottom - first.top + 16 }
}) })
await page.evaluate(() => document.querySelectorAll('.vg-composer-preview').forEach(card => card.remove()))



// Freeze the CSS animations at one moment so the captured image is stable
// from run to run instead of catching the waveform at a random phase.
await page.evaluate(() => {
  for (const animation of document.getAnimations()) {
    const name = animation.animationName ?? ''
    if (name === 'vgIn') {
      animation.pause()
      animation.currentTime = 480
    }
  }
})
// Capture the real rendered window for the README.
await page.locator('.vg-call').screenshot({ path: join(SCREENSHOT_DIR, 'ui-call.png') })
// The compact bar and the collapsed pill are the two other sizes worth showing.
await page.evaluate(() => {
  const { channel, call, pill } = window.__vgSmoke
  call.querySelector('.vg-size').click()
  channel.update({ phase: 'listening', duration: 207, micMuted: false, speakerMuted: false, agentActive: false, agentMs: 0, activity: '' })
})
await page.locator('.vg-call').screenshot({ path: join(SCREENSHOT_DIR, 'ui-call-compact.png') })
await page.evaluate(() => window.__vgSmoke.call.querySelector('.vg-min').click())
await page.locator('.vg-pill').screenshot({ path: join(SCREENSHOT_DIR, 'ui-pill.png') })

const disposed = await page.evaluate(() => {
  window.__vgSmoke.dispose()
  window.__vgSmoke.disposeStyles()
  return {
    layer: document.querySelector('.vg-call-layer') === null,
    style: document.querySelector('style[data-plugin-css="dsh-voice-global/ui"]') === null,
  }
})
check(disposed.layer, 'disposal removes the call layer')
check(disposed.style, 'disposal removes the plugin stylesheet')

await browser.close()
console.log(failures === 0 ? '\nall UI smoke checks passed' : `\n${failures} UI smoke check(s) failed`)
process.exit(failures === 0 ? 0 : 1)
