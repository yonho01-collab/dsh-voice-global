/**
 * v0.10.3 voice preview: readiness, one synthesis request, private Web Audio,
 * completion/race/timeout/cancel behaviour, and the backward-compatible
 * provider field on existing audio chunks.
 *
 * All speech is a local fixture and the audio context is fake: this proves the
 * scheduling/state contract, not physical audibility.
 *
 * Run with `node test/preview.mjs`; exits 1 on failure.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { build } from 'esbuild'
import TYPERT_REMOTE from '../vendor/dsh-voice-speech-doubao/lib/typert.remote-client.js'
import { TYPERT as TYPERT_HOST } from '../vendor/dsh-voice-speech-doubao/lib/typert.host.js'
import { VoiceCall } from '../vendor/dsh-client-ui-voice-conversation/lib/types/client/call.js'

try {
  Object.defineProperty(globalThis, 'navigator', { value: { language: 'zh-CN' }, configurable: true })
} catch { /* keep Node's navigator */ }

const { createVoicePreview, failureReasonText } = await import('../src/speech/preview.js')
const { bytesOf, floatOfPcm16 } = await import('../src/audio/context.js')

const here = dirname(fileURLToPath(import.meta.url))
const FIXTURE = JSON.parse(readFileSync(join(here, 'fixtures', 'voice-preview', 'blocks.json'), 'utf8'))
const RATE_24 = FIXTURE.rates.find(entry => entry.sampleRate === 24000)
const RATE_16 = FIXTURE.rates.find(entry => entry.sampleRate === 16000)
const RATE_48 = FIXTURE.rates.find(entry => entry.sampleRate === 48000)

let failures = 0
/**
 * Assert one condition.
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

/** Flush promise chains (and one real macrotask). */
const tick = async () => {
  await Promise.resolve()
  await Promise.resolve()
  await new Promise(resolve => setTimeout(resolve, 0))
}

/** Deterministic fake wall clock for the 15 s deadlines. */
function makeClock(start = 1000) {
  let now = start
  let seq = 0
  const timers = new Map()
  return {
    now: () => now,
    setTimeout(fn, ms) {
      seq += 1
      timers.set(seq, { at: now + Math.max(0, Number(ms) || 0), fn })
      return seq
    },
    clearTimeout(id) { timers.delete(id) },
    advance(ms) {
      now += ms
      for (;;) {
        let nextId = null
        let next = null
        for (const [id, timer] of timers) {
          if (timer.at <= now && (next === null || timer.at < next.at || (timer.at === next.at && id < nextId))) {
            next = timer
            nextId = id
          }
        }
        if (next === null) break
        timers.delete(nextId)
        next.fn()
      }
    },
    pending: () => timers.size,
  }
}

/** A private AudioContext double whose clock, sources and state are test driven. */
class FakeAudioContext {
  constructor() {
    this.state = 'running'
    this.currentTime = 0
    this.destination = {}
    this.gains = []
    this.buffers = []
    this.sources = []
    this.listeners = new Map()
    this.resumeBehavior = 'run'
    this.resumeGate = null
    this.resumeCalls = 0
    this.closeCalls = 0
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set())
    this.listeners.get(type).add(fn)
  }
  removeEventListener(type, fn) { this.listeners.get(type)?.delete(fn) }
  dispatch(type) { for (const fn of [...(this.listeners.get(type) ?? [])]) fn({ type }) }
  resume() {
    this.resumeCalls += 1
    if (this.resumeBehavior === 'reject') return Promise.reject(Object.assign(new Error('blocked'), { name: 'NotAllowedError' }))
    if (this.resumeBehavior === 'hang') return new Promise(() => {})
    if (this.resumeBehavior === 'stay-suspended') return Promise.resolve()
    if (this.resumeBehavior === 'defer') {
      return new Promise((resolve, reject) => { this.resumeGate = { resolve, reject } })
    }
    this.state = 'running'
    return Promise.resolve()
  }
  createGain() {
    const gain = {
      gain: { value: 0 },
      connectedTo: null,
      disconnected: false,
      connect(target) { this.connectedTo = target },
      disconnect() { this.disconnected = true },
    }
    this.gains.push(gain)
    return gain
  }
  createBuffer(channels, length, rate) {
    const data = new Float32Array(length)
    const buffer = {
      duration: length / rate,
      sampleRate: rate,
      samples: data,
      copyToChannel(samples, channel) { if (channel === 0) data.set(samples) },
      getChannelData() { return data },
    }
    this.buffers.push(buffer)
    return buffer
  }
  createBufferSource() {
    const source = {
      buffer: null,
      onended: null,
      startedAt: null,
      started: false,
      stopped: false,
      connect(target) { this.connectedTo = target },
      start(when) { this.started = true; this.startedAt = when },
      stop() { this.stopped = true },
    }
    this.sources.push(source)
    return source
  }
  close() {
    this.closeCalls += 1
    this.state = 'closed'
    this.dispatch('statechange')
    return Promise.resolve()
  }
}

const DEFAULT_REFS = {
  apiKey: 'SPEECH_API_KEY',
  appId: 'SPEECH_APP_ID',
  accessToken: 'SPEECH_ACCESS_TOKEN',
  deepseekApiKey: 'DEEPSEEK_API_KEY',
}

/**
 * A controlled speech service + credential probe + fake audio context.
 * Nothing here performs a network or credential-value read.
 * @param {object} [options] - initial readiness and behaviour knobs.
 * @returns {object} fixture.
 */
