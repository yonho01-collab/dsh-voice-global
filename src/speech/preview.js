/**
 * Settings-page voice preview: preflight, one synthesis request and one
 * private Web Audio player.
 *
 * This module is intentionally independent from the call channel. It never
 * touches a channel, its speaker queue or any call state. The caller supplies
 * the speech namespace and the credentials probe (readiness only); the stored
 * provider/credential values never leave the Host.
 */
import { bytesOf, floatOfPcm16 } from '../audio/context.js'
import { failureParts } from '../shared/errors.js'
import { VOICE_TEST_TEXT, VOICE_TEST_TIMEOUT_MS } from '../shared/constants.js'
import { t } from '../shared/i18n.js'

const PROVIDER_VALUES = ['deepseek', 'doubao']

/** @param {any} value - candidate provider value. */
function isProvider(value) {
  return value === 'deepseek' || value === 'doubao'
}

/** @returns {string} a short, non-secret provider label. */
export function providerName(value) {
  if (value === 'deepseek') return 'DeepSeek'
  if (value === 'doubao') return t('豆包', 'Doubao')
  return ''
}

/**
 * Turn one failure category into its user-facing Chinese sentence. The
 * preview stores categories, never raw errors, so no key/URL/stack leaks.
 * @param {string} reason - internal reason code.
 * @returns {string} readable one-line reason.
 */
export function failureReasonText(reason) {
  switch (reason) {
    case 'rejected':
      return t('服务商拒绝了这次合成：凭据被拒，或额度不可用。',
        'The provider rejected this synthesis: the credentials were rejected or the quota is unavailable.')
    case 'first-timeout':
      return t('合成超时：15 秒内没有返回音频。', 'Synthesis timed out: no audio returned within 15 seconds.')
    case 'next-timeout':
      return t('合成超时：后续音频未在 15 秒内返回。', 'Synthesis timed out: more audio did not arrive within 15 seconds.')
    case 'decode':
      return t('音频无法播放：解码失败，或系统输出设备不可用。',
        'The audio could not be played: decoding failed or no output device is available.')
    case 'blocked':
      return t('音频无法播放：系统阻止了播放。', 'The audio could not be played: the system blocked playback.')
    case 'interrupted':
      return t('音频无法播放：系统中断了播放。', 'The audio could not be played: the system interrupted playback.')
    case 'output-timeout':
      return t('音频无法播放：输出未在预期时间内结束。',
        'The audio could not be played: playback did not finish within the expected time.')
    case 'network':
      return t('网络失败：无法连接语音服务，请检查网络后再试。',
        'Network failure: could not reach the speech service. Check your connection and try again.')
    case 'provider-timeout':
      return t('合成超时：语音服务没有及时返回。', 'Synthesis timed out: the speech service did not respond in time.')
    case 'protocol':
      return t('服务返回异常。', 'The service returned an unexpected response.')
    case 'invalid-request':
      return t('请求被拒绝：当前测试短句或语音设置不受支持。',
        'The request was rejected: the test sentence or saved voice settings are not supported.')
    case 'missing-credentials':
      return t('未配置语音凭据，请先在下方配置后再试听。',
        'Speech credentials are not configured; add them below before trying again.')
    case 'not-ready':
      return t('语音服务还没就绪，重启应用或检查插件。',
        'The speech service is not ready. Restart the app or check the plugin.')
    case 'no-audio':
      return t('语音服务没有返回音频，请再试一次。', 'The speech service returned no audio. Try again.')
    default:
      return t('服务返回异常。', 'The service returned an unexpected response.')
  }
}

const REAL_CLOCK = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: id => clearTimeout(id),
}

/**
 * Create the preview controller for one mounted settings card.
 *
 * Snapshot fields:
 * - `load`: loading | ready | unconfigured | unknown (preflight readiness)
 * - `provider`: last successful catalog `ttsProvider` (saved, not the draft)
 * - `catalog` / `credentials`: data from the most recent successful read
 * - `phase`: idle | preparing | playing | done | failed (current/last run)
 * - `runProvider`: provider locked for this run from the audio chunks / error
 * - `reason`: internal failure category for S5
 * - `callActive`: mirrored from the read-only call observer
 *
 * @param {object} options - injected dependencies (all optional in browser).
 * @param {() => any} options.getSpeech - returns the voiceSpeech namespace.
 * @param {() => any} options.getCredentials - returns remote.credentials.
 * @param {{isActive?: () => boolean, subscribe?: (fn: (active: boolean) => void) => () => void}} [options.callObserver] - read-only call state.
 * @param {() => any} [options.createAudioContext] - AudioContext constructor.
 * @param {{now: () => number, setTimeout: Function, clearTimeout: Function}} [options.clock] - wall-clock adapter.
 * @param {number} [options.timeoutMs] - step timeout (tests may shorten it).
 * @param {() => boolean} [options.canStart] - synchronous save/busy latch.
 * @returns {object} preview controller.
 */
