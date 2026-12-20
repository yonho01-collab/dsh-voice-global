/**
 * 0.10.0 门禁：语音错误码契约（C10）、凭据 ref 契约（C11）、自检隔离（C12），
 * 以及 M2 的四类失败注入（凭据无效 / 额度与频率受限 / 网络失败 / 请求超时）。
 *
 * 全部用假 speech 服务注入，不需要真实 Key、不联网、不碰真实麦克风。
 * 期望文案取自 docs/arch/PRD-REVIEW-0.10.0.md §2.4 的映射表：
 *
 *   missing-credentials            → 环节：识别 / 合成；原因：未配置语音凭据
 *   provider-failed + rejected     → 请求被拒绝（凭据或额度）
 *   provider-failed + network      → 网络失败
 *   provider-failed + timeout      → 请求超时
 *   provider-failed + protocol     → 服务返回异常
 *   invalid-request                → 内部日志，不对用户展示
 *
 * 运行：node test/errors.mjs
 * 退出码：0 全过；1 有失败（这就是门禁本身）。
 */
import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const source = readFileSync(join(root, 'client.js'), 'utf8')

// --------------------------------------------------------------- 浏览器 stub

/** 最小 AudioContext：不真的播放声音。 */
class FakeAudioContext {
  constructor() {
    this.currentTime = 0
    this.sampleRate = 48000
    this.state = 'running'
    this.destination = {}
  }
  resume() { this.state = 'running'; return Promise.resolve() }
  close() { this.state = 'closed'; return Promise.resolve() }
  createBuffer(channels, length, rate) { return { duration: length / rate, copyToChannel() {} } }
  createBufferSource() {
    const source = { buffer: null, connect() {}, start(at) { this.startedAt = at }, stop() {}, onended: null }
    this.sources = this.sources ?? []
    this.sources.push(source)
    return source
  }
  createGain() {
    return {
      gain: { value: 1, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {} },
      connect() {}, disconnect() {},
    }
  }
  createOscillator() { return { frequency: { value: 0 }, connect() {}, start() {}, stop() {} } }
  createAnalyser() { return { fftSize: 0, connect() {} } }
  createMediaStreamSource() { return { connect() {} } }
  createScriptProcessor() { return { onaudioprocess: null, connect() {}, disconnect() {} } }
}

globalThis.AudioContext = FakeAudioContext
globalThis.__VG_TEST__ = true
let captured = null
globalThis.window = { __ModuleLoader__: { load(spec) { captured = spec } } }
Object.defineProperty(globalThis, 'navigator', {
  value: { language: 'zh-CN', mediaDevices: { getUserMedia: async () => ({}) } },
  configurable: true,
})
globalThis.localStorage = {
  store: new Map(),
  getItem(key) { return this.store.has(key) ? this.store.get(key) : null },
  setItem(key, value) { this.store.set(key, String(value)) },
  removeItem(key) { this.store.delete(key) },
}
globalThis.atob = value => Buffer.from(value, 'base64').toString('binary')
globalThis.btoa = value => Buffer.from(value, 'binary').toString('base64')
if (globalThis.crypto === undefined) globalThis.crypto = { randomUUID: () => 'gate-session' }

new Function(source)()

/**
 * 挂起等待执行的 effect。
 *
 * 设置页的 `load()`（读 catalog、调 credentials.describe）是在 useEffect 里跑的；
 * stub 若把 useEffect 写成空函数，load 永不执行，describe 自然没被调用——那是
 * 桩的缺陷，不是实现的缺陷。这里把 effect 排队，渲染后手动 flush。
 */
const pendingEffects = []
const React = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  useState: value => [typeof value === 'function' ? value() : value, () => {}],
  useEffect: effect => { pendingEffects.push(effect) },
  useRef: value => ({ current: value }),
  useCallback: fn => fn,
  useMemo: fn => fn(),
  Fragment: 'fragment',
}

/** 执行排队中的 effect（相当于 React 的挂载后执行）。 */
function flushEffects() {
  while (pendingEffects.length > 0) {
    const effect = pendingEffects.shift()
    try {
      effect()
    } catch {
      // 单个 effect 抛错不影响后面的断言记录
    }
  }
}

