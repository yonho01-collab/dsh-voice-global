/**
 * Deterministic pipeline simulation for the voice channel.
 *
 * Loads `client.js` under a stub browser (no microphone, no speech provider),
 * then drives real `VoiceChannel` code with a fake speech service whose
 * latencies are known, so the end-to-end turn can be timed and compared
 * between the old and the optimized pipeline. Nothing here talks to DSH: this
 * is a regression harness for the sequencing logic, not a replacement for a
 * real-device call.
 *
 * Run with `node test/pipeline.mjs`.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
// A saved copy can be compared against the live pipeline:
//   VG_CLIENT=/tmp/client.before.js node test/pipeline.mjs
const source = readFileSync(process.env.VG_CLIENT ?? join(here, '..', 'client.js'), 'utf8')

// ------------------------------------------------------------ browser stubs

/** Minimal AudioContext: playback scheduling is not exercised here. */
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
      gain: {
        value: 1,
        cancelScheduledValues() {},
        setValueAtTime() {},
        linearRampToValueAtTime() {},
      },
      connect() {},
      disconnect() {},
    }
  }
  createOscillator() {
    return { frequency: { value: 0 }, connect() {}, start() {}, stop() {} }
  }
  createAnalyser() { return { fftSize: 0, connect() {} } }
  createMediaStreamSource() { return { connect() {} } }
  createScriptProcessor() { return { onaudioprocess: null, connect() {}, disconnect() {} } }
}

globalThis.AudioContext = FakeAudioContext
globalThis.__VG_TEST__ = true
globalThis.window = { __ModuleLoader__: { load(spec) { captured = spec } } }
let captured = null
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
if (globalThis.crypto === undefined) globalThis.crypto = { randomUUID: () => 'sim-session' }

new Function(source)()

/** React stand-in: nothing here renders the settings page. */
const React = { createElement: () => ({}), useState: value => [value, () => {}], useEffect: () => {} }
const plugin = captured.factory(name => {
  if (name === 'react') return React
  throw new Error(`unexpected require(${name})`)
})
const { VoiceChannel, Speaker, audioCache, audioRuntime } = plugin.__test__
if (typeof VoiceChannel !== 'function') {
  console.error('FAIL the testing hooks are not exported')
  process.exit(1)
}

// --------------------------------------------------------------- utilities

const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

/**
 * Wait until `probe` returns truthy or the deadline expires.
 * @param {() => any} probe - condition.
 * @param {number} timeoutMs - maximum wait.
 * @param {string} label - failure label.
 * @returns {Promise<any>} the truthy value.
 */
async function waitFor(probe, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = probe()
    if (value) return value
    if (Date.now() >= deadline) throw new Error(`timeout waiting for ${label}`)
    await delay(10)
  }
}

let failures = 0
/** Measurements printed at the end, for the docs and for spotting drift. */
let startListeningMs = 0
let firstAudioDelayMs = 0
let fillerDelayObserved = 0
let noisyCloseDelay = null
let noisyFalseTurn = null
let slowSessionPromptMs = null
let slowSessionAudioMs = null
let echoBargeInMs = null
let nextCallPromptMs = null
let hangupAsrPhase = null
let longCallResidue = null
/**
 * Assert one condition.
 * @param {boolean} condition - whether it held.
 * @param {string} label - description.
 * @param {any} [detail] - printed when it fails.
 */
function check(condition, label, detail) {
  if (condition) {
    console.log('ok  ', label)
    return
  }
  failures += 1
  console.error('FAIL', label, detail === undefined ? '' : JSON.stringify(detail))
}

/** Settings shared by most scenarios. */
function applySettings(patch) {
  const settings = {
    hotkey: 'Alt+V',
    sessionTitle: 'sim',
    volume: 0,
    silenceMs: 300,
    prefillSilenceMs: 150,
    fillerDelayMs: 0,
    threshold: 0.02,
    minSpeechMs: 60,
    maxUtteranceMs: 14000,
    maxChars: 600,
    firstChunkChars: 0,
    maxSpokenSentences: 2,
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

/** Fake speech service with configurable timings. */
function makeSpeech(config = {}) {
  const settings = { asrMs: 300, ttsFirstMs: 100, ttsChunkMs: 15, transcript: '问个问题', ...config }
  const script = Array.isArray(settings.transcripts) ? [...settings.transcripts] : null
  const calls = { transcribe: [], synthesize: [] }
  const catalog = {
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
  }
  const service = {
    calls,
    config: settings,
    catalog: async () => ({ ok: true, value: catalog }),
    async transcribe(request) {
      calls.transcribe.push({ at: Date.now(), bytes: request.wavBase64.length })
      await delay(settings.asrMs)
      const text = script !== null && script.length > 0 ? script.shift() : settings.transcript
      return { ok: true, value: { text } }
    },
    synthesize(request, signal) {
      calls.synthesize.push({ at: Date.now(), text: request.text })
      const first = settings.ttsFirstMs
      const chunkMs = settings.ttsChunkMs
      const tag = request.text.slice(0, 4)
      const stream = (async function* streamer() {
        await delay(first)
        const chunks = Math.max(2, Math.ceil(request.text.length / 3))
        for (let index = 0; index < chunks; index += 1) {
          if (signal?.aborted) return
          // ASCII-safe payload carrying the sentence tag and chunk index.
          yield { audio: Buffer.from(`${tag}#${index}`, 'utf8').toString('base64'), sampleRate: 24000 }
          await delay(chunkMs)
        }
      })()
      return { ok: true, value: stream }
    },
  }
  return service
}

/** Event-window binding used by the channel to read an answer. */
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
    streamText(text) {
      seq += 1
      publish({
        kind: 'append',
        entries: [{
          type: 'transient',
          event: { seq, time: Date.now(), data: { attemptId: 'sim', step: 0, chunk: { type: 'text-delta', text } } },
        }],
      })
    },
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
    history: null,
  }
}

/** Speaker that records appends instead of scheduling real audio. */
function makeSpeaker() {
  return {
    volume: 0,
    appended: [],
    playing: false,
    hold: false,
    stopCalls: 0,
    stopTagCalls: 0,
    events: [],
    context: { currentTime: 0, state: 'running' },
    contextOf() { return this.context },
    append(audio, rate) {
      this.appended.push({ audio, rate, at: Date.now() })
      this.events.push({ kind: 'append', audio, at: Date.now() })
      this.playing = true
      clearTimeout(this.timer)
      if (!this.hold) {
        this.timer = setTimeout(() => { this.playing = false; this.onIdle?.() }, 30)
      }
    },
    stop() {
      this.stopCalls += 1
      this.events.push({ kind: 'stop', at: Date.now() })
      clearTimeout(this.timer)
      this.playing = false
    },
    stopTag(tag) {
      this.stopTagCalls += 1
      this.events.push({ kind: 'stop-tag', tag, at: Date.now() })
    },
    dispose() { this.stop() },
    get remaining() { return 0 },
  }
}

