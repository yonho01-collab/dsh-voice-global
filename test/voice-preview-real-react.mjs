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
  check(saved.buttonDisabled === false && c.mutate === 1
    && c.mutateArgCounts[0] === 1
    && JSON.stringify(c.mutateBatches[0])
      === JSON.stringify([{ op: 'set', path: ['ttsProvider'], value: 'doubao' }])
    && c.formValue.ttsProvider === 'doubao',
  'the provider update went through the shared form mutate API with one path-only op', c)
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

// ---------------- G976 P1: partial save keeps the accepted provider baseline
{
  await mount({ width: 610, credentialSetFailures: ['SPEECH_API_KEY'] })
  await clickPreview(20)
  await page.evaluate(() => window.__vgPreviewHarness.pushBlock(0))
  await waitKind('playing', 1500)
  await page.evaluate(() => window.__vgPreviewHarness.setTtsProvider('豆包'))
  await page.evaluate(() => window.__vgPreviewHarness.setCredential('bad-key-not-real'))
  await page.evaluate(() => window.__vgPreviewHarness.clickSave())
  const partial = await dom()
  let c = await calls()
  check(partial.kind === 'idle'
    && partial.statusText === '尚未试听 · 当前生效服务商：豆包'
    && partial.notice.includes('已保存的配置（豆包）'),
  'G976 P1: provider success + credential failure shows S1 with the accepted 豆包 provider',
  partial)
  check(partial.headerState === 'dirty' && partial.headerText === '未保存的改动 1 项'
    && partial.saveFailure === '保存失败：豆包 API Key未生效'
    && c.credentialSet === 0 && c.credentialSetAttempts === 1,
  'G976 P1: the remaining dirty count and persistent failure both name only the failed credential',
  { dom: partial, calls: c })
  check(c.mutate === 1 && c.formValue.ttsProvider === 'doubao' && c.synthesize === 1,
    'G976 P1: the provider update was accepted once and the old in-flight run was cancelled',
    c)
  check(await page.evaluate(() => window.__vgPreviewHarness.credentialInputValue()) === 'bad-key-not-real',
    'G976 P1: the failed credential draft stays for retry')

  await page.evaluate(() => window.__vgPreviewHarness.setCredential(''))
  const cleared = await dom()
  c = await calls()
  check(cleared.headerState === 'partial'
    && cleared.headerText === '已保存 1/2：豆包 API Key未生效'
    && cleared.saveFailure === '保存失败：豆包 API Key未生效'
    && cleared.notice === ''
    && cleared.statusText === '尚未试听 · 当前生效服务商：豆包',
  'G976 P1: clearing the failed input leaves the persistent failure and an honest partial header',
  cleared)
  check(c.mutate === 1 && cleared.buttonDisabled === false,
    'G976 P1: clearing the failed draft does not resubmit the saved provider', c)

  await page.evaluate(() => {
    window.__vgPreviewHarness.rt.options.credentialSetFailures = []
  })
  await page.evaluate(() => window.__vgPreviewHarness.setCredential('good-key-not-real'))
  await page.evaluate(() => window.__vgPreviewHarness.clickSave())
  const recovered = await dom()
  c = await calls()
  check(recovered.headerState === 'saved' && recovered.headerText === '已保存'
    && recovered.saveFailure === ''
    && recovered.notice === ''
    && recovered.statusText === '尚未试听 · 当前生效服务商：豆包',
  'G976 P1: retrying only the failed credential returns to a clean saved state', recovered)
  check(c.mutate === 1 && c.credentialSet === 1 && c.credentialSetAttempts === 2,
    'G976 P1: the retry writes the credential without updating the already saved provider', c)

  // Opposite path: the credential write succeeds but the provider update rejects.
  await mount({ width: 610, mutateMode: 'reject' })
  await page.evaluate(() => window.__vgPreviewHarness.setTtsProvider('豆包'))
  await page.evaluate(() => window.__vgPreviewHarness.setCredential('good-key-not-real'))
  await page.evaluate(() => window.__vgPreviewHarness.clickSave())
  const providerRejected = await dom()
  c = await calls()
  check(providerRejected.kind === 'idle'
    && providerRejected.statusText === '尚未试听 · 当前生效服务商：DeepSeek'
    && providerRejected.notice.includes('已保存的配置（DeepSeek）')
    && providerRejected.headerText === '未保存的改动 1 项',
  'G976 P1 opposite: a rejected provider update keeps the saved DeepSeek baseline and one dirty draft',
  providerRejected)
  check(c.mutate === 1 && c.formValue.ttsProvider === 'deepseek'
    && c.credentialSet === 1 && c.credentialSetAttempts === 1,
  'G976 P1 opposite: the successful credential is cleared but the rejected provider is not adopted',
  c)
  check(providerRejected.saveFailure === '保存失败：厂商未生效',
    'G976 P1 opposite: a rejected mutate shows a persistent provider failure beside the dirty count',
    providerRejected)
  check(await page.evaluate(() => window.__vgPreviewHarness.credentialInputValue()) === '',
    'G976 P1 opposite: a successful credential draft is cleared even when the provider update fails')

  await page.evaluate(() => { window.__vgPreviewHarness.rt.options.mutateMode = 'ok' })
  await page.evaluate(() => window.__vgPreviewHarness.clickSave())
  const retriedProvider = await dom()
  c = await calls()
  check(retriedProvider.headerState === 'saved' && retriedProvider.headerText === '已保存'
    && retriedProvider.saveFailure === ''
    && retriedProvider.notice === ''
    && retriedProvider.statusText === '尚未试听 · 当前生效服务商：豆包',
  'G976 P1 opposite: retrying the rejected provider update saves it once', retriedProvider)
  check(c.mutate === 2 && c.credentialSet === 1,
    'G976 P1 opposite: only the provider was retried; the credential was not written again', c)
}