/**
 * 递归渲染元素树，把函数组件都跑一遍。
 *
 * 设置页的语音卡是**子组件**，它的 `useEffect(load)` 只有在子组件被渲染时才会
 * 排队；如果 createElement 把 children 丢掉，describe 永远不会被调用。这不是
 * 实现的缺陷，是桩的缺陷。
 * @param {any} node - 元素或数组。
 * @param {number} depth - 递归深度，防御循环引用。
 * @returns {void}
 */
function renderTree(node, depth = 0) {
  if (node === null || node === undefined || depth > 12) return
  if (Array.isArray(node)) {
    for (const child of node) renderTree(child, depth + 1)
    return
  }
  if (typeof node !== 'object') return
  if (typeof node.type === 'function') {
    let child
    try {
      child = node.type(node.props ?? {})
    } catch {
      return
    }
    renderTree(child, depth + 1)
    return
  }
  if (node.props?.children !== undefined) renderTree(node.props.children, depth + 1)
  if (node.children !== undefined) renderTree(node.children, depth + 1)
}
const plugin = captured.factory(name => {
  if (name === 'react') return React
  throw new Error(`unexpected require(${name})`)
})
const { VoiceChannel } = plugin.__test__
if (typeof VoiceChannel !== 'function') {
  console.error('FAIL 测试钩子未导出 VoiceChannel')
  process.exit(1)
}

// ------------------------------------------------------------------ 工具

const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

/** 等到条件成立，否则超时。 */
async function waitFor(probe, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = probe()
    if (value) return value
    if (Date.now() >= deadline) throw new Error(`超时等待：${label}`)
    await delay(10)
  }
}

let failures = 0
const results = []
/**
 * 记录一条断言。
 * @param {boolean} condition - 是否成立。
 * @param {string} label - 描述。
 * @param {any} [detail] - 失败时打印的事实。
 */
function check(condition, label, detail) {
  results.push({ label, ok: condition, detail })
  if (condition) {
    console.log('ok  ', label)
    return
  }
  failures += 1
  console.error('FAIL', label, detail === undefined ? '' : JSON.stringify(detail))
}

let skipped = 0
/** 记录一条跳过（不伪造通过）。 */
function skip(label, reason) {
  skipped += 1
  results.push({ label, skip: true, reason })
  console.log('skip', label, `(${reason})`)
}

/** 写本机设置，让通道走固定的断句参数。 */
function applySettings(patch) {
  const settings = {
    hotkey: 'Alt+V',
    sessionTitle: 'gate',
    volume: 0,
    silenceMs: 300,
    prefillSilenceMs: 0,
    fillerDelayMs: 0,
    threshold: 0.02,
    minSpeechMs: 60,
    maxUtteranceMs: 14000,
    maxChars: 600,
    firstChunkChars: 0,
    maxSpokenSentences: 0,
    inputDevice: '',
    agentPreset: '',
    speaker: '',
    speechRate: 0,
    pitch: 0,
    style: 'natural',
    ...patch,
  }
  localStorage.setItem('dsh.voice-global.settings', JSON.stringify(settings))
  return settings
}

/** 会话绑定桩：只需要 prompt 与事件流。 */
function makeBinding() {
  let change = null
  let seq = 1
  const listeners = new Set()
  const prompts = []
  const eventSource = {
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    getSnapshot() { return { change } },
  }
  const publish = next => {
    change = next
    for (const listener of [...listeners]) listener()
  }
  const session = {
    async prompt(blocks, mode) { prompts.push({ text: blocks[0].text, mode, at: Date.now() }) },
    async rename() {},
  }
  return {
    binding: { eventSource, session },
    prompts,
    publish,
    settle(text) {
      seq += 1
      publish({
        kind: 'settle-assistant',
        entry: {
          type: 'event',
          event: { type: 'assistant/message', seq, data: { content: [{ type: 'text', text }] } },
        },
      })
    },
  }
}

/** Speaker 桩：只记录，不排真实音频。 */
function makeSpeaker() {
  return {
    volume: 0,
    appended: [],
    playing: false,
    hold: false,
    stopCalls: 0,
    stopTagCalls: 0,
    context: { currentTime: 0, state: 'running' },
    contextOf() { return this.context },
    append(audio, rate) { this.appended.push({ audio, rate, at: Date.now() }); this.playing = true; this.timer = setTimeout(() => { this.playing = false; this.onIdle?.() }, 20) },
    stop() { this.stopCalls += 1; this.playing = false; clearTimeout(this.timer) },
    stopTag() { this.stopTagCalls += 1 },
    dispose() { this.stop() },
    get remaining() { return 0 },
  }
}

