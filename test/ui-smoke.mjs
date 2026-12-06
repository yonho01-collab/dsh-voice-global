/**
 * Browser smoke test for the phone-style call window.
 *
 * The pipeline simulation has no DOM, so the window's own rendering, drag,
 * mute controls, collapse behavior and cleanup are exercised here in a real
 * headless Chromium: client.js is loaded with the module-loader stub, the real
 * `attachDock` builds its DOM, and the script drives channel snapshots.
 *
 * Run with `npm run test:ui`. Playwright and a Chromium build are resolved from
 * the environment (same overrides as the e2e scripts); when neither is
 * available the script reports a skip instead of failing a machine without a
 * browser.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'

const here = dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)
const PLAYWRIGHT = process.env.VG_PLAYWRIGHT
  || '/Users/yonhochen/.npm/_npx/31e32ef8478fbf80/node_modules/playwright'
const CHROME = process.env.VG_CHROME
  || '/Users/yonhochen/Library/Caches/ms-playwright/chromium-1217/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'

let chromium
try {
  ({ chromium } = require(PLAYWRIGHT))
} catch {
  console.log('skipped: Playwright is not available (set VG_PLAYWRIGHT to run this smoke test)')
  process.exit(0)
}

let browser
try {
  browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--autoplay-policy=no-user-gesture-required'] })
} catch (error) {
  console.log(`skipped: Chromium is not available (${String(error?.message ?? error).split('\n')[0]})`)
  process.exit(0)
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

const result = await page.evaluate(() => {
  const spec = window.__vgCaptured
  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState: value => [typeof value === 'function' ? value() : value, () => {}],
    useEffect: () => {},
  }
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
  const scene = document.querySelector('.vg-scene')
  const controls = [...document.querySelectorAll('.vg-ctl')]
  const out = {}
  const visible = element => element !== null && !element.hidden

  out.idleHidden = !visible(call) && !visible(pill)
  channel.update({ phase: 'listening', duration: 83, micMuted: false, speakerMuted: false })
  out.listeningVisible = visible(call)
  out.status = call.querySelector('.vg-status').textContent
  out.timer = call.querySelector('.vg-timer').textContent
  out.timerVisible = call.querySelector('.vg-timer-row') !== null && call.querySelector('.vg-timer').getBoundingClientRect().height > 8
  out.animationMode = call.dataset.mode
  out.rect = call.getBoundingClientRect().toJSON()
  out.waveWherePhoneWas = (() => {
    const stage = call.querySelector('.vg-stage')
    const wrap = call.querySelector('.vg-wave-wrap')
    return wrap !== null && [...stage.children].indexOf(wrap) === 0
  })()

  // Skin button flips the surface and persists it.
  out.skinInitial = call.dataset.skin
  call.querySelector('.vg-skin').click()
  out.skinAfter = call.dataset.skin
  out.skinStored = (() => {
    try { return JSON.parse(localStorage.getItem('dsh.voice-global.settings') ?? '{}').skin } catch { return null }
  })()
  call.querySelector('.vg-skin').click()

  // Collapse to the pill and come back.
  call.querySelector('.vg-min').click()
  out.collapsed = !visible(call) && visible(pill)
  out.pillTimer = pill.querySelector('.vg-pill-time').textContent
  out.pillStatus = pill.querySelector('.vg-pill-name').textContent
  pill.click()
  out.expandedAgain = visible(call) && !visible(pill)

  // One microphone control; speaker mute is no longer shown.
  controls[0].click()
  out.micMuted = channel.getSnapshot().micMuted === true && controls[0].classList.contains('on')
  out.controlCount = controls.length
  const micRect = controls[0].getBoundingClientRect()
  const hangRect = call.querySelector('.vg-hang').getBoundingClientRect()
  out.sameControlRow = Math.abs(micRect.top - hangRect.top) <= 4
  channel.update({ userText: '预识别还能再提前吗？', assistantText: '可以，把预识别静音调到 150 毫秒。' })
  out.sceneText = scene.textContent
  out.sceneHeight = scene.getBoundingClientRect().height

  // Timer follows the channel clock.
  channel.update({ duration: 125 })
  out.timerUpdated = call.querySelector('.vg-timer').textContent === '02:05'

  // A turn running from any client shows analysis + elapsed time.
  channel.update({ phase: 'speaking', agentActive: true, agentMs: 32000, activity: '' })
  out.analyzingStatus = call.querySelector('.vg-status').textContent
  out.workingDetail = call.querySelector('.vg-detail').textContent

  // While a tool runs, the status line shows elapsed time and what it is doing.
  channel.update({ phase: 'thinking', stage: 'sent', waitedMs: 19000, activity: '正在写文件 package.json', agentActive: false, agentMs: 0 })
  out.workingStatus = call.querySelector('.vg-status').textContent

  // Auto-mute shows its own label and status while the mic stays off.
  channel.update({ phase: 'listening', micMuted: false, autoMuted: true })
  out.autoMuteLabel = controls[0].querySelector('.vg-ctl-label').textContent
  out.autoMuteStatus = call.querySelector('.vg-status').textContent
  channel.update({ phase: 'speaking', micMuted: false, autoMuted: false })
  out.styleInstalled = document.querySelector('style[data-plugin-css="dsh-voice-global/ui"]') !== null
  window.__vgSmoke = { channel, call, pill, controls, scene, dispose, disposeStyles }
  return out
})

check(result.idleHidden, 'idle leaves the call window and pill hidden')
check(result.listeningVisible, 'starting a call shows the window')
check(result.status === '在听 · 直接说话', 'the status mirrors the channel', result.status)
check(result.timerVisible, 'the call timer stays visible in the window')
check(result.timer === '01:23', 'the timer formats the call duration', result.timer)
check(result.animationMode === 'listening', 'the window carries the visual mode', result.animationMode)
check(result.skinInitial === 'night' && result.skinAfter === 'paper' && result.skinStored === 'paper',
  'the skin button switches and remembers the paper skin', { initial: result.skinInitial, after: result.skinAfter, stored: result.skinStored })
check(result.waveWherePhoneWas, 'the waveform takes the old phone-icon slot')
check(result.collapsed, 'the minimize control collapses to the pill')
check(result.pillTimer === '01:23', 'the pill keeps the timer', result.pillTimer)
check(result.pillStatus === '通话中', 'the pill names the call state', result.pillStatus)
check(result.expandedAgain, 'clicking the pill restores the window')
check(result.micMuted, 'the microphone control mutes the channel')
check(result.controlCount === 2 && result.sameControlRow, 'mute and hang-up share one row', { controls: result.controlCount, sameRow: result.sameControlRow })
check(result.sceneText.includes('150') && result.sceneHeight > 60, 'the transcript is always visible and readable', { text: result.sceneText, height: result.sceneHeight })
check(result.timerUpdated, 'the clock updates from the channel snapshot', result.timerUpdated)
check(result.analyzingStatus === '正在分析请求' && result.workingDetail.includes('深度求索中') && result.workingDetail.includes('32 秒'),
  'the window mirrors the main-chat working status', { status: result.analyzingStatus, detail: result.workingDetail })
check(result.workingStatus.includes('深度求索中') && result.workingStatus.includes('19 秒') && result.workingStatus.includes('写文件'),
  'the status shows elapsed time and current tool work', result.workingStatus)
check(result.autoMuteLabel === '自动静音' && result.autoMuteStatus.includes('自动静音'),
  'auto-mute is visible on the mic control and status', { label: result.autoMuteLabel, status: result.autoMuteStatus })
check(result.styleInstalled, 'the plugin stylesheet is installed once')

// Drag with a real pointer: the head is the window handle. Wait out the
// entrance animation so the measured rectangle is the settled one.
await page.waitForTimeout(320)
const settled = await page.evaluate(() => {
  const rect = window.__vgSmoke.call.getBoundingClientRect()
  return { width: rect.width, height: rect.height }
})
check(Math.round(settled.width) === 275 && Math.round(settled.height) === 495,
  'the window is the 275x495 card', settled)
const box = await page.locator('.vg-grip').boundingBox()
const beforeDrag = await page.evaluate(() => {
  const rect = window.__vgSmoke.call.getBoundingClientRect()
  return { left: rect.left, top: rect.top }
})
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
await page.mouse.down()
await page.mouse.move(box.x + box.width / 2 - 60, box.y + box.height / 2 + 24, { steps: 6 })
await page.mouse.up()
const afterDrag = await page.evaluate(() => {
  const rect = window.__vgSmoke.call.getBoundingClientRect()
  const stored = (() => {
    try { return JSON.parse(localStorage.getItem('dsh.voice-global.window') ?? '{}') } catch { return null }
  })()
  return { left: rect.left, top: rect.top, stored }
})
check(
  Math.abs((afterDrag.left - beforeDrag.left) + 60) <= 2 && Math.abs((afterDrag.top - beforeDrag.top) - 24) <= 2,
  'the head drags the window',
  { beforeDrag, afterDrag },
)
check(Number.isFinite(afterDrag.stored?.x) && Number.isFinite(afterDrag.stored?.y),
  'the dragged position is remembered', afterDrag.stored)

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

const wave = await page.evaluate(() => {
  const container = window.__vgSmoke.call.querySelector('.vg-wave')
  const bars = [...container.querySelectorAll('i')]
  const first = bars[0]?.getBoundingClientRect()
  return {
    count: bars.length,
    display: getComputedStyle(container).display,
    barDisplay: bars[0] === undefined ? null : getComputedStyle(bars[0]).display,
    width: first?.width ?? 0,
    height: first?.height ?? 0,
    color: bars[0] === undefined ? null : getComputedStyle(bars[0]).backgroundColor,
    rect: container.getBoundingClientRect().toJSON(),
    inner: first?.toJSON?.() ?? null,
  }
})
check(wave.count === 24 && wave.width > 1 && wave.height > 2,
  'the waveform renders visible bars', wave)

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
    time: expanded.querySelector('.vg-side-time')?.textContent ?? '',
    railClass: railButton?.className ?? '',
    dot: expanded.querySelector('.vg-side-dot') !== null,
  }
})

check(sidebarResult.hasButtons, 'the sidebar entry renders with the host content')
check(sidebarResult.label === '语音通话', 'the sidebar entry shows its label', sidebarResult.label)
check(sidebarResult.time === '03:21', 'the sidebar entry shows the live call time', sidebarResult.time)
check(sidebarResult.dot, 'the sidebar entry marks an active call')
check(sidebarResult.railClass.includes('rail'), 'the collapsed rail renders the icon-only variant', sidebarResult.railClass)
await page.locator('.vg-sidebar-preview').screenshot({ path: join(here, '..', 'docs', 'ui-sidebar.png') })
await page.evaluate(() => document.querySelector('.vg-sidebar-preview').remove())

// Freeze the CSS animations at one moment so the captured image is stable
// from run to run instead of catching the waveform at a random phase.
await page.evaluate(() => {
  for (const animation of document.getAnimations()) {
    const name = animation.animationName ?? ''
    if (name === 'vgBar' || name === 'vgRing' || name === 'vgIn') {
      animation.pause()
      animation.currentTime = 480
    }
  }
})
// Capture the real rendered window for the README.
await page.locator('.vg-call').screenshot({ path: join(here, '..', 'docs', 'ui-call.png') })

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