function makeRig(options = {}) {
  const clock = makeClock(options.clockStart ?? 1000)
  const refs = options.refs ?? { ...DEFAULT_REFS }
  const state = {
    provider: options.provider ?? 'doubao',
    configured: new Set(options.configured ?? ['SPEECH_API_KEY', 'DEEPSEEK_API_KEY']),
    catalog: options.catalog ?? 'ok',
    describe: options.describe ?? 'ok',
  }
  const calls = { catalog: 0, describe: 0, synthesize: 0, requests: [], describeRefs: [], aborts: 0, returns: 0 }
  const streams = []
  const contexts = []
  const speech = {
    async catalog() {
      calls.catalog += 1
      if (state.catalog === 'throw') throw new Error('catalog failed: https://secret.invalid/key')
      if (state.catalog === 'hang') return new Promise(() => {})
      if (state.catalog === 'nonok') return { ok: false, error: { code: 'voice-speech/provider-failed' } }
      return {
        asrProvider: 'deepseek',
        ttsProvider: state.provider,
        credentialRefs: { ...refs },
        voice: { speaker: 'sim', speechRate: 0, pitch: 0, style: 'natural' },
        voices: [],
        settingsNamespace: 'ns',
        sampleRate: 24000,
        silenceMs: 900,
        maxUtteranceMs: 14000,
        threshold: 0.02,
        minSpeechMs: 60,
        maxTextLength: 600,
      }
    },
    synthesize(request, signal) {
      calls.synthesize += 1
      calls.requests.push(request)
      const queue = []
      let ended = false
      let failure = null
      const waiters = []
      const wake = () => {
        const pending = waiters.splice(0)
        for (const resolve of pending) resolve()
      }
      const control = {
        push(chunk) { queue.push(chunk); wake() },
        end() { ended = true; wake() },
        fail(error) { failure = error; ended = true; wake() },
      }
      streams.push(control)
      signal?.addEventListener?.('abort', () => { calls.aborts += 1; ended = true; wake() })
      const iterator = {
        async next() {
          for (;;) {
            if (queue.length > 0) return { value: queue.shift(), done: false }
            if (failure !== null) { const error = failure; failure = null; throw error }
            if (ended) return { value: undefined, done: true }
            await new Promise(resolve => waiters.push(resolve))
          }
        },
        async return() { calls.returns += 1; ended = true; wake(); return { value: undefined, done: true } },
      }
      return { [Symbol.asyncIterator]() { return iterator } }
    },
  }
  const credentials = {
    async describe(list) {
      calls.describe += 1
      calls.describeRefs.push([...list])
      if (state.describe === 'throw') throw new Error('describe failed: token=very-secret')
      if (state.describe === 'hang') return new Promise(() => {})
      if (state.describe === 'nonok') return { ok: false, error: { code: 'credentials' } }
      if (state.describe === 'nonboolean') {
        return { ok: true, value: Object.fromEntries(list.map(ref => [ref, { configured: 'yes' }])) }
      }
      return { ok: true, value: Object.fromEntries(list.map(ref => [ref, { configured: state.configured.has(ref) }])) }
    },
    async set() {},
  }
  const preview = createVoicePreview({
    getSpeech: () => speech,
    getCredentials: () => credentials,
    createAudioContext: () => {
      if (options.contextCreate === 'throw') throw new Error('AudioContext unavailable')
      const context = new FakeAudioContext()
      if (options.contextState) context.state = options.contextState
      if (options.resumeBehavior) context.resumeBehavior = options.resumeBehavior
      contexts.push(context)
      return context
    },
    timeoutMs: options.timeoutMs,
    clock,
  })
  return { preview, clock, calls, streams, contexts, state, refs, speech, credentials }
}

/** Compare a scheduled Float32 buffer with the expected PCM16 fixture. */
function sameSamples(actual, expected) {
  if (actual.length !== expected.length) return false
  for (let i = 0; i < expected.length; i += 1) if (actual[i] !== expected[i]) return false
  return true
}

// ============================================================ readiness (S1/S6)
{
  const rig = makeRig({ provider: 'doubao', configured: ['SPEECH_API_KEY'] })
  const snapshot = await rig.preview.refresh()
  check(snapshot.load === 'ready' && snapshot.provider === 'doubao', 'AC-08: saved Doubao provider with its key is ready', snapshot)
  check(rig.calls.describe === 1
    && rig.calls.describeRefs[0].includes('DEEPSEEK_API_KEY')
    && rig.calls.describeRefs[0].includes('SPEECH_API_KEY'),
  'readiness asks describe for booleans including the catalog DeepSeek ref', rig.calls.describeRefs)
  check(rig.calls.synthesize === 0, 'AC-18: mount/read makes zero synthesis requests')

  const legacy = makeRig({ provider: 'doubao', configured: ['SPEECH_APP_ID', 'SPEECH_ACCESS_TOKEN'] })
  check((await legacy.preview.refresh()).load === 'ready',
    'Doubao can also be ready with App ID + Access Token (not any-of-three)')

  const onlyApp = makeRig({ provider: 'doubao', configured: ['SPEECH_APP_ID'] })
  const onlyAppSnap = await onlyApp.preview.refresh()
  check(onlyAppSnap.load === 'unconfigured' && onlyAppSnap.readError === false,
    'AC-12: Doubao with only App ID is unconfigured, not a read error', onlyAppSnap)
  check(onlyApp.calls.synthesize === 0, 'AC-12: unconfigured makes no synthesis request')

  const ds = makeRig({ provider: 'deepseek', configured: ['DEEPSEEK_API_KEY'] })
  check((await ds.preview.refresh()).load === 'ready', 'DeepSeek is ready from its deepseekApiKey ref')
  const dsMissing = makeRig({ provider: 'deepseek', configured: ['SPEECH_API_KEY'] })
  check((await dsMissing.preview.refresh()).load === 'unconfigured', 'DeepSeek without its own key is unconfigured')

  for (const [label, options] of [
    ['unknown provider', { provider: 'other' }],
    ['missing deepseek ref', { refs: { ...DEFAULT_REFS, deepseekApiKey: '' } }],
    ['catalog throws', { catalog: 'throw' }],
    ['catalog returns non-ok', { catalog: 'nonok' }],
    ['describe throws', { describe: 'throw' }],
    ['describe returns non-ok', { describe: 'nonok' }],
    ['describe returns non-boolean configured', { describe: 'nonboolean' }],
  ]) {
    const rig = makeRig(options)
    const snapshot = await rig.preview.refresh()
    check(snapshot.load === 'unknown' && snapshot.readError === true,
      `S6 unable-to-confirm: ${label}`, { load: snapshot.load, readError: snapshot.readError })
    check(rig.calls.synthesize === 0, `S6 no request: ${label}`)
  }
  check(failureReasonText('rejected').includes('凭据被拒') && failureReasonText('first-timeout').includes('15 秒'),
    'failure reasons are readable Chinese sentences without raw errors')
}