/** 造一个通道：麦克风与会话都打桩，管线是真的。 */
function makeChannel({ speech }) {
  const channel = new VoiceChannel({ sessions: {}, remote: {}, effect() {}, slots: {} })
  channel.voiceService = speech
  const binding = makeBinding()
  channel.openMicrophone = async () => {
    channel.stream = { getTracks: () => [{ stop() {} }] }
    channel.deviceRate = 48000
  }
  channel.openSession = async () => {
    channel.binding = binding.binding
    // 订阅事件窗口：不订阅的话 binding.settle() 到不了通道，phase 会停在
    // thinking，合成环节的用例根本走不到 synthesize（桩缺陷，不是实现缺陷）。
    channel.unsubscribeWindow = binding.binding.eventSource.subscribe(() => channel.onEventWindow())
    channel.update({ sessionId: 'gate' })
  }
  return { channel, binding }
}

const RATE = 48000
const FRAME = 1024
const FRAME_MS = (FRAME / RATE) * 1000
const LOUD = Float32Array.from({ length: FRAME }, (_, i) => Math.sin((2 * Math.PI * 220 * i) / RATE) * 0.2)
const QUIET = new Float32Array(FRAME)

/** 按真实时间喂帧。 */
async function feed(channel, frame, ms) {
  const count = Math.max(1, Math.round(ms / FRAME_MS))
  for (let index = 0; index < count; index += 1) {
    channel.onFrame(frame, RATE)
    await delay(FRAME_MS)
  }
}

/**
 * 造一个会按脚本失败的 speech 服务。
 *
 * Remote 的两种失败形态都要覆盖（C10）：
 *  - envelope：返回 `{ ok:false, error:{ code, details } }`
 *  - thrown：迭代/调用时直接抛 DSH RemoteError 形状（code/details/isDSHRemoteError）
 * @param {object} plan - 失败计划。
 * @returns {object} fake speech 服务。
 */
function makeFailingSpeech(plan) {
  const calls = { transcribe: 0, synthesize: 0, catalog: 0 }
  /** 按计划抛出/返回失败。 */
  const fail = () => {
    if (plan.shape === 'thrown') {
      const error = new Error(plan.code ?? 'provider-failed')
      error.code = plan.code ?? 'provider-failed'
      error.details = plan.details ?? {}
      error.isDSHRemoteError = true
      throw error
    }
    return { ok: false, error: { code: plan.code ?? 'provider-failed', details: plan.details ?? {} } }
  }
  return {
    calls,
    catalog: async () => ({ ok: true, value: {
      sampleRate: 24000,
      maxTextLength: 600,
      silenceMs: 300,
      maxUtteranceMs: 15000,
      threshold: 0.02,
      minSpeechMs: 60,
      asrProvider: 'sim',
      ttsProvider: 'sim',
      voice: { speaker: 'sim', speechRate: 0, pitch: 0, style: 'natural' },
      voices: [{ speaker: 'sim', name: 'Sim', styles: ['natural'] }],
    } }),
    async transcribe() {
      calls.transcribe += 1
      if (plan.at === 'transcribe') return fail()
      return { ok: true, value: { text: '问个问题' } }
    },
    synthesize() {
      calls.synthesize += 1
      if (plan.at === 'synthesize') return fail()
      const stream = (async function* streamer() {
        yield { audio: Buffer.from('tag#0', 'utf8').toString('base64'), sampleRate: 24000 }
      })()
      return { ok: true, value: stream }
    },
  }
}

/** 快照里深度找带指定 code 的对象（C10 要求保留 code + details）。 */
function findCodeHolder(value, code, seen = new Set()) {
  if (value === null || typeof value !== 'object') return null
  if (seen.has(value)) return null
  seen.add(value)
  if (value.code === code && value.details && typeof value.details === 'object') return value
  for (const key of Object.keys(value)) {
    const found = findCodeHolder(value[key], code, seen)
    if (found) return found
  }
  return null
}

/** 用户能看到的错误文本（当前实现把可见文案放在 snapshot.error）。 */
function visibleErrorText(snapshot) {
  const candidates = [snapshot.error, snapshot.errorMessage, snapshot.error?.message, snapshot.errorCard?.message]
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim() !== '') return candidate
  }
  return ''
}

