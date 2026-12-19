/**
 * Row/control builders shared by the settings cards. Created per render so the
 * closures always write into the current draft.
 */
import { t } from '../../shared/i18n.js'

export function createControls({ h, draft, set }) {
  const row = (key, label, subLabel, control, value, options = {}) => h('div', {
    className: `vg-set-row${options.className ? ` ${options.className}` : ''}`,
  },
    h('span', { className: 'vg-set-key' }, label, subLabel ? h('small', null, subLabel) : null),
    h('div', { className: 'vg-set-ctl' }, control, options.unit ? h('span', { className: 'vg-set-unit' }, options.unit) : null),
    value !== undefined && value !== null ? h('span', { className: 'vg-set-val' }, value) : null,
  )
  const numberInput = (key, options, extra) => h('input', {
    type: 'number',
    className: `vg-set-input num${extra === undefined ? '' : ` ${extra}`}`,
    value: draft[key],
    ...options,
    onChange: event => set(key, Number(event.target.value)),
  })
  const range = (key, options) => h('input', {
    type: 'range',
    className: 'vg-set-range',
    value: draft[key],
    ...options,
    onChange: event => set(key, Number(event.target.value)),
  })
  const toggle = key => h('button', {
    type: 'button',
    className: 'vg-set-switch',
    role: 'switch',
    'aria-checked': String(draft[key] !== false),
    'aria-label': key,
    onClick: () => { set(key, draft[key] === false) },
  })
  const select = (key, options) => h('select', {
    className: 'vg-set-select',
    value: draft[key] ?? '',
    onChange: event => set(key, event.target.value),
  }, ...options)
  const segment = (key, values) => h('div', { className: 'vg-set-seg', role: 'group' },
    ...values.map(([value, label]) => h('button', {
      key: value,
      type: 'button',
      'aria-pressed': String((draft[key] ?? '') === value),
      onClick: () => set(key, value),
    }, label)),
  )
/**
 * Skin segment control: it lives inline so the settings rows stay flat.
 * @param {object} draft - current settings draft.
 * @param {Function} set - draft setter for one key.
 * @returns {object} React element.
 */
function skinSegment(draft, set) {
  const values = [
    ['auto', t('跟随 DSH 主题', 'Follow DSH')],
    ['paper', t('始终浅色', 'Always light')],
    ['night', t('始终深色', 'Always dark')],
  ]
  return h('div', { className: 'vg-set-seg', role: 'group' },
    ...values.map(([value, label]) => h('button', {
      key: value,
      type: 'button',
      'aria-pressed': String((draft.skin ?? 'auto') === value),
      onClick: () => set('skin', value),
    }, label)),
  )
}
  return { row, numberInput, range, toggle, select, segment, skinSegment }
}