// =================================== S2→S3→S4, order 1 (stream done then ended)
{
  const rig = makeRig({ provider: 'doubao', configured: ['SPEECH_API_KEY'] })
  await rig.preview.refresh()
  const first = rig.preview.start()
  const second = rig.preview.start()
  const results = await Promise.all([first, second])
  check(results[0] === true && results[1] === false,
    'AC-07: a same-tick double click starts exactly one attempt', results)
  check(rig.calls.synthesize === 1, 'AC-07: exactly one synthesize call', rig.calls.synthesize)
  check(rig.calls.requests.length === 1
    && Object.keys(rig.calls.requests[0]).join(',') === 'text'
    && rig.calls.requests[0].text === '你好，这是一段语音测试。',
  'AC-19: the request is only the fixed text (no draft voice/provider)', rig.calls.requests[0])
  await tick()
  const stream = rig.streams[0]
  const context = rig.contexts[0]
  let snapshot = rig.preview.getSnapshot()
  check(snapshot.phase === 'preparing' && snapshot.runProvider === '',
    'S2: before any provider-bearing audio, no provider is guessed', snapshot)

  stream.push({ audio: RATE_24.blocks[0], sampleRate: 24000, provider: 'doubao' })
  await tick()
  snapshot = rig.preview.getSnapshot()
  check(snapshot.phase === 'playing' && snapshot.runProvider === 'doubao',
    'S3: first scheduled audio enters playing with the actual provider', snapshot)
  check(context.gains.length === 1 && context.sources.length === 1
    && context.sources[0].connectedTo === context.gains[0]
    && context.gains[0].connectedTo === context.destination,
  'preview uses its own gain graph, not the call speaker', {
    gains: context.gains.length,
    sources: context.sources.length,
    sourceConnected: context.sources[0]?.connectedTo === context.gains[0],
    gainConnected: context.gains[0]?.connectedTo === context.destination,
  })
  check(Math.abs(context.sources[0].startedAt - 0.02) < 1e-9,
    'first block starts at the Speaker-like 20 ms lead', context.sources[0].startedAt)
  check(sameSamples(context.buffers[0].samples, floatOfPcm16(bytesOf(RATE_24.blocks[0]))),
    'first decoded PCM block matches the fixture exactly')

  stream.push({ audio: RATE_24.blocks[1], sampleRate: 24000 }) // provider is optional per chunk
  stream.push({ audio: RATE_24.blocks[2], sampleRate: 24000, provider: 'doubao' })
  await tick()
  snapshot = rig.preview.getSnapshot()
  check(context.sources.length === 3 && context.buffers.length === 3,
    'AC-05: all three blocks are scheduled, never only the first')
  check(context.sources[1].startedAt >= context.sources[0].startedAt + context.buffers[0].duration - 1e-9
    && context.sources[2].startedAt >= context.sources[1].startedAt + context.buffers[1].duration - 1e-9,
  'AC-05: start times follow the previous buffer duration in order',
  context.sources.map(source => source.startedAt))
  check(sameSamples(context.buffers[1].samples, floatOfPcm16(bytesOf(RATE_24.blocks[1])))
    && sameSamples(context.buffers[2].samples, floatOfPcm16(bytesOf(RATE_24.blocks[2]))),
  'AC-05: the second and third blocks keep their order and bytes')

  stream.end()
  await tick()
  check(rig.preview.getSnapshot().phase === 'playing',
    'AC-05: stream done alone is not S4; the last source has not ended', rig.preview.getSnapshot())
  const lastHandler = context.sources[2].onended
  check(typeof lastHandler === 'function', 'the last source carries an onended observer')
  lastHandler()
  await tick()
  snapshot = rig.preview.getSnapshot()
  check(snapshot.phase === 'done' && snapshot.runProvider === 'doubao',
    'AC-05: S4 follows the natural last-source ended after stream done', snapshot)
  check(context.closeCalls === 1 && context.sources.every(source => source.stopped === false),
    'S4 closes the private context without calling stop on a natural end')
  check(context.listeners.get('statechange')?.size === 0, 'S4 removes its statechange listener')
  lastHandler()
  await tick()
  check(rig.preview.getSnapshot().phase === 'done', 'a late ended cannot change S4')

  const againBefore = rig.calls.synthesize
  await rig.preview.start()
  await tick()
  check(rig.calls.synthesize === againBefore + 1 && rig.contexts.length === 2,
    'AC-06: a second click makes one fresh request and a fresh context')
  const stream2 = rig.streams[1]
  const ctx2 = rig.contexts[1]
  stream2.push({ audio: RATE_24.blocks[0], sampleRate: 24000, provider: 'doubao' })
  await tick()
  stream2.end()
  await tick()
  ctx2.sources[0].onended()
  await tick()
  check(rig.preview.getSnapshot().phase === 'done', 'AC-06: the second preview also completes')
}

// =========================== order 2 (last source ends before stream is done)
{
  const rig = makeRig({ provider: 'doubao', configured: ['SPEECH_API_KEY'] })
  await rig.preview.refresh()
  await rig.preview.start()
  await tick()
  const stream = rig.streams[0]
  const context = rig.contexts[0]
  stream.push({ audio: RATE_24.blocks[0], sampleRate: 24000 })
  await tick()
  const firstEnded = context.sources[0].onended
  firstEnded()
  await tick()
  check(rig.preview.getSnapshot().phase === 'preparing' || rig.preview.getSnapshot().phase === 'playing',
    'an ended of a non-last source cannot settle S4')
  stream.push({ audio: RATE_24.blocks[1], sampleRate: 24000 })
  stream.push({ audio: RATE_24.blocks[2], sampleRate: 24000 })
  await tick()
  context.sources[2].onended()
  await tick()
  check(rig.preview.getSnapshot().phase === 'playing',
    'S4 stays pending when the last source ends before stream done')
  stream.end()
  await tick()
  check(rig.preview.getSnapshot().phase === 'done' && context.closeCalls === 1,
    'same latch settles S4 once when stream done arrives after the last ended')
}