// ------------------------- G976 P2: DeepSeek guidance uses the catalog ref
{
  await mount({
    width: 610,
    deepseekRef: 'TEAM_DEEPSEEK_KEY',
    configured: ['TEAM_DEEPSEEK_KEY', 'SPEECH_API_KEY'],
  })
  await page.evaluate(() => {
    window.__copied = null
    try {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: async text => { window.__copied = text } },
      })
    } catch { /* about:blank may not allow replacing it */ }
  })
  const setupLink = page.locator('a.sp-link').filter({ hasText: '去设置' }).first()
  const customTitle = await setupLink.getAttribute('title')
  await setupLink.click()
  await page.waitForTimeout(80)
  const customHint = await page.evaluate(() => ({
    hint: document.querySelector('.sp-hint')?.innerText ?? '',
    copied: window.__copied,
  }))
  check(customTitle.includes('TEAM_DEEPSEEK_KEY')
    && !customTitle.includes('DEEPSEEK_API_KEY')
    && customHint.copied === 'TEAM_DEEPSEEK_KEY'
    && customHint.hint.includes('TEAM_DEEPSEEK_KEY')
    && !customHint.hint.includes('DEEPSEEK_API_KEY'),
  'G976 P2: the DeepSeek settings link/copy hint uses the catalog credential ref, not the constant',
  { customTitle, customHint })

  await mount({ width: 610, deepseekRef: null, configured: ['SPEECH_API_KEY'] })
  await page.evaluate(() => {
    window.__copied = null
    try {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: async text => { window.__copied = text } },
      })
    } catch { /* about:blank may not allow replacing it */ }
  })
  const unknownLink = page.locator('a.sp-link').filter({ hasText: '去设置' }).first()
  const unknownTitle = await unknownLink.getAttribute('title')
  await unknownLink.click()
  await page.waitForTimeout(80)
  const unknownHint = await page.evaluate(() => ({
    hint: document.querySelector('.sp-hint')?.innerText ?? '',
    copied: window.__copied,
  }))
  check(!unknownTitle.includes('DEEPSEEK_API_KEY')
    && unknownHint.copied === null
    && !unknownHint.hint.includes('DEEPSEEK_API_KEY')
    && unknownHint.hint.includes('Harness 设置 → 凭据'),
  'G976 P2: without a catalog ref the guidance invents no credential name and copies nothing',
  { unknownTitle, unknownHint })
}