/**
 * Build a channel whose microphone and session are stubbed but whose pipeline
 * (endpointing, recognition, prompt, speech split, synthesis, playback) is real.
 */
function makeChannel({ speech, micDelay = 0, sessionDelay = 0 }) {
  const context = { sessions: {}, remote: {}, effect() {}, slots: {} }
  const channel = new VoiceChannel(context)
  channel.voiceService = speech
  const binding = makeBinding()
  channel.openMicrophone = async () => {
    await delay(micDelay)
    channel.stream = { getTracks: () => [{ stop() {} }] }
    channel.deviceRate = 48000
  }
  channel.openSession = async () => {
    await delay(sessionDelay)
    channel.binding = binding.binding
    channel.unsubscribeWindow = binding.binding.eventSource.subscribe(() => channel.onEventWindow())
    channel.update({ sessionId: 'sim' })
  }
  return { channel, binding }
}

/** Feed speech frames in real time so timing overlaps behave like a call. */
const RATE = 48000
const FRAME = 1024
const FRAME_MS = (FRAME / RATE) * 1000
const LOUD = Float32Array.from({ length: FRAME }, (_, i) => Math.sin((2 * Math.PI * 220 * i) / RATE) * 0.2)
const QUIET = new Float32Array(FRAME)

/**
 * Push frames for a duration of wall-clock time.
 * @param {object} channel - live channel.
 * @param {Float32Array} frame - frame to repeat.
 * @param {number} ms - duration.
 */
async function feed(channel, frame, ms) {
  const count = Math.max(1, Math.round(ms / FRAME_MS))
  for (let index = 0; index < count; index += 1) {
    channel.onFrame(frame, RATE)
    await delay(FRAME_MS)
  }
}

/** Append-chunk order, decoded from the fake service's audio tags. */
function playbackTags(speaker) {
  const tags = []
  for (const chunk of speaker.appended) {
    const text = Buffer.from(chunk.audio, 'base64').toString('utf8')
    const [tag] = text.split('#')
    if (tags[tags.length - 1] !== tag) tags.push(tag)
  }
  return tags
}

// --------------------------------------------------------------- scenario 1
// Call start must reach "listening" before the session finishes opening.

{
  const speech = makeSpeech({ ttsFirstMs: 40, asrMs: 60 })
  applySettings()
  const { channel, binding } = makeChannel({ speech, micDelay: 40, sessionDelay: 500 })
  const startedAt = Date.now()
  let listeningAt = 0
  let startedResolveAt = 0
  channel.subscribe(() => {
    if (channel.getSnapshot().phase === 'listening' && listeningAt === 0) listeningAt = Date.now()
  })
  await channel.start()
  startedResolveAt = Date.now()
  check(channel.getSnapshot().phase === 'listening', 'scenario 1: reach listening')
  startListeningMs = listeningAt - startedAt
  check(startListeningMs < 150, 'scenario 1: listening is not blocked by the session', { listeningAt: startListeningMs })
  check(startedResolveAt - startedAt >= 380, 'scenario 1: start still waits for the session before resolving', { resolved: startedResolveAt - startedAt })
  check(binding.prompts.length === 0, 'scenario 1: start opens no prompt')
  await channel.stop()
}

// --------------------------------------------------------------- scenario 1b
// A conversation call must talk in the Session that dialled it: it borrows that
// Session instead of creating one, so nothing lands in 语音频道.

{
  const created = []
  const retained = []
  const binding = makeBinding()
  const context = {
    sessions: {
      create: async options => { created.push(options); return 'fresh' },
      retain: (id, options) => { retained.push({ id, options }); return binding.reference ?? { binding: binding.binding, ready: Promise.resolve(), release() {} } },
    },
    remote: {},
    effect() {},
    slots: {},
  }
  const channel = new VoiceChannel(context)
  channel.openMicrophone = async () => {
    channel.stream = { getTracks: () => [{ stop() {} }] }
    channel.deviceRate = 48000
  }
  channel.openPresence = async () => {}
  channel.resolveVoiceWorkspace = async () => '语音频道'
  await channel.start({ selfSessionId: 'conversation-42' })
  await waitFor(() => channel.getSnapshot().sessionId === 'conversation-42', 2000, 'conversation binding')
  check(created.length === 0, 'conversation call creates no Session', created)
  check(retained[0]?.id === 'conversation-42', 'conversation call binds the calling Session', retained[0]?.id)
  check(channel.getSnapshot().sessionId === 'conversation-42', 'conversation call reports that Session to the UI')
  await channel.stop()
}

// --------------------------------------------------------------- scenario 1c
// By default a phone call reads the whole answer aloud; a positive
// `maxSpokenSentences` is the only thing that may cut it short.

{
  for (const cap of [0, 1]) {
    const speech = makeSpeech({ asrMs: 120, ttsFirstMs: 40, ttsChunkMs: 10 })
    applySettings({ maxSpokenSentences: cap })
    const { channel, binding } = makeChannel({ speech })
    await channel.start()
    channel.speaker = makeSpeaker()
    channel.speaker.onIdle = () => channel.settlePlayback()
    await feed(channel, LOUD, 400)
    await feed(channel, QUIET, 380)
    await waitFor(() => binding.prompts.length === 1, 3000, 'prompt')
    // Four sentences, streamed as one reply.
    binding.settle('第一句。第二句。第三句。第四句。')
    await waitFor(() => channel.spokenSentences >= (cap === 0 ? 4 : 1), 3000, 'speech')
    await delay(300)
    const spoken = channel.spokenSentences
    if (cap === 0) check(spoken >= 4, 'scenario 1c: the whole reply is voiced by default', spoken)
    else check(spoken === 1, 'scenario 1c: a cap still truncates when set', spoken)
    await channel.stop()
  }
}

// --------------------------------------------------------------- scenario 2
// Speculative recognition must remove most of the ASR round trip from the
// critical path between the end of speech and the prompt.

let baselinePromptDelay = 0
let speculativePromptDelay = 0