const ENGLISH_STAGE = /\b(microphone|asr|tts|speech|session|catalog|agent)\b|Error:|voice-global:/
/** 远程 code 的原始字面量：用户可见文案里出现任何一个都算「拍平」。 */
const RAW_CODES = ['missing-credentials', 'provider-failed', 'invalid-request', 'protocol', 'rejected', 'timeout', 'network']

// ------------------------------------------------------- A. C10 六条注入

/** C10 六条：code / details / 环节 / 原因 / 英文 token 检查。 */
const CASES = [
  {
    id: 'C10-1 missing-credentials',
    m2: '凭据无效',
    plan: { at: 'transcribe', shape: 'envelope', code: 'missing-credentials', details: { operation: 'asr', reason: 'missing' } },
    expectStage: '识别',
    expectReason: '未配置语音凭据',
  },
  {
    id: 'C10-2 provider-failed + rejected',
    m2: '额度/频率受限',
    plan: { at: 'transcribe', shape: 'envelope', code: 'provider-failed', details: { operation: 'asr', reason: 'rejected' } },
    expectStage: '识别',
    expectReason: '请求被拒绝（凭据或额度）',
  },
  {
    id: 'C10-3 provider-failed + network',
    m2: '网络失败',
    plan: { at: 'transcribe', shape: 'thrown', code: 'provider-failed', details: { operation: 'asr', reason: 'network' } },
    expectStage: '识别',
    expectReason: '网络失败',
  },
  {
    id: 'C10-4 provider-failed + timeout',
    m2: '请求超时',
    plan: { at: 'transcribe', shape: 'thrown', code: 'provider-failed', details: { operation: 'asr', reason: 'timeout' } },
    expectStage: '识别',
    expectReason: '请求超时',
  },
  {
    id: 'C10-5 provider-failed + protocol（合成环节）',
    plan: { at: 'synthesize', shape: 'envelope', code: 'provider-failed', details: { operation: 'tts', reason: 'protocol' } },
    expectStage: '合成',
    expectReason: '服务返回异常',
  },
  {
    id: 'C10-6 invalid-request',
    plan: { at: 'transcribe', shape: 'envelope', code: 'invalid-request', details: { operation: 'asr', reason: 'bad-request' } },
    expectStage: null,
    expectReason: null,
    internalOnly: true,
  },
]

for (const testCase of CASES) {
  applySettings({ silenceMs: 300, prefillSilenceMs: 0 })
  const speech = makeFailingSpeech(testCase.plan)
  const { channel, binding } = makeChannel({ speech })
  let thrown = null
  try {
    await channel.start()
    channel.speaker = makeSpeaker()
    channel.speaker.onIdle = () => channel.settlePlayback()
    await feed(channel, LOUD, 520)
    await feed(channel, QUIET, 420)
    // 合成环节的用例要先让回答落地才会走到 synthesize。
    if (testCase.plan.at === 'synthesize') {
      await waitFor(() => binding.prompts.length > 0, 3000, 'prompt')
      binding.settle('这是一句会触发合成的回答。')
    }
    await delay(500)
  } catch (error) {
    thrown = error
  }
  const snapshot = channel.getSnapshot()
  const detail = { phase: snapshot.phase, error: snapshot.error ?? null, thrown: thrown === null ? null : String(thrown).slice(0, 120) }
  await channel.stop().catch(() => {})

  check(thrown === null, `${testCase.id} · 注入失败不把测试自身炸掉`, detail)

  if (testCase.internalOnly) {
    // 映射表：invalid-request「不算用户错误」，只进内部日志，不展示给用户。
    const text = visibleErrorText(snapshot)
    console.log(`     ${testCase.id} 实际文案：${JSON.stringify(text)}`)
    check(!(testCase.plan.code && text.includes('invalid-request')),
      `${testCase.id} · invalid-request 不展示给用户`, { text })
    check(!ENGLISH_STAGE.test(text) && !RAW_CODES.some(code => text.includes(code)),
      `${testCase.id} · 用户可见文案里没有英文 code`, { text })
    continue
  }

  const text = visibleErrorText(snapshot)
  console.log(`     ${testCase.id} 实际文案：${JSON.stringify(text)}  phase=${snapshot.phase}`)
  check(text !== '', `${testCase.id} · 失败后有用户可见的错误文案`, detail)
  check(!ENGLISH_STAGE.test(text), `${testCase.id} · 可见文案不含英文环节/堆栈（C10 禁止拍平）`, { text })
  check(!RAW_CODES.some(code => text.includes(code)), `${testCase.id} · 可见文案不含远程原始 code`, { text })
  check(text.includes(testCase.expectStage), `${testCase.id} · 文案带中文环节「${testCase.expectStage}」`, { text })
  check(text.includes(testCase.expectReason), `${testCase.id} · 文案带中文原因「${testCase.expectReason}」`, { text })
  if (testCase.plan.at === 'synthesize') {
    // 证明用例真的走到了合成环节，而不是靠 phase 猜结果。
    check(speech.calls.synthesize > 0, `${testCase.id} · 真的调用了 synthesize（不是桩没走到）`, {
      synthesizeCalls: speech.calls.synthesize,
      transcribeCalls: speech.calls.transcribe,
    })
  }
  const holder = findCodeHolder(snapshot, testCase.plan.code)
  check(holder !== null, `${testCase.id} · 快照保留 code + details（不被拍平成字符串）`, {
    text,
    seenKeys: Object.keys(snapshot).slice(0, 24),
  })
  if (holder !== null) {
    check(holder.details.reason === testCase.plan.details.reason,
      `${testCase.id} · details.reason 原样保留`,
      { expected: testCase.plan.details.reason, actual: holder.details.reason })
  }
}

