/**
 * The call's status/error line.
 *
 * Today it is the single `.vg-status` text of the bar; R3 (0.10.0) turns this
 * module into the multi-line error card, which is why the status decision and
 * its element live here instead of inside the dock.
 */
import { el } from '../dom.js'
import { failureParts } from '../../shared/errors.js'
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
  if (typeof error === 'string') return error || t('出错了', 'Something went wrong')
  if (error && typeof error === 'object') {
    // A fresh failure uses the mapped reason (stage + reason); the stored
    // message is the fallback for anything older that lacks a reason. Never
    // show a raw exception text.
    if (typeof error.reason === 'string' && error.reason !== '') {
      const label = STAGE_LABEL[error.stage] ?? t('语音服务', 'Speech service')
      return t(`${label}失败 · ${error.reason}`, `${label} failed · ${error.reason}`)
    }
    if (typeof error.message === 'string' && error.message !== '') return error.message
  }
  return t('出错了', 'Something went wrong')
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
  // Actual answer audio wins over the agent's working label: a turn can
  // still be marked active while the first sentence is already audible.
  // Errors, cancellation and a new utterance (above) always win first.
  if (state.phase === 'speaking' && state.speakingKind === 'answer') return t('AI 正在说话', 'AI is speaking')
  const seconds = Math.floor(Math.max(0, Number(state.agentActive ? state.agentMs : state.waitedMs) || 0) / 1000)
  const elapsed = seconds >= 1 ? t(`，用时 ${seconds} 秒`, `, ${seconds}s`) : ''
  const activity = String(state.activity || '')
  // A filler is a placeholder, not the answer: keep the thinking/tool text.
  if (state.agentActive === true || state.phase === 'thinking' || state.speakingKind === 'filler') {
    if (state.stage === 'transcribing') return t(`正在识别${elapsed}…`, `Transcribing${elapsed}…`)
    if (state.stage === 'queued') return t(`等上一轮回答完${elapsed}`, `After the previous answer${elapsed}`)
    return t(`深度求索${elapsed}${activity === '' ? '' : ` · ${activity}`}…`,
      `DeepSeek working${elapsed}${activity === '' ? '' : ` · ${activity}`}…`)
  }
  return compactStatus ? t('在听', 'Listening') : t('在听 · 直接说话', 'Listening · just talk')
}


/**
 * Create the status element.
 * @returns {HTMLElement} the status line.
 */
export function createStatusLine() {
  return el('div', 'vg-status', t('连接中…', 'Connecting…'))
}


/** Chinese stage label for a structured failure. */
const STAGE_LABEL = { asr: '识别', tts: '合成', session: '会话', microphone: '麦克风', speech: '语音服务' }

/**
 * Build the error card that lives under the bar.
 *
 * `.vg-status` keeps the full error text for the frozen ui-visible gate; this
 * card adds the 3-line clamp with an expand toggle and the two actions.
 * @param {object} options - card inputs.
 * @param {any} options.channel - live call channel.
 * @returns {{node: HTMLElement, render: (state: object) => void}} card.
 */
export function createErrorCard({ channel }) {
  const node = el('div', 'vg-error-card')
  const head = el('div', 'vg-error-head')
  const text = el('div', 'vg-error-text')
  const more = el('button', 'vg-error-more', t('展开', 'Show more'))
  more.type = 'button'
  more.hidden = true
  const actions = el('div', 'vg-error-actions')
  const retry = el('button', 'vg-error-btn primary', t('重试', 'Retry'))
  retry.type = 'button'
  const settings = el('button', 'vg-error-btn', t('打开麦克风设置', 'Open microphone settings'))
  settings.type = 'button'
  const hint = el('div', 'vg-error-hint', t('打不开时：系统设置 → 隐私与安全性 → 麦克风 → 勾选 DeepSeek Harness。',
    'If it does not open: System Settings → Privacy & Security → Microphone → enable DeepSeek Harness.'))
  hint.hidden = true
  actions.append(retry, settings)
  node.append(head, text, more, actions, hint)

  let expanded = false
  let rendered = null
  let retrying = false
  more.addEventListener('click', () => {
    expanded = !expanded
    node.dataset.expanded = String(expanded)
    more.textContent = expanded ? t('收起', 'Show less') : t('展开', 'Show more')
  })
  retry.addEventListener('click', async () => {
    if (retrying) return
    if (channel.getSnapshot?.().phase !== 'error') return
    retrying = true
    retry.disabled = true
    retry.textContent = t('重试中…', 'Retrying…')
    try {
      const target = channel.targetSessionId ?? undefined
      await channel.stop()
      // A hang-up during teardown wins: never resurrect an ended call.
      if (channel.getSnapshot?.().phase !== 'idle') return
      await channel.start(target === undefined ? {} : { selfSessionId: target })
    } finally {
      retrying = false
      retry.disabled = false
      retry.textContent = t('重试', 'Retry')
    }
  })
  settings.addEventListener('click', () => {
    try {
      const opened = globalThis.window?.open?.('x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone', '_blank')
      if (opened === null || opened === undefined) throw new Error('refused')
    } catch {
      settings.hidden = true
      hint.hidden = false
    }
  })

  /**
   * Paint the card for one snapshot.
   * @param {object} state - channel snapshot.
   */
  const render = state => {
    if (state.phase !== 'error') {
      node.hidden = true
      rendered = null
      return
    }
    node.hidden = false
    if (state.error !== rendered) {
      rendered = state.error
      expanded = false
      node.dataset.expanded = 'false'
      more.textContent = t('展开', 'Show more')
      const parts = failureParts(state.error)
      const label = STAGE_LABEL[parts.details?.stage] ?? STAGE_LABEL[state.error?.stage] ?? ''
      head.textContent = label === '' ? t('通话出错了', 'The call failed') : t(`${label}出错了`, `${label} failed`)
      text.textContent = errorText(state)
      // Microphone advice belongs to microphone failures only. A service
      // failure must not show the microphone path, not even after an earlier
      // microphone error hid the settings button: every field is reset from
      // the current error, never inherited from the last one.
      const mic = parts.code === 'microphone' || state.error?.stage === 'microphone'
      settings.hidden = !mic
      hint.hidden = !mic
    }
    if (text.scrollHeight > text.clientHeight + 1) more.hidden = false
  }
  return { node, render }
}
