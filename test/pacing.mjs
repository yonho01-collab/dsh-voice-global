/**
 * Pacing regression: natural turn-taking (0.9 s continuation window, full first
 * sentence before speaking, truthful speaking state, visible speech failures,
 * old-default prompt).
 *
 * Runs the built client.js under a stub browser with a controlled fake speech
 * service and speaker: no microphone, no network, no credential. Traces hold
 * timings and text lengths only.
 *
 * Run with `node test/pacing.mjs`; exits 1 on failure.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createEndpointDetector } from '../src/audio/endpoint.js'

const here = dirname(fileURLToPath(import.meta.url))
const source = readFileSync(join(here, '..', 'client.js'), 'utf8')

// ------------------------------------------------------------ browser stubs
class FakeAudioContext {
  constructor() {
    this.currentTime = 0
    this.sampleRate = 48000
    this.state = 'running'
    this.destination = {}
  }
  resume() { return Promise.resolve() }
  close() { return Promise.resolve() }
  createBuffer(channels, length, rate) { return { duration: length / rate, copyToChannel() {} } }
  createBufferSource() {
    const source = { buffer: null, connect() {}, start(at) { this.startedAt = at }, stop() {}, onended: null }
    this.sources = this.sources ?? []
    this.sources.push(source)
    return source
  }
  createGain() { return { gain: { value: 1, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {} }, connect() {}, disconnect() {} } }
  createOscillator() { return { frequency: { value: 0 }, connect() {}, start() {}, stop() {} } }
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
if (globalThis.crypto === undefined) globalThis.crypto = { randomUUID: () => 'pacing-session' }

new Function(source)()

const React = { createElement: () => ({}), useState: value => [value, () => {}], useEffect: () => {} }
const plugin = captured.factory(name => {
  if (name === 'react') return React
  throw new Error(`unexpected require(${name})`)
})
const { VoiceChannel, Speaker, splitSentences, speakableSentence, statusFor, composerStatusOf, audioCache } = plugin.__test__
const SETTINGS_KEY = 'dsh.voice-global.settings'
const DEBUG_KEY = 'dsh.voice-global.debug'

// --------------------------------------------------------------- utilities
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
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const traceLines = () => globalThis.__vgTrace ?? []
const clearTrace = () => { globalThis.__vgTrace = [] }
const setStored = stored => {
  if (stored === null) localStorage.removeItem(SETTINGS_KEY)
  else localStorage.setItem(SETTINGS_KEY, JSON.stringify(stored))
}
const stored = () => JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}')

/**
 * Wait until a probe is truthy.
 * @param {() => any} probe - condition.
 * @param {number} timeoutMs - deadline.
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

// Controlled speech: each synthesize call returns a stream whose chunks the
// test pushes, so state transitions can be observed between chunks.
function makeControlledSpeech(text = '问个问题') {
  const calls = { transcribe: 0, synthesize: [], catalog: 0 }
  const streams = []
  const service = {
    calls,
    streams,
    catalog: async () => {
      calls.catalog += 1
      return { ok: true, value: {
        sampleRate: 24000, maxTextLength: 600, silenceMs: 900, maxUtteranceMs: 15000,
        threshold: 0.02, minSpeechMs: 60, asrProvider: 'sim', ttsProvider: 'sim',
        voice: { speaker: 'sim', speechRate: 0, pitch: 0, style: 'natural' }, voices: [],
      } }
    },
    async transcribe() {
      calls.transcribe += 1
      return { ok: true, value: { text } }
    },
    synthesize(request, signal) {
      calls.synthesize.push({ text: request.text, at: Date.now() })
      const queue = []
      let done = false
      let failure = null
      let wake = null
      const control = {
        request,
        push(audio) { queue.push({ audio, sampleRate: 24000 }); wake?.() },
        end() { done = true; wake?.() },
        fail(error) { failure = error; done = true; wake?.() },
      }
      streams.push(control)
      signal?.addEventListener?.('abort', () => { done = true; wake?.() })
      const stream = (async function* streamer() {
        for (;;) {
          if (signal?.aborted) return
          if (queue.length > 0) { yield queue.shift(); continue }
          if (failure !== null) throw failure
          if (done) return
          await new Promise(resolve => { wake = resolve })
        }
      })()
      return { ok: true, value: stream }
    },
  }
  return service
}

/** A speaker whose audio lifetime the test controls; append reports scheduling. */
function makeSpeaker() {
  const entries = new Map()
  return {
    volume: 0, appended: [], stopCalls: 0, stopTagCalls: 0, disposed: 0,
    events: [],
    context: { currentTime: 0, state: 'running' },
    contextOf() { return this.context },
    get playing() { return entries.size > 0 },
    get remaining() { return 0 },
    activeKind() {
      let filler = false
      for (const kind of entries.values()) {
        if (kind === 'answer') return 'answer'
        if (kind === 'filler') filler = true
      }
      return filler ? 'filler' : ''
    },
    append(audio, rate, tag = 0, kind = '') {
      if (!audio || audio === 'EMPTY') return false
      entries.set(tag, kind)
      this.appended.push({ audio, rate, tag, kind, at: Date.now() })
      this.events.push({ kind: 'append', at: Date.now() })
      return true
    },
    finish(tag) {
      if (entries.delete(tag) && entries.size === 0) this.onIdle?.()
    },
    stopTag(tag) {
      this.stopTagCalls += 1
      this.events.push({ kind: 'stop-tag', tag, at: Date.now() })
      if (entries.delete(tag) && entries.size === 0) this.onIdle?.()
    },
    stop() {
      this.stopCalls += 1
      entries.clear()
      this.events.push({ kind: 'stop', at: Date.now() })
    },
    dispose() { this.disposed += 1; this.stop() },
  }
}

/** Event-window binding: prompt calls are recorded; tests publish entries. */
function makeBinding() {
  let change = null
  let seq = 1
  const listeners = new Set()
  const prompts = []
  const eventSource = {
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    getSnapshot() { return { change } },
  }
  const publish = next => { change = next; for (const listener of [...listeners]) listener() }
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
      publish({ kind: 'append', entries: [{ type: 'transient', event: { seq, time: Date.now(), data: { attemptId: 'sim', step: 0, chunk: { type: 'text-delta', text } } } }] })
    },
    settle(text) {
      seq += 1
      publish({ kind: 'settle-assistant', entry: { type: 'event', event: { type: 'assistant/message', seq, data: { content: [{ type: 'text', text }] } } } })
    },
    event(type, data = {}) {
      seq += 1
      publish({ kind: 'append', entries: [{ type: 'event', event: { type, seq, time: Date.now(), data } }] })
    },
  }
}

/**
 * Build a channel driven by the real pipeline with stubbed mic/session.
 * @param {object} speech - fake speech service.
 * @returns {Promise<{channel: object, binding: object, speaker: object}>} the fixtures.
 */