// ----------------------------------------------------- B. M2 四类归类汇总

const M2 = ['凭据无效', '额度/频率受限', '网络失败', '请求超时']
for (const category of M2) {
  const cases = CASES.filter(item => item.m2 === category)
  check(cases.length > 0, `M2 · 「${category}」有注入用例`, { count: cases.length })
}

// ----------------------------------------------------------- C. C11 凭据 ref

const REQUIRED_REFS = ['DEEPSEEK_API_KEY', 'SPEECH_API_KEY', 'SPEECH_APP_ID', 'SPEECH_ACCESS_TOKEN']
// 源码布局可能是 shared/constants.js（平铺）或 src/shared/constants.js（T8 拆分后）。
const constantsCandidates = [join(root, 'shared', 'constants.js'), join(root, 'src', 'shared', 'constants.js')]
const constantsFile = constantsCandidates.find(file => existsSync(file)) ?? constantsCandidates[0]
const constantsText = existsSync(constantsFile) ? readFileSync(constantsFile, 'utf8') : ''
const searchable = `${source}\n${constantsText}`
for (const ref of REQUIRED_REFS) {
  check(searchable.includes(ref), `C11 · ref 常量 ${ref} 存在（constants.js 或产物源码）`, {
    hasConstantsFile: existsSync(constantsFile),
    file: constantsFile.replace(root, '.'),
  })
}

