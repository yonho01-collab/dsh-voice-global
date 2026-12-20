/**
 * One settings card.
 */
import { t } from '../../../shared/i18n.js'
import { vgRelease } from '../../../shared/version.js'

export function createParamsCard({ h }) {
  return function ParamsCard({ controls, draft, set, status, microphones }) {
    const { row, skinSegment, toggle, range } = controls
    return (
          h('section', { className: 'vg-set-card' },
            h('div', { className: 'vg-set-card-head' },
              `${t('通话参数', 'Call preferences')} · ${vgRelease}`,
              h('span', { className: 'sub' }, t('存在本机浏览器', 'Stored in this browser')),
            ),
            row('skin', t('外观皮肤', 'Skin'), null,
              skinSegment(draft, set), null),
            row('composerEntry', t('对话里的电话按钮', 'Phone button in conversations'),
              t('输入框右侧，替代原语音通话插件', 'Composer toolbar; replaces the voice-call plugin'),
              toggle('composerEntry'), draft.composerEntry !== false ? t('开', 'On') : t('关', 'Off')),
            row('hotkey', t('快捷键', 'Shortcut'), t('开始 / 挂断', 'Start / hang up'),
              h('input', {
                type: 'text',
                className: 'vg-set-input',
                value: draft.hotkey,
                placeholder: 'Alt+V',
                onChange: event => set('hotkey', event.target.value),
              })),
            row('volume', t('播放音量', 'Playback volume'), null,
              range('volume', { min: 0, max: 1, step: 0.05 }),
              `${Math.round(Number(draft.volume ?? 1) * 100)}%`),
            row('autoMuteWhileThinking', t('AI 工作时自动静音', 'Auto-mute while the agent works'),
              t('思考、跑工具时关麦', 'Muted while thinking or running tools'),
              toggle('autoMuteWhileThinking'), draft.autoMuteWhileThinking !== false ? t('开', 'On') : t('关', 'Off')),
          )
    )
  }
}