for (const speculative of [false, true]) {
  const speech = makeSpeech({ asrMs: 350, ttsFirstMs: 60 })
  applySettings({
    silenceMs: 300,
    prefillSilenceMs: speculative ? 150 : 0,
    minSpeechMs: 60,
    firstChunkChars: 0,
  })
  const { channel, binding } = makeChannel({ speech })
  await channel.start()
  channel.speaker = makeSpeaker()
  channel.speaker.onIdle = () => channel.settlePlayback()
  await feed(channel, LOUD, 700)
  await feed(channel, QUIET, 420)
  await waitFor(() => binding.prompts.length === 1, 3000, 'prompt')
  const endpointAt = channel.turnMarks?.endAt ?? binding.prompts[0].at
  const promptDelay = binding.prompts[0].at - endpointAt
  check(channel.getSnapshot().userText === '问个问题', 'scenario 2: transcript reached the session')
  check(speech.calls.transcribe.length === 1, 'scenario 2: one recognition request per utterance', speech.calls.transcribe.length)
  if (speculative) {
    check(
      speech.calls.transcribe[0].at < endpointAt,
      'scenario 2: the speculative request starts before the endpoint',
      { requestAt: speech.calls.transcribe[0]?.at, endpointAt },
    )
  } else {
    check(
      speech.calls.transcribe[0].at >= endpointAt,
      'scenario 2: without speculation recognition starts after the endpoint',
      { requestAt: speech.calls.transcribe[0]?.at, endpointAt },
    )
  }
  if (speculative) speculativePromptDelay = promptDelay
  else baselinePromptDelay = promptDelay
  // Let the turn settle so `stop` cannot race the reply.
  binding.settle('好的。')
  await delay(120)
  await channel.stop()
}

check(speculativePromptDelay < baselinePromptDelay, 'scenario 2: speculation cuts end-of-speech to prompt', {
  baseline: baselinePromptDelay,
  speculative: speculativePromptDelay,
})
check(speculativePromptDelay < 300, 'scenario 2: prompt follows the endpoint within the ASR head start', { ms: speculativePromptDelay })
check(baselinePromptDelay >= 300, 'scenario 2: without speculation the prompt pays the full ASR wait', { ms: baselinePromptDelay })

// --------------------------------------------------------------- scenario 3
// First clause is cut and spoken, while the next sentence is synthesized in
// parallel and played in order.

{
  const speech = makeSpeech({ asrMs: 60, ttsFirstMs: 120, ttsChunkMs: 20 })
  applySettings({
    silenceMs: 200,
    prefillSilenceMs: 0,
    minSpeechMs: 60,
    firstChunkChars: 8,
    maxSpokenSentences: 2,
    fillerDelayMs: 0,
  })
  const { channel, binding } = makeChannel({ speech })
  await channel.start()
  const speaker = makeSpeaker()
  channel.speaker = speaker
  speaker.onIdle = () => channel.settlePlayback()
  await feed(channel, LOUD, 500)
  await feed(channel, QUIET, 260)
  await waitFor(() => binding.prompts.length === 1, 3000, 'prompt')
  const endpointAt = channel.turnMarks?.endAt ?? Date.now()
  await delay(120)
  binding.streamText('我这边先确认一下，')
  await delay(40)
  binding.streamText('然后告诉你结果。')
  binding.settle('我这边先确认一下，然后告诉你结果。')
  await waitFor(() => speaker.appended.length > 0, 2000, 'first audio')
  await waitFor(() => speaker.appended.length >= 6, 3000, 'all audio')
  const synthStarts = speech.calls.synthesize
  check(synthStarts.length >= 2, 'scenario 3: both sentences are synthesized', synthStarts.map(call => call.text))
  const gap = synthStarts.length >= 2 ? Math.abs(synthStarts[1].at - synthStarts[0].at) : 9999
  check(gap < 100, 'scenario 3: the second request starts before the first finishes', { gap })
  const tags = playbackTags(speaker)
  check(tags.length === 2, 'scenario 3: playback is ordered by sentence', tags)
  if (tags.length === 2) {
    check(tags[0].startsWith('我这边') && tags[1].startsWith('然后'), 'scenario 3: sentence order is preserved', tags)
  }
  const firstAudioAt = speaker.appended[0].at
  firstAudioDelayMs = firstAudioAt - endpointAt
  check(firstAudioDelayMs < 900, 'scenario 3: first audio does not wait for the whole answer', { ms: firstAudioDelayMs })
  check(Number.isFinite(channel.getSnapshot().firstResponseMs), 'scenario 3: latency readout is populated', channel.getSnapshot().firstResponseMs)
  check(!channel.getSnapshot().latency || channel.getSnapshot().latency.tts !== null, 'scenario 3: latency breakdown includes synthesis')
  await waitFor(() => channel.getSnapshot().phase === 'listening', 2000, 'settle after playback')
  check(channel.getSnapshot().phase === 'listening', 'scenario 3: return to listening after the queue drains')
  await channel.stop()
}

// --------------------------------------------------------------- scenario 4
// The slow-model filler is spoken from the call-start cache, with no extra
// synthesis request and inside the configured delay.

{
  const speech = makeSpeech({ asrMs: 60, ttsFirstMs: 90, ttsChunkMs: 15 })
  applySettings({
    silenceMs: 200,
    prefillSilenceMs: 0,
    minSpeechMs: 60,
    fillerDelayMs: 200,
    maxSpokenSentences: 2,
    firstChunkChars: 8,
  })
  const { channel, binding } = makeChannel({ speech })
  // The phrase cache is page-wide by design, so start this scenario cold.
  audioCache.clear()
  await channel.start()
  const speaker = makeSpeaker()
  channel.speaker = speaker
  speaker.onIdle = () => channel.settlePlayback()
  const fillerKey = channel.phraseKey(channel.fillerText())
  await waitFor(() => audioCache.has(fillerKey), 2000, 'filler priming')
  const primedCalls = speech.calls.synthesize.filter(call => call.text === channel.fillerText()).length
  await feed(channel, LOUD, 400)
  await feed(channel, QUIET, 260)
  await waitFor(() => binding.prompts.length === 1, 3000, 'prompt')
  await waitFor(() => speaker.appended.length > 0, 2000, 'filler audio')
  const fillerAt = speaker.appended[0].at
  fillerDelayObserved = fillerAt - binding.prompts[0].at
  check(primedCalls === 1, 'scenario 4: filler is synthesized once at call start', primedCalls)
  check(fillerAt - binding.prompts[0].at <= 400, 'scenario 4: filler starts on the configured delay', { ms: fillerAt - binding.prompts[0].at })
  const requestCount = speech.calls.synthesize.filter(call => call.text === channel.fillerText()).length
  check(requestCount === 1, 'scenario 4: the filler is served from cache, not re-requested', requestCount)
  binding.settle('没问题。')
  await delay(100)
  await channel.stop()
}