async function makeCall(speech) {
  // Phrases remembered by an earlier scenario would bypass synthesis here.
  audioCache.clear()
  const channel = new VoiceChannel({ sessions: {}, remote: {}, effect() {}, slots: {} })
  channel.voiceService = speech
  const binding = makeBinding()
  channel.openMicrophone = async () => {
    channel.stream = { getTracks: () => [{ stop() {} }] }
    channel.deviceRate = 48000
  }
  channel.openSession = async () => {
    channel.binding = binding.binding
    channel.unsubscribeWindow = binding.binding.eventSource.subscribe(() => channel.onEventWindow())
    channel.update({ sessionId: 'sim-session' })
  }
  channel.openPresence = async () => {}
  channel.resolveVoiceWorkspace = async () => '语音频道'
  // Speak only when a sentence is queued; the filler cache priming is not
  // under test here and would consume the first synthesize call.
  channel.primePhrase = async () => {}
  await channel.start()
  const speaker = makeSpeaker()
  channel.speaker = speaker
  speaker.onIdle = () => channel.settlePlayback()
  channel.calibrateUntil = 0
  await waitFor(() => channel.getSnapshot().phase === 'listening', 2000, 'call listening')
  return { channel, binding, speaker }
}

const RATE = 48000
const FRAME = 2048
const FRAME_MS = (FRAME / RATE) * 1000
const LOUD = Float32Array.from({ length: FRAME }, (_, i) => Math.sin((2 * Math.PI * 220 * i) / RATE) * 0.25)
const QUIET = new Float32Array(FRAME)

/**
 * Feed a number of frames, synchronously (the detector uses frameMs, not wall clock).
 * @param {object} channel - live channel.
 * @param {Float32Array} frame - frame to repeat.
 * @param {number} ms - duration to feed.
 */
function feed(channel, frame, ms) {
  const count = Math.max(1, Math.round(ms / FRAME_MS))
  for (let i = 0; i < count; i += 1) channel.onFrame(frame, RATE)
}

// ============================================================ AC-03 / AC-04
{
  for (const rate of [48000, 44100]) {
    const frameMs = (2048 / rate) * 1000
    const detector = createEndpointDetector()
    const base = {
      frameMs, nowMs: 1, threshold: 0.012, silenceMs: 900, minSpeechMs: 0,
      maxUtteranceMs: 13500, calibrationEnd: 0, playing: false, speaking: false,
      playbackGuardUntil: 0, lastPlaybackAt: -1e9,
    }
    detector.push({ ...base, recording: true, level: 0.3 })
    let result
    let frames = 0
    for (let i = 0; i < 100; i += 1) {
      result = detector.push({ ...base, recording: true, level: 0 })
      frames += 1
      if (result.event === 'endpoint') break
    }
    check(result.event === 'endpoint' && result.silentMs >= 900 && result.silentMs < 900 + frameMs,
      `AC-03: ${rate} Hz closes the turn at ${result.silentMs?.toFixed(1)} ms (>= 900, < 900 + ${frameMs.toFixed(1)})`,
      { frames, silent: result.silentMs })
    // 800 ms of silence never reaches the threshold at either rate.
    const probe = createEndpointDetector()
    probe.push({ ...base, recording: true, level: 0.3 })
    let early = 'none'
    for (let i = 0; i < Math.floor(800 / frameMs); i += 1) {
      const r = probe.push({ ...base, recording: true, level: 0 })
      if (r.event === 'endpoint') early = 'endpoint'
    }
    check(early === 'none', `AC-03: ${rate} Hz does not end after 800 ms of silence`)
  }
  // AC-04: an explicit 1500 ms keeps working.
  const detector = createEndpointDetector()
  const base = {
    frameMs: 42.666, nowMs: 1, threshold: 0.012, silenceMs: 1500, minSpeechMs: 0,
    maxUtteranceMs: 13500, calibrationEnd: 0, playing: false, speaking: false,
    playbackGuardUntil: 0, lastPlaybackAt: -1e9,
  }
  detector.push({ ...base, recording: true, level: 0.3 })
  let silent = 0
  let event = 'none'
  for (let i = 0; i < 100; i += 1) {
    const r = detector.push({ ...base, recording: true, level: 0 })
    silent = r.silentMs
    event = r.event
    if (event === 'endpoint') break
  }
  check(event === 'endpoint' && silent >= 1500, 'AC-04: a custom 1500 ms silence is honoured', { silent, event })
}

// ====================================================== AC-06/10/11/12 split
{
  const line = '根据你刚才提供的时间，下午三点更合适。后面的句子还没完'
  const strict = splitSentences(line, false, 600, 0)
  check(strict.sentences[0] === '根据你刚才提供的时间，下午三点更合适。',
    'AC-06: the first sentence runs to the terminator and keeps its comma', strict.sentences)
  const old = splitSentences(line, false, 600, 10)
  check(old.sentences[0] === '根据你刚才提供的时间，',
    'AC-06 control: the old eager=10 cut still stops at the comma', old.sentences)
  check(speakableSentence(strict.sentences[0]) === '根据你刚才提供的时间，下午三点更合适。',
    'AC-06: the inner comma survives speakableSentence', speakableSentence(strict.sentences[0]))

  const noStop = splitSentences('好的我马上处理', false, 600, 0)
  check(noStop.sentences.length === 0 && noStop.rest === '好的我马上处理',
    'AC-10: an unpunctuated reply is not spoken early', noStop)
  const flushed = splitSentences('好的我马上处理', true, 600, 0)
  check(flushed.sentences.length === 1 && flushed.sentences[0] === '好的我马上处理' && flushed.rest === '',
    'AC-10: flush reads the whole unpunctuated reply', flushed)

  const long = '字'.repeat(601)
  const cut = splitSentences(long, false, 600, 0)
  check(cut.sentences[0].length === 600 && cut.rest.length === 1,
    'AC-11: 601 characters are cut at the 600 safety boundary (not a full sentence)', { first: cut.sentences[0]?.length, rest: cut.rest.length })

  const lateStop = `${'字'.repeat(600)}。尾巴`
  const cut2 = splitSentences(lateStop, false, 600, 0)
  const rejoined = cut2.sentences.join('') + cut2.rest
  check(cut2.sentences[0].length === 600 && rejoined === lateStop,
    'AC-12: a terminator after 600 characters keeps the remainder (nothing lost)', { first: cut2.sentences[0]?.length, rest: cut2.rest })
}

