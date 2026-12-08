/**
 * Settings page: the header, the five cards and the save actions.
 */
import { appBus as bus, BUS } from '../../bus.js'
import { STORAGE, VOICE_WORKSPACE_TITLE } from '../../shared/constants.js'
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from '../../shared/settings.js'
import { t } from '../../shared/i18n.js'
import { unwrap } from '../../shared/remote.js'
import { createControls } from './controls.js'
import { computeStatus } from './status.js'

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
        const [savedDraft, setSavedDraft] = React.useState(() => loadSettings())
        const [serviceDirty, setServiceDirty] = React.useState(0)
        const [saveResult, setSaveResult] = React.useState(null)
        const [saving, setSaving] = React.useState(false)
        /** The speech card registers its save action here. */
        const serviceApi = React.useRef({})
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
        /** Fields the local draft changed since the last save (one per key). */
        const prefDirty = Object.keys({ ...draft, ...savedDraft })
          .filter(key => !Object.is(draft[key], savedDraft[key])).length
        const dirtyCount = prefDirty + serviceDirty

        /**
         * The page's only submit: the speech card first (credentials and
         * providers), then the local preferences. One action, one storage path.
         */
        const save = async () => {
          if (saving) return
          setSaving(true)
          setNote('')
          let result = { ok: true, total: 0, failures: [] }
          try {
            const run = serviceApi.current?.save
            if (typeof run === 'function') result = (await run()) ?? result
            const next = saveSettings(draft)
            setDraft(next)
            setSavedDraft(next)
            bus.emit(BUS.skinChanged)
            // The composer phone button reads its own switch; tell it to repaint.
            bus.emit(BUS.settingsChanged)
            if (result.total > 0) {
              setSaveResult(result)
              // A fully successful save invalidates the old self-check result.
              if (result.ok) setServiceCheck(null)
            }
            setNote(t('已保存', 'Saved'))
            setTimeout(() => setNote(''), 1600)
          } finally {
            setSaving(false)
          }
        }

        // D19 single status function: dirty → partial → self-check → fallback.
        const statusLine = computeStatus({
          dirty: dirtyCount,
          saveResult,
          check: serviceCheck,
          credentials: status?.available && catalogCredentialMissing(status) === true ? 'missing' : 'unknown',
        })

        /**
         * Whether the speech card knows that no credential is configured.
         * @param {object} speechStatus - catalog status state.
         * @returns {boolean} true only when explicitly unconfigured.
         */
        function catalogCredentialMissing(speechStatus) {
          return speechStatus?.catalog?.credentialRefs === undefined ? undefined : false
        }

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
            h('span', { className: 'sp-status', 'data-state': statusLine.state, role: 'status' },
              note || statusLine.text),
            h('div', { className: 'sp-save' },
              h('button', { type: 'button', className: 'sp-btn primary', disabled: saving, onClick: () => void save() }, saving ? t('保存中…', 'Saving…') : t('保存', 'Save')),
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
                      // Draft only: the pending count shows it, the save applies it.
                      setDraft({ ...DEFAULT_SETTINGS })
                      setNote(t('已恢复默认，点保存生效', 'Defaults restored — save to apply'))
                    },
                  }, t('恢复默认', 'Restore defaults'))))
              : null,
          ),
        )
    }
}
