/**
 * One settings card.
 */
import { t } from '../../../shared/i18n.js'

export function createVadCard({ h }) {
  return function VadCard({ controls, draft, set, status, microphones }) {
    const { row, numberInput } = controls
    return (
          h('section', { className: 'vg-set-card' },
            h('div', { className: 'vg-set-card-head' }, t('断句与打断', 'Turn taking')),
            row('silenceMs', t('断句静音', 'End-of-speech silence'), t('停多久算说完', 'How long a pause counts as done'),
              numberInput('silenceMs', { min: 300, max: 4000, step: 50 }), t('范围 300–4000', 'Range 300–4000'),
              { unit: 'ms', className: 'pacing-row' }),
            row('prefillSilenceMs', t('预识别静音', 'Speculative recognition'), t('0 = 关闭', '0 = off'),
              numberInput('prefillSilenceMs', { min: 0, max: 1000, step: 50 }), `${draft.prefillSilenceMs} ms`),
            row('fillerDelayMs', t('慢回复垫音', 'Slow-reply filler'), t('0 = 关闭', '0 = off'),
              numberInput('fillerDelayMs', { min: 0, max: 5000, step: 100 }), `${draft.fillerDelayMs} ms`),
            row('threshold', t('收音阈值', 'Microphone threshold'), t('越小越灵敏', 'Lower = more sensitive'),
              numberInput('threshold', { min: 0.002, max: 0.2, step: 0.002 }), null),
          )
    )
  }
}
