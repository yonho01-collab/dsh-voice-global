#!/usr/bin/env node
/**
 * v0.10.3 voice preview, in the real built client on real React 19.
 *
 * The reusable offline harness (voice-preview-harness.mjs) mounts the built
 * client.js with in-page fake speech/credential/call services and a
 * deterministic AudioContext clock, driven by the fixed PCM16 fixture. This is
 * simulated output, not output capture or evidence of physical audibility.
 * Nothing here reads a real credential, session, microphone or audio device,
 * and nothing sends a network request.
 */
import { browserTooling, launchVoicePreviewBrowser, openVoicePreviewPage } from './voice-preview-harness.mjs'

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

const TEXT = '你好，这是一段语音测试。'
const { browser, bundlePath } = await launchVoicePreviewBrowser()
const { context, page, errors } = await openVoicePreviewPage(browser, bundlePath, {
  viewport: { width: 760, height: 980 },
})

const mount = options => page.evaluate(opts => window.__vgPreviewHarness.mount(opts), options)
const dom = () => page.evaluate(() => window.__vgPreviewHarness.dom())
const calls = () => page.evaluate(() => window.__vgPreviewHarness.calls())
const audio = () => page.evaluate(() => window.__vgPreviewHarness.audio())
const clickPreview = async (waitMs = 30) => {
  await page.evaluate(ms => window.__vgPreviewHarness.clickPreview(ms), waitMs)
  return dom()
}
const waitKind = (kind, timeout = 2500) =>
  page.evaluate(([wanted, ms]) => window.__vgPreviewHarness.waitForKind(wanted, ms), [kind, timeout])
const pushBlocks = async () => {
  await page.evaluate(() => {
    const h = window.__vgPreviewHarness
    h.pushBlock(0)
  })
  return waitKind('playing', 1500)
}
const finishStream = async () => {
  const immediate = await page.evaluate(() => {
    const h = window.__vgPreviewHarness
    h.pushBlock(1)
    h.pushBlock(2)
    h.endStream()
    return h.dom()
  })
  await page.waitForFunction(() => window.__vgPreviewHarness.audio().starts.length >= 3, null, { timeout: 1200 })
  await page.evaluate(() => window.__vgPreviewHarness.advanceAudio(0.5))
  const done = await waitKind('done', 3000)
  return { immediate, done, dom: await dom() }
}

