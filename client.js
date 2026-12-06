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

    /** Where the reusable voice-session id is remembered between page loads. */
    const SESSION_KEY = 'dsh.voice-global.session'
    /** Which Agent preset that remembered session was created with. */
    const PRESET_KEY = 'dsh.voice-global.session-preset'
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
      // delay to first sound. 0 disables it.
      fillerDelayMs: 1500,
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
        /** Pending-answer counter and its interval. */
        this.waitTimer = null
        /** Fallback utterance for a slow model. */
        this.fillerTimer = null
        /** The placeholder job, when one is playing or still queued. */
        this.fillerJob = null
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
      fillerText() {
        return t('嗯，我看一下。', 'Mm, let me look.')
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
        this.speaker = new Speaker(Number(this.settings.volume) || 1)
        this.speaker.onIdle = () => this.settlePlayback()
        this.update({
          phase: 'starting', error: null, userText: '', assistantText: '', recording: false,
          stage: '', waitedMs: 0, firstResponseMs: 0, latency: null,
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
        // Warm the cached filler while the user says their first sentence.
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
        this.update({ phase: 'idle', level: 0, error: null })
      }

      /**
       * Hang up and dial again on a brand-new session.
       *
       * One remembered session is right for a running conversation, but a
       * transcript that has been growing for hours makes every reply slower and
       * gives the model a backlog it has to read past. Clearing the remembered
       * id makes `openSession` mint a fresh one.
       * @returns {Promise<void>} resolves when the new call is up.
       */
      async startFresh() {
        if (this.state.phase !== 'idle') await this.stop(false, false)
        localStorage.removeItem(SESSION_KEY)
        localStorage.removeItem(PRESET_KEY)
        await this.start()
      }

      /** Create or reopen the dedicated voice session and watch its replies. */
      async openSession(generation = this.callGeneration) {
        const sessions = this.ctx.sessions
        // Everything below can await a host round trip. If the call was hung up
        // in the meantime this open belongs to nobody: never install its
        // binding, presence or subscription on the idle channel.
        const stale = () => generation !== this.callGeneration
        const preset = this.settings?.agentPreset || ''
        const storedPreset = localStorage.getItem(PRESET_KEY) ?? ''
        let stored = localStorage.getItem(SESSION_KEY)
        // A session keeps the preset it was created with, so switching presets
        // must start a fresh one instead of silently keeping the old persona.
        if (stored !== null && storedPreset !== preset) {
          trace(`session:preset-changed ${storedPreset || '(default)'} -> ${preset || '(default)'}`)
          localStorage.removeItem(SESSION_KEY)
          stored = null
        }
        // One stable identity for this browser: remembered across reloads, and
        // reused by the Host whenever that Session is still blank, so retrying
        // a failed call does not leave blank Sessions behind.
        let id = stored || `voice-global-${crypto.randomUUID()}`
        if (!stored) {
          localStorage.setItem(SESSION_KEY, id)
          localStorage.setItem(PRESET_KEY, preset)
        }
        let reference = null
        try {
          reference = sessions.retain(id, { source: 'voice-global' })
          await reference.ready
        } catch (error) {
          trace(`session:retain-failed ${String(error?.code ?? error?.message ?? error).slice(0, 120)}`)
          reference = null
        }
        // A retained Session without a live binding is not usable (the Host
        // never materialized it); treat it as absent instead of reusing it.
        if (reference !== null && !reference.binding) {
          trace('session:no-binding')
          try { reference.release() } catch { /* released */ }
          reference = null
        }
        if (stale()) {
          if (reference !== null) { try { reference.release() } catch { /* released */ } }
          return
        }
        if (reference === null) {
          // Either the Session is gone or the Host reported a conflict; asking
          // create with the same identity reuses it when it is reusable and
          // mints a fresh one otherwise.
          if (preset) {
            try {
              id = await sessions.create({ sessionId: id, agentPreset: preset })
            } catch (error) {
              // A profile without this preset must still be able to call; the
              // voice session then runs whatever the default preset is.
              trace(`session:preset-unsupported ${String(error?.code ?? error?.message ?? error).slice(0, 120)}`)
              this.update({ presetMissing: true })
              id = await sessions.create({ sessionId: id })
            }
          } else {
            id = await sessions.create({ sessionId: id })
          }
          reference = sessions.retain(id, { source: 'voice-global' })
          await reference.ready
          if (stale()) { try { reference.release() } catch { /* released */ } return }
          localStorage.setItem(SESSION_KEY, id)
          try { await reference.binding.session.rename(this.settings?.sessionTitle || t('语音频道', 'Voice channel')) } catch { /* title is optional */ }
        }
        if (stale()) {
          if (reference !== null) { try { reference.release() } catch { /* released */ } }
          return
        }
        this.reference = reference
        this.binding = this.reference.binding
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

      /** Fold one event-window publication into speakable text. */
      onEventWindow() {
        if (this.binding === null) return
        const snapshot = this.binding.eventSource.getSnapshot()
        const change = snapshot.change
        if (!change) return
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
            this.update({ phase: this.speaker?.playing ? 'speaking' : 'listening' })
          } else if (event.type === 'turn/end' || event.type === 'turn/failed') {
            this.flushReply()
          }
        }
        if (settled && this.speaker?.playing) this.update({ phase: 'speaking' })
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
            this.update({ phase: 'speaking' })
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
        if (this.speaker !== null) this.speaker.volume = clamped
        this.settings = saveSettings({ volume: clamped })
        this.update({})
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
     * Bind the dock component to one channel and one context.
     * @param {any} ctx - client plugin context.
     * @returns {Function} React component.
     */
    function makeDock(ctx) {
      const channel = new VoiceChannel(ctx)
      // Diagnostic hook, opt-in so ordinary use keeps no globals: setting
      // `dsh.voice-global.debug` to 1 exposes the channel on `__vgChannel`,
      // which lets a maintainer drive one utterance past the microphone.
      if (globalThis.localStorage?.getItem('dsh.voice-global.debug') === '1') {
        globalThis.__vgChannel = channel
      }

      /** @param {number} total - elapsed seconds. @returns {string} mm:ss. */
      function clockText(total) {
        const seconds = Math.max(0, Math.floor(Number(total) || 0))
        const mm = String(Math.floor(seconds / 60)).padStart(2, '0')
        const ss = String(seconds % 60).padStart(2, '0')
        return `${mm}:${ss}`
      }

      /** Five bars whose heights follow the microphone level. */
      function Waveform({ level, active }) {
        const bars = [0.45, 0.8, 1, 0.75, 0.5]
        return h('div', { style: styles.wave, 'aria-hidden': true },
          bars.map((scale, index) => {
            const amplitude = Math.min(1, Math.max(0.08, (active ? level : 0.12) * scale * 2.2))
            return h('span', {
              key: index,
              style: {
                ...styles.waveBar,
                height: `${Math.round(6 + amplitude * 26)}px`,
                opacity: active ? 1 : 0.35,
              },
            })
          }),
        )
      }

      function VoiceDock() {
        const [, force] = React.useState(0)
        const [menuOpen, setMenuOpen] = React.useState(false)
        const state = channel.getSnapshot()

        React.useEffect(() => {
          const unsubscribe = channel.subscribe(() => force(value => value + 1))
          const onKey = event => {
            if (!matchesHotkey(event, loadSettings().hotkey)) return
            if (channel.getSnapshot().phase === 'idle') void channel.start()
            else void channel.stop()
          }
          window.addEventListener('keydown', onKey)
          return () => { unsubscribe(); window.removeEventListener('keydown', onKey) }
        }, [])

        const active = state.phase !== 'idle'
        const label = state.recording
          ? t('你在说…', 'You are speaking…')
          : {
            starting: t('连接中', 'Connecting'),
            listening: t('在听', 'Listening'),
            thinking: t('思考中', 'Thinking'),
            speaking: t('AI 说话中', 'AI speaking'),
            error: t('出错', 'Error'),
            idle: t('语音', 'Voice'),
          }[state.phase] ?? ''
        const speaking = state.phase === 'speaking'
        const listening = state.phase === 'listening'

        if (!active) {
          return h('div', { style: styles.layer, 'data-testid': 'voice-global-layer' },
            h('div', { style: styles.root, 'data-testid': 'voice-global-idle' },
              h('button', {
                type: 'button',
                title: t('开始语音通话（⌥V）', 'Start a voice call (⌥V)'),
                onClick: () => void channel.start(),
                style: styles.startButton,
              },
              h('span', { style: styles.startIcon }, phoneIcon(false)),
              h('span', null, t('语音通话', 'Voice call')),
              ),
            ),
          )
        }

        return h('div', { style: styles.layer, 'data-testid': 'voice-global-active' },
          h('div', { style: styles.callCard },
            h('div', { style: styles.callHeader },
              h('span', { style: styles.callStatusDot(speaking, state.phase) }),
              h('span', { style: styles.callStatusText }, label),
              h('span', { style: styles.callTimer, 'data-testid': 'voice-global-timer' }, clockText(state.duration)),
            ),

            h('div', { style: styles.callBody },
              h(Waveform, { level: state.level, active: listening || speaking }),
              h('div', { style: styles.callHint },
                state.recording
                  ? t('说完停一下就会发送', 'Pause when done and it sends')
                  : speaking ? t('开口说话可以打断', 'Speak to interrupt')
                    : listening ? t('直接说话，停顿后自动发送', 'Just talk; a pause sends it')
                      : t('处理中…', 'Working…'),
              ),
              state.presetMissing ? h('div', { style: styles.callHint }, t('口语预设未生效，重启应用后会自动用上', 'Spoken preset inactive — restart the app to apply it')) : null,
              state.truncated ? h('div', { style: styles.callHint }, t('这段话后面还有内容，展开看文字', 'More was written than spoken — expand to read')) : null,
              state.error ? h('div', { style: styles.callError }, state.error) : null,
              (state.userText || state.assistantText) ? h('div', { style: styles.transcript },
                state.userText ? h('div', { style: styles.transcriptRow },
                  h('span', { style: styles.transcriptRole }, t('你', 'You')),
                  h('span', { style: styles.transcriptText }, state.userText),
                ) : null,
                state.assistantText ? h('div', { style: styles.transcriptRow },
                  h('span', { style: styles.transcriptRole }, 'AI'),
                  h('span', { style: styles.transcriptText }, state.assistantText),
                ) : null,
              ) : null,
            ),

            h('div', { style: styles.callActions },
              h('button', {
                type: 'button',
                title: menuOpen ? t('收起', 'Collapse') : t('更多', 'More'),
                onClick: () => setMenuOpen(value => !value),
                style: styles.circleButton,
              }, menuOpen ? '⌄' : '⋯'),
              h('button', {
                type: 'button',
                title: t('挂断（⌥V）', 'Hang up (⌥V)'),
                onClick: () => void channel.stop(),
                style: styles.hangupButton,
              }, phoneIcon(true)),
            ),

            menuOpen ? h('div', { style: styles.sheet },
              state.phase === 'error' ? h('button', {
                type: 'button',
                onClick: () => void channel.start(),
                style: styles.sheetButton,
              }, t('重试', 'Retry')) : null,
              h('label', { style: styles.sheetRow },
                h('span', { style: styles.sheetLabel }, t('音量', 'Volume')),
                h('input', {
                  type: 'range', min: 0, max: 1, step: 0.05,
                  defaultValue: String(loadSettings().volume ?? 1),
                  onChange: event => channel.setVolume(Number(event.target.value)),
                  style: styles.sheetSlider,
                }),
              ),
            ) : null,
          ),
        )
      }

      return VoiceDock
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
     * Mount the call dock as plain DOM on document.body.
     *
     * The slot system renders inside the frame's overlay layer, which the
     * conversation column paints over: the control was present, visible to the
     * DOM but not to the user and not clickable. A body-level fixed layer with
     * the maximum z-index sidesteps that stacking context entirely.
     * @param {any} ctx - client plugin context.
     * @returns {() => void} disposer.
     */
    function attachDock(ctx) {
      // Host-side or test runs have no DOM; the call UI simply does not exist there.
      if (typeof document === 'undefined' || typeof document.body === 'undefined') return () => {}
      const channel = new VoiceChannel(ctx)
      if (globalThis.localStorage?.getItem('dsh.voice-global.debug') === '1') {
        globalThis.__vgChannel = channel
      }

      /** @returns {HTMLElement} a styled element. */
      const mk = (tag, css, text) => {
        const node = document.createElement(tag)
        if (css) node.style.cssText = css
        if (text !== undefined) node.textContent = text
        return node
      }

      const host = mk('div', 'position:fixed;inset:0;pointer-events:none;z-index:2147483647')
      host.setAttribute('data-testid', 'voice-global-layer')
      const mount = mk('div', 'position:absolute;right:24px;bottom:110px;pointer-events:auto;font:inherit')
      host.appendChild(mount)
      // A window-level strip that says whose turn it is. The card is 236 px wide
      // and usually collapsed, so "is it me or is it the AI" was a guess.
      const strip = mk('div', 'position:fixed;left:50%;bottom:104px;transform:translateX(-50%);display:none;align-items:center;gap:8px;height:28px;padding:0 12px;border-radius:14px;background:rgba(24,24,27,.86);color:#fff;font:inherit;font-size:12px;font-weight:500;letter-spacing:.2px;white-space:nowrap;pointer-events:none')
      strip.setAttribute('data-testid', 'voice-global-strip')
      const stripDot = mk('span', 'width:7px;height:7px;border-radius:4px;background:#3b82f6;flex:none')
      const stripText = mk('span', '')
      strip.appendChild(stripDot)
      strip.appendChild(stripText)
      host.appendChild(strip)
      document.body.appendChild(host)

      let sheetOpen = false
      let built = ''
      /**
       * Last painted values. The channel publishes on every audio level frame
       * and on a 200 ms wait clock; rebuilding the dock DOM each time is pure
       * main-thread jank during the exact window that must stay smooth. Only
       * the parts that actually changed are touched.
       */
      const paint = { label: '', hint: '', timer: '', tone: '', transcript: '', sheet: '', level: -1, active: null }

      const ICON_UP = 'M6.6 3.8a2 2 0 0 1 2.7.5l1.4 2a2 2 0 0 1-.3 2.6l-.8.7c.5 1.5 1.7 2.7 3.2 3.2l.7-.8a2 2 0 0 1 2.6-.3l2 1.4a2 2 0 0 1 .5 2.7l-1 1.4a2.4 2.4 0 0 1-2.5 1C9.8 17.6 6.4 14.2 5 8.9a2.4 2.4 0 0 1 1-2.5z'
      /** @returns {SVGElement} the handset glyph. */
      const phone = down => {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
        svg.setAttribute('viewBox', '0 0 24 24')
        svg.setAttribute('width', '16')
        svg.setAttribute('height', '16')
        svg.style.cssText = `display:block;transform:${down ? 'rotate(135deg)' : 'none'}`
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
        path.setAttribute('d', ICON_UP)
        path.setAttribute('fill', 'currentColor')
        svg.appendChild(path)
        return svg
      }

      /** mm:ss for the call clock. @param {number} total - seconds. */
      const clock = total => {
        const seconds = Math.max(0, Math.floor(Number(total) || 0))
        return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
      }

      const statusLabel = state => state.recording
        ? t('你在说…', 'You are speaking…')
        : ({
          starting: t('连接中', 'Connecting'),
          listening: t('在听', 'Listening'),
          thinking: t('思考中', 'Thinking'),
          speaking: t('AI 说话中', 'AI speaking'),
          error: t('出错', 'Error'),
          idle: t('语音', 'Voice'),
        }[state.phase] ?? '')

      /** Build the idle button or the live call card for the current snapshot. */
      function render() {
        const state = channel.getSnapshot()
        const key = state.phase === 'idle' ? 'idle' : 'call'
        if (built !== key) {
          mount.replaceChildren()
          built = key
          if (key === 'idle') {
            const button = mk('button', 'display:inline-flex;align-items:center;gap:8px;height:40px;padding:0 16px 0 12px;border-radius:20px;border:1px solid rgba(47,111,237,.55);background:#2f6fed;color:#fff;font:inherit;font-size:13px;font-weight:600;cursor:pointer;box-shadow:0 4px 14px rgba(47,111,237,.35)')
            button.type = 'button'
            button.title = t('开始语音通话（⌥V）', 'Start a voice call (⌥V)')
            button.setAttribute('data-testid', 'voice-global-idle')
            button.appendChild(phone(false))
            button.appendChild(mk('span', '', t('语音通话', 'Voice call')))
            button.addEventListener('click', () => void channel.start())
            mount.appendChild(button)
          } else {
            const card = mk('div', 'width:236px;border-radius:18px;padding:12px 14px 10px;background:#fff;color:#111;border:1px solid rgba(0,0,0,.1);box-shadow:0 12px 36px rgba(0,0,0,.18);font:inherit')
            card.setAttribute('data-testid', 'voice-global-active')
            const header = mk('div', 'display:flex;align-items:center;gap:8px')
            const dot = mk('span', 'width:8px;height:8px;border-radius:4px;background:#3b82f6')
            header.appendChild(dot)
            const label = mk('span', 'flex:1;font-size:13px;font-weight:600')
            header.appendChild(label)
            const timer = mk('span', 'font-size:13px;opacity:.6;font-variant-numeric:tabular-nums;letter-spacing:.3px')
            timer.setAttribute('data-testid', 'voice-global-timer')
            header.appendChild(timer)
            card.appendChild(header)
            const body = mk('div', 'display:grid;gap:8px;justify-items:center;padding:10px 0 6px')
            const wave = mk('div', 'display:flex;align-items:center;gap:4px;height:34px')
            const bars = []
            for (const scale of [0.45, 0.8, 1, 0.75, 0.5]) {
              const bar = mk('span', 'display:block;width:4px;border-radius:2px;background:#2f6fed;height:10px;transition:height .12s ease-out')
              bar.dataset.scale = String(scale)
              bars.push(bar)
              wave.appendChild(bar)
            }
            body.appendChild(wave)
            const hint = mk('div', 'font-size:11.5px;opacity:.62;text-align:center')
            body.appendChild(hint)
            const transcript = mk('div', 'width:100%;display:grid;gap:4px;max-height:92px;overflow:auto;padding:6px 8px;border-radius:10px;background:rgba(127,127,127,.08);font-size:11.5px')
            body.appendChild(transcript)
            card.appendChild(body)
            const actions = mk('div', 'display:flex;align-items:center;justify-content:center;gap:14px;padding-top:4px')
            const more = mk('button', 'width:34px;height:34px;border-radius:17px;border:1px solid rgba(0,0,0,.12);background:transparent;color:inherit;font-size:15px;cursor:pointer;opacity:.7', '⋯')
            more.type = 'button'
            more.title = t('更多', 'More')
            more.addEventListener('click', () => { sheetOpen = !sheetOpen; render() })
            const hang = mk('button', 'width:46px;height:34px;border-radius:17px;border:none;background:#e5484d;color:#fff;cursor:pointer;display:grid;place-items:center')
            hang.type = 'button'
            hang.title = t('挂断（⌥V）', 'Hang up (⌥V)')
            hang.appendChild(phone(true))
            hang.addEventListener('click', () => void channel.stop())
            actions.appendChild(more)
            actions.appendChild(hang)
            card.appendChild(actions)
            // Collapsed by default: an empty bordered strip below the buttons
            // reads as an unfinished card.
            const sheet = mk('div', 'display:none;gap:8px;margin-top:8px;padding-top:8px;border-top:1px solid rgba(0,0,0,.08);font-size:11.5px')
            card.appendChild(sheet)
            mount.appendChild(card)
            mount.__ui = { label, timer, bars, hint, transcript, sheet, dot }
            paint.label = ''
            paint.hint = ''
            paint.timer = ''
            paint.tone = ''
            paint.transcript = ''
            paint.sheet = ''
            paint.level = -1
            paint.active = null
          }
        }

        if (built === 'idle') {
          strip.style.display = 'none'
          return
        }
        const ui = mount.__ui
        const speaking = state.phase === 'speaking'
        const listening = state.phase === 'listening'
        // While the user is talking, that is the truth: a leftover stage from
        // the previous utterance must not label the card "transcribing".
        const label = state.recording
          ? statusLabel(state)
          : state.stage === 'transcribing'
            ? t('识别中', 'Transcribing')
            : state.stage === 'queued'
              ? t('等上一轮', 'After previous answer')
              : state.stage === 'sent' ? t('等待回答', 'Waiting') : statusLabel(state)
        if (paint.label !== label) {
          ui.label.textContent = label
          paint.label = label
        }
        const tone = state.phase === 'error' ? '#d9534f' : speaking ? '#2f9e6e' : state.recording ? '#f0a020' : '#3b82f6'
        if (paint.tone !== tone) {
          ui.dot.style.background = tone
          ui.dot.style.boxShadow = `0 0 0 4px ${tone}26`
          paint.tone = tone
        }
        const timer = clock(state.duration)
        if (paint.timer !== timer) {
          ui.timer.textContent = timer
          paint.timer = timer
        }
        const level = state.recording || listening || speaking ? Math.min(1, state.level || 0) : 0
        const active = state.recording || speaking
        if (paint.level !== level || paint.active !== active) {
          for (const bar of ui.bars) {
            const scale = Number(bar.dataset.scale)
            bar.style.height = `${Math.round(6 + Math.min(1, Math.max(0.08, level * scale * 1.35)) * 26)}px`
            bar.style.opacity = active ? '1' : '0.4'
          }
          paint.level = level
          paint.active = active
        }
        const waited = Math.max(0, Math.round((state.waitedMs || 0) / 100) / 10)
        // The last turn's time-to-first-audio is the one number the user can act
        // on: it says whether to tune the endpoint or the spoken-sentence budget.
        const lastAudio = Number(state.firstResponseMs || 0)
        const latencySuffix = lastAudio > 0
          ? t(` · 首响 ${(lastAudio / 1000).toFixed(1)}s`, ` · first audio ${(lastAudio / 1000).toFixed(1)}s`)
          : ''
        const hint = state.recording
          ? t('说完停一下就会发送', 'Pause when done and it sends')
          : speaking ? t('开口说话可以打断', 'Speak to interrupt')
            : listening ? t('直接说话，停顿后自动发送', 'Just talk; a pause sends it') + latencySuffix
              : state.stage === 'transcribing'
                ? t(`正在识别你的话… ${waited.toFixed(1)}s`, `Transcribing… ${waited.toFixed(1)}s`)
                : state.stage === 'queued'
                  ? t('已听到，等上一轮回答完再发送', 'Heard you; sending after the previous answer')
                  : state.stage === 'sent'
                    ? t(`已发送，等它回答 ${waited.toFixed(1)}s`, `Sent, waiting for the answer ${waited.toFixed(1)}s`)
                    : t('处理中…', 'Working…')
        if (paint.hint !== hint) {
          ui.hint.textContent = hint
          paint.hint = hint
        }
        // Whose turn is it: the user speaking, the recogniser working, the model
        // thinking, the assistant talking, or free again.
        const turn = state.recording
          ? t('在听你说…', 'Listening to you…')
          : state.stage === 'transcribing'
            ? t(`识别中… ${waited.toFixed(1)}s`, `Transcribing… ${waited.toFixed(1)}s`)
            : state.stage === 'queued'
              ? t('等上一轮答完', 'After the previous answer')
              : state.stage === 'sent'
                ? t(`正在准备回答… ${waited.toFixed(1)}s`, `Preparing the answer… ${waited.toFixed(1)}s`)
                : speaking
                  ? t('AI 在说，开口可打断', 'AI speaking — talk to interrupt')
                  : listening ? t('该你说了', 'Your turn') : label
        const turnTone = state.phase === 'error' ? '#d9534f' : speaking ? '#2f9e6e' : state.recording ? '#f0a020' : '#3b82f6'
        if (paint.turn !== turn || paint.turnTone !== turnTone) {
          stripText.textContent = turn
          stripDot.style.background = turnTone
          paint.turn = turn
          paint.turnTone = turnTone
        }
        strip.style.display = 'flex'
        const transcriptSig = [state.userText, state.assistantText, state.truncated, state.error].join('\u0000')
        if (paint.transcript !== transcriptSig) {
          paint.transcript = transcriptSig
          ui.transcript.replaceChildren()
          if (state.userText) {
            const row = mk('div', 'display:flex;gap:6px;align-items:baseline')
            row.appendChild(mk('span', 'opacity:.5;min-width:20px', t('你', 'You')))
            row.appendChild(mk('span', 'flex:1;white-space:pre-wrap;word-break:break-word', state.userText))
            ui.transcript.appendChild(row)
          }
          if (state.assistantText) {
            const row = mk('div', 'display:flex;gap:6px;align-items:baseline')
            row.appendChild(mk('span', 'opacity:.5;min-width:20px', 'AI'))
            row.appendChild(mk('span', 'flex:1;white-space:pre-wrap;word-break:break-word', state.assistantText.slice(0, 400)))
            ui.transcript.appendChild(row)
          }
          if (state.truncated) ui.transcript.appendChild(mk('div', 'opacity:.6', t('后面还有内容，展开看文字', 'More text than spoken')))
          if (state.error) ui.transcript.appendChild(mk('div', 'color:#c0392b;word-break:break-word', state.error))
        }
        const latency = state.latency
        const sheetSig = [sheetOpen, state.phase === 'error', latency?.total ?? '', latency?.asr ?? '', latency?.model ?? '', latency?.tts ?? ''].join('|')
        ui.sheet.style.display = sheetOpen ? 'grid' : 'none'
        if (paint.sheet !== sheetSig) {
          paint.sheet = sheetSig
          ui.sheet.replaceChildren()
          if (sheetOpen) {
            const row = mk('div', 'display:flex;align-items:center;gap:8px')
            row.appendChild(mk('span', 'opacity:.6;min-width:28px', t('音量', 'Volume')))
            const slider = mk('input', 'flex:1')
            slider.type = 'range'
            slider.min = '0'
            slider.max = '1'
            slider.step = '0.05'
            slider.value = String(loadSettings().volume ?? 1)
            slider.addEventListener('input', event => channel.setVolume(Number(event.target.value)))
            row.appendChild(slider)
            ui.sheet.appendChild(row)
            if (latency && Number.isFinite(latency.total)) {
              // Two lines on purpose: the card is 236 px wide and the combined
              // line used to run off the right edge instead of wrapping.
              const parts = []
              if (Number.isFinite(latency.asr)) parts.push(t(`识别 ${(latency.asr / 1000).toFixed(1)}`, `asr ${(latency.asr / 1000).toFixed(1)}`))
              if (Number.isFinite(latency.model)) parts.push(t(`模型 ${(latency.model / 1000).toFixed(1)}`, `model ${(latency.model / 1000).toFixed(1)}`))
              if (Number.isFinite(latency.tts)) parts.push(t(`合成 ${(latency.tts / 1000).toFixed(1)}`, `tts ${(latency.tts / 1000).toFixed(1)}`))
              ui.sheet.appendChild(mk('div', 'opacity:.62;line-height:1.5;text-align:center;font-size:11px',
                t(`上一轮首响 ${(latency.total / 1000).toFixed(1)}s`, `Last turn: ${(latency.total / 1000).toFixed(1)}s`)))
              ui.sheet.appendChild(mk('div', 'opacity:.5;line-height:1.5;text-align:center;font-size:10.5px',
                parts.join(' · ')))
            }
            const fresh = mk('button', 'padding:6px 10px;border-radius:8px;border:1px solid rgba(0,0,0,.12);background:transparent;color:inherit;font-size:12px;cursor:pointer', t('新开一条会话', 'New session'))
            fresh.type = 'button'
            fresh.addEventListener('click', () => void channel.startFresh())
            ui.sheet.appendChild(fresh)
            if (state.phase === 'error') {
              const retry = mk('button', 'padding:6px 10px;border-radius:8px;border:1px solid rgba(0,0,0,.12);background:transparent;color:inherit;font-size:12px;cursor:pointer', t('重试', 'Retry'))
              retry.type = 'button'
              retry.addEventListener('click', () => void channel.start())
              ui.sheet.appendChild(retry)
            }
          }
        }
      }

      const onKey = event => {
        if (!matchesHotkey(event, loadSettings().hotkey)) return
        if (channel.getSnapshot().phase === 'idle') void channel.start()
        else void channel.stop()
      }
      window.addEventListener('keydown', onKey)
      const unsubscribe = channel.subscribe(render)
      render()

      return () => {
        unsubscribe()
        window.removeEventListener('keydown', onKey)
        host.remove()
        void channel.stop()
      }
    }

    /**
     * Settings page for the call preferences this plugin owns.
     * @param {any} ctx - client plugin context.
     * @returns {Function} React component.
     */
    function makeSettingsPage(ctx) {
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
          setNote(t('已保存', 'Saved'))
          setTimeout(() => setNote(''), 1600)
        }

        return h('div', { style: styles.page },
          h('h3', { style: styles.h3 }, t('语音频道', 'Voice channel')),
          h('p', { style: styles.hint },
            t('这些是通话侧参数，保存在本机浏览器里；厂商、音色和凭据属于语音服务，仍在「设置 → 语音通话」里改。',
              'Call-side preferences stored in this browser. Provider, voice and credentials belong to the speech plugin under Settings → Voice call.')),

          h('div', { style: styles.statusBox },
            h('div', { style: styles.statusLine },
              h('span', { style: styles.fieldLabel }, t('语音服务', 'Speech service')),
              h('span', { style: styles.text }, status === null
                ? t('检查中…', 'Checking…')
                : status.available
                  ? t('可用', 'Available')
                  : t('不可用', 'Unavailable')),
            ),
            status?.available && status.catalog
              ? h('div', null,
                h('div', { style: styles.statusLine },
                  h('span', { style: styles.fieldLabel }, t('识别 / 合成', 'ASR / TTS')),
                  h('span', { style: styles.text }, `${status.catalog.asrProvider ?? '—'} / ${status.catalog.ttsProvider ?? '—'}`),
                ),
                h('div', { style: styles.statusLine },
                  h('span', { style: styles.fieldLabel }, t('音色', 'Voice')),
                  h('span', { style: styles.text }, status.catalog.voice?.speaker ?? '—'),
                ),
                h('div', { style: styles.statusLine },
                  h('span', { style: styles.fieldLabel }, t('合成采样率', 'Sample rate')),
                  h('span', { style: styles.text }, `${status.catalog.sampleRate ?? '—'} Hz`),
                ),
              )
              : status?.error ? h('div', { style: styles.error }, status.error) : null,
          ),

          field(t('快捷键', 'Shortcut'), 'hotkey', { type: 'text', placeholder: 'Alt+V' }),
          field(t('会话名', 'Session title'), 'sessionTitle', { type: 'text' }),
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

          h('div', { style: styles.actions },
            h('button', { type: 'button', onClick: save, style: styles.primary }, t('保存', 'Save')),
            h('button', {
              type: 'button',
              onClick: () => {
                // Clear overrides and reset the draft; the page never persists
                // on its own, saving stays an explicit action.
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
      inject: ['slots', 'sessions', 'remote'],
      /**
       * Register the dock and the settings section.
       * @param {any} ctx - client plugin context with every declared service.
       */
      apply(ctx) {
        trace('apply:start')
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
        ctx.effect(() => attachDock(ctx), 'voice-global: dock')
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'voice-global',
          order: 30,
          label: () => t('语音频道', 'Voice channel'),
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