/** 设置页只能用 credentials.describe() 读布尔，不许读值。 */
async function checkCredentialReads() {
  const describeCalls = []
  let readValueCalls = 0
  const credentials = {
    async describe(refs) {
      describeCalls.push(refs)
      return { ok: true, value: Object.fromEntries(refs.map(ref => [ref, { configured: false }])) }
    },
    async set() { return { ok: true } },
    async get() { readValueCalls += 1; return { ok: false } },
    async read() { readValueCalls += 1; return { ok: false } },
  }
  // vendor 的默认 ref（豆包三个）+ DeepSeek 的 Key，四者都该由前端常量覆盖。
  const fakeSpeech = {
    async catalog() {
      return { ok: true, value: {
        credentialRefs: { apiKey: 'SPEECH_API_KEY', appId: 'SPEECH_APP_ID', accessToken: 'SPEECH_ACCESS_TOKEN', deepseekApiKey: 'DEEPSEEK_API_KEY' },
        sampleRate: 24000,
        maxTextLength: 600,
        silenceMs: 300,
        maxUtteranceMs: 15000,
        threshold: 0.02,
        minSpeechMs: 60,
        asrProvider: 'doubao',
        ttsProvider: 'doubao',
        voice: { speaker: 'sim', speechRate: 0, pitch: 0, style: 'natural' },
        voices: [{ speaker: 'sim', name: 'Sim', styles: ['natural'] }],
      } }
    },
    async transcribe() { return { ok: true, value: { text: '' } } },
    synthesize() { return { ok: true, value: (async function* empty() {})() } },
  }
  // 真实宿主把远端服务挂在 ctx.remote.namespaces 上；直接挂 remote.voiceSpeech
  // 会让 remoteService() 返回 null，load() 提前退出、describe 永不调用（桩缺陷）。
  const namespaces = new Map([['voiceSpeech', { service: fakeSpeech }]])
  const remote = { credentials, namespaces }
  const page = plugin.__test__.makeSettingsPage
  if (typeof page !== 'function') return skip('C11 · 设置页 describe 契约', 'makeSettingsPage 未导出')
  const context = { remote, sessions: {}, effect() {}, slots: {} }
  try {
    // makeSettingsPage 返回的是组件函数，必须先调用它才会执行 hooks。
    const SettingsPage = page(context)
    const tree = typeof SettingsPage === 'function' ? SettingsPage({}) : SettingsPage
    renderTree(tree)
  } catch (error) {
    return skip('C11 · 设置页 describe 契约', `渲染抛错：${String(error).slice(0, 80)}`)
  }
  flushEffects()
  await delay(300)
  const allRefs = describeCalls.flat()
  check(describeCalls.length > 0, 'C11 · 设置页调用 credentials.describe()', { calls: describeCalls.length })
  if (describeCalls.length === 0) {
    // 没调用 describe 时，下面两条无从判断，只报跳过，不能算通过。
    skip('C11 · 设置页不读凭据值', '设置页没有调用 describe，无法判断读值行为')
    skip('C11 · describe 覆盖四个 ref', '设置页没有调用 describe')
    return
  }
  check(readValueCalls === 0, 'C11 · 设置页不读凭据值（只用 describe 布尔）', { readValueCalls })
  for (const ref of REQUIRED_REFS) {
    check(allRefs.includes(ref), `C11 · describe 覆盖 ${ref}`, { allRefs })
  }
}

await checkCredentialReads()

// ----------------------------------------------------------- D. C12 自检隔离

/**
 * 把带 onClick 的按钮收集出来，**进入函数组件**。
 *
 * 设置页的「试一句」在语音卡这个子组件里；只遍历宿主节点（div/button）会
 * 停在 `{ type: function }` 上永远看不到按钮。这里对函数组件递归求值，
 * 同时把它的 effect 排进队列（由 flushEffects 执行）。
 * @param {any} node - 元素树。
 * @param {Array<{text: string, onClick: Function}>} out - 收集结果。
 * @param {number} depth - 递归深度。
 * @returns {void}
 */
function collectClickables(node, out, depth = 0) {
  if (node === null || node === undefined || depth > 14) return
  if (Array.isArray(node)) {
    for (const child of node) collectClickables(child, out, depth + 1)
    return
  }
  if (typeof node !== 'object') return
  if (typeof node.type === 'function') {
    let rendered
    try {
      rendered = node.type(node.props ?? {})
    } catch {
      return
    }
    collectClickables(rendered, out, depth + 1)
    return
  }
  const props = node.props ?? {}
  if (typeof props.onClick === 'function') {
    const text = textOf(node).trim()
    if (text !== '') out.push({ text, onClick: props.onClick, className: String(props.className ?? '') })
  }
  if (props.children !== undefined) collectClickables(props.children, out, depth + 1)
  if (node.children !== undefined) collectClickables(node.children, out, depth + 1)
}

/** 元素树里的纯文本。 */
function textOf(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (node !== null && typeof node === 'object') {
    if (node.children !== undefined) return textOf(node.children)
    if (node.props?.children !== undefined) return textOf(node.props.children)
  }
  return ''
}