// ---------------------------------------------------------------- S1 → S4
{
  const s1 = await mount({ width: 610 })
  check(s1.kind === 'idle' && s1.statusText === '尚未试听 · 当前生效服务商：DeepSeek',
    'real page starts at S1 with the saved provider', s1)
  check(s1.buttonText === '试听声音' && s1.buttonDisabled === false,
    'S1 has the enabled 试听声音 action', s1)
  check(s1.headerText === '已保存' && s1.headerState === 'saved',
    'the page header stays save-state only at S1', s1)
  check((await calls()).synthesize === 0, 'mount does not synthesize before the click')

  const aria = await page.evaluate(() => {
    const status = document.querySelector('.vt-status')
    const icon = document.querySelector('.vt-ic')
    return {
      role: status?.getAttribute('role'),
      live: status?.getAttribute('aria-live'),
      iconHidden: icon?.getAttribute('aria-hidden'),
    }
  })
  check(aria.role === 'status' && aria.live === 'polite' && aria.iconHidden === 'true',
    'the state line is a polite status and its icon is hidden from assistive tech', aria)

  const s2 = await clickPreview(60)
  check(s2.kind === 'preparing' && s2.statusText === '正在准备声音…'
    && !s2.statusText.includes('服务商'), 'S2 before the first chunk does not guess a provider', s2)
  check(s2.buttonText === '正在准备…' && s2.buttonDisabled === true,
    'S2 disables the action and relabels it', s2)
  let c = await calls()
  check(c.synthesize === 1 && c.requests.length === 1
    && JSON.stringify(c.requests[0]) === JSON.stringify({ text: TEXT }),
  'one click sends exactly one synthesize({text}) request', c)

  check(await pushBlocks(), 'the first fixed PCM block starts playback')
  const s3 = await dom()
  check(s3.kind === 'playing' && s3.statusText === '正在播放… · 服务商：DeepSeek',
    'S3 shows the actual provider from the first audio chunk', s3)
  check(s3.buttonText === '正在播放…' && s3.buttonDisabled === true,
    'S3 disables the action and relabels it', s3)
  let a = await audio()
  check(a.sources === 1 && a.starts.length === 1 && Math.abs(a.starts[0].duration - 0.1) < 0.002,
    'the browser scheduled the fixture PCM at its natural 100 ms duration', a)

  const finished = await finishStream()
  check(finished.immediate.kind === 'playing',
    'stream done alone is not S4 while the last audio source has not ended', finished.immediate)
  check(finished.done, 'the last audio source ended and the page reached S4')
  check(finished.dom.kind === 'done'
    && finished.dom.statusText === '已播放完成 · 服务商：DeepSeek'
    && finished.dom.statusSub === '没听到？检查系统音量和输出设备',
  'S4 shows completion, the actual provider and the volume hint', finished.dom)
  check(finished.dom.buttonText === '试听声音' && finished.dom.buttonDisabled === false,
    'S4 re-enables the replay action', finished.dom)
  c = await calls()
  a = await audio()
  check(c.synthesize === 1 && c.requests.length === 1 && c.aborts === 0,
    'the completed preview did not retry or abort', c)
  check(a.starts.length === 3 && a.ended === 3 && a.stops === 0
    && a.starts.every(item => Math.abs(item.duration - 0.1) < 0.002),
  'all three fixture blocks were scheduled and ended naturally', a)

  const replay = await clickPreview(60)
  check(replay.kind === 'preparing' && (await calls()).synthesize === 2,
    '试听声音 after S4 starts a fresh, single request', replay)
  await pushBlocks()
  const replayDone = await finishStream()
  check(replayDone.done && replayDone.dom.statusText === '已播放完成 · 服务商：DeepSeek',
    'the replay also completes through the deterministic audio clock', replayDone.dom)
}

// ------------------------------------------------ keyboard/ARIA entry point
{
  await mount({ width: 610 })
  await page.locator('.vt-btn').focus()
  check(await page.evaluate(() => document.activeElement === document.querySelector('.vt-btn')),
    'the real button can receive keyboard focus')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(60)
  const afterKey = await dom()
  const c = await calls()
  check(afterKey.kind === 'preparing' && c.synthesize === 1,
    'Enter on the focused real button starts one preview', { afterKey, calls: c })
  const active = await page.evaluate(() => ({
    tag: document.activeElement?.tagName,
    className: document.activeElement?.className ?? '',
    role: document.activeElement?.getAttribute?.('role') ?? '',
  }))
  check(active.role !== 'status' && !String(active.className).includes('vt-status'),
    'the status line does not take focus after the keyboard action', active)
}