// --------------------------------------------------------------- scenario 5
// A barge-in must silence the abandoned answer, and the next prompt must steer.

{
  const speech = makeSpeech({ asrMs: 60, ttsFirstMs: 80, ttsChunkMs: 15 })
  applySettings({ silenceMs: 200, prefillSilenceMs: 0, minSpeechMs: 60, firstChunkChars: 8 })
  const { channel, binding } = makeChannel({ speech })
  await channel.start()
  const speaker = makeSpeaker()
  channel.speaker = speaker
  speaker.onIdle = () => channel.settlePlayback()
  await feed(channel, LOUD, 400)
  await feed(channel, QUIET, 260)
  await waitFor(() => binding.prompts.length === 1, 3000, 'prompt')
  await delay(100)
  binding.streamText('我这边先确认一下，')
  await waitFor(() => speaker.appended.length > 0, 2000, 'answer audio')
  // Interrupt while the answer is playing.
  speaker.hold = true
  speaker.playing = true
  const synthBefore = speech.calls.synthesize.length
  await feed(channel, LOUD, 500)
  check(channel.interrupted === true, 'scenario 5: speaking over the answer counts as a barge-in')
  check(channel.muted === true, 'scenario 5: the abandoned answer is muted')
  // The old turn keeps streaming in the background.
  binding.streamText('后面这一句不应该被念出来。')
  await delay(120)
  const lateRequests = speech.calls.synthesize.slice(synthBefore)
  check(lateRequests.every(call => call.text !== '后面这一句不应该被念出来'), 'scenario 5: muted text is never synthesized', lateRequests.map(call => call.text))
  binding.settle('我这边先确认一下，后面这一句不应该被念出来。')
  await feed(channel, QUIET, 300)
  await waitFor(() => binding.prompts.length === 2, 3000, 'second prompt')
  check(binding.prompts[1].mode === 'steer', 'scenario 5: the next prompt steers the conversation', binding.prompts[1].mode)
  check(channel.muted === false, 'scenario 5: the new turn speaks again')
  await channel.stop()
}

// --------------------------------------------------------------- scenario 6
// The real Speaker must expose idle transitions, reuse one page context and
// clear its queue on a barge-in cut.

{
  audioRuntime.context = null
  const first = new Speaker(1)
  const second = new Speaker(1)
  const context = first.contextOf()
  check(second.contextOf() === context, 'scenario 6: speakers share the page AudioContext')
  let idle = 0
  first.onIdle = () => { idle += 1 }
  const pcm = Buffer.alloc(960).toString('base64')
  first.append(pcm, 24000)
  check(first.playing === true, 'scenario 6: appended audio counts as playing')
  check(first.remaining > 0, 'scenario 6: remaining time is tracked')
  const source = context.sources?.[context.sources.length - 1]
  source?.onended?.()
  check(first.playing === false, 'scenario 6: end of the last source stops playback')
  check(idle === 1, 'scenario 6: idle transition fires once', idle)
  first.append(pcm, 24000)
  first.stop()
  check(first.playing === false, 'scenario 6: stop clears the queue')
  check(first.remaining === 0, 'scenario 6: stop resets the cursor')
  first.dispose()
  second.dispose()
  const later = new Speaker(1)
  check(later.contextOf() === context, 'scenario 6: a later call reuses the warm context')
  later.dispose()
}


// --------------------------------------------------------------- scenario 7
// A room whose noise floor sits above the configured threshold must still
// open and close turns: the fixed threshold used to start a turn on the room
// itself and then never see enough silence to end it.

{
  const speech = makeSpeech({ asrMs: 60, ttsFirstMs: 40 })
  applySettings({
    threshold: 0.02,
    silenceMs: 300,
    prefillSilenceMs: 0,
    minSpeechMs: 60,
    maxUtteranceMs: 6000,
    fillerDelayMs: 0,
    firstChunkChars: 0,
  })
  const { channel } = makeChannel({ speech })
  await channel.start()
  const speaker = makeSpeaker()
  channel.speaker = speaker
  speaker.onIdle = () => channel.settlePlayback()
  // RMS 0.0297, above the configured 0.02 threshold.
  const AMBIENT = Float32Array.from({ length: FRAME }, (_, i) => Math.sin((2 * Math.PI * 110 * i) / RATE) * 0.042)

  await feed(channel, AMBIENT, 600)
  const falseTurn = channel.recording
  await feed(channel, LOUD, 400)
  const speechEndedAt = Date.now()
  // Keep feeding the room until the channel closes the turn: the endpoint only
  // advances when frames arrive, and the old code needs the 5.5 s cap.
  const deadline = Date.now() + 6500
  while (!channel.turnMarks?.endAt && Date.now() < deadline) await feed(channel, AMBIENT, 200)
  const closedAt = channel.turnMarks?.endAt ?? 0
  noisyCloseDelay = closedAt === 0 ? null : closedAt - speechEndedAt
  noisyFalseTurn = falseTurn

  check(falseTurn === false, 'scenario 7: room noise alone does not open a turn', { recording: falseTurn })
  check(noisyCloseDelay !== null && noisyCloseDelay < 450, 'scenario 7: a pause closes the turn in a noisy room', { closeDelay: noisyCloseDelay })
  check(speech.calls.transcribe.length === 1, 'scenario 7: one recognition request for the real speech', speech.calls.transcribe.length)
  await delay(150)
  await channel.stop()
}


// --------------------------------------------------------------- scenario 8
// The first question of a call often arrives while the voice session is still
// opening (retain, create, personalAgent.call). Recognition does not need that
// session; it must run during the wait, or the first answer pays for both.

