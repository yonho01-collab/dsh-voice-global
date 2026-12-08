/**
 * R1 synthesis self-check (pure logic, no DOM).
 *
 * Calls the real `synthesize` stream once with a short sentence and reports
 * whether audio actually came back. `synthesize` is an async generator: a
 * missing credential surfaces on the first `next()`, so the try wraps the whole
 * consumption, not just the call. Never touches the call channel (C12).
 */
import { failureParts, failureReason } from '../shared/errors.js'

/** Default deadline for one self-check. */
export const SELF_CHECK_TIMEOUT_MS = 15000

/**
 * One short synthesis attempt.
 * @param {object} options - check inputs.
 * @param {any} options.speech - speech service namespace.
 * @param {string} [options.text] - text to synthesize.
 * @param {number} [options.timeoutMs] - deadline.
 * @returns {Promise<{ok: boolean, reason?: string, code?: string}>} result.
 */
export async function runSynthesisCheck({ speech, text = '测试', timeoutMs = SELF_CHECK_TIMEOUT_MS } = {}) {
  if (!speech || typeof speech.synthesize !== 'function') {
    return { ok: false, reason: '语音服务还没挂载', code: 'not-mounted' }
  }
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    try { controller.abort() } catch { /* already gone */ }
  }, timeoutMs)

  /** Consume the stream until the first non-empty audio chunk. */
  const consume = async () => {
    const response = await speech.synthesize({ text }, controller.signal)
    let stream = response
    if (response && typeof response === 'object' && 'ok' in response) {
      if (!response.ok) {
        const failure = response.error ?? {}
        const error = new Error(String(failure.code ?? 'speech failure'))
        error.code = failure.code
        error.details = failure.details ?? failure.data ?? {}
        throw error
      }
      stream = response.value
    }
    // The generator throws on the first next() when credentials are missing.
    for await (const chunk of stream) {
      if (typeof chunk?.audio === 'string' && chunk.audio !== '') return true
      if (timedOut) break
    }
    return false
  }

  let timeoutTimer = null
  try {
    const timeout = new Promise((_resolve, reject) => {
      timeoutTimer = setTimeout(() => {
        timedOut = true
        try { controller.abort() } catch { /* already gone */ }
        reject(Object.assign(new Error('timeout'), { code: 'timeout' }))
      }, timeoutMs)
    })
    const gotAudio = await Promise.race([consume(), timeout])
    if (!gotAudio) return { ok: false, reason: '语音服务没有返回音频', code: 'no-audio' }
    return { ok: true }
  } catch (error) {
    if (timedOut || error?.code === 'timeout') return { ok: false, reason: '请求超时', code: 'timeout' }
    const { code, details } = failureParts(error)
    const reason = failureReason(code, details) ?? (error?.message || '合成失败')
    return { ok: false, reason, code }
  } finally {
    clearTimeout(timeoutTimer)
    clearTimeout(timer)
    try { controller.abort() } catch { /* already gone */ }
  }
}

/** Placeholder text for the recognition slot (0.11.0). */
export const RECOGNITION_SELF_CHECK_HINT = '识别 · 0.11.0 提供 · 需要 Key 与一段录音'