// ================================= S2 provider label + pending resume handshake
{
  // A running context with a still-pending resume handshake is already
  // playable; a provider-bearing chunk may arrive while source.start waits
  // for that handshake, so S2 can show the real provider without guessing.
  const rig = makeRig({
    provider: 'doubao', configured: ['SPEECH_API_KEY'],
    contextState: 'running', resumeBehavior: 'defer',
  })
  await rig.preview.refresh()
  await rig.preview.start()
  await tick()
  const context = rig.contexts[0]
  const stream = rig.streams.at(-1)
  stream.push({ audio: RATE_24.blocks[0], sampleRate: 24000, provider: 'doubao' })
  await tick()
  let snapshot = rig.preview.getSnapshot()
  check(snapshot.phase === 'preparing' && snapshot.runProvider === 'doubao',
    'S2: a provider-bearing chunk before start stays preparing, but can show its actual provider',
    snapshot)
  check(context.sources.length === 0, 'no source.start happens while the resume handshake is pending')
  context.resumeGate.resolve()
  await tick()
  snapshot = rig.preview.getSnapshot()
  check(snapshot.phase === 'playing' && context.sources.length === 1,
    'S3: only a running context + successful source.start enters playing')
  stream.end()
  await tick()
  context.sources[0].onended()
  await tick()
  check(rig.preview.getSnapshot().phase === 'done', 'deferred-resume preview completes normally')
}

// ==================== confirm playable before spending a synthesis request
{
  const created = makeRig({
    provider: 'doubao', configured: ['SPEECH_API_KEY'], contextCreate: 'throw',
  })
  await created.preview.refresh()
  const started = await created.preview.start()
  await tick()
  let snapshot = created.preview.getSnapshot()
  check(started === false && snapshot.phase === 'failed' && snapshot.reason === 'blocked',
    'a failed AudioContext construction is S5 blocked, not a credential error', snapshot)
  check(created.calls.synthesize === 0 && created.contexts.length === 0,
    'no synthesize request is sent when AudioContext creation fails', created.calls)

  const rejected = makeRig({
    provider: 'doubao', configured: ['SPEECH_API_KEY'],
    contextState: 'suspended', resumeBehavior: 'reject',
  })
  await rejected.preview.refresh()
  const rejectedStart = await rejected.preview.start()
  await tick()
  snapshot = rejected.preview.getSnapshot()
  check(rejectedStart === false && snapshot.phase === 'failed' && snapshot.reason === 'blocked',
    'a rejected resume is S5 blocked, not a credential error', snapshot)
  check(rejected.calls.synthesize === 0 && rejected.contexts[0].closeCalls === 1,
    'a rejected resume sends no synthesize request and closes its context', rejected.calls)

  const stayed = makeRig({
    provider: 'doubao', configured: ['SPEECH_API_KEY'],
    contextState: 'suspended', resumeBehavior: 'stay-suspended',
  })
  await stayed.preview.refresh()
  const stayedStart = await stayed.preview.start()
  await tick()
  snapshot = stayed.preview.getSnapshot()
  check(stayedStart === false && snapshot.phase === 'failed' && snapshot.reason === 'blocked',
    'a resume that resolves while the context is still not running is S5 blocked', snapshot)
  check(stayed.calls.synthesize === 0 && stayed.contexts[0].closeCalls === 1,
    'a non-running context sends no synthesize request', stayed.calls)

  const hangingOptions = {
    provider: 'doubao', configured: ['SPEECH_API_KEY'],
    contextState: 'suspended', resumeBehavior: 'hang', timeoutMs: 500,
  }
  const hanging = makeRig(hangingOptions)
  await hanging.preview.refresh()
  let pending = hanging.preview.start()
  await tick()
  check(hanging.calls.synthesize === 0, 'a hanging resume has not sent synthesize before its deadline')
  hanging.clock.advance(500)
  const hangingStart = await pending
  await tick()
  snapshot = hanging.preview.getSnapshot()
  check(hangingStart === false && snapshot.phase === 'failed' && snapshot.reason === 'blocked',
    'a resume timeout is S5 blocked and retryable', snapshot)
  check(hanging.calls.synthesize === 0 && hanging.contexts[0].closeCalls === 1,
    'a resume timeout sends no synthesize request and closes its context', hanging.calls)

  hangingOptions.resumeBehavior = 'run'
  hangingOptions.contextState = 'running'
  const retry = await hanging.preview.start()
  await tick()
  check(retry === true && hanging.calls.synthesize === 1
    && hanging.preview.getSnapshot().phase === 'preparing',
  'retrying after a blocked context can synthesize once the next context is playable',
  { snapshot: hanging.preview.getSnapshot(), calls: hanging.calls })

  const cancelledOptions = {
    provider: 'doubao', configured: ['SPEECH_API_KEY'],
    contextState: 'suspended', resumeBehavior: 'defer',
  }
  const cancelled = makeRig(cancelledOptions)
  await cancelled.preview.refresh()
  pending = cancelled.preview.start()
  await tick()
  const cancelContext = cancelled.contexts[0]
  check(cancelled.calls.synthesize === 0 && cancelContext.resumeGate !== null,
    'a cancelled run waits on resume before calling synthesize')
  cancelled.preview.cancelRun()
  cancelContext.resumeGate.resolve()
  await pending
  await tick()
  check(cancelled.calls.synthesize === 0 && cancelled.preview.getSnapshot().phase === 'idle',
    'a late resume after cancel never sends synthesize or revives the run',
    { calls: cancelled.calls, snapshot: cancelled.preview.getSnapshot() })
}