// ---------------- G976 P1: a provider draft created during save is not overwritten
{
  await mount({ width: 610 })
  await page.evaluate(() => window.__vgPreviewHarness.setTtsProvider('豆包'))
  await page.evaluate(() => window.__vgPreviewHarness.setCredential('during-save-key'))
  await page.evaluate(() => {
    const H = window.__vgPreviewHarness
    window.__setGate = { started: false, resolve: null }
    H.rt.remote.credentials.set = ref => new Promise(resolve => {
      window.__setGate.started = true
      window.__setGate.resolve = () => {
        H.rt.credentialStore.add(ref)
        resolve()
      }
    })
  })
  await page.evaluate(() => document.querySelector('.sp-save .sp-btn').click())
  await page.waitForFunction(() => window.__setGate?.started === true, null, { timeout: 2000 })
  await page.evaluate(() => window.__vgPreviewHarness.setTtsProvider('DeepSeek'))
  await page.evaluate(() => window.__setGate.resolve())
  await page.waitForFunction(() => {
    const button = document.querySelector('.sp-save .sp-btn')
    return button && !button.disabled
  }, null, { timeout: 2000 })
  await page.waitForTimeout(80)
  // The page's post-save 已保存 note is short-lived by design; wait for it to
  // clear before asserting the persistent dirty-count text.
  await page.waitForTimeout(1700)

  const draft = await dom()
  const c = await calls()
  const chosen = await page.evaluate(() => {
    const group = [...document.querySelectorAll('.sp-seg')]
      .find(node => node.getAttribute('aria-label') === '合成')
    return group?.querySelector('button[aria-pressed="true"]')?.innerText ?? ''
  })
  check(draft.statusText === '尚未试听 · 当前生效服务商：豆包'
    && draft.notice.includes('已保存的配置（豆包）')
    && draft.headerState === 'dirty' && draft.headerText === '未保存的改动 1 项',
  'G976 P1: a DeepSeek draft made while saving is preserved against the accepted 豆包 baseline',
  draft)
  check(chosen === 'DeepSeek' && c.mutate === 1 && c.formValue.ttsProvider === 'doubao'
    && await page.evaluate(() => window.__vgPreviewHarness.credentialInputValue()) === '',
  'G976 P1: the in-flight save commits only what it sent; the later DeepSeek draft stays unsaved',
  { chosen, calls: c })
}