// ------------------------------- N1 mismatch + same-tick double click + save
{
  await mount({ width: 610 })
  await page.evaluate(() => window.__vgPreviewHarness.setTtsProvider('豆包'))
  const dirty = await dom()
  check(dirty.kind === 'idle' && dirty.statusText === '尚未试听 · 当前生效服务商：DeepSeek',
    'an unsaved provider draft does not change the saved provider in S1', dirty)
  check(dirty.notice.includes('已保存的配置（DeepSeek）')
    && dirty.headerState === 'dirty' && /未保存的改动 1 项/.test(dirty.headerText),
  'changing the TTS draft shows the N1 notice and the dirty header', dirty)
  check(dirty.buttonDisabled === false, 'N1 does not disable the preview action', dirty)

  await page.evaluate(() => window.__vgPreviewHarness.clickPreviewTwice(80))
  let c = await calls()
  const double = await dom()
  check(double.kind === 'preparing' && c.synthesize === 1,
    'two same-tick clicks produce exactly one in-flight request', { double, calls: c })
  check(double.notice === '', 'N1 is not overlaid while S2 is in flight', double)
  check(c.requests[0] && Object.keys(c.requests[0]).join(',') === 'text'
    && !JSON.stringify(c.requests[0]).includes('doubao'),
  'the request carries the fixed sentence only, not the provider draft', c.requests)

  await page.evaluate(() => window.__vgPreviewHarness.pushBlock(0))
  await waitKind('playing', 1500)
  const play = await dom()
  check(play.kind === 'playing' && play.statusText === '正在播放… · 服务商：DeepSeek',
    'the in-flight preview still uses the saved provider, not the draft', play)
  const done = await finishStream()
  check(done.done && done.dom.statusText === '已播放完成 · 服务商：DeepSeek'
    && done.dom.notice.includes('已保存的配置（DeepSeek）'),
  'after S4 the N1 notice returns and still names the saved provider', done.dom)
  c = await calls()
  check(c.synthesize === 1 && (await audio()).starts.length === 3,
    'the double-click run scheduled only one set of three sources', await audio())

  await page.evaluate(() => window.__vgPreviewHarness.clickSave())
  const saved = await dom()
  c = await calls()
  check(saved.kind === 'idle' && saved.statusText === '尚未试听 · 当前生效服务商：豆包',
    'saving the provider refreshes the card to S1 with the new saved provider', saved)
  check(saved.notice === '' && saved.headerState === 'saved' && saved.headerText === '已保存',
    'saving clears N1 and returns the header to 已保存', saved)
  check(saved.buttonDisabled === false && c.update === 1
    && c.updateValues[0]?.ttsProvider === 'doubao' && c.formValue.ttsProvider === 'doubao',
  'the provider update went through the settings form', c)
  check(c.credentialSet === 0, 'saving a provider did not write a credential')
  check(c.synthesize === 1, 'saving invalidated the old S4 result without a new request')

  const next = await clickPreview(60)
  check(next.kind === 'preparing' && (await calls()).synthesize === 2,
    'the next preview starts after the saved-provider refresh', next)
  await page.evaluate(() => window.__vgPreviewHarness.pushBlock(0))
  await waitKind('playing', 1500)
  const newPlay = await dom()
  check(newPlay.statusText === '正在播放… · 服务商：豆包',
    'the next run uses the newly saved provider from its real audio chunk', newPlay)
  const newDone = await finishStream()
  check(newDone.done && newDone.dom.statusText === '已播放完成 · 服务商：豆包',
    'the next run completes as 豆包', newDone.dom)
}

// ------------------------------------------------------- S6 missing / unknown
{
  const missing = await mount({ width: 610, configured: [] })
  check(missing.kind === 'unconfigured'
    && missing.statusText === '未配置可用于合成的凭据，先在下方配置后再试听'
    && missing.statusSub === '当前生效服务商：DeepSeek · 不会发起请求',
  'S6 names the missing credentials and sends no request', missing)
  check(missing.buttonDisabled === true && missing.buttonText === '试听声音',
    'S6 disables 试听声音', missing)
  await page.evaluate(() => document.querySelector('.vt-btn').click())
  await page.waitForTimeout(60)
  check((await calls()).synthesize === 0, 'a disabled S6 button sends zero synthesize requests')

  await mount({ width: 610, catalogMode: 'throw' })
  await page.waitForFunction(() => window.__vgPreviewHarness.dom().headerState === 'read-error', null, { timeout: 2500 })
  const broken = await dom()
  check(broken.kind === 'unconfigured'
    && broken.statusText === '无法确认可用的语音合成配置，请检查语音服务后再试听',
  'a failed catalog read shows the neutral unconfirmable state', broken)
  check(broken.headerState === 'read-error' && broken.headerText === '语音服务配置读取失败',
    'a failed read never claims 已保存 in the header', broken)
  check(broken.buttonDisabled === true, 'S6 unknown disables the preview action')
  const leaked = await page.evaluate(() => document.body.innerText.includes('catalog-secret-token'))
  check(!leaked && (await calls()).synthesize === 0,
    'a catalog error stays out of the DOM and sends no request')

  await mount({ width: 610, describeMode: 'nonboolean' })
  await page.waitForFunction(() => window.__vgPreviewHarness.dom().headerState === 'read-error', null, { timeout: 2500 })
  const malformed = await dom()
  check(malformed.kind === 'unconfigured'
    && malformed.statusText === '无法确认可用的语音合成配置，请检查语音服务后再试听'
    && malformed.headerState === 'read-error',
  'a malformed describe result is unknown, not guessed as configured', malformed)
  check((await calls()).synthesize === 0, 'a malformed describe result sends no request')
}