{
  const speech = makeSpeech({ asrMs: 300, ttsFirstMs: 80, ttsChunkMs: 10 })
  applySettings({
    silenceMs: 200,
    prefillSilenceMs: 0,
    minSpeechMs: 60,
    firstChunkChars: 0,
    fillerDelayMs: 0,
  })
  const { channel, binding } = makeChannel({ speech, sessionDelay: 900 })
  const startedAt = Date.now()
  const starting = channel.start()
  await waitFor(() => channel.getSnapshot().phase === 'listening', 1000, 'listening')
  const speaker = makeSpeaker()
  channel.speaker = speaker
  speaker.onIdle = () => channel.settlePlayback()
  await feed(channel, LOUD, 400)
  const speechEndedAt = Date.now()
  await feed(channel, QUIET, 300)
  const prompt = await waitFor(() => (binding.prompts.length === 1 ? binding.prompts[0] : null), 4000, 'prompt').catch(() => null)
  slowSessionPromptMs = prompt === null ? null : prompt.at - speechEndedAt
  const asrStartedAt = speech.calls.transcribe[0]?.at ? speech.calls.transcribe[0].at - startedAt : null

  check(prompt !== null, 'scenario 8: the first question is submitted')
  check(asrStartedAt !== null && asrStartedAt < 850, 'scenario 8: recognition starts while the session is still opening', { asrStartedAt })
  check(slowSessionPromptMs !== null && slowSessionPromptMs < 650, 'scenario 8: the first prompt does not pay for the session wait', { promptDelay: slowSessionPromptMs })

  if (prompt !== null) {
    await delay(60)
    binding.streamText('三点二十。')
    binding.settle('三点二十。')
    await waitFor(() => speaker.appended.length > 0, 2000, 'first answer audio').catch(() => null)
    slowSessionAudioMs = speaker.appended.length > 0 ? speaker.appended[0].at - speechEndedAt : null
    check(slowSessionAudioMs !== null && slowSessionAudioMs < 800, 'scenario 8: first answer audio follows the endpoint', { firstAudio: slowSessionAudioMs })
  }
  await starting
  await channel.stop()
}

// --------------------------------------------------------------- scenario 9
// A placeholder booked for a slow model must stop as soon as real text lands.

{
  const speech = makeSpeech({ asrMs: 50, ttsFirstMs: 60, ttsChunkMs: 80 })
  applySettings({
    silenceMs: 200,
    prefillSilenceMs: 0,
    minSpeechMs: 60,
    fillerDelayMs: 100,
    firstChunkChars: 8,
    maxSpokenSentences: 2,
  })
  const { channel, binding } = makeChannel({ speech })
  audioCache.clear()
  await channel.start()
  const speaker = makeSpeaker()
  channel.speaker = speaker
  speaker.onIdle = () => channel.settlePlayback()
  await feed(channel, LOUD, 400)
  await feed(channel, QUIET, 260)
  await waitFor(() => binding.prompts.length === 1, 3000, 'prompt')
  await waitFor(() => speaker.appended.length > 0, 2000, 'filler audio')
  check(channel.fillerJob !== null, 'scenario 9: the placeholder is tracked while it plays')
  const cutCallsBefore = speaker.stopTagCalls
  await delay(120)
  binding.streamText('真的答案来了。')
  await waitFor(() => channel.fillerJob === null, 1000, 'filler cut')
  check(speaker.stopTagCalls > cutCallsBefore, 'scenario 9: the scheduled placeholder is cut by tag', speaker.stopTagCalls)
  await waitFor(() => speaker.events.some(event => event.kind === 'append' && event.at > (speaker.events.findLast(e => e.kind === 'stop-tag')?.at ?? 0)), 2000, 'answer after the cut')
  check(true, 'scenario 9: the real answer plays right after the cut')
  binding.settle('真的答案来了。')
  await delay(80)
  await channel.stop()
}

// -------------------------------------------------------------- scenario 10
// Hanging up while the first session is still opening must not leave a promise
// that freezes the next call.

{
  const speech = makeSpeech({ asrMs: 60, ttsFirstMs: 60, ttsChunkMs: 10 })
  applySettings({ silenceMs: 150, prefillSilenceMs: 0, minSpeechMs: 60, fillerDelayMs: 0 })
  const { channel, binding } = makeChannel({ speech, sessionDelay: 700 })
  const starting = channel.start()
  await waitFor(() => channel.getSnapshot().phase === 'listening', 1500, 'listening')
  const speaker = makeSpeaker()
  channel.speaker = speaker
  speaker.onIdle = () => channel.settlePlayback()
  await feed(channel, LOUD, 350)
  await feed(channel, QUIET, 220)
  await delay(60)
  await channel.stop()
  await starting.catch(() => {})
  check(channel.getSnapshot().phase === 'idle', 'scenario 10: hang-up during session open ends cleanly')
  check(binding.prompts.length === 0, 'scenario 10: the hung-up turn never reaches the session', binding.prompts.length)
  // A new call must open a session and answer normally.
  await channel.start()
  check(channel.getSnapshot().phase === 'listening', 'scenario 10: the next call reaches listening')
  await feed(channel, LOUD, 350)
  await feed(channel, QUIET, 220)
  await waitFor(() => binding.prompts.length === 1, 3000, 'prompt after restart')
  check(binding.prompts.length === 1, 'scenario 10: the next call submits its prompt')
  binding.settle('可以。')
  await delay(80)
  await channel.stop()
}

// -------------------------------------------------------------- scenario 11
// Two utterances recognized while the previous turn is still open must claim
// turns one at a time: one prompt per settled answer, in order, never two.
// This queueing path only exists with auto-mute off: with it on, speech while
// the agent thinks is dropped instead (scenario 19).
{
  const speech = makeSpeech({
    asrMs: 40,
    ttsFirstMs: 40,
    ttsChunkMs: 10,
    transcripts: ['第一个问题', '第二个问题', '第三个问题'],
  })
  applySettings({ silenceMs: 130, prefillSilenceMs: 0, minSpeechMs: 60, fillerDelayMs: 0, firstChunkChars: 0, autoMuteWhileThinking: false })
  const { channel, binding } = makeChannel({ speech })
  await channel.start()
  const speaker = makeSpeaker()
  channel.speaker = speaker
  speaker.onIdle = () => channel.settlePlayback()
  // Let the 250 ms room calibration finish before speaking.
  await feed(channel, QUIET, 300)
  await feed(channel, LOUD, 500)
  await feed(channel, QUIET, 200)
  await waitFor(() => binding.prompts.length === 1, 3000, 'first prompt')
  check(binding.prompts[0].text === '第一个问题', 'scenario 11: the first transcript is used')
  // Two more questions while the first answer is still outstanding.
  await feed(channel, LOUD, 500)
  await feed(channel, QUIET, 200)
  await feed(channel, LOUD, 500)
  await feed(channel, QUIET, 200)
  await delay(150)
  check(binding.prompts.length === 1, 'scenario 11: queued utterances do not prompt early', binding.prompts.length)
  binding.settle('第一个答案。')
  await delay(250)
  check(binding.prompts.length === 2, 'scenario 11: only one queued utterance claims the next turn', binding.prompts.length)
  if (binding.prompts.length >= 2) {
    check(binding.prompts[1].text === '第二个问题', 'scenario 11: turns are claimed in order', binding.prompts[1].text)
  }
  binding.settle('第二个答案。')
  await delay(250)
  check(binding.prompts.length === 3, 'scenario 11: the remaining utterance is submitted after the second', binding.prompts.length)
  if (binding.prompts.length >= 3) {
    check(binding.prompts[2].text === '第三个问题', 'scenario 11: the second queued transcript is used', binding.prompts[2].text)
  }
  binding.settle('第三个答案。')
  await delay(80)
  await channel.stop()
}

