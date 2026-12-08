/**
 * The call's status/error line.
 *
 * Today it is the single `.vg-status` text of the bar; R3 (0.10.0) turns this
 * module into the multi-line error card, which is why the status decision and
 * its element live here instead of inside the dock.
 */
import { el } from '../dom.js'
import { t } from '../../shared/i18n.js'

/**
 * User-visible text of the snapshot error.
 *
 * C10 stores a structured failure object; older call sites may still put a
 * string there, so both shapes are accepted.
 * @param {object} state - channel snapshot.
 * @returns {string} error text.
 */
function errorText(state) {
  const error = state?.error
  if (typeof error === 'string') return error || '出错了'
  if (error && typeof error === 'object' && typeof error.message === 'string') return error.message
  return '出错了'
}

/**
 * Human status for the call bar.
 * @param {object} state - channel snapshot.
 * @param {boolean} [compactStatus] - true while the card is one bar high,
 *   where the longer "listening · just talk" does not fit.
 * @returns {string} status text.
 */
export const statusFor = (state, compactStatus = false) => {
  if (state.phase === 'error') return errorText(state)
  if (state.phase === 'starting') return t('连接中…', 'Connecting…')
  if ((state.micMuted === true || state.autoMuted === true) && (state.phase === 'listening' || state.recording)) {
    return state.autoMuted === true && state.micMuted !== true
      ? t('AI 工作中 · 麦克风已自动静音', 'Agent is working · microphone auto-muted')
      : t('麦克风已静音', 'Microphone muted')
  }
  if (state.recording) return t('正在听你说…', 'Listening to you…')
  const seconds = Math.floor(Math.max(0, Number(state.agentActive ? state.agentMs : state.waitedMs) || 0) / 1000)
  const elapsed = seconds >= 1 ? t(`，用时 ${seconds} 秒`, `, ${seconds}s`) : ''
  const activity = String(state.activity || '')
  if (state.agentActive === true || state.phase === 'thinking') {
    if (state.stage === 'transcribing') return t(`正在识别${elapsed}…`, `Transcribing${elapsed}…`)
    if (state.stage === 'queued') return t(`等上一轮回答完${elapsed}`, `After the previous answer${elapsed}`)
    return t(`深度求索${elapsed}${activity === '' ? '' : ` · ${activity}`}…`,
      `DeepSeek working${elapsed}${activity === '' ? '' : ` · ${activity}`}…`)
  }
  if (state.phase === 'speaking') return t('AI 正在说话', 'AI is speaking')
  return compactStatus ? t('在听', 'Listening') : t('在听 · 直接说话', 'Listening · just talk')
}


/**
 * Create the status element.
 * @returns {HTMLElement} the status line.
 */
export function createStatusLine() {
  return el('div', 'vg-status', t('连接中…', 'Connecting…'))
}
