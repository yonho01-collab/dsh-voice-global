/**
 * Browser half of dsh-voice-global.
 *
 * A frame-level floating dock that owns a *dedicated* voice session, so a
 * conversation can start from any screen without touching the session the user
 * is working in. Speech recognition and synthesis come from the speech plugin
 * that is already mounted in the profile (`ctx.remote.voiceSpeech`).
 */
import { BUS_EVENTS as BUS, CLIENT_INJECT, LOG_TAG, SLOTS, STORAGE, VOICE_WORKSPACE_TITLE } from './shared/constants.js'
import { appBus } from './bus.js'
import { createEndpointDetector } from './audio/endpoint.js'
import { audioRuntime, loudness, sharedAudioContext, wavOfFrames } from './audio/context.js'
import { Speaker } from './audio/speaker.js'
import {
  audioCache,
  nextChunk as nextSpeechChunk,
  playJobs as playSpeechJobs,
  pumpSpeech as pumpSpeechQueue,
  rememberPhrase,
  speak as speakSentence,
  startJob as startSynthesisJob,
  wakeJob as wakeQueuedJob,
} from './speech/tts.js'
import { trace } from './shared/debug.js'
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from './shared/settings.js'
import { t } from './shared/i18n.js'
import { clockText } from './ui/format.js'
import { installStyles } from './ui/styles.js'
import { attachDock } from './ui/dock/index.js'
import { createSidebarEntry } from './ui/sidebar.js'
import { createComposerEntry } from './ui/composer.js'
import { createSettingsPage } from './ui/settings/page.js'
import { createSpeechCard } from './ui/settings/cards/speech.js'
import { createParamsCard } from './ui/settings/cards/params.js'
import { createVadCard } from './ui/settings/cards/vad.js'
import { createDeviceCard } from './ui/settings/cards/device.js'
import { createAdvancedCard } from './ui/settings/cards/advanced.js'
import { IDLE_SNAPSHOT } from './shared/channel-state.js'
import { unwrap } from './shared/remote.js'

