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
  onAudioScheduled as onAudioScheduledIn,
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
import { createErrorCard, statusFor } from './ui/dock/error-card.js'
import { attachVoiceRemotes, mountVoiceRemotes, REMOTE_CONTRIBUTIONS } from './ui/remotes.js'
import { describeFailure } from './shared/errors.js'
import { createSidebarEntry } from './ui/sidebar.js'
import { createComposerEntry, composerStatusOf } from './ui/composer.js'
import { createSettingsPage } from './ui/settings/page.js'
import { createSpeechCard } from './ui/settings/cards/speech.js'
import { createParamsCard } from './ui/settings/cards/params.js'
import { createVadCard } from './ui/settings/cards/vad.js'
import { createDeviceCard } from './ui/settings/cards/device.js'
import { createAdvancedCard } from './ui/settings/cards/advanced.js'
import { IDLE_SNAPSHOT } from './shared/channel-state.js'
import { createGeneration } from './session/generation.js'
import {
  start as startIn,
  report as reportIn,
} from './session/lifecycle.js'
import {
  armFiller as armFillerIn,
  clearFiller as clearFillerIn,
  fillerPhrases as fillerPhrasesIn,
  fillerText as fillerTextIn,
  pickFillerPhrase as pickFillerPhraseIn,
  primePhrase as primePhraseIn,
} from './speech/filler.js'
import {
  appendReply as appendReplyIn,
  armWatchdog as armWatchdogIn,
  activityFromTool as activityFromToolIn,
  acquireSubmit as acquireSubmitIn,
  closePresence as closePresenceIn,
  closeTurn as closeTurnIn,
  consume as consumeIn,
  endAgentWork as endAgentWorkIn,
  enterSpeaking as enterSpeakingIn,
  flushReply as flushReplyIn,
  flushSentences as flushSentencesIn,
  markFirstAudio as markFirstAudioIn,
  settlePlayback as settlePlaybackIn,
  noteToolCall as noteToolCallIn,
  onEventWindow as onEventWindowIn,
  openPresence as openPresenceIn,
  scheduleSettle as scheduleSettleIn,
  startCallClock as startCallClockIn,
  startWaitClock as startWaitClockIn,
  stopCallClock as stopCallClockIn,
  stopWaitClock as stopWaitClockIn,
  touchAgent as touchAgentIn,
  trackAgentEvents as trackAgentEventsIn,
  withDeadline as withDeadlineIn,
} from './session/presence.js'
import {
  maybeSpeculate as maybeSpeculateIn,
  dropSpeculation as dropSpeculationIn,
  recognize as recognizeIn,
} from './speech/asr.js'
import {
  beginUtterance as beginUtteranceIn,
  cutSpeech as cutSpeechIn,
  finishUtterance as finishUtteranceIn,
  onFrame as onFrameIn,
  openMicrophone as openMicrophoneIn,
  playTick as playTickIn,
  waitForSpeech as waitForSpeechIn,
} from './audio/capture.js'
import {
  phraseKey as phraseKeyIn,
  remoteSummary as remoteSummaryIn,
  synthesisRequest as synthesisRequestIn,
  voiceKey as voiceKeyIn,
  voicePreference as voicePreferenceIn,
} from './speech/voice.js'
import {
  attachSession as attachSessionIn,
  openSession as openSessionIn,
  openSessionOnce as openSessionOnceIn,
  resolveVoiceWorkspace as resolveWorkspaceIn,
  sessionTitleForNow as sessionTitleOf,
  stop as stopCall,
  titleFromUtterance as titleFrom,
  titleStamp as titleStampOf,
  topicFromUtterance as topicOf,
} from './session/lifecycle.js'
import { personalHolder, remoteService, speechHolder, unwrap } from './shared/remote.js'

