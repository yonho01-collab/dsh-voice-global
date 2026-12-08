/**
 * The collapsed call pill: dot, clock, state label and hang-up.
 */
import { PHONE_PATH, el, icon } from '../dom.js'
import { t } from '../../shared/i18n.js'

/**
 * Build the pill.
 * @returns {object} the pill and the nodes the dock repaints.
 */
export function createPill() {
  const pill = el('div', 'vg-pill')
pill.hidden = true
pill.setAttribute('role', 'button')
pill.setAttribute('aria-label', t('展开语音通话窗口', 'Expand the call window'))
pill.tabIndex = 0
pill.appendChild(el('span', 'vg-dot'))
const pillTime = el('span', 'vg-pill-time', '00:00')
pill.appendChild(pillTime)
const pillName = el('span', 'vg-pill-name', t('通话中', 'In call'))
pill.appendChild(pillName)
const pillHang = el('button', 'vg-pill-hang')
pillHang.type = 'button'
pillHang.title = t('挂断', 'Hang up')
pillHang.appendChild(icon(PHONE_PATH, { stroke: false, transform: 'rotate(135 12 12)' }))
pill.appendChild(pillHang)


  return { pill, pillTime, pillName, pillHang }
}
