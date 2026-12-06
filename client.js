/**
 * Browser half of dsh-voice-global.
 *
 * A frame-level floating dock that owns a *dedicated* voice session, so a
 * conversation can start from any screen without touching the session the user
 * is working in. Speech recognition and synthesis come from the speech plugin
 * that is already mounted in the profile (`ctx.remote.voiceSpeech`).
 */
window.__ModuleLoader__.load({
  id: 'dsh-voice-global',
  factory(require) {
    const React = require('react')
    const h = React.createElement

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

    /** Workspace that groups the voice conversations in the sidebar. */
    const VOICE_WORKSPACE_TITLE = '语音频道'
    /** Window position/minimized state, remembered between page loads. */
    const WINDOW_KEY = 'dsh.voice-global.window'
    /** Where the call preferences are remembered between page loads. */
    const SETTINGS_KEY = 'dsh.voice-global.settings'
    /**
     * Call preferences owned by this plugin. Defaults mirror the speech plugin's
     * shipped values, so an untouched install behaves exactly like the profile
     * it was installed into; the page lets each of them be overridden.
     */
    const DEFAULT_SETTINGS = {
      hotkey: 'Alt+V',
      sessionTitle: '语音频道',
      volume: 1,
      // Short enough to feel responsive, long enough not to cut a hesitation.
      silenceMs: 400,
      threshold: 0.012,
      minSpeechMs: 200,
      maxUtteranceMs: 14000,
      maxChars: 600,
      // A voice reply can start on its first clause instead of its first full
      // stop. The comma cut usually sends the first synthesis request a second
      // earlier, which is most of the delay a listener notices. 0 waits for the
      // punctuation, the old behaviour.
      firstChunkChars: 10,
      // While the end-of-speech timer is still running, recognition can already
      // be asked to transcribe the audio captured so far. If speaking resumes
      // the guess is thrown away; if it does not, the transcript is ready by the
      // time the utterance closes. 0 disables the speculative request.
      prefillSilenceMs: 250,
      // A slow model gets a short spoken placeholder after this long. The clip
      // is synthesized at call start and cached, so the filler itself adds no
      // delay to first sound. It is deliberately rarer than the old 1.5 s:
      // hearing the same acknowledgement every turn felt mechanical. 0 disables.
      fillerDelayMs: 2800,
      // While the agent is thinking or running tools, drop microphone frames so
      // a side conversation cannot interrupt the turn. The mic reopens when the
      // turn ends or when the agent explicitly asks the user something.
      autoMuteWhileThinking: true,
      // night | paper | auto (follow the Host theme when it exposes one).
      skin: 'night',
      maxSpokenSentences: 2,
      inputDevice: '',
      // Empty: the voice session uses the normal agent, and the Host's own call
      // prompt (opened through personalAgent.call) supplies the spoken style.
      agentPreset: '',
      /** TTS voice overrides; empty means "use whatever the speech plugin saved". */
      speaker: '',
      speechRate: 0,
      pitch: 0,
      style: 'natural',
    }

    /**
     * Read the saved call preferences.
     * @returns {object} settings merged over the defaults.
     */
    function loadSettings() {
      try {
        const stored = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}')
        return { ...DEFAULT_SETTINGS, ...(stored && typeof stored === 'object' ? stored : {}) }
      } catch {
        return { ...DEFAULT_SETTINGS }
      }
    }

    /**
     * Persist a partial settings change.
     * @param {object} patch - fields to replace.
     * @returns {object} the merged settings.
     */
    function saveSettings(patch) {
      const next = { ...loadSettings(), ...patch }
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(next))
      return next
    }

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
    /** Preferred UI language; the dock is a single short label per state. */
    const ZH = typeof navigator !== 'undefined' && /^zh/i.test(navigator.language || '')
    const t = (zh, en) => (ZH ? zh : en)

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
    /** Slow adaptation of the learned room level while nobody is talking. */
    const NOISE_TRACK_ALPHA = 0.02
    /** Shortest gap between two placeholders within one call. */
    const FILLER_MIN_INTERVAL_MS = 25000

    /**
     * Short synthesized phrases remembered across calls (fillers, greetings).
     *
     * A phone call repeats the same handful of placeholder lines; synthesizing
     * them once at call start turns "say something while the model thinks" from
     * a second of dead air into an instantly playable buffer.
     */
    const audioCache = new Map()
    /** Longest text kept in the phrase cache; replies themselves are not cached. */
    const CACHE_MAX_CHARS = 48
    /** Upper bound on cached phrases so a long call cannot grow without limit. */
    const CACHE_MAX_ENTRIES = 24
    /** Monotonic identity for one speech job's scheduled audio. */
    let speechJobSeq = 0
    /**
     * One AudioContext for the whole page. Creating one per call costs a device
     * handshake and a resume before the first sound; reusing it makes a second
     * call start audibly faster.
     */
    const audioRuntime = { context: null }

    /**
     * The page-wide AudioContext, created on first use.
     * @returns {AudioContext} a running context.
     */
    function sharedAudioContext() {
      if (audioRuntime.context === null || audioRuntime.context.state === 'closed') audioRuntime.context = new AudioContext()
      if (audioRuntime.context.state === 'suspended') void audioRuntime.context.resume()
      return audioRuntime.context
    }

    /**
     * Remember one synthesized phrase for a later call.
     * @param {string} key - voice and text identity.
     * @param {object[]} chunks - audio chunks in playback order.
     */
    function rememberPhrase(key, chunks) {
      if (chunks.length === 0) return
      if (audioCache.has(key)) audioCache.delete(key)
      audioCache.set(key, chunks)
      while (audioCache.size > CACHE_MAX_ENTRIES) {
        audioCache.delete(audioCache.keys().next().value)
      }
    }

    // ---------------------------------------------------------------- helpers

    /**
     * Decode canonical base64 into bytes.
     * @param {string} value - base64 payload.
     * @returns {Uint8Array} decoded bytes.
     */
    function bytesOf(value) {
      const binary = atob(value)
      const out = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i)
      return out
    }

    /**
     * Encode bytes as canonical base64, chunked to stay clear of argument limits.
     * @param {Uint8Array} bytes - source bytes.
     * @returns {string} base64 payload.
     */
    function base64Of(bytes) {
      let binary = ''
      const step = 0x8000
      for (let i = 0; i < bytes.length; i += step) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + step))
      }
      return btoa(binary)
    }

    /**
     * Convert signed 16-bit PCM to normalized floats.
     * @param {Uint8Array} bytes - little-endian PCM16 bytes.
     * @returns {Float32Array} samples in [-1, 1].
     */
    function floatOfPcm16(bytes) {
      const count = bytes.length >> 1
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      const out = new Float32Array(count)
      for (let i = 0; i < count; i += 1) out[i] = view.getInt16(i * 2, true) / 0x8000
      return out
    }

    /**
     * Resample mono float samples with linear interpolation.
     * @param {Float32Array} input - source samples.
     * @param {number} from - source sample rate in Hz.
     * @param {number} to - target sample rate in Hz.
     * @returns {Float32Array} resampled samples.
     */
    function resample(input, from, to) {
      if (from === to || input.length === 0) return input
      const ratio = from / to
      const length = Math.max(1, Math.round(input.length / ratio))
      const out = new Float32Array(length)
      for (let i = 0; i < length; i += 1) {
        const position = i * ratio
        const left = Math.floor(position)
        const right = Math.min(input.length - 1, left + 1)
        const weight = position - left
        out[i] = input[left] * (1 - weight) + input[right] * weight
      }
      return out
    }

    /**
     * Encode mono float samples as a 16 kHz PCM16 WAV, base64.
     * @param {Float32Array} samples - audio at any rate.
     * @param {number} rate - sample rate of `samples`.
     * @returns {string} canonical base64 WAV.
     */
    function wavOf(samples, rate) {
      const pcm = resample(samples, rate, 16000)
      const bytes = new Uint8Array(44 + pcm.length * 2)
      const view = new DataView(bytes.buffer)
      const ascii = (offset, text) => {
        for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i))
      }
      ascii(0, 'RIFF')
      view.setUint32(4, 36 + pcm.length * 2, true)
      ascii(8, 'WAVE')
      ascii(12, 'fmt ')
      view.setUint32(16, 16, true)
      view.setUint16(20, 1, true)
      view.setUint16(22, 1, true)
      view.setUint32(24, 16000, true)
      view.setUint32(28, 32000, true)
      view.setUint16(32, 2, true)
      view.setUint16(34, 16, true)
      ascii(36, 'data')
      view.setUint32(40, pcm.length * 2, true)
      for (let i = 0; i < pcm.length; i += 1) {
        const clamped = Math.max(-1, Math.min(1, pcm[i]))
        view.setInt16(44 + i * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true)
      }
      return base64Of(bytes)
    }

    /**
     * Join recorded capture frames into one base64 WAV.
     * @param {Float32Array[]} frames - consecutive capture frames.
     * @param {number} rate - capture sample rate in Hz.
     * @returns {string} canonical base64 16 kHz WAV.
     */
    function wavOfFrames(frames, rate) {
      let total = 0
      for (const frame of frames) total += frame.length
      const samples = new Float32Array(total)
      let offset = 0
      for (const frame of frames) { samples.set(frame, offset); offset += frame.length }
      return wavOf(samples, rate)
    }

    /**
     * Root-mean-square loudness of one analysis frame.
     * @param {Float32Array} frame - time-domain samples.
     * @returns {number} normalized loudness.
     */
    function loudness(frame) {
      let sum = 0
      for (let i = 0; i < frame.length; i += 1) sum += frame[i] * frame[i]
      return Math.sqrt(sum / frame.length)
    }

    /**
     * Accept either a bare value or a Remote result envelope.
     * @param {unknown} value - service return value.
     * @returns {unknown} the unwrapped value.
     */
    function unwrap(value) {
      if (value && typeof value === 'object' && 'ok' in value) {
        if (!value.ok) throw new Error(`voice-global: ${String(value.error?.code ?? 'remote failure')}`)
        return value.value
      }
      return value
    }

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

    /** Queued PCM player; one instance per active call. */
    class Speaker {
      constructor(volume) {
        this.volume = volume
        this.context = null
        this.cursor = 0
        this.sources = new Map()
        /** Called once the last queued source ends, so the dock can settle. */
        this.onIdle = null
      }

      /** @returns {AudioContext} a running context, created on first use. */
      contextOf() {
        this.context = sharedAudioContext()
        return this.context
      }

      /**
       * Append one base64 PCM16 chunk to the playback queue.
       * @param {string} audio - base64 PCM16 mono audio.
       * @param {number} rate - sample rate of the chunk.
       * @param {number} [tag] - owning speech job, so it can be cut on its own.
       */
      append(audio, rate, tag = 0) {
        const samples = floatOfPcm16(bytesOf(audio))
        if (samples.length === 0) return
        const context = this.contextOf()
        const buffer = context.createBuffer(1, samples.length, rate)
        buffer.copyToChannel(samples, 0)
        const source = context.createBufferSource()
        source.buffer = buffer
        const gain = context.createGain()
        gain.gain.value = this.volume
        source.connect(gain)
        gain.connect(context.destination)
        // The first chunk of a turn starts almost immediately; later chunks
        // follow the previous one so the sentence has no seam.
        const start = Math.max(context.currentTime + 0.02, this.cursor)
        source.start(start)
        this.cursor = start + buffer.duration
        this.sources.set(source, { source, gain, tag })
        source.onended = () => {
          this.sources.delete(source)
          try { gain.disconnect() } catch { /* already detached */ }
          if (this.sources.size === 0) this.onIdle?.()
        }
      }

      /** @returns {boolean} whether audio is still queued or playing. */
      get playing() {
        return this.sources.size > 0
      }

      /** @returns {number} seconds of audio still queued or playing. */
      get remaining() {
        if (this.context === null) return 0
        return Math.max(0, this.cursor - this.context.currentTime)
      }

      /**
       * Drop only the audio scheduled for one speech job.
       *
       * A cached filler is appended in one burst, so by the time the real
       * answer arrives the speaker queue no longer knows the job; the tag is
       * what lets the placeholder stop while the previous turn's audio and the
       * incoming answer stay untouched.
       * @param {number} tag - speech job identity.
       */
      stopTag(tag) {
        if (tag === 0) return
        const now = this.context?.currentTime ?? 0
        for (const [source, entry] of this.sources) {
          if (entry.tag !== tag) continue
          try {
            entry.gain.gain.cancelScheduledValues(now)
            entry.gain.gain.setValueAtTime(entry.gain.gain.value, now)
            entry.gain.gain.linearRampToValueAtTime(0, now + 0.025)
            source.stop(now + 0.03)
          } catch { /* already ended */ }
          this.sources.delete(source)
        }
      }

      /** Drop everything queued, for barge-in or hang-up. */
      stop() {
        // A hard cut pops; a 25 ms ramp sounds like a person stopping to listen.
        const now = this.context?.currentTime ?? 0
        for (const { source, gain } of this.sources.values()) {
          try {
            gain.gain.cancelScheduledValues(now)
            gain.gain.setValueAtTime(gain.gain.value, now)
            gain.gain.linearRampToValueAtTime(0, now + 0.025)
            source.stop(now + 0.03)
          } catch { /* already ended */ }
        }
        this.sources.clear()
        this.cursor = 0
      }

      /** Release playback resources; the page-wide context stays warm. */
      dispose() {
        this.stop()
        this.onIdle = null
        this.context = null
      }
    }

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
        this.silentMs = 0
        this.voicedMs = 0
        this.elapsedMs = 0
        /** Room level learned while idle, so a loud room still endpoints. */
        this.noiseFloor = Infinity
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
      async start() {
        if (this.state.phase !== 'idle' && this.state.phase !== 'error') return
        this.callGeneration += 1
        const generation = this.callGeneration
        this.settings = loadSettings()
        // Every call starts by measuring the room again: the laptop may have
        // moved from a quiet desk to a café since the last one.
        this.noiseFloor = Infinity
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
          if (this.titleSummary !== '' && this.binding !== null) {
            try { await this.binding.session.rename(this.sessionTitleForNow()) } catch { /* cosmetic */ }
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
        const base = this.settings?.sessionTitle || t('语音频道', 'Voice channel')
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
        this.sessionStamp = this.titleStamp()
        this.titleSummary = ''
        this.voiceSessionTitle = this.sessionTitleForNow()
        try {
          await reference.binding.session.rename(this.voiceSessionTitle)
        } catch {
          // The title is a convenience for the history list, never a blocker.
        }
        if (stale()) { try { reference.release() } catch { /* released */ } return }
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
       * Learn the room level while nobody is talking.
       *
       * The first frames after the microphone opens are the only chance to
       * measure a room before a voice covers it, so they keep the minimum.
       * Afterwards the estimate follows the room slowly and drops at once when
       * it gets quieter, which keeps a fan or an air conditioner from holding
       * an utterance open forever.
       * @param {number} level - frame RMS.
       * @param {number} threshold - configured sensitivity.
       */
      trackNoise(level, threshold) {
        if (this.recording) return
        // While our own audio is playing the microphone hears the residual echo
        // of the assistant. Learning from it would raise the floor until a
        // real barge-in could no longer clear the onset bar.
        if (this.speaker?.playing) return
        if (Date.now() < this.calibrateUntil) {
          // Only frames that could plausibly be a room are measured here. A
          // user who starts talking the instant the call opens must not teach
          // the detector that their voice is the noise floor.
          if (level < threshold * 4) this.noiseFloor = Math.min(this.noiseFloor, level)
          return
        }
        if (!Number.isFinite(this.noiseFloor)) {
          // No calibration window (a harness, or a stream that opened late):
          // only learn from a frame that already looks quiet.
          if (level <= threshold) this.noiseFloor = level
          return
        }
        // Only frames below the speech bar may raise the floor. Learning from
        // a loud frame looked harmless until the first frame of a barge-in
        // raised it enough that the rest of the user's voice became "noise".
        if (level < this.noiseFloor) { this.noiseFloor = level; return }
        if (level >= this.onsetThreshold(threshold)) return
        this.noiseFloor += (level - this.noiseFloor) * NOISE_TRACK_ALPHA
      }

      /**
       * Level that starts a turn: above the room, above the configured
       * sensitivity, and capped so a loud room cannot make the call deaf.
       * @param {number} threshold - configured sensitivity.
       * @returns {number} onset threshold.
       */
      onsetThreshold(threshold) {
        const floor = Number.isFinite(this.noiseFloor) ? this.noiseFloor : 0
        return Math.min(threshold * 6, Math.max(threshold, floor * 2.5))
      }

      /**
       * Level that keeps a turn alive. Lower than the onset threshold on
       * purpose: a word tail that dips must read as speech, not as a pause.
       * @param {number} threshold - configured sensitivity.
       * @param {number} onset - the onset threshold.
       * @returns {number} release threshold.
       */
      releaseThreshold(threshold, onset) {
        const floor = Number.isFinite(this.noiseFloor) ? this.noiseFloor : 0
        return Math.min(onset * 0.8, Math.max(threshold * 0.6, floor * 1.6))
      }

      /**
       * Level a barge-in has to clear while our own audio is playing.
       *
       * The echo canceller is good but not perfect on a speakerphone, so the
       * bar is twice the room-aware onset: residual echo of our own voice sits
       * well below that, while a person talking into the same microphone does
       * not. It is deliberately fixed rather than learned: an estimate learned
       * from the microphone during playback climbs toward the user's own voice
       * and eventually makes the assistant uninterruptible.
       * @param {number} onset - the room-aware onset threshold.
       * @returns {number} barge-in threshold.
       */
      bargeInThreshold(onset) {
        return onset * 2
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
        const threshold = Number(settings.threshold ?? catalog.threshold ?? 0.012)
        const silenceMs = Number(settings.silenceMs ?? catalog.silenceMs ?? 900)
        // The speech provider rejects recordings longer than its own limit
        // (15 s by default, payload plus a small safety margin), and an
        // oversized utterance would simply be lost. Stop a little earlier and
        // submit what was said instead.
        const serverLimit = Number(catalog.maxUtteranceMs ?? 15000)
        const maxUtteranceMs = Math.max(1000, Math.min(Number(settings.maxUtteranceMs ?? serverLimit), serverLimit) - 500)
        const minSpeechMs = Number(settings.minSpeechMs ?? catalog.minSpeechMs ?? 0)
        const frameMs = (frame.length / rate) * 1000
        const level = loudness(frame)
        this.trackNoise(level, threshold)
        const onset = this.onsetThreshold(threshold)
        const release = this.releaseThreshold(threshold, onset)
        // Starting a turn has to clear the higher bar, but a turn already in
        // flight only has to clear the lower one: a quiet word tail is still
        // speech, and cutting there is what makes the endpoint feel jumpy.
        const loud = level > onset
        const voiced = this.recording ? level > release : loud

        if (!this.recording && level > 0.002) this.update({ level: Math.min(1, level * 14) })

        if (this.recording) {
          this.utterance.push(new Float32Array(frame))
          this.elapsedMs += frameMs
          if (voiced) {
            this.silentMs = 0
            // Speech resumed after a provisional request: the transcript it is
            // working on ends mid-sentence and must never be submitted.
            this.dropSpeculation('resumed')
          } else {
            this.silentMs += frameMs
            // While the endpoint timer still runs, recognition can already work
            // on the audio captured so far. The result is only used if silence
            // lasts to the endpoint, so the guess is free when it is right.
            this.maybeSpeculate(settings)
          }
          if (this.elapsedMs >= maxUtteranceMs || this.silentMs >= silenceMs) {
            trace(`utterance:end ${Math.round(this.elapsedMs)}ms of ${Math.round(maxUtteranceMs)}ms (silent ${Math.round(this.silentMs)})`)
            this.finishUtterance()
          }
          return
        }

        // Not recording: watch for the onset of speech, which also barges in.
        this.preroll.push(new Float32Array(frame))
        const keep = Math.ceil(PREROLL_MS / frameMs)
        if (this.preroll.length > keep) this.preroll.shift()

        // The first frames after the microphone opens measure the room. A turn
        // must not start on that measurement, but the audio is still kept in
        // the pre-roll so nothing the user said is lost.
        if (Date.now() < this.calibrateUntil) return

        const playing = this.speaker?.playing === true
        // The microphone keeps hearing us after the last sample (speaker tail,
        // room reverb), so the echo bar also covers a moment after playback.
        const echoWindow = playing || Date.now() - this.lastPlaybackAt < 250
        const bargeBar = echoWindow ? this.bargeInThreshold(onset) : onset
        if (level > bargeBar) {
          this.voicedMs += frameMs
        } else {
          this.voicedMs = 0
        }
        // Right after playback starts the echo canceller has not converged yet;
        // counting that tail as speech would barge in on our own voice.
        const guarded = Date.now() < this.playbackGuardUntil
        if (guarded) this.voicedMs = 0
        // A barge-in while the assistant speaks needs slightly more evidence
        // than a normal onset: it is the one decision that can cut a sentence.
        const needed = echoWindow ? Math.max(minSpeechMs, 240) : Math.max(minSpeechMs, 60)
        if (this.voicedMs < needed) return

        if (this.speaker?.playing || this.state.phase === 'speaking') {
          // Real barge-in: drop the queued voice and steer the running turn.
          this.cutSpeech()
          this.clearFiller()
          this.interrupted = true
          // The answer that was already streaming belongs to the abandoned
          // turn; keep it on screen but never let its remaining sentences play
          // over the user's new question.
          this.muted = true
          this.update({ phase: 'listening' })
        }
        this.beginUtterance()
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
        this.silentMs = 0
        this.voicedMs = 0
        this.elapsedMs = 0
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
        if (this.silentMs < prefill) return
        // Too short to be a sentence: the round trip would mostly be wasted.
        const voiced = this.elapsedMs - this.silentMs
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
        this.voicedMs = 0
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
        const budget = Number(settings.maxSpokenSentences ?? 3)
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
       *
       * Synthesis requests start immediately, up to two sentences ahead of
       * playback, while playback itself stays strictly ordered. A two-sentence
       * answer therefore no longer pays for the second request only after the
       * first has finished streaming. Short canonical phrases are served from
       * the cache filled at call start.
       * @param {string} text - sentence to speak.
       * @param {'answer'|'filler'} [kind] - answer audio updates the latency
       *   readout; filler audio does not.
       * @returns {Promise<void>} resolves when this sentence played or was cut.
       */
      speak(text, kind = 'answer') {
        const trimmed = text.trim()
        if (trimmed === '' || this.speaker === null) return Promise.resolve()
        const key = this.phraseKey(trimmed)
        const job = {
          text: trimmed,
          kind,
          key,
          cacheable: trimmed.length <= CACHE_MAX_CHARS,
          tag: (speechJobSeq += 1),
          generation: this.speakGeneration,
          controller: new AbortController(),
          chunks: [],
          done: false,
          failure: null,
          producerStarted: false,
          waiters: [],
        }
        job.promise = new Promise(resolve => { job.resolve = resolve })
        this.jobs.push(job)
        if (kind === 'filler') this.fillerJob = job
        const cached = audioCache.get(key)
        if (cached !== undefined) {
          job.chunks = cached.slice()
          job.done = true
          trace('speech:cache-hit')
        }
        this.pumpSpeech()
        return job.promise
      }

      /**
       * Wake whoever waits on one job: the player, or the producer idle slot.
       * @param {object} job - queued sentence.
       */
      wakeJob(job) {
        const waiters = job.waiters
        job.waiters = []
        for (const resolve of waiters) resolve()
      }

      /**
       * Wait for the next chunk of one job or for its completion.
       * @param {object} job - queued sentence.
       * @param {number} consumed - chunks of this job already played.
       * @returns {Promise<void>} resolved when more audio or completion is known.
       */
      nextChunk(job, consumed) {
        if (job.chunks.length > consumed || job.done) return Promise.resolve()
        return new Promise(resolve => job.waiters.push(resolve))
      }

      /** Start synthesis for the jobs close enough to playback to matter. */
      pumpSpeech() {
        for (let index = 0; index < this.jobs.length && index < 2; index += 1) {
          this.startJob(this.jobs[index])
        }
        if (this.playerRunning) return
        this.playerRunning = true
        void this.playJobs()
      }

      /**
       * Start the synthesis request for one job.
       * @param {object} job - queued sentence.
       */
      startJob(job) {
        if (job.producerStarted || job.done || this.speaker === null) return
        job.producerStarted = true
        const speech = this.speech()
        if (speech === null) {
          job.failure = new Error('no speech service')
          job.done = true
          this.wakeJob(job)
          return
        }
        let stream
        try {
          // A stream method returns a stream handle, not a plain async iterable:
          // unwrap a Remote result envelope before consuming the audio chunks.
          stream = unwrap(speech.synthesize(this.synthesisRequest(job.text), job.controller.signal))
        } catch (error) {
          job.failure = error
          job.done = true
          this.wakeJob(job)
          trace(`speak:rejected ${String(error?.message ?? error).slice(0, 120)}`)
          return
        }
        void (async () => {
          try {
            for await (const chunk of stream) {
              if (job.generation !== this.speakGeneration || job.controller.signal.aborted) break
              if (!chunk?.audio) continue
              job.chunks.push(chunk)
              this.wakeJob(job)
            }
          } catch (error) {
            if (job.generation === this.speakGeneration) {
              job.failure = error
              trace(`speak:failed ${String(error?.message ?? error).slice(0, 120)}`)
            }
          } finally {
            job.done = true
            // Only complete phrases enter the cache; a cancelled attempt must
            // not become the next turn's audio.
            if (job.failure === null && job.cacheable && job.chunks.length > 0 && !job.controller.signal.aborted) {
              rememberPhrase(job.key, job.chunks)
            }
            this.wakeJob(job)
            // Starting the next request here overlaps its first audio with the
            // tail of the sentence already playing.
            this.pumpSpeech()
          }
        })()
      }

      /** Play queued jobs in submit order while their producers run in parallel. */
      async playJobs() {
        const generation = this.callGeneration
        try {
          while (this.jobs.length > 0 && generation === this.callGeneration) {
            const job = this.jobs[0]
            if (job.generation !== this.speakGeneration || this.speaker === null) {
              this.jobs.shift()
              continue
            }
            this.startJob(job)
            this.enterSpeaking()
            let index = 0
            try {
              while (
                job.generation === this.speakGeneration
                && generation === this.callGeneration
                && this.speaker !== null
              ) {
                if (index < job.chunks.length) {
                  const chunk = job.chunks[index]
                  index += 1
                  try {
                    this.speaker.append(chunk.audio, Number(chunk.sampleRate ?? this.catalog?.sampleRate ?? 24000), job.tag)
                  } catch (error) {
                    // A malformed provider chunk must drop this sentence, not
                    // wedge the queue or surface as an unhandled rejection.
                    job.failure = error
                    trace(`playback:dropped ${String(error?.message ?? error).slice(0, 120)}`)
                    break
                  }
                  // The echo canceller needs a moment to converge after our own
                  // audio starts; frames inside this window never barge in.
                  this.lastPlaybackAt = Date.now()
                  if (index === 1) this.playbackGuardUntil = Date.now() + 150
                  if (job.kind === 'answer') this.markFirstAudio()
                  this.scheduleSettle()
                  continue
                }
                if (job.done) break
                // A provider stream that never yields would otherwise hold the
                // call in "speaking" until the user hangs up.
                const stalled = await this.withDeadline(this.nextChunk(job, index), 20000, 'timeout')
                if (stalled === 'timeout') {
                  job.failure = new Error('tts stall')
                  trace('speak:stalled')
                  break
                }
              }
            } finally {
              // A barge-in clears the queue; only remove this job when the queue
              // still starts with it, or a fresh turn would lose its first job.
              if (this.jobs[0] === job) this.jobs.shift()
              if (!job.done) {
                try { job.controller.abort() } catch { /* already gone */ }
              }
              job.resolve?.()
            }
            this.pumpSpeech()
          }
        } finally {
          this.playerRunning = false
          // A hang-up runs stop() first and leaves a null speaker; a late
          // continuation must never publish `listening` over the idle card.
          if (
            generation === this.callGeneration
            && this.speaker !== null
            && !this.awaiting
            && !this.speaker.playing
          ) {
            this.update({ phase: 'listening' })
          }
        }
      }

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
          this.silentMs = 0
          this.voicedMs = 0
          this.elapsedMs = 0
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
          this.silentMs = 0
          this.voicedMs = 0
          this.elapsedMs = 0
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

    /**
     * mm:ss for the call timer.
     * @param {number} total - elapsed seconds.
     * @returns {string} zero-padded clock text.
     */
    function clockText(total) {
      const seconds = Math.max(0, Math.floor(Number(total) || 0))
      return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
    }

    /** Stylesheet id shared by the sidebar entry and the call window. */
    const STYLE_ID = 'dsh-voice-global/ui'

    /** Sidebar entry styling: a quiet secondary row under New session. */
    const SIDEBAR_CSS = `
      .vg-side-shell { display: grid; gap: 4px; width: 100%; min-width: 0; }
      .vg-side-row { display: flex; width: 100%; min-width: 0; }
      .vg-side-entry {
        display: flex; align-items: center; gap: 8px; width: 100%; min-width: 0; height: 32px;
        padding: 0 9px; border: 0; border-radius: var(--dsw-radius-sm, 8px); background: transparent;
        color: var(--dsw-alias-label-secondary, #6a6a72); font: inherit; font-size: 13px; line-height: 1;
        cursor: pointer; text-align: left; transition: background .12s ease, color .12s ease;
      }
      .vg-side-entry:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.12)); color: var(--dsw-alias-label-primary, #1d1d20); }
      .vg-side-entry:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #2f6fed); outline-offset: 1px; }
      .vg-side-entry svg { flex: none; width: 16px; height: 16px; }
      .vg-side-entry .vg-side-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .vg-side-entry .vg-side-time { flex: none; font-size: 11px; font-variant-numeric: tabular-nums; letter-spacing: .02em; color: var(--dsw-alias-label-tertiary, #9a9aa2); }
      .vg-side-entry.rail { width: 36px; height: 36px; padding: 0; justify-content: center; }
      .vg-side-entry.live { color: var(--dsw-alias-brand-primary, #2f6fed); }
      .vg-side-entry.live .vg-side-time { color: var(--dsw-alias-brand-primary, #2f6fed); }
      .vg-side-dot { width: 6px; height: 6px; border-radius: 3px; background: currentColor; box-shadow: 0 0 0 4px rgba(47,111,237,.12); flex: none; }
    `

    /** Phone-call window styling: a dark, self-contained call surface. */
    const CALL_CSS = `
      .vg-call-layer { position: fixed; inset: 0; pointer-events: none; z-index: 2147483647; }
      .vg-call {
        position: absolute; width: min(275px, calc(100vw - 16px)); height: 495px; max-height: calc(100vh - 24px); pointer-events: auto;
        border-radius: 20px; overflow: hidden; display: flex; flex-direction: column; color: #f4f6ff;
        background:
          radial-gradient(120% 80% at 12% -10%, rgba(91,120,255,.42), transparent 58%),
          radial-gradient(120% 90% at 100% 108%, rgba(24,138,122,.30), transparent 55%),
          linear-gradient(160deg, #111834 0%, #0d1226 46%, #090d1b 100%);
        box-shadow: 0 24px 64px rgba(7,10,24,.5), inset 0 1px 0 rgba(255,255,255,.08);
        font-family: inherit; animation: vgIn .18s ease-out;
      }
      @keyframes vgIn { from { opacity: 0; transform: translateY(8px) scale(.99); } to { opacity: 1; transform: none; } }
      .vg-call[hidden], .vg-pill[hidden] { display: none; }
      .vg-grip { height: 24px; flex: none; display: flex; align-items: center; justify-content: center; cursor: grab; touch-action: none; }
      .vg-grip:active { cursor: grabbing; }
      .vg-grip i { width: 32px; height: 3px; border-radius: 2px; background: rgba(255,255,255,.24); display: block; }
      .vg-call-top { display: flex; align-items: center; gap: 7px; padding: 2px 13px 0; font-size: 11px; color: rgba(233,238,255,.58); cursor: grab; touch-action: none; }
      .vg-call-top:active { cursor: grabbing; }
      .vg-call-top .vg-enc { display: inline-flex; align-items: center; gap: 5px; min-width: 0; white-space: nowrap; }
      .vg-call-top .vg-live-dot { width: 5px; height: 5px; border-radius: 3px; background: #52e3a5; box-shadow: 0 0 6px rgba(82,227,165,.8); }
      .vg-timer-row { display: flex; align-items: baseline; gap: 6px; margin-top: 4px; }
      .vg-timer-label { font-size: 10px; color: rgba(233,238,255,.45); }
      .vg-timer { font-size: 20px; font-weight: 300; letter-spacing: .06em; font-variant-numeric: tabular-nums; color: rgba(244,247,255,.94); }
      .vg-min { width: 24px; height: 24px; border-radius: 12px; border: 0; background: rgba(255,255,255,.08); color: rgba(240,244,255,.7); font-size: 12px; line-height: 1; cursor: pointer; display: grid; place-items: center; flex: none; }
      .vg-min:hover { background: rgba(255,255,255,.14); }
      .vg-stage { position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; align-items: center; padding: 7px 13px 0; overflow: hidden; }
      .vg-wave-wrap { position: relative; flex: none; width: 100%; height: 80px; display: flex; align-items: center; justify-content: center; margin-top: 2px; }
      .vg-wave-wrap::before { content: ''; position: absolute; width: 106px; height: 106px; border-radius: 50%; background: radial-gradient(circle, rgba(79,109,255,.30), rgba(79,109,255,0) 68%); }
      .vg-wave { position: relative; height: 60px; display: flex; align-items: center; justify-content: center; gap: 2px; width: 100%; overflow: hidden; }
      .vg-wave i { width: 2px; border-radius: 2px; background: rgba(224,232,255,.82); height: 7px; animation: vgBar .95s ease-in-out infinite; }
      .vg-wave i:nth-child(3n) { animation-delay: .12s; }
      .vg-wave i:nth-child(3n+1) { animation-delay: .26s; }
      .vg-wave i:nth-child(4n) { animation-delay: .4s; }
      .vg-wave i:nth-child(5n) { animation-delay: .55s; }
      @keyframes vgBar { 0%, 100% { height: 7px; opacity: .5; } 50% { height: 30px; opacity: 1; } }
      .vg-call[data-mode="recording"] .vg-wave i { background: #ffc46b; }
      .vg-call[data-mode="speaking"] .vg-wave i { background: #7af0c2; }
      .vg-call[data-mode="thinking"] .vg-wave i { animation-duration: 1.5s; opacity: .55; }
      .vg-name { margin-top: 2px; font-size: 14px; font-weight: 600; letter-spacing: .01em; }
      .vg-status { margin-top: 2px; min-height: 15px; max-width: 100%; text-align: center; line-height: 1.35; font-size: 11px; color: rgba(233,238,255,.6); }
      .vg-call[data-mode="error"] .vg-status { color: #ff9a9f; }
      .vg-call[data-mode="thinking"] .vg-status { color: rgba(240,244,255,.86); }
      .vg-detail { min-height: 0; margin-top: 1px; font-size: 10px; line-height: 1.3; color: rgba(233,238,255,.45); font-variant-numeric: tabular-nums; }
      .vg-detail[hidden] { display: none; }
      .vg-scene { width: 100%; flex: 1; min-height: 0; margin-top: 7px; padding: 0 2px 4px; display: grid; align-content: start; gap: 6px; overflow: auto; scrollbar-width: thin; }
      .vg-scene .vg-row { display: none; gap: 6px; font-size: 12px; line-height: 1.5; color: rgba(233,238,255,.82); }
      .vg-scene .vg-row.has-text { display: flex; }
      .vg-scene .vg-who { flex: none; color: rgba(233,238,255,.42); }
      .vg-scene .vg-row.ai .vg-who { color: rgba(82,227,165,.85); }
      .vg-scene .vg-text { min-width: 0; word-break: break-word; white-space: pre-wrap; }
      .vg-bottom { flex: none; padding: 8px 16px 12px; display: flex; flex-direction: column; align-items: center; }
      .vg-controls { display: flex; align-items: flex-start; justify-content: center; gap: 26px; }
      .vg-ctl { display: grid; justify-items: center; gap: 4px; border: 0; background: transparent; color: rgba(233,238,255,.58); font: inherit; font-size: 10px; cursor: pointer; }
      .vg-ctl .vg-bubble { width: 44px; height: 44px; border-radius: 22px; display: grid; place-items: center; background: rgba(255,255,255,.09); border: 1px solid rgba(255,255,255,.06); }
      .vg-ctl:hover .vg-bubble { background: rgba(255,255,255,.14); }
      .vg-ctl .vg-bubble svg { width: 19px; height: 19px; color: rgba(240,244,255,.92); }
      .vg-ctl.on .vg-bubble { background: rgba(122,240,194,.16); border-color: rgba(122,240,194,.25); }
      .vg-ctl.on .vg-bubble svg { color: #7af0c2; }
      .vg-hang { width: 44px; height: 44px; border-radius: 22px; border: 1px solid rgba(255,114,120,.5); display: grid; place-items: center; cursor: pointer;
        background: rgba(255,114,120,.06); color: #ff8a90; box-shadow: none; }
      .vg-hang:hover { background: rgba(255,114,120,.12); }
      .vg-hang svg { width: 19px; height: 19px; }
      .vg-pill { position: absolute; width: 150px; height: 44px; border-radius: 22px; pointer-events: auto; color: #f4f6ff;
        background: linear-gradient(150deg, #141b3a, #0b1020); border: 1px solid rgba(255,255,255,.07);
        box-shadow: 0 14px 34px rgba(7,10,24,.45); display: flex; align-items: center; gap: 7px; padding: 0 6px 0 11px;
        font-family: inherit; animation: vgIn .18s ease-out; }
      .vg-pill .vg-pill-dot { width: 6px; height: 6px; border-radius: 3px; background: #52e3a5; box-shadow: 0 0 7px rgba(82,227,165,.8); }
      .vg-pill .vg-pill-time { font-size: 12px; font-variant-numeric: tabular-nums; letter-spacing: .02em; }
      .vg-pill .vg-pill-name { font-size: 10px; color: rgba(233,238,255,.58); margin-left: auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 38px; }
      .vg-pill .vg-pill-hang { width: 30px; height: 30px; border-radius: 15px; border: 0; flex: none; cursor: pointer;
        background: linear-gradient(180deg, #ff5a63, #e5343f); display: grid; place-items: center; }
      .vg-pill .vg-pill-hang svg { width: 14px; height: 14px; }
      .vg-skin { width: 26px; height: 26px; border-radius: 13px; border: 0; background: rgba(255,255,255,.08); color: rgba(240,244,255,.7); margin-left: auto; margin-right: 4px; display: grid; place-items: center; cursor: pointer; }
      .vg-skin:hover { background: rgba(255,255,255,.14); }
      .vg-skin svg { width: 12px; height: 12px; }

      /* Paper skin: the same layout, light paper surface. */
      .vg-call[data-skin="paper"] {
        color: #1f2329;
        background: linear-gradient(180deg, #fcfaf5, #f4f0e8);
        border: 1px solid rgba(31,35,41,.12);
        box-shadow: 0 2px 6px rgba(31,35,41,.07), 0 24px 52px -18px rgba(31,35,41,.26);
      }
      .vg-call[data-skin="paper"] .vg-grip i { background: rgba(31,35,41,.16); }
      .vg-call[data-skin="paper"] .vg-call-top { color: #666d78; }
      .vg-call[data-skin="paper"] .vg-live-dot { background: #1f7a58; box-shadow: 0 0 6px rgba(31,122,88,.5); }
      .vg-call[data-skin="paper"] .vg-min,
      .vg-call[data-skin="paper"] .vg-skin { background: rgba(31,35,41,.05); color: #666d78; }
      .vg-call[data-skin="paper"] .vg-wave-wrap::before { background: radial-gradient(circle, rgba(47,95,224,.12), rgba(47,95,224,0) 68%); }
      .vg-call[data-skin="paper"] .vg-wave i { background: #2f5fe0; }
      .vg-call[data-skin="paper"] .vg-name { color: #1f2329; }
      .vg-call[data-skin="paper"] .vg-status { color: #2f5fe0; }
      .vg-call[data-skin="paper"] .vg-detail { color: #7a7f88; }
      .vg-call[data-skin="paper"] .vg-timer-label { color: #8a9099; }
      .vg-call[data-skin="paper"] .vg-timer { color: #1f2329; }
      .vg-call[data-skin="paper"] .vg-scene { border-color: rgba(31,35,41,.1); background: rgba(255,255,255,.55); }
      .vg-call[data-skin="paper"] .vg-scene .vg-row { color: #1f2329; }
      .vg-call[data-skin="paper"] .vg-scene .vg-who { color: #666d78; }
      .vg-call[data-skin="paper"] .vg-scene .vg-row.ai .vg-who { color: #1f7a58; }
      .vg-call[data-skin="paper"] .vg-ctl { color: #666d78; }
      .vg-call[data-skin="paper"] .vg-ctl .vg-bubble { background: rgba(31,35,41,.045); border-color: rgba(31,35,41,.1); }
      .vg-call[data-skin="paper"] .vg-ctl .vg-bubble svg { color: #1f2329; }
      .vg-call[data-skin="paper"] .vg-hang { border-color: rgba(201,59,66,.5); color: #c93b42; background: rgba(201,59,66,.04); }
      .vg-pill[data-skin="paper"] { color: #1f2329; background: #fcfaf5; border-color: rgba(31,35,41,.12); box-shadow: 0 14px 34px rgba(31,35,41,.18); }
      .vg-pill[data-skin="paper"] .vg-pill-time { color: #1f2329; }
      .vg-pill[data-skin="paper"] .vg-pill-name { color: #666d78; }
      .vg-pill[data-skin="paper"] .vg-pill-dot { background: #1f7a58; box-shadow: 0 0 7px rgba(31,122,88,.4); }

      .vg-fallback { position: absolute; right: 24px; bottom: 24px; pointer-events: auto; display: flex; align-items: center; gap: 8px;
        height: 40px; padding: 0 16px; border: 0; border-radius: 20px; background: #2f6fed; color: #fff; font: inherit;
        font-size: 13px; font-weight: 500; cursor: pointer; box-shadow: 0 10px 24px rgba(47,111,237,.35); }
      .vg-fallback:hover { background: #2a63d6; }
      .vg-fallback[hidden] { display: none; }
      .vg-fallback svg { width: 16px; height: 16px; }
    `

    /**
     * Install the shared stylesheet once.
     * @returns {() => void} disposer that removes the stylesheet.
     */
    function installStyles() {
      if (typeof document === 'undefined' || !document.head) return () => {}
      if (document.querySelector(`style[data-plugin-css="${STYLE_ID}"]`) !== null) return () => {}
      const style = document.createElement('style')
      style.dataset.plugin = 'dsh-voice-global'
      style.dataset.pluginCss = STYLE_ID
      style.textContent = `${SIDEBAR_CSS}\n${CALL_CSS}`
      document.head.appendChild(style)
      return () => style.remove()
    }

    /**
     * Build the React component that fills the sidebar's New-session HOC slot.
     *
     * It returns the host's own New-session content untouched, followed by one
     * quiet row: idle, that row starts a call; during a call it shows the live
     * timer and brings the dragged-away window back.
     * @param {VoiceChannel} channel - shared call channel.
     * @returns {Function} HOC component for `sidebar.session.action`.
     */
    function makeSidebarEntry(channel) {
      /** 16px line-style phone glyph, matching DSH sidebar icons. */
      function SidebarPhoneIcon() {
        return h('svg', {
          viewBox: '0 0 24 24', 'aria-hidden': true, fill: 'none', stroke: 'currentColor',
          strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round',
        }, h('path', {
          d: 'M6.6 3.9a2 2 0 0 1 2.7.5l1.4 2a2 2 0 0 1-.3 2.6l-.8.7c.5 1.5 1.7 2.7 3.2 3.2l.7-.8a2 2 0 0 1 2.6-.3l2 1.4a2 2 0 0 1 .5 2.7l-1 1.4a2.4 2.4 0 0 1-2.5 1C9.8 17.6 6.4 14.2 5 8.9a2.4 2.4 0 0 1 1-2.5z',
        }))
      }

      /**
       * Sidebar row under New session.
       * @param {{children?: any, wide?: boolean}} props - host slot props.
       * @returns {object} React element.
       */
      return function VoiceSidebarEntry({ children = null, wide = true } = {}) {
        const [snapshot, setSnapshot] = React.useState(() => channel.getSnapshot())
        React.useEffect(() => {
          const unsubscribe = channel.subscribe(() => setSnapshot(channel.getSnapshot()))
          return unsubscribe
        }, [])
        const active = snapshot.phase !== 'idle'
        const seconds = Math.max(0, Math.floor(Number(snapshot.duration) || 0))
        const title = active
          ? t('打开语音通话窗口', 'Open the call window')
          : t('开始语音通话', 'Start a voice call')
        const label = active ? `${clockText(seconds)} · ${t('通话中', 'In call')}` : t('语音通话', 'Voice call')
        const classes = ['vg-side-entry', wide ? '' : 'rail', active ? 'live' : ''].filter(Boolean).join(' ')
        return h('div', { style: { display: 'grid', gap: 4, width: '100%', minWidth: 0 } },
          h('div', { style: { display: 'flex', width: '100%', minWidth: 0 } }, children),
          h('button', {
            type: 'button',
            className: classes,
            title,
            'aria-label': title,
            'data-testid': 'voice-global-sidebar-entry',
            onClick: () => {
              if (!active) void channel.start()
              else window.dispatchEvent(new Event('voice-global:show-window'))
            },
          },
          h(SidebarPhoneIcon),
          wide ? h('span', { className: 'vg-side-label' }, t('语音通话', 'Voice call')) : null,
          wide && active ? h('span', { className: 'vg-side-time' }, clockText(seconds)) : null,
          active ? h('span', { className: 'vg-side-dot' }) : null,
          ),
        )
      }
    }

    /**
     * Phone glyph, mirrored for the hang-up affordance.
     * @param {boolean} down - whether the handset points down.
     * @returns {object} React element.
     */
    function phoneIcon(down) {
      return h('svg', {
        viewBox: '0 0 24 24', width: 18, height: 18, 'aria-hidden': true,
        style: { display: 'block', transform: down ? 'rotate(135deg)' : 'none' },
      }, h('path', {
        fill: 'currentColor',
        d: 'M6.6 3.8a2 2 0 0 1 2.7.5l1.4 2a2 2 0 0 1-.3 2.6l-.8.7c.5 1.5 1.7 2.7 3.2 3.2l.7-.8a2 2 0 0 1 2.6-.3l2 1.4a2 2 0 0 1 .5 2.7l-1 1.4a2.4 2.4 0 0 1-2.5 1C9.8 17.6 6.4 14.2 5 8.9a2.4 2.4 0 0 1 1-2.5z',
      }))
    }

    /** Inline styles: self-contained, and written against host theme tokens. */
    const styles = {
      layer: {
        position: 'fixed',
        inset: '0',
        pointerEvents: 'none',
        zIndex: 2147483600,
      },
      root: {
        position: 'absolute',
        right: '24px',
        bottom: '110px',
        margin: 0,
      },

      // Idle control
      startButton: {
        display: 'inline-flex', alignItems: 'center', gap: 8,
        height: 40, padding: '0 16px 0 12px', borderRadius: 20,
        border: '1px solid rgba(47,111,237,.55)',
        background: '#2f6fed', color: '#fff',
        font: 'inherit', fontSize: 13, fontWeight: 600,
        cursor: 'pointer', boxShadow: '0 4px 14px rgba(47,111,237,.35)',
      },
      startIcon: { display: 'grid', placeItems: 'center', width: 18, height: 18 },

      // Active call card
      callCard: {
        width: 236, borderRadius: 18, padding: '12px 14px 10px',
        background: 'var(--dsw-alias-bg-elevated, #fff)',
        color: 'var(--dsw-alias-text-primary, #111)',
        border: '1px solid var(--dsw-alias-border-subtle, rgba(0,0,0,.10))',
        boxShadow: '0 12px 36px rgba(0,0,0,.18)',
        font: 'inherit', pointerEvents: 'auto',
      },
      callHeader: { display: 'flex', alignItems: 'center', gap: 8 },
      callStatusDot: (speaking, phase) => ({
        width: 8, height: 8, borderRadius: 4,
        background: phase === 'error' ? '#d9534f' : speaking ? '#2f9e6e' : '#3b82f6',
        boxShadow: `0 0 0 4px ${phase === 'error' ? 'rgba(217,83,79,.15)' : speaking ? 'rgba(47,158,110,.15)' : 'rgba(59,130,246,.15)'}`,
      }),
      callStatusText: { flex: 1, fontSize: 13, fontWeight: 600 },
      callTimer: {
        fontSize: 13, fontVariantNumeric: 'tabular-nums',
        opacity: 0.6, letterSpacing: 0.3,
      },
      callBody: { display: 'grid', gap: 8, justifyItems: 'center', padding: '10px 0 6px' },
      wave: { display: 'flex', alignItems: 'center', gap: 4, height: 34 },
      waveBar: {
        display: 'block', width: 4, borderRadius: 2, background: '#2f6fed',
        transition: 'height .12s ease-out',
      },
      callHint: { fontSize: 11.5, opacity: 0.62, textAlign: 'center' },
      callError: {
        fontSize: 11.5, color: '#c0392b', textAlign: 'center',
        wordBreak: 'break-word', maxWidth: 200,
      },
      transcript: {
        width: '100%', display: 'grid', gap: 4, maxHeight: 92, overflow: 'auto',
        padding: '6px 8px', borderRadius: 10,
        background: 'var(--dsw-alias-bg-subtle, rgba(127,127,127,.07))',
      },
      transcriptRow: { display: 'flex', gap: 6, fontSize: 11.5, alignItems: 'baseline' },
      transcriptRole: { opacity: 0.5, minWidth: 20 },
      transcriptText: { flex: 1, whiteSpace: 'pre-wrap', wordBreak: 'break-word' },
      callActions: { display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 14, paddingTop: 4 },
      circleButton: {
        width: 34, height: 34, borderRadius: 17, cursor: 'pointer',
        border: '1px solid var(--dsw-alias-border-subtle, rgba(0,0,0,.12))',
        background: 'transparent', color: 'inherit', fontSize: 15,
        display: 'grid', placeItems: 'center', opacity: 0.7,
      },
      hangupButton: {
        width: 46, height: 34, borderRadius: 17, cursor: 'pointer',
        border: 'none', background: '#e5484d', color: '#fff',
        display: 'grid', placeItems: 'center',
        boxShadow: '0 4px 12px rgba(229,72,77,.35)',
      },
      sheet: {
        display: 'grid', gap: 8, marginTop: 8, paddingTop: 8,
        borderTop: '1px solid var(--dsw-alias-border-subtle, rgba(0,0,0,.08))',
      },
      sheetRow: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5 },
      sheetLabel: { opacity: 0.6, minWidth: 28 },
      sheetSlider: { flex: 1 },
      sheetButton: {
        padding: '6px 10px', borderRadius: 8, cursor: 'pointer', fontSize: 12,
        border: '1px solid var(--dsw-alias-border-subtle, rgba(0,0,0,.12))',
        background: 'transparent', color: 'inherit',
      },

      // Settings page (unchanged shapes, kept names)
      page: { display: 'grid', gap: 10, maxWidth: 560, padding: '4px 0 16px' },
      h3: { margin: 0, fontSize: 15 },
      hint: { margin: 0, opacity: 0.65, fontSize: 12, lineHeight: 1.5 },
      statusBox: {
        display: 'grid', gap: 4, padding: 10, borderRadius: 10,
        border: '1px solid var(--dsw-alias-border-subtle, rgba(0,0,0,.12))',
        background: 'var(--dsw-alias-bg-subtle, rgba(127,127,127,.06))',
      },
      statusLine: { display: 'flex', gap: 8, alignItems: 'baseline' },
      field: { display: 'grid', gap: 4 },
      fieldLabel: { fontSize: 12, opacity: 0.7, minWidth: 96 },
      input: {
        padding: '6px 8px', borderRadius: 8, fontSize: 13,
        border: '1px solid var(--dsw-alias-border-subtle, rgba(0,0,0,.16))',
        background: 'var(--dsw-alias-bg-elevated, #fff)', color: 'inherit',
      },
      text: { flex: 1, whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: 96, overflow: 'auto' },
      error: { color: '#c0392b' },
      actions: { display: 'flex', gap: 8, alignItems: 'center', marginTop: 4 },
      primary: {
        padding: '6px 14px', borderRadius: 8, cursor: 'pointer', fontSize: 13,
        border: '1px solid transparent', background: '#2f6fed', color: '#fff',
      },
      ghost: { border: 'none', background: 'transparent', cursor: 'pointer', color: 'inherit', opacity: 0.6, padding: '4px 6px' },
    }

    /**
     * Mount the phone-style call window on document.body.
     *
     * The window is a body-level fixed layer: the slot overlay is painted over
     * by the conversation column, so a dock registered there is invisible to
     * the user. It is draggable by its head, remembers its position, collapses
     * to a small pill and mirrors the channel state with a phone-call layout.
     * @param {any} ctx - client plugin context.
     * @param {VoiceChannel} channel - shared call channel.
     * @returns {() => void} disposer.
     */
    function attachDock(ctx, channel) {
      if (typeof document === 'undefined' || document.body === undefined) return () => {}
      if (!channel || typeof channel.getSnapshot !== 'function') return () => {}

      const SVG_NS = 'http://www.w3.org/2000/svg'
      /** Handset glyph, also used filled for the avatar and hang-up control. */
      const PHONE_PATH = 'M6.6 3.8a2 2 0 0 1 2.7.5l1.4 2a2 2 0 0 1-.3 2.6l-.8.7c.5 1.5 1.7 2.7 3.2 3.2l.7-.8a2 2 0 0 1 2.6-.3l2 1.4a2 2 0 0 1 .5 2.7l-1 1.4a2.4 2.4 0 0 1-2.5 1C9.8 17.6 6.4 14.2 5 8.9a2.4 2.4 0 0 1 1-2.5z'

      /**
       * Create one element with an optional class and text.
       * @param {string} tag - element name.
       * @param {string} [className] - class attribute.
       * @param {string} [text] - text content.
       * @returns {HTMLElement} the element.
       */
      const el = (tag, className, text) => {
        const node = document.createElement(tag)
        if (className) node.className = className
        if (text !== undefined) node.textContent = text
        return node
      }

      /**
       * Build a small inline SVG icon.
       * @param {string|string[]} d - one or more path data strings.
       * @param {object} [options] - filled vs stroked, plus an optional transform.
       * @returns {SVGElement} the icon.
       */
      const icon = (d, options = {}) => {
        const svg = document.createElementNS(SVG_NS, 'svg')
        svg.setAttribute('viewBox', '0 0 24 24')
        svg.setAttribute('aria-hidden', 'true')
        if (options.stroke === false) {
          svg.setAttribute('fill', 'currentColor')
        } else {
          svg.setAttribute('fill', 'none')
          svg.setAttribute('stroke', 'currentColor')
          svg.setAttribute('stroke-width', '1.7')
          svg.setAttribute('stroke-linecap', 'round')
          svg.setAttribute('stroke-linejoin', 'round')
        }
        for (const part of Array.isArray(d) ? d : [d]) {
          const path = document.createElementNS(SVG_NS, 'path')
          path.setAttribute('d', part)
          if (options.transform) path.setAttribute('transform', options.transform)
          svg.appendChild(path)
        }
        return svg
      }

      const MIC_ICON = ['M9 3.5h6v10a3 3 0 0 1-6 0z', 'M5.5 11.5a6.5 6.5 0 0 0 13 0', 'M12 18v3']

      // ------------------------------------------------------------- window
      const layer = el('div', 'vg-call-layer')
      const call = el('div', 'vg-call')
      call.hidden = true
      call.setAttribute('role', 'dialog')
      call.setAttribute('aria-label', t('语音通话', 'Voice call'))

      const grip = el('div', 'vg-grip')
      grip.appendChild(el('i'))

      const top = el('div', 'vg-call-top')
      const enc = el('span', 'vg-enc')
      enc.appendChild(el('span', 'vg-live-dot'))
      enc.appendChild(document.createTextNode(t('已连接 · 加密通话', 'Connected · encrypted')))
      const minButton = el('button', 'vg-min', '−')
      minButton.type = 'button'
      minButton.title = t('收起为小窗', 'Collapse')
      const skinButton = el('button', 'vg-skin')
      skinButton.type = 'button'
      skinButton.title = t('切换皮肤', 'Switch skin')
      skinButton.appendChild(icon(['M12 3v2', 'M12 19v2', 'M3 12h2', 'M19 12h2', 'M5.6 5.6l1.4 1.4', 'M17 17l1.4 1.4', 'M18.4 5.6L17 7', 'M7 17l-1.4 1.4', 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z']))
      top.appendChild(enc)
      top.appendChild(skinButton)
      top.appendChild(minButton)

      const stage = el('div', 'vg-stage')
      const waveWrap = el('div', 'vg-wave-wrap')
      const wave = el('div', 'vg-wave')
      for (let index = 0; index < 24; index += 1) wave.appendChild(el('i'))
      waveWrap.appendChild(wave)
      const name = el('div', 'vg-name', t('语音频道', 'Voice channel'))
      const status = el('div', 'vg-status', t('连接中…', 'Connecting…'))
      const detail = el('div', 'vg-detail')
      detail.hidden = true
      const timerRow = el('div', 'vg-timer-row')
      timerRow.appendChild(el('span', 'vg-timer-label', t('通话时长', 'Duration')))
      const timer = el('div', 'vg-timer', '00:00')
      timerRow.appendChild(timer)

      const scene = el('div', 'vg-scene')
      const userRow = el('div', 'vg-row')
      userRow.appendChild(el('span', 'vg-who', t('你', 'You')))
      const userText = el('span', 'vg-text')
      userRow.appendChild(userText)
      const aiRow = el('div', 'vg-row ai')
      aiRow.appendChild(el('span', 'vg-who', 'AI'))
      const aiText = el('span', 'vg-text')
      aiRow.appendChild(aiText)
      scene.appendChild(userRow)
      scene.appendChild(aiRow)

      stage.appendChild(waveWrap)
      stage.appendChild(name)
      stage.appendChild(status)
      stage.appendChild(detail)
      stage.appendChild(timerRow)
      stage.appendChild(scene)

      const bottom = el('div', 'vg-bottom')
      const controls = el('div', 'vg-controls')

      /**
       * Build one circular call control.
       * @param {string|string[]} paths - icon paths.
       * @param {string} label - visible label.
       * @returns {{button: HTMLButtonElement, bubble: HTMLElement}} the control.
       */
      const control = (paths, label) => {
        const button = el('button', 'vg-ctl')
        button.type = 'button'
        const bubble = el('span', 'vg-bubble')
        bubble.appendChild(icon(paths))
        button.appendChild(bubble)
        const labelNode = el('span', 'vg-ctl-label', label)
        button.appendChild(labelNode)
        controls.appendChild(button)
        return { button, bubble, label: labelNode }
      }
      const micControl = control(MIC_ICON, t('静音', 'Mute'))

      const hang = el('button', 'vg-hang')
      hang.type = 'button'
      hang.title = t('挂断', 'Hang up')
      hang.appendChild(icon(PHONE_PATH, { stroke: false, transform: 'rotate(135 12 12)' }))
      const hangControl = el('div', 'vg-ctl vg-hang-control')
      hangControl.appendChild(hang)
      hangControl.appendChild(el('span', 'vg-ctl-label', t('挂断', 'Hang up')))
      controls.appendChild(hangControl)
      bottom.appendChild(controls)

      call.appendChild(grip)
      call.appendChild(top)
      call.appendChild(stage)
      call.appendChild(bottom)
      layer.appendChild(call)

      // Collapsed pill
      const pill = el('div', 'vg-pill')
      pill.hidden = true
      pill.setAttribute('role', 'button')
      pill.tabIndex = 0
      pill.appendChild(el('span', 'vg-pill-dot'))
      const pillTime = el('span', 'vg-pill-time', '00:00')
      pill.appendChild(pillTime)
      const pillName = el('span', 'vg-pill-name', t('通话中', 'In call'))
      pill.appendChild(pillName)
      const pillHang = el('button', 'vg-pill-hang')
      pillHang.type = 'button'
      pillHang.title = t('挂断', 'Hang up')
      pillHang.appendChild(icon(PHONE_PATH, { stroke: false, transform: 'rotate(135 12 12)' }))
      pill.appendChild(pillHang)
      layer.appendChild(pill)

      // Last-resort entry: only shown when the sidebar slot cannot be filled
      // (another occupant owns a single-value slot, or the slot never mounts),
      // so the call is never unreachable.
      const fallback = el('button', 'vg-fallback')
      fallback.type = 'button'
      fallback.appendChild(icon(PHONE_PATH, { stroke: false, transform: 'rotate(-8 12 12)' }))
      fallback.appendChild(el('span', '', t('语音通话', 'Voice call')))
      fallback.hidden = true
      fallback.addEventListener('click', () => void channel.start())
      layer.appendChild(fallback)
      let fallbackEnabled = false
      const onEntryFailed = () => {
        fallbackEnabled = true
        update()
      }
      window.addEventListener('voice-global:entry-failed', onEntryFailed)

      document.body.appendChild(layer)

      // ------------------------------------------------------- window state
      /** Read the remembered window geometry. */
      const readWindowState = () => {
        try {
          const raw = JSON.parse(localStorage.getItem(WINDOW_KEY) ?? '{}')
          return raw !== null && typeof raw === 'object' ? raw : {}
        } catch {
          return {}
        }
      }
      /** Persist a partial window geometry patch. */
      const writeWindowState = patch => {
        try { localStorage.setItem(WINDOW_KEY, JSON.stringify({ ...readWindowState(), ...patch })) } catch { /* storage is optional */ }
      }
      const stored = readWindowState()
      let minimized = stored.minimized === true
      let position = {
        x: Number.isFinite(stored.x) ? stored.x : Math.max(8, window.innerWidth - 275 - 26),
        y: Number.isFinite(stored.y) ? stored.y : 52,
      }

      /**
       * Keep a rectangle on screen.
       * @param {number} x - desired left.
       * @param {number} y - desired top.
       * @param {number} width - rectangle width.
       * @param {number} height - rectangle height.
       * @returns {{x: number, y: number}} clamped coordinates.
       */
      const clampRect = (x, y, width, height) => {
        const margin = 8
        const maxX = Math.max(margin, window.innerWidth - width - margin)
        const maxY = Math.max(margin, window.innerHeight - Math.min(height, window.innerHeight - 2 * margin) - margin)
        return {
          x: Math.min(Math.max(margin, x), maxX),
          y: Math.min(Math.max(margin, y), maxY),
        }
      }

      /** Apply the remembered position to both the window and the pill. */
      const applyPosition = () => {
        const callWidth = Math.min(275, window.innerWidth - 16)
        const callHeight = Math.min(495, window.innerHeight - 24)
        position = clampRect(position.x, position.y, callWidth, callHeight)
        call.style.left = `${position.x}px`
        call.style.top = `${position.y}px`
        const pillPosition = clampRect(position.x, position.y, 150, 44)
        pill.style.left = `${pillPosition.x}px`
        pill.style.top = `${pillPosition.y}px`
      }

      // ------------------------------------------------------------- paint
      /**
       * Store setting, resolving `auto` against the Host theme when possible.
       * @returns {'night' | 'paper'} skin id.
       */
      const resolveSkin = () => {
        const chosen = loadSettings().skin || 'night'
        if (chosen === 'night' || chosen === 'paper') return chosen
        const theme = document.documentElement?.dataset?.theme
        if (theme === 'dark') return 'night'
        if (theme === 'light') return 'paper'
        return window.matchMedia?.('(prefers-color-scheme: dark)').matches === true ? 'night' : 'paper'
      }

      /** Apply the skin to both the window and the collapsed pill. */
      const applySkin = () => {
        const skin = resolveSkin()
        call.dataset.skin = skin
        pill.dataset.skin = skin
        skinButton.title = skin === 'paper'
          ? t('切换皮肤（当前：纸白）', 'Switch skin (paper)')
          : t('切换皮肤（当前：墨夜）', 'Switch skin (night)')
      }

      let snapshot = channel.getSnapshot()
      let previousPhase = snapshot.phase

      /**
       * Human status for the phone window.
       * @param {object} state - channel snapshot.
       * @returns {string} status text.
       */
      const statusFor = state => {
        if (state.phase === 'error') return state.error || t('出错了', 'Something went wrong')
        if (state.phase === 'starting') return t('连接中…', 'Connecting…')
        if ((state.micMuted === true || state.autoMuted === true) && (state.phase === 'listening' || state.recording)) {
          return state.autoMuted === true && state.micMuted !== true
            ? t('AI 工作中 · 麦克风已自动静音', 'Agent is working · microphone auto-muted')
            : t('麦克风已静音', 'Microphone muted')
        }
        if (state.recording) return t('正在听你说…', 'Listening to you…')
        if (state.agentActive === true) {
          return String(state.activity || '') !== ''
            ? String(state.activity)
            : t('正在分析请求', 'Analyzing the request')
        }
        if (state.phase === 'thinking') {
          const seconds = Math.floor(Math.max(0, Number(state.waitedMs) || 0) / 1000)
          const elapsed = seconds >= 1 ? t(`，用时 ${seconds} 秒`, `, ${seconds}s`) : ''
          if (state.stage === 'transcribing') return t(`正在识别${elapsed}…`, `Transcribing${elapsed}…`)
          if (state.stage === 'queued') return t(`等上一轮回答完${elapsed}`, `After the previous answer${elapsed}`)
          const activity = String(state.activity || '')
          return activity === ''
            ? t(`深度求索中${elapsed}`, `DeepSeek is working${elapsed}`)
            : t(`深度求索中${elapsed} · ${activity}`, `DeepSeek is working${elapsed} · ${activity}`)
        }
        if (state.phase === 'speaking') return t('AI 正在说话', 'AI is speaking')
        return t('在听 · 直接说话', 'Listening · just talk')
      }

      /**
       * Shorten a transcript line for the compact scene card.
       * @param {string} text - full text.
       * @returns {string} display text.
       */
      const shortText = text => {
        const value = String(text ?? '').replace(/\s+/g, ' ').trim()
        return value.length > 180 ? `${value.slice(0, 180)}…` : value
      }

      /** Repaint every visible part from the channel snapshot. */
      const update = () => {
        snapshot = channel.getSnapshot()
        const active = snapshot.phase !== 'idle'
        if (snapshot.phase === 'starting' && previousPhase === 'idle') minimized = false
        if (snapshot.phase === 'error') minimized = false
        previousPhase = snapshot.phase

        call.hidden = !active || minimized
        pill.hidden = !active || !minimized
        fallback.hidden = active || !fallbackEnabled
        if (!active) return
        applyPosition()
        applySkin()

        const mode = snapshot.phase === 'error'
          ? 'error'
          : snapshot.recording
            ? 'recording'
            : snapshot.phase === 'speaking'
              ? 'speaking'
              : snapshot.phase === 'thinking'
                ? 'thinking'
                : 'listening'
        call.dataset.mode = mode
        const label = t('语音频道', 'Voice channel')
        name.textContent = label
        status.textContent = statusFor(snapshot)
        const workingSeconds = Math.floor(Math.max(0, Number(snapshot.agentActive ? snapshot.agentMs : snapshot.waitedMs) || 0) / 1000)
        detail.textContent = snapshot.agentActive === true && workingSeconds >= 1
          ? t(`深度求索中，用时 ${workingSeconds} 秒…`, `DeepSeek is working, ${workingSeconds}s…`)
          : ''
        detail.hidden = detail.textContent === ''
        const clock = clockText(snapshot.duration)
        timer.textContent = clock
        pillTime.textContent = clock
        // The pill is what remains while the window is collapsed: it has to say
        // whose turn it is, not just that a call exists.
        pillName.textContent = snapshot.phase === 'error'
          ? t('出错', 'Error')
          : snapshot.recording
            ? t('在听你说…', 'Listening')
            : snapshot.phase === 'thinking'
              ? snapshot.stage === 'queued'
                ? t('等上一轮', 'Queued')
                : snapshot.stage === 'transcribing'
                  ? t('识别中', 'Transcribing')
                  : t('思考中', 'Thinking')
              : snapshot.phase === 'speaking'
                ? t('AI 说话中', 'AI speaking')
                : snapshot.phase === 'starting'
                  ? t('连接中', 'Connecting')
                  : t('通话中', 'In call')
        call.setAttribute('aria-label', `${label} · ${status.textContent}`)

        // Transcript card
        const user = shortText(snapshot.userText)
        const ai = shortText(snapshot.assistantText)
        userText.textContent = user
        aiText.textContent = ai
        userRow.classList.toggle('has-text', user !== '')
        aiRow.classList.toggle('has-text', ai !== '')
        scene.scrollTop = scene.scrollHeight

        // Controls
        const micMuted = snapshot.micMuted === true || snapshot.autoMuted === true
        micControl.button.classList.toggle('on', micMuted)
        micControl.button.title = snapshot.autoMuted === true && snapshot.micMuted !== true
          ? t('AI 思考中已自动静音，点一下开麦', 'Auto-muted while the agent works; tap to open')
          : snapshot.micMuted ? t('取消静音', 'Unmute') : t('静音', 'Mute')
        micControl.label.textContent = snapshot.micMuted === true
          ? t('取消静音', 'Unmute')
          : snapshot.autoMuted === true ? t('自动静音', 'Auto-muted') : t('静音', 'Mute')
        pill.classList.toggle('is-error', snapshot.phase === 'error')
      }

      // ---------------------------------------------------------- behavior
      minButton.addEventListener('click', () => {
        minimized = true
        writeWindowState({ minimized: true, x: position.x, y: position.y })
        update()
      })
      pill.addEventListener('click', event => {
        if (event.target.closest('button')) return
        minimized = false
        writeWindowState({ minimized: false })
        update()
      })
      pill.addEventListener('keydown', event => {
        if (event.key !== 'Enter' && event.key !== ' ') return
        minimized = false
        writeWindowState({ minimized: false })
        update()
      })
      micControl.button.addEventListener('click', () => {
        channel.toggleMicMute()
      })
      hang.addEventListener('click', () => void channel.stop())
      pillHang.addEventListener('click', () => void channel.stop())

      // Drag by the head: grip and top strip are the handle except for buttons.
      let drag = null
      /**
       * Start dragging the window.
       * @param {PointerEvent} event - pointer down on the head.
       */
      const startDrag = event => {
        if (event.button !== undefined && event.button !== 0) return
        if (event.target.closest('button')) return
        const rect = call.getBoundingClientRect()
        drag = { dx: event.clientX - rect.left, dy: event.clientY - rect.top, pointerId: event.pointerId }
        call.style.transition = 'none'
        document.body.style.userSelect = 'none'
        try { call.setPointerCapture(event.pointerId) } catch { /* capture is best effort */ }
        event.preventDefault()
      }
      /** Move the window while dragging. */
      const moveDrag = event => {
        if (drag === null || event.pointerId !== drag.pointerId) return
        position = { x: event.clientX - drag.dx, y: event.clientY - drag.dy }
        applyPosition()
      }
      /** Finish dragging and remember the final position. */
      const endDrag = event => {
        if (drag === null || (event.pointerId !== undefined && event.pointerId !== drag.pointerId)) return
        drag = null
        call.style.transition = ''
        document.body.style.userSelect = ''
        writeWindowState({ x: position.x, y: position.y })
      }
      grip.addEventListener('pointerdown', startDrag)
      top.addEventListener('pointerdown', startDrag)
      call.addEventListener('pointermove', moveDrag)
      call.addEventListener('pointerup', endDrag)
      call.addEventListener('pointercancel', endDrag)

      const onShowWindow = () => {
        minimized = false
        writeWindowState({ minimized: false })
        update()
      }
      const onResize = () => { applyPosition() }
      const onSkinChanged = () => { applySkin() }
      window.addEventListener('voice-global:show-window', onShowWindow)
      window.addEventListener('voice-global:skin-changed', onSkinChanged)
      window.addEventListener('resize', onResize)

      skinButton.addEventListener('click', () => {
        const next = resolveSkin() === 'paper' ? 'night' : 'paper'
        saveSettings({ ...loadSettings(), skin: next })
        applySkin()
      })

      // Existing global shortcut: starting and ending a call stays available.
      const onKey = event => {
        if (!matchesHotkey(event, loadSettings().hotkey)) return
        if (channel.getSnapshot().phase === 'idle') void channel.start()
        else void channel.stop()
      }
      window.addEventListener('keydown', onKey)

      const unsubscribe = channel.subscribe(update)
      update()

      return () => {
        unsubscribe()
        window.removeEventListener('keydown', onKey)
        window.removeEventListener('resize', onResize)
        window.removeEventListener('voice-global:show-window', onShowWindow)
        window.removeEventListener('voice-global:skin-changed', onSkinChanged)
        window.removeEventListener('voice-global:entry-failed', onEntryFailed)
        layer.remove()
        void channel.stop()
      }
    }

    /**
     * Independent speech-service settings.
     *
     * The bundle ships its own speech stack, so this page has to own what the
     * official voice-call settings page used to own: ASR/TTS provider choice and
     * the Doubao credentials. Preferences go through the speech plugin's
     * ConfigForm; credentials go through the Host credential store and are never
     * echoed back.
     * @param {any} ctx - client plugin context.
     * @returns {Function} React component.
     */
    function makeServiceSettingsPage(ctx) {
      return function VoiceServiceSettings() {
        const [catalog, setCatalog] = React.useState(null)
        const [credentials, setCredentials] = React.useState(null)
        const [formState, setFormState] = React.useState(null)
        const [providers, setProviders] = React.useState({ asrProvider: '', ttsProvider: '' })
        const [draft, setDraft] = React.useState({ apiKey: '', appId: '', accessToken: '' })
        const [failure, setFailure] = React.useState('')
        const [note, setNote] = React.useState('')
        const [busy, setBusy] = React.useState(false)
        const formRef = React.useRef(null)

        const load = React.useCallback(async () => {
          setFailure('')
          const speech = speechHolder.service ?? remoteService(ctx, 'voiceSpeech')
          if (!speech) {
            setFailure(t('语音服务还没挂载：重启一次应用，或检查插件是否启用。',
              'The speech service is not mounted: restart the app or check the plugin.'))
            return
          }
          try {
            const next = unwrap(await speech.catalog(new AbortController().signal))
            setCatalog(next)
            const defaults = {
              asrProvider: next.asrProvider ?? 'deepseek',
              ttsProvider: next.ttsProvider ?? 'deepseek',
            }
            const forms = ctx.get?.('configForms')
            let saved = null
            let snapshot = null
            if (forms && next.settingsNamespace) {
              const form = forms.get(next.settingsNamespace)
              formRef.current = form
              snapshot = form.getSnapshot()
              setFormState(snapshot)
              if (snapshot.status === 'ready' && snapshot.value) {
                saved = {
                  asrProvider: snapshot.value.asrProvider ?? defaults.asrProvider,
                  ttsProvider: snapshot.value.ttsProvider ?? defaults.ttsProvider,
                  speaker: snapshot.value.speaker ?? next.voice?.speaker ?? '',
                }
              }
            }
            setProviders(saved ?? defaults)
            const remote = ctx.remote
            if (next.credentialRefs && remote?.credentials) {
              try {
                const response = await remote.credentials.describe(Object.values(next.credentialRefs))
                if (response?.ok) {
                  const infos = response.value
                  setCredentials({
                    apiKey: { ref: next.credentialRefs.apiKey, ...infos[next.credentialRefs.apiKey] },
                    appId: { ref: next.credentialRefs.appId, ...infos[next.credentialRefs.appId] },
                    accessToken: { ref: next.credentialRefs.accessToken, ...infos[next.credentialRefs.accessToken] },
                  })
                }
              } catch (error) {
                // Older Hosts may not expose the credentials remote. The provider
                // form still works; only the secret inputs stay unavailable.
                setCredentials(null)
                setFailure(t('凭据控件暂不可用：请重启应用或更新 Host。', 'Credential controls are unavailable: restart the app or update the Host.'))
              }
            }
          } catch (error) {
            setFailure(String(error?.message ?? error))
          }
        }, [])

        React.useEffect(() => { void load() }, [load])

        const save = async () => {
          if (busy) return
          setBusy(true)
          setFailure('')
          setNote('')
          try {
            const remote = ctx.remote
            if (credentials && remote?.credentials) {
              for (const key of ['apiKey', 'appId', 'accessToken']) {
                const value = (draft[key] ?? '').trim()
                const info = credentials[key]
                if (!value || !info) continue
                if (info.writable === false) throw new Error(t(`${key} 是只读凭据`, `${key} is read-only`))
                const response = await remote.credentials.set(info.ref, value)
                if (!response?.ok) throw response?.error ?? new Error(t('凭据保存失败', 'Credential save failed'))
              }
            }
            const form = formRef.current
            if (form) {
              const snapshot = form.getSnapshot()
              if (snapshot.status === 'ready') {
                const current = snapshot.value ?? {}
                const ops = []
                if (providers.asrProvider && providers.asrProvider !== current.asrProvider) {
                  ops.push({ op: 'set', path: ['asrProvider'], value: providers.asrProvider })
                }
                if (providers.ttsProvider && providers.ttsProvider !== current.ttsProvider) {
                  ops.push({ op: 'set', path: ['ttsProvider'], value: providers.ttsProvider })
                }
                if (ops.length > 0) {
                  const accepted = await form.mutate(ops, snapshot.revision)
                  if (!accepted) throw new Error(t('语音服务拒绝了这组设置', 'The speech service refused these settings'))
                }
              }
            }
            setDraft({ apiKey: '', appId: '', accessToken: '' })
            setNote(t('已保存，重新开始通话后生效', 'Saved; restart the call to apply'))
            await load()
          } catch (error) {
            setFailure(String(error?.message ?? error))
          } finally {
            setBusy(false)
          }
        }

        const credentialField = (key, label) => {
          const info = credentials?.[key]
          return h('label', { style: styles.field },
            h('span', { style: styles.fieldLabel }, label),
            h('input', {
              type: 'password',
              value: draft[key],
              placeholder: info
                ? (info.configured ? t('已配置（留空保留）', 'Configured (leave empty to keep)') : t('未配置', 'Not configured'))
                : t('读取中…', 'Loading…'),
              onChange: event => setDraft({ ...draft, [key]: event.target.value }),
              style: styles.input,
              autoComplete: 'off',
            }),
          )
        }

        return h('div', { style: { display: 'grid', gap: 10 } },
          h('p', { style: styles.hint },
            t('这个插件自带语音服务，不依赖 Voice call 插件。豆包凭据保存在宿主凭据库，不会回显；DeepSeek 复用 Harness 的 API Key。',
              'This plugin ships its own speech stack and does not need the Voice call plugin. Doubao credentials are stored in the Host credential store and never echoed; DeepSeek reuses the Harness API key.')),

          h('div', { style: styles.statusBox },
            h('div', { style: styles.statusLine },
              h('span', { style: styles.fieldLabel }, t('状态', 'Status')),
              h('span', { style: styles.text }, catalog
                ? t('可用', 'Available')
                : failure ? t('不可用', 'Unavailable') : t('检查中…', 'Checking…')),
            ),
            catalog ? h('div', { style: styles.statusLine },
              h('span', { style: styles.fieldLabel }, t('识别 / 合成', 'ASR / TTS')),
              h('span', { style: styles.text }, `${providers.asrProvider || catalog.asrProvider || '—'} / ${providers.ttsProvider || catalog.ttsProvider || '—'}`),
            ) : null,
            failure ? h('div', { style: styles.error }, failure) : null,
          ),

          h('label', { style: styles.field },
            h('span', { style: styles.fieldLabel }, t('语音识别服务', 'Speech recognition')),
            h('select', {
              value: providers.asrProvider,
              onChange: event => setProviders({ ...providers, asrProvider: event.target.value }),
              style: styles.input,
            },
            h('option', { value: 'deepseek' }, t('DeepSeek（复用 Harness API Key）', 'DeepSeek (Harness API key)')),
            h('option', { value: 'doubao' }, t('豆包 / 火山引擎', 'Doubao / Volcengine')),
            ),
          ),
          h('label', { style: styles.field },
            h('span', { style: styles.fieldLabel }, t('语音合成服务', 'Speech synthesis')),
            h('select', {
              value: providers.ttsProvider,
              onChange: event => setProviders({ ...providers, ttsProvider: event.target.value }),
              style: styles.input,
            },
            h('option', { value: 'deepseek' }, t('DeepSeek（复用 Harness API Key）', 'DeepSeek (Harness API key)')),
            h('option', { value: 'doubao' }, t('豆包 / 火山引擎', 'Doubao / Volcengine')),
            ),
          ),

          credentialField('apiKey', t('豆包 API Key', 'Doubao API key')),
          credentialField('appId', t('App ID（旧控制台）', 'App ID (legacy console)')),
          credentialField('accessToken', t('Access Token（旧控制台）', 'Access token (legacy console)')),
          h('p', { style: styles.hint },
            t('API Key 优先；也可以填旧控制台的 App ID + Access Token。填写后点应用，保存到宿主凭据库；恢复默认不会删除凭据。',
              'The API key takes priority; alternatively use the legacy App ID + Access token. Apply stores them in the Host credential store; restoring defaults does not remove credentials.')),

          h('div', { style: { display: 'flex', alignItems: 'center', gap: 10 } },
            h('button', {
              type: 'button',
              disabled: busy,
              onClick: () => void save(),
              style: {
                height: 32, padding: '0 14px', borderRadius: 8, border: 0,
                background: '#2f6fed', color: '#fff', font: 'inherit', cursor: busy ? 'default' : 'pointer',
              },
            }, busy ? t('保存中…', 'Saving…') : t('应用', 'Apply')),
            note ? h('span', { style: styles.text }, note) : null,
          ),
        )
      }
    }

    /**
     * Settings page for the call preferences this plugin owns.
     * @param {any} ctx - client plugin context.
     * @returns {Function} React component.
     */
    function makeSettingsPage(ctx) {
      const ServiceSettings = makeServiceSettingsPage(ctx)
      return function VoiceGlobalSettings() {
        const [draft, setDraft] = React.useState(() => loadSettings())
        const [status, setStatus] = React.useState(null)
        const [note, setNote] = React.useState('')
        const [microphones, setMicrophones] = React.useState([])

        React.useEffect(() => {
          navigator.mediaDevices?.enumerateDevices?.().then(devices => {
            setMicrophones(devices.filter(device => device.kind === 'audioinput' && device.deviceId))
          }).catch(() => {})
        }, [])

        React.useEffect(() => {
          let cancelled = false
          const speech = speechHolder.service
          if (!speech) {
            setStatus({ available: false })
            return
          }
          void (async () => {
            try {
              const catalog = unwrap(await speech.catalog(new AbortController().signal))
              if (!cancelled) setStatus({ available: true, catalog })
            } catch (error) {
              if (!cancelled) setStatus({ available: false, error: String(error?.message ?? error) })
            }
          })()
          return () => { cancelled = true }
        }, [])

        const field = (label, key, options) => h('label', { style: styles.field },
          h('span', { style: styles.fieldLabel }, label),
          h('input', {
            ...options,
            value: draft[key],
            onChange: event => setDraft({ ...draft, [key]: options.type === 'number' ? Number(event.target.value) : event.target.value }),
            style: styles.input,
          }),
        )

        const save = () => {
          setDraft(saveSettings(draft))
          window.dispatchEvent(new Event('voice-global:skin-changed'))
          setNote(t('已保存', 'Saved'))
          setTimeout(() => setNote(''), 1600)
        }

        const section = label => h('h4', {
          style: { margin: '10px 0 0', fontSize: 13, fontWeight: 600 },
        }, label)

        return h('div', { style: styles.page },
          h('h3', { style: styles.h3 }, 'dsh-voice-global'),
          h('p', { style: styles.hint },
            t('常用设置放在上面，调参放高级设置；通话参数保存在本机浏览器里。',
              'Common settings first; tuning lives under Advanced. Call preferences are stored in this browser.')),

          section(t('语音服务', 'Speech service')),
          h(ServiceSettings, { key: 'service' }),

          section(t('通用设置', 'General')),
          h('label', { style: styles.field },
            h('span', { style: styles.fieldLabel }, t('外观皮肤', 'Skin')),
            h('select', {
              value: draft.skin || 'night',
              onChange: event => setDraft({ ...draft, skin: event.target.value }),
              style: styles.input,
            },
            h('option', { value: 'auto' }, t('跟随系统', 'Follow system')),
            h('option', { value: 'night' }, t('墨夜', 'Night')),
            h('option', { value: 'paper' }, t('纸白', 'Paper')),
            ),
          ),
          h('label', { style: styles.field },
            h('span', { style: styles.fieldLabel }, t('AI 工作时自动静音麦克风', 'Auto-mute while the agent works')),
            h('input', {
              type: 'checkbox',
              checked: draft.autoMuteWhileThinking !== false,
              onChange: event => setDraft({ ...draft, autoMuteWhileThinking: event.target.checked }),
            }),
            h('span', { style: styles.hint }, t('思考、跑工具时自动关麦；轮次结束或需要你回答时自动打开。点窗口里的「自动静音」可临时开麦。',
              'Muted while thinking or running tools; reopens when the turn ends or the agent asks you. Tap Auto-muted in the window to open early.')),
          ),
          field(t('快捷键', 'Shortcut'), 'hotkey', { type: 'text', placeholder: 'Alt+V' }),
          field(t('播放音量', 'Playback volume'), 'volume', { type: 'number', min: 0, max: 1, step: 0.05 }),
          h('div', { style: styles.field },
            h('span', { style: styles.fieldLabel }, t('麦克风', 'Microphone')),
            h('select', {
              value: draft.inputDevice || '',
              onChange: event => setDraft({ ...draft, inputDevice: event.target.value }),
              style: styles.input,
            },
            h('option', { value: '' }, t('系统默认', 'System default')),
            microphones.map(device => h('option', { key: device.deviceId, value: device.deviceId },
              device.label || t('未命名设备', 'Unnamed device'))),
            ),
          ),
          h('div', { style: styles.field },
            h('span', { style: styles.fieldLabel }, t('音色', 'Voice')),
            h('select', {
              value: draft.speaker || '',
              onChange: event => setDraft({ ...draft, speaker: event.target.value }),
              style: styles.input,
            },
            h('option', { value: '' }, t('跟随语音服务设置', 'Use the speech plugin setting')),
            (status?.catalog?.voices ?? []).map(voice => h('option', { key: voice.speaker, value: voice.speaker },
              `${voice.name} · ${voice.speaker}`)),
            ),
          ),

          h('details', { style: { marginTop: 4 } },
            h('summary', {
              style: { cursor: 'pointer', fontSize: 13, fontWeight: 600, padding: '8px 0' },
            }, t('高级设置', 'Advanced')),
            h('div', { style: { display: 'grid', gap: 10, paddingTop: 4 } },
              field(t('会话名前缀', 'Session title prefix'), 'sessionTitle', { type: 'text' }),
              field(t('会话预设（空=默认）', 'Agent preset (blank = default)'), 'agentPreset', { type: 'text', placeholder: 'voice or blank' }),
              field(t('断句静音（毫秒）', 'End-of-speech silence (ms)'), 'silenceMs', { type: 'number', min: 300, max: 4000, step: 50 }),
              field(t('预识别静音（毫秒，0=关闭）', 'Speculative recognition after silence (ms, 0 = off)'), 'prefillSilenceMs', { type: 'number', min: 0, max: 1000, step: 50 }),
              field(t('慢回复垫音（毫秒，0=关闭）', 'Filler after a slow reply (ms, 0 = off)'), 'fillerDelayMs', { type: 'number', min: 0, max: 5000, step: 100 }),
              field(t('收音阈值', 'Microphone threshold'), 'threshold', { type: 'number', min: 0.002, max: 0.2, step: 0.002 }),
              field(t('最短说话（毫秒）', 'Minimum speech (ms)'), 'minSpeechMs', { type: 'number', min: 0, max: 2000, step: 50 }),
              field(t('最长一句（毫秒）', 'Max utterance (ms)'), 'maxUtteranceMs', { type: 'number', min: 1000, max: 15000, step: 500 }),
              field(t('最多念几句（其余只显示）', 'Spoken sentences per reply'), 'maxSpokenSentences', { type: 'number', min: 1, max: 10, step: 1 }),
              field(t('单句最长字符', 'Max characters per sentence'), 'maxChars', { type: 'number', min: 60, max: 2000, step: 20 }),
              field(t('第一句开口字符（0=等句号）', 'First-chunk characters (0 = wait for a full stop)'), 'firstChunkChars', { type: 'number', min: 0, max: 80, step: 2 }),
              h('div', { style: styles.field },
                h('span', { style: styles.fieldLabel }, t('语气', 'Style')),
                h('select', {
                  value: draft.style || 'natural',
                  onChange: event => setDraft({ ...draft, style: event.target.value }),
                  style: styles.input,
                },
                ['natural', 'gentle', 'lively'].map(style => h('option', { key: style, value: style }, style)),
                ),
              ),
              field(t('语速（-50~100）', 'Speech rate (-50 to 100)'), 'speechRate', { type: 'number', min: -50, max: 100, step: 5 }),
              field(t('音调（-12~12）', 'Pitch (-12 to 12)'), 'pitch', { type: 'number', min: -12, max: 12, step: 1 }),
            ),
          ),

          h('div', { style: styles.actions },
            h('button', { type: 'button', onClick: save, style: styles.primary }, t('保存', 'Save')),
            h('button', {
              type: 'button',
              onClick: () => {
                localStorage.removeItem(SETTINGS_KEY)
                setDraft({ ...DEFAULT_SETTINGS })
                setNote(t('已恢复默认，点保存生效', 'Defaults restored — save to apply'))
              },
              style: styles.ghost,
            }, t('恢复默认', 'Restore defaults')),
            note ? h('span', { style: styles.hint }, note) : null,
          ),
        )
      }
    }

    /**
     * Record an activation step for diagnostics when the debug flag is set.
     * @param {string} message - step description.
     */
    function trace(message) {
      if (globalThis.localStorage?.getItem('dsh.voice-global.debug') !== '1') return
      globalThis.__vgTrace = globalThis.__vgTrace ?? []
      globalThis.__vgTrace.push(message)
      console.info(`[voice-global] ${message}`)
    }

    return {
      /**
       * Static declaration: the dynamic client runner activates a plugin only
       * from this exported list, and a plain function's properties are not
       * read. `remote.voiceSpeech` is declared so the runner lets this plugin
       * read the namespace; it only resolves once the Host has the speech
       * package at the profile root, which is why voice-call's nested copy had
       * to be hoisted.
       */
      inject: ['slots', 'sessions', 'remote', 'remote.credentials'],
      /**
       * Register the dock and the settings section.
       * @param {any} ctx - client plugin context with every declared service.
       */
      apply(ctx) {
        trace('apply:start')
        // One channel instance is shared by the sidebar entry and the call
        // window: either entry point controls the same call.
        const channel = new VoiceChannel(ctx)
        if (globalThis.localStorage?.getItem('dsh.voice-global.debug') === '1') {
          globalThis.__vgChannel = channel
        }
        ctx.effect(() => installStyles(), 'voice-global: styles')
        ctx.effect(() => attachDock(ctx, channel), 'voice-global: call window')
        const SidebarEntry = makeSidebarEntry(channel)
        let sidebarRegistered = false
        const entryTimer = setTimeout(() => {
          if (sidebarRegistered) return
          trace('sidebar:missing')
          window.dispatchEvent(new Event('voice-global:entry-failed'))
        }, 2500)
        const reportEntryFailure = error => {
          clearTimeout(entryTimer)
          trace(`sidebar:failed ${String(error?.message ?? error).slice(0, 80)}`)
          window.dispatchEvent(new Event('voice-global:entry-failed'))
        }
        try {
          ctx.slots.inject('sidebar.session.action', () => {
            try {
              const dispose = ctx.slots.register({
                name: 'sidebar.session.action',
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
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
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
