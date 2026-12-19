/**
 * One settings card.
 */
import { t } from '../../../shared/i18n.js'

export function createAdvancedCard({ h }) {
  return function AdvancedCard({ controls, draft, set, status, microphones }) {
    const { row, numberInput, select } = controls
    return (
          h('section', { className: 'vg-set-card' },
            h('details', { className: 'vg-set-details', style: { borderTop: 0 } },
              h('summary', null, t('高级设置', 'Advanced')),
              row('sessionTitle', t('会话名前缀', 'Session title prefix'), null,
                h('input', {
                  type: 'text',
                  className: 'vg-set-input',
                  value: draft.sessionTitle,
                  onChange: event => set('sessionTitle', event.target.value),
                })),
              row('agentPreset', t('会话预设', 'Agent preset'), t('空 = 默认', 'blank = default'),
                h('input', {
                  type: 'text',
                  className: 'vg-set-input',
                  value: draft.agentPreset,
                  placeholder: 'voice',
                  onChange: event => set('agentPreset', event.target.value),
                })),
              row('minSpeechMs', t('最短说话', 'Minimum speech'), null,
                numberInput('minSpeechMs', { min: 0, max: 2000, step: 50 }), `${draft.minSpeechMs} ms`),
              row('maxUtteranceMs', t('最长一句', 'Max utterance'), null,
                numberInput('maxUtteranceMs', { min: 1000, max: 15000, step: 500 }), `${draft.maxUtteranceMs} ms`),
              row('maxSpokenSentences', t('念多少', 'How much to speak'), null,
                h('select', {
                  className: 'vg-set-select',
                  value: String(draft.maxSpokenSentences ?? 0),
                  onChange: event => set('maxSpokenSentences', Number(event.target.value)),
                },
                h('option', { value: '0' }, t('全部念完', 'Read the whole reply')),
                ...[1, 2, 3, 4, 5, 6].map(count => h('option', { key: count, value: String(count) },
                  t(`只念前 ${count} 句`, `Only the first ${count} sentence${count === 1 ? '' : 's'}`))))),
              row('maxChars', t('单句最长字符', 'Max characters per sentence'), null,
                numberInput('maxChars', { min: 60, max: 2000, step: 20 }), t('字', 'chars')),
              row('firstChunkChars', t('第一句开口字符', 'First-chunk characters'), t('0 = 等完整句（句号、问号、感叹号…）', '0 = wait for a full sentence (period, question mark, exclamation mark…)'),
                numberInput('firstChunkChars', { min: 0, max: 80, step: 2 }), '0–80',
                { unit: t('字', 'chars'), className: 'pacing-row' }),
            ),
          )
    )
  }
}
