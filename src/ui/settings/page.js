/**
 * Settings page: the header, the five cards and the save actions.
 */
import { appBus as bus, BUS } from '../../bus.js'
import { STORAGE, VOICE_WORKSPACE_TITLE } from '../../shared/constants.js'
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from '../../shared/settings.js'
import { t } from '../../shared/i18n.js'
import { unwrap } from '../../shared/remote.js'
import { createControls } from './controls.js'

    /**
     * Settings page for the call preferences this plugin owns.
     * @param {any} ctx - client plugin context.
     * @returns {Function} React component.
     */
export function createSettingsPage({ h, React, cards, speechOf }) {
  return function VoiceGlobalSettings() {
        const [draft, setDraft] = React.useState(() => loadSettings())
        const [status, setStatus] = React.useState(null)
        const [note, setNote] = React.useState('')
        const [microphones, setMicrophones] = React.useState([])
        /** Latest in-memory self-check result from the speech card. */
        const [serviceCheck, setServiceCheck] = React.useState(null)
        /** 610 panel group tab: service / general / advanced. */
        const [tab, setTab] = React.useState('service')

        React.useEffect(() => {
          navigator.mediaDevices?.enumerateDevices?.().then(devices => {
            setMicrophones(devices.filter(device => device.kind === 'audioinput' && device.deviceId))
          }).catch(() => {})
        }, [])

        React.useEffect(() => {
          let cancelled = false
          const speech = speechOf()
          if (!speech) {
            setStatus({ available: false })
            return
          }
          void (async () => {
            try {
              const catalog = unwrap(await speech.catalog(new AbortController().signal))
              if (!cancelled) setStatus({ available: true, catalog })
            } catch (error) {
              if (!cancelled) setStatus({ available: false, error: String(error?.message ?? error) })
            }
          })()
          return () => { cancelled = true }
        }, [])

        /** Write one setting into the local draft. */
        const set = (key, value) => setDraft(current => ({ ...current, [key]: value }))
        const save = () => {
          setDraft(saveSettings(draft))
          bus.emit(BUS.skinChanged)
          // The composer phone button reads its own switch; tell it to repaint.
          bus.emit(BUS.settingsChanged)
          setNote(t('已保存', 'Saved'))
          setTimeout(() => setNote(''), 1600)
        }

        // D19 single status: (② half-saved comes with R2) ③ self-check result,
        // ④ saved-but-unverified fallback.
        const badge = serviceCheck?.state === 'ok'
          ? { text: t(`合成可用 · ${serviceCheck.provider}`, `Synthesis works · ${serviceCheck.provider}`), bad: false }
          : serviceCheck?.state === 'fail'
            ? { text: t(`合成失败 · ${serviceCheck.provider}`, `Synthesis failed · ${serviceCheck.provider}`), bad: true }
            : status?.available
              ? { text: t('已保存 · 未验证', 'Saved · not verified'), bad: false }
              : status === null
                ? { text: t('检查中…', 'Checking…'), bad: false }
                : { text: t('不可用', 'Unavailable'), bad: true }

        const controls = createControls({ h, draft, set })

        const hostTheme = () => (typeof document !== 'undefined'
          && (document.documentElement?.dataset?.theme === 'dark'
            || /(^|\s)dark(\s|$)/.test(String(document.documentElement?.className ?? ''))))
          ? 'dark'
          : 'light'
        const [theme, setTheme] = React.useState(hostTheme)
        React.useEffect(() => {
          if (typeof MutationObserver !== 'function' || typeof document === 'undefined') return () => {}
          const observer = new MutationObserver(() => setTheme(hostTheme()))
          observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] })
          return () => observer.disconnect()
        }, [])
        const tabs = [
          ['service', t('语音服务', 'Speech service')],
          ['general', t('通用', 'General')],
          ['advanced', t('高级', 'Advanced')],
        ]
        const tabButton = ([id, label]) => h('button', {
          key: id,
          type: 'button',
          className: 'sp-tab',
          role: 'tab',
          'aria-selected': String(tab === id),
          onClick: () => setTab(id),
        }, label)

        return h('div', {
          className: 'sp vg-set',
          'data-dir': 'a',
          'data-theme': theme,
          style: { width: '100%', maxWidth: 610, margin: '0 auto', boxSizing: 'border-box' },
          role: 'region',
          'aria-label': t(VOICE_WORKSPACE_TITLE, 'Voice channel'),
        },
          h('header', { className: 'sp-head' },
            h('h2', { className: 'sp-title' }, t(VOICE_WORKSPACE_TITLE, 'Voice channel')),
            h('span', { className: 'sp-status', 'data-state': badge.bad ? 'failed' : 'unverified', role: 'status' },
              note || badge.text),
            h('div', { className: 'sp-save' },
              h('button', { type: 'button', className: 'sp-btn primary', onClick: save }, t('保存', 'Save')),
            ),
          ),
          h('nav', { className: 'sp-tabs', role: 'tablist', 'aria-label': t('设置分组', 'Settings groups') },
            ...tabs.map(tabButton),
          ),
          h('div', { className: 'sp-body' },
            tab === 'service' ? h(cards.speech, { key: 'service', onCheck: setServiceCheck }) : null,
            tab === 'general'
              ? h('div', { className: 'vg-set' },
                h(cards.params, { key: 'params', controls, draft, set }),
                h(cards.vad, { key: 'vad', controls, draft, set }),
                h(cards.device, { key: 'device', controls, draft, set, status, microphones }))
              : null,
            tab === 'advanced'
              ? h('div', { className: 'vg-set' },
                h(cards.advanced, { key: 'advanced', controls, draft, set }),
                h('div', { className: 'vg-set-actions' },
                  h('button', {
                    type: 'button',
                    className: 'vg-set-btn',
                    onClick: () => {
                      localStorage.removeItem(STORAGE.settings)
                      setDraft({ ...DEFAULT_SETTINGS })
                      setNote(t('已恢复默认，点保存生效', 'Defaults restored — save to apply'))
                    },
                  }, t('恢复默认', 'Restore defaults'))))
              : null,
          ),
        )
    }
}