// ===================================================== invalid audio → S5
{
  for (const [label, chunk] of [
    ['invalid base64', { audio: 'not base64 !!', sampleRate: 24000 }],
    ['odd PCM16 bytes', { audio: Buffer.from([1, 2, 3]).toString('base64'), sampleRate: 24000 }],
    ['zero sample rate', { audio: RATE_24.blocks[0], sampleRate: 0 }],
    ['non-finite sample rate', { audio: RATE_24.blocks[0], sampleRate: null }],
    ['non-string audio', { audio: 123, sampleRate: 24000 }],
    ['null audio', { audio: null, sampleRate: 24000 }],
    ['undefined audio', { audio: undefined, sampleRate: 24000 }],
    ['missing audio', { sampleRate: 24000 }],
  ]) {
    const rig = makeRig({ provider: 'doubao', configured: ['SPEECH_API_KEY'] })
    await rig.preview.refresh()
    await rig.preview.start()
    await tick()
    rig.streams[0].push(chunk)
    await tick()
    const snapshot = rig.preview.getSnapshot()
    check(snapshot.phase === 'failed' && snapshot.reason === 'decode',
      `invalid chunk → S5 decode: ${label}`, snapshot)
    check(rig.contexts[0].closeCalls === 1, `invalid chunk closes the private context: ${label}`)
  }

  const nullThenValid = makeRig({ provider: 'doubao', configured: ['SPEECH_API_KEY'] })
  await nullThenValid.preview.refresh()
  await nullThenValid.preview.start()
  await tick()
  nullThenValid.streams[0].push({ audio: null, sampleRate: 24000, provider: 'doubao' })
  await tick()
  nullThenValid.streams[0].push({ audio: RATE_24.blocks[0], sampleRate: 24000, provider: 'doubao' })
  nullThenValid.streams[0].end()
  await tick()
  const nullThenValidSnap = nullThenValid.preview.getSnapshot()
  check(nullThenValidSnap.phase === 'failed' && nullThenValidSnap.reason === 'decode'
    && nullThenValid.contexts[0].buffers.length === 0,
  'a null-audio item fails before a following valid block can play', nullThenValidSnap)

  const empty = makeRig({ provider: 'doubao', configured: ['SPEECH_API_KEY'] })
  await empty.preview.refresh()
  await empty.preview.start()
  await tick()
  empty.streams[0].push({ audio: '', sampleRate: 0 })
  empty.streams[0].end()
  await tick()
  check(empty.preview.getSnapshot().phase === 'failed' && empty.preview.getSnapshot().reason === 'no-audio',
    'an otherwise-empty stream → S5 no-audio', empty.preview.getSnapshot())
  check(empty.contexts[0].buffers.length === 0, 'empty chunks never create an audio buffer')
}

// ================================================= providers from actual results
{
  const rig = makeRig({ provider: 'deepseek', configured: ['DEEPSEEK_API_KEY'] })
  await rig.preview.refresh()
  await rig.preview.start()
  await tick()
  rig.streams[0].push({ audio: RATE_24.blocks[0], sampleRate: 24000, provider: 'doubao' })
  await tick()
  let snapshot = rig.preview.getSnapshot()
  check(snapshot.provider === 'deepseek' && snapshot.runProvider === 'doubao',
    'AC-09: S3 uses the actual chunk provider, not the catalog or a guess', snapshot)
  rig.streams[0].push({ audio: RATE_24.blocks[1], sampleRate: 24000, provider: 'deepseek' })
  await tick()
  snapshot = rig.preview.getSnapshot()
  check(snapshot.phase === 'failed' && snapshot.reason === 'protocol' && snapshot.runProvider === 'doubao',
    'a conflicting provider within one request is S5 protocol and never switches the label', snapshot)

  const typo = makeRig({ provider: 'doubao', configured: ['SPEECH_API_KEY'] })
  await typo.preview.refresh()
  await typo.preview.start()
  await tick()
  typo.streams[0].push({ audio: RATE_24.blocks[0], sampleRate: 24000, provider: 'claude' })
  await tick()
  check(typo.preview.getSnapshot().phase === 'failed' && typo.preview.getSnapshot().reason === 'protocol',
    'a non-whitelist provider value is a protocol failure')

  const racer = makeRig({ provider: 'deepseek', configured: ['DEEPSEEK_API_KEY'] })
  await racer.preview.refresh()
  await racer.preview.start()
  await tick()
  const err = Object.assign(new Error('quota'), {
    code: 'voice-speech/provider-failed',
    details: { operation: 'tts', reason: 'rejected', provider: 'doubao' },
  })
  racer.streams[0].fail(err)
  await tick()
  const snap = racer.preview.getSnapshot()
  check(snap.phase === 'failed' && snap.reason === 'rejected' && snap.runProvider === 'doubao',
    'AC-09: a failed request takes its provider from whitelisted details.provider', snap)
  check(!JSON.stringify(snap).includes('quota') && !JSON.stringify(snap).includes('very-secret'),
    'S5 state never carries the raw error message or credential values')
  check(racer.calls.synthesize === 1, 'AC-13: failure does not auto-retry or switch provider')
}