window.__ModuleLoader__.load({
  id: 'dsh-voice-global',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    /** Typed wrapper over the four C6 window events. */
    const bus = appBus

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
    const makeSettingsPage = (ctx, callObserver) => createSettingsPage({
      h,
      React,
      speechOf: () => speechHolder.service,
      callObserver,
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
          stage: '',
          waitedMs: 0,
          activity: '',
          autoMuted: false,
          agentActive: false,
          agentMs: 0,
          micMuted: false,
          speakerMuted: false,
          speakingKind: '',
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
        /** Incremented whenever queued speech must be abandoned. */
        this.speakGeneration = 0
        /** Queued synthesis jobs, already started in parallel, played in order. */
        this.jobs = []
        /** Whether the ordered playback loop is running. */
        this.playerRunning = false
        /** TTS failure already reported for this turn (first one wins). */
        this.ttsFailureReported = false
        /** Set while the abandoned answer must stay silent after a barge-in. */
        this.muted = false
        /** Provisional transcript started while the endpoint timer still runs. */
        this.speculation = null
        /** Speculative requests already spent on the current utterance. */
        this.speculationCount = 0
        /** In-flight session open, shared by call start and the first utterance. */
        this.sessionPromise = null
        /** Call identity; bumped by start and stop so late work can bail out. */
        this.generation = createGeneration()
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
        if (this.state === undefined) {
          this.state = {
            phase: 'idle',
            level: 0,
            userText: '',
            assistantText: '',
            error: null,
            sessionId: null,
          }
        }
        return { ...this.state, recording: this.recording }
      }

      /**
       * Publish a partial state update.
       * @param {object} patch - fields to replace.
       */
      update(patch) {
        // `recording` has one home (the channel field); patches keep working
        // for callers that used to write it through the snapshot.
        if ('recording' in patch) {
          this.recording = patch.recording
          const { recording, ...rest } = patch
          this.state = { ...this.state, ...rest }
        } else {
          this.state = { ...this.state, ...patch }
        }
        for (const listener of this.listeners) listener()
      }

      /** @returns {Promise<void>} resolves once the binding is installed. */
      async openSession(token = this.generation.currentToken()) {
        return openSessionIn(this, typeof token === 'number' ? this.generation.tokenOf(token) : token)
      }

      /** @param {object} token - call identity captured at start. */
      openSessionOnce(token = this.generation.currentToken()) {
        return openSessionOnceIn(this, typeof token === 'number' ? this.generation.tokenOf(token) : token)
      }

      /**
       * Bind the call to one Session.
       * @param {string} id - Session id.
       * @param {object} token - call identity.
       * @param {boolean} [rename] - retitle the Session.
       * @returns {Promise<void>} resolves once bound.
       */
      async attachSession(id, token, rename = false) { return attachSessionIn(this, id, token, rename) }

      /** @returns {Promise<string | null>} the voice workspace id. */
      async resolveVoiceWorkspace() { return resolveWorkspaceIn(this) }

      /** @returns {string} time prefix for a Session title. */
      titleStamp() { return titleStampOf(this) }

      /**
       * @param {string} [summary] - short topic.
       * @returns {string} Session title.
       */
      sessionTitleForNow(summary = '') { return sessionTitleOf(this, summary) }

      /**
       * @param {string} text - first utterance.
       * @returns {string} short topic.
       */
      topicFromUtterance(text) { return topicOf(this, text) }

      /** @param {string} text - first utterance. */
      titleFromUtterance(text) { titleFrom(this, text) }

      /**
       * End the call and release every resource.
       * @param {boolean} keepState - keep the current labels instead of resetting.
       * @param {boolean} [keepSession] - keep the Session binding.
       * @returns {Promise<void>} resolves once released.
       */
      async stop(keepState, keepSession) { return stopCall(this, keepState, keepSession) }

      /** @see splitSentences in the entry scope (frozen harness extracts it). */
      splitSentences(buffer, flush, maxChars, eager = 0) { return splitSentences(buffer, flush, maxChars, eager) }

      /** @see speakableSentence in the entry scope. */
      speakableSentence(text) { return speakableSentence(text) }

      /** @see entryKey in the entry scope. */
      entryKey(entry) { return entryKey(entry) }

      /** @see assistantTextOf in the entry scope. */
      assistantTextOf(event) { return assistantTextOf(event) }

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
      voicePreference(...args) { return voicePreferenceIn(this, ...args) }
      remoteSummary(...args) { return remoteSummaryIn(this, ...args) }
      voiceKey(...args) { return voiceKeyIn(this, ...args) }
      phraseKey(...args) { return phraseKeyIn(this, ...args) }
      synthesisRequest(...args) { return synthesisRequestIn(this, ...args) }
      primePhrase(...args) { return primePhraseIn(this, ...args) }
      fillerPhrases(...args) { return fillerPhrasesIn(this, ...args) }
      pickFillerPhrase(...args) { return pickFillerPhraseIn(this, ...args) }
      fillerText(...args) { return fillerTextIn(this, ...args) }
      armFiller(...args) { return armFillerIn(this, ...args) }
      clearFiller(...args) { return clearFillerIn(this, ...args) }
      startWaitClock(...args) { return startWaitClockIn(this, ...args) }
      stopWaitClock(...args) { return stopWaitClockIn(this, ...args) }
      playTick(...args) { return playTickIn(this, ...args) }
      waitForSpeech(...args) { return waitForSpeechIn(this, ...args) }
      openPresence(...args) { return openPresenceIn(this, ...args) }
      closePresence(...args) { return closePresenceIn(this, ...args) }
      cutSpeech(...args) { return cutSpeechIn(this, ...args) }
      startCallClock(...args) { return startCallClockIn(this, ...args) }
      stopCallClock(...args) { return stopCallClockIn(this, ...args) }
      async start(options = {}) { return startIn(this, options) }
      report(stage, error) { return reportIn(this, stage, error) }
      openMicrophone(...args) { return openMicrophoneIn(this, ...args) }
      onFrame(...args) { return onFrameIn(this, ...args) }
      beginUtterance(...args) { return beginUtteranceIn(this, ...args) }
      maybeSpeculate(...args) { return maybeSpeculateIn(this, ...args) }
      dropSpeculation(...args) { return dropSpeculationIn(this, ...args) }
      markFirstAudio(...args) { return markFirstAudioIn(this, ...args) }
      scheduleSettle(...args) { return scheduleSettleIn(this, ...args) }
      enterSpeaking(...args) { return enterSpeakingIn(this, ...args) }
      onAudioScheduled(...args) { return onAudioScheduledIn(this, ...args) }
      settlePlayback(...args) { return settlePlaybackIn(this, ...args) }
      finishUtterance(...args) { return finishUtteranceIn(this, ...args) }
      recognize(...args) { return recognizeIn(this, ...args) }
      withDeadline(...args) { return withDeadlineIn(this, ...args) }
      acquireSubmit(...args) { return acquireSubmitIn(this, ...args) }
      closeTurn(...args) { return closeTurnIn(this, ...args) }
      armWatchdog(...args) { return armWatchdogIn(this, ...args) }
      activityFromTool(...args) { return activityFromToolIn(this, ...args) }
      noteToolCall(...args) { return noteToolCallIn(this, ...args) }
      touchAgent(...args) { return touchAgentIn(this, ...args) }
      endAgentWork(...args) { return endAgentWorkIn(this, ...args) }
      trackAgentEvents(...args) { return trackAgentEventsIn(this, ...args) }
      onEventWindow(...args) { return onEventWindowIn(this, ...args) }
      consume(...args) { return consumeIn(this, ...args) }
      appendReply(...args) { return appendReplyIn(this, ...args) }
      flushSentences(...args) { return flushSentencesIn(this, ...args) }
      flushReply(...args) { return flushReplyIn(this, ...args) }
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
        const callSubscribers = new Set()
        let callActiveSeen = false
        const publishCallChange = () => {
          const active = liveChannel() !== null
          if (active === callActiveSeen) return
          callActiveSeen = active
          for (const listener of [...callSubscribers]) {
            try { listener(active) } catch { /* one preview card must not break another */ }
          }
        }
        const watchCallChannel = channel => channel.subscribe(publishCallChange)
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
            watchCallChannel(own)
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
        watchCallChannel(globalChannel)
        callActiveSeen = liveChannel() !== null
        /**
         * Read-only call state for the settings preview: true when any call
         * channel is non-idle (including an un-dismissed error).
         */
        const callObserver = {
          isActive: () => liveChannel() !== null,
          subscribe(listener) {
            callSubscribers.add(listener)
            if (callSubscribers.size === 1) callActiveSeen = liveChannel() !== null
            return () => { callSubscribers.delete(listener) }
          },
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
        // The remotes themselves are mounted from here before they are
        // awaited: the Host's client module graph only loads this package's
        // client, so the speech stack's own client mount never arrived. The
        // mount lives in a plugin effect, so a dispose or reload releases the
        // remotes and the next enable mounts a fresh pair.
        attachVoiceRemotes(ctx)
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
        const SettingsPage = makeSettingsPage(ctx, callObserver)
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
            createErrorCard,
            statusFor,
            composerStatusOf,
            describeFailure,
            mountVoiceRemotes,
            attachVoiceRemotes,
            REMOTE_CONTRIBUTIONS,
            // Full card factories for tests: the standalone settings page renders them.
            cardComponents: {
              speech: context => createSpeechCard({ h, React, ctx: context, remoteService, speechOf: () => speechHolder.service }),
              params: () => createParamsCard({ h }),
              vad: () => createVadCard({ h }),
              device: () => createDeviceCard({ h }),
              advanced: () => createAdvancedCard({ h }),
            },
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
