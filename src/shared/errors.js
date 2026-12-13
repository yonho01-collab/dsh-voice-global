/**
 * Remote error contract (C10).
 *
 * A speech failure keeps its `code` and `details`; the user-visible text is a
 * Chinese stage + reason built from the documented mapping. The raw code is
 * never concatenated into the message and never shown to the user.
 */

/** Chinese stage names shown to users. */
export const STAGE_LABELS = {
  asr: '识别',
  tts: '合成',
  session: '会话',
  microphone: '麦克风',
  speech: '语音服务',
}

/**
 * Extract the stable parts of a thrown value or envelope error.
 * @param {any} error - thrown error / `{ code, details }`.
 * @returns {{code: string, details: object, message: string}} parts.
 */
export function failureParts(error) {
  const code = String(error?.code ?? error?.error?.code ?? '')
  const details = error?.details ?? error?.data ?? error?.error?.details ?? error?.error?.data ?? {}
  const message = String(error?.message ?? error?.error?.message ?? '')
  return { code, details: details && typeof details === 'object' ? details : {}, message }
}

/**
 * Chinese reason for one failure, or null when it is internal-only.
 * @param {string} code - remote code.
 * @param {object} details - remote details.
 * @returns {string | null} reason, or null for `invalid-request`.
 */
export function failureReason(code, details) {
  if (code === 'missing-credentials') return '未配置语音凭据'
  if (code === 'invalid-request') return null
  // The client waited for the speech namespace and never got one: nothing was
  // called, so this must not read like a provider answered with something odd.
  if (code === 'speech-not-mounted') return '语音服务没连上'
  if (code === 'provider-failed') {
    // Where the call died: only the two positions we know get their own words.
    if (details?.at === 'catalog') return '读不到语音配置'
    const reason = String(details?.reason ?? '')
    if (reason === 'rejected') return '请求被拒绝（凭据或额度）'
    if (reason === 'network') return '网络失败'
    if (reason === 'timeout') return '请求超时'
    if (reason === 'protocol') return '服务返回异常'
    if (reason === 'audio' || reason === 'text' || reason === 'voice') return '请求参数被拒绝'
    return '服务返回异常'
  }
  return '服务返回异常'
}

/**
 * Build the structured failure stored in the snapshot.
 *
 * `invalid-request` is the caller's bug, not a user error: it returns null and
 * is only logged.
 * @param {string} stage - asr / tts / session / microphone / speech.
 * @param {any} error - thrown value or envelope error.
 * @returns {object | null} failure object, or null when internal-only.
 */
export function describeFailure(stage, error) {
  const { code, details } = failureParts(error)
  const reason = failureReason(code, details)
  if (reason === null) return null
  const label = STAGE_LABELS[stage] ?? '语音服务'
  return {
    code,
    details,
    stage,
    reason,
    message: `${label}失败 · ${reason}`,
  }
}

/**
 * Accept either a bare value or a Remote result envelope.
 *
 * A refused envelope throws an error that keeps `code` and `details`, so the
 * layer above can map it instead of reading a flattened string.
 * @param {unknown} value - service return value.
 * @returns {unknown} the unwrapped value.
 */
export function unwrapRemote(value) {
  if (value && typeof value === 'object' && 'ok' in value) {
    if (!value.ok) {
      const failure = value.error ?? {}
      const error = new Error(String(failure.code ?? 'remote failure'))
      error.code = failure.code
      error.details = failure.details ?? failure.data ?? {}
      throw error
    }
    return value.value
  }
  return value
}