export function createVoicePreview(options = {}) {
  const getSpeech = options.getSpeech ?? (() => null)
  const getCredentials = options.getCredentials ?? (() => null)
  const callObserver = options.callObserver ?? null
  const clock = options.clock ?? REAL_CLOCK
  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
    ? options.timeoutMs
    : VOICE_TEST_TIMEOUT_MS
  const createAudioContext = options.createAudioContext
    ?? (() => new globalThis.AudioContext())
  const canStart = options.canStart ?? (() => true)

  let state = {
    load: 'loading',
    provider: '',
    catalog: null,
    credentials: null,
    readError: false,
    phase: 'idle',
    runProvider: '',
    reason: '',
    callActive: false,
  }
  const listeners = new Set()
  let disposed = false
  let activeRun = null
  let runSeq = 0
  let refreshSeq = 0
  let callUnsubscribe = null

  function emit(patch) {
    if (disposed) return
    state = { ...state, ...patch }
    for (const listener of [...listeners]) {
      try { listener() } catch { /* one listener must not break the others */ }
    }
  }

  function clearTimer(timer) {
    if (timer === null || timer === undefined) return
    try { clock.clearTimeout(timer) } catch { /* already gone */ }
  }

  function applyReadOutcome(outcome) {
    if (outcome.status === 'unknown') {
      emit({
        load: 'unknown', readError: true, provider: '', catalog: null, credentials: null,
      })
      return
    }
    emit({
      load: outcome.status,
      readError: false,
      provider: outcome.provider,
      catalog: outcome.catalog,
      credentials: outcome.credentials,
    })
  }

  /**
   * Read saved provider + credential readiness. Only booleans leave describe.
   * Any failed/malformed read is S6 "unknown" (never guessed as missing).
   * @param {{signal?: AbortSignal, deadline?: number}} input - cancellation and wall deadline.
   * @returns {Promise<object>} outcome.
   */
  async function readReadiness({ signal = null, deadline = clock.now() + timeoutMs } = {}) {
    if (disposed) return { status: 'unknown' }
    const controller = new AbortController()
    if (signal?.aborted) return { status: 'unknown' }
    let gateReject = () => {}
    const gate = new Promise((_resolve, reject) => { gateReject = reject })
    const abort = () => {
      try { controller.abort() } catch { /* already gone */ }
      gateReject(new Error('preflight stopped'))
    }
    signal?.addEventListener?.('abort', abort, { once: true })
    const timer = clock.setTimeout(abort, Math.max(0, deadline - clock.now()))
    try {
      const speech = getSpeech()
      if (!speech || typeof speech.catalog !== 'function') return { status: 'unknown' }
      const raw = await Promise.race([speech.catalog(controller.signal), gate])
      if (controller.signal.aborted) return { status: 'unknown' }
      // Accept the Remote result envelope without letting a false `ok` slip by.
      const catalog = raw && typeof raw === 'object' && 'ok' in raw
        ? (raw.ok === true ? raw.value : null)
        : raw
      if (!catalog || typeof catalog !== 'object') return { status: 'unknown' }
      const provider = catalog.ttsProvider
      if (!isProvider(provider)) return { status: 'unknown' }
      const refs = catalog.credentialRefs
      if (!refs || typeof refs !== 'object') return { status: 'unknown' }
      const names = ['apiKey', 'appId', 'accessToken', 'deepseekApiKey']
      for (const name of names) {
        if (typeof refs[name] !== 'string' || refs[name].trim() === '') return { status: 'unknown' }
      }
      const credentialsApi = getCredentials()
      if (!credentialsApi || typeof credentialsApi.describe !== 'function') return { status: 'unknown' }
      const uniqueRefs = [...new Set(names.map(name => refs[name]))]
      const response = await Promise.race([credentialsApi.describe(uniqueRefs), gate])
      if (controller.signal.aborted) return { status: 'unknown' }
      if (!response || response.ok !== true || !response.value || typeof response.value !== 'object') {
        return { status: 'unknown' }
      }
      for (const ref of uniqueRefs) {
        const info = response.value[ref]
        if (!info || typeof info.configured !== 'boolean') return { status: 'unknown' }
      }
      const configured = ref => response.value[ref].configured === true
      const credentials = Object.fromEntries(names.map(name => [
        name,
        { ref: refs[name], configured: configured(refs[name]) },
      ]))
      const usable = provider === 'deepseek'
        ? configured(refs.deepseekApiKey)
        : configured(refs.apiKey) || (configured(refs.appId) && configured(refs.accessToken))
      return {
        status: usable ? 'ready' : 'unconfigured',
        provider,
        catalog,
        credentials,
        speech,
      }
    } catch {
      return { status: 'unknown' }
    } finally {
      clearTimer(timer)
      signal?.removeEventListener?.('abort', abort)
    }
  }

  /** Re-read readiness for mount, tab return, call end, save or next click. */
  async function refresh() {
    if (disposed) return state
    const seq = ++refreshSeq
    if (state.load !== 'loading') emit({ load: 'loading' })
    const outcome = await readReadiness({ deadline: clock.now() + timeoutMs })
    if (disposed || seq !== refreshSeq) return state
    applyReadOutcome(outcome)
    return state
  }

  function cleanupRun(run, { stopSources = true, abort = true } = {}) {
    run.stopping = true
    clearTimer(run.firstTimer)
    clearTimer(run.gapTimer)
    clearTimer(run.endTimer)
    run.firstTimer = null
    run.gapTimer = null
    run.endTimer = null
    if (run.context) {
      try { run.context.removeEventListener?.('statechange', run.onStateChange) } catch { /* already gone */ }
    }
    for (const source of run.sources) {
      try { source.onended = null } catch { /* already gone */ }
      if (stopSources) {
        try { source.stop() } catch { /* already ended */ }
      }
    }
    try { run.gain?.disconnect?.() } catch { /* already detached */ }
    if (run.context) {
      try {
        const closing = run.context.close?.()
        if (closing && typeof closing.catch === 'function') closing.catch(() => {})
      } catch { /* already closed */ }
    }
    if (abort) {
      try { run.ac.abort() } catch { /* already aborted */ }
    }
    if (run.iterator) {
      try {
        const closing = run.iterator.return?.()
        if (closing && typeof closing.catch === 'function') closing.catch(() => {})
      } catch { /* already done */ }
    }
  }

  function failRun(run, reason) {
    if (activeRun !== run || run.finished) return
    run.finished = true
    const provider = run.provider
    cleanupRun(run, { stopSources: true })
    activeRun = null
    emit({ phase: 'failed', runProvider: provider, reason })
  }

  function failFromError(run, error) {
    const { code, details } = failureParts(error)
    const detailProvider = details?.provider
    if (isProvider(detailProvider)) {
      if (run.provider === '') run.provider = detailProvider
      else if (run.provider !== detailProvider) {
        failRun(run, 'protocol')
        return
      }
    }
    const value = String(code ?? '')
    let reason = 'unknown'
    if (value.includes('missing-credentials')) reason = 'missing-credentials'
    else if (value.includes('invalid-request')) reason = 'invalid-request'
    else if (value.includes('not-mounted') || value.includes('not-ready')) reason = 'not-ready'
    else if (value.includes('provider-failed')) {
      const why = details?.reason
      if (why === 'rejected') reason = 'rejected'
      else if (why === 'network') reason = 'network'
      else if (why === 'timeout') reason = 'provider-timeout'
      else if (why === 'protocol') reason = 'protocol'
      else reason = 'unknown'
    }
    failRun(run, reason)
  }

  function armGapTimer(run) {
    clearTimer(run.gapTimer)
    run.gapTimer = clock.setTimeout(() => {
      run.gapTimer = null
      if (activeRun !== run || run.finished || run.streamDone) return
      if (run.started) failRun(run, 'next-timeout')
      else if (run.receivedAnyAudio) failRun(run, 'blocked')
      else failRun(run, 'first-timeout')
    }, timeoutMs)
  }

  function armEndTimer(run) {
    clearTimer(run.endTimer)
    const now = Number(run.context?.currentTime)
    const remaining = Number.isFinite(now) ? Math.max(0, run.cursor - now) : 0
    run.endTimer = clock.setTimeout(() => {
      run.endTimer = null
      if (activeRun === run && !run.finished) failRun(run, 'output-timeout')
    }, Math.max(0, remaining * 1000) + timeoutMs)
  }

  function onSourceEnded(run, source) {
    if (activeRun !== run || run.finished) return
    if (run.lastSource !== source) return
    run.lastEnded = true
    if (run.streamDone) {
      clearTimer(run.endTimer)
      run.endTimer = null
      settleCompleted(run)
    }
  }

  function settleCompleted(run) {
    if (activeRun !== run || run.finished) return
    if (!run.streamDone || !run.scheduledAny || !run.lastEnded) return
    if (!run.context || run.context.state !== 'running') {
      failRun(run, 'interrupted')
      return
    }
    run.finished = true
    const provider = run.provider
    cleanupRun(run, { stopSources: false, abort: false })
    activeRun = null
    emit({ phase: 'done', runProvider: provider, reason: '' })
  }

  async function handleChunk(run, chunk) {
    if (activeRun !== run || run.finished) return
    if (chunk === null || typeof chunk !== 'object') {
      failRun(run, 'decode')
      return
    }
    const audio = chunk.audio
    // An explicitly empty chunk has nothing to play; it is not a failure by
    // itself. A non-string audio value, however, cannot be treated as silent.
    if (audio === '') return
    if (typeof audio !== 'string') {
      failRun(run, 'decode')
      return
    }
    if (chunk.provider !== undefined) {
      if (!isProvider(chunk.provider)) {
        failRun(run, 'protocol')
        return
      }
      if (run.provider === '') {
        run.provider = chunk.provider
        emit({ runProvider: run.provider })
      } else if (run.provider !== chunk.provider) {
        failRun(run, 'protocol')
        return
      }
    }
    const rate = chunk.sampleRate
    if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) {
      failRun(run, 'decode')
      return
    }
    let bytes
    try {
      bytes = bytesOf(audio)
    } catch {
      failRun(run, 'decode')
      return
    }
    if (bytes.length === 0 || bytes.length % 2 !== 0) {
      failRun(run, 'decode')
      return
    }
    let samples
    try {
      samples = floatOfPcm16(bytes)
    } catch {
      failRun(run, 'decode')
      return
    }
    if (samples.length === 0) {
      failRun(run, 'decode')
      return
    }
    run.receivedAnyAudio = true
    if (!run.context || run.contextError) {
      failRun(run, 'blocked')
      return
    }
    if (run.resumeFailed) {
      failRun(run, 'blocked')
      return
    }
    if (run.resume) {
      try { await run.resume } catch {
        failRun(run, 'blocked')
        return
      }
    }
    if (activeRun !== run || run.finished) return
    const context = run.context
    if (context.state !== 'running') {
      failRun(run, 'blocked')
      return
    }
    let source = null
    try {
      const buffer = context.createBuffer(1, samples.length, rate)
      if (typeof buffer.copyToChannel === 'function') buffer.copyToChannel(samples, 0)
      else if (typeof buffer.getChannelData === 'function') buffer.getChannelData(0).set(samples)
      else throw new Error('no buffer write')
      const duration = Number(buffer.duration)
      if (!Number.isFinite(duration) || duration < 0) throw new Error('bad duration')
      source = context.createBufferSource()
      source.buffer = buffer
      source.connect(run.gain)
      const currentTime = Number(context.currentTime)
      if (!Number.isFinite(currentTime)) throw new Error('bad clock')
      const startAt = Math.max(currentTime + 0.02, run.cursor)
      run.lastEnded = false
      run.lastSource = source
      run.sources.add(source)
      source.onended = () => onSourceEnded(run, source)
      source.start(startAt)
      run.cursor = startAt + duration
    } catch {
      if (source) {
        try { source.onended = null } catch { /* already gone */ }
        try { run.sources.delete(source) } catch { /* already gone */ }
      }
      failRun(run, 'decode')
      return
    }
    run.scheduledAny = true
    if (!run.started) {
      run.started = true
      clearTimer(run.firstTimer)
      run.firstTimer = null
      emit({ phase: 'playing' })
    }
    armGapTimer(run)
  }

  async function consumeRun(run, response) {
    let stream
    try {
      const value = await response
      stream = value && typeof value === 'object' && 'ok' in value
        ? (value.ok === true ? value.value : (() => {
          const failure = value.error ?? {}
          const error = new Error(String(failure.code ?? 'remote failure'))
          error.code = failure.code
          error.details = failure.details ?? failure.data ?? {}
          throw error
        })())
        : value
    } catch (error) {
      if (activeRun === run) failFromError(run, error)
      return
    }
    if (activeRun !== run) return
    if (stream === null || stream === undefined || typeof stream[Symbol.asyncIterator] !== 'function') {
      failRun(run, 'protocol')
      return
    }
    run.iterator = stream[Symbol.asyncIterator]()
    for (;;) {
      let step
      try {
        step = await run.iterator.next()
      } catch (error) {
        if (activeRun === run) failFromError(run, error)
        return
      }
      if (activeRun !== run) return
      if (step.done) break
      await handleChunk(run, step.value)
      if (activeRun !== run) return
    }
    if (activeRun !== run || run.finished) return
    run.streamDone = true
    clearTimer(run.gapTimer)
    run.gapTimer = null
    if (!run.scheduledAny) {
      failRun(run, 'no-audio')
      return
    }
    if (!run.context || run.context.state !== 'running') {
      failRun(run, 'interrupted')
      return
    }
    if (run.lastEnded) settleCompleted(run)
    else armEndTimer(run)
  }

  /**
   * A click may create/resume the AudioContext, but no synthesis request may
   * be sent until it is actually running. Wait inside the same run/deadline;
   * cancellation or a late resume must never turn into a late request.
   * @param {object} run - current run token.
   * @param {number} deadline - click-time wall deadline.
   * @returns {Promise<boolean>} whether the context is confirmed playable.
   */
  async function waitForPlayableContext(run, deadline) {
    if (activeRun !== run || run.finished) return false
    if (!run.context || run.contextError || run.resumeFailed) return false
    if (run.context.state === 'running') return true
    if (!run.resume) return false
    let timer = null
    const timeout = new Promise(resolve => {
      timer = clock.setTimeout(() => resolve('timeout'), Math.max(0, deadline - clock.now()))
    })
    try {
      const outcome = await Promise.race([
        run.resume.then(() => 'resolved', () => 'rejected'),
        timeout,
      ])
      if (activeRun !== run || run.finished) return false
      if (outcome === 'rejected') {
        run.resumeFailed = true
        return false
      }
      if (outcome === 'timeout') return false
      return run.resumeFailed !== true && run.context?.state === 'running'
    } finally {
      clearTimer(timer)
    }
  }

  /**
   * Start one user-initiated preview attempt. Returns synchronously only after
   * the synchronous latch and AudioContext creation are in place.
   * @returns {Promise<boolean>} whether a request was started.
   */
  async function start() {
    if (disposed || state.callActive || activeRun !== null) return false
    if (state.phase === 'idle' && state.load !== 'ready') return false
    try { if (canStart() === false) return false } catch { return false }

    const run = {
      id: ++runSeq,
      ac: new AbortController(),
      context: null,
      gain: null,
      resume: null,
      resumeFailed: false,
      contextError: false,
      firstTimer: null,
      gapTimer: null,
      endTimer: null,
      cursor: 0,
      sources: new Set(),
      lastSource: null,
      lastEnded: false,
      scheduledAny: false,
      started: false,
      receivedAnyAudio: false,
      streamDone: false,
      requested: false,
      finished: false,
      stopping: false,
      provider: '',
      iterator: null,
      onStateChange: null,
    }
    activeRun = run
    emit({ phase: 'preparing', runProvider: '', reason: '' })
    const clickedAt = clock.now()
    const deadline = clickedAt + timeoutMs

    // Creating/resuming the context must happen inside the click task.
    try {
      const context = createAudioContext()
      if (!context || typeof context.createBuffer !== 'function'
        || typeof context.createBufferSource !== 'function') throw new Error('no AudioContext')
      run.context = context
      run.gain = context.createGain()
      if (run.gain?.gain) run.gain.gain.value = 1
      run.gain.connect(context.destination)
      run.onStateChange = () => {
        if (activeRun !== run || run.finished || context.state === 'running') return
        if (run.started) failRun(run, 'interrupted')
        else if (run.requested) failRun(run, 'blocked')
      }
      context.addEventListener?.('statechange', run.onStateChange)
      if (typeof context.resume === 'function') {
        try {
          run.resume = Promise.resolve(context.resume())
          run.resume.catch(() => {
            run.resumeFailed = true
            if (activeRun === run && run.requested) failRun(run, 'blocked')
          })
        } catch {
          run.resumeFailed = true
        }
      }
    } catch {
      run.contextError = true
    }

    const seq = ++refreshSeq
    const outcome = await readReadiness({ signal: run.ac.signal, deadline })
    if (activeRun !== run) return false
    if (outcome.status !== 'ready') {
      if (seq === refreshSeq) applyReadOutcome(outcome)
      run.finished = true
      cleanupRun(run, { stopSources: true })
      activeRun = null
      emit({ phase: 'idle', runProvider: '', reason: '' })
      return false
    }
    if (seq === refreshSeq) applyReadOutcome(outcome)
    if (clock.now() >= deadline) {
      if (seq === refreshSeq) applyReadOutcome({ status: 'unknown' })
      run.finished = true
      cleanupRun(run, { stopSources: true })
      activeRun = null
      emit({ phase: 'idle', runProvider: '', reason: '' })
      return false
    }

    if (!(await waitForPlayableContext(run, deadline))) {
      if (activeRun !== run) return false
      failRun(run, 'blocked')
      return false
    }
    if (activeRun !== run) return false
    if (clock.now() >= deadline) {
      failRun(run, 'blocked')
      return false
    }

    const speech = outcome.speech ?? getSpeech()
    let response
    try {
      if (!speech || typeof speech.synthesize !== 'function') {
        failRun(run, 'not-ready')
        return true
      }
      run.requested = true
      // The fixed short sentence, saved voice settings, no draft overrides.
      response = speech.synthesize({ text: VOICE_TEST_TEXT }, run.ac.signal)
    } catch (error) {
      failFromError(run, error)
      return true
    }
    if (activeRun !== run || run.finished) return true
    run.firstTimer = clock.setTimeout(() => {
      run.firstTimer = null
      if (activeRun !== run || run.finished) return
      if (run.receivedAnyAudio) failRun(run, 'blocked')
      else failRun(run, 'first-timeout')
    }, Math.max(0, deadline - clock.now()))
    void consumeRun(run, response)
    return true
  }

  /** Cancel only an in-flight run; a terminal S4/S5 result stays until cleared. */
  function cancelRun() {
    if (!activeRun) return false
    const run = activeRun
    run.finished = true
    cleanupRun(run, { stopSources: true })
    activeRun = null
    if (state.phase === 'preparing' || state.phase === 'playing') {
      emit({ phase: 'idle', runProvider: '', reason: '' })
    }
    return true
  }

  /** Drop the preview result (used by call-active and save invalidation). */
  function clearResult() {
    if (activeRun) cancelRun()
    if (state.phase === 'idle' && state.runProvider === '' && state.reason === '') return
    emit({ phase: 'idle', runProvider: '', reason: '' })
  }

  function applyCallActive(active) {
    const next = Boolean(active)
    if (next === state.callActive) return
    if (next) {
      if (activeRun) cancelRun()
      emit({ callActive: true, phase: 'idle', runProvider: '', reason: '' })
    } else {
      emit({ callActive: false })
      void refresh()
    }
  }

  function dispose() {
    if (disposed) return
    disposed = true
    try { callUnsubscribe?.() } catch { /* already gone */ }
    callUnsubscribe = null
    if (activeRun) {
      const run = activeRun
      run.finished = true
      cleanupRun(run, { stopSources: true })
      activeRun = null
    }
    listeners.clear()
  }

  // A channel may already be active when the settings page mounts.
  try { state = { ...state, callActive: callObserver?.isActive?.() === true } } catch { /* unknown -> idle */ }
  try { callUnsubscribe = callObserver?.subscribe?.(applyCallActive) ?? null } catch { /* observer unavailable */ }

  return {
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    refresh,
    start,
    cancelRun,
    clearResult,
    setCallActive: applyCallActive,
    dispose,
  }
}
