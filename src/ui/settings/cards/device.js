/**
 * One settings card.
 */
import { t } from '../../../shared/i18n.js'

export function createDeviceCard({ h }) {
  return function DeviceCard({ controls, draft, set, status, microphones }) {
    const { row, select, segment, range } = controls
    return (
          h('section', { className: 'vg-set-card' },
            h('div', { className: 'vg-set-card-head' }, t('设备与声音', 'Device and voice')),
            row('inputDevice', t('麦克风', 'Microphone'), null,
              select('inputDevice', [
                h('option', { key: '', value: '' }, t('系统默认', 'System default')),
                ...microphones.map(device => h('option', { key: device.deviceId, value: device.deviceId },
                  device.label || t('未命名设备', 'Unnamed device'))),
              ])),
            row('speaker', t('音色', 'Voice'), null,
              select('speaker', [
                h('option', { key: '', value: '' }, t('跟随语音服务设置', 'Use the speech plugin setting')),
                ...(status?.catalog?.voices ?? []).map(voice => h('option', { key: voice.speaker, value: voice.speaker },
                  `${voice.name} · ${voice.speaker}`)),
              ])),
            row('style', t('语气', 'Style'), null,
              segment('style', [['natural', t('自然', 'Natural')], ['gentle', t('温和', 'Gentle')], ['lively', t('活泼', 'Lively')]])),
            row('speechRate', t('语速', 'Speech rate'), t('-50 ~ 100', '-50 to 100'),
              range('speechRate', { min: -50, max: 100, step: 5 }), String(draft.speechRate)),
            row('pitch', t('音调', 'Pitch'), t('-12 ~ 12', '-12 to 12'),
              range('pitch', { min: -12, max: 12, step: 1 }), String(draft.pitch)),
          )
    )
  }
}