// ------------------------------------------- S5 rejected / decode / no-audio
{
  const rejected = await mount({ width: 610, synthMode: 'rejected' })
  await clickPreview(60)
  await waitKind('fail', 1000)
  const failed = await dom()
  check(failed.kind === 'fail' && failed.statusText === '播放失败 · 服务商：DeepSeek'
    && failed.statusSub === '服务商拒绝了这次合成：凭据被拒，或额度不可用。',
  'S5 rejected shows the provider and readable credential/quota reason', failed)
  check(failed.buttonText === '重试' && failed.buttonDisabled === false,
    'S5 offers an enabled 重试 action', failed)
  const c = await calls()
  check(c.synthesize === 1 && (await audio()).starts.length === 0,
    'a rejected request does not play or auto-retry', { calls: c, audio: await audio() })
  check(!(await page.evaluate(() => document.body.innerText.includes('provider-secret-token'))),
    'the raw provider error message is not shown')
  await page.waitForTimeout(120)
  check((await calls()).synthesize === 1, 'S5 does not retry by itself after a pause')

  await page.evaluate(() => window.__vgPreviewHarness.setSynthMode('stream'))
  const retry = await clickPreview(60)
  check(retry.kind === 'preparing' && (await calls()).synthesize === 2,
    '重试 starts one new request after the user action', retry)
  await page.evaluate(() => window.__vgPreviewHarness.pushBlock(0))
  await waitKind('playing', 1500)
  const retryDone = await finishStream()
  check(retryDone.done && retryDone.dom.statusText === '已播放完成 · 服务商：DeepSeek',
    'the retried request can complete normally', retryDone.dom)

  await mount({ width: 610 })
  await clickPreview(60)
  await page.evaluate(() => window.__vgPreviewHarness.pushBlock(0, { sampleRate: 0 }))
  await waitKind('fail', 1200)
  const badAudio = await dom()
  check(badAudio.kind === 'fail'
    && badAudio.statusSub === '音频无法播放：解码失败，或系统输出设备不可用。',
  'an invalid sample rate enters S5 decode and does not display success', badAudio)
  check((await calls()).synthesize === 1 && (await audio()).starts.length === 0,
    'a decode failure schedules no Web Audio source')

  await mount({ width: 610 })
  await clickPreview(60)
  await page.evaluate(() => window.__vgPreviewHarness.endStream())
  await waitKind('fail', 1200)
  const empty = await dom()
  check(empty.kind === 'fail' && empty.statusSub === '语音服务没有返回音频，请再试一次。',
    'a stream that ends without audio is S5 no-audio, not S4', empty)
}

// --------------------------------------------------------- S5 first timeout
{
  await mount({ width: 610 })
  const started = await clickPreview(60)
  check(started.kind === 'preparing', 'the timeout case reaches S2 before its wait')
  const timedOut = await waitKind('fail', 17000)
  const failed = await dom()
  check(timedOut && failed.kind === 'fail'
    && failed.statusSub === '合成超时：15 秒内没有返回音频。',
  '15 s without a first chunk enters S5 with the fixed timeout sentence', failed)
  check(failed.buttonText === '重试' && failed.buttonDisabled === false,
    'the first-chunk timeout leaves S5 retryable')
  check((await calls()).synthesize === 1 && (await audio()).starts.length === 0,
    'the timeout does not auto-retry or schedule audio')
}