// ================================================= AC-20/21/22 settings logic
{
  setStored(null)
  const fresh = plugin.__test__ && (await import('../src/shared/settings.js'))
  const defaults = fresh.DEFAULT_SETTINGS
  check(defaults.silenceMs === 900 && defaults.firstChunkChars === 0,
    'AC-20: defaults are 900 ms silence and 0 first-chunk characters', { silenceMs: defaults.silenceMs, firstChunkChars: defaults.firstChunkChars })
  check(defaults.autoMuteWhileThinking === true && defaults.fillerDelayMs === 2800
    && defaults.prefillSilenceMs === 250 && defaults.maxUtteranceMs === 14000
    && defaults.maxChars === 600 && defaults.maxSpokenSentences === 0,
  'AC-20: the other defaults are unchanged')
  check(fresh.pacingPromptPending() === false, 'AC-20: no prompt without stored settings')

  setStored({ silenceMs: 1500, firstChunkChars: 20, fillerDelayMs: 0, maxSpokenSentences: 3 })
  const custom = fresh.loadSettings()
  check(custom.silenceMs === 1500 && custom.firstChunkChars === 20 && custom.fillerDelayMs === 0
    && custom.maxSpokenSentences === 3 && fresh.pacingPromptPending() === false,
  'AC-21: custom values load unchanged and never prompt')

  setStored({ silenceMs: 400, firstChunkChars: 10, hotkey: 'Alt+X' })
  check(fresh.pacingPromptPending() === true && fresh.loadSettings().silenceMs === 400
    && fresh.loadSettings().firstChunkChars === 10,
  'AC-22: old 400/10 is not migrated silently and prompts')
  fresh.acceptPacingDefaults()
  const accepted = stored()
  check(accepted.silenceMs === 900 && accepted.firstChunkChars === 0 && accepted.pacingChoice === 'accepted'
    && accepted.hotkey === 'Alt+X' && fresh.pacingPromptPending() === false,
  'AC-22: accepting changes only the two values', accepted)

  setStored({ silenceMs: 400, firstChunkChars: 10 })
  fresh.keepPacing()
  check(JSON.stringify(stored()) === JSON.stringify({ silenceMs: 400, firstChunkChars: 10, pacingChoice: 'kept' })
    && fresh.pacingPromptPending() === false,
  'AC-22: keeping writes only the choice', stored())
}

// ============================================ AC-01/02/05/03 with the channel
{
  setStored(null) // fresh defaults: 900 ms, 0, prefill 250, minSpeech 200
  localStorage.setItem(DEBUG_KEY, '1')
  clearTrace()
  const speech = makeControlledSpeech()
  const { channel, binding } = await makeCall(speech)
  feed(channel, LOUD, 700) // onset + enough voiced audio for a speculative pass
  await delay(60)
  check(channel.getSnapshot().recording === true, 'AC-01: an utterance opens and records', channel.getSnapshot().phase)
  feed(channel, QUIET, 500) // 0.5 s pause
  await delay(40)
  check(channel.getSnapshot().recording === true && binding.prompts.length === 0,
    'AC-01: a 500 ms pause stays in the same turn (still recording, no submission)',
    { recording: channel.getSnapshot().recording, prompts: binding.prompts.length })
  feed(channel, LOUD, 300) // resume
  await delay(30)
  check(traceLines().some(line => line.startsWith('asr:speculation-drop resumed')),
    'AC-01: resuming drops the provisional recognition (resumed)')
  feed(channel, QUIET, 800) // 0.8 s pause
  await delay(40)
  check(channel.getSnapshot().recording === true && binding.prompts.length === 0,
    'AC-02: an 800 ms pause stays in the same turn',
    { recording: channel.getSnapshot().recording, prompts: binding.prompts.length })
  feed(channel, LOUD, 220)
  await delay(30)
  // Final silence until the endpoint closes the turn; 900 ms at 2048/48k.
  feed(channel, QUIET, 960)
  feed(channel, QUIET, 400)
  await waitFor(() => binding.prompts.length === 1, 2000, 'single prompt')
  check(binding.prompts.length === 1, 'AC-05: several short pauses produce exactly one submission', binding.prompts.length)
  const ends = traceLines().filter(line => line.startsWith('utterance:end'))
  check(ends.length === 1, 'AC-05: the utterance is closed once', ends)
  const silentMatch = /silent (\d+)/.exec(ends[0] ?? '')
  const silent = silentMatch ? Number(silentMatch[1]) : NaN
  check(silent >= 900 && silent < 900 + FRAME_MS,
    `AC-03: endpoint trace silent value ${silent} ms lies in [900, ${(900 + FRAME_MS).toFixed(1)})`, ends[0])
  const snap = channel.getSnapshot()
  check(snap.stage === 'sent' && snap.phase === 'thinking' && snap.speakingKind === ''
    && snap.autoMuted === true && snap.recording === false,
  'D-2/D-3: after submission the call is thinking, auto-muted, and not speaking',
  { stage: snap.stage, phase: snap.phase, kind: snap.speakingKind, autoMuted: snap.autoMuted })
  check(speech.calls.transcribe >= 1 && binding.prompts[0].text === '问个问题', 'the transcript reached the session once')
  await channel.stop()
}