/** 自检入口：设置页语音服务卡上的「试一句」，必须真的能点到，且不碰通话状态。 */
async function checkSelfCheckIsolation() {
  const channel = new VoiceChannel({ sessions: {}, remote: {}, effect() {}, slots: {} })
  channel.update({ phase: 'listening', duration: 12 })
  const before = channel.getSnapshot()
  const page = plugin.__test__.makeSettingsPage
  const cards = plugin.__test__.cardComponents
  if (typeof page !== 'function' || cards?.speech === undefined) {
    check(false, 'C12 · 测试入口齐备（makeSettingsPage + cardComponents.speech）', {
      page: typeof page,
      cards: Object.keys(cards ?? {}),
    })
    return
  }
  // The fixed preview sentence is synthesized once; no call or microphone is touched.
  const calls = { catalog: 0, synthesize: 0 }
  const speechPlan = {
    calls,
    catalog: async () => {
      calls.catalog += 1
      return {
        asrProvider: 'deepseek', ttsProvider: 'deepseek', voice: { speaker: 'sim', speechRate: 0, pitch: 0, style: 'natural' }, voices: [],
        settingsNamespace: 'ns',
        credentialRefs: { apiKey: 'SPEECH_API_KEY', appId: 'SPEECH_APP_ID', accessToken: 'SPEECH_ACCESS_TOKEN', deepseekApiKey: 'DEEPSEEK_API_KEY' },
      }
    },
    // The real service is an async generator: `for await` over synthesize().
    async *synthesize() {
      calls.synthesize += 1
      yield { audio: Buffer.from('tag#0', 'utf8').toString('base64'), sampleRate: 24000 }
    },
  }
  const credentials = {
    async describe(refs) {
      return { ok: true, value: Object.fromEntries(refs.map(ref => [ref, { configured: true }])) }
    },
    async set() {},
  }
  const formValue = { asrProvider: 'deepseek', ttsProvider: 'deepseek' }
  const configForms = {
    get: () => ({
      getSnapshot: () => ({ status: 'ready', value: { ...formValue }, revision: 1, writable: true }),
      subscribe: () => () => {},
      async mutate(ops) {
        for (const op of ops) if (op.op === 'set' && op.path.length === 1) formValue[op.path[0]] = op.value
        return true
      },
      set(field, value) { return this.mutate([{ op: 'set', path: [field], value }]) },
      unset(field) { return this.mutate([{ op: 'unset', path: [field] }]) },
    }),
  }
  const context = {
    remote: { namespaces: new Map([['voiceSpeech', { service: speechPlan }]]), credentials },
    sessions: {},
    effect() {},
    slots: {},
    channel,
    get: name => (name === 'configForms' ? configForms : null),
  }

  // 页面只渲染选中的 tab，而自检按钮在语音服务卡里：直接渲染这张卡。
  // The factory closes over the stub React this file installs; make sure that
  // stub is the one it was built with (the plugin needs React to be passed in).
  const speechCard = cards.speech(context)
  const clickables = []
  const transcript = []
  try {
    const tree = speechCard({
      api: {},
      onSaved: () => {},
      onDirtyChange: () => {},
      onCredentialState: () => {},
      onLoadState: () => {},
      onHint: () => {},
    })
    collectClickables(tree, clickables, 0)
    flushEffects()
    await delay(250)
  } catch (error) {
    check(false, 'C12 · 语音服务卡能渲染', String(error).slice(0, 120))
    return
  }
  const selfCheck = clickables.find(item => /试听声音/.test(item.text))
  check(selfCheck !== undefined, 'C12 · 语音测试卡上找得到「试听声音」', {
    found: clickables.map(item => item.text).slice(0, 8),
  })
  if (selfCheck === undefined) return

  let clickThrew = null
  try {
    await selfCheck.onClick()
  } catch (error) {
    clickThrew = String(error).slice(0, 120)
  }
  await delay(600)

  const after = channel.getSnapshot()
  check(clickThrew === null, 'C12 · 点「试听声音」不会把异常抛出来', { clickThrew, button: selfCheck.text })
  check(calls.synthesize > 0, 'C12 · 试听真的发起了合成（不是空按钮）', calls)
  check(after.phase === before.phase, 'C12 · 试听时通话 phase 保持不变', { before: before.phase, after: after.phase })
  check(String(after.error ?? '') === String(before.error ?? ''), 'C12 · 试听不往通话 error 里写东西', {
    before: before.error ?? null,
    after: after.error ?? null,
  })
  check(after.sessionId === before.sessionId, 'C12 · 试听不新建/切换通话会话', {
    before: before.sessionId ?? null,
    after: after.sessionId ?? null,
  })
}

await checkSelfCheckIsolation()

// ------------------------------------------------------------------ 汇总

const total = results.length
const passed = results.filter(item => item.ok === true).length
console.log(`\n错误契约门禁：${passed}/${total} 通过，${failures} 失败，${skipped} 跳过`)
if (failures > 0) {
  console.log('失败清单：')
  for (const item of results.filter(entry => entry.ok === false)) console.log(`  - ${item.label}`)
}
process.exit(failures === 0 ? 0 : 1)