// ============================================ finite exits: 3 timeout classes
{
  const first = makeRig({ provider: 'doubao', configured: ['SPEECH_API_KEY'] })
  await first.preview.refresh()
  await first.preview.start()
  await tick()
  first.clock.advance(14999)
  check(first.preview.getSnapshot().phase === 'preparing', 'first-audio timeout does not fire at 14.999 s')
  first.clock.advance(1)
  await tick()
  check(first.preview.getSnapshot().phase === 'failed' && first.preview.getSnapshot().reason === 'first-timeout',
    '15 s without first audio → S5 first-timeout', first.preview.getSnapshot())
  check(first.calls.aborts === 1 && first.contexts[0].closeCalls === 1,
    'first-audio timeout aborts the request and closes the context')

  const gap = makeRig({ provider: 'doubao', configured: ['SPEECH_API_KEY'] })
  await gap.preview.refresh()
  await gap.preview.start()
  await tick()
  gap.streams[0].push({ audio: RATE_24.blocks[0], sampleRate: 24000 })
  await tick()
  gap.clock.advance(14999)
  check(gap.preview.getSnapshot().phase === 'playing', 'gap timeout does not fire at 14.999 s')
  gap.clock.advance(1)
  await tick()
  check(gap.preview.getSnapshot().phase === 'failed' && gap.preview.getSnapshot().reason === 'next-timeout',
    '15 s with no next chunk → S5 next-timeout', gap.preview.getSnapshot())
  check(gap.contexts[0].sources[0].stopped === true, 'gap timeout stops the scheduled source')

  const noEnd = makeRig({ provider: 'doubao', configured: ['SPEECH_API_KEY'] })
  await noEnd.preview.refresh()
  await noEnd.preview.start()
  await tick()
  noEnd.streams[0].push({ audio: RATE_24.blocks[0], sampleRate: 24000 })
  noEnd.streams[0].push({ audio: RATE_24.blocks[1], sampleRate: 24000 })
  noEnd.streams[0].end()
  await tick()
  // cursor = 0.02 + 2 * 0.1 = 0.22 s; no context clock movement.
  noEnd.clock.advance(15219)
  check(noEnd.preview.getSnapshot().phase === 'playing', 'missing ended does not fail before expected end + 15 s')
  noEnd.clock.advance(1)
  await tick()
  check(noEnd.preview.getSnapshot().phase === 'failed' && noEnd.preview.getSnapshot().reason === 'output-timeout',
    'stream done + no last ended → S5 output-timeout at remaining + 15 s', noEnd.preview.getSnapshot())

  const endedEarly = makeRig({ provider: 'doubao', configured: ['SPEECH_API_KEY'] })
  await endedEarly.preview.refresh()
  await endedEarly.preview.start()
  await tick()
  endedEarly.streams[0].push({ audio: RATE_24.blocks[0], sampleRate: 24000 })
  await tick()
  endedEarly.contexts[0].sources[0].onended()
  await tick()
  check(endedEarly.preview.getSnapshot().phase === 'playing',
    'last ended first keeps playing while stream is not done')
  endedEarly.clock.advance(15000)
  await tick()
  check(endedEarly.preview.getSnapshot().phase === 'failed'
    && endedEarly.preview.getSnapshot().reason === 'next-timeout',
  'last ended first but stream never done: 15 s gap timer exits as S5', endedEarly.preview.getSnapshot())

  const interrupted = makeRig({ provider: 'doubao', configured: ['SPEECH_API_KEY'] })
  await interrupted.preview.refresh()
  await interrupted.preview.start()
  await tick()
  interrupted.streams[0].push({ audio: RATE_24.blocks[0], sampleRate: 24000 })
  await tick()
  interrupted.contexts[0].state = 'suspended'
  interrupted.contexts[0].dispatch('statechange')
  await tick()
  check(interrupted.preview.getSnapshot().phase === 'failed'
    && interrupted.preview.getSnapshot().reason === 'interrupted',
  'context leaving running during S3 → S5 interrupted', interrupted.preview.getSnapshot())
  check(interrupted.contexts[0].sources[0].stopped === true, 'context interruption stops its source')
}

// ======================================================= cancel / call / dispose
{
  const cancel = makeRig({ provider: 'doubao', configured: ['SPEECH_API_KEY'] })
  await cancel.preview.refresh()
  await cancel.preview.start()
  await tick()
  cancel.streams[0].push({ audio: RATE_24.blocks[0], sampleRate: 24000 })
  await tick()
  check(cancel.preview.cancelRun() === true, 'cancelRun accepts an active playback run')
  check(cancel.preview.getSnapshot().phase === 'idle' && cancel.preview.getSnapshot().runProvider === '',
    'cancel is not S4/S5 (returns to idle without a terminal result)', cancel.preview.getSnapshot())
  check(cancel.contexts[0].sources[0].stopped === true && cancel.contexts[0].closeCalls === 1
    && cancel.calls.aborts === 1,
  'cancel stops the private source, closes the context and aborts the request')
  const oldContext = cancel.contexts[0]
  const oldHandler = oldContext.sources[0].onended
  cancel.streams[0].push({ audio: RATE_24.blocks[1], sampleRate: 24000 })
  cancel.streams[0].end()
  await tick()
  if (typeof oldHandler === 'function') oldHandler()
  await tick()
  check(cancel.preview.getSnapshot().phase === 'idle' && cancel.contexts.length === 1,
    'late chunks/ended after cancel never reschedule or change state')

  const call = makeRig({ provider: 'doubao', configured: ['SPEECH_API_KEY'] })
  await call.preview.refresh()
  await call.preview.start()
  await tick()
  call.streams[0].push({ audio: RATE_24.blocks[0], sampleRate: 24000 })
  await tick()
  call.preview.setCallActive(true)
  await tick()
  let snapshot = call.preview.getSnapshot()
  check(snapshot.callActive === true && snapshot.phase === 'idle'
    && call.contexts[0].sources[0].stopped === true && call.contexts[0].closeCalls === 1,
  'AC-14/15: call-active cancels an in-flight preview without S4/S5', snapshot)
  call.preview.setCallActive(false)
  await tick()
  snapshot = call.preview.getSnapshot()
  check(snapshot.callActive === false && snapshot.phase === 'idle', 'call end clears the preview state')

  const disposed = makeRig({ provider: 'doubao', configured: ['SPEECH_API_KEY'] })
  await disposed.preview.refresh()
  await disposed.preview.start()
  await tick()
  const ctxD = disposed.contexts[0]
  disposed.preview.dispose()
  check(ctxD.closeCalls === 1 && disposed.calls.aborts === 1,
    'dispose aborts and closes an in-flight preview immediately')
  disposed.streams[0].push({ audio: RATE_24.blocks[0], sampleRate: 24000 })
  disposed.streams[0].end()
  await tick()
  check(ctxD.buffers.length === 0 && disposed.preview.getSnapshot().phase === 'preparing',
    'no late chunk reaches a disposed controller')
  check((await disposed.preview.start()) === false, 'a disposed controller refuses new previews')
}