// -------------------- G976 P2: local playback failure before any synthesize
{
  await mount({ width: 610 })
  await page.evaluate(() => window.__vgPreviewHarness.setAudioScenario({ create: 'throw' }))
  await page.evaluate(() => window.__vgPreviewHarness.clickPreview(40))
  const createdFail = await waitKind('fail', 1500)
  const createdDom = await dom()
  let c = await calls()
  let a = await audio()
  check(createdFail && createdDom.statusText === '播放失败'
    && createdDom.statusSub === '音频无法播放：系统阻止了播放。'
    && createdDom.buttonText === '重试' && createdDom.buttonDisabled === false,
  'G976 P2: a failed AudioContext construction shows a retryable local playback error', createdDom)
  check(c.synthesize === 0 && c.requests.length === 0 && a.contexts === 0,
    'G976 P2: a failed AudioContext construction sends zero synthesize requests', { calls: c, audio: a })
  check(!createdDom.statusSub.includes('凭据'),
    'G976 P2: the blocked message never points at credentials')

  await page.evaluate(() => window.__vgPreviewHarness.setAudioScenario(null))
  const createdRetry = await clickPreview(30)
  check(createdRetry.kind === 'preparing' && (await calls()).synthesize === 1,
    'G976 P2: retrying after clearing the local failure synthesizes once')
  await page.evaluate(() => window.__vgPreviewHarness.pushBlock(0))
  await waitKind('playing', 1500)
  const createdDone = await finishStream()
  check(createdDone.done && createdDone.dom.statusText === '已播放完成 · 服务商：DeepSeek',
    'G976 P2: the retry after a local failure completes normally', createdDone.dom)

  await mount({ width: 610 })
  await page.evaluate(() => window.__vgPreviewHarness.setAudioScenario({ resume: 'reject' }))
  await page.evaluate(() => window.__vgPreviewHarness.clickPreview(40))
  const rejectedFail = await waitKind('fail', 1500)
  const rejectedDom = await dom()
  c = await calls()
  a = await audio()
  check(rejectedFail && rejectedDom.statusSub === '音频无法播放：系统阻止了播放。'
    && rejectedDom.buttonText === '重试' && rejectedDom.buttonDisabled === false,
  'G976 P2: a rejected AudioContext resume shows a retryable local playback error', rejectedDom)
  check(c.synthesize === 0 && a.contexts === 1 && a.closes === 1,
    'G976 P2: a rejected resume sends zero synthesize requests and closes its context', { calls: c, audio: a })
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

// ---------------------- QA-F1: rc.4 ConfigFormController.mutate save path
{
  const extras = {
    speaker: 'fixture-speaker',
    speechRate: 5,
    pitch: 2,
    style: 'warm',
    sampleRate: 24000,
  }
  await mount({ width: 610, formExtras: extras, formRevision: 11 })
  const api = await page.evaluate(() => {
    const form = window.__vgPreviewHarness.rt.forms.get('dsh-voice-speech-doubao')
    return {
      keys: Object.keys(form).sort(),
      update: typeof form.update,
      mutate: typeof form.mutate,
      set: typeof form.set,
      unset: typeof form.unset,
    }
  })
  check(api.update === 'undefined' && api.mutate === 'function'
    && api.keys.includes('getSnapshot') && api.keys.includes('subscribe')
    && api.keys.includes('set') && api.keys.includes('unset'),
  'QA-F1: the test form is rc.4-shaped and has no update() escape hatch', api)

  await page.evaluate(() => window.__vgPreviewHarness.setTtsProvider('豆包'))
  await page.evaluate(() => window.__vgPreviewHarness.clickSave())
  let c = await calls()
  let state = await dom()
  check(state.headerState === 'saved' && state.headerText === '已保存'
    && state.saveFailure === '' && state.statusText === '尚未试听 · 当前生效服务商：豆包',
  'QA-F1: saving the synthesis provider succeeds through the built page', state)
  check(c.mutate === 1 && c.mutateArgCounts[0] === 1
    && c.mutateBatches[0].length === 1
    && JSON.stringify(c.mutateBatches[0][0])
      === JSON.stringify({ op: 'set', path: ['ttsProvider'], value: 'doubao' })
    && c.formRevision === 12 && c.formValue.ttsProvider === 'doubao',
  'QA-F1: one omitted-revision mutate carries only the top-level ttsProvider set op', c)
  check(c.credentialSet === 0
    && c.formValue.speaker === extras.speaker && c.formValue.speechRate === extras.speechRate
    && c.formValue.pitch === extras.pitch && c.formValue.style === extras.style
    && c.formValue.sampleRate === extras.sampleRate,
  'QA-F1: a provider save leaves unrelated saved fields untouched', c.formValue)

  await page.evaluate(() => window.__vgPreviewHarness.setTtsProvider('DeepSeek'))
  await page.evaluate(() => window.__vgPreviewHarness.clickSave())
  c = await calls()
  state = await dom()
  check(state.headerState === 'saved' && state.statusText === '尚未试听 · 当前生效服务商：DeepSeek'
    && c.mutate === 2 && c.mutateArgCounts[1] === 1
    && JSON.stringify(c.mutateBatches[1][0])
      === JSON.stringify({ op: 'set', path: ['ttsProvider'], value: 'deepseek' })
    && c.formRevision === 13 && c.formValue.ttsProvider === 'deepseek',
  'QA-F1: switching back to DeepSeek is the second single-field mutate', c)
  check(c.formValue.speaker === extras.speaker && c.formValue.speechRate === extras.speechRate
    && c.formValue.pitch === extras.pitch && c.formValue.style === extras.style
    && c.formValue.sampleRate === extras.sampleRate,
  'QA-F1: the second provider save still leaves every unrelated field intact', c.formValue)
}

{
  await mount({ width: 610, formExtras: { speaker: 'fixture-speaker', speechRate: 5 } })
  await page.evaluate(() => window.__vgPreviewHarness.setProvider('asrProvider', '豆包'))
  await page.evaluate(() => window.__vgPreviewHarness.setTtsProvider('豆包'))
  const dirty = await dom()
  check(dirty.headerState === 'dirty' && dirty.headerText === '未保存的改动 2 项'
    && dirty.saveFailure === '', 'QA-F1: both provider drafts count as two unsaved changes', dirty)
  await page.evaluate(() => window.__vgPreviewHarness.clickSave())
  const c = await calls()
  const state = await dom()
  const batch = c.mutateBatches[0] ?? []
  check(state.headerState === 'saved' && c.mutate === 1 && c.mutateArgCounts[0] === 1
    && batch.length === 2
    && batch.every(op => op.op === 'set' && op.path.length === 1)
    && batch[0].path[0] === 'asrProvider' && batch[0].value === 'doubao'
    && batch[1].path[0] === 'ttsProvider' && batch[1].value === 'doubao'
    && c.formValue.asrProvider === 'doubao' && c.formValue.ttsProvider === 'doubao'
    && c.formValue.speaker === 'fixture-speaker' && c.formValue.speechRate === 5
    && c.formRevision === 8,
  'QA-F1: two changed providers share one atomic mutate with only those two path ops', c)
}

{
  await mount({ width: 610 })
  await page.evaluate(() => window.__vgPreviewHarness.setTtsProvider('豆包'))
  await page.evaluate(() => { window.__vgPreviewHarness.rt.options.mutateMode = 'reject' })
  await page.evaluate(() => window.__vgPreviewHarness.clickSave())
  let c = await calls()
  let state = await dom()
  check(state.headerState === 'dirty' && state.headerText === '未保存的改动 1 项'
    && state.saveFailure === '保存失败：厂商未生效'
    && state.statusText === '尚未试听 · 当前生效服务商：DeepSeek',
  'QA-F1 reject: a false mutate keeps the draft, shows dirty and a persistent safe failure', state)
  check(c.mutate === 1 && c.mutateArgCounts[0] === 1 && c.formValue.ttsProvider === 'deepseek'
    && c.formRevision === 7,
  'QA-F1 reject: a refused mutate changes neither the saved value nor its revision', c)
  const pressed = await page.evaluate(() => {
    const group = [...document.querySelectorAll('.sp-seg')].find(node => node.getAttribute('aria-label') === '合成')
    return group?.querySelector('button[aria-pressed="true"]')?.innerText ?? ''
  })
  check(pressed === '豆包', 'QA-F1 reject: the rejected draft stays selected for a retry', pressed)

  await page.evaluate(() => window.__vgPreviewHarness.setCredential('draft-only-not-real'))
  state = await dom()
  check(state.saveFailure === '保存失败：厂商未生效'
    && state.headerState === 'dirty' && state.headerText === '未保存的改动 2 项',
  'QA-F1 reject: another draft edit does not silently erase the save failure', state)
  await page.evaluate(() => window.__vgPreviewHarness.setCredential(''))

  await page.evaluate(() => { window.__vgPreviewHarness.rt.options.mutateMode = 'ok' })
  await page.evaluate(() => window.__vgPreviewHarness.clickSave())
  c = await calls()
  state = await dom()
  check(state.headerState === 'saved' && state.headerText === '已保存'
    && state.saveFailure === '' && state.statusText === '尚未试听 · 当前生效服务商：豆包'
    && c.mutate === 2
    && JSON.stringify(c.mutateBatches[1])
      === JSON.stringify([{ op: 'set', path: ['ttsProvider'], value: 'doubao' }])
    && c.formValue.ttsProvider === 'doubao' && c.formRevision === 8,
  'QA-F1 reject: retrying the same draft succeeds and clears the failure summary', c)
}

{
  await mount({ width: 610 })
  await page.evaluate(() => window.__vgPreviewHarness.setTtsProvider('豆包'))
  await page.evaluate(() => { window.__vgPreviewHarness.rt.options.mutateMode = 'reject' })
  await page.evaluate(() => window.__vgPreviewHarness.clickSave())
  await page.evaluate(() => window.__vgPreviewHarness.clickTab('通用'))
  let general = await dom()
  check(general.headerState === 'dirty' && /未保存的改动 1 项/.test(general.headerText)
    && general.saveFailure === '保存失败：厂商未生效',
  'QA-F1 reject: the persistent failure is page-level and visible on the 通用 tab', general)
  await page.evaluate(() => window.__vgPreviewHarness.clickTab('语音服务'))
  const back = await dom()
  check(back.saveFailure === '保存失败：厂商未生效'
    && back.headerState === 'partial'
    && back.headerText === '已保存 0/1：厂商未生效',
  'QA-F1 reject: returning to 语音服务 keeps the failure and the honest partial status', back)
}

{
  await mount({ width: 610 })
  await page.evaluate(() => window.__vgPreviewHarness.setTtsProvider('豆包'))
  await page.evaluate(() => { window.__vgPreviewHarness.rt.options.mutateMode = 'throw' })
  await page.evaluate(() => window.__vgPreviewHarness.clickSave())
  const state = await dom()
  const c = await calls()
  const bodyText = await page.evaluate(() => document.body.innerText)
  check(state.headerState === 'dirty' && state.saveFailure === '保存失败：厂商未生效'
    && state.statusText === '尚未试听 · 当前生效服务商：DeepSeek'
    && c.mutate === 1 && c.formValue.ttsProvider === 'deepseek',
  'QA-F1 throw: a rejected transport keeps the draft and publishes the fixed local failure', {
    state, calls: c,
  })
  check(!bodyText.includes('mutate-secret-token') && !bodyText.includes('synthetic.invalid')
    && !bodyText.includes('synthetic form mutate failure'),
  'QA-F1 throw: no raw exception text or URL is rendered')
  await page.evaluate(() => { window.__vgPreviewHarness.rt.options.mutateMode = 'ok' })
  await page.evaluate(() => window.__vgPreviewHarness.clickSave())
  const retried = await dom()
  check(retried.headerState === 'saved' && retried.saveFailure === ''
    && retried.statusText === '尚未试听 · 当前生效服务商：豆包',
  'QA-F1 throw: the user can retry and clear the failure after transport recovers', retried)
}

{
  const scenarios = [
    ['missing form', { formMissing: true }],
    ['unavailable form', { formStatus: 'unavailable' }],
    ['read-only form', { formWritable: false }],
    ['revision-less form', { formRevisionMissing: true }],
  ]
  for (const [label, options] of scenarios) {
    await mount({ width: 610, ...options })
    await page.evaluate(() => window.__vgPreviewHarness.setTtsProvider('豆包'))
    const draft = await dom()
    check(draft.headerState === 'dirty' && draft.headerText === '未保存的改动 1 项',
      `QA-F1 ${label}: the provider draft is counted before saving`, draft)
    await page.evaluate(() => window.__vgPreviewHarness.clickSave())
    const state = await dom()
    const c = await calls()
    check(state.headerState === 'dirty' && state.saveFailure === '保存失败：厂商未生效'
      && state.statusText === '尚未试听 · 当前生效服务商：DeepSeek'
      && c.mutate === 0 && c.formValue.ttsProvider === 'deepseek',
    `QA-F1 ${label}: no mutate is sent, the draft stays and the failure is visible`, {
      state, calls: c,
    })
  }
}

check(errors.length === 0, 'the real page ran with no browser script errors', errors)
await browser.close()
if (failures > 0) {
  console.error(`\n${failures} voice preview real-React check(s) failed`)
  process.exit(1)
}
console.log('\nall voice preview real-React checks passed')