// -------------------------------------------------------------- scenario 12
// Hanging up while audio is still playing must leave an idle card that a new
// call can start from: the player's late continuation used to republish
// `listening` over the idle state and block start().
{
  const speech = makeSpeech({ asrMs: 40, ttsFirstMs: 40, ttsChunkMs: 15 })
  applySettings({ silenceMs: 130, prefillSilenceMs: 0, minSpeechMs: 60, fillerDelayMs: 0, firstChunkChars: 0 })
  const { channel, binding } = makeChannel({ speech })
  await channel.start()
  const speaker = makeSpeaker()
  speaker.hold = true // keep "playing" until stopped, like a real queue
  channel.speaker = speaker
  speaker.onIdle = () => channel.settlePlayback()
  await feed(channel, QUIET, 300)
  await feed(channel, LOUD, 500)
  await feed(channel, QUIET, 200)
  await waitFor(() => binding.prompts.length === 1, 3000, 'prompt')
  binding.streamText('这是一个比较长的答案，')
  binding.settle('这是一个比较长的答案，还在播放。')
  await waitFor(() => speaker.appended.length > 0, 2000, 'playing audio')
  await channel.stop()
  await delay(150)
  check(channel.getSnapshot().phase === 'idle', 'scenario 12: hang-up during playback stays idle', channel.getSnapshot().phase)
  const promptsAfterStop = binding.prompts.length
  await channel.start()
  check(channel.getSnapshot().phase === 'listening', 'scenario 12: the next call starts normally')
  check(binding.prompts.length === promptsAfterStop, 'scenario 12: the stopped call submits nothing more', binding.prompts.length)
  await channel.stop()
}


// -------------------------------------------------------------- scenario 13
// A speakerphone leaks the assistant's own voice back into the microphone.
// Residual echo must not barge in; a person speaking over it still must.
{
  const speech = makeSpeech({ asrMs: 60, ttsFirstMs: 80, ttsChunkMs: 20 })
  applySettings({ silenceMs: 200, prefillSilenceMs: 0, minSpeechMs: 60, firstChunkChars: 8 })
  const { channel, binding } = makeChannel({ speech })
  await channel.start()
  const speaker = makeSpeaker()
  channel.speaker = speaker
  speaker.onIdle = () => channel.settlePlayback()
  // Let the room calibration finish first: a user who starts talking during it
  // would raise the floor and make the old detector look quieter than it is.
  await feed(channel, QUIET, 300)
  await feed(channel, LOUD, 400)
  await feed(channel, QUIET, 260)
  await waitFor(() => binding.prompts.length === 1, 3000, 'prompt')
  binding.streamText('我这边先确认一下，')
  await waitFor(() => speaker.appended.length > 0, 2000, 'answer audio')
  speaker.hold = true
  speaker.playing = true
  await delay(320)
  // RMS 0.028: above the 0.02 threshold, below twice it. This is what a
  // speakerphone echo looks like to the detector.
  const ECHO = Float32Array.from({ length: FRAME }, (_, i) => Math.sin((2 * Math.PI * 220 * i) / RATE) * 0.04)
  await feed(channel, ECHO, 600)
  check(channel.interrupted === false, 'scenario 13: playback echo alone does not barge in', { interrupted: channel.interrupted })
  check(channel.recording === false, 'scenario 13: playback echo does not open a turn', { recording: channel.recording })
  const speechStartedAt = Date.now()
  let interruptedAt = 0
  const unsubscribe = channel.subscribe(() => {
    if (channel.interrupted && interruptedAt === 0) interruptedAt = Date.now()
  })
  await feed(channel, LOUD, 500)
  unsubscribe()
  echoBargeInMs = interruptedAt === 0 ? null : interruptedAt - speechStartedAt
  check(channel.interrupted === true, 'scenario 13: a real voice still interrupts the answer')
  check(echoBargeInMs !== null && echoBargeInMs < 600, 'scenario 13: interrupting takes under 600 ms', { bargeIn: echoBargeInMs })
  await feed(channel, QUIET, 300)
  await channel.stop()
}

// -------------------------------------------------------------- scenario 14
// Six turns must not leave timers, jobs or a player behind. The pending-answer
// clock used to tick every 200 ms for the whole call after the first turn.
{
  const speech = makeSpeech({ asrMs: 40, ttsFirstMs: 40, ttsChunkMs: 5 })
  applySettings({ silenceMs: 150, prefillSilenceMs: 0, minSpeechMs: 60, firstChunkChars: 0, fillerDelayMs: 0, maxSpokenSentences: 2 })
  const { channel, binding } = makeChannel({ speech })
  await channel.start()
  const speaker = makeSpeaker()
  channel.speaker = speaker
  speaker.onIdle = () => channel.settlePlayback()
  for (let turn = 0; turn < 6; turn += 1) {
    const before = binding.prompts.length
    await feed(channel, LOUD, 400)
    await feed(channel, QUIET, 220)
    await waitFor(() => binding.prompts.length === before + 1, 3000, `turn ${turn} prompt`)
    binding.streamText(`第${turn}轮回答。`)
    binding.settle(`第${turn}轮回答。`)
    await waitFor(() => channel.getSnapshot().phase === 'listening', 3000, `turn ${turn} settle`)
  }
  await delay(500)
  longCallResidue = {
    jobs: channel.jobs.length,
    waitTimer: channel.waitTimer !== null,
    watchdog: channel.watchdog !== null,
    fillerTimer: channel.fillerTimer !== null,
    settleTimer: channel.settleTimer !== null,
    playing: speaker.playing,
    phase: channel.getSnapshot().phase,
  }
  check(longCallResidue.jobs === 0, 'scenario 14: no synthesis job survives the turns', longCallResidue)
  check(longCallResidue.waitTimer === false, 'scenario 14: the wait clock is not left running', longCallResidue)
  check(longCallResidue.watchdog === false, 'scenario 14: no reply watchdog survives the turns', longCallResidue)
  check(longCallResidue.fillerTimer === false, 'scenario 14: no filler timer survives the turns', longCallResidue)
  check(longCallResidue.settleTimer === false, 'scenario 14: the settle poll stops once playback drains', longCallResidue)
  check(longCallResidue.phase === 'listening', 'scenario 14: six turns leave the call listening', longCallResidue)
  check(binding.prompts.length === 6, 'scenario 14: every turn was submitted once', binding.prompts.length)
  await channel.stop()
}