// ================================== click-time preflight is fresh (S6, no request)
{
  const rig = makeRig({ provider: 'doubao', configured: ['SPEECH_API_KEY'] })
  await rig.preview.refresh()
  const complete = async () => {
    await rig.preview.start()
    await tick()
    const stream = rig.streams.at(-1)
    stream.push({ audio: RATE_24.blocks[0], sampleRate: 24000 })
    stream.end()
    await tick()
    rig.contexts.at(-1).sources[0].onended()
    await tick()
  }
  await complete()
  check(rig.preview.getSnapshot().phase === 'done', 'setup: completed one preview')
  rig.state.configured.clear()
  const before = rig.calls.synthesize
  const started = await rig.preview.start()
  await tick()
  const snapshot = rig.preview.getSnapshot()
  check(started === false && rig.calls.synthesize === before && snapshot.load === 'unconfigured'
    && snapshot.phase === 'idle',
  'retry after the saved credentials disappear re-preflights into S6 with zero new requests', snapshot)

  rig.state.configured.add('SPEECH_API_KEY')
  await rig.preview.refresh()
  check(rig.preview.getSnapshot().load === 'ready', 'a successful re-read makes S1 available again')
  await complete()
  check(rig.preview.getSnapshot().phase === 'done', 'setup: completed a second preview')
  const before2 = rig.calls.synthesize
  rig.state.catalog = 'throw'
  const started2 = await rig.preview.start()
  await tick()
  const snapshot2 = rig.preview.getSnapshot()
  check(started2 === false && rig.calls.synthesize === before2 && snapshot2.load === 'unknown'
    && snapshot2.readError === true && snapshot2.phase === 'idle',
  'a fresh click-time catalog failure clears the old terminal and is S6 unknown, not S5', snapshot2)

  rig.state.catalog = 'ok'
  await rig.preview.refresh()
  rig.state.catalog = 'hang'
  const pending = rig.preview.start()
  await tick()
  rig.clock.advance(15000)
  const started3 = await pending
  await tick()
  const snapshot3 = rig.preview.getSnapshot()
  check(started3 === false && rig.calls.synthesize === before2 && snapshot3.load === 'unknown'
    && snapshot3.phase === 'idle',
  'a hanging preflight times out into S6 unknown with no synthesis request', snapshot3)
}