// ============================== D-4/D-5/D-6 + AC-06/07/08/13 + first sound
{
  setStored({ silenceMs: 150, prefillSilenceMs: 0, fillerDelayMs: 0, minSpeechMs: 60 })
  localStorage.setItem(DEBUG_KEY, '1')
  clearTrace()
  const speech = makeControlledSpeech()
  const { channel, binding, speaker } = await makeCall(speech)
  feed(channel, LOUD, 260)
  feed(channel, QUIET, 260)
  await waitFor(() => binding.prompts.length === 1, 2000, 'prompt')
  let snap = channel.getSnapshot()
  check(snap.phase === 'thinking' && snap.speakingKind === '', 'D-3: right after submission nothing is speaking', snap.phase)

  // First clause arrives (comma, no terminator): nothing sent to synthesis.
  binding.streamText('根据你刚才提供的时间，')
  await delay(40)
  check(speech.calls.synthesize.length === 0,
    'AC-06: a reply ending on a comma is not sent to synthesis', speech.calls.synthesize.map(item => item.text))
  snap = channel.getSnapshot()
  check(snap.phase === 'thinking' && snap.speakingKind === '',
    'D-5: text in hand but no audio yet is still thinking, not AI speaking', { phase: snap.phase, kind: snap.speakingKind })

  // Rest of the first sentence arrives: accepted immediately, no timer.
  const before = Date.now()
  binding.streamText('下午三点更合适。')
  await delay(10)
  check(speech.calls.synthesize.length === 1 && speech.calls.synthesize[0].text === '根据你刚才提供的时间，下午三点更合适。',
    'AC-06: the first synthesis request carries the complete sentence', speech.calls.synthesize.map(item => item.text))
  const marks = channel.turnMarks
  check(marks?.sentenceAt !== undefined && marks?.synthAt !== undefined,
    'AC-08: sentence-ready and synth-start marks are both recorded', { sentenceAt: marks?.sentenceAt, synthAt: marks?.synthAt })
  check(Math.abs((marks?.synthAt ?? 0) - (marks?.sentenceAt ?? 0)) <= 5,
    'AC-08: sent to synthesis in the same synchronous step (no new timer)',
    { sentenceAt: marks?.sentenceAt, synthAt: marks?.synthAt, wall: Date.now() - before })
  check(traceLines().some(line => line.startsWith('sentence:first-ready ')) && traceLines().some(line => line.startsWith('speech:synth answer ')),
    'AC-08: trace records sentence-ready and synth-start (timing/length only)')
  const traceAll = traceLines().join('\n')
  check(!/根据你刚才|下午三点/.test(traceAll), 'trace carries no reply text')

  // Still thinking before the first chunk is scheduled (not "AI speaking").
  snap = channel.getSnapshot()
  check(snap.phase === 'thinking' && snap.speakingKind === '',
    'D-5: the synthesis request alone does not flip to speaking', { phase: snap.phase, kind: snap.speakingKind })
  check(typeof statusFor(snap) === 'string' && !/AI 正在说话/.test(statusFor(snap)),
    'D-5: the status line does not claim AI is speaking before audio', statusFor(snap))

  // An empty chunk is a no-op: not scheduled, not speaking.
  speaker.append('EMPTY') // simulated directly below via the stream
  speech.streams[0].push('EMPTY')
  await delay(30)
  check(snap.speakingKind === '' || channel.getSnapshot().speakingKind === '',
    'D-5: an empty audio chunk is not counted as first sound', channel.getSnapshot().speakingKind)

  // First real chunk: scheduled → speaking/answer, marks.audioAt, enterSpeaking.
  speech.streams[0].push(Buffer.from('chunk#0', 'utf8').toString('base64'))
  speech.streams[0].end()
  await waitFor(() => channel.getSnapshot().speakingKind === 'answer', 2000, 'answer scheduled')
  snap = channel.getSnapshot()
  check(snap.phase === 'speaking' && snap.speakingKind === 'answer',
    'D-5: the call becomes speaking only when answer audio is scheduled', { phase: snap.phase, kind: snap.speakingKind })
  check(statusFor(snap) === 'AI 正在说话', 'D-5: the status line now reads AI 正在说话', statusFor(snap))
  check(marks?.audioAt !== undefined, 'AC-07: audioAt recorded when the first answer chunk was scheduled')
  check(marks.audioAt < Date.now() + 1000 && binding.prompts.length === 1 && channel.awaiting === true,
    'AC-07: the first sentence is scheduled while the reply is still streaming', { awaiting: channel.awaiting })
  check(traceLines().some(line => line.startsWith('speech:audio-scheduled answer ')),
    'AC-07: trace records the answer audio scheduling time')
  check(speaker.appended.length === 1 && speaker.appended[0].kind === 'answer',
    'the answer chunk was appended as answer audio', speaker.appended)

  // Between sentences: audio drains while the answer is still pending → thinking.
  speaker.finish(speaker.appended[0].tag)
  await delay(20)
  snap = channel.getSnapshot()
  check(channel.awaiting === true && snap.phase === 'thinking' && snap.speakingKind === '',
    'D-6: with no audio left while the reply is pending, the call returns to thinking', { phase: snap.phase, kind: snap.speakingKind })

  // Second sentence complete → second request; first chunk again → speaking.
  binding.streamText('第二句也完整。')
  await delay(20)
  check(speech.calls.synthesize.length === 2 && speech.calls.synthesize[1].text === '第二句也完整。',
    'AC-09: the next sentence is sent whole at its terminator', speech.calls.synthesize.map(item => item.text))
  check(channel.getSnapshot().speakingKind === '', 'D-6: still thinking until the second sentence audio is scheduled')
  speech.streams[1].push(Buffer.from('chunk#1', 'utf8').toString('base64'))
  speech.streams[1].end()
  await waitFor(() => channel.getSnapshot().speakingKind === 'answer', 2000, 'second answer scheduled')
  check(channel.getSnapshot().phase === 'speaking', 'D-6: the second sentence flips back to speaking when scheduled')
  speaker.finish(speaker.appended[speaker.appended.length - 1].tag)

  const spokenTexts = speech.calls.synthesize.map(item => item.text)
  check(!spokenTexts.some(text => /正在想|深度求索|等上一轮|正在识别/.test(text)),
    'AC-13: process text is never sent to synthesis', spokenTexts)

  await channel.stop()
}

// ============================== AC-10 on the channel: flush reads the tail
{
  setStored({ silenceMs: 150, prefillSilenceMs: 0, fillerDelayMs: 0, minSpeechMs: 60 })
  const speech = makeControlledSpeech()
  const { channel, binding, speaker } = await makeCall(speech)
  feed(channel, LOUD, 260)
  feed(channel, QUIET, 260)
  await waitFor(() => binding.prompts.length === 1, 2000, 'prompt')
  // The whole reply arrives at settlement, with no terminator anywhere.
  binding.settle('好的我马上处理')
  await waitFor(() => speech.calls.synthesize.length === 1, 2000, 'flush sentence')
  check(speech.calls.synthesize[0].text === '好的我马上处理',
    'AC-10: a reply that ends without punctuation is read on flush', speech.calls.synthesize.map(item => item.text))
  check(speech.calls.synthesize[0].at - (channel.turnMarks?.sentenceAt ?? 0) <= 5,
    'AC-10: the flushed tail is spoken in the same step (no extra timer)')
  speech.streams[0].push(Buffer.from('tail#0', 'utf8').toString('base64'))
  speech.streams[0].end()
  await waitFor(() => channel.getSnapshot().speakingKind === 'answer', 2000, 'tail scheduled')
  check(channel.getSnapshot().phase === 'speaking', 'AC-10: the flushed sentence becomes audible')
  speaker.finish(speaker.appended[speaker.appended.length - 1].tag)
  await channel.stop()
}