// ------------------------------------- S7 preemption and return to S1
{
  await mount({ width: 610 })
  await clickPreview(60)
  await page.evaluate(() => window.__vgPreviewHarness.pushBlock(0))
  await waitKind('playing', 1500)
  await page.evaluate(() => window.__vgPreviewHarness.activateCall(true))
  const call = await dom()
  let c = await calls()
  let a = await audio()
  check(call.kind === 'call' && call.statusText === '通话中不可试听，挂断后再试'
    && call.statusSub === '当前生效服务商：DeepSeek',
  'a call starting during S3 shows S7 and the saved provider', call)
  check(call.buttonDisabled === true, 'S7 disables the preview action')
  check(c.aborts >= 1 && c.returns >= 1 && a.starts.length === 1 && a.stops >= 1,
    'the call aborts the request, returns the stream and stops the scheduled source',
    { calls: c, audio: a })
  const latePush = await page.evaluate(() => {
    const h = window.__vgPreviewHarness
    return { pushed: h.pushBlock(1), ended: h.endStream() }
  })
  await page.waitForTimeout(120)
  const stillCall = await dom()
  check(latePush.pushed === false && stillCall.kind === 'call' && (await audio()).starts.length === 1,
    'a late chunk after the call preemption cannot start or show S4', { latePush, stillCall })

  await page.evaluate(() => window.__vgPreviewHarness.activateCall(false))
  const back = await waitKind('idle', 2500)
  const s1 = await dom()
  c = await calls()
  check(back && s1.kind === 'idle' && s1.statusText === '尚未试听 · 当前生效服务商：DeepSeek'
    && s1.buttonDisabled === false,
  'hanging up clears the result and returns to S1 with the saved provider', s1)
  check(c.synthesize === 1, 'hanging up does not start a new synthesize request')

  await mount({ width: 610, callActive: true })
  const atMount = await dom()
  await page.evaluate(() => document.querySelector('.vt-btn').click())
  await page.waitForTimeout(40)
  check(atMount.kind === 'call' && atMount.buttonDisabled === true
    && (await calls()).synthesize === 0,
  'a call already active at mount is S7 and cannot synthesize', atMount)
}

// ------------------------------------------- tab unmount / remount cleanup
{
  await mount({ width: 610 })
  await clickPreview(60)
  await page.evaluate(() => window.__vgPreviewHarness.pushBlock(0))
  await waitKind('playing', 1500)
  await page.evaluate(() => window.__vgPreviewHarness.clickTab('通用'))
  const gone = await dom()
  const c = await calls()
  const a = await audio()
  check(gone.exists === false, 'switching away from 语音服务 unmounts the preview card')
  check(c.aborts >= 1 && c.returns >= 1 && a.starts.length === 1 && a.stops >= 1,
    'switching tabs stops the source, rejects the stream and closes the run',
    { calls: c, audio: a })
  const late = await page.evaluate(() => window.__vgPreviewHarness.pushBlock(1))
  await page.waitForTimeout(80)
  check(late === false, 'a late chunk after the tab switch is not scheduled')

  await page.evaluate(() => window.__vgPreviewHarness.clickTab('语音服务'))
  const remounted = await waitKind('idle', 2500)
  const back = await dom()
  check(remounted && back.kind === 'idle'
    && back.statusText === '尚未试听 · 当前生效服务商：DeepSeek'
    && back.buttonDisabled === false,
  'returning to 语音服务 mounts a fresh S1, not the cancelled result', back)
  check((await calls()).synthesize === 1 && (await audio()).starts.length === 1,
    'the tab round-trip did not issue another request or schedule another source',
    { calls: await calls(), audio: await audio() })
}

// --------------------------- narrow (<=400px) long rejection reason
{
  await page.setViewportSize({ width: 360, height: 800 })
  await page.evaluate(() => window.__vgPreviewHarness.mountCard({
    width: 360, responsive: true, synthMode: 'rejected',
  }))
  await clickPreview(60)
  await waitKind('fail', 1000)
  const narrow = await dom()
  check(narrow.kind === 'fail'
    && narrow.statusSub === '服务商拒绝了这次合成：凭据被拒，或额度不可用。检查下方合成凭据后再试。',
  'the narrow card shows the complete guidance sentence from the narrow design', narrow)
  check(narrow.cardWidth === 360 && narrow.buttonText === '重试' && narrow.buttonDisabled === false,
    'the narrow card keeps its width and retry action', narrow)
  await page.setViewportSize({ width: 760, height: 980 })
}

check(errors.length === 0, 'the real page ran with no browser script errors', errors)
await browser.close()
if (failures > 0) {
  console.error(`\n${failures} voice preview real-React check(s) failed`)
  process.exit(1)
}
console.log('\nall voice preview real-React checks passed')
