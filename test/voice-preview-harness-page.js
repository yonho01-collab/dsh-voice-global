/* Browser-side half of the offline v0.10.3 voice-preview harness.
 *
 * It mounts the REAL client.js factory and the REAL React code. The speech
 * service, credential store, call observer and AudioContext clock are fakes.
 * Synthesis is driven by the fixed PCM16 fixture. This state suite advances
 * an explicit test clock so start/ended transitions are deterministic; it
 * still runs the production createGain/createBuffer/copyToChannel/
 * createBufferSource/start/stop/close path. That is simulated output, not an
 * output capture and not evidence of physical audibility. A separate suite
 * (voice-preview-real-audio.mjs) runs the browser's real, muted AudioContext.
 */
(function () {
  'use strict'

  const React = window.__vgRealReact
  const FIXTURE = window.__VG_PREVIEW_FIXTURE__
  const DEFAULT_REFS = {
    apiKey: 'SPEECH_API_KEY',
    appId: 'SPEECH_APP_ID',
    accessToken: 'SPEECH_ACCESS_TOKEN',
    deepseekApiKey: 'DEEPSEEK_API_KEY',
  }
  const H = window.__vgPreviewHarness = {
    installed: false,
    rt: null,
  }

  function wait(ms) {
    return new Promise(resolve => setTimeout(resolve, ms))
  }

  function text(node) {
    return (node?.textContent ?? '').replace(/\s+/g, ' ').trim()
  }

  function getPlugin() {
    if (H.plugin) return H.plugin
    if (!window.__vgCaptured || typeof window.__vgCaptured.factory !== 'function') {
      throw new Error('client bundle was not captured')
    }
    H.plugin = window.__vgCaptured.factory(name => {
      if (name === 'react') return React
      throw new Error(`unexpected require(${name})`)
    })
    return H.plugin
  }

  /*
   * Deterministic Web Audio test double.
   *
   * Chromium's AudioContext clock in this headless environment stops at
   * 0.0053 s and never fires `ended` (the same happens with a headed window).
   * The UI suite therefore injects this AudioContext implementation and
   * advances its clock explicitly; it is a simulation, not an output capture.
   * The real AudioContext output-capture check remains a separate gate.
   */
  function installAudioDouble() {
    if (H.audioDoubleInstalled) return
    const stats = window.__vgAudioProbe = {
      contexts: 0,
      sources: 0,
      starts: [],
      stops: 0,
      ended: 0,
      closes: 0,
      resumes: 0,
      buffers: [],
    }
    H.audioNow = 0
    H.audioContexts = []
    H.audioSources = []
    H.deferAudioResume = false
    H.resumeWaiters = []

    class DeterministicAudioContext {
      constructor() {
        if (H.audioScenario?.create === 'throw') {
          throw new Error('synthetic AudioContext construction failure')
        }
        this.state = H.audioScenario?.initialState ?? 'suspended'
        this.currentTime = H.audioNow
        this.destination = { kind: 'destination' }
        this.listeners = new Map()
        this.closed = false
        stats.contexts += 1
        H.audioContexts.push(this)
      }

      addEventListener(type, listener) {
        if (!this.listeners.has(type)) this.listeners.set(type, new Set())
        this.listeners.get(type).add(listener)
      }

      removeEventListener(type, listener) {
        this.listeners.get(type)?.delete(listener)
      }

      dispatch(type) {
        for (const listener of [...(this.listeners.get(type) ?? [])]) {
          try { listener({ type, target: this }) } catch { /* listener failure */ }
        }
      }

      async resume() {
        stats.resumes += 1
        if (H.audioScenario?.resume === 'reject') {
          throw new Error('synthetic AudioContext resume rejection')
        }
        if (H.audioScenario?.resume === 'hang') {
          return new Promise(() => {})
        }
        if (H.audioScenario?.resume === 'stay-suspended') {
          return
        }
        if (H.deferAudioResume) {
          await new Promise(resolve => H.resumeWaiters.push(resolve))
        }
        if (!this.closed) {
          this.state = 'running'
          this.dispatch('statechange')
        }
      }

      createGain() {
        return {
          gain: { value: 1 },
          connect() {},
          disconnect() { this.disconnected = true },
        }
      }

      createBuffer(channels, length, sampleRate) {
        const data = Array.from({ length: channels }, () => new Float32Array(length))
        stats.buffers.push({ channels, length, sampleRate })
        return {
          numberOfChannels: channels,
          length,
          sampleRate,
          duration: length / sampleRate,
          copyToChannel(source, channel = 0) {
            data[channel].set(source)
          },
          getChannelData(channel = 0) {
            return data[channel]
          },
        }
      }

      createBufferSource() {
        const context = this
        const source = {
          buffer: null,
          onended: null,
          started: false,
          done: false,
          endAt: 0,
          connected: null,
          connect(target) { this.connected = target },
          start(when) {
            if (this.started || this.done) throw new Error('source already used')
            this.started = true
            const startAt = Number.isFinite(Number(when))
              ? Math.max(Number(when), context.currentTime)
              : context.currentTime
            const duration = Number(this.buffer?.duration)
            this.endAt = startAt + duration
            stats.sources += 1
            stats.starts.push({ when: startAt, duration })
            H.audioSources.push(this)
          },
          stop() {
            stats.stops += 1
            if (this.started && !this.done) {
              this.stopped = true
              this.done = true
            }
          },
        }
        return source
      }

      async close() {
        if (this.closed) return
        this.closed = true
        this.state = 'closed'
        stats.closes += 1
        this.dispatch('statechange')
      }
    }

    H.realAudioContext = window.AudioContext
    window.AudioContext = DeterministicAudioContext
    H.audioDoubleInstalled = true
  }

  H.install = function install() {
    if (H.installed) return { ok: true, audio: Boolean(window.AudioContext) }
    const plugin = getPlugin()
    if (typeof plugin.__test__.installStyles === 'function') {
      H.disposeStyles = plugin.__test__.installStyles()
    }
    installAudioDouble()
    H.installed = true
    return { ok: true, audio: Boolean(window.AudioContext) }
  }

  H.resetAudio = function resetAudio() {
    const stats = window.__vgAudioProbe
    if (!stats) return
    stats.contexts = 0
    stats.sources = 0
    stats.starts = []
    stats.stops = 0
    stats.ended = 0
    stats.closes = 0
    stats.resumes = 0
    stats.buffers = []
    H.audioNow = 0
    H.audioContexts = []
    H.audioSources = []
    H.deferAudioResume = false
    H.resumeWaiters = []
    H.audioScenario = null
  }

  H.setAudioScenario = function setAudioScenario(scenario) {
    H.audioScenario = scenario ?? null
  }

  H.setDeferAudioResume = function setDeferAudioResume(value) {
    H.deferAudioResume = Boolean(value)
  }

  H.releaseAudioResume = function releaseAudioResume() {
    H.deferAudioResume = false
    for (const resolve of H.resumeWaiters.splice(0)) resolve()
  }

  H.audio = function audio() {
    const stats = window.__vgAudioProbe
    if (!stats) return null
    return {
      contexts: stats.contexts,
      sources: stats.sources,
      starts: stats.starts.map(x => ({ ...x })),
      stops: stats.stops,
      ended: stats.ended,
      closes: stats.closes,
      resumes: stats.resumes,
      buffers: stats.buffers.map(x => ({ ...x })),
    }
  }

  /** Advance the deterministic audio clock and fire due natural ended events. */
  H.advanceAudio = function advanceAudio(seconds = 0.5) {
    H.audioNow += Number(seconds)
    for (const context of H.audioContexts) context.currentTime = H.audioNow
    const due = H.audioSources
      .filter(source => source.started && !source.done && source.endAt <= H.audioNow)
      .sort((a, b) => a.endAt - b.endAt)
    for (const source of due) {
      source.done = true
      window.__vgAudioProbe.ended += 1
      const listener = source.onended
      source.onended = null
      if (typeof listener === 'function') listener({ type: 'ended' })
    }
    return {
      now: H.audioNow,
      fired: due.length,
      ended: window.__vgAudioProbe.ended,
    }
  }

  function createControlledStream(rt, signal) {
    const queue = []
    const waiters = []
    let ended = false
    let failure = null
    const wake = () => {
      for (const resolve of waiters.splice(0)) resolve()
    }
    const control = {
      push(chunk) {
        if (ended || failure !== null) return false
        queue.push(chunk)
        wake()
        return true
      },
      end() {
        ended = true
        wake()
      },
      fail(error) {
        failure = error
        ended = true
        wake()
      },
    }
    rt.streams.push(control)
    signal?.addEventListener?.('abort', () => {
      rt.calls.aborts += 1
      ended = true
      wake()
    }, { once: true })
    const iterator = {
      async next() {
        for (;;) {
          if (queue.length > 0) return { value: queue.shift(), done: false }
          if (failure !== null) {
            const error = failure
            failure = null
            throw error
          }
          if (ended) return { value: undefined, done: true }
          await new Promise(resolve => waiters.push(resolve))
        }
      },
      async return() {
        rt.calls.returns += 1
        ended = true
        wake()
        return { value: undefined, done: true }
      },
    }
    return {
      control,
      iterable: { [Symbol.asyncIterator]() { return iterator } },
    }
  }

  function makeRuntime(options) {
    const rt = {
      options,
      host: null,
      root: null,
      formValue: {
        ...(options.formExtras ?? {}),
        asrProvider: options.asrProvider ?? 'deepseek',
        ttsProvider: options.provider ?? 'deepseek',
      },
      formRevision: options.formRevision ?? 7,
      formStatus: options.formStatus ?? 'ready',
      formWritable: options.formWritable !== false,
      formListeners: new Set(),
      catalogMode: options.catalogMode ?? 'ok',
      describeMode: options.describeMode ?? 'ok',
      synthMode: options.synthMode ?? 'stream',
      synthOptions: {},
      callActive: Boolean(options.callActive),
      callListeners: new Set(),
      credentialStore: new Set(options.configured ?? ['DEEPSEEK_API_KEY', 'SPEECH_API_KEY']),
      streams: [],
      calls: {
        catalog: 0,
        describe: 0,
        mutate: 0,
        mutateBatches: [],
        mutateArgCounts: [],
        synthesize: 0,
        requests: [],
        aborts: 0,
        returns: 0,
        credentialSet: 0,
        credentialSetAttempts: 0,
        credentialFailures: [],
        setRefs: [],
      },
    }
    rt.callObserver = {
      isActive: () => rt.callActive,
      subscribe(listener) {
        rt.callListeners.add(listener)
        return () => rt.callListeners.delete(listener)
      },
    }
    rt.activeProvider = () => rt.options.forceChunkProvider ?? rt.formValue.ttsProvider
    return rt
  }

  function makeMocks(rt) {
    const refsFor = () => {
      const refs = { ...DEFAULT_REFS }
      if (rt.catalogMode === 'missing-deepseek') delete refs.deepseekApiKey
      if (rt.options.deepseekRef === null) delete refs.deepseekApiKey
      else if (typeof rt.options.deepseekRef === 'string') refs.deepseekApiKey = rt.options.deepseekRef
      return refs
    }
    const speech = {
      async catalog() {
        rt.calls.catalog += 1
        if (rt.catalogMode === 'throw') throw new Error('synthetic catalog failure catalog-secret-token')
        if (rt.catalogMode === 'hang') return new Promise(() => {})
        if (rt.catalogMode === 'nonok') return { ok: false, error: { code: 'voice-speech/provider-failed' } }
        return {
          asrProvider: rt.formValue.asrProvider,
          ttsProvider: rt.formValue.ttsProvider,
          voice: { speaker: 'fixture', speechRate: 0, pitch: 0, style: 'natural' },
          voices: [],
          settingsNamespace: 'dsh-voice-speech-doubao',
          credentialRefs: refsFor(),
          sampleRate: 24000,
        }
      },
      synthesize(request, signal) {
        rt.calls.synthesize += 1
        rt.calls.requests.push({ ...request })
        const provider = rt.activeProvider()
        const mode = rt.synthMode
        const errorFor = (code, details) => {
          const error = new Error('synthetic provider failure provider-secret-token')
          error.code = code
          error.details = details
          return error
        }
        if (mode === 'rejected') {
          throw errorFor('voice-speech/provider-failed', {
            operation: 'tts', reason: 'rejected', ...(provider ? { provider } : {}),
          })
        }
        if (mode === 'provider-timeout') {
          throw errorFor('voice-speech/provider-failed', {
            operation: 'tts', reason: 'timeout', ...(provider ? { provider } : {}),
          })
        }
        if (mode === 'missing-credentials') {
          throw errorFor('voice-speech/missing-credentials', {
            operation: 'tts', ...(provider ? { provider } : {}),
          })
        }
        if (mode === 'invalid-request') {
          throw errorFor('voice-speech/invalid-request', {
            operation: 'tts', ...(provider ? { provider } : {}),
          })
        }
        const stream = createControlledStream(rt, signal)
        return stream.iterable
      },
    }
    const credentials = {
      async describe(refs) {
        rt.calls.describe += 1
        if (rt.describeMode === 'throw') throw new Error('synthetic describe failure describe-secret-token')
        if (rt.describeMode === 'nonok') return { ok: false, error: { code: 'credentials' } }
        if (rt.describeMode === 'nonboolean') {
          return {
            ok: true,
            value: Object.fromEntries(refs.map(ref => [ref, { configured: rt.credentialStore.has(ref) ? 'yes' : 'no' }])),
          }
        }
        return {
          ok: true,
          value: Object.fromEntries(refs.map(ref => [ref, { configured: rt.credentialStore.has(ref) }])),
        }
      },
      async set(ref) {
        rt.calls.credentialSetAttempts += 1
        if (Array.isArray(rt.options.credentialSetFailures)
          && rt.options.credentialSetFailures.includes(ref)) {
          rt.calls.credentialFailures.push(ref)
          throw new Error('synthetic credential write failure')
        }
        rt.calls.credentialSet += 1
        rt.calls.setRefs.push(ref)
        rt.credentialStore.add(ref)
      },
    }
    const forms = {
      get() {
        if (rt.options.formMissing) return null
        return {
          getSnapshot() {
            if (rt.formStatus !== 'ready') {
              return { status: rt.formStatus, revision: undefined, writable: rt.formWritable }
            }
            const snapshot = {
              status: 'ready',
              value: { ...rt.formValue },
              revision: rt.formRevision,
              writable: rt.formWritable,
            }
            if (rt.options.formRevisionMissing) delete snapshot.revision
            return snapshot
          },
          subscribe(listener) {
            rt.formListeners.add(listener)
            return () => rt.formListeners.delete(listener)
          },
          async mutate(...args) {
            const [ops] = args
            rt.calls.mutate += 1
            rt.calls.mutateArgCounts.push(args.length)
            rt.calls.mutateBatches.push(ops.map(op => ({
              ...op,
              ...(Array.isArray(op.path) ? { path: [...op.path] } : {}),
            })))
            if (rt.options.mutateMode === 'reject') return false
            if (rt.options.mutateMode === 'throw') {
              throw new Error('synthetic form mutate failure mutate-secret-token https://synthetic.invalid/error')
            }
            const next = { ...rt.formValue }
            for (const op of ops) {
              if (op.op !== 'set' || !Array.isArray(op.path) || op.path.length !== 1) {
                throw new Error('synthetic form only accepts top-level set ops in this harness')
              }
              next[op.path[0]] = op.value
            }
            rt.formValue = next
            rt.formRevision += 1
            for (const listener of [...rt.formListeners]) listener()
            return true
          },
          set(field, value) {
            return this.mutate([{ op: 'set', path: [field], value }])
          },
          unset(field) {
            return this.mutate([{ op: 'unset', path: [field] }])
          },
        }
      },
    }
    const remote = { namespaces: { voiceSpeech: { service: speech } }, credentials }
    return { speech, credentials, forms, remote }
  }

  H.mount = async function mount(options = {}) {
    H.unmount()
    H.resetAudio()
    const rt = makeRuntime(options)
    H.rt = rt
    const { forms, remote } = makeMocks(rt)
    rt.remote = remote
    rt.forms = forms
    const host = document.createElement('div')
    host.id = 'vg-preview-host'
    host.style.width = `${options.width ?? 610}px`
    document.getElementById('root').replaceChildren(host)
    rt.host = host
    const plugin = getPlugin()
    const ctx = {
      remote,
      get: name => (name === 'configForms' ? forms : undefined),
    }
    const Page = plugin.__test__.makeSettingsPage(ctx, rt.callObserver)
    rt.root = React.createRoot(host)
    rt.root.render(React.createElement(Page, {}))
    const deadline = Date.now() + 4000
    while (Date.now() < deadline) {
      const ready = rt.catalogMode === 'ok' ? rt.calls.describe > 0 : rt.calls.catalog > 0
      if (ready) break
      await wait(10)
    }
    await wait(80)
    return H.dom()
  }

  H.unmount = function unmount() {
    const rt = H.rt
    if (!rt) return
    try { rt.root?.unmount() } catch { /* already gone */ }
    rt.host?.remove()
    H.rt = null
  }

  /**
   * Test-page scoping only: the design's single-card baseline contains the
   * .vt-card region and not the unchanged providers/credentials card below it.
   * Keep the real first card and remove the second card from the check page.
   */
  H.onlyFirstCard = function onlyFirstCard() {
    const host = H.rt?.host
    if (!host) return false
    for (const card of [...host.querySelectorAll('.sp-card')]) {
      if (!card.classList.contains('vt-card')) card.remove()
    }
    return true
  }

  H.dom = function dom() {
    const rt = H.rt
    const host = rt?.host ?? null
    const card = host?.querySelector('.vt-card') ?? null
    const status = card?.querySelector('.vt-status') ?? null
    const button = card?.querySelector('.vt-btn') ?? null
    const note = card?.querySelector('.vt-notice') ?? null
    const header = host?.querySelector('.sp-status') ?? null
    const rect = card?.getBoundingClientRect()
    return {
      exists: Boolean(card),
      kind: status?.getAttribute('data-kind') ?? '',
      statusText: text(status?.querySelector('.vt-text')),
      statusSub: (status?.querySelector('.vt-sub')?.innerText ?? text(status?.querySelector('.vt-sub'))).replace(/\s+/g, ' ').trim(),
      buttonText: text(button),
      buttonDisabled: button?.disabled === true,
      notice: (note?.querySelector('p') ? text(note.querySelector('p')) : ''),
      headerText: text(header),
      headerState: header?.getAttribute('data-state') ?? '',
      saveFailure: text(host?.querySelector('.sp-save-failure')) || '',
      cardWidth: rect ? Math.round(rect.width * 100) / 100 : 0,
      cardHeight: rect ? Math.round(rect.height * 100) / 100 : 0,
      focused: document.activeElement === button,
      activeTag: document.activeElement?.tagName ?? '',
      mainStyle: status ? getComputedStyle(status).color : '',
    }
  }

  H.calls = function calls() {
    const rt = H.rt
    if (!rt) return null
    return {
      catalog: rt.calls.catalog,
      describe: rt.calls.describe,
      mutate: rt.calls.mutate,
      mutateBatches: rt.calls.mutateBatches.map(ops => ops.map(op => ({
        ...op,
        ...(Array.isArray(op.path) ? { path: [...op.path] } : {}),
      }))),
      mutateArgCounts: [...rt.calls.mutateArgCounts],
      synthesize: rt.calls.synthesize,
      requests: rt.calls.requests.map(request => ({ ...request })),
      aborts: rt.calls.aborts,
      returns: rt.calls.returns,
      credentialSet: rt.calls.credentialSet,
      credentialSetAttempts: rt.calls.credentialSetAttempts,
      credentialFailures: [...rt.calls.credentialFailures],
      setRefs: [...rt.calls.setRefs],
      formValue: { ...rt.formValue },
      formRevision: rt.formRevision,
    }
  }

  H.clickPreview = async function clickPreview(waitMs = 25) {
    H.rt.host.querySelector('.vt-btn').click()
    await wait(waitMs)
  }

  H.clickPreviewTwice = async function clickPreviewTwice(waitMs = 40) {
    const button = H.rt.host.querySelector('.vt-btn')
    button.click()
    button.click()
    await wait(waitMs)
  }

  H.setSynthMode = function setSynthMode(mode, options = {}) {
    H.rt.synthMode = mode
    if (options.provider !== undefined) H.rt.options.forceChunkProvider = options.provider
  }

  H.setProvider = async function setProvider(kind, label) {
    const labels = kind === 'asrProvider' ? ['识别', 'Recognition'] : ['合成', 'Synthesis']
    const group = [...H.rt.host.querySelectorAll('.sp-seg')]
      .find(node => labels.includes(node.getAttribute('aria-label')))
    const button = group && [...group.querySelectorAll('button')].find(node => text(node) === label)
    if (!button) throw new Error(`no ${kind} provider button ${label}`)
    button.click()
    await wait(50)
  }

  H.setTtsProvider = label => H.setProvider('ttsProvider', label)
  H.setAsrProvider = label => H.setProvider('asrProvider', label)

  H.setCredential = async function setCredential(value) {
    const input = H.rt.host.querySelector('input[type="password"]')
    if (!input) throw new Error('no credential input')
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
    setter.call(input, value)
    input.dispatchEvent(new window.Event('input', { bubbles: true }))
    await wait(50)
  }

  H.credentialInputValue = function credentialInputValue() {
    return H.rt.host.querySelector('input[type="password"]')?.value ?? null
  }

  H.clickSave = async function clickSave() {
    const button = H.rt.host.querySelector('.sp-save .sp-btn')
    if (!button) throw new Error('no save button')
    button.click()
    const deadline = Date.now() + 3000
    while (Date.now() < deadline) {
      await wait(20)
      const current = H.rt.host.querySelector('.sp-save .sp-btn')
      if (current && !current.disabled && !/保存中/.test(text(current))) break
    }
    await wait(100)
  }

  H.clickTab = async function clickTab(label) {
    const tab = [...H.rt.host.querySelectorAll('.sp-tab')].find(node => text(node) === label)
    if (!tab) throw new Error(`no tab ${label}`)
    tab.click()
    await wait(80)
  }

  H.activateCall = async function activateCall(active) {
    H.rt.callActive = Boolean(active)
    for (const listener of [...H.rt.callListeners]) listener(H.rt.callActive)
    await wait(70)
  }

  H.pushBlock = function pushBlock(index = 0, options = {}) {
    const rt = H.rt
    const stream = rt.streams[rt.streams.length - 1]
    if (!stream) return false
    const rate = options.sampleRate ?? 24000
    const row = FIXTURE.rates.find(item => item.sampleRate === rate) ?? FIXTURE.rates[0]
    const chunk = {
      audio: options.audio ?? row.blocks[index] ?? row.blocks[0],
      sampleRate: options.sampleRate ?? row.sampleRate,
      provider: options.provider === undefined ? rt.activeProvider() : options.provider,
    }
    if (options.noProvider) delete chunk.provider
    return stream.push(chunk)
  }

  H.endStream = function endStream() {
    const rt = H.rt
    const stream = rt.streams[rt.streams.length - 1]
    if (!stream) return false
    stream.end()
    return true
  }

  H.waitForKind = async function waitForKind(kind, timeout = 2500) {
    const deadline = Date.now() + timeout
    while (Date.now() < deadline) {
      if (H.dom().kind === kind) return true
      await wait(10)
    }
    return H.dom().kind === kind
  }

  H.mountCard = async function mountCard(options = {}) {
    H.unmount()
    H.resetAudio()
    const rt = makeRuntime(options)
    H.rt = rt
    const { forms, remote } = makeMocks(rt)
    rt.remote = remote
    rt.forms = forms
    const host = document.createElement('div')
    host.id = 'vg-preview-host'
    host.className = 'vg-set'
    host.setAttribute('data-dir', 'a')
    host.setAttribute('data-theme', 'light')
    host.style.cssText = `width:${options.width ?? 360}px;padding:0;margin:0;max-width:${options.responsive ? '100vw' : 'none'};background:var(--bg-canvas)`
    document.getElementById('root').replaceChildren(host)
    rt.host = host
    const plugin = getPlugin()
    const ctx = { remote, get: name => (name === 'configForms' ? forms : undefined) }
    const Card = plugin.__test__.cardComponents.speech(ctx)
    rt.root = React.createRoot(host)
    rt.root.render(React.createElement(Card, {
      callObserver: rt.callObserver,
      onSaved: () => {},
      onDirtyChange: () => {},
      onCredentialState: () => {},
      onHint: () => {},
      onLoadState: () => {},
      timeoutMs: options.timeoutMs,
      saving: false,
      isSaving: () => false,
    }))
    const deadline = Date.now() + 4000
    while (Date.now() < deadline) {
      const ready = rt.catalogMode === 'ok' ? rt.calls.describe > 0 : rt.calls.catalog > 0
      if (ready) break
      await wait(10)
    }
    await wait(80)
    return H.dom()
  }
})()