// ====================================================== AC-14 filler + cut
{
  setStored({ silenceMs: 150, prefillSilenceMs: 0, fillerDelayMs: 60, minSpeechMs: 60 })
  localStorage.setItem(DEBUG_KEY, '1')
  clearTrace()
  const speech = makeControlledSpeech()
  const { channel, binding, speaker } = await makeCall(speech)
  feed(channel, LOUD, 260)
  feed(channel, QUIET, 260)
  await waitFor(() => binding.prompts.length === 1, 2000, 'prompt')
  await waitFor(() => speech.calls.synthesize.length === 1, 2000, 'filler synthesis')
  const fillerRequest = speech.calls.synthesize[0]
  check(channel.getSnapshot().speakingKind === '' && channel.getSnapshot().phase === 'thinking',
    'D-4: before filler audio is scheduled the call is still thinking')
  speech.streams[0].push(Buffer.from('filler#0', 'utf8').toString('base64'))
  speech.streams[0].end()
  await waitFor(() => channel.getSnapshot().speakingKind === 'filler', 2000, 'filler scheduled')
  let snap = channel.getSnapshot()
  check(snap.phase !== 'speaking' && snap.speakingKind === 'filler',
    'D-4: filler audio is scheduled, but the call does not say AI is speaking', { phase: snap.phase, kind: snap.speakingKind })
  const fillerStatus = statusFor(snap)
  check(!/AI 正在说话/.test(fillerStatus) && /深度求索|正在想|等上一轮/.test(fillerStatus),
    'D-4: the status line keeps the thinking/tool text during a filler', fillerStatus)
  check(speaker.appended.length === 1 && speaker.appended[0].kind === 'filler',
    'AC-14: the placeholder is appended as filler, not answer')
  check(traceLines().some(line => line === 'filler:sent'), 'AC-14: filler:sent is traced')

  // Answer text arrives: filler cut, stopTag on the filler, kind cleared.
  binding.streamText('第一句完整。')
  await waitFor(() => traceLines().some(line => line === 'filler:cut'), 2000, 'filler cut')
  snap = channel.getSnapshot()
  check(speaker.stopTagCalls >= 1 && snap.speakingKind === '' && snap.phase === 'thinking',
    'AC-14: arrival of the answer cuts the filler and leaves no false speaking state', { kind: snap.speakingKind, phase: snap.phase })
  await waitFor(() => speech.calls.synthesize.length === 2, 2000, 'answer synthesis after filler')
  check(speech.calls.synthesize[1].text === '第一句完整。',
    'AC-14: after the filler is cut, the full first sentence is sent', speech.calls.synthesize.map(item => item.text))
  speech.streams[1].push(Buffer.from('answer#0', 'utf8').toString('base64'))
  speech.streams[1].end()
  await waitFor(() => channel.getSnapshot().speakingKind === 'answer', 2000, 'answer after filler')
  check(channel.getSnapshot().phase === 'speaking', 'D-5: the answer chunk flips the call to speaking')
  await channel.stop()
}

// ============================ P1: a turn can end while its filler is present
{
  setStored({ silenceMs: 150, prefillSilenceMs: 0, fillerDelayMs: 60, minSpeechMs: 60 })
  const speech = makeControlledSpeech()
  const { channel, binding, speaker } = await makeCall(speech)
  feed(channel, LOUD, 260)
  feed(channel, QUIET, 260)
  await waitFor(() => binding.prompts.length === 1, 2000, 'P1 prompt')
  binding.event('turn/start')
  await waitFor(() => speech.calls.synthesize.length === 1, 2000, 'P1 filler synthesis')
  speech.streams[0].push(Buffer.from('filler#0', 'utf8').toString('base64'))
  speech.streams[0].end()
  await waitFor(() => channel.getSnapshot().speakingKind === 'filler', 2000, 'P1 filler scheduled')
  let snap = channel.getSnapshot()
  check(snap.phase === 'thinking' && snap.speakingKind === 'filler' && snap.autoMuted === true,
    'P1 setup: a first-turn filler is audible while the turn is still thinking',
    { phase: snap.phase, kind: snap.speakingKind, autoMuted: snap.autoMuted })

  binding.event('turn/end')
  snap = channel.getSnapshot()
  check(snap.phase === 'listening' && snap.speakingKind === '' && snap.autoMuted === false
    && channel.awaiting === false,
  'P1 turn/end: the scheduled filler is cut and the call returns to listening',
  { phase: snap.phase, kind: snap.speakingKind, autoMuted: snap.autoMuted, awaiting: channel.awaiting })
  check(!speaker.playing && speaker.stopTagCalls >= 1 && channel.fillerJob === null,
    'P1 turn/end: only the filler is stopped and no placeholder job stays behind',
    { playing: speaker.playing, stopTagCalls: speaker.stopTagCalls, fillerJob: channel.fillerJob !== null })
  check(statusFor(snap) === '在听 · 直接说话' && composerStatusOf(snap) === '在听 · 直接说话',
    'P1 turn/end: neither status keeps saying DeepSeek is thinking',
    { dock: statusFor(snap), composer: composerStatusOf(snap) })

  // The next turn still works after a turn ended with no answer.
  // The echo guard from the filler that just got cut has to pass first.
  await waitFor(() => Date.now() >= channel.playbackGuardUntil, 2000, 'P1 playback guard')
  feed(channel, LOUD, 260)
  feed(channel, QUIET, 260)
  const nextPrompt = await waitFor(() => binding.prompts.length === 2, 2000, 'P1 next prompt')
    .then(() => true, () => false)
  snap = channel.getSnapshot()
  check(nextPrompt && snap.phase === 'thinking' && snap.stage === 'sent',
    'P1 turn/end: the next turn still submits after the cleanup',
    { prompts: binding.prompts.length, phase: snap.phase, stage: snap.stage })
  await channel.stop()
}

{
  setStored({ silenceMs: 150, prefillSilenceMs: 0, fillerDelayMs: 60, minSpeechMs: 60 })
  const speech = makeControlledSpeech()
  const { channel, binding, speaker } = await makeCall(speech)
  feed(channel, LOUD, 260)
  feed(channel, QUIET, 260)
  await waitFor(() => binding.prompts.length === 1, 2000, 'P1 failed prompt')
  binding.event('turn/start')
  await waitFor(() => speech.calls.synthesize.length === 1, 2000, 'P1 failed filler synthesis')
  speech.streams[0].push(Buffer.from('filler#0', 'utf8').toString('base64'))
  speech.streams[0].end()
  await waitFor(() => channel.getSnapshot().speakingKind === 'filler', 2000, 'P1 failed filler scheduled')

  // A manual mute during auto-mute must survive the automatic release.
  channel.toggleMicMute()
  channel.toggleMicMute()
  let snap = channel.getSnapshot()
  check(snap.micMuted === true && snap.autoMuted === false,
    'P1 setup: the user chose to mute by hand while the filler played',
    { micMuted: snap.micMuted, autoMuted: snap.autoMuted })

  binding.event('turn/failed')
  snap = channel.getSnapshot()
  check(snap.phase === 'listening' && snap.speakingKind === '' && snap.autoMuted === false
    && snap.micMuted === true,
  'P1 turn/failed: auto-mute is released and the call returns to listening, manual mute stays',
  { phase: snap.phase, kind: snap.speakingKind, autoMuted: snap.autoMuted, micMuted: snap.micMuted })
  check(speaker.stopTagCalls >= 1 && !speaker.playing,
    'P1 turn/failed: the scheduled filler stops with the failed turn')
  await channel.stop()
}