// -------------------------------------------------------------- scenario 15
// Hanging up while an answer is still streaming must close that turn. The
// abandoned promise used to make the next call wait out the 8 s race.
{
  const speech = makeSpeech({ asrMs: 60, ttsFirstMs: 60 })
  applySettings({ silenceMs: 200, prefillSilenceMs: 0, minSpeechMs: 60, firstChunkChars: 0, fillerDelayMs: 0, maxSpokenSentences: 3 })
  const { channel, binding } = makeChannel({ speech })
  await channel.start()
  let speaker = makeSpeaker()
  channel.speaker = speaker
  speaker.onIdle = () => channel.settlePlayback()
  await feed(channel, LOUD, 400)
  await feed(channel, QUIET, 260)
  await waitFor(() => binding.prompts.length === 1, 3000, 'first prompt')
  binding.streamText('这是第一段回答，')
  await delay(80)
  check(channel.awaiting === true, 'scenario 15: the first turn is still open when the call ends')
  await channel.stop()
  await channel.start()
  speaker = makeSpeaker()
  channel.speaker = speaker
  speaker.onIdle = () => channel.settlePlayback()
  await feed(channel, LOUD, 400)
  const speechEndedAt = Date.now()
  await feed(channel, QUIET, 300)
  const second = await waitFor(() => (binding.prompts.length === 2 ? binding.prompts[1] : null), 9000, 'second prompt').catch(() => null)
  nextCallPromptMs = second === null ? null : second.at - speechEndedAt
  check(second !== null, 'scenario 15: the next call can ask')
  check(nextCallPromptMs !== null && nextCallPromptMs < 900, 'scenario 15: a new call does not wait on the abandoned turn', { promptDelay: nextCallPromptMs })
  await channel.stop()
}

// -------------------------------------------------------------- scenario 16
// Hanging up while the recognizer is in flight must leave the dock idle: a
// late transcript used to land on a released binding and flip the phase.
{
  const speech = makeSpeech({ asrMs: 400 })
  applySettings({ silenceMs: 200, prefillSilenceMs: 0, minSpeechMs: 60, fillerDelayMs: 0 })
  const { channel, binding } = makeChannel({ speech })
  await channel.start()
  const speaker = makeSpeaker()
  channel.speaker = speaker
  speaker.onIdle = () => channel.settlePlayback()
  await feed(channel, LOUD, 400)
  await feed(channel, QUIET, 260)
  await waitFor(() => speech.calls.transcribe.length === 1, 2000, 'recognition in flight')
  await channel.stop()
  await delay(600)
  hangupAsrPhase = channel.getSnapshot().phase
  check(hangupAsrPhase === 'idle', 'scenario 16: hanging up during transcription leaves the call idle', { phase: hangupAsrPhase })
  check(channel.getSnapshot().error === null, 'scenario 16: no late error is shown', { error: channel.getSnapshot().error })
  check(channel.waitTimer === null, 'scenario 16: the wait clock is released on hang-up')
  check(binding.prompts.length === 0, 'scenario 16: the late transcript is not submitted', binding.prompts.length)
  await channel.start()
  check(channel.getSnapshot().phase === 'listening', 'scenario 16: the next call can start')
  await channel.stop()
}

// -------------------------------------------------------------- scenario 17
// Calls live in the dedicated voice Workspace, one timestamped Session each,
// and the mute controls drop or silence audio locally.
{
  const channel = new VoiceChannel({ sessions: {}, remote: {}, effect() {}, slots: {} })
  channel.settings = { agentPreset: '', sessionTitle: '语音频道' }
  const created = []
  const renamed = []
  let counter = 0
  const binding = {
    eventSource: { subscribe: () => () => {}, getSnapshot: () => ({ change: null }) },
    session: { rename: async title => { renamed.push(title) } },
  }
  channel.ctx = {
    sessions: {
      async create(options) {
        created.push(options)
        counter += 1
        return `voice-session-${counter}`
      },
      retain(id) {
        return {
          ready: Promise.resolve(),
          binding,
          release() {},
          sessionId: id,
        }
      },
    },
    remote: {},
    workspaces: {
      list: {
        getSnapshot: () => ({
          phase: 'ready',
          items: [{
            workspaceId: 'ws-voice',
            title: '语音频道',
            path: '/tmp/Documents/deepseek-harness/语音频道',
          }],
        }),
      },
    },
  }
  const workspaceId = await channel.resolveVoiceWorkspace()
  check(workspaceId === 'ws-voice', 'scenario 17: the voice Workspace is discovered by title', workspaceId)
  check(/^\d{2}-\d{2} \d{2}:\d{2} · 语音频道$/u.test(channel.sessionTitleForNow()),
    'scenario 17: session titles put the call time first', channel.sessionTitleForNow())
  await channel.openSession(0)
  await channel.openSession(0)
  check(created.length === 2, 'scenario 17: every call creates its own session', created.length)
  check(created.every(options => options.workspaceId === 'ws-voice'), 'scenario 17: sessions are created inside the voice Workspace', created)
  check(renamed.length === 2, 'scenario 17: each call session is titled', renamed.length)
  channel.titleFromUtterance('嗯，帮我优化一下插件界面和语音设置')
  check(/^\d{2}-\d{2} \d{2}:\d{2} · 帮我优化/u.test(channel.voiceSessionTitle),
    'scenario 17: the first utterance becomes the topic after the time', channel.voiceSessionTitle)

  // Mute controls are local and reversible.
  const speaker = makeSpeaker()
  channel.speaker = speaker
  channel.setMicMuted(true)
  check(channel.getSnapshot().micMuted === true && channel.recording === false,
    'scenario 17: muting the microphone drops the live capture')
  channel.setMicMuted(false)
  check(channel.getSnapshot().micMuted === false, 'scenario 17: the microphone unmutes')
  channel.setSpeakerMuted(true)
  check(channel.getSnapshot().speakerMuted === true && speaker.volume === 0,
    'scenario 17: muting the speaker silences playback')
  channel.setSpeakerMuted(false)
  check(channel.getSnapshot().speakerMuted === false && speaker.volume > 0,
    'scenario 17: unmuting restores the saved volume')

  // Without the Host-prepared Workspace the call still works, in the default one.
  const fallback = new VoiceChannel({ sessions: {}, remote: {} })
  fallback.ctx.workspaces = { list: { getSnapshot: () => ({ phase: 'ready', items: [] }) } }
  check(await fallback.resolveVoiceWorkspace() === null, 'scenario 17: a missing voice Workspace falls back to no workspace')
}

