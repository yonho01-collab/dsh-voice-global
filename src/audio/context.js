/**
 * Audio primitives shared by capture, playback and synthesis.
 *
 * Pure helpers plus the single page-wide AudioContext. Kept out of the channel
 * so `audio/speaker.js` can decode and schedule without reaching into it.
 */

/** One AudioContext for the whole page, created on first use. */
export const audioRuntime = { context: null }

/**
 * The page-wide AudioContext.
 * @returns {AudioContext} a running context.
 */
export function sharedAudioContext() {
  if (audioRuntime.context === null || audioRuntime.context.state === 'closed') audioRuntime.context = new AudioContext()
  if (audioRuntime.context.state === 'suspended') void audioRuntime.context.resume()
  return audioRuntime.context
}

/**
 * Decode canonical base64 into bytes.
 * @param {string} value - base64 payload.
 * @returns {Uint8Array} decoded bytes.
 */
export function bytesOf(value) {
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
export function base64Of(bytes) {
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
export function floatOfPcm16(bytes) {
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
export function resample(input, from, to) {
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
export function wavOf(samples, rate) {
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
export function wavOfFrames(frames, rate) {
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
export function loudness(frame) {
  let sum = 0
  for (let i = 0; i < frame.length; i += 1) sum += frame[i] * frame[i]
  return Math.sqrt(sum / frame.length)
}