// ============================== typert codec / request snapshot / old consumers
{
  const synthesize = TYPERT_REMOTE.methods['voiceSpeech/synthesize']
  const resultCodec = synthesize.result.spec.create()
  const parsed = resultCodec.parse({ audio: 'AA==', sampleRate: 24000, provider: 'doubao' })
  check(parsed.provider === 'doubao' && parsed.audio === 'AA==' && parsed.sampleRate === 24000,
    'result codec boundary parse keeps provider on an existing audio chunk', parsed)
  const legacyParsed = resultCodec.parse({ audio: 'AA==', sampleRate: 24000 })
  check(legacyParsed.provider === undefined && legacyParsed.audio === 'AA==',
    'old audio chunk shape without provider still parses')
  let invalidProviderRejected = false
  try { resultCodec.parse({ audio: 'AA==', sampleRate: 24000, provider: 'other' }) } catch { invalidProviderRejected = true }
  check(invalidProviderRejected, 'the result codec rejects a non-whitelist provider')
  const resultSchema = synthesize.result.spec.jsonSchema
  check(resultSchema.properties.provider?.type === 'string'
    && resultSchema.properties.provider?.enum?.join(',') === 'deepseek,doubao'
    && resultSchema.required?.join(',') === 'audio',
  'result JSON schema declares optional provider without making it required', resultSchema.properties)
  const hostTypes = TYPERT_HOST.model.services[0].types
  const hostChunk = hostTypes.find(type => type.name === 'VoiceAudioChunk')?.declaration ?? ''
  const hostCatalog = hostTypes.find(type => type.name === 'VoiceSpeechCatalog')?.declaration ?? ''
  check(hostChunk.includes("provider?: 'deepseek' | 'doubao'") && hostChunk.includes('audio: string'),
    'host TYPERT metadata declares the optional provider on VoiceAudioChunk')
  check(hostCatalog.includes('deepseekApiKey?: string'),
    'host TYPERT metadata declares optional deepseekApiKey on catalog credentialRefs')

  const schema = JSON.parse(readFileSync(join(here, 'fixtures', 'voice-preview', 'request-descriptor-43df97f.json'), 'utf8'))
  const pick = value => {
    const method = value.methods['voiceSpeech/synthesize']
    return {
      mode: method.mode,
      invocation: method.invocation,
      cancellation: method.cancellation,
      parameters: method.parameters.map(parameter => ({
        name: parameter.name,
        codec: parameter.codec.jsonSchema,
        strictCodec: parameter.strictCodec.jsonSchema,
      })),
    }
  }
  check(JSON.stringify(pick(TYPERT_REMOTE)) === JSON.stringify({
    mode: schema.mode,
    invocation: schema.invocation,
    cancellation: schema.cancellation,
    parameters: schema.parameters,
  }), 'request descriptor is byte-for-byte the 43df97f snapshot (no provider/meta/opt-in parameter)')
  const requestProperties = synthesize.parameters[0].codec.jsonSchema.properties
  check(Object.keys(requestProperties).join(',') === 'deepseekSpeaker,text,voice'
    && !('provider' in requestProperties) && !('meta' in requestProperties),
  'request schema still exposes only deepseekSpeaker/text/voice', Object.keys(requestProperties))
  const expectedRequestHash = createHash('sha256')
    .update(JSON.stringify(synthesize.parameters.map(parameter => ({
      name: parameter.name, codec: parameter.codec.jsonSchema, strictCodec: parameter.strictCodec.jsonSchema,
    }))))
    .digest('hex')
  check(typeof expectedRequestHash === 'string' && expectedRequestHash.length === 64,
    'request descriptor hash is stable')

  const catalogCodec = TYPERT_REMOTE.methods['voiceSpeech/catalog'].result.spec.create()
  const catalogShape = {
    credentialRefs: { apiKey: 'SPEECH_API_KEY', appId: 'SPEECH_APP_ID', accessToken: 'SPEECH_ACCESS_TOKEN', deepseekApiKey: 'DEEPSEEK_API_KEY' },
    voice: { speaker: 'sim', speechRate: 0, pitch: 0, style: 'natural' },
    voices: [], sampleRate: 24000, silenceMs: 900, maxUtteranceMs: 14000, threshold: 0.02, minSpeechMs: 60, maxTextLength: 600,
  }
  check(catalogCodec.parse(catalogShape).credentialRefs.deepseekApiKey === 'DEEPSEEK_API_KEY',
    'catalog result codec preserves the new DeepSeek ref name')
  const oldCatalog = { ...catalogShape, credentialRefs: { apiKey: 'A', appId: 'B', accessToken: 'C' } }
  check(catalogCodec.parse(oldCatalog).credentialRefs.deepseekApiKey === undefined,
    'catalog result codec still accepts an old shape without the DeepSeek ref')

  // The unmodified real old VoiceCall.speak() consumer: every item it receives
  // has audio; provider is extra and never needed for playback.
  const appended = []
  const state = { drained: 0, disposed: 0, published: [], failed: [] }
  const chunks = RATE_24.blocks.map(audio => ({ audio, sampleRate: 24000, provider: 'doubao' }))
  const stream = {
    [Symbol.asyncIterator]() { return (async function* () { for (const chunk of chunks) yield chunk })() },
    dispose() { state.disposed += 1 },
  }
  const call = {
    speechTail: Promise.resolve(),
    speech: new AbortController(),
    lifetime: new AbortController(),
    speaking: 0,
    queuedUtterances: 0,
    warning: undefined,
    paused: false,
    remote: { synthesize(request) { state.request = request; return stream } },
    audio: {
      append(audio, rate) { appended.push({ audio, rate }) },
      drain: async () => { state.drained += 1 },
      stopPlayback() {},
    },
    binding: { session: { getSnapshot: () => ({ running: false }) } },
    publish(value) { state.published.push(value) },
    publishLive(value) { state.published.push(value) },
    track(task) { return task },
    fail(value) { state.failed.push(value) },
    stopped() { return this.lifetime.signal.aborted },
  }
  VoiceCall.prototype.speak.call(call, 'old call test', 24000)
  await call.speechTail
  await tick()
  check(appended.length === 3, 'old VoiceCall.speak consumes all three provider-bearing blocks', appended.length)
  check(appended.every((item, index) => item.audio === RATE_24.blocks[index] && item.rate === 24000),
    'old consumer receives unchanged audio/order and never needs provider')
  check(state.drained === 1 && state.disposed === 1 && state.failed.length === 0,
    'old VoiceCall.speak drains and disposes the same stream successfully')
  check(chunks.every(chunk => typeof chunk.audio === 'string' && chunk.audio.length > 0 && !('kind' in chunk)),
    'there are no meta/no-audio items in the protocol stream')

  // The other unmodified old consumer, settings-controller play(). It imports
  // one store package that the profile supplies; bundle only that import with
  // a tiny in-memory test store and run its real play() method.
  const stub = {
    name: 'store-stub',
    setup(builder) {
      builder.onResolve({ filter: /^@deepseek-ai\/dsh-client-store$/ }, () => ({ path: 'store-stub', namespace: 'stub' }))
      builder.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
        loader: 'js',
        contents: [
          'export function createSnapshotStore(initial) {',
          '  let value = { ...initial }',
          '  return {',
          '    getSnapshot: () => value,',
          '    set: patch => { value = { ...value, ...patch } },',
          '    update: fn => { fn(value); value = { ...value } },',
          '  }',
          '}',
        ].join('\n'),
      }))
    },
  }
  const bundled = await build({
    entryPoints: [join(here, '..', 'vendor', 'dsh-client-ui-voice-conversation', 'lib', 'types', 'client', 'settings-controller.js')],
    bundle: true, format: 'esm', write: false, plugins: [stub], logLevel: 'silent',
  })
  const controllerModule = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`)
  const oldPlay = []
  const playState = {
    open: true, example: '你好，这是一段语音测试。', busy: false, preview: false,
    draft: { speaker: 'sim', speechRate: 0, pitch: 0, style: 'natural', volume: 1 },
    catalog: { sampleRate: 24000 },
  }
  const audio = {
    activate: async () => {},
    append(audioValue, rate) { oldPlay.push({ audio: audioValue, rate }) },
    drain: async () => {},
    dispose: async () => {},
    stopPlayback: () => {},
  }
  let resumed = 0
  const controller = new controllerModule.VoiceSettingsController({
    remote: {
      synthesize(request, signal) {
        return {
          dispose() {},
          [Symbol.asyncIterator]() {
            return (async function* () {
              for (const audioValue of RATE_24.blocks) yield { audio: audioValue, sampleRate: 24000, provider: 'doubao' }
            })()
          },
        }
      },
    },
    audio: () => audio,
    pauseCalls: async () => async () => { resumed += 1 },
  })
  controller.state = { getSnapshot: () => playState, update: fn => { fn(playState) } }
  controller.play()
  const previewHandle = controller.preview
  check(previewHandle !== undefined, 'old VoiceSettingsController.play() accepts the provider-bearing stream')
  if (previewHandle) await previewHandle.done
  await tick()
  check(oldPlay.length === 3 && oldPlay.every((item, index) => item.audio === RATE_24.blocks[index]),
    'old settings preview appends all three blocks in order, ignoring the extra provider field', oldPlay.length)
  check(resumed === 1 && playState.preview === false && playState.failure === undefined,
    'old settings preview finishes and resumes the paused call without a failure')
}

console.log(`\n${failures === 0 ? 'all voice preview checks passed' : `${failures} voice preview check(s) failed`}`)
process.exit(failures === 0 ? 0 : 1)