window.__ModuleLoader__.load({
  id: 'dsh-voice-global',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    /** Typed wrapper over the four C6 window events. */
    const bus = appBus

    /** Speech namespace handed over by the optional inject stage; null until it lands. */
    const speechHolder = { service: null }

    /**
     * Look a remote namespace up directly on the connection.
     *
     * The declared-inject path can stay pending when the owning client mounts
     * late, which left the dock saying "no speech plugin" on a healthy Host.
     * The mounted namespace table is always current, so prefer reading it.
     * @param {any} ctx - client plugin context.
     * @param {string} name - namespace name, e.g. voiceSpeech.
     * @returns {any} the service, or null.
     */
    function remoteService(ctx, name) {
      try {
        const namespaces = ctx?.remote?.namespaces
        if (!namespaces) return null
        const entry = namespaces instanceof Map ? namespaces.get(name) : namespaces[name]
        return entry?.service ?? null
      } catch {
        return null
      }
    }

    /**
     * The personal-agent call channel. Opening its stream makes the Host treat
     * this session as a live voice call and inject its own call prompt, which is
     * how the official voice UI gets its spoken-language behaviour.
     */
    const personalHolder = { service: null }

    /**
     * Match a keydown event against a `Modifier+Key` shortcut string.
     */

    /**
     * Match a keydown event against a `Modifier+Key` shortcut string.
     * @param {KeyboardEvent} event - browser key event.
     * @param {string} spec - shortcut such as `Alt+V` or `Meta+Shift+V`.
     * @returns {boolean} whether the event matches.
     */
    function matchesHotkey(event, spec) {
      const parts = String(spec || '').split('+').map(part => part.trim().toLowerCase()).filter(Boolean)
      if (parts.length < 2) return false
      const key = parts[parts.length - 1]
      const needAlt = parts.includes('alt')
      const needCtrl = parts.includes('ctrl') || parts.includes('control')
      const needMeta = parts.includes('meta') || parts.includes('cmd')
      const needShift = parts.includes('shift')
      if (needAlt !== event.altKey) return false
      if (needCtrl !== event.ctrlKey) return false
      if (needMeta !== event.metaKey) return false
      if (needShift !== event.shiftKey) return false
      return event.key.toLowerCase() === key
    }

    /** Hard cap for one synthesis request, lowered by the provider catalog. */
    const DEFAULT_MAX_TEXT = 600
    /** How much audio before the detected onset is kept, in milliseconds. */
    const PREROLL_MS = 320
    /**
     * How long after the microphone opens the room is measured before speech
     * may start a turn. Without it a room whose noise sits above the configured
     * threshold would open a turn on nothing and never close it.
     */
    const CALIBRATION_MS = 250
    /** Shortest gap between two placeholders within one call. */
    const FILLER_MIN_INTERVAL_MS = 25000

    // ---------------------------------------------------------------- helpers

    /**
     * Stable identity for one event-window entry, used to fold each entry once.
     * @param {object} entry - window entry.
     * @returns {string} identity key.
     */
    function entryKey(entry) {
      if (entry.type === 'transient') {
        const data = entry.event?.data ?? {}
        return `t:${String(data.attemptId)}:${String(data.step)}:${String(entry.event?.seq)}:${entry.event?.time ?? ''}`
      }
      return `e:${String(entry.event?.seq ?? entry.event?.type)}`
    }

    /**
     * Strip what a voice reply should not read aloud: emoji, markdown emphasis,
     * list markers, code fences and links, keeping the words.
     * @param {string} text - raw reply text.
     * @returns {string} speakable text.
     */
    function speakable(text) {
      return String(text ?? '')
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/`([^`]*)`/g, '$1')
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, '')
        .replace(/[*_~#>]+/g, '')
        .replace(/^\s*(?:[-+•]|\d+[.)])\s+/gm, '')
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/\n{2,}/g, '。')
        .replace(/\n/g, '，')
    }

    /**
     * Turn one split piece into the exact text sent to synthesis.
     *
     * An eager cut lands on a clause mark, and reading a dangling comma or
     * colon aloud makes the voice pause oddly, so trailing separators are
     * dropped before the request.
     * @param {string} text - one sentence or clause.
     * @returns {string} speakable text, empty when nothing is left.
     */
    function speakableSentence(text) {
      return speakable(text).replace(/[，,、：:；;\s]+$/u, '').trim()
    }

    /**
     * Split streamed text into speakable sentences, keeping the remainder.
     * @param {string} buffer - accumulated text.
     * @param {boolean} flush - whether to emit trailing text without a terminator.
     * @param {number} maxChars - longest single synthesis request.
     * @param {number} [eager] - cut the first piece at the first clause break
     *   once it is at least this long; 0 waits for a full stop.
     * @returns {{ sentences: string[], rest: string }} split result.
     */
    function splitSentences(buffer, flush, maxChars, eager = 0) {
      const sentences = []
      let rest = buffer
      const terminator = /[。！？!?；;\n]/
      const clause = /[，,、：:]/
      // Only the reply's first piece is cut eagerly: once it is spoken the rest
      // can wait for natural sentence boundaries.
      let eagerLeft = Math.max(0, Number(eager) || 0)
      for (;;) {
        const text = rest
        if (text.trim().length === 0) {
          rest = flush ? '' : rest
          if (flush) return { sentences, rest: '' }
          return { sentences, rest }
        }
        let cut = -1
        let soft = -1
        for (let i = 0; i < text.length; i += 1) {
          const ch = text[i]
          if (terminator.test(ch)) { cut = i + 1; break }
          if (clause.test(ch)) soft = i + 1
          if (eagerLeft > 0) {
            // Speaking starts on the first clause long enough to sound natural,
            // instead of waiting for the full stop several tokens away.
            if (soft >= eagerLeft) { cut = soft; break }
            // A clause-less opening still must not run to maxChars.
            if (i + 1 >= eagerLeft * 2) { cut = i + 1; break }
          }
          if (i + 1 >= maxChars) { cut = i + 1; break }
        }
        if (cut < 0) {
          if (!flush) return { sentences, rest }
          const tail = text.trim()
          if (tail) sentences.push(tail)
          return { sentences, rest: '' }
        }
        const piece = text.slice(0, cut).trim()
        if (piece) {
          sentences.push(piece)
          eagerLeft = 0
        }
        rest = text.slice(cut)
        if (rest.trim().length === 0 && !flush) return { sentences, rest }
      }
    }

    // --------------------------------------------------------------- playback

    // UI modules take the React helpers and the factory-scope services as
    // dependencies, so they stay plain modules outside the loader envelope.
    const makeSidebarEntry = createSidebarEntry({ h, React })
    const makeComposerEntry = createComposerEntry({ h, React })
    const makeSettingsPage = ctx => createSettingsPage({
      h,
      React,
      speechOf: () => speechHolder.service,
      cards: {
        speech: createSpeechCard({ h, React, ctx, remoteService, speechOf: () => speechHolder.service }),
        params: createParamsCard({ h }),
        vad: createVadCard({ h }),
        device: createDeviceCard({ h }),
        advanced: createAdvancedCard({ h }),
      },
    })

    // ------------------------------------------------------------------- call

    /** One live voice conversation: microphone, speech, and dedicated session. */
    class VoiceChannel {
      constructor(ctx) {
        this.ctx = ctx
        this.state = {
          phase: 'idle',
          level: 0,
          userText: '',
          assistantText: '',
          error: null,
          sessionId: null,
          duration: 0,
          truncated: false,
          recording: false,
          stage: '',
          waitedMs: 0,
          activity: '',
          autoMuted: false,
          agentActive: false,
          agentMs: 0,
          micMuted: false,
          speakerMuted: false,
        }
        this.listeners = new Set()
        this.reference = null
        this.binding = null
        /** Session this call talks in; null dials the global 语音频道 instead. */
        this.targetSessionId = null
        this.unsubscribeWindow = null
        this.stream = null
        this.processor = null
        this.source = null
        this.analyser = null
        this.catalog = null
        this.speaker = null
        this.closePresence()
        this.awaiting = false
        this.interrupted = false
        this.replyText = ''
        this.pending = ''
        this.closeTurn()
        this.turnTail = Promise.resolve()
        this.recording = false
        this.utterance = []
        this.preroll = []
        /** Endpoint thresholds and the learned room level for this call. */
        this.endpoint = createEndpointDetector()
        /** Wall-clock end of the post-microphone calibration window. */
        this.calibrateUntil = 0
        this.watchdog = null
        this.deviceRate = 48000
        /** Event-window entries already folded into the current reply. */
        this.seenEntries = new Set()
        /** Set when the user cut the assistant off, so the next prompt steers. */
        this.interrupted = false
        /** Incremented whenever queued speech must be abandoned. */
        this.speakGeneration = 0
        /** Queued synthesis jobs, already started in parallel, played in order. */
        this.jobs = []
        /** Whether the ordered playback loop is running. */
        this.playerRunning = false
        /** Set while the abandoned answer must stay silent after a barge-in. */
        this.muted = false
        /** Provisional transcript started while the endpoint timer still runs. */
        this.speculation = null
        /** Speculative requests already spent on the current utterance. */
        this.speculationCount = 0
        /** In-flight session open, shared by call start and the first utterance. */
        this.sessionPromise = null
        /** Call identity; bumped by start and stop so late work can bail out. */
        this.callGeneration = 0
        /** Abort handle for the recognition of the current utterance. */
        this.asrAbort = null
        /** Serializes utterances competing to own the next turn. */
        this.submitTail = Promise.resolve()
        /** Call-start synthesis requests, cancelled when the call ends. */
        this.primeControllers = new Set()
        /** Millisecond marks of the last turn, used for the latency readout. */
        this.turnMarks = null
        /** First-audio delay of the last turn in milliseconds. */
        this.firstResponseMs = 0
        /** Local microphone mute; muted frames are never captured or sent. */
        this.micMuted = false
        /** Temporary mute while the agent works; clears on turn end/user input. */
        this.autoMuted = false
        /** Set when the user explicitly opens the mic during auto-mute. */
        this.autoMuteOverride = false
        /** Playback mute; keeps the remembered volume for unmuting. */
        this.speakerMuted = false
        /** Volume restored when speaker mute is switched off. */
        this.unmutedVolume = Number(DEFAULT_SETTINGS.volume)
        /** Workspace id that owns the calls, when the Host registered one. */
        this.voiceWorkspaceId = null
        /** Sidebar/phone-window title of the call currently running. */
        this.voiceSessionTitle = ''
        /** Time prefix of this call's Session title. */
        this.sessionStamp = ''
        /** Short topic taken from the first utterance, appended to the time. */
        this.titleSummary = ''
        /** Whether the latest session turn is still running (any client source). */
        this.agentActive = false
        /** Wall-clock start of the running turn, for the elapsed label. */
        this.agentSince = 0
        /** Interval that repaints the elapsed seconds while the turn runs. */
        this.agentClock = null
        /** Session events already folded into the agent-working indicator. */
        this.seenAgentEvents = new Set()
        /** Pending-answer counter and its interval. */
        this.waitTimer = null
        /** Fallback utterance for a slow model. */
        this.fillerTimer = null
        /** The placeholder job, when one is playing or still queued. */
        this.fillerJob = null
        /** Phrase chosen for this call, so the placeholder varies between calls. */
        this.fillerPhrase = null
        /** Round-robin cursor over the placeholder list. */
        this.fillerCursor = 0
        /** When the last placeholder was spoken, enforcing the cooldown. */
        this.lastFillerAt = 0
        /** User turns completed in this call; only the cold-start turn gets a filler. */
        this.turnIndex = 0
        /** Live personal-agent call stream; null when not on a call. */
        this.presenceStream = null
        this.presenceAbort = null
        /** Playback echo grace window; frames inside it never count as speech. */
        this.playbackGuardUntil = 0
        /** When a chunk was last scheduled, so the echo tail is guarded too. */
        this.lastPlaybackAt = 0
        /** Sentences already spoken in this turn, and whether more were cut. */
        this.spokenSentences = 0
        this.spokenOverflow = false
        /** Whether an answer is outstanding, and the gate a queued utterance waits on. */
        this.turnOpen = false
        this.turnTail = Promise.resolve()
        this.turnRelease = null
        /** Seconds the call has been up, mirrored into the snapshot. */
        this.durationSec = 0
        this.durationStartedAt = 0
        this.durationTimer = null
        /** Poll that returns the call to `listening` after playback drains. */
        this.settleTimer = null
      }

      /**
       * Subscribe to dock state changes.
       * @param {() => void} listener - invalidation callback.
       * @returns {() => void} unsubscribe.
       */
      subscribe(listener) {
        this.listeners.add(listener)
        return () => { this.listeners.delete(listener) }
      }

      /** @returns {object} the current immutable state. */
      getSnapshot() {
        return this.state ?? (this.state = {
          phase: 'idle',
          level: 0,
          userText: '',
          assistantText: '',
          error: null,
          sessionId: null,
        })
      }

      /**
       * Publish a partial state update.
       * @param {object} patch - fields to replace.
       */
      update(patch) {
        this.state = { ...this.state, ...patch }
        for (const listener of this.listeners) listener()
      }

      /** @returns {any} the speech service namespace, when the profile has one. */
      speech() {
        // Filled by the optional `remote.voiceSpeech` stage in apply(); reading
        // the namespace off `ctx.remote` here would be gated by the runner and
        // throw, because it is deliberately not part of this plugin's inject.
        let service = speechHolder.service ?? remoteService(this.ctx, 'voiceSpeech')
        if (service === null) {
          let remote = null
          try {
            remote = this.ctx.remote
          } catch {
            remote = null
          }
          try {
            service = remote && remote.voiceSpeech ? remote.voiceSpeech : null
          } catch {
            service = null
          }
        }
        if (service !== null) this.voiceService = service
        // The remote namespace can disappear when its owning fiber reloads
        // (for example after a hot update); the cached face keeps the call alive.
        return service ?? this.voiceService ?? null
      }


      /**
       * Compose the per-request voice selection.
       * @returns {object | null} a complete preference, or null to keep Host defaults.
       */
      voicePreference() {
        const settings = this.settings ?? loadSettings()
        const catalog = this.catalog ?? {}
        const speaker = settings.speaker || catalog.voice?.speaker
        if (!speaker) return null
        const known = Array.isArray(catalog.voices) ? catalog.voices.find(v => v.speaker === speaker) : undefined
        const styles = known?.styles ?? ['natural']
        const style = styles.includes(settings.style) ? settings.style : styles[0]
        return {
          speaker,
          speechRate: Number(settings.speechRate) || 0,
          pitch: Number(settings.pitch) || 0,
          style,
        }
      }

      /** @returns {string} a short inventory of mounted remote namespaces. */
      remoteSummary() {
        try {
          const namespaces = this.ctx?.remote?.namespaces
          if (!namespaces) return 'none'
          const names = namespaces instanceof Map ? [...namespaces.keys()] : Object.keys(namespaces)
          const voice = names.filter(name => /voice|speech/i.test(name))
          return `${names.length} 个，语音相关 ${voice.length ? voice.join('/') : '无'}`
        } catch {
          return 'unreadable'
        }
      }

      /**
       * Identity of the current voice selection, so cached audio is never read
       * back in a voice the user switched away from.
       * @returns {string} cache namespace.
       */
      voiceKey() {
        const catalog = this.catalog ?? {}
        return JSON.stringify([catalog.ttsProvider ?? '', catalog.sampleRate ?? 0, this.voicePreference()])
      }

      /**
       * Cache key for one short phrase.
       * @param {string} text - speakable text.
       * @returns {string} cache key.
       */
      phraseKey(text) {
        return `${this.voiceKey()}|${text}`
      }

      /**
       * Build one synthesis request for the current voice selection.
       * @param {string} text - speakable text.
       * @returns {object} synthesis request.
       */
      synthesisRequest(text) {
        const request = { text }
        const voice = this.voicePreference()
        if (voice !== null) request.voice = voice
        return request
      }

      /**
       * Synthesize a short phrase into the shared cache.
       *
       * Runs at call start, before the user has said anything, so the first
       * filler or greeting is already on hand and the synthesis connection is
       * warm. Best effort: a failure only means the later request pays setup.
       * @param {string} text - phrase to prepare.
       * @returns {Promise<void>} resolves when the phrase is cached or skipped.
       */
      async primePhrase(text) {
        const speech = this.speech()
        if (speech === null) return
        const key = this.phraseKey(text)
        if (audioCache.has(key)) return
        const controller = new AbortController()
        this.primeControllers.add(controller)
        // A provider stream that never ends must not keep priming forever.
        const timeout = setTimeout(() => controller.abort(), 15000)
        const chunks = []
        try {
          const stream = unwrap(speech.synthesize(this.synthesisRequest(text), controller.signal))
          for await (const chunk of stream) {
            if (chunk?.audio) chunks.push(chunk)
          }
          if (chunks.length > 0) {
            rememberPhrase(key, chunks)
            trace('speech:primed')
          }
        } catch {
          // Priming is best effort.
        } finally {
          clearTimeout(timeout)
          this.primeControllers.delete(controller)
        }
      }

      /** The short spoken placeholders a call can need before the answer. */
      fillerPhrases() {
        return [
          t('嗯，我看一下。', 'Mm, let me look.'),
          t('稍等，我看一下。', 'One moment, let me look.'),
          t('好，我想想。', 'Okay, let me think.'),
        ]
      }

      /**
       * Pick the placeholder for this call, rotating between calls.
       * @returns {string} one short phrase.
       */
      pickFillerPhrase() {
        const phrases = this.fillerPhrases()
        const phrase = phrases[this.fillerCursor % phrases.length]
        this.fillerCursor += 1
        return phrase
      }

      /** The phrase prepared for this call. */
      fillerText() {
        return this.fillerPhrase ?? this.fillerPhrases()[0]
      }

      /**
       * Say something if the model is slow.
       *
       * A phone call cannot go silent for five seconds; a short filler keeps the
       * conversation alive and tells the user the turn was accepted. The phrase
       * was synthesized at call start, so it starts without another round trip.
       */
      armFiller() {
        this.clearFiller()
        const settings = this.settings ?? loadSettings()
        const delay = Number(settings.fillerDelayMs ?? 1500)
        if (!(delay > 0)) return
        this.fillerTimer = setTimeout(() => {
          this.fillerTimer = null
          if (!this.awaiting || this.replyText !== '' || this.muted) return
          // Only the first (cold-start) turn gets a placeholder. Later turns
          // are expected to be fast; filling them was what made the call feel
          // mechanical. The interval guard also covers repeated slow turns when
          // this rule is relaxed in the future.
          if (this.turnIndex > 1) return
          if (Date.now() - this.lastFillerAt < FILLER_MIN_INTERVAL_MS) return
          this.lastFillerAt = Date.now()
          trace('filler:sent')
          void this.speak(this.fillerText(), 'filler')
        }, delay)
      }

      /**
       * Cancel the pending filler.
       *
       * If the answer starts while the placeholder is still playing, the
       * placeholder is cut: the user wants the answer, not the rest of an
       * acknowledgement booked for a slow model.
       */
      clearFiller() {
        if (this.fillerTimer !== null) { clearTimeout(this.fillerTimer); this.fillerTimer = null }
        const job = this.fillerJob
        this.fillerJob = null
        if (job === null) return
        job.done = true
        job.chunks = []
        try { job.controller.abort() } catch { /* already settled */ }
        // A cached placeholder schedules all of its audio at once, so cut by
        // tag: the answer and any audio from another turn stay intact.
        this.speaker?.stopTag(job.tag)
        const index = this.jobs.indexOf(job)
        if (index >= 0) this.jobs.splice(index, 1)
        this.wakeJob(job)
        job.resolve?.()
        trace('filler:cut')
      }

      /** Drive the "waited Ns" counter shown while an answer is pending. */
      startWaitClock() {
        this.stopWaitClock()
        const startedAt = Date.now()
        this.waitTimer = setInterval(() => {
          this.update({ waitedMs: Date.now() - startedAt })
        }, 200)
      }

      /** Stop the pending-answer counter. */
      stopWaitClock() {
        if (this.waitTimer !== null) { clearInterval(this.waitTimer); this.waitTimer = null }
      }

      /**
       * A short tick the moment the utterance is closed.
       *
       * Silence after speaking is what makes a call feel dead; a 40 ms blip
       * confirms the utterance was captured before recognition has answered.
       */
      playTick() {
        try {
          // The blip itself can leak into the microphone; it must not be read
          // as the start of the user's next turn.
          this.playbackGuardUntil = Math.max(this.playbackGuardUntil, Date.now() + 180)
          const context = this.speaker?.contextOf() ?? sharedAudioContext()
          const oscillator = context.createOscillator()
          const gain = context.createGain()
          oscillator.frequency.value = 880
          gain.gain.setValueAtTime(0.0001, context.currentTime)
          gain.gain.exponentialRampToValueAtTime(0.05, context.currentTime + 0.01)
          gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.09)
          oscillator.connect(gain)
          gain.connect(context.destination)
          oscillator.start()
          oscillator.stop(context.currentTime + 0.1)
        } catch {
          // Audio is a nicety; never break a turn over it.
        }
      }

      /**
       * Wait for the speech namespace to appear.
       * @param {number} timeoutMs - how long to keep polling.
       * @returns {Promise<any>} the service, or null when it never shows up.
       */
      async waitForSpeech(timeoutMs = 6000) {
        const deadline = Date.now() + timeoutMs
        while (Date.now() < deadline) {
          const found = this.speech()
          if (found !== null) {
            trace('speech:waited')
            return found
          }
          await new Promise(resolve => setTimeout(resolve, 150))
        }
        return null
      }

      /** Tell the Host this session is on a call, so it injects the call prompt. */
      openPresence(sessionId) {
        const service = personalHolder.service ?? remoteService(this.ctx, 'personalAgent')
        if (!service || typeof service.call !== 'function' || !sessionId) return
        this.closePresence()
        const abort = new AbortController()
        this.presenceAbort = abort
        try {
          const stream = service.call(sessionId, abort.signal)
          this.presenceStream = stream
          // The first yielded state means the Host has attached the voice
          // context. Submitting a prompt before that raced with setup and the
          // answer sometimes never arrived.
          const ready = Promise.withResolvers()
          void (async () => {
            try {
              for await (const _ of stream) ready.resolve()
            } catch {
              // Ending the call aborts the stream; that is the normal exit.
            } finally {
              ready.resolve()
            }
          })()
          trace('presence:open')
          return Promise.race([
            ready.promise,
            new Promise(resolve => setTimeout(resolve, 2000)),
          ])
        } catch (error) {
          trace(`presence:failed ${String(error?.message ?? error).slice(0, 80)}`)
        }
      }

      /** Close the personal-agent call channel, restoring the normal prompt. */
      closePresence() {
        try { this.presenceStream?.dispose?.() } catch { /* already gone */ }
        try { this.presenceAbort?.abort() } catch { /* already gone */ }
        this.presenceStream = null
        this.presenceAbort = null
      }

      /** Abandon whatever is queued or still streaming to the speaker. */
      cutSpeech() {
        this.speakGeneration += 1
        this.lastPlaybackAt = 0
        const jobs = this.jobs
        this.jobs = []
        for (const job of jobs) {
          job.done = true
          try { job.controller.abort() } catch { /* stream already gone */ }
          this.wakeJob(job)
          job.resolve?.()
        }
        this.fillerJob = null
        this.speaker?.stop()
      }

      /** Run the call timer and publish elapsed seconds once per tick. */
      startCallClock() {
        this.stopCallClock()
        this.durationStartedAt = Date.now()
        this.durationSec = 0
        this.update({ duration: 0 })
        this.durationTimer = setInterval(() => {
          this.durationSec = Math.floor((Date.now() - this.durationStartedAt) / 1000)
          this.update({ duration: this.durationSec })
        }, 1000)
      }

      /** Stop the call timer and keep the last elapsed value. */
      stopCallClock() {
        if (this.durationTimer !== null) { clearInterval(this.durationTimer); this.durationTimer = null }
      }

      /**
       * Start a call.
       *
       * The microphone is opened first and alone: that is the leg the user
       * waits on before they can say anything. The speech catalog and the
       * dedicated session are independent, so they run in the background and
       * the dock switches to `listening` the moment the microphone is live.
       * A slow session therefore costs nothing to the first sentence.
       */
      /**
       * Dial.
       * @param {{selfSessionId?: string}} [options] - target mode. An empty
       *   target dials the global channel: a fresh timestamped Session inside
       *   the 语音频道 folder. A target binds the call to that existing
       *   conversation, and every turn then lands in its own transcript.
       * @returns {Promise<void>} resolves once dialling settles.
       */
      async start(options = {}) {
        if (this.state.phase !== 'idle' && this.state.phase !== 'error') return
        this.callGeneration += 1
        const generation = this.callGeneration
        // The target is fixed for the whole call: a conversation call must never
        // leak turns into 语音频道, and vice versa.
        this.targetSessionId = typeof options.selfSessionId === 'string' && options.selfSessionId !== ''
          ? options.selfSessionId
          : null
        this.settings = loadSettings()
        // Every call starts by measuring the room again: the laptop may have
        // moved from a quiet desk to a café since the last one.
        this.endpoint.reset()
        this.calibrateUntil = 0
        this.micMuted = false
        this.autoMuted = false
        this.autoMuteOverride = false
        this.speakerMuted = false
        this.unmutedVolume = Number(this.settings.volume) || 1
        this.speaker = new Speaker(this.unmutedVolume)
        this.speaker.onIdle = () => this.settlePlayback()
        this.fillerPhrase = null
        this.lastFillerAt = 0
        this.turnIndex = 0
        this.sessionStamp = ''
        this.titleSummary = ''
        this.update({
          phase: 'starting', error: null, userText: '', assistantText: '', recording: false,
          stage: '', waitedMs: 0, activity: '', agentActive: false, agentMs: 0, firstResponseMs: 0, latency: null,
          micMuted: false, autoMuted: false, speakerMuted: false,
        })
        // Microphone first: permission can take a second on its own.
        try {
          if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
            throw new Error(t('这个界面拿不到麦克风：请用桌面端或 HTTPS 打开', 'Microphone unavailable: use the desktop app or an HTTPS origin'))
          }
          await this.openMicrophone()
        } catch (error) {
          const name = error instanceof Error ? error.name : ''
          const friendly = name === 'NotAllowedError'
            ? new Error(t(
              '麦克风没有授权：打开「系统设置 → 隐私与安全性 → 麦克风」，勾选 DeepSeek Harness，然后点重试',
              'Microphone not allowed: enable DeepSeek Harness under System Settings → Privacy & Security → Microphone, then retry',
            ))
            : name === 'NotFoundError' || name === 'OverconstrainedError'
              ? new Error(t(
                '没找到可用的麦克风：检查设备连接，或在设置 → 语音频道里换成系统默认',
                'No microphone found: check the device, or pick System default under Settings → Voice channel',
              ))
              : error
          this.report('microphone', friendly)
          // A microphone failure must not tear down a session we already hold:
          // keeping it lets the next attempt skip session creation.
          await this.stop(true, this.binding !== null)
          return
        }
        // Hanging up while the permission prompt was open: the microphone is
        // live, but this call is gone. Release it instead of booking a stream
        // onto a stopped channel.
        if (generation !== this.callGeneration) {
          this.stream?.getTracks().forEach(track => track.stop())
          this.stream = null
          return
        }
        // Start measuring the room only now: before the stream is live the
        // analyser sees nothing, and a speech detector with no baseline is
        // exactly what opened junk turns in a noisy room.
        this.calibrateUntil = Date.now() + CALIBRATION_MS
        this.startCallClock()
        this.update({ phase: 'listening' })

        // Recognition/synthesis and the session open behind a live microphone.
        const speechLeg = (async () => {
          const speech = this.speech() ?? await this.waitForSpeech(3000)
          if (speech === null) {
            // Report what the client can actually see: without this the card
            // cannot distinguish a slow mount from a plugin that never mounted.
            throw new Error(t(
              `没有找到语音服务插件，先启用语音识别/合成（已挂载 ${this.remoteSummary()}）`,
              `No speech plugin is mounted (mounted: ${this.remoteSummary()})`,
            ))
          }
          this.catalog = unwrap(await speech.catalog(new AbortController().signal))
          return speech
        })()
        const sessionLeg = this.openSessionOnce(generation)
        // The session leg is awaited below; mark it handled in the meantime so
        // a fast failure is not reported as an unhandled rejection.
        sessionLeg.catch(() => {})

        try {
          await speechLeg
        } catch (error) {
          if (generation !== this.callGeneration) return
          this.report('speech', error)
          await this.stop(true, false)
          return
        }
        if (generation !== this.callGeneration) return
        // Warm the cached filler while the user says their first sentence. The
        // phrase rotates between calls, so consecutive calls do not open with
        // the same recorded acknowledgement.
        this.fillerPhrase = this.pickFillerPhrase()
        void this.primePhrase(this.fillerText())
        try {
          await sessionLeg
        } catch (error) {
          if (generation !== this.callGeneration) return
          this.report('session', error)
          await this.stop(true, false)
        }
      }

      /**
       * Publish a stage-tagged failure and keep the detail in the console.
       * @param {string} stage - pipeline stage that failed.
       * @param {unknown} error - thrown value.
       */
      report(stage, error) {
        const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
        console.error(`[voice-global] ${stage} failed`, error)
        this.update({ phase: 'error', error: `${stage} · ${detail}` })
      }

      /**
       * End the call and release every resource.
       * @param {boolean} keepState - keep the current error/labels instead of resetting.
       */
      async stop(keepState, keepSession) {
        // Anything still in flight belongs to the call that just ended.
        this.callGeneration += 1
        try { this.asrAbort?.abort() } catch { /* already settled */ }
        this.asrAbort = null
        this.recording = false
        this.utterance = []
        this.preroll = []
        this.dropSpeculation('stop')
        this.cutSpeech()
        this.muted = false
        // Without this the abandoned turn's promise never resolves, and the
        // next call waits out the 8 s race timeout before it can prompt.
        this.closeTurn()
        this.turnTail = Promise.resolve()
        this.turnRelease = null
        this.interrupted = false
        this.submitTail = Promise.resolve()
        for (const controller of this.primeControllers) {
          try { controller.abort() } catch { /* already settled */ }
        }
        this.primeControllers.clear()
        if (this.watchdog !== null) { clearTimeout(this.watchdog); this.watchdog = null }
        if (this.settleTimer !== null) { clearInterval(this.settleTimer); this.settleTimer = null }
        this.stopCallClock()
        this.stopWaitClock()
        this.clearFiller()
        this.fillerJob = null
        this.closePresence()
        this.stream?.getTracks().forEach(track => track.stop())
        this.stream = null
        if (this.processor !== null) {
          this.processor.onaudioprocess = null
          try { this.processor.disconnect() } catch { /* detached */ }
          this.processor = null
        }
        if (this.source !== null) { try { this.source.disconnect() } catch { /* detached */ } this.source = null }
        if (this.sink != null) { try { this.sink.disconnect() } catch { /* detached */ } this.sink = null }
        this.speaker?.dispose()
        this.speaker = null
        if (!keepSession) {
          // Only a global call owns its Session title; a conversation call is a
          // guest in someone else's Session and must leave its name alone.
          if (this.titleSummary !== '' && this.binding !== null && this.targetSessionId === null) {
            // Renaming is cosmetic and must never hold the call open: a
            // conversation-scoped call renames the Session the UI is also
            // using, and a slow round trip there used to strand `stop()` before
            // the idle transition, leaving the panel running forever.
            try {
              await Promise.race([
                this.binding.session.rename(this.sessionTitleForNow()),
                new Promise(resolve => setTimeout(resolve, 800)),
              ])
            } catch { /* cosmetic */ }
          }
          if (this.unsubscribeWindow !== null) { this.unsubscribeWindow(); this.unsubscribeWindow = null }
          if (this.reference !== null) { try { this.reference.release() } catch { /* released */ } this.reference = null }
          this.binding = null
          this.sessionPromise = null
        }
        this.awaiting = false
        this.replyText = ''
        this.pending = ''
        this.speculation = null
        if (keepState) return
        this.endAgentWork()
        this.update({ phase: 'idle', level: 0, error: null, activity: '', agentActive: false, agentMs: 0 })
      }

      /** Create or reopen the dedicated voice session and watch its replies. */
      /**
       * Resolve the dedicated Workspace the Host prepared for call history.
       *
       * The Host half creates and registers a `语音频道` workspace at startup.
       * Its list can still be loading when the first call begins, so wait a
       * moment before falling back to the active Workspace.
       * @returns {Promise<string | null>} the Workspace id, or null when absent.
       */
      async resolveVoiceWorkspace() {
        if (this.voiceWorkspaceId !== null) return this.voiceWorkspaceId
        let list = null
        try {
          // Optional service: read it at call time instead of making it a hard
          // activation dependency, so a profile without the Workspace UI still
          // gets the call feature (sessions then fall back to the default
          // Workspace). `get` also covers contexts that expose services lazily.
          const workspaces = this.ctx.get?.('workspaces') ?? this.ctx.workspaces ?? null
          list = workspaces?.list ?? null
        } catch {
          list = null
        }
        if (list === null || typeof list.getSnapshot !== 'function') {
          trace('workspace:unavailable')
          return null
        }
        const deadline = Date.now() + 2500
        for (;;) {
          const snapshot = list.getSnapshot()
          if (snapshot?.phase === 'ready') {
            const items = Array.isArray(snapshot.items) ? snapshot.items : []
            const found = items.find(item => item.title === VOICE_WORKSPACE_TITLE)
              ?? items.find(item => String(item.path ?? '').endsWith(`/${VOICE_WORKSPACE_TITLE}`))
            if (found) {
              this.voiceWorkspaceId = found.workspaceId
              trace('workspace:found')
              return found.workspaceId
            }
            trace('workspace:missing')
            return null
          }
          if (Date.now() >= deadline) {
            trace('workspace:pending')
            return null
          }
          await new Promise(resolve => setTimeout(resolve, 120))
        }
      }

      /**
       * Time prefix for this call's Session title.
       * @returns {string} e.g. `12-06 18:21`.
       */
      titleStamp() {
        if (this.sessionStamp) return this.sessionStamp
        const now = new Date()
        const pad = value => String(value).padStart(2, '0')
        return `${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`
      }

      /**
       * Session title: time first, then a short topic once the user has spoken.
       * @param {string} [summary] - optional topic overriding the stored one.
       * @returns {string} e.g. `12-06 18:21 · 语音频道` or `12-06 18:21 · 优化插件界面`.
       */
      sessionTitleForNow(summary = '') {
        const base = this.settings?.sessionTitle || t(VOICE_WORKSPACE_TITLE, 'Voice channel')
        const topic = String(summary || this.titleSummary || base).replace(/\s+/g, ' ').trim()
        return `${this.titleStamp()} · ${topic}`
      }

      /**
       * Keep the call title readable: drop fillers/punctuation and cap it.
       * @param {string} text - recognized first utterance.
       * @returns {string} short topic, possibly empty.
       */
      topicFromUtterance(text) {
        let value = String(text ?? '').replace(/[。！？!?，,、；;：:\s]+/g, ' ').trim()
        value = value.replace(/^(嗯|啊|哦|喂|你好|那个|就是|麻烦)[\s,，]*/u, '').trim()
        if (value === '') return ''
        const chars = Array.from(value)
        return chars.length > 22 ? `${chars.slice(0, 22).join('').trim()}…` : value
      }

      /**
       * Rename the current Session after its first utterance: time + topic.
       * @param {string} text - recognized user text.
       */
      titleFromUtterance(text) {
        if (this.titleSummary !== '' || this.binding === null) return
        const summary = this.topicFromUtterance(text)
        if (summary === '') return
        this.titleSummary = summary
        this.voiceSessionTitle = this.sessionTitleForNow()
        try {
          void this.binding.session.rename(this.voiceSessionTitle).catch(() => {})
        } catch { /* title is cosmetic */ }
      }

      /**
       * Create one timestamped Session for this call.
       *
       * Every call gets its own Session, so the sidebar's 语音频道 folder is a
       * chronological history: open any row to read that call's transcript.
       * The microphone is already live when this runs; the first utterance
       * waits on `openSessionOnce`, not on the microphone.
       * @param {number} generation - call identity captured at start.
       */
      async openSession(generation = this.callGeneration) {
        const sessions = this.ctx.sessions
        // Everything below can await a host round trip. If the call was hung up
        // in the meantime this open belongs to nobody: never install its
        // binding, presence or subscription on the idle channel.
        const stale = () => generation !== this.callGeneration
        // A conversation call reuses the conversation that clicked the phone.
        // Nothing is created and nothing is filed under 语音频道: the turns land
        // in that Session's own transcript, next to whatever else is there.
        if (this.targetSessionId !== null) {
          await this.attachSession(this.targetSessionId, generation, stale)
          return
        }
        const preset = this.settings?.agentPreset || ''
        const workspaceId = await this.resolveVoiceWorkspace()
        if (stale()) return
        const target = workspaceId === null ? {} : { workspaceId }
        let id
        if (preset) {
          try {
            id = await sessions.create({ ...target, agentPreset: preset })
          } catch (error) {
            // A profile without this preset must still be able to call; the
            // voice session then runs whatever the default preset is.
            trace(`session:preset-unsupported ${String(error?.code ?? error?.message ?? error).slice(0, 120)}`)
            this.update({ presetMissing: true })
            id = await sessions.create(target)
          }
        } else {
          id = await sessions.create(target)
        }
        if (stale()) return
        await this.attachSession(id, generation, stale, true)
      }

      /**
       * Bind the call to one Session and put it on the Host's call channel.
       *
       * Shared by both targets so a conversation call and a global call behave
       * identically from here on: same presence stream, same reply window, same
       * teardown.
       * @param {string} id - Session id to talk in.
       * @param {number} generation - call identity captured at start.
       * @param {() => boolean} stale - whether the call ended meanwhile.
       * @param {boolean} [rename] - retitle the Session for the call history.
       *   A conversation keeps the title its owner gave it.
       * @returns {Promise<void>} resolves once the binding is installed.
       */
      async attachSession(id, generation, stale, rename = false) {
        const sessions = this.ctx.sessions
        let reference = null
        try {
          reference = sessions.retain(id, { source: 'voice-global' })
          await reference.ready
        } catch (error) {
          trace(`session:retain-failed ${String(error?.code ?? error?.message ?? error).slice(0, 120)}`)
          reference = null
        }
        if (stale() || reference === null || !reference.binding) {
          if (reference !== null) { try { reference.release() } catch { /* released */ } }
          if (!stale()) {
            trace('session:no-binding')
            throw new Error(t('语音会话没有就绪，请点重试', 'The voice session did not become ready; retry'))
          }
          return
        }
        if (rename) {
          this.sessionStamp = this.titleStamp()
          this.titleSummary = ''
          this.voiceSessionTitle = this.sessionTitleForNow()
          try {
            await reference.binding.session.rename(this.voiceSessionTitle)
          } catch {
            // The title is a convenience for the history list, never a blocker.
          }
          if (stale()) { try { reference.release() } catch { /* released */ } return }
        }
        this.reference = reference
        this.binding = reference.binding
        await this.openPresence(id)
        if (stale()) {
          this.closePresence()
          this.binding = null
          if (this.reference !== null) { try { this.reference.release() } catch { /* released */ } this.reference = null }
          return
        }
        this.update({ sessionId: id })
        this.unsubscribeWindow = this.binding.eventSource.subscribe(() => { this.onEventWindow() })
      }

      /**
       * Open the dedicated session once per call.
       *
       * Call start runs this while the microphone is still being granted; the
       * first utterance awaits the same promise instead of racing a second
       * `openSession`, which used to create duplicate sessions under load.
       * @returns {Promise<void>} resolves once the binding is usable.
       */
      openSessionOnce(generation = this.callGeneration) {
        if (this.sessionPromise === null) {
          this.sessionPromise = this.openSession(generation).catch(error => {
            this.sessionPromise = null
            throw error
          })
        }
        return this.sessionPromise
      }

      /** Open the microphone and start the utterance state machine. */
      async openMicrophone() {
        const settings = this.settings ?? loadSettings()
        const deviceId = settings.inputDevice
        const audio = {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
        }
        const stream = await navigator.mediaDevices.getUserMedia({ audio })
        this.stream = stream
        const context = this.speaker.contextOf()
        this.deviceRate = context.sampleRate
        this.source = context.createMediaStreamSource(stream)
        this.analyser = context.createAnalyser()
        this.analyser.fftSize = 1024
        this.source.connect(this.analyser)
        const processor = context.createScriptProcessor(2048, 1, 1)
        this.processor = processor
        processor.onaudioprocess = event => { this.onFrame(event.inputBuffer.getChannelData(0), context.sampleRate) }
        // The processor must be pulled by the destination, but routing the
        // microphone back to the speakers would echo: sink it through silence.
        const sink = context.createGain()
        sink.gain.value = 0
        this.sink = sink
        this.source.connect(processor)
        processor.connect(sink)
        sink.connect(context.destination)
      }

      /**
       * Classify one analysis frame and drive recording or barge-in.
       * @param {Float32Array} frame - time-domain samples.
       * @param {number} rate - context sample rate in Hz.
       */
      onFrame(frame, rate) {
        // Auto-mute has to drop frames here, not only flip the label: otherwise
        // speech during a turn still reaches the recognizer and the model.
        if (this.micIsMuted()) {
          if (this.state.level !== 0) this.update({ level: 0 })
          return
        }
        const catalog = this.catalog ?? {}
        const settings = this.settings ?? loadSettings()
        // The speech provider rejects recordings longer than its own limit
        // (15 s by default, payload plus a small safety margin), and an
        // oversized utterance would simply be lost. Stop a little earlier and
        // submit what was said instead.
        const serverLimit = Number(catalog.maxUtteranceMs ?? 15000)
        const maxUtteranceMs = Math.max(1000, Math.min(Number(settings.maxUtteranceMs ?? serverLimit), serverLimit) - 500)
        const frameMs = (frame.length / rate) * 1000
        const level = loudness(frame)
        if (!this.recording && level > 0.002) this.update({ level: Math.min(1, level * 14) })
        // The pre-roll keeps what was said before the onset was credible; the
        // detector below only decides when it is credible.
        if (!this.recording) {
          this.preroll.push(new Float32Array(frame))
          const keep = Math.ceil(PREROLL_MS / frameMs)
          if (this.preroll.length > keep) this.preroll.shift()
        }
        const result = this.endpoint.push({
          level,
          frameMs,
          nowMs: Date.now(),
          recording: this.recording,
          threshold: Number(settings.threshold ?? catalog.threshold ?? 0.012),
          silenceMs: Number(settings.silenceMs ?? catalog.silenceMs ?? 900),
          minSpeechMs: Number(settings.minSpeechMs ?? catalog.minSpeechMs ?? 0),
          maxUtteranceMs,
          calibrationEnd: this.calibrateUntil,
          playing: this.speaker?.playing === true,
          speaking: this.state.phase === 'speaking',
          playbackGuardUntil: this.playbackGuardUntil,
          lastPlaybackAt: this.lastPlaybackAt,
        })

        if (this.recording) {
          this.utterance.push(new Float32Array(frame))
          if (result.voiced) {
            // Speech resumed after a provisional request: the transcript it is
            // working on ends mid-sentence and must never be submitted.
            this.dropSpeculation('resumed')
          } else {
            // While the endpoint timer still runs, recognition can already work
            // on the audio captured so far. The result is only used if silence
            // lasts to the endpoint, so the guess is free when it is right.
            this.maybeSpeculate(settings)
          }
          if (result.event === 'endpoint' || result.event === 'max-length') {
            trace(`utterance:end ${Math.round(this.endpoint.elapsedMs)}ms of ${Math.round(maxUtteranceMs)}ms (silent ${Math.round(this.endpoint.silentMs)})`)
            this.finishUtterance()
          }
          return
        }

        if (result.event === 'onset') {
          this.beginUtterance()
          return
        }
        if (result.event === 'barge-in') {
          // Real barge-in: drop the queued voice and steer the running turn.
          this.cutSpeech()
          this.clearFiller()
          this.interrupted = true
          // The answer that was already streaming belongs to the abandoned
          // turn; keep it on screen but never let its remaining sentences play
          // over the user's new question.
          this.muted = true
          this.update({ phase: 'listening' })
          this.beginUtterance()
        }
      }

      /** Promote the pre-roll buffer into a fresh utterance. */
      beginUtterance() {
        this.recording = true
        // A placeholder armed for the previous turn loses its meaning the
        // moment the user starts talking again.
        this.clearFiller()
        this.dropSpeculation('new-utterance')
        this.speculationCount = 0
        this.update({ recording: true })
        this.utterance = this.preroll.slice()
        this.preroll = []
        this.endpoint.resetUtterance()
        this.turnMarks = null
        this.update({ phase: 'listening' })
      }

      /**
       * Ask recognition about the audio captured so far, without closing the
       * utterance.
       *
       * A natural pause usually lasts longer than the endpoint timer, so the
       * request can run during that wait; when the pause does become the end of
       * the utterance the transcript is already on its way. One proviso: the
       * request only covers audio up to the start of this silence gap, which is
       * exactly the speech that matters at an endpoint.
       * @param {object} settings - current call settings.
       */
      maybeSpeculate(settings) {
        const prefill = Number(settings.prefillSilenceMs ?? 250)
        if (!(prefill > 0)) return
        if (this.speculation !== null) return
        if (this.speculationCount >= 2) return
        if (this.endpoint.silentMs < prefill) return
        // Too short to be a sentence: the round trip would mostly be wasted.
        const voiced = this.endpoint.elapsedMs - this.endpoint.silentMs
        if (voiced < 320) return
        if (this.utterance.length === 0) return
        const speech = this.speech()
        if (speech === null) return
        const controller = new AbortController()
        // Snapshot the frames: capture keeps appending to the live array.
        const frames = this.utterance.slice()
        const startedAt = Date.now()
        const promise = (async () => {
          try {
            const result = unwrap(await speech.transcribe({ wavBase64: wavOfFrames(frames, this.deviceRate || 48000) }, controller.signal))
            const text = String(result?.text ?? '').trim()
            trace(`asr:speculated ${Date.now() - startedAt}ms ${text ? 'hit' : 'empty'}`)
            return text
          } catch {
            return ''
          }
        })()
        this.speculation = { controller, promise, startedAt }
        this.speculationCount += 1
        trace(`asr:speculate ${Math.round(voiced)}ms`)
      }

      /**
       * Invalidate the provisional transcript, cancelling its request.
       * @param {string} reason - why it was dropped, for the trace.
       */
      dropSpeculation(reason) {
        const speculation = this.speculation
        if (speculation === null) return
        this.speculation = null
        try { speculation.controller.abort() } catch { /* already settled */ }
        trace(`asr:speculation-drop ${reason}`)
      }

      /**
       * Record the moment the answer's first audio is scheduled.
       *
       * Numbers are kept per turn so the dock can show where the delay went
       * instead of only how long it felt.
       */
      markFirstAudio() {
        const marks = this.turnMarks
        if (marks === null || marks.audioAt !== undefined) return
        marks.audioAt = Date.now()
        const total = marks.audioAt - marks.endAt
        this.firstResponseMs = total
        const latency = {
          total,
          asr: marks.asrAt !== undefined ? Math.max(0, marks.asrAt - marks.endAt) : null,
          model: marks.promptAt !== undefined && marks.deltaAt !== undefined
            ? Math.max(0, marks.deltaAt - marks.promptAt)
            : null,
          tts: marks.deltaAt !== undefined ? Math.max(0, marks.audioAt - marks.deltaAt) : null,
        }
        trace(`latency:first-audio ${total}ms (asr ${latency.asr ?? '—'} / model ${latency.model ?? '—'} / tts ${latency.tts ?? '—'})`)
        this.update({ firstResponseMs: total, latency })
      }

      /** Watch the playback queue until it empties, then publish `listening`. */
      scheduleSettle() {
        if (this.settleTimer !== null) return
        // `Speaker.onIdle` settles the moment the last source ends; this slower
        // poll only covers a dropped end event, so it never delays the state.
        this.settleTimer = setInterval(() => {
          this.settlePlayback()
          if (this.state.phase !== 'speaking' || this.speaker === null) {
            clearInterval(this.settleTimer)
            this.settleTimer = null
          }
        }, 400)
      }

      /**
       * The assistant's own voice starts. Auto-mute steps aside for the whole
       * playback so the user can barge in; a turn/step/tool event arms it again.
       */
      enterSpeaking() {
        if (this.autoMuted) this.setAutoMuted(false)
        this.update({ phase: 'speaking' })
      }

      /**
       * Leave `speaking` once the queue has drained; idempotent and safe to
       * call from a timer, since the queue can run dry after the last promise
       * has already settled.
       */
      settlePlayback() {
        if (this.awaiting) return
        if (this.speaker?.playing) return
        if (this.state.phase === 'speaking') this.update({ phase: 'listening' })
      }

      /** Close the current utterance and send it for recognition. */
      finishUtterance() {
        if (!this.recording) return
        this.recording = false
        this.update({ recording: false })
        this.endpoint.resetUtterance()
        const frames = this.utterance
        this.utterance = []
        if (frames.length === 0) return
        const rate = this.deviceRate || 48000
        // The provisional request, if any, already covers exactly the speech in
        // this recording; its trailing silence adds nothing to recognize.
        const speculative = this.speculation
        this.speculation = null
        this.turnMarks = { endAt: Date.now() }
        // A blip at the endpoint says "captured" while recognition runs, without
        // waiting for the transcript before any feedback exists.
        this.playTick()
        void this.recognize(wavOfFrames(frames, rate), speculative)
      }

      /**
       * Transcribe one utterance and submit it to the voice session.
       * @param {string} wavBase64 - canonical base64 16 kHz WAV.
       * @param {{ promise: Promise<string> } | null} speculative - provisional
       *   transcript started during the endpoint wait, when one exists.
       */
      async recognize(wavBase64, speculative = null) {
        const generation = this.callGeneration
        const speech = this.speech()
        if (speech === null) {
          this.update({ phase: 'listening' })
          return
        }
        // Two distinct waits: recognition, then the model. Showing which one is
        // running is the difference between "it heard me" and "is it stuck?".
        this.update({ phase: 'thinking', stage: 'transcribing', sentAt: 0, waitedMs: 0 })
        this.startWaitClock()
        const marks = this.turnMarks ?? (this.turnMarks = { endAt: Date.now() })
        // Recognition does not depend on the session, so start it while the
        // session is still opening. On the first turn the session can take a
        // second (retain, create, personalAgent.call), and waiting for it
        // before the recognizer used to add that whole time to the first
        // answer. Only submitting the prompt needs the binding.
        const transcription = (async () => {
          let text = ''
          if (speculative !== null) {
            // Started while the endpoint timer was still counting down; at this
            // point it has had the whole silence window as a head start. A
            // recognizer that never answers must not leave the card in
            // `thinking` forever: the deadline falls back to a fresh request.
            text = await this.withDeadline(speculative.promise, 10000, '')
          }
          if (text === '') {
            marks.asrStart = Date.now()
            const controller = new AbortController()
            this.asrAbort = controller
            const abort = setTimeout(() => controller.abort(), 12000)
            try {
              const result = unwrap(await this.withDeadline(
                speech.transcribe({ wavBase64 }, controller.signal),
                12000,
                { value: { text: '' } },
              ))
              text = String(result?.text ?? '').trim()
            } finally {
              clearTimeout(abort)
              this.asrAbort = null
            }
          }
          marks.asrAt = Date.now()
          return text
        })()
        // A session failure returns below without awaiting this promise; do not
        // let its rejection surface as an unhandled one.
        transcription.catch(() => {})
        if (this.binding === null) {
          try {
            await this.openSessionOnce(generation)
          } catch (error) {
            if (generation !== this.callGeneration) return
            this.report('session', error)
            this.update({ phase: 'listening' })
            return
          }
          // Hanging up while the session was opening: this turn is gone.
          if (generation !== this.callGeneration) return
          if (this.binding === null) {
            this.update({ phase: 'listening' })
            return
          }
        }
        try {
          const text = await transcription
          this.asrAbort = null
          // The call ended while the recognizer was running. Updating state
          // here used to bring a hung-up card back to `listening`, which then
          // made the next start() a no-op.
          if (generation !== this.callGeneration) return
          if (text === '') {
            this.update({ phase: 'listening' })
            return
          }
          this.update({ userText: text, assistantText: '', stage: 'queued' })
          this.titleFromUtterance(text)
          // Only one utterance may claim the next turn. Two recognitions that
          // waited on the same old turn otherwise resume together, and the
          // second closes the turn the first just opened before both prompt.
          const slot = this.acquireSubmit()
          try {
            await slot.wait
            if (generation !== this.callGeneration) return
            // Speech arriving while the previous answer is still streaming must
            // not seed a second turn: the old reply would land in the new one.
            // Let the old turn settle first; while it does, `muted` keeps the
            // old tail from being spoken and its text belongs to the old turn.
            let turnWait = null
            const turnTimeout = new Promise(resolve => { turnWait = setTimeout(resolve, 8000) })
            await Promise.race([this.turnTail, turnTimeout])
            if (turnWait !== null) clearTimeout(turnWait)
            if (generation !== this.callGeneration) return
            this.closeTurn()
            this.awaiting = true
            this.muted = false
            this.replyText = ''
            this.pending = ''
            this.seenEntries = new Set()
            this.spokenSentences = 0
            this.spokenOverflow = false
            this.update({ truncated: false })
            this.turnTail = new Promise(resolve => { this.turnRelease = resolve })
            this.turnOpen = true
            const mode = this.interrupted && this.awaiting ? 'steer' : 'queue'
            this.interrupted = false
            marks.deltaAt = undefined
            marks.promptAt = Date.now()
            trace(`prompt:${mode}`)
            this.update({ stage: 'sent', sentAt: Date.now() })
            this.turnIndex += 1
            // Mute before the prompt goes out, not only when the turn/start
            // event arrives: the event feed can lag on a cold session.
            this.autoMuteOverride = false
            this.setAutoMuted(true)
            this.armFiller()
            await this.binding.session.prompt([{ type: 'text', text }], mode)
            this.armWatchdog()
          } finally {
            slot.release()
          }
        } catch (error) {
          this.asrAbort = null
          if (generation !== this.callGeneration) return
          this.stopWaitClock()
          this.awaiting = false
          this.turnOpen = false
          this.clearFiller()
          // A failed submission must not leave the next utterance waiting on a
          // turn that will never settle.
          this.closeTurn()
          this.update({ phase: 'listening', error: error instanceof Error ? error.message : String(error) })
        }
      }

      /**
       * Await a promise with a deadline, falling back instead of hanging.
       * @param {Promise<any>} promise - work to wait for.
       * @param {number} ms - deadline.
       * @param {any} fallback - value returned when the deadline wins.
       * @returns {Promise<any>} the result or the fallback.
       */
      async withDeadline(promise, ms, fallback) {
        let timer = null
        try {
          return await Promise.race([
            promise,
            new Promise(resolve => { timer = setTimeout(() => resolve(fallback), ms) }),
          ])
        } finally {
          if (timer !== null) clearTimeout(timer)
        }
      }

      /**
       * Claim the right to own the next turn.
       *
       * Utterances are recognized in parallel, but only one may reset the turn
       * state and submit after the previous answer settles.
       * @returns {{ wait: Promise<void>, release: () => void }} the slot.
       */
      acquireSubmit() {
        let release = () => {}
        const done = new Promise(resolve => { release = resolve })
        const wait = this.submitTail
        this.submitTail = done
        return { wait, release }
      }

      /** Mark the active turn finished and let a queued utterance start. */
      closeTurn() {
        this.turnOpen = false
        // A watchdog belongs to the turn that armed it; a timer left over from
        // an older turn used to fire during a later one and cut its speech.
        if (this.watchdog !== null) { clearTimeout(this.watchdog); this.watchdog = null }
        const release = this.turnRelease
        this.turnRelease = null
        if (typeof release === 'function') release()
      }

      /** Fail the current turn if the reply never arrives. */
      armWatchdog() {
        // `session.prompt()` can resolve after a fast reply has already
        // settled; arming here would leave a timer that fires into a later,
        // unrelated turn.
        if (!this.awaiting) return
        if (this.watchdog !== null) clearTimeout(this.watchdog)
        this.watchdog = setTimeout(() => {
          // `awaiting` is already false once the reply has been spoken; a
          // synthesizer that stalls while audio is queued would otherwise leave
          // the call stuck on "speaking" forever.
          this.awaiting = false
          this.closeTurn()
          this.cutSpeech()
          this.update({ phase: 'listening', error: t('回复超时', 'Reply timed out') })
        }, 120000)
      }

      /**
       * Human activity label for a tool call, so a long task never looks frozen.
       * @param {string} name - tool name.
       * @param {string} [rawArguments] - serialized arguments.
       * @returns {string} short Chinese activity label.
       */
      activityFromTool(name, rawArguments) {
        let args = null
        try { args = rawArguments ? JSON.parse(rawArguments) : null } catch { args = null }
        const path = String(args?.file_path ?? args?.path ?? '')
        const file = path === '' ? '' : path.split('/').pop()
        const labels = {
          write: '正在写文件',
          edit: '正在改文件',
          read: '正在读文件',
          bash: '正在执行命令',
          shell: '正在执行命令',
          grep: '正在查找内容',
          glob: '正在查找文件',
          job_output: '正在等任务结果',
          job_kill: '正在停止任务',
          subagent: '正在等子代理',
          wait_agent: '正在等子代理',
          send_message: '正在联系代理',
          ask_user_question: '正在等你回答',
          preview_page: '正在预览页面',
          look_design: '正在检查页面',
          check_design: '正在检查页面',
          read_image: '正在看图',
          todo_write: '正在整理步骤',
        }
        const label = labels[name] ?? '正在处理'
        const text = file === '' ? label : `${label} ${file}`
        return Array.from(text).length > 26 ? `${Array.from(text).slice(0, 26).join('')}…` : text
      }

      /** Remember what the agent is doing while it runs tools. */
      noteToolCall(data) {
        if (!this.awaiting) return
        const activity = this.activityFromTool(String(data?.name ?? ''), data?.arguments)
        this.update({ activity })
      }

      /** Start or refresh the "agent is working" indicator. */
      touchAgent() {
        if (this.agentActive) return
        this.agentActive = true
        this.agentSince = Date.now()
        this.agentClock = setInterval(() => {
          this.update({ agentMs: Date.now() - this.agentSince })
        }, 500)
        this.update({ agentActive: true, agentMs: 0 })
        this.setAutoMuted(true)
      }

      /** Stop the agent-working indicator and its clock. */
      endAgentWork() {
        if (this.agentClock !== null) { clearInterval(this.agentClock); this.agentClock = null }
        if (!this.agentActive) return
        this.agentActive = false
        this.autoMuteOverride = false
        this.setAutoMuted(false)
        this.update({ agentActive: false, agentMs: 0 })
      }

      /**
       * Track turn/tool events even when this client is not awaiting its own
       * reply: a message typed in the main chat also starts a turn in the same
       * Session, and the call card must show that work instead of a stale
       * "speaking" label.
       * @param {readonly object[]} entries - event-window entries.
       */
      trackAgentEvents(entries) {
        for (const entry of entries ?? []) {
          const event = entry?.event
          if (!event?.type) continue
          const key = entryKey(entry)
          if (this.seenAgentEvents.has(key)) continue
          this.seenAgentEvents.add(key)
          if (event.type === 'turn/start' || event.type === 'step/start') {
            this.touchAgent()
            // A step that follows an answered question must mute again; the
            // agent is already active, so touchAgent() alone would not.
            this.setAutoMuted(true)
          } else if (event.type === 'tool/call') {
            this.touchAgent()
            const toolName = String(event.data?.name ?? '')
            if (toolName === 'ask_user_question') {
              this.setAutoMuted(false)
              this.update({ activity: t('正在等你回答', 'Waiting for your answer') })
            } else {
              this.update({ activity: this.activityFromTool(toolName, event.data?.arguments) })
            }
          } else if (event.type === 'turn/end' || event.type === 'turn/failed') {
            this.endAgentWork()
            this.update({ activity: '' })
          }
        }
      }

      /** Fold one event-window publication into speakable text. */
      onEventWindow() {
        if (this.binding === null) return
        const snapshot = this.binding.eventSource.getSnapshot()
        const change = snapshot.change
        if (!change) return
        this.trackAgentEvents(change.entries ?? (change.entry ? [change.entry] : []))
        // The same entries can be replayed as `append` and again once the
        // attempt settles; remember what was folded so a reply never doubles.
        const fold = (entries, settled) => {
          if (!this.awaiting) return
          const fresh = (entries ?? []).filter(entry => {
            const id = entryKey(entry)
            if (this.seenEntries.has(id)) return false
            this.seenEntries.add(id)
            return true
          })
          this.consume(fresh, settled)
        }
        if (change.kind === 'append') fold(change.entries, false)
        else if (change.kind === 'settle-assistant') fold(change.entry ? [change.entry] : [], true)
        else if (change.kind === 'replace') fold(change.entries, false)
      }

      /**
       * Read assistant text out of newly arrived entries.
       * @param {readonly object[]} entries - event-window entries.
       * @param {boolean} settled - whether a durable settlement supersedes deltas.
       */
      consume(entries, settled) {
        if (!this.awaiting) return
        for (const entry of entries ?? []) {
          if (entry.type === 'transient') {
            const chunk = entry.event?.data?.chunk
            if (!chunk || chunk.type !== 'text-delta') continue
            this.appendReply(chunk.text, false)
            continue
          }
          const event = entry.event
          if (!event) continue
          if (event.type === 'tool/call') {
            this.noteToolCall(event.data)
            continue
          }
          if (event.type === 'tool/result') continue
          if (event.type === 'assistant/message') {
            // A window may replay past assistant messages when it is replaced.
            // Only the message of the turn we are waiting for may become speech.
            if (this.replyText.trim() === '') {
              const text = assistantTextOf(event)
              if (text) this.appendReply(text, true)
            }
            this.flushReply()
            this.awaiting = false
            this.closeTurn()
            this.stopWaitClock()
            if (this.watchdog !== null) { clearTimeout(this.watchdog); this.watchdog = null }
            this.setAutoMuted(false)
            this.update({ phase: this.speaker?.playing ? 'speaking' : 'listening', activity: '' })
          } else if (event.type === 'turn/end' || event.type === 'turn/failed') {
            this.flushReply()
            this.update({ activity: '' })
          }
        }
        if (settled && this.speaker?.playing) this.enterSpeaking()
      }

      /**
       * Append streamed text and queue finished sentences for speech.
       * @param {string} text - new text.
       * @param {boolean} flush - treat the text as complete.
       */
      appendReply(text, flush) {
        if (String(text).trim() !== '') this.clearFiller()
        if (!text) return
        if (
          this.turnMarks !== null
          && this.turnMarks.promptAt !== undefined
          && this.turnMarks.deltaAt === undefined
        ) {
          this.turnMarks.deltaAt = Date.now()
        }
        this.replyText += text
        this.pending += text
        this.update({ assistantText: this.replyText })
        this.flushSentences(flush)
      }

      /** Drain every complete sentence from the pending buffer. */
      flushSentences(flush) {
        const settings = this.settings ?? loadSettings()
        const maxChars = Number(settings.maxChars ?? this.catalog?.maxTextLength ?? DEFAULT_MAX_TEXT)
        // The reply's first piece may start on a clause so speech begins sooner;
        // every later piece still waits for a full stop.
        const eager = this.spokenSentences === 0 ? Number(settings.firstChunkChars ?? 0) : 0
        const { sentences, rest } = splitSentences(this.pending, flush, maxChars, eager)
        this.pending = rest
        // 0 means "read the whole reply"; a positive cap is an opt-in limit for
        // callers who would rather stop after a few sentences.
        const cap = Number(settings.maxSpokenSentences ?? 0)
        const budget = cap > 0 ? cap : Infinity
        for (const sentence of sentences) {
          const clean = speakableSentence(sentence)
          if (clean === '') continue
          // A barge-in abandoned this answer: the text stays on screen but its
          // remaining sentences must not be voiced.
          if (this.muted) continue
          // A phone call should not read an essay aloud: once the spoken budget
          // is spent the rest stays visible in the panel but is not spoken.
          if (this.spokenSentences >= budget) {
            if (!this.spokenOverflow) {
              this.spokenOverflow = true
              this.update({ truncated: true })
            }
            continue
          }
          this.spokenSentences += 1
          void this.speak(clean, 'answer')
        }
      }

      /** Speak whatever is left, then mark the turn idle. */
      flushReply() {
        this.flushSentences(true)
        this.awaiting = false
        this.stopWaitClock()
        if (this.watchdog !== null) { clearTimeout(this.watchdog); this.watchdog = null }
        if (!this.speaker?.playing) this.update({ phase: 'listening' })
      }

      /**
       * Queue one sentence for synthesis and playback.
       * @param {string} text - sentence to speak.
       * @param {'answer'|'filler'} [kind] - answer audio updates the latency
       *   readout; filler audio does not.
       * @returns {Promise<void>} resolves when this sentence played or was cut.
       */
      speak(text, kind = 'answer') { return speakSentence(this, text, kind) }

      /**
       * Wake whoever waits on one job: the player, or the producer idle slot.
       * @param {object} job - queued sentence.
       */
      wakeJob(job) { wakeQueuedJob(job) }

      /**
       * Wait for the next chunk of one job or for its completion.
       * @param {object} job - queued sentence.
       * @param {number} consumed - chunks of this job already played.
       * @returns {Promise<void>} resolved when more audio or completion is known.
       */
      nextChunk(job, consumed) { return nextSpeechChunk(job, consumed) }

      /** Start synthesis for the jobs close enough to playback to matter. */
      pumpSpeech() { pumpSpeechQueue(this) }

      /**
       * Start the synthesis request for one job.
       * @param {object} job - queued sentence.
       */
      startJob(job) { startSynthesisJob(this, job) }

      /** Play queued jobs in submit order while their producers run in parallel. */
      playJobs() { return playSpeechJobs(this) }

      /**
       * Change playback volume and persist it.
       * @param {number} volume - 0 through 1.
       */
      setVolume(volume) {
        const clamped = Math.max(0, Math.min(1, volume))
        this.unmutedVolume = clamped
        if (this.speaker !== null && !this.speakerMuted) this.speaker.volume = clamped
        this.settings = saveSettings({ volume: clamped })
        this.update({})
      }

      /**
       * Mute or unmute the local microphone.
       *
       * Muting drops any partially captured utterance rather than submitting
       * half of it later; frames arriving while muted are ignored entirely.
       * @param {boolean} muted - whether input should be discarded.
       */
      setMicMuted(muted) {
        const next = Boolean(muted)
        if (next === this.micMuted) return
        this.micMuted = next
        if (next) {
          this.dropSpeculation('mic-muted')
          this.recording = false
          this.utterance = []
          this.preroll = []
          this.endpoint.resetUtterance()
          this.update({ micMuted: true, recording: false, level: 0 })
        } else {
          this.update({ micMuted: false })
        }
      }

      /** Whether microphone frames are currently discarded for any reason. */
      micIsMuted() {
        return this.micMuted === true || this.autoMuted === true
      }

      /**
       * Temporary auto-mute while the agent works.
       *
       * A user who explicitly opens the mic during auto-mute wins for the rest
       * of that turn; the next turn arms auto-mute again.
       * @param {boolean} muted - desired automatic state.
       */
      setAutoMuted(muted) {
        const wanted = Boolean(muted) && this.autoMuteOverride !== true && this.settings?.autoMuteWhileThinking !== false
        // While the assistant's own voice plays the microphone stays open so
        // the user can barge in; the next turn/step/tool event arms it again.
        const next = wanted && this.state.phase !== 'speaking'
        if (next === this.autoMuted) return
        this.autoMuted = next
        if (next) {
          this.dropSpeculation('auto-muted')
          this.recording = false
          this.utterance = []
          this.preroll = []
          this.endpoint.resetUtterance()
          this.update({ autoMuted: true, recording: false, level: 0 })
        } else {
          this.update({ autoMuted: false })
        }
      }

      /**
       * One-click toggle used by the mic control: opening during auto-mute also
       * overrides auto-mute for this turn.
       */
      toggleMicMute() {
        if (this.micIsMuted()) {
          this.autoMuteOverride = true
          this.micMuted = false
          this.autoMuted = false
          this.dropSpeculation('mic-unmuted')
          this.update({ micMuted: false, autoMuted: false })
          return
        }
        this.autoMuteOverride = false
        this.setMicMuted(true)
      }

      /**
       * One-click toggle for the playback control: mute or unmute the reply
       * without losing the saved volume.
       */
      toggleSpeakerMute() {
        this.setSpeakerMuted(!this.speakerMuted)
      }

      /**
       * Mute the assistant's playback without losing the saved volume.
       * @param {boolean} muted - whether playback should be silent.
       */
      setSpeakerMuted(muted) {
        const next = Boolean(muted)
        if (next === this.speakerMuted) return
        this.speakerMuted = next
        if (this.speaker !== null) {
          if (next) {
            this.unmutedVolume = this.speaker.volume
            this.speaker.volume = 0
          } else {
            this.speaker.volume = this.unmutedVolume || 1
          }
        }
        if (next) this.speaker?.stop()
        this.update({ speakerMuted: next })
      }
    }

    /**
     * Extract plain assistant text from a durable `assistant/message` event.
     * @param {object} event - durable session event.
     * @returns {string} concatenated text blocks.
     */
    function assistantTextOf(event) {
      const content = event?.data?.content ?? event?.data?.message?.content
      if (!Array.isArray(content)) return ''
      let text = ''
      for (const block of content) {
        if (block && block.type === 'text' && typeof block.text === 'string') text += block.text
      }
      return text
    }

    // -------------------------------------------------------------------- dock

    return {
      /**
       * Static declaration: the dynamic client runner activates a plugin only
       * from this exported list, and a plain function's properties are not
       * read. `remote.voiceSpeech` is declared so the runner lets this plugin
       * read the namespace; it only resolves once the Host has the speech
       * package at the profile root, which is why voice-call's nested copy had
       * to be hoisted.
       */
      inject: [...CLIENT_INJECT],
      /**
       * Register the dock and the settings section.
       * @param {any} ctx - client plugin context with every declared service.
       */
      apply(ctx) {
        trace('apply:start')
        // Two kinds of call, one microphone.
        //
        // - The global channel is the 语音频道 hotline: the sidebar entry, the
        //   shortcut and the floating window drive it, and every call opens a
        //   fresh timestamped Session inside the 语音频道 folder.
        // - A conversation channel binds to one existing Session, so the
        //   conversation you phone in from is the one that answers and its
        //   transcript is that Session's own history. It is created on demand
        //   and reused for the whole life of the page.
        //
        // Only one of them can be live at a time because there is one
        // microphone; `dial` enforces that and points a second call at the
        // call already running.
        const channels = new Map()
        const globalChannel = new VoiceChannel(ctx)
        if (globalThis.localStorage?.getItem(STORAGE.debug) === '1') {
          globalThis.__vgChannel = globalChannel
        }
        /** @returns {VoiceChannel} the channel bound to one conversation. */
        const channelFor = sessionId => {
          if (typeof sessionId !== 'string' || sessionId === '') return globalChannel
          let own = channels.get(sessionId)
          if (own === undefined) {
            own = new VoiceChannel(ctx)
            channels.set(sessionId, own)
          }
          return own
        }
        /**
         * The call that is actually running, whichever kind it is.
         * @returns {VoiceChannel|null} the live channel, or null when idle.
         */
        const liveChannel = () => {
          if (globalChannel.getSnapshot().phase !== 'idle') return globalChannel
          for (const own of channels.values()) {
            if (own.getSnapshot().phase !== 'idle') return own
          }
          return null
        }
        /**
         * Dial one channel, refusing to steal a microphone that is in use.
         * @param {VoiceChannel} target - channel to start.
         * @param {{selfSessionId?: string}} options - forwarded to start().
         * @returns {Promise<void>} resolves once the attempt settles.
         */
        const dial = async (target, options = {}) => {
          const running = liveChannel()
          if (running !== null && running !== target) {
            // Report the refusal where the user is looking instead of silently
            // doing nothing: a second call cannot share one microphone.
            target.update({
              phase: 'error',
              error: t(
                '正在另一通通话中，先挂断那一通再拨号',
                'Another call is in progress; hang it up first',
              ),
            })
            return
          }
          await target.start(options)
        }
        if (globalThis.localStorage?.getItem(STORAGE.debug) === '1') {
          globalThis.__vgChannels = channels
          globalThis.__vgDial = dial
        }
        ctx.effect(() => installStyles(), `${LOG_TAG}: styles`)
        ctx.effect(() => attachDock(ctx, globalChannel, { dial }, { matchesHotkey }), `${LOG_TAG}: call window`)
        const SidebarEntry = makeSidebarEntry(globalChannel, { dial })
        // The composer phone button, the place the retired voice-call plugin
        // used to put its call control. `conversation.input.activity` is a
        // single-value slot that the experimental voice-input plugin can also
        // claim, and a lost race rejects the registration. Contain that on a
        // throwaway context so a conflict only costs the button (the sidebar
        // entry and the shortcut stay), and defer it a tick so a mic that
        // registers during its own mount keeps priority.
        // No fallback channel: a seat without an injected conversation channel
        // (e.g. rendered before the session scope binds) shows an idle button
        // rather than mirroring the unrelated global hotline.
        const ComposerEntry = makeComposerEntry(() => null)
        // The seat only exists once the Conversation has declared it, which
        // happens after this plugin applies (the declaration lives in the
        // `conversation.composer.bar` owner). Retry until it is declared: the
        // registry throws "is not declared" until then, and a slot registration
        // cannot be queued ahead of its declaration.
        let composerDispose = null
        let composerAttempts = 0
        const mountComposerEntry = () => {
          if (composerDispose !== null) return true
          try {
            composerDispose = ctx.slots.register({
              name: SLOTS.composer,
              id: 'voice-global',
              order: 120,
              // The seat is session-scoped: the renderer calls this factory
              // once per rendered conversation with that conversation's id, and
              // it is what makes the call belong here instead of 语音频道.
              inject: sessionId => {
                const channel = channelFor(sessionId)
                return {
                  channel,
                  startCall: () => dial(channel, { selfSessionId: sessionId }),
                }
              },
            }, ComposerEntry)
            return true
          } catch (error) {
            composerAttempts += 1
            const message = String(error?.message ?? error)
            if (composerAttempts <= 1) trace(`composer:wait ${message.slice(0, 100)}`)
            // A duplicate at the same priority is final: someone else owns the
            // seat. "Not declared" is the transient case worth retrying.
            if (!/is not declared/i.test(message)) {
              console.warn('[voice-global] composer entry not mounted:', message.slice(0, 140))
            }
            return false
          }
        }
        // Retry on the slot declaration, plus a bounded timer as a fallback for
        // registries that publish no declaration signal this context can see.
        ctx.effect(() => {
          const stop = ctx.slots.inject(SLOTS.composer, () => {
            if (mountComposerEntry()) return () => {}
            return () => {}
          })
          const timer = setInterval(() => {
            if (mountComposerEntry() || composerAttempts > 40) clearInterval(timer)
          }, 250)
          return () => {
            clearInterval(timer)
            try { stop?.() } catch { /* already stopped */ }
            try { composerDispose?.() } catch { /* already disposed */ }
            composerDispose = null
          }
        }, `${LOG_TAG}: composer entry`)
        mountComposerEntry()
        let sidebarRegistered = false
        const entryTimer = setTimeout(() => {
          if (sidebarRegistered) return
          trace('sidebar:missing')
          bus.emit(BUS.entryFailed)
        }, 2500)
        const reportEntryFailure = error => {
          clearTimeout(entryTimer)
          trace(`sidebar:failed ${String(error?.message ?? error).slice(0, 80)}`)
          bus.emit(BUS.entryFailed)
        }
        try {
          ctx.slots.inject(SLOTS.sidebar, () => {
            try {
              const dispose = ctx.slots.register({
                name: SLOTS.sidebar,
                id: 'voice-global',
                order: 120,
              }, SidebarEntry)
              sidebarRegistered = true
              clearTimeout(entryTimer)
              return dispose
            } catch (error) {
              reportEntryFailure(error)
              return () => {}
            }
          })
        } catch (error) {
          reportEntryFailure(error)
        }
        // Speech is awaited separately: making it a hard dependency meant the
        // whole plugin (and its dock) disappeared whenever the namespace had
        // not been mounted yet, which is a cold-start race.
        for (const attach of [
          ['remote.voiceSpeech', speechHolder, 'speech'],
          ['remote.personalAgent', personalHolder, 'personal'],
        ]) {
          const [namespace, holder, label] = attach
          try {
            ctx.inject?.([namespace], inner => {
              holder.service = namespace === 'remote.voiceSpeech' ? inner.remote.voiceSpeech : inner.remote.personalAgent
              trace(`${label}:attached`)
              return () => { holder.service = null }
            })
          } catch (error) {
            trace(`${label}:pending ${String(error?.message ?? error).slice(0, 60)}`)
          }
        }
        const SettingsPage = makeSettingsPage(ctx)
        ctx.slots.inject(SLOTS.settings, () => ctx.slots.register({
          name: SLOTS.settings,
          id: 'voice-global',
          order: 30,
          label: () => 'dsh-voice-global',
        }, SettingsPage))
      },

      // The browser bundle loader ignores unknown exports; the offline harness
      // sets `globalThis.__VG_TEST__` before loading this module so the pipeline
      // can be driven without a real microphone or speech provider.
      ...(globalThis.__VG_TEST__ === true
        ? {
          __test__: {
            VoiceChannel,
            Speaker,
            attachDock,
            installStyles,
            makeSidebarEntry,
            makeComposerEntry,
            makeSettingsPage,
            splitSentences,
            speakable,
            speakableSentence,
            wavOfFrames,
            audioCache,
            audioRuntime,
          },
        }
        : {}),
    }
  },
})
