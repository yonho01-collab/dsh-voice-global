/**
 * The call window's top bar: status dot, title, status line, timer and the
 * pin / expand / collapse / hang-up buttons.
 */
import { CHEVRON_ICON, MINUS_ICON, PHONE_PATH, PIN_ICON, el, icon } from '../dom.js'
import { t } from '../../shared/i18n.js'
import { createStatusLine } from './error-card.js'

/**
 * Build the bar.
 * @returns {object} the bar and the nodes the dock repaints.
 */
export function createBar() {
  const bar = el('div', 'vg-bar')
bar.appendChild(el('span', 'vg-dot'))
bar.appendChild(el('span', 'vg-title', t('语音通话', 'Voice call')))
const status = el('div', 'vg-status', t('连接中…', 'Connecting…'))
bar.appendChild(status)
const timer = el('span', 'vg-timer', '00:00')
bar.appendChild(timer)

const pinButton = el('button', 'vg-icon-btn vg-pin')
pinButton.type = 'button'
pinButton.title = t('固定在右下角', 'Pin to the corner')
pinButton.setAttribute('aria-pressed', 'false')
pinButton.appendChild(icon(PIN_ICON))
bar.appendChild(pinButton)

const sizeButton = el('button', 'vg-icon-btn vg-size')
sizeButton.type = 'button'
sizeButton.title = t('展开对话', 'Show transcript')
sizeButton.setAttribute('aria-expanded', 'false')
const sizeGlyph = icon(CHEVRON_ICON.down)
sizeButton.appendChild(sizeGlyph)
bar.appendChild(sizeButton)

const minButton = el('button', 'vg-icon-btn vg-min')
minButton.type = 'button'
minButton.title = t('收起为小胶囊', 'Collapse to pill')
minButton.appendChild(icon(MINUS_ICON))
bar.appendChild(minButton)

const hang = el('button', 'vg-icon-btn hang vg-hang')
hang.type = 'button'
hang.title = t('挂断', 'Hang up')
hang.appendChild(icon(PHONE_PATH, { stroke: false, transform: 'rotate(135 12 12)' }))
bar.appendChild(hang)


  return { bar, status, timer, pinButton, sizeButton, sizeGlyph, minButton, hang }
}