// -------------------------------------------------------------- scenario 18
// Placeholders rotate between calls and have a cooldown inside one call.
{
  applySettings({ silenceMs: 200, prefillSilenceMs: 0, minSpeechMs: 60, fillerDelayMs: 60 })
  const speech = makeSpeech({ asrMs: 40, ttsFirstMs: 20, ttsChunkMs: 5 })
  const { channel } = makeChannel({ speech })
  const phrases = new Set([channel.pickFillerPhrase(), channel.pickFillerPhrase(), channel.pickFillerPhrase()])
  check(phrases.size === 3, 'scenario 18: the placeholder rotates between calls', [...phrases])

  await channel.start()
  channel.speaker = makeSpeaker()
  channel.awaiting = true
  channel.replyText = ''
  channel.muted = false
  channel.lastFillerAt = Date.now()
  channel.armFiller()
  await delay(180)
  check(channel.fillerJob === null, 'scenario 18: a recent placeholder suppresses the next one')
  channel.lastFillerAt = 0
  channel.armFiller()
  await waitFor(() => channel.fillerJob !== null, 1500, 'filler after cooldown')
  check(channel.fillerJob !== null, 'scenario 18: a placeholder is allowed after the cooldown')
  channel.clearFiller()
  // Later turns stay silent even when the model is slow.
  channel.turnIndex = 2
  channel.lastFillerAt = 0
  channel.armFiller()
  await delay(180)
  check(channel.fillerJob === null, 'scenario 18: later turns never get a mechanical placeholder')
  await channel.stop()
}

// -------------------------------------------------------------- scenario 19
// While the agent works the microphone is auto-muted, then reopened for a
// question or at the end of the turn; a manual open wins for that turn.
{
  applySettings({ silenceMs: 200, prefillSilenceMs: 0, minSpeechMs: 60, autoMuteWhileThinking: true })
  const speech = makeSpeech({ asrMs: 40, ttsFirstMs: 20, ttsChunkMs: 5 })
  const { channel, binding } = makeChannel({ speech })
  check(channel.micIsMuted() === false, 'scenario 19: a fresh call starts with the mic open')
  channel.touchAgent()
  check(channel.autoMuted === true && channel.micIsMuted() === true,
    'scenario 19: starting a turn auto-mutes the microphone')
  // The flag and the label are not enough: speech during the turn must be
  // dropped before the recognizer, or a side conversation still reaches the model.
  await feed(channel, LOUD, 600)
  await feed(channel, QUIET, 300)
  check(channel.recording === false && speech.calls.transcribe.length === 0 && binding.prompts.length === 0,
    'scenario 19: speech during auto-mute is dropped before recognition')

  channel.seenAgentEvents.clear()
  channel.trackAgentEvents([{ event: { type: 'tool/call', seq: 9001, data: { name: 'ask_user_question', arguments: '{}' } } }])
  check(channel.autoMuted === false && channel.micIsMuted() === false,
    'scenario 19: asking the user reopens the microphone')

  channel.trackAgentEvents([{ event: { type: 'step/start', seq: 9002, data: {} } }])
  check(channel.autoMuted === true, 'scenario 19: the next step mutes again')

  channel.toggleMicMute()
  check(channel.autoMuted === false && channel.micIsMuted() === false && channel.autoMuteOverride === true,
    'scenario 19: opening the mic manually overrides auto-mute for this turn')

  channel.endAgentWork()
  channel.touchAgent()
  check(channel.autoMuted === true, 'scenario 19: the next turn arms auto-mute again')
  channel.endAgentWork()
  check(channel.autoMuted === false && channel.micIsMuted() === false,
    'scenario 19: finishing the turn reopens the microphone')
  await feed(channel, LOUD, 300)
  check(channel.recording === true, 'scenario 19: speech after the turn reaches the recognizer again')
  channel.recording = false
  channel.utterance = []

  channel.settings = { ...channel.settings, autoMuteWhileThinking: false }
  channel.touchAgent()
  check(channel.autoMuted === false, 'scenario 19: the setting can disable auto-mute')
  await channel.stop()
}

// ------------------------------------------------------------------ summary

console.log('\nSimulated latency (fake service: ASR 350 ms, TTS 120 ms):')
console.log(`  listening after click        ${startListeningMs} ms (session delay was 500 ms)`)
console.log(`  end-of-speech -> prompt      baseline ${baselinePromptDelay} ms   optimized ${speculativePromptDelay} ms`)
console.log(`  end-of-speech -> first audio ${firstAudioDelayMs} ms (model 150 ms + TTS first chunk 120 ms)`)
console.log(`  slow-model filler            ${fillerDelayObserved} ms after prompt (target 200 ms, cached)`)
console.log(`  noisy-room close             ${noisyCloseDelay ?? 'never'} ms after speech (silence target 300, noise above threshold)`)
console.log(`  1st question (slow session)  prompt ${slowSessionPromptMs ?? '—'} ms / first audio ${slowSessionAudioMs ?? '—'} ms after speech (session 900 ms, ASR 300 ms)`)
console.log(`  echo-safe barge-in           interrupt after ${echoBargeInMs ?? '—'} ms (echo 1.4x threshold did not trigger)`)
console.log(`  next call after hang-up      prompt ${nextCallPromptMs ?? '—'} ms after speech (race timeout is 8000)`)
console.log(`  hang-up during ASR           phase ${hangupAsrPhase ?? '—'} (must stay idle)`)
console.log(`  long call (6 turns)          residue ${longCallResidue === null ? '—' : JSON.stringify(longCallResidue)}`)
console.log(failures === 0 ? '\nall pipeline checks passed' : `\n${failures} pipeline check(s) failed`)
process.exit(failures === 0 ? 0 : 1)
