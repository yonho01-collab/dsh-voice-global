#!/usr/bin/env node
/**
 * v0.10.3 voice preview, real Chromium AudioContext with --mute-audio.
 *
 * This is a graph callback check, not physical audibility or an output
 * capture: the click is a Playwright trusted click, the context is the
 * browser's real AudioContext, and the three fixed PCM16 blocks must reach
 * real `ended` and S4. No microphone, network, credential or user profile is
 * touched. `--mute-audio` only keeps the machine silent.
 */
import { browserTooling, buildRealReactBundle, openVoicePreviewPage } from './voice-preview-harness.mjs'

const tooling = browserTooling()
if (!tooling.available) {
  console.log(`skip ${tooling.reason}`)
  process.exit(0)
}

let failures = 0
function check(condition, label, detail) {
  if (condition) {
    console.log('ok  ', label)
    return
  }
  failures += 1
  console.error('FAIL', label, detail === undefined ? '' : JSON.stringify(detail))
}

const bundle = await buildRealReactBundle()
const launch = { headless: true, args: ['--mute-audio', '--autoplay-policy=user-gesture-required'] }
if (tooling.chrome) launch.executablePath = tooling.chrome
const browser = await tooling.chromium.launch(launch)
const { page, errors } = await openVoicePreviewPage(browser, bundle.bundlePath, {
  viewport: { width: 760, height: 980 },
})

// openVoicePreviewPage installs the deterministic double for the UI state
// suite. For this check, restore the browser's real constructor before the
// preview is created; a thin Proxy records the real instances without
// changing their behaviour or prototype.
const restored = await page.evaluate(() => {
  const H = window.__vgPreviewHarness
  if (!H.realAudioContext) return false
  window.__realPreviewContexts = []
  const Real = H.realAudioContext
  window.AudioContext = new Proxy(Real, {
    construct(target, args) {
      const context = Reflect.construct(target, args, target)
      window.__realPreviewContexts.push(context)
      return context
    },
  })
  return true
})
check(restored, 'the page can restore the browser real AudioContext before mounting')

await page.evaluate(() => window.__vgPreviewHarness.mount({
  width: 610, provider: 'deepseek', configured: ['DEEPSEEK_API_KEY'],
}))
await page.locator('.vt-btn').click()
await page.waitForTimeout(50)
check(await page.evaluate(() => window.__vgPreviewHarness.calls().synthesize) === 1,
  'the trusted click starts exactly one synthesis request')
await page.evaluate(() => {
  const H = window.__vgPreviewHarness
  H.pushBlock(0)
  H.pushBlock(1)
  H.pushBlock(2)
  H.endStream()
})
const done = await page.evaluate(() => window.__vgPreviewHarness.waitForKind('done', 5000))
await page.waitForTimeout(100)
const snap = await page.evaluate(() => ({
  dom: window.__vgPreviewHarness.dom(),
  calls: window.__vgPreviewHarness.calls(),
  contexts: window.__realPreviewContexts.map(context => ({
    state: context.state,
    time: context.currentTime,
  })),
}))
check(done && snap.dom.kind === 'done'
  && snap.dom.statusText === '已播放完成 · 服务商：DeepSeek'
  && snap.dom.statusSub === '没听到？检查系统音量和输出设备',
'real AudioContext finishes all three blocks and reaches S4', snap.dom)
check(snap.calls.synthesize === 1
  && snap.contexts.length === 1
  && snap.contexts[0].state === 'closed'
  && snap.contexts[0].time > 0.28,
'real context played past the three 100 ms blocks, ended naturally and closed',
snap.contexts)
check(errors.length === 0, 'the real-audio page ran with no browser script errors', errors)

await browser.close()
if (failures > 0) {
  console.error(`\n${failures} real audio context check(s) failed`)
  process.exit(1)
}
console.log('\nall real AudioContext checks passed')