for (const type of ['turn/end', 'turn/failed']) {
  setStored({ silenceMs: 150, prefillSilenceMs: 0, fillerDelayMs: 60, minSpeechMs: 60 })
  const speech = makeControlledSpeech()
  const { channel, binding, speaker } = await makeCall(speech)
  feed(channel, LOUD, 260)
  feed(channel, QUIET, 260)
  await waitFor(() => binding.prompts.length === 1, 2000, `P1 ${type} prompt`)
  binding.event('turn/start')
  await waitFor(() => speech.calls.synthesize.length === 1, 2000, `P1 ${type} filler synthesis`)
  let snap = channel.getSnapshot()
  check(snap.phase === 'thinking' && snap.speakingKind === '' && speaker.appended.length === 0,
    `P1 ${type}: the filler has not been scheduled yet`,
    { phase: snap.phase, kind: snap.speakingKind, appended: speaker.appended.length })

  binding.event(type)
  snap = channel.getSnapshot()
  check(snap.phase === 'listening' && snap.speakingKind === '' && !channel.awaiting
    && channel.fillerJob === null && channel.jobs.length === 0 && speaker.appended.length === 0,
  `P1 ${type}: an in-flight filler is cancelled by the turn ending`,
  { phase: snap.phase, kind: snap.speakingKind, jobs: channel.jobs.length, fillerJob: channel.fillerJob !== null })

  // Audio the provider emits after the abort must never reach the speaker.
  speech.streams[0].push(Buffer.from('late#0', 'utf8').toString('base64'))
  speech.streams[0].end()
  await delay(60)
  snap = channel.getSnapshot()
  check(speaker.appended.length === 0 && snap.phase === 'listening' && snap.speakingKind === '',
    `P1 ${type}: late filler audio can no longer be scheduled after the turn ends`,
    { appended: speaker.appended.length, phase: snap.phase, kind: snap.speakingKind })
  await channel.stop()
}

{
  // The placeholder timer has been armed but has not fired yet.
  setStored({ silenceMs: 150, prefillSilenceMs: 0, fillerDelayMs: 200, minSpeechMs: 60 })
  const speech = makeControlledSpeech()
  const { channel, binding, speaker } = await makeCall(speech)
  feed(channel, LOUD, 260)
  feed(channel, QUIET, 260)
  await waitFor(() => binding.prompts.length === 1, 2000, 'P1 timer prompt')
  binding.event('turn/start')
  binding.event('turn/end')
  const timerCleared = channel.fillerTimer === null
  await delay(260)
  const snap = channel.getSnapshot()
  check(timerCleared && speech.calls.synthesize.length === 0 && speaker.appended.length === 0
    && snap.phase === 'listening' && snap.speakingKind === '',
  'P1 turn/end: a filler timer that has not fired is cleared and cannot speak late',
  { timerCleared, synth: speech.calls.synthesize.length, appended: speaker.appended.length, phase: snap.phase })
  await channel.stop()
}

{
  // Answer audio is a different job/tag and must keep playing through turn/end.
  setStored({ silenceMs: 150, prefillSilenceMs: 0, fillerDelayMs: 0, minSpeechMs: 60 })
  const speech = makeControlledSpeech()
  const { channel, binding, speaker } = await makeCall(speech)
  feed(channel, LOUD, 260)
  feed(channel, QUIET, 260)
  await waitFor(() => binding.prompts.length === 1, 2000, 'P1 answer prompt')
  binding.event('turn/start')
  binding.streamText('第一句完整。')
  await waitFor(() => speech.calls.synthesize.length === 1, 2000, 'P1 answer synthesis')
  speech.streams[0].push(Buffer.from('answer#0', 'utf8').toString('base64'))
  speech.streams[0].end()
  await waitFor(() => channel.getSnapshot().speakingKind === 'answer', 2000, 'P1 answer scheduled')
  let snap = channel.getSnapshot()
  check(snap.phase === 'speaking' && snap.speakingKind === 'answer' && speaker.playing,
    'P1 answer setup: the answer audio is playing while the turn is still open')
  binding.event('turn/end')
  snap = channel.getSnapshot()
  check(speaker.playing && snap.phase === 'speaking' && snap.speakingKind === 'answer',
    'P1 turn/end: ending the turn never cuts the answer that is still playing',
    { playing: speaker.playing, phase: snap.phase, kind: snap.speakingKind })
  speaker.finish(speaker.appended[speaker.appended.length - 1].tag)
  await waitFor(() => channel.getSnapshot().phase === 'listening', 2000, 'P1 answer drained')
  snap = channel.getSnapshot()
  check(snap.phase === 'listening' && snap.speakingKind === '',
    'P1 turn/end: the call returns to listening once the answer audio drains')
  await channel.stop()
}

{
  // A state without a finished turn must not be painted as listening.
  setStored({ silenceMs: 150, prefillSilenceMs: 0, fillerDelayMs: 0, minSpeechMs: 60 })
  const speech = makeControlledSpeech()
  const { channel } = await makeCall(speech)
  channel.update({ phase: 'thinking', stage: 'transcribing' })
  channel.awaiting = false
  channel.settlePlayback()
  check(channel.getSnapshot().phase === 'thinking' && channel.getSnapshot().stage === 'transcribing',
    'P1 guard: settling without audio never turns transcribing into listening')
  channel.update({ stage: 'queued' })
  channel.settlePlayback()
  check(channel.getSnapshot().phase === 'thinking' && channel.getSnapshot().stage === 'queued',
    'P1 guard: settling without audio never turns queued into listening')
  channel.update({ phase: 'listening', stage: '' })
  feed(channel, LOUD, 260)
  check(channel.getSnapshot().recording === true, 'P1 guard: the next utterance is recording')
  channel.settlePlayback()
  check(channel.getSnapshot().recording === true && channel.getSnapshot().phase === 'listening',
    'P1 guard: settling does not interrupt an utterance being recorded')
  await channel.stop()
}

{
  // Hanging up while a filler is playing still parks the call at idle.
  setStored({ silenceMs: 150, prefillSilenceMs: 0, fillerDelayMs: 60, minSpeechMs: 60 })
  const speech = makeControlledSpeech()
  const { channel, binding, speaker } = await makeCall(speech)
  feed(channel, LOUD, 260)
  feed(channel, QUIET, 260)
  await waitFor(() => binding.prompts.length === 1, 2000, 'P1 hangup prompt')
  binding.event('turn/start')
  await waitFor(() => speech.calls.synthesize.length === 1, 2000, 'P1 hangup filler synthesis')
  speech.streams[0].push(Buffer.from('filler#0', 'utf8').toString('base64'))
  speech.streams[0].end()
  await waitFor(() => channel.getSnapshot().speakingKind === 'filler', 2000, 'P1 hangup filler scheduled')
  await channel.stop()
  const snap = channel.getSnapshot()
  check(snap.phase === 'idle' && snap.speakingKind === '' && channel.fillerJob === null
    && speaker.disposed >= 1,
  'P1 guard: hanging up while a filler is playing still returns idle',
  { phase: snap.phase, kind: snap.speakingKind, disposed: speaker.disposed })
}

