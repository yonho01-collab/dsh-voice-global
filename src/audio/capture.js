/**
 * Microphone capture and the per-frame side effects of a call.
 */
import { trace } from '../shared/debug.js'
import { t } from '../shared/i18n.js'
import { loadSettings } from '../shared/settings.js'
import { PREROLL_MS } from '../shared/constants.js'
import { loudness, wavOfFrames } from './context.js'

export async function openMicrophone(channel) {
        const settings = channel.settings ?? loadSettings()
        const deviceId = settings.inputDevice
        const audio = {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
        }
        const stream = await navigator.mediaDevices.getUserMedia({ audio })
        channel.stream = stream
        const context = channel.speaker.contextOf()
        channel.deviceRate = context.sampleRate
        channel.source = context.createMediaStreamSource(stream)
        channel.analyser = context.createAnalyser()
        channel.analyser.fftSize = 1024
        channel.source.connect(channel.analyser)
        const processor = context.createScriptProcessor(2048, 1, 1)
        channel.processor = processor
        processor.onaudioprocess = event => { channel.onFrame(event.inputBuffer.getChannelData(0), context.sampleRate) }
        // The processor must be pulled by the destination, but routing the
        // microphone back to the speakers would echo: sink it through silence.
        const sink = context.createGain()
        sink.gain.value = 0
        channel.sink = sink
        channel.source.connect(processor)
        processor.connect(sink)
        sink.connect(context.destination)
      }

      /**
       * Classify one analysis frame and drive recording or barge-in.
       * @param {Float32Array} frame - time-domain samples.
       * @param {number} rate - context sample rate in Hz.
       */

export function onFrame(channel, frame, rate) {
        // Auto-mute has to drop frames here, not only flip the label: otherwise
        // speech during a turn still reaches the recognizer and the model.
        if (channel.micIsMuted()) {
          if (channel.state.level !== 0) channel.update({ level: 0 })
          return
        }
        const catalog = channel.catalog ?? {}
        const settings = channel.settings ?? loadSettings()
        // The speech provider rejects recordings longer than its own limit
        // (15 s by default, payload plus a small safety margin), and an
        // oversized utterance would simply be lost. Stop a little earlier and
        // submit what was said instead.
        const serverLimit = Number(catalog.maxUtteranceMs ?? 15000)
        const maxUtteranceMs = Math.max(1000, Math.min(Number(settings.maxUtteranceMs ?? serverLimit), serverLimit) - 500)
        const frameMs = (frame.length / rate) * 1000
        const level = loudness(frame)
        if (!channel.recording && level > 0.002) channel.update({ level: Math.min(1, level * 14) })
        // The pre-roll keeps what was said before the onset was credible; the
        // detector below only decides when it is credible.
        if (!channel.recording) {
          channel.preroll.push(new Float32Array(frame))
          const keep = Math.ceil(PREROLL_MS / frameMs)
          if (channel.preroll.length > keep) channel.preroll.shift()
        }
        const result = channel.endpoint.push({
          level,
          frameMs,
          nowMs: Date.now(),
          recording: channel.recording,
          threshold: Number(settings.threshold ?? catalog.threshold ?? 0.012),
          silenceMs: Number(settings.silenceMs ?? catalog.silenceMs ?? 900),
          minSpeechMs: Number(settings.minSpeechMs ?? catalog.minSpeechMs ?? 0),
          maxUtteranceMs,
          calibrationEnd: channel.calibrateUntil,
          playing: channel.speaker?.playing === true,
          speaking: channel.state.phase === 'speaking',
          playbackGuardUntil: channel.playbackGuardUntil,
          lastPlaybackAt: channel.lastPlaybackAt,
        })

        if (channel.recording) {
          channel.utterance.push(new Float32Array(frame))
          if (result.voiced) {
            // Speech resumed after a provisional request: the transcript it is
            // working on ends mid-sentence and must never be submitted.
            channel.dropSpeculation('resumed')
          } else {
            // While the endpoint timer still runs, recognition can already work
            // on the audio captured so far. The result is only used if silence
            // lasts to the endpoint, so the guess is free when it is right.
            channel.maybeSpeculate(settings)
          }
          if (result.event === 'endpoint' || result.event === 'max-length') {
            trace(`utterance:end ${Math.round(channel.endpoint.elapsedMs)}ms of ${Math.round(maxUtteranceMs)}ms (silent ${Math.round(channel.endpoint.silentMs)})`)
            channel.finishUtterance()
          }
          return
        }

        if (result.event === 'onset') {
          channel.beginUtterance()
          return
        }
        if (result.event === 'barge-in') {
          // Real barge-in: drop the queued voice and steer the running turn.
          channel.cutSpeech()
          channel.clearFiller()
          channel.interrupted = true
          // The answer that was already streaming belongs to the abandoned
          // turn; keep it on screen but never let its remaining sentences play
          // over the user's new question.
          channel.muted = true
          channel.update({ phase: 'listening' })
          channel.beginUtterance()
        }
      }

      /** Promote the pre-roll buffer into a fresh utterance. */

