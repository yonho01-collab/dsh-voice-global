/**
 * The call window's top bar: status dot, single-line status, timer and the
 * expand / more / hang-up buttons. Pin and collapse live in the more menu.
 */
import { CHEVRON_ICON, PHONE_PATH, el, icon, moreIcon } from '../dom.js'
import { t } from '../../shared/i18n.js'

/**
 * Build the bar.
 * @returns {object} the bar and the nodes the dock repaints.
 */
export function createBar() {
  const bar = el('div', 'vg-bar')
bar.appendChild(el('span', 'vg-dot'))
const status = el('div', 'vg-status', t('连接中…', 'Connecting…'))
bar.appendChild(status)
const timer = el('span', 'vg-time vg-timer', '00:00')
bar.appendChild(timer)

const sizeButton = el('button', 'vg-ibtn vg-icon-btn vg-size')
sizeButton.type = 'button'
sizeButton.title = t('展开对话', 'Show transcript')
sizeButton.setAttribute('aria-label', t('展开对话', 'Show transcript'))
sizeButton.setAttribute('aria-expanded', 'false')
const sizeGlyph = icon(CHEVRON_ICON.down)
sizeButton.appendChild(sizeGlyph)
bar.appendChild(sizeButton)

const moreButton = el('button', 'vg-ibtn vg-icon-btn vg-more')
moreButton.type = 'button'
moreButton.title = t('更多', 'More')
moreButton.setAttribute('aria-label', t('更多', 'More'))
moreButton.setAttribute('aria-haspopup', 'menu')
moreButton.setAttribute('aria-expanded', 'false')
moreButton.appendChild(moreIcon())
bar.appendChild(moreButton)

const hang = el('button', 'vg-ibtn hang vg-hang')
hang.type = 'button'
hang.title = t('挂断', 'Hang up')
hang.setAttribute('aria-label', t('挂断', 'Hang up'))
hang.appendChild(icon(PHONE_PATH, { stroke: false, transform: 'rotate(135 12 12)' }))
bar.appendChild(hang)

  return { bar, status, timer, sizeButton, sizeGlyph, moreButton, hang }
}