// =================== D-4/D-5/AC-15: auto-mute ownership + real status combos
{
  setStored({ silenceMs: 150, prefillSilenceMs: 0, fillerDelayMs: 60, minSpeechMs: 60 })
  clearTrace()
  const speech = makeControlledSpeech()
  const { channel, binding } = await makeCall(speech)
  feed(channel, LOUD, 260)
  feed(channel, QUIET, 260)
  await waitFor(() => binding.prompts.length === 1, 2000, 'prompt')
  await waitFor(() => speech.calls.synthesize.length === 1, 2000, 'filler synthesis')
  speech.streams[0].push(Buffer.from('filler#0', 'utf8').toString('base64'))
  speech.streams[0].end()
  await waitFor(() => channel.getSnapshot().speakingKind === 'filler', 2000, 'filler scheduled')
  let snap = channel.getSnapshot()
  check(snap.phase === 'thinking' && snap.speakingKind === 'filler' && snap.autoMuted === true && channel.micIsMuted() === true,
    'D-4/AC-15: filler audio keeps auto-mute on (thinking feedback, not the answer)',
    { phase: snap.phase, kind: snap.speakingKind, autoMuted: snap.autoMuted })

  // The user opened the mic by hand during auto-mute: their choice wins over
  // the next automatic mute request (and over the answer's release).
  channel.toggleMicMute()
  check(channel.autoMuted === false && channel.micMuted === false && channel.autoMuteOverride === true,
    'manual unmute during auto-mute is remembered for this turn')
  channel.setAutoMuted(true)
  check(channel.autoMuted === false, 'a manual unmute is not overridden by a later automatic mute')
  // Then mute by hand: answer audio may release the automatic flag, never the
  // manual one.
  channel.toggleMicMute()
  check(channel.micMuted === true, 'manual mute is active before the answer plays')

  // The agent stays "active" while the first full sentence becomes audible.
  binding.streamText('第一句完整。')
  await waitFor(() => traceLines().some(line => line === 'filler:cut'), 2000, 'filler cut')
  channel.touchAgent()
  await waitFor(() => speech.calls.synthesize.length === 2, 2000, 'answer synthesis')
  speech.streams[1].push(Buffer.from('answer#0', 'utf8').toString('base64'))
  speech.streams[1].end()
  await waitFor(() => channel.getSnapshot().speakingKind === 'answer', 2000, 'answer scheduled')
  snap = channel.getSnapshot()
  check(snap.agentActive === true && snap.speakingKind === 'answer' && snap.phase === 'speaking',
    'D-5 state: agentActive and real answer audio are true together',
    { agentActive: snap.agentActive, kind: snap.speakingKind, phase: snap.phase })
  check(statusFor(snap) === 'AI 正在说话' && composerStatusOf(snap) === 'AI 正在说话',
    'both status functions show AI 正在说话 when answer audio wins over agentActive',
    { dock: statusFor(snap), composer: composerStatusOf(snap) })
  check(snap.autoMuted === false, 'D-5: valid answer audio releases auto-mute so the user can barge in')
  check(snap.micMuted === true, 'D-5: answer audio never clears the manual mute')

  const errorSnap = { ...snap, phase: 'error', error: { stage: 'tts', reason: '网络失败' } }
  check(/合成失败/.test(statusFor(errorSnap)) && !/AI 正在说话/.test(statusFor(errorSnap))
    && !/AI 正在说话/.test(composerStatusOf(errorSnap)),
  'error outranks a stale speaking state in both status functions',
  { dock: statusFor(errorSnap), composer: composerStatusOf(errorSnap) })
  const bargeSnap = { ...snap, phase: 'listening', recording: true, micMuted: false, autoMuted: false }
  check(statusFor(bargeSnap) === '正在听你说…' && composerStatusOf(bargeSnap) === '正在听你说…',
    'a new utterance (barge-in) outranks a stale speaking state in both status functions')
  const cancelled = { ...snap, phase: 'idle', speakingKind: '', agentActive: false, recording: false, autoMuted: false, micMuted: false }
  check(!/AI 正在说话/.test(statusFor(cancelled)) && !/AI 正在说话/.test(composerStatusOf(cancelled)),
    'cancelled/hung up state never keeps the speaking label')
  await channel.stop()
}

// ======================================== AC-16 barge-in clears old audio
{
  setStored({ silenceMs: 150, prefillSilenceMs: 0, fillerDelayMs: 0, minSpeechMs: 60 })
  clearTrace()
  const speech = makeControlledSpeech()
  const { channel, binding, speaker } = await makeCall(speech)
  feed(channel, LOUD, 260)
  feed(channel, QUIET, 260)
  await waitFor(() => binding.prompts.length === 1, 2000, 'prompt')
  binding.streamText('第一句话。')
  await waitFor(() => speech.calls.synthesize.length === 1, 2000, 'answer synthesis')
  speech.streams[0].push(Buffer.from('answer#0', 'utf8').toString('base64'))
  speech.streams[0].end()
  await waitFor(() => channel.getSnapshot().speakingKind === 'answer', 2000, 'speaking')
  binding.streamText('还没播完的第二句。')
  await waitFor(() => speech.calls.synthesize.length >= 2, 2000, 'queued second sentence')
  const speakGenerationBefore = channel.speakGeneration
  channel.lastPlaybackAt = 0
  channel.playbackGuardUntil = 0
  // The user speaks over the answer; the fake endpoint needs real time for the
  // onset sustain, so feed in real time for a moment.
  const loudFrames = 10
  for (let i = 0; i < loudFrames; i += 1) {
    channel.onFrame(LOUD, RATE)
    await delay(FRAME_MS)
  }
  await waitFor(() => channel.interrupted === true, 1000, 'barge-in')
  const snap = channel.getSnapshot()
  check(channel.muted === true && snap.phase === 'listening' && snap.recording === true,
    'AC-16: barge-in starts a new listening turn and mutes the old answer', { phase: snap.phase, recording: snap.recording, muted: channel.muted })
  check(channel.speakGeneration > speakGenerationBefore && speaker.stopCalls >= 1 && snap.speakingKind === '',
    'AC-16: barge-in aborts synthesis and stops the scheduled audio', { speakGeneration: channel.speakGeneration, stops: speaker.stopCalls, kind: snap.speakingKind })
  const synthBefore = speech.calls.synthesize.length
  // The old answer's late text must not be voiced.
  binding.streamText('旧回答后面的句子。')
  await delay(40)
  check(speech.calls.synthesize.length === synthBefore, 'AC-16: the abandoned answer is not voiced after barge-in')
  await channel.stop()
}