export function beginUtterance(channel) {
        channel.recording = true
        // A placeholder armed for the previous turn loses its meaning the
        // moment the user starts talking again.
        channel.clearFiller()
        channel.dropSpeculation('new-utterance')
        channel.speculationCount = 0
        channel.update({ recording: true })
        channel.utterance = channel.preroll.slice()
        channel.preroll = []
        channel.endpoint.resetUtterance()
        channel.turnMarks = null
        channel.update({ phase: 'listening' })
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

export function finishUtterance(channel) {
        if (!channel.recording) return
        channel.recording = false
        channel.update({ recording: false })
        channel.endpoint.resetUtterance()
        const frames = channel.utterance
        channel.utterance = []
        if (frames.length === 0) return
        const rate = channel.deviceRate || 48000
        // The provisional request, if any, already covers exactly the speech in
        // this recording; its trailing silence adds nothing to recognize.
        const speculative = channel.speculation
        channel.speculation = null
        channel.turnMarks = { endAt: Date.now() }
        // A blip at the endpoint says "captured" while recognition runs, without
        // waiting for the transcript before any feedback exists.
        channel.playTick()
        void channel.recognize(wavOfFrames(frames, rate), speculative)
      }

      /**
       * Transcribe one utterance and submit it to the voice session.
       * @param {string} wavBase64 - canonical base64 16 kHz WAV.
       * @param {{ promise: Promise<string> } | null} speculative - provisional
       *   transcript started during the endpoint wait, when one exists.
       */

export function playTick(channel) {
        try {
          // The blip itself can leak into the microphone; it must not be read
          // as the start of the user's next turn.
          channel.playbackGuardUntil = Math.max(channel.playbackGuardUntil, Date.now() + 180)
          const context = channel.speaker?.contextOf() ?? sharedAudioContext()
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

export async function waitForSpeech(channel, timeoutMs = 6000) {
        const deadline = Date.now() + timeoutMs
        while (Date.now() < deadline) {
          const found = channel.speech()
          if (found !== null) {
            trace('speech:waited')
            return found
          }
          await new Promise(resolve => setTimeout(resolve, 150))
        }
        return null
      }

      /** Tell the Host this session is on a call, so it injects the call prompt. */

export function cutSpeech(channel) {
        channel.speakGeneration += 1
        channel.lastPlaybackAt = 0
        const jobs = channel.jobs
        channel.jobs = []
        for (const job of jobs) {
          job.done = true
          try { job.controller.abort() } catch { /* stream already gone */ }
          channel.wakeJob(job)
          job.resolve?.()
        }
        channel.fillerJob = null
        channel.speaker?.stop()
        // Nothing of ours is scheduled any more; the kind must say so.
        if (channel.state.speakingKind !== '') channel.update({ speakingKind: '' })
      }

      /** Run the call timer and publish elapsed seconds once per tick. */
