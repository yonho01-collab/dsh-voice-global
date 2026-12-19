/**
 * Queued PCM player; one instance per active call.
 *
 * Owns the playback queue only: decoding, scheduling and per-job cutting.
 * Synthesis and the call state machine live elsewhere.
 */
import { bytesOf, floatOfPcm16, sharedAudioContext } from './context.js'

export class Speaker {
  /**
   * @param {number} volume - initial playback volume, 0 through 1.
   */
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
   * @param {'answer'|'filler'|''} [kind] - what this audio is, so the call can
   *   tell a placeholder from the answer.
   * @returns {boolean} whether audio was actually scheduled.
   */
  append(audio, rate, tag = 0, kind = '') {
    const samples = floatOfPcm16(bytesOf(audio))
    // An empty chunk has nothing to play; it must not read as scheduled audio.
    if (samples.length === 0) return false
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
    this.sources.set(source, { source, gain, tag, kind })
    source.onended = () => {
      this.sources.delete(source)
      try { gain.disconnect() } catch { /* already detached */ }
      if (this.sources.size === 0) this.onIdle?.()
    }
    return true
  }

  /**
   * What kind of audio is currently queued or playing.
   *
   * An answer wins over a placeholder if both somehow overlap: the user is
   * hearing the answer, not the acknowledgement.
   * @returns {'answer'|'filler'|''} the active kind, empty when silent.
   */
  activeKind() {
    let filler = false
    for (const entry of this.sources.values()) {
      if (entry.kind === 'answer') return 'answer'
      if (entry.kind === 'filler') filler = true
    }
    return filler ? 'filler' : ''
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
   * A cached filler is appended in one burst, so by the time the real answer
   * arrives the speaker queue no longer knows the job; the tag is what lets
   * the placeholder stop while the previous turn's audio and the incoming
   * answer stay untouched.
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