// ================================================= AC-17 hang-up mid-answer
{
  setStored({ silenceMs: 150, prefillSilenceMs: 0, fillerDelayMs: 0, minSpeechMs: 60 })
  clearTrace()
  const speech = makeControlledSpeech()
  const { channel, binding, speaker } = await makeCall(speech)
  feed(channel, LOUD, 260)
  feed(channel, QUIET, 260)
  await waitFor(() => binding.prompts.length === 1, 2000, 'prompt')
  binding.streamText('第一句话。')
  await waitFor(() => speech.calls.synthesize.length === 1, 2000, 'synthesis')
  speech.streams[0].push(Buffer.from('answer#0', 'utf8').toString('base64'))
  speech.streams[0].end()
  await waitFor(() => channel.getSnapshot().speakingKind === 'answer', 2000, 'speaking')
  const generationBefore = channel.generation.currentToken().value
  await channel.stop()
  const appendedBefore = speaker.appended.length
  let snap = channel.getSnapshot()
  check(snap.phase === 'idle' && snap.speakingKind === '' && channel.speaker === null && speaker.disposed >= 1,
    'AC-17: hanging up during an answer stops audio and returns to idle', { phase: snap.phase, kind: snap.speakingKind, disposed: speaker.disposed })
  check(channel.jobs.length === 0 && channel.fillerJob === null, 'AC-17: queued speech and filler are cleared')
  check(channel.generation.currentToken().value > generationBefore, 'AC-17: the call token is invalidated')
  // Late chunks and late text from the old call must not revive it.
  speech.streams[0].push(Buffer.from('late#0', 'utf8').toString('base64'))
  binding.streamText('挂断后才到的文字。')
  await delay(60)
  snap = channel.getSnapshot()
  check(snap.phase === 'idle' && speaker.appended.length === appendedBefore,
    'AC-17: late audio after hang-up neither plays nor changes the state', { phase: snap.phase, appended: speaker.appended.length })
  // A new call works normally.
  const next = makeControlledSpeech()
  channel.voiceService = next
  channel.primePhrase = async () => {}
  await channel.start()
  const speaker2 = makeSpeaker()
  channel.speaker = speaker2
  speaker2.onIdle = () => channel.settlePlayback()
  await waitFor(() => channel.getSnapshot().phase === 'listening', 2000, 'new call listening')
  check(channel.getSnapshot().phase === 'listening' && channel.recording === false,
    'AC-17: a new call starts cleanly after a hang-up')
  await channel.stop()
}

// ================================================== AC-18 visible TTS failure
{
  setStored({ silenceMs: 150, prefillSilenceMs: 0, fillerDelayMs: 0, minSpeechMs: 60 })
  clearTrace()
  const speech = makeControlledSpeech()
  const { channel, binding, speaker } = await makeCall(speech)
  feed(channel, LOUD, 260)
  feed(channel, QUIET, 260)
  await waitFor(() => binding.prompts.length === 1, 2000, 'prompt')
  binding.streamText('第一句话。')
  await waitFor(() => speech.calls.synthesize.length === 1, 2000, 'synthesis')
  speech.streams[0].fail(Object.assign(new Error('provider stream broke'), { code: 'provider-failed', details: { reason: 'network' } }))
  await waitFor(() => channel.getSnapshot().phase === 'error', 2000, 'tts error')
  const snap = channel.getSnapshot()
  check(snap.phase === 'error' && snap.error?.stage === 'tts' && /网络失败/.test(snap.error?.message ?? ''),
    'AC-18: an asynchronous synthesis failure becomes a visible tts error', snap.error)
  check(snap.autoMuted === false && snap.speakingKind === '',
    'AC-18: a synthesis failure does not leave the microphone auto-muted or the call "speaking"',
    { autoMuted: snap.autoMuted, kind: snap.speakingKind })
  check(/合成失败/.test(statusFor(snap)) && !/AI 正在说话|已说完/.test(statusFor(snap)),
    'AC-19: the status shows the failure, not a success or speaking label', statusFor(snap))
  check(channel.jobs.length === 0 && speaker.stopCalls >= 1,
    'AC-18: the failed answer is dropped instead of silently hanging')
  await delay(80)
  check(channel.getSnapshot().phase === 'error', 'AC-18: a late drain does not paint over the reported failure')
  binding.event('turn/end')
  await delay(30)
  check(channel.getSnapshot().phase === 'error' && channel.getSnapshot().error?.stage === 'tts',
    'AC-18: a later turn/end cannot hide the reported failure')
  check(channel.getSnapshot().userText === '问个问题', 'AC-18: the user text is kept')
  await channel.stop()
}

// ============================================== UI labels for D-1/2/3/4/5
{
  check(statusFor({ phase: 'listening', recording: true }) === '正在听你说…',
    'D-1: recording shows 正在听你说…')
  const transcribing = statusFor({ phase: 'thinking', stage: 'transcribing', recording: false })
  check(/正在识别/.test(transcribing) && !/正在想|深度求索/.test(transcribing),
    'D-2: transcribing does not show the thinking label', transcribing)
  const queued = statusFor({ phase: 'thinking', stage: 'queued', recording: false })
  check(/等上一轮/.test(queued) && !/深度求索|正在想/.test(queued),
    'D-3: queued does not show the thinking label', queued)
  const sent = statusFor({ phase: 'thinking', stage: 'sent', recording: false, autoMuted: true })
  check(/深度求索/.test(sent) && !/AI 正在说话|已提交|已说完/.test(sent),
    'D-3: after submission the status is the thinking label (the auto-mute mark lives on the mic control)', sent)
  const filler = statusFor({ phase: 'thinking', stage: 'sent', speakingKind: 'filler', recording: false })
  check(/深度求索/.test(filler) && !/AI 正在说话/.test(filler),
    'D-4: a filler keeps the thinking status', filler)
  const answer = statusFor({ phase: 'speaking', speakingKind: 'answer', recording: false })
  check(answer === 'AI 正在说话', 'D-5: an answer actually scheduled shows AI 正在说话', answer)
  const notYet = statusFor({ phase: 'speaking', speakingKind: '', recording: false })
  check(!/AI 正在说话/.test(notYet), 'D-5: speaking without scheduled audio is not shown as speaking', notYet)
}

// Speaker.append must report whether audio was actually scheduled.
{
  setStored(null)
  const speaker = new Speaker(0)
  check(speaker.append('', 24000, 1, 'answer') === false && speaker.playing === false && speaker.activeKind() === '',
    'Speaker.append: an empty sample is a no-op and reports false')
  const pcm = Buffer.alloc(8).toString('base64')
  check(speaker.append(pcm, 24000, 2, 'answer') === true && speaker.activeKind() === 'answer',
    'Speaker.append: valid audio reports true and records its kind')
  speaker.stop()
  check(speaker.activeKind() === '' && speaker.playing === false, 'Speaker.stop clears the scheduled kind')
}

if (failures > 0) {
  console.error(`\n${failures} pacing check(s) failed`)
  process.exit(1)
}
console.log('\nall pacing checks passed')
